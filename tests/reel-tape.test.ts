// The v2 tape container (lib/reelTape): frames round-trip exactly, malformed tapes are refused, the decoder
// runs on its own source (as the session loader's worker does), and the checks on what a tape names
// (lib/replayAssetRules): images re-encoded and hashed over pixels, settings by exact bytes, the daily cap,
// and the privacy scrub on a tape whose settings come by reference. No database.
//
// Run: npx tsx --test --test-concurrency=4 tests/reel-tape.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import sharp from 'sharp';

import { decodeTape as decodeAny, decodeTapeSource, decodeTapeV2 as decodeTape, encodeTape, splitMv, type FramesReplay } from '../src/lib/reelTape.ts';
import { readTape, writeTape } from '../src/lib/tapeCodec.ts';
import { canonicalImage, pixelHash, plannedAsks, putSettings, servableImage, settingsValue, tapeRefs, IMAGE_MAX_BYTES, IMAGE_MAX_HEIGHT, IMAGE_MAX_WIDTH } from '../src/lib/replayAssetRules.ts';
import { imageSrc, imageRef, settingsRef } from '../src/lib/replay3d/imageRefs.ts';
import { scrubPrivate } from '../src/lib/replay3d/privacy.ts';
import { infoBoxImages } from '../src/lib/replay3d/overlays/parse.ts';
import { withSettings } from '../src/lib/studio/sessionLoader.ts';

const H = (s: string) => createHash('sha256').update(s).digest('hex');

/** mv as the recorder writes it: [2, mask, time, f, deltas for each set bit (never bit 8)]. */
function mv(seed: number): number[] {
  const out = [2];
  let t = seed % 50;
  for (let r = 0; r < 1 + (seed % 4); r++) {
    const mask = ((seed * 2654435761 + r * 40503) >>> 0) % (1 << 14) & ~(1 << 8);
    t += 3 + r;
    out.push(mask, t, (seed * 7 + r) % 9999);
    for (let k = 0; k < 14; k++) if (mask & (1 << k)) out.push(((seed + k * r) % 41) - 20);
  }
  return out;
}

function sample(): FramesReplay {
  const frames: unknown[][] = [];
  for (let i = 0; i < 40; i++) {
    const ui: Record<string, unknown> = {};
    if (i % 3 === 0) ui.mv = mv(i);
    if (i === 0) ui.rl = { $rl: H('rl') };
    if (i === 0 || i === 17) ui.ibi = { '11': { $img: H('img') } };
    if (i % 7 === 0) ui.inv = [[4151, 1], [-1, 0]];
    if (i === 5) ui.chat = [[0, '', 'hello', null, 1.5]];
    frames.push([1_765_500_000_000 + i * 600 + (i % 2), i < 30 ? 0 : 1, i % 5 ? [['me', -1, 3200, 3200, 0]] : [], i === 3 ? [['me', 5, 16, 1, 2]] : [], [], Object.keys(ui).length ? ui : null, 451_091 + i * 30]);
  }
  return { v: 1, frames, looks: { me: [1, 2, 3] } };
}

test('round trip: decode(encode(frames)) is the same frames, through JSON and gzip too', () => {
  const r = sample();
  const tape = encodeTape(r);
  assert.equal(tape.v, 2);
  assert.ok(!Array.isArray(tape.u.mv[1]), 'mv is sent split');
  assert.deepEqual(decodeTape(JSON.parse(JSON.stringify(tape))), r);
  assert.deepEqual(readTape(writeTape(r)), r);
  assert.deepEqual(decodeTape(encodeTape(r, { split: false })), r);
  const noLooks = { v: 1, frames: r.frames };
  assert.deepEqual(decodeTape(encodeTape(noLooks)), noLooks);
});

test('mv that is not as the recorder writes it is sent plain, and still round-trips', () => {
  assert.equal(splitMv([[1, 2, 3]]), null, 'no leading 2');
  assert.equal(splitMv([[2, 1 << 8, 0, 0, 5]]), null, 'bit 8 never set');
  assert.equal(splitMv([[2, 3, 10, 0, 1]]), null, 'a delta missing');
  assert.equal(splitMv([[2, 0.5, 1, 1]]), null);
  const r: FramesReplay = { v: 1, frames: [[1000, 0, [], [], [], { mv: [7, 'x'] }, 0]] };
  const tape = encodeTape(r);
  assert.ok(Array.isArray(tape.u.mv[1]));
  assert.deepEqual(decodeTape(tape), r);
  assert.deepEqual(splitMv([[2], [2, 0, 5, 9]]), { c: [0, 1], m: [0], t: [5], f: [9], d: Array.from({ length: 14 }, () => []) });
});

