// The live viewer's pure rules (lib/liveViewerRules): what a viewer may clip and how often, who owns,
// edits and watches a stream clip, share codes, moments, the follow list and the keys.
//
// Run: npx tsx --test tests/live-viewer-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import {
  LIVE_CLIP_BACK_MS,
  LIVE_CLIP_LIMITS,
  LIVE_CLIP_RECUT_MS,
  PUBLIC_CODE_LENGTH,
  SHARE_CODE_ALPHABET,
  SHARE_CODE_LENGTH,
  codeLengthFor,
  codeUnlocks,
  isNameRef,
  isPublicCode,
  livePath,
  nameFromSlug,
  nameSlug,
  agoLabel,
  clipPath,
  clipQuota,
  clipRights,
  clipStretch,
  followChoices,
  isShareCode,
  liveKeyAction,
  liveMoments,
  mayModerateStream,
  mayModerateUser,
  mayRecut,
  momentAt,
  momentsSeen,
  nextCamera,
  nextFollow,
  readClipLength,
  readStartS,
  shareCodeFrom,
  stepMoment,
} from '../src/lib/liveViewerRules.ts';

const NOW = 1_800_000_000_000;

test('clip stretch: never past the delayed edge, never before the stream, never older than the page holds', () => {
  const gate = NOW - 10_000;
  // Asked for the future: cut at what anyone may see now.
  const r = clipStretch({ atMs: NOW + 60_000, lengthS: 30, gateMs: gate, firstMs: NOW - 600_000 });
  assert.deepEqual(r, { ok: true, from: gate - 30_000, to: gate });
  // A stream only 12 s old: what there is.
  const young = clipStretch({ atMs: gate, lengthS: 60, gateMs: gate, firstMs: gate - 12_000 });
  assert.ok(young.ok && young.from === gate - 12_000);
  // Too far back: the viewer was never shown it here.
  const old = clipStretch({ atMs: gate - LIVE_CLIP_BACK_MS - 1, lengthS: 30, gateMs: gate, firstMs: 0 });
  assert.equal(old.ok, false);
  // Only the three lengths.
  assert.equal(clipStretch({ atMs: gate, lengthS: 31, gateMs: gate, firstMs: 0 }).ok, false);
  assert.equal(clipStretch({ atMs: NaN, lengthS: 30, gateMs: gate, firstMs: 0 }).ok, false);
  assert.equal(readClipLength(45), 45);
  assert.equal(readClipLength('45'), null);
  // A stream that only just started has nothing worth keeping.
  assert.equal(clipStretch({ atMs: gate, lengthS: 30, gateMs: gate, firstMs: gate - 1_000 }).ok, false);
});

test('clip quota: per person on a stream, per person a day, per stream an hour', () => {
  assert.ok(clipQuota({ mineHere10Min: 0, mineDay: 0, streamHour: 0 }).ok);
  assert.equal(clipQuota({ mineHere10Min: LIVE_CLIP_LIMITS.perStream10Min, mineDay: 0, streamHour: 0 }).ok, false);
  assert.equal(clipQuota({ mineHere10Min: 0, mineDay: LIVE_CLIP_LIMITS.perDay, streamHour: 0 }).ok, false);
  assert.equal(clipQuota({ mineHere10Min: 0, mineDay: 0, streamHour: LIVE_CLIP_LIMITS.streamPerHour }).ok, false);
  assert.ok(clipQuota({ mineHere10Min: LIVE_CLIP_LIMITS.perStream10Min - 1, mineDay: LIVE_CLIP_LIMITS.perDay - 1, streamHour: LIVE_CLIP_LIMITS.streamPerHour - 1 }).ok);
});

const party = (o: Partial<Parameters<typeof clipRights>[0]> = {}) => ({ ownerId: 1, clippedBy: 2, visibility: 'public' as const, removed: false, ...o });
const who = (o: Partial<Parameters<typeof clipRights>[1]> = {}) => ({ userId: null, modRole: null, insider: false, viaCode: false, ...o });

