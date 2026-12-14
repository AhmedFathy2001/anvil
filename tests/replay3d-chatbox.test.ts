// Run: npx tsx --test tests/replay3d-chatbox.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { chatboxPieces, DEFAULT_CHATBOX, foldChatbox, formatTimestamp, liveChat, type ChatboxSettings } from '../src/lib/replay3d/hud/chatbox.ts';
import { gameMessageText } from '../src/lib/replay3d/hud/chatTags.ts';
import { hudTimeline, type HudChatLine, type SideItem } from '../src/lib/replay3d/hud/state.ts';

/** A font measuring 6 pixels a character (tags take none), wrapping at spaces like the client. */
const font = {
  ascent: 12,
  taggedWidth: (t: string) => t.replace(/<[^>]*>/g, '').length * 6,
  componentLines(text: string, width: number, height: number) {
    if (height < 28) return [text];
    const out: string[] = [];
    let line = '';
    for (const w of text.split(' ')) {
      const next = line ? `${line} ${w}` : w;
      if (line && next.length * 6 > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
    return out;
  },
};

const texts = (p: SideItem[]) => p.filter((i): i is Extract<SideItem, { k: 'text' }> => i.k === 'text');
const at = Date.UTC(2026, 11, 12, 22, 9, 3);

test('timestamps: RuneLite default [HH:mm] in the streamer offset, other SimpleDateFormat letters', () => {
  assert.equal(formatTimestamp('[HH:mm]', at, 120), '[00:09]');
  assert.equal(formatTimestamp('[HH:mm]', at, 0), '[22:09]');
  assert.equal(formatTimestamp("h:mm:ss a 'at' d/M/yy", at, 0), '10:09:03 PM at 12/12/26');
  assert.equal(formatTimestamp('[kk:mm]', Date.UTC(2026, 0, 1, 0, 5), 0), '[24:05]');
});

test('settings: timestamp, key remapping and join/leave timeout from rl; transparency from vb; name from pi', () => {
  let s = foldChatbox(DEFAULT_CHATBOX, { rl: { timestamp: 'on', 'timestamp.format': '[HH:mm:ss]', 'timestamp.opaqueTimestamp': '-65536', keyremapping: 'on', 'clanchat.joinLeaveTimeout': '5' } });
  assert.deepEqual(s.timestamp, { format: '[HH:mm:ss]', opaque: 0xff0000, transparent: null });
  assert.equal(s.enterToChat, true);
  assert.equal(s.joinLeaveTicks, 5);
  s = foldChatbox(s, { vb: [2176, 0, 4608, 1, 6374, 0], pi: { me: '6,0,7,-4,dead person' }, tz: 120 });
  assert.equal(s.transparent, true);
  assert.equal(s.me, 'dead person');
  assert.equal(s.tz, 120);
  // Older tapes: the plugin's switch under runelite.
  assert.equal(foldChatbox(DEFAULT_CHATBOX, { rl: { 'runelite.timestampplugin': 'true' } }).timestamp?.format, '[HH:mm]');
  assert.equal(foldChatbox(DEFAULT_CHATBOX, { rl: {} }).timestamp, null);
});

test('join/leave lines leave the chatbox after Chat Channels timeout; other lines stay', () => {
  const lines: HudChatLine[] = [
    { type: 43, name: '', text: '<img=86><col=7f0000>Gym Main has left.</col>', ms: 1000 },
    { type: 99, name: '', text: "You've killed an Iorwerth Warrior for 90 loot.", ms: 1000 },
  ];
  assert.equal(liveChat(lines, 1000 + 21 * 600, 20).length, 2);
  assert.deepEqual(liveChat(lines, 1000 + 22 * 600, 20).map((l) => l.type), [99]);
  assert.equal(liveChat(lines, 1e12, 0).length, 2);
});

test('layout: newest line top at 104, 14 a row, name then message 3 px on, scrollbar and input line', () => {
  const s: ChatboxSettings = { ...DEFAULT_CHATBOX, me: 'dead person', timestamp: { format: '[HH:mm]', opaque: null, transparent: null }, tz: 120 };
  const p = chatboxPieces(
    [
      { type: 2, name: 'H A', text: 'hi', ms: at },
      { type: 99, name: 'RuneLite', text: 'You are now out of combat!', ms: at },
      { type: 115, name: '', text: 'a dialogue box', ms: at },
    ],
    s,
    font,
    0,
    374,
  );
  const t = texts(p);
  // The console line, no name; the dialogue (115) is never listed.
  assert.deepEqual(t[0], { k: 'text', x: 10, y: 374 + 104, w: 486, h: 14, font: 495, colour: 0, xAlign: 0, yAlign: 0, shadow: false, text: '[00:09] You are now out of combat!', rows: [380, 494], cols: [7, 496] });
  assert.equal(t[1].text, '[00:09] H A:');
  assert.equal(t[1].y, 374 + 90);
  assert.equal(t[2].x, 10 + '[00:09] H A:'.length * 6 + 3);
  assert.equal(t[2].colour, 0x0000ff);
  assert.ok(!t.some((x) => x.text.includes('dialogue')));
  const input = t[t.length - 1];
  assert.equal(input.text, 'dead person: <col=0000ff>*</col>');
  assert.equal(input.y, 374 + 120);
  const sprites = p.filter((i) => i.k === 'sprite').map((i) => (i as { sprite: number }).sprite);
  assert.deepEqual(sprites, [792, 790, 789, 791, 773, 788]);
});

test('layout: a long message wraps onto more rows, pushing older lines up', () => {
  const long = Array.from({ length: 30 }, () => 'word').join(' ');
  const t = texts(chatboxPieces([{ type: 0, name: '', text: 'older' }, { type: 0, name: '', text: long }], DEFAULT_CHATBOX, font, 0, 0));
  assert.equal(t[0].h, 28);
  assert.equal(t[0].y, 104 - 14);
  assert.equal(t[1].y, 104 - 28);
});

test('state: each chat line keeps the epoch ms of the frame that brought it (or its own 4th element)', () => {
  const frames = [
    [5000, 0, [], [], [], { chat: [[0, '', 'a', 1234]], rl: { timestamp: 'on' } }],
    [5600, 0, [], [], [], { chat: [[0, '', 'b']] }],
  ];
  const tl = hudTimeline(frames);
  assert.deepEqual(tl[1].chat.map((l) => l.ms), [1234, 5600]);
  assert.equal(tl[1].chatbox?.timestamp?.format, '[HH:mm]');
});

test('a combat task line: its CA_ID marker never drawn, the task name in green (darker on the parchment box)', () => {
  const line = "CA_ID:594|Congratulations, you've completed an easy combat task: @ach_comp@Elemental Company</col> (1 point).";
  assert.equal(gameMessageText(line), "Congratulations, you've completed an easy combat task: <col=06600c>Elemental Company</col> (1 point).");
  assert.equal(gameMessageText(line, true), "Congratulations, you've completed an easy combat task: <col=0dc10d>Elemental Company</col> (1 point).");
  // An older line without the colour mark: the name coloured all the same.
  assert.equal(
    gameMessageText("CA_ID:12|Congratulations, you've completed a hard combat task: Whack-a-Mole (3 points)."),
    "Congratulations, you've completed a hard combat task: <col=06600c>Whack-a-Mole</col> (3 points).",
  );
  // Another feature's marker: dropped, the text as it is.
  assert.equal(gameMessageText('LEAGUE_ID:7|You have unlocked a relic.'), 'You have unlocked a relic.');
  // No marker: untouched, even if it reads like one later on.
  assert.equal(gameMessageText('You say CA_ID:1|hi'), 'You say CA_ID:1|hi');
  const s: ChatboxSettings = { ...DEFAULT_CHATBOX, me: 'dead person' };
  const t = texts(chatboxPieces([{ type: 0, name: '', text: line, ms: at }], s, font, 0, 374));
  assert.ok(!t.some((x) => x.text.includes('CA_ID')));
  assert.ok(t.some((x) => x.text.includes('<col=06600c>Elemental Company</col>')));
});
