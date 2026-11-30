// Clips gone from Discord, hidden, deleted (drizzle/0311): the pure rules. No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clipActions, clipReadState, clipVisibleTo } from '../src/lib/clipFeedRules.ts';
import { CLIP_DEFAULTS, countsTowardLimit, planClips, type ClipMoment, type ClipPrefs } from '../src/lib/clipRules.ts';

const NOW = 1_800_000_000_000;
const ON: ClipPrefs = { ...CLIP_DEFAULTS, on: true };
const m = (key: string, kind: ClipMoment['kind'], at: number): ClipMoment => ({ key, kind, text: `did ${key}`, at, eventId: null });

test('only a definite answer from Discord removes a clip; errors never do', () => {
  assert.equal(clipReadState(200), 'ok');
  assert.equal(clipReadState(404, 10008), 'gone', 'Unknown Message');
  assert.equal(clipReadState(404, 10015), 'gone', 'Unknown Webhook');
  assert.equal(clipReadState(404), 'gone');
  assert.equal(clipReadState(401, 50027), 'gone', 'webhook token no longer valid');
  assert.equal(clipReadState(401), 'error', 'another 401 is not proof');
  for (const s of [0, 429, 500, 502, 503, 504, 403]) assert.equal(clipReadState(s), 'error', `status ${s}`);
});

test('who sees a hidden, clan-hidden or removed clip', () => {
  const plain = { removed: false, hidden: false, clanHidden: false };
  const hid = { ...plain, hidden: true };
  const clanHid = { ...plain, clanHidden: true };
  const gone = { ...plain, removed: true };
  for (const where of ['feed', 'profile'] as const) {
    assert.equal(clipVisibleTo(plain, where, false), true);
    assert.equal(clipVisibleTo(gone, where, true), false, 'removed: nobody, not even its owner');
    assert.equal(clipVisibleTo(hid, where, false), false);
    assert.equal(clipVisibleTo(clanHid, where, false), false);
  }
  // Its owner still sees their own hidden ones on their profile, never on the clan's feed.
  assert.equal(clipVisibleTo(hid, 'profile', true), true);
  assert.equal(clipVisibleTo(clanHid, 'profile', true), true);
  assert.equal(clipVisibleTo(hid, 'feed', true), false);
  assert.equal(clipVisibleTo(clanHid, 'feed', true), false);
});

test('the menu offers each viewer only what they may do', () => {
  const base = { viewerIsOwner: false, viewerIsClanStaff: false, where: 'feed' as const, hidden: false, clanHidden: false };
  assert.deepEqual(clipActions(base), { hide: false, show: false, remove: false, clanHide: false, clanShow: false });
  assert.deepEqual(clipActions({ ...base, viewerIsOwner: true }), { hide: true, show: false, remove: true, clanHide: false, clanShow: false });
  assert.deepEqual(clipActions({ ...base, viewerIsOwner: true, hidden: true }), { hide: false, show: true, remove: true, clanHide: false, clanShow: false });
  // The owner can't undo the clan's hide.
  assert.equal(clipActions({ ...base, viewerIsOwner: true, clanHidden: true }).clanShow, false);
  assert.equal(clipActions({ ...base, viewerIsClanStaff: true }).clanHide, true);
  assert.equal(clipActions({ ...base, viewerIsClanStaff: true, where: 'profile' }).clanHide, false, 'only from the clan feed');
  assert.equal(clipActions({ ...base, viewerIsClanStaff: true, where: 'profile', clanHidden: true }).clanShow, true);
});

test('a removed clip still counts toward the limit, but takes no new moments', () => {
  // Removed clips stay status 'posted', so they count like any posted clip.
  assert.equal(countsTowardLimit({ status: 'posted', createdAt: NOW - 1000 }, NOW), true);
  const near = { id: 9, saveAt: NOW - 5000, createdAt: NOW - 8000, status: 'posted' };
  const folded = planClips([m('a', 'pet', NOW - 1000)], [near], ON, NOW);
  assert.deepEqual(folded.folds.map((f) => f.clipId), [9], 'a live clip takes the moment');
  const gone = planClips([m('a', 'pet', NOW - 1000)], [{ ...near, removed: true }], ON, NOW);
  assert.deepEqual(gone.folds, [], 'a removed one does not');
  assert.equal(gone.fresh.length, 1, 'the moment gets its own clip instead');
  // Five removed clips in the window still fill a free allowance.
  const five = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, saveAt: NOW - 10 * 60_000, createdAt: NOW - 10_000, status: 'posted', removed: true }));
  assert.equal(planClips([m('b', 'pet', NOW)], five, ON, NOW).skips[0]?.why, 'limit');
});
