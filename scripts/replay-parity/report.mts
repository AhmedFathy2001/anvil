/**
 * A run's report from its results.json: SSIM and mismatch per area and screen part, a worst-first
 * list (area x part, then single frames), and side-by-side thumbnails (real | ours | difference) of
 * the worst frames. Writes report.html, summary.md and thumbs/ in the run folder.
 */
import fs from "node:fs";
import path from "node:path";

import sharp from "sharp";

import { gapOf, GROUPS, type Group, type Manifest } from "./common.mts";
import { mouseSpots, scoreFrame, type FrameResult } from "./score.mts";

export interface RunFile {
  meta: { label: string; site: string; sha: string; at: string; corpus: string; failures: { case: string; error: string }[] };
  frames: FrameResult[];
}
export interface Cell {
  area: string;
  group: Group;
  n: number;
  ssim: number;
  mismatch: number;
  gap: number;
  worst: FrameResult[];
}

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_.-]+/g, "_");
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

/** Area names from the corpus as it is now (labels.json edits apply to old runs too). */
export function relabel(frames: FrameResult[], manifest: Manifest) {
  const area = new Map(manifest.cases.flatMap((c) => c.frames.map((f) => [`${c.id}@${f.epochMs}`, f.area] as const)));
  for (const f of frames) f.area = area.get(`${f.case}@${f.epochMs}`) ?? f.area;
}

/** Mean scores per (area, part), worst first. */
export function cells(frames: FrameResult[]): Cell[] {
  const m = new Map<string, Cell & { list: FrameResult[] }>();
  for (const f of frames)
    for (const g of GROUPS) {
      const s = f.groups[g];
      if (!s) continue;
      const k = `${f.area}\u0000${g}`;
      const c = m.get(k) ?? { area: f.area, group: g, n: 0, ssim: 0, mismatch: 0, gap: 0, worst: [], list: [] };
      c.list.push(f);
      m.set(k, c);
    }
  return [...m.values()]
    .map((c) => {
      const ss = c.list.map((f) => f.groups[c.group]!);
      const worst = [...c.list].sort((a, b) => gapOf(b.groups[c.group]!) - gapOf(a.groups[c.group]!)).slice(0, 3);
      return { area: c.area, group: c.group, n: ss.length, ssim: mean(ss.map((s) => s.ssim)), mismatch: mean(ss.map((s) => s.mismatch)), gap: mean(ss.map(gapOf)), worst };
    })
    .sort((a, b) => b.gap - a.gap);
}

