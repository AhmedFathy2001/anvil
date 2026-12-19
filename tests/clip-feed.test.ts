// Clips in public (lib/clipFeedRules): which clips show on a clan's feed and a member's profile, to
// whom, with what caption, and where they sit in the feed. Pure: no database.
//
// Run: npx tsx --test tests/clip-feed.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clipClanOpenToAll,
  clipClanViewable,
  clipEventIds,
  clipFeedKind,
  clipOnHiddenBoard,
  clipPageWindow,
  clipShown,
  interleaveByTime,
  isKeptClip,
  clanStaffMayAct,
  isPublicClip,
  clipActions,
  publicClipCaption,
  publicClipMoments,
} from '../src/lib/clipFeedRules.ts';
import type { ClipMoment } from '../src/lib/clipRules.ts';

const OPEN = { visibility: 'public', platformHidden: false, hiddenHost: false };
const POSTED = { status: 'posted', destKind: 'clan', clanId: 7, messageId: '123' };
const ok = { clip: POSTED, clanViewable: true, ownerHidden: false, clanBanned: false, hiddenBoard: false };

test('a public, unhidden clan is open to anyone; anything else needs a seat or a grant', () => {
  assert.equal(clipClanOpenToAll(OPEN), true);
  assert.equal(clipClanOpenToAll({ ...OPEN, visibility: 'members' }), false);
  // An unknown visibility reads closed, as lib/clanVisibility does.
  assert.equal(clipClanOpenToAll({ ...OPEN, visibility: 'privat' }), false);
  assert.equal(clipClanOpenToAll({ ...OPEN, visibility: null }), false);
  // Hidden by the platform: outsiders get nothing, like the hall card.
  assert.equal(clipClanOpenToAll({ ...OPEN, platformHidden: true }), false);
  assert.equal(clipClanViewable({ ...OPEN, platformHidden: true }, false), false);
  assert.equal(clipClanViewable({ ...OPEN, platformHidden: true }, true), true);
  assert.equal(clipClanViewable({ ...OPEN, visibility: 'members' }, false), false);
  assert.equal(clipClanViewable({ ...OPEN, visibility: 'members' }, true), true);
  assert.equal(clipClanViewable(OPEN, false), true);
});

test('a host that never posts (the lab, a friends host) shows no clips, even to its own staff', () => {
  assert.equal(clipClanOpenToAll({ ...OPEN, hiddenHost: true }), false);
  assert.equal(clipClanViewable({ ...OPEN, hiddenHost: true }, true), false);
});

test('only a posted clip to a clan channel with a message is public; a personal one never is', () => {
  assert.equal(isPublicClip(POSTED), true);
  assert.equal(isPublicClip({ ...POSTED, destKind: 'personal' }), false);
  assert.equal(isPublicClip({ ...POSTED, destKind: 'personal', clanId: null }), false);
  assert.equal(isPublicClip({ ...POSTED, status: 'local' }), false);
  assert.equal(isPublicClip({ ...POSTED, status: 'pending' }), false);
  assert.equal(isPublicClip({ ...POSTED, status: 'duplicate' }), false);
  assert.equal(isPublicClip({ ...POSTED, messageId: null }), false);
  assert.equal(isPublicClip({ ...POSTED, clanId: null }), false);
});

test('clipShown: every gate closes it on its own', () => {
  assert.equal(clipShown(ok), true);
  assert.equal(clipShown({ ...ok, clip: { ...POSTED, destKind: 'personal' } }), false);
  assert.equal(clipShown({ ...ok, clanViewable: false }), false);
  assert.equal(clipShown({ ...ok, ownerHidden: true }), false);
  assert.equal(clipShown({ ...ok, clanBanned: true }), false);
  assert.equal(clipShown({ ...ok, hiddenBoard: true }), false);
});

const mo = (key: string, kind: ClipMoment['kind'], extra: Partial<ClipMoment> = {}): ClipMoment => ({ key, kind, text: `did ${key}`, at: 0, eventId: null, ...extra });

test('a clip on a board with hidden standings stays off public pages', () => {
  const moments = [mo('a', 'pet'), mo('b', 'drop', { eventId: 9 }), mo('c', 'drop', { eventId: 9 }), mo('d', 'clog', { eventId: 4 })];
  assert.deepEqual(clipEventIds(moments), [9, 4]);
  assert.equal(clipOnHiddenBoard(moments, new Set([4])), true);
  assert.equal(clipOnHiddenBoard(moments, new Set([5])), false);
  assert.equal(clipOnHiddenBoard(moments, new Set()), false);
  assert.equal(clipOnHiddenBoard([mo('a', 'pet')], new Set([4])), false);
});

test("an outsider's caption names only the character the clip is filed under", () => {
  const moments = [mo('a', 'pet', { who: 'Main Guy' }), mo('b', 'drop', { who: 'Secret Pker' }), mo('c', 'clog', { who: 'main_guy' }), mo('d', 'ca')];
  const outside = publicClipMoments(moments, 'Main Guy', false);
  assert.deepEqual(outside.map((m) => m.key), ['a', 'c', 'd']);
  assert.ok(outside.every((m) => m.who === 'Main Guy'));
  const lines = publicClipCaption(moments, 'Main Guy', false);
  assert.equal(lines.length, 3);
  assert.ok(lines.every((l) => l.includes('Main Guy') && !l.includes('Secret')));
  // An insider sees every moment, each under its own name.
  const inside = publicClipCaption(moments, 'Main Guy', true);
  assert.equal(inside.length, 4);
  assert.ok(inside[1].includes('Secret Pker did b'));
});

