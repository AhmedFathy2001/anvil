/**
 * Builds the parity corpus: pairs every real-client capture session (AnvilVerifyPlugin,
 * ~/.runelite/anvil-verify/<start>) with a tape that covers it, keeps a capped sample of its frames,
 * and writes manifest.json. The corpus lives outside git (game captures and tapes never go in the repo).
 *
 *   npx tsx scripts/replay-parity/corpus.mts [--corpus DIR] [--per-case 24] [--ring FILE|DIR ...]
 *        [--fixtures DIR] [--no-fetch] [--psql "<cmd>"]
 *
 * Tapes come from three places:
 *   - beta's recorded sessions (read only): rows from replay_sessions / replay_session_chunks, the
 *     chunk bytes from the row or, when moved to the private bucket (data_key), by a signed GET run
 *     inside the beta site container (it holds the bucket keys; nothing is written anywhere);
 *   - live ring dumps: JSON lists of stream batches ([{seq, key, frames, looks}], as dumped from
 *     replay_stream_batches), cut into chunks at each key batch. A ring starts at a key batch, as a
 *     viewer joining the stream does, so these also measure the join state;
 *   - saved fixtures (DIR/<name>/NNNN.gz, one gzipped tape per chunk), used when a capture overlaps them.
 *
 * Layout: tapes/<tape>/{chunks.json,session.json}, captures/<capture>/<epochMs>.{png,json} (hard
 * links where possible), manifest.json, labels.json (area names by map region, edited by hand: kept
 * across rebuilds), settings.json (the RuneLite settings session tapes name by hash), .netcache (game
 * files and info box images, shared by every run).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import sharp from "sharp";

import { decodeTape, tapeVersion } from "../../src/lib/reelTape.ts";
import { argOf, argsOf, CORPUS_DEFAULT, SETTINGS_FILE, settingsHashes, type Manifest, type CaseEntry, type FrameEntry } from "./common.mts";

const argv = process.argv.slice(2);
const CORPUS = path.resolve(argOf(argv, "--corpus") ?? CORPUS_DEFAULT);
const PER_CASE = Math.max(1, Number(argOf(argv, "--per-case") ?? 24));
const CAPTURE_ROOT = path.join(os.homedir(), ".runelite", "anvil-verify");
const RINGS = argsOf(argv, "--ring");
if (!RINGS.length) RINGS.push(path.join(CORPUS, "raw"), "/tmp/claude-1000/liveparity");
const FIXTURES = argOf(argv, "--fixtures") ?? path.resolve(CORPUS, "../replay-fixtures");
const FETCH = !argv.includes("--no-fetch");
const PSQL =
  argOf(argv, "--psql") ??
  process.env.REPLAY_COMPARE_PSQL ??
  `ssh anvil "docker exec -i anvil-beta-postgres sh -c 'psql -U \\$POSTGRES_USER -d \\$POSTGRES_DB -At'"`;
/** The beta container that can read the private bucket (S3_* in its environment). */
const BUCKET_CMD = process.env.REPLAY_PARITY_BUCKET_CMD ?? "ssh anvil docker exec -i anvil-site-beta-green node --input-type=module -";

for (const d of ["tapes", "captures", ".netcache"]) fs.mkdirSync(path.join(CORPUS, d), { recursive: true });

type Frame = unknown[];
type Replay = { v?: number; frames: Frame[]; looks?: unknown };
interface Tape {
  id: string;
  /** run.mts wants a number for its folder. */
  num: number;
  kind: "session" | "ring" | "fixture";
  source: string;
  raid: string | null;
  firstMs: number;
  lastMs: number;
}

