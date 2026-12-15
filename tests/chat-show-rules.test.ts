// What chat shows on a stream and in a recording (lib/chatShowRules): each ChatMessageType's switch, the
// defaults by place, the filter the server applies, private messages kept only behind their switch (World
// Hider still applying), and what Reel is told.
//
// Run: npx tsx --test tests/chat-show-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHAT_KINDS, chatDefaults, chatKindOf, chatShown, filterChatKinds, normalizeChatChoices, shownKinds } from '@/lib/chatShowRules';
import { normalizeClipPrefs } from '@/lib/clipRules';
import { scrubPrivate, scrubWorld, worldIn } from '@/lib/replay3d/privacy';
import { reelConfig } from '@/lib/reelConfig';

test('every ChatMessageType goes to its switch (RuneLite ids)', () => {
  const want: Record<number, string> = {
    0: 'game', 1: 'public', 2: 'public', 3: 'private', 4: 'game', 5: 'private', 6: 'private', 7: 'private', 9: 'friends', 11: 'friends',
    12: 'game', 14: 'game', 27: 'game', 30: 'game', 41: 'clan', 43: 'clan', 44: 'clan', 46: 'clan', 90: 'public', 91: 'public',
    99: 'game', 101: 'trade', 102: 'trade', 103: 'trade', 104: 'friends', 105: 'game', 109: 'clan', 110: 'clan',
    111: 'gim', 112: 'gim', [-1]: 'gim', 114: 'game', 116: 'game', 118: 'game',
  };
  for (const [t, k] of Object.entries(want)) assert.equal(chatKindOf(Number(t)), k, `type ${t}`);
  assert.equal(chatKindOf('41'), 'game', 'only numbers');
});

test('defaults: public live has public, trade and game; clan and link streams add clan; recordings all but PMs', () => {
  assert.deepEqual(shownKinds(chatDefaults('public')), ['public', 'trade', 'game']);
  assert.deepEqual(shownKinds(chatDefaults('clan')), ['public', 'clan', 'trade', 'game']);
  assert.deepEqual(shownKinds(chatDefaults('link')), ['public', 'clan', 'trade', 'game']);
  assert.deepEqual(shownKinds(chatDefaults('rec')), CHAT_KINDS.filter((k) => k !== 'private'));
  for (const p of ['public', 'clan', 'link', 'rec'] as const) assert.equal(chatDefaults(p).private, false, p);
});

test('a switch the person set wins over the default; junk is dropped', () => {
  assert.deepEqual(normalizeChatChoices({ clan: true, private: 'yes', nope: true, game: false }), { clan: true, game: false });
  assert.deepEqual(normalizeChatChoices(null), {});
  const s = chatShown({ clan: true, game: false }, 'public');
  assert.equal(s.clan, true);
  assert.equal(s.game, false);
  assert.equal(s.public, true);
  assert.equal(chatShown({ clan: false }, 'clan').clan, false);
  const p = normalizeClipPrefs({ liveChat: { private: true, x: 1 }, recChat: 'no' });
  assert.deepEqual(p.liveChat, { private: true });
  assert.deepEqual(p.recChat, {});
  assert.deepEqual(normalizeClipPrefs(null).liveChat, {});
});

const frames = () => [
  [1000, 0, [], [], [], { chat: [[2, 'Bob', 'hi'], [41, 'Sam', 'clan line'], [43, '', 'Sam has joined.'], [3, 'Alice', 'a pm'], [-1, 'Gim', 'gim line'], [0, '', 'You eat the shark.']] }],
  [1600, 0, [], [], [], { wf: [[3, { chat: [[9, 'Fc', 'fc line'], [101, 'Tom', 'wishes to trade']] }]] }],
];
const lines = (f: unknown[]) => JSON.stringify(f);

