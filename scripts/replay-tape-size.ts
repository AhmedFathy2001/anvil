/**
 * Tape size maths over a folder of recorded session chunks (NNNN.gz, as stored): what the info box
 * image sharing (lib/replayImages) saves, and estimates for further ideas. No database, no bucket: every
 * shareable image counts as stored.
 *
 *   npx tsx scripts/replay-tape-size.ts <dir> [--extra]
 *
 * --extra also estimates other compressors (xz and zstd CLIs, brotli), dropping fields, and longer chunks.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gunzipSync, gzipSync } from 'node:zlib';

import { planImages } from '../src/lib/replayImages';

const dir = process.argv[2];
const extra = process.argv.includes('--extra');
if (!dir) throw new Error('usage: replay-tape-size.ts <dir> [--extra]');

type Frame = unknown[];
type Tape = { frames: Frame[]; [k: string]: unknown };

const files = readdirSync(dir).filter((f) => f.endsWith('.gz')).sort();
const MB = (n: number) => n / 1e6;
const gz = (t: unknown) => gzipSync(Buffer.from(JSON.stringify(t))).length;
const ui = (f: Frame) => (f[5] && typeof f[5] === 'object' && !Array.isArray(f[5]) ? (f[5] as Record<string, unknown>) : null);

let before = 0;
let after = 0;
let first = Infinity;
let last = -Infinity;
const shared = new Map<string, number>();
let rlFrames = 0;
let rlRepeats = 0;
let afterRlDrop = 0;
const tapes: Tape[] = [];
// Inline image data left behind (too big or not PNG) and other long base64 strings anywhere in a frame.
let leftInline = 0;
const otherB64 = new Map<string, number>();

const walk = (v: unknown, path: string) => {
  if (typeof v === 'string') {
    if (v.length > 200 && /^[A-Za-z0-9+/]+=*$/.test(v) && !path.startsWith('.ibi')) otherB64.set(path, (otherB64.get(path) ?? 0) + v.length);
  } else if (Array.isArray(v)) v.forEach((x) => walk(x, `${path}[]`));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${/^-?\d+$/.test(k) ? '#' : k}`);
};

for (const f of files) {
  const raw = readFileSync(join(dir, f));
  before += raw.length;
  const tape = JSON.parse(gunzipSync(raw).toString()) as Tape;
  for (const fr of tape.frames) {
    if (typeof fr[0] === 'number') {
      first = Math.min(first, fr[0]);
      last = Math.max(last, fr[0]);
    }
    const u = ui(fr);
    if (u) walk(u, '');
  }
  const plan = planImages(tape.frames);
  for (const [h, png] of plan.images) shared.set(h, png.length);
  plan.swap(new Set(plan.images.keys()));
  for (const fr of tape.frames) {
    const ibi = ui(fr)?.ibi;
    if (ibi && typeof ibi === 'object') for (const v of Object.values(ibi)) if (typeof v === 'string') leftInline += v.length;
  }
  after += gz(tape);
  // Phase 2 check: an `rl` the same as the chunk's previous one.
  let prev: string | null = null;
  const dropped = structuredClone(tape);
  for (const fr of dropped.frames) {
    const u = ui(fr);
    if (!u || !('rl' in u)) continue;
    rlFrames++;
    const s = JSON.stringify(u.rl);
    if (s === prev) {
      rlRepeats++;
      delete u.rl;
    }
    prev = s;
  }
  afterRlDrop += gz(dropped);
  if (extra) tapes.push(tape);
}

const hours = (last - first) / 3_600_000;
const sharedBytes = [...shared.values()].reduce((a, b) => a + b, 0);
console.log(`chunks ${files.length}, ${hours.toFixed(2)} h recorded`);
console.log(`before: ${MB(before).toFixed(1)} MB, ${(MB(before) / hours).toFixed(1)} MB/h`);
console.log(`after image sharing: ${MB(after).toFixed(1)} MB, ${(MB(after) / hours).toFixed(1)} MB/h (${((1 - after / before) * 100).toFixed(1)}% less)`);
console.log(`shared images: ${shared.size}, ${(sharedBytes / 1024).toFixed(1)} KB stored once (not charged to anyone)`);
console.log(`image base64 left inline (too big / not PNG): ${leftInline} chars`);
console.log(`other long base64 fields: ${otherB64.size ? JSON.stringify(Object.fromEntries(otherB64)) : 'none'}`);
console.log(`rl: ${rlFrames} frames carry it, ${rlRepeats} repeat the chunk's previous value; dropping those: ${MB(afterRlDrop).toFixed(2)} MB (${(((after - afterRlDrop) / after) * 100).toFixed(2)}% of after)`);

if (extra) {
  const rate = (n: number) => `${MB(n).toFixed(1)} MB, ${(MB(n) / hours).toFixed(1)} MB/h`;
  const json = tapes.map((t) => Buffer.from(JSON.stringify(t)));
  const sum = (fn: (b: Buffer) => number) => json.reduce((a, b) => a + fn(b), 0);
  console.log(`\n-- compressors, per chunk, after image sharing --`);
  console.log(`gzip -6:       ${rate(sum((b) => gzipSync(b).length))}`);
  console.log(`gzip -9:       ${rate(sum((b) => gzipSync(b, { level: 9 }).length))}`);
  console.log(`brotli q5:     ${rate(sum((b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length))}`);
  console.log(`brotli q9:     ${rate(sum((b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 22 } }).length))}`);
  console.log(`zstd -3:       ${rate(sum((b) => execFileSync('zstd', ['-3', '-c', '-q'], { input: b }).length))}`);
  console.log(`zstd -19:      ${rate(sum((b) => execFileSync('zstd', ['-19', '-c', '-q'], { input: b }).length))}`);
  console.log(`xz -6:         ${rate(sum((b) => execFileSync('xz', ['-6', '-c'], { input: b }).length))}`);

  console.log(`\n-- a field dropped from every frame (gzip, after image sharing): the most delta coding could save --`);
  for (const k of ['mv', 'ib', 'wf', 'w162', 'rl', 'cam']) {
    const n = tapes.reduce((a, t) => a + gz({ ...t, frames: t.frames.map((fr) => (ui(fr) && k in ui(fr)! ? [...fr.slice(0, 5), Object.fromEntries(Object.entries(ui(fr)!).filter(([x]) => x !== k)), ...fr.slice(6)] : fr)) }), 0);
    console.log(`without ${k.padEnd(5)} ${rate(n)} (${(((after - n) / after) * 100).toFixed(1)}% less)`);
  }

  console.log(`\n-- longer chunks: N chunks joined, each later chunk's first frame keeping only HUD fields that changed --`);
  for (const n of [2, 4, 8]) {
    let total = 0;
    for (let i = 0; i < tapes.length; i += n) {
      const group = tapes.slice(i, i + n);
      const state: Record<string, string> = {};
      const frames: Frame[] = [];
      for (const [j, t] of group.entries()) {
        for (const [fi, fr] of t.frames.entries()) {
          const u = ui(fr);
          if (j > 0 && fi === 0 && u) {
            const kept = Object.fromEntries(Object.entries(u).filter(([k, v]) => state[k] !== JSON.stringify(v)));
            frames.push([...fr.slice(0, 5), kept, ...fr.slice(6)]);
          } else frames.push(fr);
          if (u) for (const [k, v] of Object.entries(u)) state[k] = JSON.stringify(v);
        }
      }
      const looks = Object.assign({}, ...group.map((t) => t.looks ?? {}));
      total += gz({ ...group[0], looks, frames });
    }
    console.log(`${n} chunks (${(45 * n) / 60} min): ${rate(total)} (${(((after - total) / after) * 100).toFixed(1)}% less)`);
  }
}
