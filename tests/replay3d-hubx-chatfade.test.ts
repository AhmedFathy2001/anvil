import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlay settings first, as the app loads them (they list the hubx modules).
import '../src/lib/replay3d/overlays/parse.ts';

import {
  allowedByTabs,
  chatboxState,
  chatFade,
  chatFadeSettings,
  chatFadeTimeline,
  colourSpans,
  fadeAlpha,
  firstBaseline,
  ingest,
  stackLines,
  stripIngestPrefixes,
  T,
  wrapPieces,
  type FadeLine,
} from '../src/lib/replay3d/overlays/hubx/chatFade.ts';

const defaults = chatFadeSettings(new Map());
/** Every character 5 px. */
const measure = (s: string) => s.length * 5;
const ON = { Game: 'On', Public: 'On', Private: 'On', Channel: 'On', Clan: 'On', Trade: 'On' };

/** The collapsed chatbox's tab row as Reel records it (w162). */
const collapsed = (game = 'On') => [
  [0, 0, 516, 519, 23, 1018, 0, 0],
  [1, 67, 516, 56, 22, 494, 16777215, 1, 1, 1, 'Game<br> '],
  [1, 67, 516, 56, 22, 494, 65280, 1, 1, 1, `<br>${game}`],
  [1, 129, 516, 56, 22, 494, 16777215, 1, 1, 1, 'Public<br> '],
  [1, 129, 516, 56, 22, 494, 65280, 1, 1, 1, '<br>On'],
];
const open = () => [...collapsed(), [0, 0, 374, 519, 142, 1017, 0, 0]];

test('chat fade: defaults are the plugin’s (3 s hold, 2 s fade, 8 lines, RuneScape Small, only while collapsed)', () => {
  assert.equal(defaults.displayMs, 3000);
  assert.equal(defaults.fadeMs, 2000);
  assert.equal(defaults.maxMessages, 8);
  assert.equal(defaults.font, 494);
  assert.equal(defaults.maxWidth, 500);
  assert.equal(defaults.onlyWhenHidden, true);
  assert.equal(defaults.show.trade, false);
  assert.equal(defaults.show.examine, false);
  assert.equal(chatFade.enableKey, 'chatfadeplugin');
  const s = chatFadeSettings(new Map([['chatfade.fontType', 'BOLD'], ['chatfade.displayDuration', '5'], ['chatfade.showTradeMessages', 'true']]));
  assert.equal(s.font, 496);
  assert.equal(s.displayMs, 5000);
  assert.equal(s.show.trade, true);
});

test('chat fade: full opacity for the hold, then a straight fade to nothing', () => {
  const l = {} as FadeLine;
  assert.equal(fadeAlpha(defaults, l, 2999), 1);
  assert.equal(fadeAlpha(defaults, l, 4000), 0.5);
  assert.equal(fadeAlpha(defaults, l, 5000), 0);
});

test('chat fade: game macros colour the line, player text is not expanded', () => {
  const spans = colourSpans('@mes_hl_red@Your divine potion effect is about to expire.', 0xff64c8ff, true);
  // The cache's table (hud/chatTags), the parchment look the collapsed chatbox shows.
  assert.deepEqual(spans, [{ text: 'Your divine potion effect is about to expire.', colour: 0xffe00a19 }]);
  assert.equal(colourSpans('plain', 0xff64c8ff, true), null);
  const lines = ingest([], [T.PUBLICCHAT, 'Bob', 'mail me @red@ now'], 0, defaults, ON);
  assert.equal(lines[0].text, 'mail me @red@ now');
  assert.equal(lines[0].spans, null);
  assert.equal(lines[0].colour, 0xffffffff);
});

