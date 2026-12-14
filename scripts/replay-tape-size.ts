/**
 * Tape size maths: a folder of recorded v1 session chunks (NNNN.gz, as the first scene-replay plugin sent
 * them) written again the way the Anvil Reel plugin writes the v2 container (lib/reelTape), one step at a
 * time, with each step's MB/h and kbps. No database.
 *
 *   npx tsx scripts/replay-tape-size.ts <dir>
 *
 * Steps: v1 as stored; images by reference (only the boxes each chunk shows); columnar; `rl` by reference;
 * `mv` split. Also what is uploaded once (images once ever, rl values once a user) and a round-trip check.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';

import { decodeTape, encodeTape, type FramesReplay } from '../src/lib/reelTape';

const dir = process.argv[2];
if (!dir) throw new Error('usage: replay-tape-size.ts <dir>');

const files = readdirSync(dir).filter((f) => f.endsWith('.gz')).sort();
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const gz = (x: unknown) => gzipSync(Buffer.from(JSON.stringify(x))).length;
const uiOf = (f: unknown[]) => (f[5] && typeof f[5] === 'object' && !Array.isArray(f[5]) ? (f[5] as Record<string, unknown>) : null);

const steps = { v1: 0, images: 0, columnar: 0, rlRef: 0, mvSplit: 0 };
const imagesOnce = new Map<string, number>();
const rlOnce = new Map<string, number>();
let first = Infinity;
let last = -Infinity;
let roundTripOk = true;
const encodeMs: number[] = [];

for (const f of files) {
  const raw = readFileSync(join(dir, f));
  steps.v1 += raw.length;
  const r = JSON.parse(gunzipSync(raw).toString()) as FramesReplay;
  // Normalised as v2 frames come back: 7 elements, ui null when empty.
  for (const fr of r.frames) {
    while (fr.length < 7) fr.push(fr.length === 5 ? null : fr.length === 6 ? 0 : []);
    const u = uiOf(fr);
    if (u && Object.keys(u).length === 0) fr[5] = null;
    first = Math.min(first, fr[0] as number);
    last = Math.max(last, fr[0] as number);
  }
  // 1. Images: references, only for the boxes this chunk shows; each PNG once ever.
  const shown = new Set<string>();
  for (const fr of r.frames) {
    const ib = uiOf(fr)?.ib;
    if (Array.isArray(ib)) for (const b of ib) if (Array.isArray(b)) shown.add(String(b[3]));
  }
  for (const fr of r.frames) {
    const u = uiOf(fr);
    if (!u?.ibi || typeof u.ibi !== 'object') continue;
    const refs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(u.ibi as Record<string, string>)) {
      if (!shown.has(k)) continue;
      const h = sha(v);
      imagesOnce.set(h, Buffer.from(v, 'base64').length);
      refs[k] = { $img: h };
    }
    if (Object.keys(refs).length) u.ibi = refs;
    else delete u.ibi;
    if (Object.keys(u).length === 0) fr[5] = null;
  }
  steps.images += gz(r);
  // 2. Columnar, nothing packed or referenced.
  steps.columnar += gz(encodeTape(r, { split: false }));
  // 3. rl by reference (the value uploaded once a user).
  for (const fr of r.frames) {
    const u = uiOf(fr);
    if (!u?.rl) continue;
    const json = JSON.stringify(u.rl);
    const h = sha(json);
    rlOnce.set(h, gzipSync(Buffer.from(json)).length);
    u.rl = { $rl: h };
  }
  steps.rlRef += gz(encodeTape(r, { split: false }));
  // 4. mv split: the container as Reel sends it.
  const t0 = performance.now();
  const tape = encodeTape(r);
  const bytes = gzipSync(Buffer.from(JSON.stringify(tape)));
  encodeMs.push(performance.now() - t0);
  steps.mvSplit += bytes.length;
  const back = decodeTape(2, JSON.parse(gunzipSync(bytes).toString()));
  if (!back || !isDeepStrictEqual(back.frames, r.frames)) roundTripOk = false;
}

const hours = (last - first) / 3_600_000;
const sec = hours * 3600;
const row = (name: string, n: number) => console.log(`${name.padEnd(34)} ${(n / 1e6).toFixed(1).padStart(6)} MB  ${(n / 1e6 / hours).toFixed(2).padStart(6)} MB/h  ${((n * 8) / sec / 1000).toFixed(1).padStart(6)} kbps`);
console.log(`${files.length} chunks, ${hours.toFixed(2)} h`);
row('v1 as stored (gzip)', steps.v1);
row('+ images by reference', steps.images);
row('+ columnar', steps.columnar);
row('+ rl by reference', steps.rlRef);
row('+ mv split (v2, as Reel sends)', steps.mvSplit);
const img = [...imagesOnce.values()].reduce((a, b) => a + b, 0);
const rl = [...rlOnce.values()].reduce((a, b) => a + b, 0);
console.log(`uploaded once: ${imagesOnce.size} images (${(img / 1024).toFixed(0)} KB, shared by everyone), ${rlOnce.size} rl values (${(rl / 1024).toFixed(0)} KB gz, once a user)`);
encodeMs.sort((a, b) => a - b);
console.log(`encode+gzip per chunk (reference writer, node): median ${encodeMs[encodeMs.length >> 1].toFixed(1)} ms`);
console.log(`round trip (decode(encode(frames)) deep-equal): ${roundTripOk ? 'ok' : 'MISMATCH'}`);