export async function writeReport(dir: string, corpus: string, opts: { thumbs?: number } = {}) {
  const run: RunFile = JSON.parse(fs.readFileSync(path.join(dir, "results.json"), "utf8"));
  const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(corpus, "manifest.json"), "utf8"));
  const caseOf = new Map(manifest.cases.map((c) => [c.id, c]));
  relabel(run.frames, manifest);
  const cs = cells(run.frames);
  // Single frame x part, worst first.
  const singles = run.frames
    .flatMap((f) => GROUPS.filter((g) => f.groups[g]).map((g) => ({ f, g, gap: gapOf(f.groups[g]!) })))
    .sort((a, b) => b.gap - a.gap);

  // Thumbnails: the worst frame of each of the worst cells, and the worst single frames.
  const want = new Map<string, FrameResult>();
  for (const c of cs.slice(0, 30)) want.set(`${c.worst[0].case}@${c.worst[0].epochMs}`, c.worst[0]);
  for (const s of singles) {
    if (want.size >= (opts.thumbs ?? 60)) break;
    want.set(`${s.f.case}@${s.f.epochMs}`, s.f);
  }
  const tdir = path.join(dir, "thumbs");
  fs.mkdirSync(tdir, { recursive: true });
  const spotsOf = new Map<string, ReturnType<typeof mouseSpots>>();
  for (const f of want.values()) {
    const out = path.join(tdir, `${safe(f.case)}-${f.epochMs}.jpg`);
    if (fs.existsSync(out)) continue;
    const c = caseOf.get(f.case);
    if (!c) continue;
    const capDir = path.join(corpus, "captures", c.captureDir);
    const ours = path.join(dir, "cases", safe(f.case), String(c.tapeNum), "ours", `${f.epochMs}.png`);
    if (!fs.existsSync(ours)) continue;
    if (!spotsOf.has(c.tape)) spotsOf.set(c.tape, mouseSpots(JSON.parse(fs.readFileSync(path.join(corpus, "tapes", c.tape, "chunks.json"), "utf8"))));
    const full = out + ".full.jpg";
    await scoreFrame(path.join(capDir, `${f.epochMs}.png`), path.join(capDir, `${f.epochMs}.json`), ours, spotsOf.get(c.tape)!, full);
    await sharp(full).resize({ width: 1500 }).jpeg({ quality: 72 }).toFile(out);
    fs.rmSync(full);
  }
  const thumb = (f: FrameResult) => {
    const t = `thumbs/${safe(f.case)}-${f.epochMs}.jpg`;
    return fs.existsSync(path.join(dir, t)) ? t : null;
  };

  const pct = (x: number) => (x * 100).toFixed(1) + "%";
  const ss = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "-");
  const areas = [...new Set(run.frames.map((f) => f.area))].sort();
  const cellAt = new Map(cs.map((c) => [`${c.area}\u0000${c.group}`, c]));
  const overall = GROUPS.map((g) => {
    const s = run.frames.map((f) => f.groups[g]).filter((x): x is NonNullable<typeof x> => !!x);
    return { g, n: s.length, ssim: mean(s.map((x) => x.ssim)), mismatch: mean(s.map((x) => x.mismatch)) };
  });

  // summary.md: plain text for pasting.
  const md: string[] = [];
  md.push(`# Replay parity: ${run.meta.label} (${run.meta.sha})`, "", `${run.frames.length} frames, ${new Set(run.frames.map((f) => f.case)).size} cases, ${run.meta.at}`, "");
  md.push("| part | frames | SSIM | mismatch |", "|---|---|---|---|");
  for (const o of overall) if (o.n) md.push(`| ${o.g} | ${o.n} | ${ss(o.ssim)} | ${pct(o.mismatch)} |`);
  md.push("", "## Worst first (area x part, mean gap = 1 - SSIM + mismatch)", "", "| # | area | part | frames | SSIM | mismatch | gap | worst frame |", "|---|---|---|---|---|---|---|---|");
  cs.slice(0, 40).forEach((c, i) => md.push(`| ${i + 1} | ${c.area} | ${c.group} | ${c.n} | ${ss(c.ssim)} | ${pct(c.mismatch)} | ${c.gap.toFixed(3)} | ${c.worst[0].case} ${c.worst[0].epochMs} |`));
  if (run.meta.failures?.length) md.push("", "## Failures", "", ...run.meta.failures.map((f) => `- ${f.case}: ${f.error}`));
  fs.writeFileSync(path.join(dir, "summary.md"), md.join("\n") + "\n");

  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const shade = (gap: number) => `hsl(${Math.max(0, 120 - gap * 240)}, 55%, 22%)`;
  const h: string[] = [];
  h.push(
    `<!doctype html><meta charset="utf-8"><title>Replay parity ${esc(run.meta.label)}</title><style>body{background:#141414;color:#ddd;font:13px system-ui;margin:20px}table{border-collapse:collapse;margin:10px 0}td,th{border:1px solid #333;padding:4px 8px;text-align:right}td:first-child,th:first-child{text-align:left}a{color:#e0b450}img{max-width:100%;border:1px solid #333}.f{margin:18px 0}</style>`,
    `<h1>Replay parity: ${esc(run.meta.label)} <small>${esc(run.meta.sha)}</small></h1><p>${run.frames.length} frames, ${esc(run.meta.site)}, ${esc(run.meta.at)}. Cell: SSIM / mismatch, coloured by gap (1 - SSIM + mismatch).</p>`,
  );
  h.push(`<table><tr><th>area</th><th>frames</th>${GROUPS.map((g) => `<th>${g}</th>`).join("")}</tr>`);
  for (const a of areas) {
    const n = run.frames.filter((f) => f.area === a).length;
    h.push(
      `<tr><td>${esc(a)}</td><td>${n}</td>${GROUPS.map((g) => {
        const c = cellAt.get(`${a}\u0000${g}`);
        return c ? `<td style="background:${shade(c.gap)}">${ss(c.ssim)} / ${pct(c.mismatch)}</td>` : "<td>-</td>";
      }).join("")}</tr>`,
    );
  }
  h.push(`<tr><th>all</th><th>${run.frames.length}</th>${overall.map((o) => `<th>${ss(o.ssim)} / ${pct(o.mismatch)}</th>`).join("")}</tr></table>`);
  h.push(`<h2>Worst first</h2><table><tr><th>#</th><th>area</th><th>part</th><th>frames</th><th>SSIM</th><th>mismatch</th><th>gap</th><th>worst frames</th></tr>`);
  cs.slice(0, 60).forEach((c, i) =>
    h.push(
      `<tr><td>${i + 1}</td><td>${esc(c.area)}</td><td>${c.group}</td><td>${c.n}</td><td>${ss(c.ssim)}</td><td>${pct(c.mismatch)}</td><td style="background:${shade(c.gap)}">${c.gap.toFixed(3)}</td><td>${c.worst
        .map((f) => {
          const t = thumb(f);
          const label = `${esc(f.case)} ${f.epochMs}`;
          return t ? `<a href="${t}">${label}</a>` : label;
        })
        .join("<br>")}</td></tr>`,
    ),
  );
  h.push(`</table><h2>Worst frames</h2>`);
  const shown = new Set<string>();
  for (const s of singles) {
    const k = `${s.f.case}@${s.f.epochMs}`;
    const t = thumb(s.f);
    if (shown.has(k) || !t) continue;
    shown.add(k);
    const parts = GROUPS.filter((g) => s.f.groups[g])
      .map((g) => `${g} ${ss(s.f.groups[g]!.ssim)}/${pct(s.f.groups[g]!.mismatch)}`)
      .join(", ");
    h.push(`<div class="f"><b>${esc(s.f.area)}</b>: ${esc(s.f.case)} ${s.f.epochMs} (scene ${((s.f.sceneMs ?? 0) / 1000).toFixed(1)} s). Worst part ${s.g} gap ${s.gap.toFixed(3)}. ${parts}<br><img loading="lazy" src="${t}"></div>`);
  }
  if (run.meta.failures?.length) h.push(`<h2>Failures</h2><ul>${run.meta.failures.map((f) => `<li>${esc(f.case)}: ${esc(f.error)}</li>`).join("")}</ul>`);
  fs.writeFileSync(path.join(dir, "report.html"), h.join("\n"));
}
