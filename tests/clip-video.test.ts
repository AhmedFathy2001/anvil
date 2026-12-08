// lib/clipVideo against a fake store: keys under the owner, bytes counted, nothing left behind on a
// failure. No R2, no ffmpeg, no database.
// Run: npx tsx --test tests/clip-video.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIP_CACHE_CONTROL, clipVideoKeys, storeClipVideo, type ClipVideoDeps } from '../src/lib/clipVideo';
import { CLIP_STORE_MAX_BYTES } from '../src/lib/clipStorageRules';

function fakeStore(opts: { video?: number; poster?: number | null; failOn?: RegExp; remuxNull?: boolean } = {}) {
  const objects = new Map<string, { bytes: number; type: string; cache: string }>();
  const deleted: string[] = [];
  const deps: ClipVideoDeps = {
    remux: async () =>
      opts.remuxNull ? null : { video: Buffer.alloc(opts.video ?? 1000), poster: opts.poster === null ? null : Buffer.alloc(opts.poster ?? 50) },
    put: async (key, body, type, o) => {
      if (opts.failOn?.test(key)) throw new Error('store said no');
      objects.set(key, { bytes: body.byteLength, type, cache: o.cacheControl });
    },
    del: async (keys) => {
      for (const k of keys) {
        deleted.push(k);
        objects.delete(k);
      }
    },
    random: () => 'AAAAAAAAAAAAAAAAAAAAAAAA',
  };
  return { deps, objects, deleted };
}

test('stores the MP4 and poster under the owner, counts both', async () => {
  const s = fakeStore({ video: 1000, poster: 50 });
  const r = await storeClipVideo(s.deps, 7, new ArrayBuffer(10));
  assert.deepEqual(r, { videoKey: 'clips/7/AAAAAAAAAAAAAAAAAAAAAAAA.mp4', posterKey: 'clips/7/AAAAAAAAAAAAAAAAAAAAAAAA.jpg', videoBytes: 1050 });
  assert.equal(s.objects.get(r!.videoKey)!.type, 'video/mp4');
  assert.equal(s.objects.get(r!.posterKey!)!.type, 'image/jpeg');
  assert.equal(s.objects.get(r!.videoKey)!.cache, CLIP_CACHE_CONTROL);
  assert.ok(!/public|immutable/.test(CLIP_CACHE_CONTROL), 'no shared or permanent cache copy of a clip');
});

test('no poster: the video alone is kept and counted', async () => {
  const s = fakeStore({ video: 1000, poster: null });
  const r = await storeClipVideo(s.deps, 7, new ArrayBuffer(10));
  assert.equal(r!.posterKey, null);
  assert.equal(r!.videoBytes, 1000);
});

test('a failed poster put keeps the video', async () => {
  const s = fakeStore({ failOn: /\.jpg$/ });
  const r = await storeClipVideo(s.deps, 7, new ArrayBuffer(10));
  assert.equal(r!.posterKey, null);
  assert.equal(r!.videoBytes, 1000);
});

test('a failed video put stores nothing and cleans up', async () => {
  const s = fakeStore({ failOn: /\.mp4$/ });
  assert.equal(await storeClipVideo(s.deps, 7, new ArrayBuffer(10)), null);
  assert.equal(s.objects.size, 0);
  assert.deepEqual(s.deleted, ['clips/7/AAAAAAAAAAAAAAAAAAAAAAAA.mp4']);
});

test('not a video, or over the cap: nothing is put', async () => {
  const a = fakeStore({ remuxNull: true });
  assert.equal(await storeClipVideo(a.deps, 7, new ArrayBuffer(10)), null);
  const b = fakeStore({ video: CLIP_STORE_MAX_BYTES + 1 });
  assert.equal(await storeClipVideo(b.deps, 7, new ArrayBuffer(10)), null);
  assert.equal(a.objects.size + b.objects.size, 0);
});

test('default keys are random and unguessable', async () => {
  const s = fakeStore();
  delete s.deps.random;
  const one = await storeClipVideo(s.deps, 7, new ArrayBuffer(10));
  const two = await storeClipVideo(s.deps, 7, new ArrayBuffer(10));
  assert.notEqual(one!.videoKey, two!.videoKey);
  assert.match(one!.videoKey, /^clips\/7\/[A-Za-z0-9_-]{24}\.mp4$/);
});

test('the keys a clip holds', () => {
  assert.deepEqual(clipVideoKeys({ videoKey: 'a.mp4', posterKey: 'a.jpg' }), ['a.mp4', 'a.jpg']);
  assert.deepEqual(clipVideoKeys({ videoKey: 'a.mp4', posterKey: null }), ['a.mp4']);
  assert.deepEqual(clipVideoKeys({ videoKey: null, posterKey: null }), []);
});