test('clip rights: a hidden or banned streamer\u2019s clip shows to nobody but the streamer', () => {
  const hidden = party({ ownerHidden: true });
  assert.equal(clipRights(hidden, who({ userId: 1 })).watch, true);
  assert.equal(clipRights(hidden, who({ userId: 2 })).watch, false);
  assert.deepEqual(clipRights(hidden, who({ userId: 3, modRole: 'admin' })), { watch: false, edit: false, remove: false, clipper: false });
  assert.equal(clipRights(hidden, who()).watch, false);
  assert.equal(clipRights(party({ ownerHidden: true, visibility: 'link' }), who({ viaCode: true })).watch, false);
});

test('clip rights: the streamer owns, their mods edit, the clipper watches, others as the stream could be watched', () => {
  const owner = clipRights(party(), who({ userId: 1 }));
  assert.deepEqual(owner, { watch: true, edit: true, remove: true, clipper: false });
  for (const role of ['moderator', 'treasurer', 'admin', 'owner']) {
    const mod = clipRights(party({ visibility: 'link' }), who({ userId: 3, modRole: role }));
    assert.deepEqual(mod, { watch: true, edit: true, remove: false, clipper: false }, role);
  }
  // A plain member of the space is no mod.
  assert.equal(clipRights(party(), who({ userId: 3, modRole: 'member' })).edit, false);
  const clipper = clipRights(party({ visibility: 'link' }), who({ userId: 2 }));
  assert.deepEqual(clipper, { watch: true, edit: false, remove: false, clipper: true });
  // The streamer clipping their own stream is the owner, not a clipper.
  assert.equal(clipRights(party({ clippedBy: 1 }), who({ userId: 1 })).clipper, false);
});

test('clip rights: visibility for everyone else', () => {
  assert.ok(clipRights(party({ visibility: 'public' }), who()).watch);
  assert.equal(clipRights(party({ visibility: 'clan' }), who({ userId: 9 })).watch, false);
  assert.ok(clipRights(party({ visibility: 'clan' }), who({ userId: 9, insider: true })).watch);
  // A link clip: only by its code.
  assert.equal(clipRights(party({ visibility: 'link' }), who({ userId: 9 })).watch, false);
  assert.ok(clipRights(party({ visibility: 'link' }), who({ viaCode: true })).watch);
  // No visibility (an older clip): nobody else.
  assert.equal(clipRights(party({ visibility: null }), who({ viaCode: true })).watch, false);
  // Nobody ever edits by holding the code.
  assert.equal(clipRights(party(), who({ viaCode: true, insider: true })).edit, false);
  // Removed: nobody, owner included.
  assert.deepEqual(clipRights(party({ removed: true }), who({ userId: 1 })), { watch: false, edit: false, remove: false, clipper: false });
});

test('recut: editors any time, the clipper only in the minutes after', () => {
  const made = NOW - 60_000;
  assert.ok(mayRecut({ watch: true, edit: true, remove: false, clipper: false }, NOW - 86_400_000, NOW));
  assert.ok(mayRecut({ watch: true, edit: false, remove: false, clipper: true }, made, NOW));
  assert.equal(mayRecut({ watch: true, edit: false, remove: false, clipper: true }, NOW - LIVE_CLIP_RECUT_MS - 1, NOW), false);
  assert.equal(mayRecut({ watch: true, edit: false, remove: false, clipper: false }, made, NOW), false);
});

test('share codes: 16 characters, 80 bits, no modulo bias, one length for every clip', () => {
  assert.equal(SHARE_CODE_ALPHABET.length, 32);
  assert.equal(new Set(SHARE_CODE_ALPHABET).size, 32);
  assert.equal(SHARE_CODE_LENGTH, 16);
  for (let i = 0; i < 200; i++) assert.ok(isShareCode(shareCodeFrom(randomBytes(16))));
  // Every byte value maps to exactly 8 of 256: each letter equally likely.
  const hits = new Map<string, number>();
  for (let b = 0; b < 256; b++) {
    const c = shareCodeFrom(new Uint8Array(16).fill(b))[0];
    hits.set(c, (hits.get(c) ?? 0) + 1);
  }
  assert.equal(hits.size, 32);
  assert.ok([...hits.values()].every((n) => n === 8));
  assert.throws(() => shareCodeFrom(randomBytes(8)));
  // The old 8-character shape is no longer a code; nor anything else.
  for (const bad of ['k3x9qvab', 'abcdefghjkmnpqr', 'abcdefghjkmnpqrs1', 'ABCDEFGHJKMNPQRS', 'abcdefghjkmnpqr0', 'abcdefghjkmnpqrl', '../../etc/passwdx']) assert.equal(isShareCode(bad), false, bad);
  assert.ok(isShareCode('abcdefghjkmnpqrs'));
});

