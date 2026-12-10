/**
 * Ranks the per-frame scores (run.mts) into difference classes (region + kind), with the worst
 * frames of each, and writes results.json and report.html next to them.
 *
 *   npx tsx scripts/replay-compare/report.mts <session>    (again from out/<session>/frames.json)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { OUT } from "./paths.mts";

type Score = {
  ssim: number;
  mismatch: number;
  dLuma: number;
  dChroma: number;
  detail: number;
  shift: [number, number];
  mad: number;
  madShifted: number;
  stdReal: number;
  stdOurs: number;
  cells?: {
    n: number;
    missing: number;
    extra: number;
    bad: number;
    dark: number;
    bright: number;
  };
  hot?: [number, number] | null;
  kind: string | null;
};
type FrameRow = Record<string, unknown> & {
  epochMs: number;
  sessionS: number;
  sbs: string;
  ours: string;
  real: string;
  whole: { ssim: number; mismatch: number; mad: number };
  regions: Record<string, Score>;
  camera: {
    dtMs: number;
    dYaw: number;
    dPitch: number;
    dScale: number;
    dPosTiles: number | null;
    dZ: number;
  } | null;
};

/** Region kinds for the side panel collapse to one name ("side:inventory" and "side:prayer" → "side panel"). */
const regionGroup = (name: string) =>
  name.startsWith("side:") ? "side panel" : name;

