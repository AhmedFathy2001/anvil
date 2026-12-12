// Info box images stored once instead of in every chunk (lib/replayImages, lib/replayImageStore,
// replay3d/imageRefs): what is taken out, what stays inline, the references put in their place, and
// the viewer reading both new tapes and old ones that carry the images inline. No database.
//
// Run: npx tsx --test --test-concurrency=4 tests/replay-images.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { imageKey, MAX_SIDE, planImages, pngSize, referencedImages, servableImage, sharedPng } from '../src/lib/replayImages.ts';
import { prepareImages, shareImages, setImageStoreForTests, type ImageStore } from '../src/lib/replayImageStore.ts';
import { imageRef, imageSrc, imageUrl, IMAGE_REF } from '../src/lib/replay3d/imageRefs.ts';
import { infoBoxImages } from '../src/lib/replay3d/overlays/parse.ts';

/** A PNG's signature and IHDR (all the checks read), `seed` making each one's bytes differ. */
function png(w: number, h: number, seed = 0): Buffer {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(w, 8);
  ihdr.writeUInt32BE(h, 12);
  ihdr.set([8, 6, 0, 0, 0], 16);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.from([seed & 255, 0, 0, 0, 0, 0, 0, 0])]);
}
const b64 = (b: Buffer) => b.toString('base64');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const frame = (ms: number, ui: Record<string, unknown> | null) => [ms, 0, [], [], [], ui, 0];

const A = png(36, 32, 1);
const B = png(32, 32, 2);
const BIG = png(MAX_SIDE + 1, 20, 3);

test('pngSize reads a PNG header; anything else is not a PNG', () => {
  assert.deepEqual(pngSize(A), [36, 32]);
  assert.equal(pngSize(Buffer.from('GIF89a........................................')), null);
  assert.equal(pngSize(A.subarray(0, 20)), null);
});

test('only a small real PNG is shared: big ones, non-PNGs and bad base64 stay inline', () => {
  assert.deepEqual(sharedPng(b64(A)), A);
  assert.equal(sharedPng(b64(BIG)), null, 'bigger than an icon: never shared');
  assert.equal(sharedPng(b64(Buffer.from('not a png at all, just some bytes here'))), null);
  assert.equal(sharedPng('not base64!'), null);
  assert.equal(sharedPng(''), null);
  assert.equal(sharedPng(42), null);
});

test('planImages takes each image once and swaps only what was stored, in place', () => {
  const frames = [
    frame(0, { ib: [['X', '', 'null', '11']], ibi: { '11': b64(A), '22': b64(B), '33': b64(BIG), '44': 'junk!' } }),
    frame(600, { ibi: { '11': b64(A) } }),
    frame(1200, null),
    [1800, 0, [], [], []],
  ];
  const plan = planImages(frames);
  assert.deepEqual([...plan.images.keys()].sort(), [sha(A), sha(B)].sort());
  // B failed to store: it stays inline, A is named.
  const n = plan.swap(new Set([sha(A)]));
  assert.equal(n, 2);
  const ibi0 = (frames[0][5] as { ibi: Record<string, unknown> }).ibi;
  assert.deepEqual(ibi0['11'], { [IMAGE_REF]: sha(A) });
  assert.equal(ibi0['22'], b64(B));
  assert.equal(ibi0['33'], b64(BIG));
  assert.equal(ibi0['44'], 'junk!');
  assert.deepEqual((frames[1][5] as { ibi: Record<string, unknown> }).ibi['11'], { [IMAGE_REF]: sha(A) });
  assert.deepEqual([...referencedImages(frames)], [sha(A)]);
  // A tape already holding references plans nothing more.
  assert.equal(planImages(frames).images.size, 1, 'only B, still inline');
});

test('references: exact shape only; a source for inline, referenced and broken values', () => {
  const h = sha(A);
  assert.equal(imageRef({ [IMAGE_REF]: h }), h);
  assert.equal(imageRef({ [IMAGE_REF]: h, x: 1 }), null);
  assert.equal(imageRef({ [IMAGE_REF]: 'ABC' }), null);
  assert.equal(imageRef({ [IMAGE_REF]: '../../etc/passwd' }), null);
  assert.equal(imageRef([h]), null);
  assert.equal(imageSrc({ [IMAGE_REF]: h }), `/api/replays/img/${h}`);
  assert.equal(imageUrl(h), `/api/replays/img/${h}`);
  assert.equal(imageSrc(b64(A)), `data:image/png;base64,${b64(A)}`);
  assert.equal(imageSrc('"><script>'), null);
  assert.equal(imageSrc(null), null);
  assert.equal(imageKey(h), `replays/img/${h}.png`);
});