test('the filter keeps only the kinds switched on, in-between changes too', () => {
  const f = frames();
  assert.equal(filterChatKinds(f, chatShown({}, 'public')), true);
  const s = lines(f);
  for (const keep of ['hi', 'You eat the shark.', 'wishes to trade']) assert.ok(s.includes(keep), keep);
  for (const gone of ['clan line', 'joined', 'a pm', 'gim line', 'fc line']) assert.ok(!s.includes(gone), gone);
  const g = frames();
  assert.equal(filterChatKinds(g, chatShown({ private: true, clan: true, friends: true, gim: true }, 'public')), false);
});

test('private messages: dropped unless kept, and World Hider still scrubs them when kept', () => {
  const pm = () => [[1000, 0, [], [], [], { chat: [[3, 'Alice', 'see you on w302'], [6, 'Alice', 'ok'], [2, 'Bob', 'world 330']] }]];
  const a = pm();
  scrubPrivate(a, true);
  assert.ok(!lines(a).includes('Alice'));
  const b = pm();
  scrubPrivate(b, true, () => null, true);
  assert.ok(lines(b).includes('see you on wXXX'), lines(b));
  assert.ok(!lines(b).includes('302'));
  assert.ok(lines(b).includes('"ok"'));
  assert.ok(lines(b).includes('world XXX'));
  // The split private-message layer goes either way.
  const c = [[1000, 0, [], [], [], { w163: [[1, 0, 0, 10, 10, 0, 0, 0, 0, 0, 'pm text']] }]];
  scrubPrivate(c, false, () => null, true);
  assert.ok(!lines(c).includes('pm text'));
});

test('Reel is told the kinds for a live stream as it would open now and for recordings', () => {
  const clips = normalizeClipPrefs({ obs: false, on: true, liveVis: 'public', liveChat: { clan: true }, recChat: { private: true } });
  const c = reelConfig(clips, true);
  assert.deepEqual(c.chat.live, ['public', 'clan', 'trade', 'game']);
  assert.deepEqual(c.chat.rec, [...CHAT_KINDS]);
  assert.deepEqual(reelConfig(normalizeClipPrefs({ liveVis: 'clan' }), true).chat.live, ['public', 'clan', 'trade', 'game']);
  assert.deepEqual(reelConfig(normalizeClipPrefs({}), true).chat.live, ['public', 'trade', 'game']);
});

test("a clip replay kept at upload: the split PM layer always goes, PM lines only behind the switch, world numbers only where its settings say World Hider", () => {
  const clip = () => [[1000, 0, [], [], [], { w163: [[1, 0, 0, 10, 10, 0, 0, 0, 0, 0, 'split pm']], chat: [[3, 'Alice', 'on w302'], [2, 'Bob', 'w330 hi']] }]];
  const off = clip();
  scrubPrivate(off, false, () => false, false);
  assert.ok(!lines(off).includes('split pm') && !lines(off).includes('Alice'));
  assert.ok(lines(off).includes('w330 hi'), 'no World Hider said: world numbers stay');
  const on = clip();
  scrubPrivate(on, false, () => false, true);
  assert.ok(!lines(on).includes('split pm') && lines(on).includes('on w302'));
});

test('World Hider finds a world number however tags or line breaks split it', () => {
  for (const s of ['World <br>301', 'World<br>301', 'Wor<col=ff0000>ld 301', 'Hop to<br>w<col=ff0000>301</col>', 'w<col=ff0000>302', 'Wor<col=ff0000>ld 3<col=ffffff>01', 'World 3<br>01']) {
    assert.ok(worldIn(s), s);
    assert.doesNotMatch(scrubWorld(s), /\d/, s);
  }
  assert.equal(scrubWorld('World<br>301'), 'World XXX');
  assert.equal(scrubWorld('Wor<col=ff0000>ld 3<col=ffffff>01'), 'Wor ld X XX');
  assert.equal(scrubWorld('You eat the anglerfish.<br>It heals 3 health.'), 'You eat the anglerfish.<br>It heals 3 health.');
  const f = [[1000, 0, [], [], [], { chat: [[0, '', 'Join World <br>301']] }]];
  scrubPrivate(f, true);
  assert.ok(!lines(f).includes('301'), lines(f));
});