test('a real recording, when the fixtures are on this machine, round-trips chunk by chunk', () => {
  const dir = '/home/ahmed/Desktop/Projects/Anvil/replay-fixtures/s13';
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).sort().slice(0, 12)) {
    const r = JSON.parse(gunzipSync(readFileSync(`${dir}/${f}`)).toString()) as FramesReplay;
    for (const fr of r.frames) if (fr[5] && typeof fr[5] === 'object' && Object.keys(fr[5]).length === 0) fr[5] = null;
    assert.deepEqual(readTape(writeTape(r))?.frames, r.frames, f);
  }
});

test('malformed tapes are refused, never half read', () => {
  const good = encodeTape(sample());
  const bad = (patch: (t: Record<string, unknown>) => void) => {
    const t = JSON.parse(JSON.stringify(good)) as Record<string, unknown>;
    patch(t);
    return decodeTape(t);
  };
  assert.equal(decodeTape(null), null);
  assert.equal(decodeTape({ v: 1, frames: [] }), null, 'a v1 replay is not a tape');
  assert.equal(bad((t) => (t.n = 41)), null, 'columns shorter than n');
  assert.equal(bad((t) => (t.n = 1e9)), null);
  assert.equal(bad((t) => (t.p = [[0, 1e9]])), null, 'a plane run past n');
  assert.equal(bad((t) => (t.p = [[0, 10]])), null, 'runs short of n');
  assert.equal(bad((t) => ((t.u as Record<string, unknown>).inv = [[0, 0], [1, 2]])), null, 'an index gap of 0');
  assert.equal(bad((t) => ((t.u as Record<string, unknown>).inv = [[45], [1]])), null, 'an index past n');
  assert.equal(bad((t) => ((t.u as Record<string, unknown>).inv = [[0, 1], [1]])), null, 'indexes and values differ');
  assert.equal(bad((t) => (((t.u as Record<string, [unknown, Record<string, unknown>]>).mv[1].c as number[])[0] = 99)), null, 'mv records short');
  assert.equal(bad((t) => (((t.u as Record<string, [unknown, Record<string, unknown>]>).mv[1].d as unknown[]).length = 3)), null);
  assert.equal(bad((t) => ((t.t as unknown[])[3] = 'x')), null);
  assert.equal(readTape(Buffer.from('not gzip')), null);
});

test('the decoder needs nothing from outside: its own source decodes the same (the worker runs it)', () => {
  const fromSource = new Function(`${decodeTapeSource()}\nreturn decodeTape;`)() as typeof decodeAny;
  const tape = JSON.parse(JSON.stringify(encodeTape(sample())));
  assert.deepEqual(fromSource(2, tape), decodeTape(tape));
  assert.deepEqual(fromSource(1, sample()), decodeAny(1, sample()));
  assert.equal(fromSource(3, tape), null);
});

test('references: only exact shapes; images by URL; no inline image is drawn', () => {
  const h = H('x');
  assert.equal(imageRef({ $img: h }), h);
  assert.equal(imageRef({ $img: h, more: 1 }), null);
  assert.equal(settingsRef({ $rl: h }), h);
  assert.equal(settingsRef({ $rl: '../x' }), null);
  assert.equal(imageSrc({ $img: h }), `/api/replays/img/${h}`);
  assert.equal(imageSrc('iVBORw0KGgo='), null);
  const m = infoBoxImages([[0, 0, [], [], [], { ibi: { '11': { $img: h }, '22': 'iVBORw0KGgo=' } }, 0]]);
  assert.equal(m.get('11'), `/api/replays/img/${h}`);
  assert.equal(m.has('22'), false);
  // Reel keys each image by its own hash.
  assert.equal(infoBoxImages([[0, 0, [], [], [], { ibi: { [h]: { $img: h } } }, 0]]).get(h), `/api/replays/img/${h}`);
});

/** A PNG of random-ish pixels, and their hash as lib/reelTape says a recorder computes it (ARGB ints). */
async function icon(w: number, h: number, seed = 1, opts: { palette?: boolean } = {}) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = opts.palette ? ((i >> 2) % 3) * 100 : (i * 31 + seed * 17 + ((i * i) % 7)) & 255;
  if (opts.palette) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const png = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).png(opts.palette ? { palette: true, colours: 4, dither: 0 } : {}).toBuffer();
  const java = Buffer.alloc(8 + rgba.length);
  java.writeUInt32BE(w, 0);
  java.writeUInt32BE(h, 4);
  for (let i = 0; i < rgba.length; i += 4) java.set([rgba[i + 3], rgba[i], rgba[i + 1], rgba[i + 2]], 8 + i);
  return { png, rgba, hash: createHash('sha256').update(java).digest('hex') };
}