test('chat fade: types, senders and NPC speech', () => {
  let l = ingest([], [T.CLAN_MESSAGE, '', 'Bob has reached level 99.'], 0, defaults, ON);
  assert.equal(l[0].colour, 0xffff8282);
  assert.equal(l[0].sender, null);
  l = ingest([], [T.DIALOG, '', 'Wise Old Man|Hello there.'], 0, defaults, ON);
  assert.equal(l[0].sender, 'Wise Old Man');
  assert.equal(l[0].text, 'Hello there.');
  l = ingest([], [T.PRIVATECHAT, 'Zezima', 'hi'], 0, defaults, ON);
  assert.equal(l[0].sender, 'From Zezima');
  // Trade and examine are off by default.
  assert.equal(ingest([], [T.ITEM_EXAMINE, '', 'A sword.'], 0, defaults, ON).length, 0);
  assert.equal(stripIngestPrefixes('CA_ID:413|Congratulations!'), 'Congratulations!');
  assert.equal(stripIngestPrefixes('7|Congratulations, you just advanced a Cooking level.'), 'Congratulations, you just advanced a Cooking level.');
});

test('chat fade: the chat tabs hide what they hide in the chatbox', () => {
  assert.equal(allowedByTabs(T.SPAM, { Game: 'Filtered' }), false);
  assert.equal(allowedByTabs(T.GAMEMESSAGE, { Game: 'Filtered' }), true);
  assert.equal(allowedByTabs(T.PUBLICCHAT, { Public: 'Hide' }), false);
  assert.equal(allowedByTabs(T.CLAN_CHAT, { Clan: 'Off' }), false);
  assert.equal(allowedByTabs(T.FRIENDSCHAT, { Channel: 'Off' }), false);
  assert.equal(allowedByTabs(T.GAMEMESSAGE, {}), true);
});

test('chat fade: no list filtering or censoring here (Reel sends chat already filtered)', () => {
  // Lists in an older tape's config are ignored: the line comes through as recorded.
  const s = chatFadeSettings(new Map([['chatfade.ignoredMessages', 'You drink'], ['chatfade.filteredWords', 'darn'], ['chatfade.ignoredRegex', '(a+)+$'], ['chatfade.allowOnlyMatching', 'true']]));
  assert.equal(ingest([], [T.SPAM, '', 'You drink some of your potion.'], 0, s, ON).length, 1);
  assert.equal(ingest([], [T.PUBLICCHAT, 'Bob', 'oh darn it'], 0, s, ON)[0].text, 'oh darn it');
});

test('chat fade: duplicates fold into one line with a count when collapsing is on', () => {
  const s = chatFadeSettings(new Map([['chatfade.collapseGameMessages', 'true']]));
  let l = ingest([], [T.GAMEMESSAGE, '', 'A'], 0, s, ON);
  l = ingest(l, [T.GAMEMESSAGE, '', 'B'], 100, s, ON);
  l = ingest(l, [T.GAMEMESSAGE, '', 'A'], 200, s, ON);
  assert.deepEqual(
    l.map((x) => [x.text, x.count, x.at]),
    [
      ['B', 1, 100],
      ['A', 2, 200],
    ],
  );
  // Off by default: a repeat is its own line.
  assert.equal(ingest(ingest([], [T.GAMEMESSAGE, '', 'A'], 0, defaults, ON), [T.GAMEMESSAGE, '', 'A'], 1, defaults, ON).length, 2);
});

test('chat fade: clan drops tier the item by value', () => {
  const l = ingest([], [T.CLAN_MESSAGE, '', 'Bob received a drop: Twisted bow (1,200,000,000 coins).'], 0, defaults, ON);
  const item = l[0].spans!.find((s) => s.text.startsWith('Twisted bow'));
  assert.equal(item?.colour, 0xffff66b2);
});

test('chat fade: the recorded chatbox says closed, open, nested, and each tab’s state', () => {
  assert.deepEqual(chatboxState(collapsed('Filtered')), { away: true, dialog: false, tabs: { Game: 'Filtered', Public: 'On' }, chatTop: null });
  assert.equal(chatboxState(open()).away, false);
  assert.equal(chatboxState(open()).chatTop, 374);
  assert.equal(chatboxState([...collapsed(), [6, 229]]).dialog, true);
});