interface DiffClass {
  key: string;
  region: string;
  kind: string;
  frames: number;
  share: number;
  severity: number;
  rank: number;
  detail: string;
  worst: {
    epochMs: number;
    sessionS: number;
    sbs: string;
    ours: string;
    real: string;
    ssim: number;
    mismatch: number;
    note: string;
  }[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const pct = (n: number) => `${Math.round(n * 100)}%`;

function noteOf(s: Score): string {
  return `ssim ${r3(s.ssim)}, mismatch ${Math.round(s.mismatch * 100)}%, luma ${s.dLuma > 0 ? "+" : ""}${r1(s.dLuma)}, chroma ${r1(s.dChroma)}, detail x${r3(s.detail)}, shift ${s.shift.join(",")} (mad ${r1(s.mad)} -> ${r1(s.madShifted)}), std real ${r1(s.stdReal)} ours ${r1(s.stdOurs)}${s.cells ? `, cells missing ${pct(s.cells.missing)} extra ${pct(s.cells.extra)} bad ${pct(s.cells.bad)} dark ${pct(s.cells.dark)} bright ${pct(s.cells.bright)}` : ""}${s.hot ? `, around ${s.hot.join(",")}` : ""}`;
}

export function classify(rows: FrameRow[]): DiffClass[] {
  const map = new Map<
    string,
    {
      region: string;
      kind: string;
      hits: { row: FrameRow; s: Score; sev: number }[];
    }
  >();
  const add = (
    region: string,
    kind: string,
    row: FrameRow,
    s: Score,
    sev: number,
  ) => {
    const key = `${region} / ${kind}`;
    const e = map.get(key) ?? { region, kind, hits: [] };
    e.hits.push({ row, s, sev });
    map.set(key, e);
  };
  for (const row of rows) {
    for (const [name, s] of Object.entries(row.regions))
      if (s.kind)
        add(
          regionGroup(name),
          s.kind,
          row,
          s,
          Math.max(1 - s.ssim, s.mismatch),
        );
    // The recording against the client's own camera (what ours is drawn from).
    const c = row.camera;
    if (c) {
      const blank: Score = {
        ssim: 1,
        mismatch: 0,
        dLuma: 0,
        dChroma: 0,
        detail: 1,
        shift: [0, 0],
        mad: 0,
        madShifted: 0,
        stdReal: 0,
        stdOurs: 0,
        kind: null,
      };
      if (Math.abs(c.dYaw) > 2)
        add(
          "camera (recorded vs client)",
          "yaw off",
          row,
          blank,
          Math.min(1, Math.abs(c.dYaw) / 45),
        );
      if (Math.abs(c.dPitch) > 16)
        add(
          "camera (recorded vs client)",
          "pitch off",
          row,
          blank,
          Math.min(1, Math.abs(c.dPitch) / 400),
        );
      if (c.dScale !== 0)
        add(
          "camera (recorded vs client)",
          "zoom off",
          row,
          blank,
          Math.min(1, Math.abs(c.dScale) / 200),
        );
      if (c.dPosTiles != null && c.dPosTiles > 0.5)
        add(
          "camera (recorded vs client)",
          "position off",
          row,
          blank,
          Math.min(1, c.dPosTiles / 8),
        );
    }
  }
  const n = Math.max(1, rows.length);
  const out: DiffClass[] = [...map.entries()].map(([key, e]) => {
    const sev = e.hits.reduce((t, h) => t + h.sev, 0) / e.hits.length;
    const worst = [...e.hits].sort((a, b) => b.sev - a.sev).slice(0, 6);
    const mean = (f: (s: Score) => number) =>
      e.hits.reduce((t, h) => t + f(h.s), 0) / e.hits.length;
    const cams = e.hits.map((h) => h.row.camera).filter(Boolean) as NonNullable<
      FrameRow["camera"]
    >[];
    const detail = e.region.startsWith("camera")
      ? `mean |yaw| ${r1(cams.reduce((t, c) => t + Math.abs(c.dYaw), 0) / Math.max(1, cams.length))} deg, |pitch| ${r1(cams.reduce((t, c) => t + Math.abs(c.dPitch), 0) / Math.max(1, cams.length))}, |pos| ${r1(cams.reduce((t, c) => t + (c.dPosTiles ?? 0), 0) / Math.max(1, cams.length))} tiles, sample dt ${r1(cams.reduce((t, c) => t + Math.abs(c.dtMs), 0) / Math.max(1, cams.length))} ms`
      : `mean ssim ${r3(mean((s) => s.ssim))}, mismatch ${Math.round(mean((s) => s.mismatch) * 100)}%, luma ${r1(mean((s) => s.dLuma))}, chroma ${r1(mean((s) => s.dChroma))}, detail x${r3(mean((s) => s.detail))}`;
    return {
      key,
      region: e.region,
      kind: e.kind,
      frames: e.hits.length,
      share: e.hits.length / n,
      severity: r3(sev),
      rank: r3((e.hits.length / n) * sev),
      detail,
      worst: worst.map((h) => ({
        epochMs: h.row.epochMs,
        sessionS: h.row.sessionS,
        sbs: h.row.sbs,
        ours: h.row.ours,
        real: h.row.real,
        ssim: r3(h.s.ssim),
        mismatch: r3(h.s.mismatch),
        note: e.region.startsWith("camera")
          ? JSON.stringify(h.row.camera)
          : noteOf(h.s),
      })),
    };
  });
  return out.sort((a, b) => b.rank - a.rank);
}

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );

export function writeReport(
  dir: string,
  meta: Record<string, unknown>,
  rowsIn: Record<string, unknown>[],
): void {
  const rows = rowsIn as FrameRow[];
  const classes = classify(rows);
  const regionNames = [
    ...new Set(rows.flatMap((r) => Object.keys(r.regions).map(regionGroup))),
  ];
  const perRegion = regionNames.map((name) => {
    const ss = rows.flatMap((r) =>
      Object.entries(r.regions)
        .filter(([k]) => regionGroup(k) === name)
        .map(([, s]) => s),
    );
    return {
      name,
      frames: ss.length,
      ssim: r3(ss.reduce((t, s) => t + s.ssim, 0) / Math.max(1, ss.length)),
      mismatch: r3(
        ss.reduce((t, s) => t + s.mismatch, 0) / Math.max(1, ss.length),
      ),
      bad: ss.filter((s) => s.kind).length,
    };
  });
  const whole = {
    ssim: r3(
      rows.reduce((t, r) => t + r.whole.ssim, 0) / Math.max(1, rows.length),
    ),
    mismatch: r3(
      rows.reduce((t, r) => t + r.whole.mismatch, 0) / Math.max(1, rows.length),
    ),
  };
  const results = {
    ...meta,
    generatedAt: new Date().toISOString(),
    whole,
    perRegion,
    classes,
    frames: rows.map((r) => ({
      epochMs: r.epochMs,
      sessionS: r.sessionS,
      sbs: r.sbs,
      whole: r.whole,
      camera: r.camera,
      kinds: Object.fromEntries(
        Object.entries(r.regions)
          .filter(([, s]) => s.kind)
          .map(([k, s]) => [k, s.kind]),
      ),
    })),
  };
  fs.writeFileSync(
    path.join(dir, "results.json"),
    JSON.stringify(results, null, 1),
  );

  const thumb = (w: DiffClass["worst"][number]) =>
    `<a href="${esc(w.sbs)}" title="${esc(w.note)}"><img loading="lazy" src="${esc(w.sbs)}"><span>${w.epochMs} (${r1(w.sessionS)} s) ssim ${w.ssim}</span></a>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Replay compare, session ${esc(String(meta.session))}</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;background:#141210;color:#e8e2d6;margin:24px;max-width:1500px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;border-left:4px solid #c9a24a;padding-left:8px}
table{border-collapse:collapse}td,th{padding:4px 10px;border-bottom:1px solid #2c2822;text-align:left;vertical-align:top}th{color:#a99f8c;font-weight:600}
.num{text-align:right;font-variant-numeric:tabular-nums}.muted{color:#8f877a}
.cls{margin:18px 0;padding:12px;background:#1c1915;border:1px solid #2c2822;border-radius:8px}
.cls h3{margin:0 0 4px;font-size:15px}.ex{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.ex a{display:flex;flex-direction:column;color:#c9c0ae;text-decoration:none;font-size:12px}.ex img{width:460px;border:1px solid #2c2822}
</style></head><body>
<h1>Scene replay against the real client, session ${esc(String(meta.session))}</h1>
<div class="muted">${rows.length} frames compared of ${esc(String(meta.captures))} captured (${esc(String(meta.captureDir))}). Clock: capture minus tick epoch at the same game cycle, median ${esc(String(Math.round(Number(meta.clockOffsetMs))))} ms (frames are matched by game cycle). Whole frame: mean SSIM ${whole.ssim}, mismatch ${Math.round(whole.mismatch * 100)}%.</div>
<h2>Regions</h2>
<table><tr><th>Region</th><th class="num">Frames</th><th class="num">Mean SSIM</th><th class="num">Mean mismatch</th><th class="num">Frames flagged</th></tr>
${perRegion.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.frames}</td><td class="num">${p.ssim}</td><td class="num">${Math.round(p.mismatch * 100)}%</td><td class="num">${p.bad}</td></tr>`).join("")}</table>
<h2>Difference classes, ranked (share of frames x mean severity)</h2>
<table><tr><th>#</th><th>Region</th><th>Kind</th><th class="num">Frames</th><th class="num">Severity</th><th class="num">Rank</th></tr>
${classes.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.region)}</td><td>${esc(c.kind)}</td><td class="num">${c.frames} (${Math.round(c.share * 100)}%)</td><td class="num">${c.severity}</td><td class="num">${c.rank}</td></tr>`).join("")}</table>
${classes.map((c, i) => `<div class="cls"><h3>${i + 1}. ${esc(c.region)}: ${esc(c.kind)}</h3><div class="muted">${c.frames} frames (${Math.round(c.share * 100)}%), severity ${c.severity}. ${esc(c.detail)}</div><div class="ex">${c.worst.slice(0, 4).map(thumb).join("")}</div></div>`).join("")}
<h2>Worst frames overall</h2>
<div class="ex">${[...rows]
    .sort((a, b) => a.whole.ssim - b.whole.ssim)
    .slice(0, 8)
    .map((r) =>
      thumb({
        epochMs: r.epochMs,
        sessionS: r.sessionS,
        sbs: r.sbs,
        ours: r.ours,
        real: r.real,
        ssim: r3(r.whole.ssim),
        mismatch: r3(r.whole.mismatch),
        note: Object.entries(r.regions)
          .filter(([, s]) => s.kind)
          .map(([k, s]) => `${k}: ${s.kind}`)
          .join("; "),
      }),
    )
    .join("")}</div>
</body></html>`;
  fs.writeFileSync(path.join(dir, "report.html"), html);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const dir = path.join(OUT, process.argv[2]);
  const rows = JSON.parse(
    fs.readFileSync(path.join(dir, "frames.json"), "utf8"),
  );
  const prev = fs.existsSync(path.join(dir, "results.json"))
    ? JSON.parse(fs.readFileSync(path.join(dir, "results.json"), "utf8"))
    : {};
  const meta = Object.fromEntries(
    Object.entries(prev).filter(
      ([k]) =>
        !["classes", "frames", "perRegion", "whole", "generatedAt"].includes(k),
    ),
  );
  writeReport(
    dir,
    { session: process.argv[2], ...meta, compared: rows.length },
    rows,
  );
  console.log(path.join(dir, "report.html"));
}