test('codes by visibility: short only for public, long for link and clan; a short code never unlocks anything else', () => {
  assert.equal(codeLengthFor('public'), PUBLIC_CODE_LENGTH);
  assert.equal(codeLengthFor('link'), SHARE_CODE_LENGTH);
  assert.equal(codeLengthFor('clan'), SHARE_CODE_LENGTH);
  assert.equal(codeLengthFor(null), SHARE_CODE_LENGTH);
  const short = shareCodeFrom(randomBytes(6), 6);
  const long = shareCodeFrom(randomBytes(16));
  assert.ok(isPublicCode(short) && !isShareCode(short));
  assert.ok(isShareCode(long) && !isPublicCode(long));
  assert.equal(codeUnlocks(short, 'public'), true);
  assert.equal(codeUnlocks(short, 'link'), false);
  assert.equal(codeUnlocks(short, 'clan'), false);
  assert.equal(codeUnlocks(short, null), false);
  assert.equal(codeUnlocks(long, 'link'), true);
  assert.equal(codeUnlocks(long, 'clan'), false);
  assert.equal(codeUnlocks('nonsense', 'public'), false);
  // Holding a short code of a link clip (if one ever had one) opens nothing.
  const linkClip = { ownerId: 1, clippedBy: 2, visibility: 'link' as const, removed: false };
  assert.equal(clipRights(linkClip, { userId: null, modRole: null, insider: false, viaCode: codeUnlocks(short, 'link') }).watch, false);
});

test('readable addresses: public streams and clips under the streamer’s name, everything else by key or long code', () => {
  assert.equal(nameSlug('Iron Tavi'), 'iron-tavi');
  assert.equal(nameSlug('GIM_nis bro'), 'gim-nis-bro');
  assert.equal(nameSlug('  -Zezima- '), 'zezima');
  assert.equal(nameFromSlug('iron-tavi'), 'iron tavi');
  assert.ok(isNameRef('iron-tavi'));
  for (const bad of ['', '-x', 'x-', 'Iron', 'a/b', 'a'.repeat(33)]) assert.equal(isNameRef(bad), false, bad);
  const key = 'A'.repeat(22);
  assert.equal(livePath({ key, visibility: 'public', rsn: 'Iron Tavi' }), '/live/iron-tavi');
  assert.equal(livePath({ key, visibility: 'clan', rsn: 'Iron Tavi' }), `/live/${key}`);
  assert.equal(livePath({ key, visibility: 'link', rsn: 'Iron Tavi' }), `/live/${key}`);
  assert.equal(clipPath('k3x9qv', 'Iron Tavi'), '/clip/iron-tavi/k3x9qv');
  assert.equal(clipPath('k3x9qv', 'Iron Tavi', 12.7), '/clip/iron-tavi/k3x9qv?t=12');
  // A long code never carries a name: an unlisted clip's address says nothing about whose it is.
  assert.equal(clipPath('abcdefghjkmnpqrs', 'Iron Tavi'), '/clip/abcdefghjkmnpqrs');
  assert.equal(readStartS('12'), 12);
  assert.equal(readStartS('-3'), 0);
  assert.equal(readStartS('abc'), 0);
  assert.equal(readStartS('999999'), 3600);
});

