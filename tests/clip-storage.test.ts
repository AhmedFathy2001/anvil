// lib/clipStorageRules: quota per tier, the 80/100 warnings, the grace, and which videos expire. Pure.
// Run: npx tsx --test tests/clip-storage.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLIP_EXPIRY_GRACE_MS,
  CLIP_STORAGE_QUOTA,
  clipGraceOver,
  clipObjectKeys,
  clipStorageLevel,
  clipStorageQuota,
  clipStorageSummary,
  clipPinAllowed,
  clipUploadVerdict,
  formatClipBytes,
  nextClipStanding,
  pickClipsToExpire,
} from '../src/lib/clipStorageRules';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

test('quota by tier, free when unknown', () => {
  assert.equal(clipStorageQuota(null), 5 * GB);
  assert.equal(clipStorageQuota('supporter'), 15 * GB);
  assert.equal(clipStorageQuota('champion'), 30 * GB);
  assert.equal(clipStorageQuota('patron'), 60 * GB);
  assert.equal(clipStorageQuota('nope' as never), CLIP_STORAGE_QUOTA.free);
});

test('level lines at 80 and 100', () => {
  assert.equal(clipStorageLevel(0, 5 * GB), 0);
  assert.equal(clipStorageLevel(4 * GB - 1, 5 * GB), 0);
  assert.equal(clipStorageLevel(4 * GB, 5 * GB), 80);
  assert.equal(clipStorageLevel(5 * GB, 5 * GB), 100);
  assert.equal(clipStorageLevel(9 * GB, 5 * GB), 100);
});

test('warnings go once per crossing, and again after falling back', () => {
  const q = 5 * GB;
  let s = { overSince: null as number | null, notifiedPct: 0 as const as 0 | 80 | 100 };
  let r = nextClipStanding(s, 1 * GB, q, 1);
  assert.equal(r.warn, null);
  r = nextClipStanding(r.standing, 4.2 * GB, q, 2);
  assert.equal(r.warn, 80);
  r = nextClipStanding(r.standing, 4.5 * GB, q, 3);
  assert.equal(r.warn, null, 'already told at 80');
  r = nextClipStanding(r.standing, 5.1 * GB, q, 4);
  assert.equal(r.warn, 100);
  assert.equal(r.standing.overSince, 4);
  r = nextClipStanding(r.standing, 5.3 * GB, q, 5);
  assert.equal(r.warn, null);
  assert.equal(r.standing.overSince, 4, 'grace counts from first going over');
  r = nextClipStanding(r.standing, 3 * GB, q, 6);
  assert.equal(r.standing.overSince, null, 'back under clears the grace');
  assert.equal(r.standing.notifiedPct, 0);
  r = nextClipStanding(r.standing, 4.1 * GB, q, 7);
  assert.equal(r.warn, 80, 'a new crossing warns again');
  s = { overSince: null, notifiedPct: 0 };
  assert.equal(nextClipStanding(s, 6 * GB, q, 8).warn, 100, 'jumping past both sends only 100');
});

test('exactly at the quota is full but not over', () => {
  const r = nextClipStanding({ overSince: null, notifiedPct: 80 }, 5 * GB, 5 * GB, 1);
  assert.equal(r.warn, 100);
  assert.equal(r.standing.overSince, null);
});

test('grace is 7 days from first going over', () => {
  assert.equal(clipGraceOver(null, Date.now()), false);
  assert.equal(clipGraceOver(1000, 1000 + CLIP_EXPIRY_GRACE_MS - 1), false);
  assert.equal(clipGraceOver(1000, 1000 + CLIP_EXPIRY_GRACE_MS), true);
});

test('expiry takes the oldest unpinned first, only as many as needed', () => {
  const clips = [
    { id: 1, bytes: 1 * GB, pinned: true, storedAt: 100 },
    { id: 2, bytes: 1 * GB, pinned: false, storedAt: 300 },
    { id: 3, bytes: 1 * GB, pinned: false, storedAt: 200 },
    { id: 4, bytes: 1 * GB, pinned: false, storedAt: 400 },
  ];
  assert.deepEqual(pickClipsToExpire(clips, 4 * GB), []);
  assert.deepEqual(pickClipsToExpire(clips, 3 * GB), [3]);
  assert.deepEqual(pickClipsToExpire(clips, 2.5 * GB), [3, 2]);
});

test('pinned clips are never expired, even when they alone are over', () => {
  const clips = [
    { id: 1, bytes: 3 * GB, pinned: true, storedAt: 1 },
    { id: 2, bytes: 3 * GB, pinned: true, storedAt: 2 },
    { id: 3, bytes: 100 * MB, pinned: false, storedAt: 3 },
  ];
  assert.deepEqual(pickClipsToExpire(clips, 5 * GB), [3]);
  assert.deepEqual(pickClipsToExpire(clips.slice(0, 2), 5 * GB), []);
});

