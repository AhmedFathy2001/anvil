// Running a live stream, the pure rules (lib/liveModRules): slow mode, who may chat, blocked words,
// who may change what, the log's words, viewers' reports and staff's two levels.
//
// Run: npx tsx --test tests/live-mod-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCKED_MESSAGE,
  BLOCKED_WORDS_MAX,
  CLAN_MODE_LOCKED,
  blockedIn,
  chatModeChoices,
  chatRuleCheck,
  cleanBlockedWords,
  mayModAct,
  mayReadChat,
  modLogLine,
  modeLock,
  agoShort,
  readChatSettings,
  readReport,
  readSlow,
  readStaffReason,
  slowMessage,
  slowWait,
  staffLiveMay,
  suspended,
  suspendUntil,
  timeLeftLabel,
  type ChatSettings,
} from '../src/lib/liveModRules.ts';

const viewer = { signedIn: true, host: false, insider: false };
const set = (s: Partial<ChatSettings> = {}): ChatSettings => ({ slowS: 0, mode: 'everyone', words: [], ...s });

test('slow mode: only the four settings; the wait counts down from the last line; the message says how long', () => {
  assert.equal(readSlow(10), 10);
  assert.equal(readSlow(5), null);
  assert.equal(readSlow('10'), null);
  assert.equal(slowWait(null, 1000, 10), 0);
  assert.equal(slowWait(1000, 4000, 10), 7000);
  assert.equal(slowWait(1000, 11_000, 10), 0);
  assert.equal(slowWait(1000, 2000, 0), 0);
  assert.equal(slowMessage(6_200), 'Slow mode: wait 7 s.');
  assert.equal(slowMessage(10), 'Slow mode: wait 1 s.');
});

test('chat modes: signed in hides lines from signed-out viewers only; clan needs the clan; off leaves the host', () => {
  assert.equal(mayReadChat('everyone', { signedIn: false, host: false }), true);
  assert.equal(mayReadChat('signed_in', { signedIn: false, host: false }), false);
  assert.equal(mayReadChat('signed_in', { signedIn: true, host: false }), true);
  assert.equal(modeLock('everyone', viewer, false), null);
  assert.match(modeLock('off', viewer, true)!, /Chat is off/);
  assert.equal(modeLock('off', { ...viewer, host: true }, true), null);
  assert.match(modeLock('clan', viewer, true)!, /clan only/);
  assert.equal(modeLock('clan', { ...viewer, insider: true }, true), null);
  // A stream outside a clan: nobody but the host under clan only.
  assert.match(modeLock('clan', { ...viewer, insider: true }, false)!, /clan only/);
  const c = chatModeChoices('everyone', false);
  assert.deepEqual(c.find((x) => x.value === 'clan'), { value: 'clan', label: 'Clan only', disabled: true, why: CLAN_MODE_LOCKED });
  assert.equal(chatModeChoices('clan', false).find((x) => x.value === 'clan')!.disabled, false);
});

test('blocked words: cleaned, de-duplicated, capped; matched as plain text anywhere, ignoring case', () => {
  const c = cleanBlockedWords(['  Scam ', 'scam', 'free  gp', '', '.*']);
  assert.deepEqual(c, { ok: true, words: ['scam', 'free gp', '.*'] });
  assert.equal(cleanBlockedWords('scam').ok, false);
  assert.equal(cleanBlockedWords(['a']).ok, false);
  assert.equal(cleanBlockedWords(['x'.repeat(31)]).ok, false);
  assert.equal(cleanBlockedWords(Array.from({ length: BLOCKED_WORDS_MAX + 1 }, (_, i) => `w${i}`)).ok, false);
  assert.equal(blockedIn('Get FREE   GP here', ['free gp']), 'free gp');
  assert.equal(blockedIn('nothing here', ['scam']), null);
  // No patterns: ".*" is only those two characters.
  assert.equal(blockedIn('anything', ['.*']), null);
  assert.equal(blockedIn('look .* here', ['.*']), '.*');
  // A bad stored row reads as defaults.
  assert.deepEqual(readChatSettings({ slowS: 7, mode: 'nobody', words: 'x' }), { slowS: 0, mode: 'everyone', words: [] });
  assert.deepEqual(readChatSettings(null), { slowS: 0, mode: 'everyone', words: [] });
});

test('a viewer’s line: the mode first, then slow mode, then words; the host passes all three', () => {
  const now = 100_000;
  assert.deepEqual(chatRuleCheck(set({ mode: 'off' }), viewer, false, 'hi', null, now), { ok: false, status: 403, error: 'Chat is off. Only the streamer and their mods can talk.' });
  assert.deepEqual(chatRuleCheck(set({ slowS: 10 }), viewer, false, 'hi', now - 3000, now), { ok: false, status: 429, error: 'Slow mode: wait 7 s.' });
  assert.deepEqual(chatRuleCheck(set({ words: ['scam'] }), viewer, false, 'a SCAM', null, now), { ok: false, status: 400, error: BLOCKED_MESSAGE });
  assert.deepEqual(chatRuleCheck(set({ slowS: 30, mode: 'off', words: ['scam'] }), { ...viewer, host: true }, false, 'scam', now, now), { ok: true });
  assert.deepEqual(chatRuleCheck(set({ slowS: 10 }), viewer, false, 'hi', now - 10_000, now), { ok: true });
});

