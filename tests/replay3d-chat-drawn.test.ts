// Run: npx tsx --test tests/replay3d-chat-drawn.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { chatboxPieces, DEFAULT_CHATBOX, splitChatPieces } from '../src/lib/replay3d/hud/chatbox.ts';
import { lineText } from '../src/lib/replay3d/hud/chatTags.ts';
import { chatIconNumbers } from '../src/lib/replay3d/hud/chatIcons.ts';
import { HudAssets } from '../src/lib/replay3d/hud/draw.ts';
import { chatIconRefs, pluginChatIcon, prefetchPluginSprites, type ImageDecoder } from '../src/lib/replay3d/hud/pluginSprites.ts';
import { hudStateAt, hudTimeline, type SideItem } from '../src/lib/replay3d/hud/state.ts';
import { sanitizeLive, scrubPrivate } from '../src/lib/replay3d/privacy.ts';
import { tapeRefs } from '../src/lib/replayAssetRules.ts';

/**
 * The Anvil plugin paints chat as the chat box draws it (ChatFlair: a Supporter's name colours, a Patron's star, the tenure
 * badge, the chat icon after a relayed name, a broadcast's painted name), never in the message data. Reel records the line
 * as drawn a tick later (`cp`) and the pictures of the chat icons it names (`ci`); the viewer draws exactly that, from the
 * line's own tick, and nothing the streamer's chat box didn't show.
 */

const frame = (ui: Record<string, unknown> | null, ms = 0) => [ms, 0, [], [], [], ui, 0];
const PAINTED = '<img=12><img=70><col=ff0000>B</col><col=ee0000>ob</col><img=71>';
const texts = (p: SideItem[]) => p.filter((i): i is Extract<SideItem, { k: 'text' }> => i.k === 'text').map((i) => i.text);
const font = { ascent: 12, taggedWidth: (t: string) => t.replace(/<[^>]*>/g, '').length * 6, componentLines: (t: string) => [t] };

test('a painted sender draws as drawn from its own tick (no plain flash before the cp tick)', () => {
  const frames = [
    frame({ chat: [[2, '<img=12>Bob', 'hi'], [2, 'Alice', 'plain']] }, 1000),
    frame({ cp: [[2, '<img=12>Bob', 'hi', PAINTED, null]] }, 1600),
  ];
  const tl = hudTimeline(frames);
  const bob = tl[0].chat[0];
  assert.equal(bob.drawnName, PAINTED, 'tied back to the line on frame 0');
  assert.equal(bob.name, '<img=12>Bob', 'the recorded name stays as it came');
  assert.equal(tl[0].chat[1].drawnName, undefined);
  const lines = texts(chatboxPieces(tl[1].chat, DEFAULT_CHATBOX, font, 0, 0));
  assert.ok(lines.includes(`${PAINTED}:`), lines.join('|'));
  assert.ok(lines.includes('Alice:'));
  assert.equal(hudStateAt(frames, 0).chat[0].drawnName, PAINTED);
});

test('a drawn form with other words, foreign tags or no line to name is never drawn', () => {
  const frames = [
    frame({ chat: [[2, 'Bob', 'hi'], [2, 'Eve', 'yo'], [44, '', 'Bob has completed a quest']] }),
    frame({
      cp: [
        [2, 'Bob', 'hi', '<col=ff0000>Rob</col>', null],
        [2, 'Eve', 'yo', '<u=ffffff>Eve</u>', null],
        [44, '', 'Bob has completed a quest', null, '<col=ff0000>Bob</col> has completed a quest!'],
        [2, 'Zed', 'never said', '<col=ff0000>Zed</col>', null],
      ],
    }),
  ];
  const st = hudTimeline(frames)[1];
  assert.deepEqual(
    st.chat.map((l) => [l.drawnName, l.drawnText]),
    [
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ],
  );
});