const sql = (q: string): string => {
  if (!/^\s*select\b/i.test(q)) throw new Error("read only: SELECT statements only");
  return execFileSync("sh", ["-c", PSQL], { input: q, maxBuffer: 1 << 30 }).toString();
};
const decode = (gz: Buffer): Replay | null => {
  const x = JSON.parse(gunzipSync(gz).toString());
  return (decodeTape(tapeVersion(x), x) as Replay | null) ?? null;
};
const span = (chunks: Replay[]) => {
  const ms = chunks.flatMap((c) => (Array.isArray(c.frames) ? c.frames.map((f) => f[0] as number) : []));
  return { firstMs: Math.min(...ms), lastMs: Math.max(...ms) };
};
const writeTape = (t: Tape, chunks: Replay[], startMs: number) => {
  const dir = path.join(CORPUS, "tapes", t.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "chunks.json"), JSON.stringify(chunks));
  fs.writeFileSync(path.join(dir, "session.json"), JSON.stringify({ id: t.num, startMs, raid: t.raid, source: t.source }));
};
const haveTape = (id: string) => fs.existsSync(path.join(CORPUS, "tapes", id, "chunks.json"));
const readTape = (id: string): Replay[] => JSON.parse(fs.readFileSync(path.join(CORPUS, "tapes", id, "chunks.json"), "utf8"));

// ── captures ────────────────────────────────────────────────────────────────────────────────

interface CapDir {
  name: string;
  dir: string;
  epochs: number[];
}
const capDirs: CapDir[] = (fs.existsSync(CAPTURE_ROOT) ? fs.readdirSync(CAPTURE_ROOT) : [])
  .filter((d) => /^\d+$/.test(d))
  .map((name) => {
    const dir = path.join(CAPTURE_ROOT, name);
    const epochs = fs
      .readdirSync(dir)
      .filter((f) => /^\d+\.json$/.test(f) && fs.existsSync(path.join(dir, f.replace(/json$/, "png"))))
      .map((f) => Number(f.slice(0, -5)))
      .sort((a, b) => a - b);
    return { name, dir, epochs };
  })
  .filter((c) => c.epochs.length);
console.log(`${capDirs.length} capture sessions: ${capDirs.map((c) => `${c.name} (${c.epochs.length})`).join(", ")}`);
const overlapsCaptures = (a: number, b: number) => capDirs.some((c) => c.epochs.some((e) => e >= a && e <= b));

// ── tapes: beta sessions ────────────────────────────────────────────────────────────────────

const tapes: Tape[] = [];
if (FETCH) {
  const from = Math.min(...capDirs.map((c) => c.epochs[0])) - 6 * 3600_000;
  const rows = sql(
    `select id, (extract(epoch from started_at) * 1000)::bigint, last_ms, coalesce(raid, '') from replay_sessions where started_at >= to_timestamp(${Math.floor(from / 1000)}) order by id;`,
  )
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("|"))
    .map(([id, start, last, raid]) => ({ id: Number(id), startMs: Number(start), lastMs: Number(last) || 0, raid: raid || null }));
  for (const r of rows) {
    const id = `s${r.id}`;
    if (!haveTape(id)) {
      // last_ms can lag (a session still open): ask the chunks for their span first.
      const [lo, hi] = sql(`select coalesce(min(from_ms),0) || '|' || coalesce(max(to_ms),0) from replay_session_chunks where session_id = ${r.id};`)
        .trim()
        .split("|")
        .map(Number);
      if (!overlapsCaptures(Math.min(lo || r.startMs, r.startMs), Math.max(hi, r.lastMs))) continue;
      const list = sql(
        `select seq || '|' || coalesce(data_key, '') || '|' || coalesce(encode(data, 'base64'), '') || '#' from replay_session_chunks where session_id = ${r.id} order by seq;`,
      )
        .replace(/\s+/g, "")
        .split("#")
        .filter(Boolean)
        .map((x) => x.split("|"))
        .map(([seq, key, b64]) => ({ seq: Number(seq), key: key || null, b64: b64 || null }));
      const keys = list.filter((c) => !c.b64 && c.key).map((c) => c.key!);
      const fromBucket = keys.length ? bucketGet(keys) : new Map<string, Buffer>();
      const chunks: Replay[] = [];
      for (const c of list) {
        const gz = c.b64 ? Buffer.from(c.b64, "base64") : c.key ? fromBucket.get(c.key) : undefined;
        if (!gz) {
          console.warn(`session ${r.id} chunk ${c.seq}: no bytes`);
          continue;
        }
        const rep = decode(gz);
        if (rep && Array.isArray(rep.frames) && rep.frames.length) chunks.push(rep);
      }
      if (!chunks.length) continue;
      const t: Tape = { id, num: r.id, kind: "session", source: `beta replay_sessions ${r.id}`, raid: r.raid, ...span(chunks) };
      writeTape(t, chunks, r.startMs);
      console.log(`tape ${id}: ${chunks.length} chunks from beta`);
    }
  }
}

