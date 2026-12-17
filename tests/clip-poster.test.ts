// A clip's poster (lib/clipPosterRules, lib/clipPoster reencodePoster): who may send one, for which clip and
// when; JPEGs only, re-encoded small with no metadata; the "Watch replay" link button.
//
// No database. Run: npx tsx --test --test-concurrency=4 tests/clip-poster.test.ts

import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';

import {
  looksLikeJpeg,
  POSTER_MAX_BYTES,
  POSTER_TOKEN_TTL_MS,
  POSTER_WIDTH,
  posterObjectKey,
  posterRefusal,
  watchReplayButton,
  type PosterTarget,
} from '../src/lib/clipPosterRules.ts';
import { reencodePoster } from '../src/lib/clipPosterImage.ts';

const NOW = 1_800_000_000_000;
const target = (o: Partial<PosterTarget> = {}): PosterTarget => ({ userId: 7, accountId: 70, status: 'replay', removed: false, issuedAt: NOW - 5_000, hasPoster: false, ...o });

test('only the person and character the clip was ordered from, while the token is young, once', () => {
  assert.equal(posterRefusal(target(), { userId: 7, accountId: 70 }, NOW), null);
  assert.equal(posterRefusal(target(), { userId: 7, accountId: null }, NOW), null);
  assert.equal(posterRefusal(null, { userId: 7, accountId: 70 }, NOW), 'unknown');
  assert.equal(posterRefusal(target(), { userId: 8, accountId: 70 }, NOW), 'unknown');
  assert.equal(posterRefusal(target(), { userId: 7, accountId: 71 }, NOW), 'unknown');
  assert.equal(posterRefusal(target({ issuedAt: NOW - POSTER_TOKEN_TTL_MS - 1 }), { userId: 7, accountId: 70 }, NOW), 'expired');
  assert.equal(posterRefusal(target({ hasPoster: true }), { userId: 7, accountId: 70 }, NOW), 'used');
});

test('never for a clip deleted, thrown away as a repeat, failed or cut from a session', () => {
  assert.equal(posterRefusal(target({ removed: true }), { userId: 7, accountId: 70 }, NOW), 'unknown');
  for (const status of ['duplicate', 'failed', 'session', 'live']) assert.equal(posterRefusal(target({ status }), { userId: 7, accountId: 70 }, NOW), 'unknown', status);
  for (const status of ['pending', 'posting', 'posted', 'local', 'replay']) assert.equal(posterRefusal(target({ status }), { userId: 7, accountId: 70 }, NOW), null, status);
});

test('object keys stay under the owner folder, whatever the random part holds', () => {
  assert.equal(posterObjectKey(12, 'abc_DEF-1'), 'clips/12/p-abc_DEF-1.jpg');
  assert.equal(posterObjectKey(12, '../../x/y'), 'clips/12/p-xy.jpg');
});

test('the Watch replay link is a link button to the replay page', () => {
  assert.deepEqual(watchReplayButton('https://anvilosrs.com/', 42), [{ type: 1, components: [{ type: 2, style: 5, label: 'Watch replay', url: 'https://anvilosrs.com/replay/42' }] }]);
});

test('JPEG magic only', () => {
  assert.equal(looksLikeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), true);
  assert.equal(looksLikeJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), false);
  assert.equal(looksLikeJpeg(new Uint8Array([0xff, 0xd8])), false);
});

test('re-encoded: JPEG only, scaled to the width cap, under the size cap, no metadata kept', async () => {
  const big = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: { r: 40, g: 90, b: 140 } } })
    .withMetadata({ exif: { IFD0: { Artist: 'secret-name' } } })
    .jpeg()
    .toBuffer();
  const out = await reencodePoster(big);
  assert.ok(out);
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, POSTER_WIDTH);
  assert.equal(meta.height, 360);
  assert.equal(meta.exif, undefined);
  assert.ok(out.byteLength <= POSTER_MAX_BYTES);
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.equal(await reencodePoster(png), null);
  assert.equal(await reencodePoster(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])), null);
});