test("a line of its own (a broadcast, Anvil's own line) draws its painted words; a repeated line ties to the newest untied", () => {
  const drawn = '<img=70><col=ff0000>Bob</col> has completed a quest: <col=0000ff>Dragon Slayer</col>';
  const line = [44, '', 'Bob has completed a quest: <col=0000ff>Dragon Slayer</col>'];
  const frames = [frame({ chat: [line] }), frame({ chat: [[...line]] }), frame({ cp: [[...line, null, drawn]] })];
  const st = hudTimeline(frames)[2];
  assert.equal(st.chat[0].drawnText, undefined, 'the older copy');
  assert.equal(st.chat[1].drawnText, drawn);
  assert.equal(lineText(st.chat[1], false, false), drawn);
  assert.ok(texts(chatboxPieces(st.chat, DEFAULT_CHATBOX, font, 0, 0)).includes(drawn));
});

test('the split private chat draws the drawn name too', () => {
  const frames = [frame({ chat: [[3, 'Bob', 'yo']] }), frame({ cp: [[3, 'Bob', 'yo', '<col=ff0000>Bob</col>', null]] })];
  const st = hudTimeline(frames)[1];
  assert.deepEqual(texts(splitChatPieces(st.chat, DEFAULT_CHATBOX, 0, 300)), ['From <col=ff0000>Bob</col>: yo']);
});

test('ci: chat icon pictures by number, asked for like any image; the drawn names count as chat for the icons fetched', async () => {
  const STAR = 'a'.repeat(64);
  const frames = [frame({ ci: { '70': { $img: STAR }, '-1': { $img: STAR }, x: { $img: STAR }, '71': 'png' } }), frame({ cp: [[2, 'Bob', 'hi', PAINTED, null]] })];
  assert.deepEqual([...chatIconRefs(frames)], [[70, STAR]]);
  assert.deepEqual([...tapeRefs(frames).img], [STAR]);
  assert.deepEqual(chatIconNumbers(frames).sort(), [12, 70, 71]);
  const cache = { store: { holds: () => false } } as never;
  const fetchImpl = (async () => new Response(new Uint8Array([1]), { status: 200 })) as typeof fetch;
  const decode: ImageDecoder = async () => ({ width: 11, height: 11, rgba: new Uint8ClampedArray(11 * 11 * 4) });
  assert.equal(await prefetchPluginSprites(cache, frames, { fetchImpl, decode }), 0, 'no plugin sprites, only an icon');
  assert.equal(pluginChatIcon(cache, 70)?.width, 11);
  assert.equal(new HudAssets(cache).chatIcon(70)?.canvasWidth, 11, 'drawn in place of what the site would draw for 70');
  assert.equal(new HudAssets(cache).chatIcon(71), undefined);
});

test('cp and ci reach live viewers; private ones go unless shown, World Hider masks the drawn words; a hidden chat box takes cp', () => {
  const ci = { '70': { $img: 'a'.repeat(64) } };
  const mk = () => [
    frame({
      ci,
      cp: [
        [2, 'Bob', 'hi', '<col=ff0000>Bob</col>', null],
        [3, 'Bob', 'pm', '<col=ff0000>Bob</col>', null],
        [0, '', 'Bob is on World 330', null, '<col=ff0000>Bob</col> is on World 330'],
      ],
    }),
  ];
  const f = mk();
  sanitizeLive(f as unknown[], new Set());
  scrubPrivate(f as unknown[][], true);
  const u = f[0][5] as Record<string, unknown>;
  assert.deepEqual(u.ci, ci);
  assert.deepEqual(u.cp, [
    [2, 'Bob', 'hi', '<col=ff0000>Bob</col>', null],
    [0, '', 'Bob is on World XXX', null, 'Bob is on World XXX'],
  ], 'a masked line goes in one form, its tags out, drawn form too');
  const pm = mk();
  scrubPrivate(pm as unknown[][], false, () => null, true);
  assert.equal(((pm[0][5] as Record<string, unknown>).cp as unknown[]).length, 3, 'PMs kept where the streamer shows them');
  const hidden = mk();
  sanitizeLive(hidden as unknown[], new Set([162]));
  assert.equal('cp' in (hidden[0][5] as Record<string, unknown>), false);
});