/** Signed GETs of bucket keys, run in the beta site container (one ssh for the lot); base64 lines back. */
function bucketGet(keys: string[]): Map<string, Buffer> {
  const script = `
import crypto from 'node:crypto';
const e = process.env;
const h = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hm = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
async function get(raw) {
  const key = (e.S3_KEY_PREFIX ? e.S3_KEY_PREFIX.replace(/\\/+$/, '') + '/' : '') + raw;
  const url = new URL(\`\${e.S3_ENDPOINT}/\${e.S3_CLIPS_BUCKET}/\${key}\`);
  const region = e.S3_REGION || 'auto';
  const amz = new Date().toISOString().replace(/[:-]|\\.\\d{3}/g, '');
  const day = amz.slice(0, 8);
  const headers = { host: url.host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': amz };
  const signed = Object.keys(headers).sort();
  const canon = ['GET', url.pathname.split('/').map(encodeURIComponent).join('/'), '', signed.map((k) => \`\${k}:\${headers[k]}\\n\`).join(''), signed.join(';'), 'UNSIGNED-PAYLOAD'].join('\\n');
  const scope = \`\${day}/\${region}/s3/aws4_request\`;
  const sts = ['AWS4-HMAC-SHA256', amz, scope, h(canon)].join('\\n');
  let k = hm('AWS4' + e.S3_SECRET_ACCESS_KEY, day); k = hm(k, region); k = hm(k, 's3'); k = hm(k, 'aws4_request');
  const sig = crypto.createHmac('sha256', k).update(sts).digest('hex');
  const r = await fetch(url, { method: 'GET', headers: { ...headers, authorization: \`AWS4-HMAC-SHA256 Credential=\${e.S3_ACCESS_KEY_ID}/\${scope}, SignedHeaders=\${signed.join(';')}, Signature=\${sig}\` } });
  return r.ok ? Buffer.from(await r.arrayBuffer()).toString('base64') : '';
}
for (const k of ${JSON.stringify(keys)}) process.stdout.write(k + ' ' + (await get(k)) + '\\n');
`;
  const out = execFileSync("sh", ["-c", BUCKET_CMD], { input: script, maxBuffer: 1 << 30 }).toString();
  const m = new Map<string, Buffer>();
  for (const line of out.split("\n")) {
    const [k, b64] = line.split(" ");
    if (k && b64) m.set(k, Buffer.from(b64, "base64"));
  }
  return m;
}

// Every session tape already in the corpus (fetched now or before).
for (const id of fs.readdirSync(path.join(CORPUS, "tapes"))) {
  if (tapes.some((t) => t.id === id) || !haveTape(id)) continue;
  const s = JSON.parse(fs.readFileSync(path.join(CORPUS, "tapes", id, "session.json"), "utf8"));
  const kind: Tape["kind"] = id.startsWith("ring-") ? "ring" : id.startsWith("fx-") ? "fixture" : "session";
  if (kind !== "session") continue;
  tapes.push({ id, num: s.id, kind, source: s.source ?? `beta replay_sessions ${s.id}`, raid: s.raid ?? null, ...span(readTape(id)) });
}

// ── settings the session tapes name by hash ─────────────────────────────────────────────────