test('ties on storage time go by id', () => {
  const clips = [
    { id: 9, bytes: 2 * GB, pinned: false, storedAt: 5 },
    { id: 7, bytes: 2 * GB, pinned: false, storedAt: 5 },
  ];
  assert.deepEqual(pickClipsToExpire(clips, 3 * GB), [7]);
});

test('upload gate: fits, or over within the grace while unpinned videos can expire', () => {
  const base = { quota: 5 * GB, now: 10 * CLIP_EXPIRY_GRACE_MS, overSince: null as number | null };
  assert.equal(clipUploadVerdict({ ...base, used: 4 * GB, pinned: 0, incoming: 100 * MB }), 'ok', 'fits');
  assert.equal(clipUploadVerdict({ ...base, used: 5 * GB, pinned: 1 * GB, incoming: 100 * MB }), 'ok', 'over, unpinned can expire, grace not started');
  assert.equal(clipUploadVerdict({ ...base, used: 6 * GB, pinned: 1 * GB, incoming: 100 * MB, overSince: base.now - 1000 }), 'ok', 'within the grace');
  assert.equal(clipUploadVerdict({ ...base, used: 6 * GB, pinned: 1 * GB, incoming: 100 * MB, overSince: base.now - CLIP_EXPIRY_GRACE_MS }), 'full', 'grace over');
});

test('upload gate: refused when pinned plus the new file pass the budget, or nothing unpinned exists', () => {
  const base = { quota: 5 * GB, now: 1, overSince: null };
  assert.equal(clipUploadVerdict({ ...base, used: 5 * GB, pinned: 5 * GB, incoming: 1 }), 'pinned');
  assert.equal(clipUploadVerdict({ ...base, used: 5 * GB, pinned: 4.95 * GB, incoming: 100 * MB }), 'pinned', 'pinned + incoming > quota');
  assert.equal(clipUploadVerdict({ ...base, used: 4.99 * GB, pinned: 4.99 * GB, incoming: 20 * MB }), 'pinned');
  assert.equal(clipUploadVerdict({ ...base, used: 4.9 * GB, pinned: 4.9 * GB, incoming: 50 * MB }), 'ok', 'still fits');
});

test('pins must fit the budget with this clip', () => {
  assert.equal(clipPinAllowed(4 * GB, 500 * MB, 5 * GB), true);
  assert.equal(clipPinAllowed(4.9 * GB, 200 * MB, 5 * GB), false);
  assert.equal(clipPinAllowed(5 * GB, 0, 5 * GB), true, 'a clip with no kept video weighs nothing');
  // Pinning past the budget is the only way pinned bytes could exceed it; with pins capped, the
  // expiry can always bring an over-budget person back under by taking unpinned videos.
  const clips = [
    { id: 1, bytes: 2 * GB, pinned: true, storedAt: 1 },
    { id: 2, bytes: 2 * GB, pinned: true, storedAt: 2 },
    { id: 3, bytes: 2 * GB, pinned: false, storedAt: 3 },
  ];
  assert.equal(clipPinAllowed(4 * GB, 2 * GB, 5 * GB), false, 'third pin refused');
  assert.deepEqual(pickClipsToExpire(clips, 5 * GB), [3]);
});

test('sizes and the settings line', () => {
  assert.equal(formatClipBytes(2.1 * GB), '2.1 GB');
  assert.equal(formatClipBytes(5 * GB), '5 GB');
  assert.equal(formatClipBytes(15 * GB), '15 GB');
  assert.equal(formatClipBytes(350 * MB), '350 MB');
  assert.equal(formatClipBytes(0), '0 B');
  const s = clipStorageSummary(2.1 * GB, 5 * GB);
  assert.equal(s.text, '2.1 GB of 5 GB');
  assert.ok(Math.abs(s.fill - 0.42) < 1e-9);
  assert.equal(clipStorageSummary(7 * GB, 5 * GB).fill, 1);
  assert.ok(!s.text.includes('·'));
});

test('object keys sit under the owner and need a long random part', () => {
  assert.deepEqual(clipObjectKeys(42, 'abcdefghijklmnopqrstuv'), { video: 'clips/42/abcdefghijklmnopqrstuv.mp4', poster: 'clips/42/abcdefghijklmnopqrstuv.jpg' });
  assert.throws(() => clipObjectKeys(42, 'short'));
  assert.throws(() => clipObjectKeys(42, '../../etc/passwd/xxxxxxxx'));
  assert.throws(() => clipObjectKeys(0, 'abcdefghijklmnopqrstuv'));
});