test('moments: kills, deaths, levels and worthwhile loot, at their tick’s own stamp', () => {
  const frames = [0, 1, 2, 3, 4, 5].map((i) => [NOW + i * 600, 0, []]);
  const ev = [
    { tick: 1, kind: 'kill', label: 'Verzik down' },
    { tick: 2, kind: 'hit', label: 'Hit 47', amount: 47 },
    { tick: 2, kind: 'drop', label: 'Bones', amount: 100 },
    { tick: 3, kind: 'drop', label: 'Avernic defender hilt', rare: true },
    { tick: 3, kind: 'drop', label: 'Blood rune x 6000', amount: 60_000 },
    { tick: 4, kind: 'death', label: 'Pip died' },
    { tick: 5, kind: 'level', label: '99 Defence' },
    { tick: 5, kind: 'level', label: '99 Defence' },
    { tick: 9, kind: 'kill', label: 'off the tape' },
    { tick: 0, kind: 'chat', label: 'hi' },
  ];
  const m = liveMoments(frames, ev);
  assert.deepEqual(
    m.map((x) => [x.kind, x.label, x.ms]),
    [
      ['kill', 'Verzik down', NOW + 600],
      ['drop', 'Avernic defender hilt', NOW + 1800],
      ['drop', 'Blood rune x 6000', NOW + 1800],
      ['death', 'Pip died', NOW + 2400],
      ['level', '99 Defence', NOW + 3000],
    ],
  );
  // The newest kept past the cap.
  assert.equal(liveMoments(frames, ev, 2).map((x) => x.kind).join(), 'death,level');
  assert.equal(momentAt(NOW + 500, NOW, NOW + 1000), 1 - 500 / 120_000);
  assert.equal(momentAt(NOW - 1, NOW, NOW + 1000), null);
  assert.equal(agoLabel(NOW - 19_000, NOW), '−0:19');
  assert.equal(agoLabel(NOW - 111_000, NOW), '−1:51');
  assert.equal(stepMoment(m, NOW + 1800, 1)?.kind, 'death');
  assert.equal(stepMoment(m, NOW + 3600, -1)?.kind, 'drop');
  assert.equal(stepMoment(m, NOW + 5000, 1), null);
});

test('moments show only once the picture has played them, never from the buffer ahead of it', () => {
  // The page holds a few seconds more than it shows (the jitter buffer): a kill in that stretch is not
  // in the Feed, nor on the bar, until the picture gets there.
  const list = [
    { ms: NOW + 600, kind: 'kill' as const, label: 'Verzik down' },
    { ms: NOW + 1800, kind: 'drop' as const, label: 'Avernic defender hilt', rare: true },
    { ms: NOW + 5000, kind: 'death' as const, label: 'Pip died' },
  ];
  assert.deepEqual(momentsSeen(list, NOW).map((m) => m.label), []);
  assert.deepEqual(momentsSeen(list, NOW + 1800).map((m) => m.label), ['Verzik down', 'Avernic defender hilt']);
  assert.equal(momentsSeen(list, NOW + 9000).length, 3);
  // Not started yet: nothing.
  assert.deepEqual(momentsSeen(list, null), []);
});

test('who to follow: the streamer first, the rest nearest first, names when known, the dead dimmed not dropped', () => {
  const frames = [[NOW, 0, [['me', -1, 0, 0], ['p3', -1, 1000, 0], ['p2', -1, 100, 0], ['n7', 8360, 50, 50], ['p4', -1, 500, 0]]]];
  const list = followChoices(frames, { key: 'me', name: 'Iron Tavi' }, new Map([['p3', 'Gudrik']]), new Set(['p4']));
  assert.deepEqual(
    list.map((c) => [c.key, c.name, c.role, c.dead]),
    [
      ['me', 'Iron Tavi', 'Streamer', false],
      ['p2', 'Nearby player 1', '', false],
      ['p4', 'Nearby player 2', '', true],
      ['p3', 'Gudrik', '', false],
    ],
  );
  assert.equal(nextFollow(list, 'p3'), 'me');
  assert.equal(nextFollow(list, null), 'me');
  const many = [[NOW, 0, Array.from({ length: 20 }, (_, i) => [i ? `p${i}` : 'me', -1, i, 0])]];
  assert.equal(followChoices(many, { key: 'me', name: 'X' }, new Map(), new Set()).length, 9);
});

test('cameras: V cycles, skipping their camera when none was recorded', () => {
  assert.equal(nextCamera('follow', true), 'theirs');
  assert.equal(nextCamera('theirs', true), 'free');
  assert.equal(nextCamera('free', true), 'follow');
  assert.equal(nextCamera('follow', false), 'free');
});