// A v2 tape names RuneLite's settings by hash (`{"$rl": hash}`, lib/reelTape); the site's player puts
// the stored value in (lib/studio/sessionLoader withSettings). Without them every plugin setting falls
// back to its default (info box wrap, fonts, overlay places, Opponent Information...), so the values are
// kept in settings.json (hash -> value) and run.mts puts them in. Read only, as the tapes are.
if (FETCH) {
  const file = path.join(CORPUS, SETTINGS_FILE);
  const held: Record<string, unknown> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const want = new Set<string>();
  for (const t of tapes) for (const h of settingsHashes(readTape(t.id))) if (!(h in held)) want.add(h);
  if (want.size) {
    const list = [...want].filter((h) => /^[0-9a-f]{64}$/.test(h));
    const rows = sql(`select distinct on (hash) hash || '|' || encode(value, 'base64') || '#' from replay_settings where hash in (${list.map((h) => `'${h}'`).join(",")}) order by hash;`)
      .replace(/\s+/g, "")
      .split("#")
      .filter(Boolean)
      .map((x) => x.split("|"));
    for (const [h, b64] of rows) {
      try {
        held[h] = JSON.parse(gunzipSync(Buffer.from(b64, "base64")).toString("utf8"));
      } catch {
        console.warn(`settings ${h}: unreadable`);
      }
    }
    fs.writeFileSync(file, JSON.stringify(held));
    console.log(`settings: ${rows.length} of ${want.size} new values from beta (${Object.keys(held).length} held)`);
  }
}

// ── tapes: live ring dumps ──────────────────────────────────────────────────────────────────

const ringFiles = RINGS.flatMap((p) =>
  !fs.existsSync(p) ? [] : fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith(".json")).map((f) => path.join(p, f)) : [p],
);
const rings: { name: string; f: string; chunks: Replay[]; firstMs: number; lastMs: number }[] = [];
for (const f of ringFiles.sort()) {
  let d: unknown;
  try {
    d = JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    continue;
  }
  const isRing = Array.isArray(d) && d.length > 0 && d.every((b) => b && typeof b === "object" && "seq" in b && "key" in b && Array.isArray((b as { frames?: unknown }).frames));
  if (!isRing) continue;
  const batches = (d as { seq: number; key: boolean; frames: Frame[]; looks?: unknown }[]).sort((a, b) => a.seq - b.seq);
  // A ring dump is a list of batches: one chunk per key batch and the deltas after it (from the first key, as a joining viewer).
  const chunks: Replay[] = [];
  for (const b of batches) {
    if (b.key) chunks.push({ v: 1, frames: [], looks: b.looks });
    const c = chunks[chunks.length - 1];
    if (!c) continue;
    for (const fr of b.frames) if (!c.frames.length || (fr[0] as number) > (c.frames[c.frames.length - 1][0] as number)) c.frames.push(fr);
    if (b.looks && !b.key) c.looks = { ...(c.looks as object), ...(b.looks as object) };
  }
  if (!chunks.length) continue;
  rings.push({ name: path.basename(f, ".json").replace(/^ring-/, ""), f, chunks, ...span(chunks) });
}
// Dumps that joined at the same tick are one join: keep the longest.
let ringNum = 9100;
for (const r of rings.sort((a, b) => a.firstMs - b.firstMs || b.lastMs - a.lastMs)) {
  if (tapes.some((t) => t.kind === "ring" && t.firstMs === r.firstMs)) continue;
  const t: Tape = { id: `ring-${r.name}`, num: ringNum++, kind: "ring", source: r.f, raid: null, firstMs: r.firstMs, lastMs: r.lastMs };
  tapes.push(t);
  writeTape(t, r.chunks, r.firstMs);
}

// ── tapes: saved fixtures ───────────────────────────────────────────────────────────────────

let fxNum = 9500;
if (fs.existsSync(FIXTURES))
  for (const name of fs.readdirSync(FIXTURES).sort()) {
    const dir = path.join(FIXTURES, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const chunks = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".gz"))
      .sort()
      .map((f) => decode(fs.readFileSync(path.join(dir, f))))
      .filter((r): r is Replay => !!r && Array.isArray(r.frames) && r.frames.length > 0);
    if (!chunks.length) continue;
    const t: Tape = { id: `fx-${name}`, num: fxNum++, kind: "fixture", source: dir, raid: null, ...span(chunks) };
    tapes.push(t);
    if (overlapsCaptures(t.firstMs, t.lastMs)) writeTape(t, chunks, t.firstMs);
  }

// ── pairing and sampling ────────────────────────────────────────────────────────────────────

const labelsFile = path.join(CORPUS, "labels.json");
const labels: Record<string, string> = fs.existsSync(labelsFile) ? JSON.parse(fs.readFileSync(labelsFile, "utf8")) : {};