test('the viewer reads old inline tapes, new referenced ones and a mix, first value kept', () => {
  const old = [frame(0, { ibi: { '11': b64(A) } })];
  assert.equal(infoBoxImages(old).get('11'), `data:image/png;base64,${b64(A)}`);
  const now = [frame(0, { ibi: { '11': { [IMAGE_REF]: sha(A) }, '22': b64(B) } }), frame(600, { ibi: { '11': b64(B), '33': { [IMAGE_REF]: 'bad' } } })];
  const m = infoBoxImages(now);
  assert.equal(m.get('11'), `/api/replays/img/${sha(A)}`);
  assert.equal(m.get('22'), `data:image/png;base64,${b64(B)}`);
  assert.equal(m.has('33'), false, 'a broken reference is no image (the name fallback draws)');
});

test('the route serves only those exact bytes, and only a small PNG', () => {
  assert.equal(servableImage(sha(A), A), true);
  assert.equal(servableImage(sha(B), A), false, 'bytes that are not the address');
  assert.equal(servableImage(sha(BIG), BIG), false);
  const notPng = Buffer.from('hello');
  assert.equal(servableImage(sha(notPng), notPng), false);
  assert.equal(servableImage(sha(A).toUpperCase(), A), false);
  assert.equal(servableImage(sha(A), null), false);
});

/** An in-memory image store counting what is asked of it. */
function memStore(fail = false) {
  const objects = new Map<string, Buffer>();
  const calls = { has: 0, put: 0 };
  const store: ImageStore = {
    has: async (k) => {
      calls.has++;
      if (fail) throw new Error('down');
      return objects.has(k);
    },
    put: async (k, b) => {
      calls.put++;
      objects.set(k, b);
    },
    get: async (k) => objects.get(k) ?? null,
  };
  return { store, objects, calls };
}

test('shareImages: stored once, a repeat costs nothing, the tape names it', async () => {
  setImageStoreForTests(undefined);
  const m = memStore();
  const t1 = [frame(0, { ibi: { '11': b64(A), '22': b64(B) } })];
  assert.equal(await shareImages(t1, m.store), 2);
  assert.equal(m.calls.put, 2);
  assert.deepEqual(m.objects.get(imageKey(sha(A))), A);
  // The next chunk carries the same images: known in this process, so no HEAD and no PUT.
  const t2 = [frame(0, { ibi: { '11': b64(A), '22': b64(B) } })];
  assert.equal(await shareImages(t2, m.store), 2);
  assert.equal(m.calls.put, 2);
  assert.equal(m.calls.has, 2);
  assert.deepEqual(t1, t2);
  setImageStoreForTests(undefined);
});

test('shareImages: one already in the store (another process put it) is not written again', async () => {
  setImageStoreForTests(undefined);
  const m = memStore();
  m.objects.set(imageKey(sha(A)), A);
  assert.equal(await shareImages([frame(0, { ibi: { '11': b64(A) } })], m.store), 1);
  assert.equal(m.calls.put, 0);
  setImageStoreForTests(undefined);
});

test('shareImages: a store that is down or missing leaves the tape whole and inline', async () => {
  setImageStoreForTests(undefined);
  const m = memStore(true);
  const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [String(i), b64(png(16, 16, i))]));
  const t = [frame(0, { ibi: { ...many } })];
  assert.equal(await shareImages(t, m.store), 0);
  assert.deepEqual((t[0][5] as { ibi: unknown }).ibi, many);
  assert.ok(m.calls.has <= 8, `stops trying after the first failure (asked ${m.calls.has})`);
  const t2 = [frame(0, { ibi: { '11': b64(A) } })];
  assert.equal(await shareImages(t2, null), 0);
  assert.equal((t2[0][5] as { ibi: Record<string, unknown> }).ibi['11'], b64(A));
  setImageStoreForTests(undefined);
});

test('prepareImages uploads first and swaps into the same tape later (the live path scrubs in between)', async () => {
  setImageStoreForTests(undefined);
  const m = memStore();
  const t = [frame(0, { ibi: { '11': b64(A) }, chat: [] })];
  const prep = await prepareImages(t, m.store);
  assert.equal(m.calls.put, 1);
  assert.equal((t[0][5] as { ibi: Record<string, unknown> }).ibi['11'], b64(A), 'nothing swapped yet');
  delete (t[0][5] as Record<string, unknown>).chat;
  assert.equal(prep.swap(t), 1);
  assert.deepEqual((t[0][5] as { ibi: Record<string, unknown> }).ibi['11'], { [IMAGE_REF]: sha(A) });
  // A tape with no images never touches the store.
  const none = memStore(true);
  assert.equal((await prepareImages([frame(0, { ib: [] })], none.store)).swap([]), 0);
  assert.equal(none.calls.has, 0);
  setImageStoreForTests(undefined);
});