test('images: decoded and written again by the site, hashed over pixels whatever encoder wrote them', async () => {
  const a = await icon(36, 32);
  const c = await canonicalImage(a.png);
  assert.ok(c);
  assert.equal(c.hash, a.hash, 'the hash a recorder computes from BufferedImage.getRGB');
  assert.equal(c.hash, pixelHash(36, 32, a.rgba));
  assert.ok(servableImage(c.png));
  // The same pixels from another encoder (max compression): the same hash.
  const again = await canonicalImage(await sharp(a.rgba, { raw: { width: 36, height: 32, channels: 4 } }).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer());
  assert.equal(again?.hash, a.hash);
  // A palette PNG decodes to the same pixels as its colours.
  const p = await icon(16, 16, 1, { palette: true });
  assert.equal((await canonicalImage(p.png))?.hash, p.hash);
});

test('images: anything but a PNG within the limits is refused (size, sides, format, a lying header, trailing junk kept out)', async () => {
  assert.equal(await canonicalImage((await icon(IMAGE_MAX_WIDTH + 1, 2)).png), null, 'too wide');
  assert.equal(await canonicalImage((await icon(2, IMAGE_MAX_HEIGHT + 1)).png), null, 'too tall');
  const big = Buffer.concat([(await icon(64, 64)).png, Buffer.alloc(IMAGE_MAX_BYTES)]);
  assert.equal(await canonicalImage(big), null, 'over the bytes cap');
  // A plugin's map sprite (Nexus Map's world map, 478 x 272) is taken and served.
  const map = await icon(478, 272, 3, { palette: true });
  const m = await canonicalImage(map.png);
  assert.equal(m?.hash, map.hash);
  assert.ok(m && servableImage(m.png));
  assert.equal(await canonicalImage(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#f00' } }).jpeg().toBuffer()), null);
  const a = await icon(8, 8);
  const lying = Buffer.from(a.png);
  lying.writeUInt32BE(4000, 16);
  assert.equal(await canonicalImage(lying), null, 'header says 4000 wide');
  const broken = Buffer.concat([a.png.subarray(0, 40), Buffer.alloc(30)]);
  assert.equal(await canonicalImage(broken), null);
  // Bytes after the image end never reach the store: what is kept is the site's own PNG.
  const padded = Buffer.concat([a.png, Buffer.from('<script>alert(1)</script>')]);
  const c = await canonicalImage(padded);
  assert.ok(!c || !c.png.includes(Buffer.from('<script>')));
  assert.equal(servableImage(Buffer.from('<html>')), false);
});

test('settings: exactly the bytes the hash names, a JSON object; World Hider read from it', () => {
  const on = Buffer.from(JSON.stringify({ worldhider: '', 'runelite.externalPlugins': 'world-hider' }));
  assert.deepEqual(settingsValue(on, H(on.toString())), { worldHider: true });
  assert.deepEqual(settingsValue(Buffer.from('{}'), H('{}')), { worldHider: false });
  assert.equal(settingsValue(on, H('other')), null);
  assert.equal(settingsValue(Buffer.from('[1]'), H('[1]')), null);
  assert.equal(settingsValue(Buffer.from('{oops'), H('{oops')), null);
});

test('what a tape names; settings put back in, a missing value left out', () => {
  const r = sample();
  const refs = tapeRefs(r.frames);
  assert.deepEqual([...refs.img], [H('img')]);
  assert.deepEqual([...refs.rl], [H('rl')]);
  // Plugins' interface sprites (wsi) are named the same way and asked for with the info box images.
  const w = tapeRefs([[0, 0, [], [], [], { wsi: { '-18200': { $img: H('map') }, '-18100': 'not a ref' }, ibi: { k: { $img: H('img') } } }, 0]]);
  assert.deepEqual([...w.img].sort(), [H('img'), H('map')].sort());
  // The POH plugin's minimap icons ([x, y, ref, ...]) name their pictures the same way.
  const p = tapeRefs([[0, 0, [], [], [], { poh: [1567168, 37568, { $img: H('altar') }, 1, 2, 'not a ref'] }, 0]]);
  assert.deepEqual([...p.img], [H('altar')]);
  const viewed = withSettings(r, new Map([[H('rl'), { a: '1' }]]));
  assert.deepEqual((viewed.frames[0][5] as Record<string, unknown>).rl, { a: '1' });
  assert.deepEqual((r.frames[0][5] as Record<string, unknown>).rl, { $rl: H('rl') }, 'the held chunk is not changed');
  assert.equal('rl' in (withSettings(r, new Map()).frames[0][5] as object), false);
  const copy = structuredClone(r);
  putSettings(copy.frames, new Map());
  assert.equal('rl' in (copy.frames[0][5] as object), false);
});

test('settings are put back only where they change, and what that costs is counted', () => {
  const A = H('A');
  const B = H('B');
  const fr = (refs: (string | null)[]) => refs.map((h, i) => [i, 0, [], [], [], h ? { rl: { $rl: h } } : { inv: [] }, 0]) as unknown[][];
  const values = new Map([[A, { value: { a: 1 }, size: 1000 }], [B, { value: { b: 1 }, size: 10 }]]);
  const same = fr([A, A, A, A, A]);
  assert.equal(putSettings(same, values), 1000, 'named five times, put in once');
  assert.equal(same.filter((f) => 'rl' in (f[5] as object)).length, 1);
  const alt = fr([A, B, A, null, A]);
  assert.equal(putSettings(alt, values), 2010, "a frame naming nothing leaves the settings as they were");
  assert.deepEqual(alt.map((f) => (f[5] as Record<string, unknown>).rl ?? null), [{ a: 1 }, { b: 1 }, { a: 1 }, null, null]);
  assert.equal(tapeRefs(fr([A, B, null, A])).rlFrames, 3);
});

test('asks within the day’s cap; what was asked is asked again', () => {
  assert.deepEqual(plannedAsks(['a', 'b', 'c'], new Set(), 0, 10), { need: ['a', 'b', 'c'], fresh: ['a', 'b', 'c'] });
  assert.deepEqual(plannedAsks(['a', 'b', 'c'], new Set(['b']), 9, 10), { need: ['b', 'a'], fresh: ['a'] });
  assert.deepEqual(plannedAsks(['a'], new Set(), 12, 10), { need: [], fresh: [] });
});

test('the scrub on a tape: settings by reference go by their stored World Hider, unknown counts as on', () => {
  const frames = (rl: unknown) => [[0, 0, [], [], [], { rl, chat: [[0, '', 'w302 anyone'], [3, 'Pal', 'a pm']] }, 0]] as unknown[][];
  const off = frames({ $rl: H('off') });
  const s1 = scrubPrivate(off, null, (h) => (h === H('off') ? false : null));
  assert.equal(s1.hider, false);
  assert.deepEqual((off[0][5] as Record<string, unknown>).chat, [[0, '', 'w302 anyone']], 'World Hider off: worlds kept; the PM gone');
  const unknown = frames({ $rl: H('nobody') });
  const s2 = scrubPrivate(unknown, false, () => null);
  assert.equal(s2.hider, true);
  assert.deepEqual((unknown[0][5] as Record<string, unknown>).chat, [[0, '', 'wXXX anyone']]);
  // Through the container: scrubbed frames written again still decode to them.
  const r = { v: 1, frames: frames({ $rl: H('nobody') }) };
  scrubPrivate(r.frames, null);
  assert.deepEqual(readTape(writeTape(r))?.frames, r.frames);
});

test('a stored recording keeps neither the co-stream hashes (grp) nor the drawn overlays (ov); the rest stays', () => {
  const frames: unknown[][] = [
    [1, 0, [], [], [], { grp: ['0123456789abcdef', ''], ov: ['Quest Helper/QuestHelperOverlay'], eq: [1], ph: [['n1', 8370, 1]] }, 10],
    [2, 0, [], [], [], { ov: ['Tick Counter/TickCounterOverlay'] }, 11],
    [3, 0, [], [], [], null, 12],
  ];
  const r = scrubPrivate(frames, false);
  assert.equal(r.changed, true);
  for (const f of frames) {
    const u = f[5] as Record<string, unknown> | null;
    assert.ok(!u || (!('grp' in u) && !('ov' in u)));
  }
  assert.deepEqual((frames[0][5] as Record<string, unknown>).eq, [1]);
  assert.deepEqual((frames[0][5] as Record<string, unknown>).ph, [['n1', 8370, 1]]);
});