/** Our tile on the tick at or before an epoch (fine units 1/128 tile, as run.mts reads them). */
function tileAt(frames: Frame[], epoch: number): [number, number] | null {
  let lo = 0;
  let hi = frames.length - 1;
  let at = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if ((frames[m][0] as number) <= epoch) {
      at = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  for (let i = Math.max(0, at); i >= 0 && i >= at - 5; i--) {
    const me = (frames[i][2] as unknown[][] | undefined)?.find((a) => Array.isArray(a) && a[0] === "me");
    if (me && typeof me[2] === "number" && typeof me[3] === "number") return [((me[2] as number) & 0x7fffffff) >> 7, (me[3] as number) >> 7];
  }
  return null;
}

const cases: CaseEntry[] = [];
const unpairedTapes: string[] = [];
for (const t of tapes) {
  const frames = readTapeFrames(t);
  let any = false;
  for (const c of capDirs) {
    const inside = c.epochs.filter((e) => e >= t.firstMs && e <= t.lastMs);
    if (!inside.length) continue;
    any = true;
    // Area clusters: the map region we stand in (64x64 tiles) and the plane, from the tape.
    const entries: FrameEntry[] = inside.map((e) => {
      const side = JSON.parse(fs.readFileSync(path.join(c.dir, `${e}.json`), "utf8")) as { plane?: number; mounts?: { group: number }[] };
      const tile = tileAt(frames, e);
      const region = tile ? ((tile[0] >> 6) << 8) | (tile[1] >> 6) : -1;
      const bank = side.mounts?.some((m) => m.group === 12) ?? false;
      return { epochMs: e, region, plane: side.plane ?? 0, tile, bankOpen: bank, area: "" };
    });
    // Per cluster quota (at least 2 each, the rest by size), spread evenly inside each cluster.
    const clusters = new Map<string, FrameEntry[]>();
    for (const f of entries) {
      const k = `${f.region}:${f.plane}`;
      clusters.set(k, [...(clusters.get(k) ?? []), f]);
    }
    const picked: FrameEntry[] = [];
    const ks = [...clusters.keys()].sort((a, b) => clusters.get(b)!.length - clusters.get(a)!.length);
    let left = Math.min(PER_CASE, entries.length);
    const quota = new Map(ks.map((k) => [k, 0]));
    for (const k of ks) if (left > 0) { const q = Math.min(2, clusters.get(k)!.length, left); quota.set(k, q); left -= q; }
    const total = entries.length;
    for (const k of ks) {
      if (left <= 0) break;
      const extra = Math.min(left, Math.round((clusters.get(k)!.length / total) * Math.min(PER_CASE, total)) - quota.get(k)!, clusters.get(k)!.length - quota.get(k)!);
      if (extra > 0) { quota.set(k, quota.get(k)! + extra); left -= extra; }
    }
    for (const k of ks) {
      const list = clusters.get(k)!;
      const q = quota.get(k)!;
      for (let i = 0; i < q; i++) picked.push(list[Math.floor(((i + 0.5) * list.length) / q)]);
    }
    picked.sort((a, b) => a.epochMs - b.epochMs);
    // Copy (hard link) the picked captures into the corpus.
    const dest = path.join(CORPUS, "captures", c.name);
    fs.mkdirSync(dest, { recursive: true });
    for (const f of picked)
      for (const ext of ["png", "json"]) {
        const to = path.join(dest, `${f.epochMs}.${ext}`);
        if (fs.existsSync(to)) continue;
        const from = path.join(c.dir, `${f.epochMs}.${ext}`);
        try {
          fs.linkSync(from, to);
        } catch {
          fs.copyFileSync(from, to);
        }
      }
    for (const f of picked) {
      const key = String(f.region);
      f.area = labels[`${t.id}@${f.epochMs}`] || labels[`${key}:${f.plane}`] || labels[key] || (t.raid ? `${t.raid} (region ${key})` : `region ${key}`);
      if (f.bankOpen && !/bank/i.test(f.area)) f.area = `bank (${f.area})`;
      if (!labels[key] && !labels[`${key}:${f.plane}`]) labels[key] = labels[key] ?? "";
    }
    cases.push({
      id: `${t.id}@${c.name}`,
      tape: t.id,
      tapeNum: t.num,
      kind: t.kind,
      source: t.source,
      raid: t.raid,
      captureDir: c.name,
      capturesInSpan: inside.length,
      frames: picked,
    });
  }
  if (!any) unpairedTapes.push(`${t.id} (${t.kind}, ${new Date(t.firstMs).toISOString()} to ${new Date(t.lastMs).toISOString()})`);
}

function readTapeFrames(t: Tape): Frame[] {
  if (!haveTape(t.id)) return [];
  const out: Frame[] = [];
  for (const c of readTape(t.id)) for (const f of c.frames ?? []) if (!out.length || (f[0] as number) > (out[out.length - 1][0] as number)) out.push(f);
  return out.sort((a, b) => (a[0] as number) - (b[0] as number));
}

// Captures no tape covers, as spans.
const uncovered: string[] = [];
for (const c of capDirs) {
  const out = c.epochs.filter((e) => !tapes.some((t) => haveTape(t.id) && e >= t.firstMs && e <= t.lastMs));
  if (!out.length) continue;
  let from = out[0];
  let prev = out[0];
  let n = 1;
  const flush = () => uncovered.push(`${c.name}: ${new Date(from).toISOString()} to ${new Date(prev).toISOString()} (${n} captures)`);
  for (const e of out.slice(1)) {
    if (e - prev > 60_000) {
      flush();
      from = e;
      n = 0;
    }
    prev = e;
    n++;
  }
  flush();
}

const manifest: Manifest = {
  builtAt: new Date().toISOString(),
  perCase: PER_CASE,
  captureRoot: CAPTURE_ROOT,
  cases,
  unpairedTapes,
  uncoveredCaptures: uncovered,
};
fs.writeFileSync(path.join(CORPUS, "manifest.json"), JSON.stringify(manifest, null, 1));
fs.writeFileSync(labelsFile, JSON.stringify(Object.fromEntries(Object.entries(labels).sort()), null, 1));
console.log(`${cases.length} cases, ${cases.reduce((n, c) => n + c.frames.length, 0)} frames -> ${path.join(CORPUS, "manifest.json")}`);
for (const c of cases) console.log(`  ${c.id.padEnd(40)} ${String(c.frames.length).padStart(3)} of ${c.capturesInSpan}  ${[...new Set(c.frames.map((f) => f.area))].join(", ")}`);
if (unpairedTapes.length) console.log(`tapes without captures:\n  ${unpairedTapes.join("\n  ")}`);
if (uncovered.length) console.log(`captures without a tape:\n  ${uncovered.join("\n  ")}`);

// A contact sheet with one capture per map region, to name areas by in labels.json.
{
  const seen = new Map<string, { file: string; area: string; tile: [number, number] | null }>();
  for (const c of cases)
    for (const f of c.frames) {
      const k = `${f.region}:${f.plane}`;
      if (!seen.has(k)) seen.set(k, { file: path.join(CORPUS, "captures", c.captureDir, `${f.epochMs}.png`), area: f.area, tile: f.tile });
    }
  const W = 400;
  const H = 236;
  const cols = 4;
  const items = [...seen];
  const esc = (x: string) => x.replace(/[<>&"]/g, " ");
  const parts = await Promise.all(
    items.map(async ([k, v], i) => {
      const x = (i % cols) * W;
      const y = Math.floor(i / cols) * (H + 22);
      return [
        { input: Buffer.from(`<svg width="${W}" height="22"><rect width="${W}" height="22" fill="black"/><text x="4" y="16" font-size="14" font-family="sans-serif" fill="yellow">${esc(`${k}  ${v.tile ?? ""}  ${v.area}`)}</text></svg>`), left: x, top: y },
        { input: await sharp(v.file).resize(W, H, { fit: "fill" }).toBuffer(), left: x, top: y + 22 },
      ];
    }),
  );
  if (items.length)
    await sharp({ create: { width: cols * W, height: Math.ceil(items.length / cols) * (H + 22), channels: 3, background: "#000" } })
      .composite(parts.flat())
      .jpeg({ quality: 70 })
      .toFile(path.join(CORPUS, "regions.jpg"));
  console.log(`regions sheet: ${path.join(CORPUS, "regions.jpg")} (labels.json keys: region or region:plane)`);
}