test('who may change what: mods set slow mode and the chat mode and lift; words and mods are the streamer’s', () => {
  for (const a of ['slow', 'mode', 'lift'] as const) assert.equal(mayModAct('mod', a), true, a);
  for (const a of ['words', 'addMod', 'removeMod'] as const) assert.equal(mayModAct('mod', a), false, a);
  for (const a of ['slow', 'mode', 'words', 'lift', 'addMod', 'removeMod'] as const) {
    assert.equal(mayModAct('owner', a), true, a);
    assert.equal(mayModAct(null, a), false, a);
  }
});

test('the log in words, and time left on a timeout', () => {
  assert.equal(modLogLine('timeout', 'Ana', 'Bob', '5m'), 'Ana timed out Bob for 5m');
  assert.equal(modLogLine('slow', 'Ana', null, '0'), 'Ana set slow mode to off');
  assert.equal(modLogLine('slow', 'Ana', null, '10'), 'Ana set slow mode to 10 s');
  assert.equal(modLogLine('mode', 'Ana', null, 'clan'), 'Ana set chat to clan only');
  assert.equal(modLogLine('mod_add', 'Ana', 'Bob', null), 'Ana made Bob a mod');
  assert.equal(modLogLine('end', 'Ana', null, 'streamer'), 'Ana ended the stream');
  assert.equal(agoShort(0, 30_000), 'now');
  assert.equal(agoShort(0, 4 * 60_000), '4 min');
  assert.equal(agoShort(0, 3 * 3_600_000), '3 h');
  assert.equal(timeLeftLabel(null, 0), 'Banned');
  assert.equal(timeLeftLabel(12 * 60_000 - 1, 0), '12 min left');
  assert.equal(timeLeftLabel(3 * 3_600_000, 0), '3 h left');
  assert.equal(timeLeftLabel(3 * 86_400_000, 0), '3 d left');
});

test('reports: a known reason, a short note, a note for "something else", a real line id', () => {
  assert.deepEqual(readReport({ reason: 'spam' }), { ok: true, reason: 'spam', note: null, lineId: null });
  assert.deepEqual(readReport({ reason: 'hate', note: '  slurs   in chat ', lineId: 4 }), { ok: true, reason: 'hate', note: 'slurs in chat', lineId: 4 });
  assert.equal(readReport({ reason: 'bad' }).ok, false);
  assert.equal(readReport({ reason: 'other' }).ok, false);
  assert.equal(readReport({ reason: 'spam', note: 'x'.repeat(301) }).ok, false);
  assert.equal(readReport({ reason: 'spam', lineId: -2 }).ok, false);
  assert.equal(readReport({ reason: 'spam', lineId: 1.5 }).ok, false);
});

test('staff levels: support only dismisses; staff and root do everything; anyone else nothing', () => {
  for (const a of ['end', 'hide', 'unhide', 'suspend', 'unsuspend', 'resolve'] as const) {
    assert.equal(staffLiveMay('support', a), false, a);
    assert.equal(staffLiveMay('staff', a), true, a);
    assert.equal(staffLiveMay('root', a), true, a);
    assert.equal(staffLiveMay('none', a), false, a);
  }
  assert.equal(staffLiveMay('support', 'dismiss'), true);
  assert.equal(staffLiveMay(null, 'dismiss'), false);
});

test('suspensions: periods end when they say; until lifted never ends; a reason is required', () => {
  assert.equal(suspendUntil('7d', 0)!.getTime(), 7 * 86_400_000);
  assert.equal(suspendUntil('forever', 0), null);
  assert.equal(suspended({ until: null }, 5), true);
  assert.equal(suspended({ until: new Date(10) }, 5), true);
  assert.equal(suspended({ until: new Date(10) }, 10), false);
  assert.equal(suspended(null, 5), false);
  assert.equal(readStaffReason('  no '), null);
  assert.equal(readStaffReason(' slurs  on stream '), 'slurs on stream');
  assert.equal(readStaffReason('x'.repeat(301)), null);
});

test('End live on the push wire: Reel hears {"t":"endLive","by"} for the stream’s character only', async () => {
  const { parseReel, reelEndNotice } = await import('../src/lib/push/reelWire.ts');
  const n = reelEndNotice(42, 'staff')!;
  assert.deepEqual(parseReel(n), { accountId: 42, m: { t: 'endLive', by: 'staff' } });
  assert.equal(reelEndNotice(1.5, 'streamer'), null);
  assert.equal(parseReel(JSON.stringify({ k: 'reel', a: 42, m: { t: 'nope' } })), null);
});