test('chat fade: game lines show from their frame, public chat a tick earlier, the first frame’s history is left out; the list ages out', () => {
  const frames = [
    [0, 0, [], [], null, { w162: collapsed(), chat: [[T.GAMEMESSAGE, '', 'Old']] }, 1000],
    [600, 0, [], [], null, { chat: [[T.GAMEMESSAGE, '', 'Hello']] }, 1030],
    [1200, 0, [], [], null, { chat: [[T.PUBLICCHAT, 'Bob', 'hi']] }, 1060],
    ...Array.from({ length: 10 }, (_, i) => [1800 + i * 600, 0, [], [], null, null, 1090 + i * 30]),
  ];
  const tl = chatFadeTimeline(frames, () => defaults);
  assert.equal(tl[0].lines.length, 0);
  assert.deepEqual(
    tl[1].lines.map((l) => [l.text, l.at]),
    [
      ['Hello', 600],
      ['hi', 600],
    ],
  );
  assert.equal(tl[1].away, true);
  assert.equal(tl[9].lines.length, 2);
  assert.equal(tl[10].lines.length, 0);
  const off = chatFadeTimeline(frames, () => null);
  assert.equal(off[1].lines.length, 0);
});

test('chat fade: wrapping breaks at spaces with the indent, the stack keeps the newest lines', () => {
  const rows = wrapPieces([{ text: 'aaaa bbbb cccc', colour: 1 }], measure, 50, 40);
  assert.deepEqual(
    rows.map((r) => r.map((p) => p.text).join('')),
    ['aaaa bbbb', 'cccc'],
  );
  const long = wrapPieces([{ text: 'x'.repeat(25), colour: 1 }], measure, 50, 40);
  assert.deepEqual(
    long.map((r) => r.map((p) => p.text).join('').length),
    [10, 8, 7],
  );
  const s = chatFadeSettings(new Map([['chatfade.maxMessages', '2']]));
  const lines = ['one', 'two', 'three'].map((text, i) => ({ at: i, type: 0, sender: null, text, colour: 0, spans: null, count: 1 }));
  const st = stackLines(s, lines, measure);
  assert.deepEqual(
    st.shown.map((x) => x.line.text),
    ['two', 'three'],
  );
  // Six lines of RuneScape Small (12) a pixel apart, ending a line above 539 - 22 - 4.
  assert.equal(firstBaseline(539 - 22 - 4, 12, 1, 6), 436);
});

test("RuneLite's own lines (CONSOLE 99) show as the client shows them: 'RuneLite:' in the name colour, the message in the game colour; a game message for the chat switches", async () => {
  const { chatKindOf, chatDefaults } = await import('../src/lib/chatShowRules.ts');
  const { pieces } = await import('../src/lib/replay3d/overlays/hubx/chatFade.ts');
  // Beta live stream 8, 22:06:00 and 22:06:02 (Thrall Helper's reminder, then a console line with no name).
  const s = chatFadeSettings(new Map([['chatfade.colorizeUsernames', 'true'], ['chatfade.usernameColor', '-1']]));
  let lines: readonly FadeLine[] = [];
  lines = ingest(lines, [99, 'RuneLite', 'Spell Reminder: You need to summon a thrall!'], 0, s, ON);
  lines = ingest(lines, [99, '', '<col=5fd7ff>[anvil-verify]</col> capturing: 875 frames'], 2400, s, ON);
  assert.equal(lines.length, 2);
  assert.deepEqual(pieces(s, lines[0]), [
    { text: 'RuneLite: ', colour: 0xffffffff },
    { text: 'Spell Reminder: You need to summon a thrall!', colour: s.colours.game },
  ]);
  assert.equal(lines[1].sender, null);
  assert.equal(pieces(s, lines[1])[0].text, '[anvil-verify]');
  // Shown where game messages are: the streamer's "Game messages" switch decides, on by default everywhere.
  assert.equal(chatKindOf(99), 'game');
  for (const place of ['public', 'clan', 'link', 'rec'] as const) assert.equal(chatDefaults(place).game, true);
  // Gone only when the Game tab is off, as the client's own chat tab filter does.
  assert.equal(ingest([], [99, 'RuneLite', 'x'], 0, s, { ...ON, Game: 'Off' }).length, 0);
});