test('a clip whose every moment is another character has no caption lines for an outsider', () => {
  assert.deepEqual(publicClipCaption([mo('a', 'pet', { who: 'Alt' })], 'Main', false), []);
});

test('clipFeedKind files a clip under its anchor moment, in the moments table words', () => {
  assert.equal(clipFeedKind('drop'), 'unique');
  assert.equal(clipFeedKind('pet'), 'pet');
  assert.equal(clipFeedKind('death'), 'death');
  assert.equal(clipFeedKind('clog'), 'clog');
  assert.equal(clipFeedKind('pk'), 'clip');
  assert.equal(clipFeedKind('manual'), 'clip');
  assert.equal(clipFeedKind(undefined), 'clip');
});

test("clipPageWindow: a page's span, in either stored stamp format", () => {
  assert.deepEqual(clipPageWindow(null, null), { before: null, from: null });
  const w = clipPageWindow('2026-11-20T10:00:00.000Z', '2026-11-18 09:30:00');
  assert.equal(w.before?.toISOString(), '2026-11-20T10:00:00.000Z');
  assert.equal(w.from?.toISOString(), '2026-11-18T09:30:00.000Z');
  assert.deepEqual(clipPageWindow('junk', null), { before: null, from: null });
});

test('interleaveByTime: newest first across both, moment before clip on a tie, both stamp formats', () => {
  const moments = [
    { id: 1, at: '2026-11-20 12:00:00' },
    { id: 2, at: '2026-11-20T10:00:00.000Z' },
    { id: 3, at: '2026-11-19 08:00:00' },
  ];
  const clips = [
    { id: 10, at: '2026-11-20T11:00:00.000Z' },
    { id: 11, at: '2026-11-20T10:00:00.000Z' },
    { id: 12, at: '2026-11-21T00:00:00.000Z' },
  ];
  const out = interleaveByTime(moments, (m) => m.at, clips, (c) => c.at).map((x) => (x.c ? `c${x.c.id}` : `m${x.m!.id}`));
  assert.deepEqual(out, ['c12', 'm1', 'c10', 'm2', 'c11', 'm3']);
  // An unparseable stamp sinks to the end instead of breaking the order.
  const bad = interleaveByTime([{ id: 1, at: 'nope' }, { id: 2, at: '2026-11-20 12:00:00' }], (m) => m.at, [] as { id: number; at: string }[], (c) => c.at);
  assert.deepEqual(bad.map((x) => x.m!.id), [2, 1]);
});

const KEPT = { status: 'kept', destKind: null, clanId: null, messageId: null };
const keptOpts = (kept: { removed: boolean; hidden: boolean; viewerIsOwner: boolean }, clip = KEPT) => ({
  clip,
  clanViewable: false,
  ownerHidden: true,
  clanBanned: true,
  hiddenBoard: false,
  kept,
});

test('a kept clip is its player\'s, not a clan\'s; isPublicClip stays false for it', () => {
  assert.equal(isKeptClip(KEPT), true);
  assert.equal(isKeptClip(POSTED), false);
  assert.equal(isKeptClip({ status: 'local' }), false);
  assert.equal(isPublicClip(KEPT), false);
});

test('a kept clip shows to anyone, whatever the clan gates say, unless removed or hidden', () => {
  assert.equal(clipShown(keptOpts({ removed: false, hidden: false, viewerIsOwner: false })), true);
  assert.equal(clipShown(keptOpts({ removed: false, hidden: false, viewerIsOwner: false }, { ...KEPT, clanId: 7 as never })), true);
  assert.equal(clipShown(keptOpts({ removed: false, hidden: true, viewerIsOwner: false })), false);
  assert.equal(clipShown(keptOpts({ removed: false, hidden: true, viewerIsOwner: true })), true);
  assert.equal(clipShown(keptOpts({ removed: true, hidden: false, viewerIsOwner: true })), false);
  assert.equal(clipShown(keptOpts({ removed: true, hidden: true, viewerIsOwner: false })), false);
});

test('a kept clip with no facts about removal or hiding is not shown (fail closed)', () => {
  assert.equal(clipShown({ ...ok, clip: KEPT }), false);
});

test('other statuses stay closed: local, session and replay clips are never public', () => {
  for (const status of ['local', 'pending', 'duplicate', 'session', 'replay']) {
    assert.equal(clipShown({ ...ok, clip: { ...POSTED, status } }), false, status);
  }
});

test('a kept clip offers its owner hide/remove and nobody clan staff actions', () => {
  const a = clipActions({ viewerIsOwner: true, viewerIsClanStaff: false, where: 'profile', hidden: false, clanHidden: false });
  assert.equal(a.hide && a.remove && !a.clanHide && !a.clanShow, true);
});

test('clan staff may act on a posted clan clip, never on a kept one or one with no clan', () => {
  assert.equal(clanStaffMayAct(POSTED), true);
  assert.equal(clanStaffMayAct({ status: 'kept', clanId: 7 }), false);
  assert.equal(clanStaffMayAct({ status: 'kept', clanId: null }), false);
  assert.equal(clanStaffMayAct({ status: 'posted', clanId: null }), false);
});

test('a kept clip on a hidden board is hidden from others and shown to its owner', () => {
  const o = (viewerIsOwner: boolean) => ({ ...keptOpts({ removed: false, hidden: false, viewerIsOwner }), hiddenBoard: true });
  assert.equal(clipShown(o(false)), false);
  assert.equal(clipShown(o(true)), true);
  assert.equal(clipShown({ ...o(true), kept: { removed: true, hidden: false, viewerIsOwner: true } }), false);
});