test('keys: the live page’s shortcuts, and nothing with ctrl or alt', () => {
  assert.deepEqual(liveKeyAction(' '), { kind: 'play' });
  assert.deepEqual(liveKeyAction('ArrowLeft'), { kind: 'seek', deltaMs: -10_000 });
  assert.deepEqual(liveKeyAction('ArrowRight'), { kind: 'seek', deltaMs: 10_000 });
  assert.deepEqual(liveKeyAction('C'), { kind: 'clip' });
  assert.deepEqual(liveKeyAction('f'), { kind: 'fullscreen' });
  assert.deepEqual(liveKeyAction('m'), { kind: 'mute' });
  assert.deepEqual(liveKeyAction('1'), { kind: 'camera', camera: 'follow' });
  assert.deepEqual(liveKeyAction('2'), { kind: 'camera', camera: 'theirs' });
  assert.deepEqual(liveKeyAction('3'), { kind: 'camera', camera: 'free' });
  assert.deepEqual(liveKeyAction('5'), { kind: 'follow', index: 4 });
  assert.deepEqual(liveKeyAction('2', { shift: true }), { kind: 'follow', index: 1 });
  assert.deepEqual(liveKeyAction('v'), { kind: 'nextCamera' });
  assert.deepEqual(liveKeyAction('Tab'), { kind: 'nextFollow' });
  assert.deepEqual(liveKeyAction('?'), { kind: 'help' });
  assert.deepEqual(liveKeyAction('End'), { kind: 'live' });
  assert.equal(liveKeyAction('c', { ctrl: true }), null);
  assert.equal(liveKeyAction('Tab', { shift: true }), null);
  assert.equal(liveKeyAction('z'), null);
});

test('stream chat moderation: the streamer and their mods; a mod never over the streamer or another mod', () => {
  assert.ok(mayModerateStream(1, 1, null));
  assert.ok(mayModerateStream(3, 1, 'moderator'));
  assert.equal(mayModerateStream(3, 1, 'member'), false);
  assert.equal(mayModerateStream(null, 1, 'admin'), false);
  assert.ok(mayModerateUser({ userId: 3, owner: false }, { userId: 9, owner: false, mod: false }));
  assert.equal(mayModerateUser({ userId: 3, owner: false }, { userId: 4, owner: false, mod: true }), false);
  assert.ok(mayModerateUser({ userId: 1, owner: true }, { userId: 4, owner: false, mod: true }));
  assert.equal(mayModerateUser({ userId: 3, owner: false }, { userId: 1, owner: true, mod: false }), false);
  assert.equal(mayModerateUser({ userId: 3, owner: false }, { userId: 3, owner: false, mod: false }), false);
});

// ── The end of a stream ─────────────────────────────────────────────────────────────────────────

test('endedAtLogout: the newest tabs field with the logout tab open', async () => {
  const { endedAtLogout, liveEndLine } = await import('../src/lib/liveViewerRules');
  const f = (ms: number, ui: unknown) => [ms, 0, [], null, null, ui, 0];
  // Beta stream 5's end: the last frame opens the logout tab, then nothing more comes.
  assert.equal(endedAtLogout([f(1, { tabs: [1, 1, 3] }), f(2, { tk: 1 }), f(3, { tabs: [1, 1, 10], wo: [161, 182] })]), true);
  // The logout tab opened earlier and left open: still read from the newest tabs field.
  assert.equal(endedAtLogout([f(1, { tabs: [1, 1, 10] }), f(2, { tk: 2 }), f(3, null)]), true);
  // Opened then closed again: not a logout.
  assert.equal(endedAtLogout([f(1, { tabs: [1, 1, 10] }), f(2, { tabs: [1, 1, 3] })]), false);
  // Nothing about tabs, or nothing at all.
  assert.equal(endedAtLogout([f(1, { tk: 1 })]), false);
  assert.equal(endedAtLogout([]), false);
  assert.equal(liveEndLine('dead person', true), 'dead person logged out.');
  assert.equal(liveEndLine('dead person', false), 'dead person’s stream has ended.');
});

test('live bar: full at the edge, a fixed two-minute scale behind it', async () => {
  const { liveBarAt, liveBarMs, LIVE_BAR_MS } = await import('../src/lib/liveViewerRules');
  assert.equal(liveBarAt(95_000, 100_000, true), 1);
  assert.equal(liveBarAt(100_000 - LIVE_BAR_MS / 2, 100_000, false), 0.5);
  assert.equal(liveBarAt(0, 1_000_000, false), 0);
  // The same point on the bar names the same distance from the edge, however much is held.
  assert.equal(liveBarMs(0.5, 200_000, 0), 200_000 - LIVE_BAR_MS / 2);
  assert.equal(liveBarMs(0, 200_000, 150_000), 150_000);
});
