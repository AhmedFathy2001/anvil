// Live stream parity (stream 13, 2026-12-18, the client beside beta's /live): the viewer's chat box emptied. Reel's key
// batches carry no chat history (each tick brings only its new lines), and a join read from the key batch before it, so a
// viewer joining, or coming back to a hidden tab (a join again), had only the lines since that key batch: at 00:08:42 none
// at all, while the client showed eight. Also clan notices with no channel ("Gym Main has left.") lost "[The AFK Spot]".
//
// Run: npx tsx --test tests/live-join-chat.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { carryChat, mergeFeed } from '../src/lib/liveBuffer.ts';
import { joinChatFrom, LIVE_JOIN_WINDOW_MS, LIVE_WINDOW_MAX_BATCHES, windowPlan, type RingBatch } from '../src/lib/liveStreamRules.ts';
import { assembleWindow, type LooseReplay } from '../src/lib/replaySessionRules.ts';
import { hudTimeline } from '../src/lib/replay3d/hud/state.ts';

const T0 = 1_797_566_700_000;
const frame = (ms: number, ui: Record<string, unknown> | null = null): unknown[] => [ms, 0, [], [], [], ui];
const tape = (frames: unknown[][]): LooseReplay => ({ v: 1, frames, looks: {} });

const lastChat = (r: LooseReplay) => {
  const tl = hudTimeline(r.frames as unknown[][]);
  return tl[tl.length - 1].chat;
};

test('a join after a hidden tab keeps the lines the viewer had, older than any the join brings, each once', () => {
  // Held: a clan line and a game line, then more ticks.
  const held = assembleWindow(
    [
      tape([
        frame(T0, { chat: [[41, 'H A R L EM', 'Veyr', null, 'The AFK Spot']], cp: [[41, 'H A R L EM', 'Veyr', '<img=41>H A R L EM', null]] }),
        frame(T0 + 600, { chat: [[0, '', 'Selected: Obelisk 35']] }),
        frame(T0 + 1200, { chat: [[99, '', 'capturing']] }),
        ...Array.from({ length: 5 }, (_, i) => frame(T0 + 1800 + i * 600)),
      ]),
    ],
    T0,
    Infinity,
  )!;
  // The join (from a later key batch): it carries the line at T0 + 1200 (timed) and has a line of its own.
  const join = assembleWindow([tape([frame(T0 + 1200, { chat: [[99, '', 'capturing']] }), frame(T0 + 6000), frame(T0 + 6600, { chat: [[0, '', 'new']] }), frame(T0 + 7200)])], T0 + 6000, Infinity)!;
  assert.deepEqual(lastChat(join).map((l) => l.text), ['capturing', 'new'], 'the join alone: only since its key batch');
  const carried = carryChat(held, join);
  const chat = lastChat(carried);
  assert.deepEqual(
    chat.map((l) => [l.text, l.ms, l.channel ?? null]),
    [
      ['Veyr', T0, 'The AFK Spot'],
      ['Selected: Obelisk 35', T0 + 600],
      ['capturing', T0 + 1200],
      ['new', T0 + 6600],
    ].map((x) => [x[0], x[1], x[2] ?? null]),
  );
  assert.equal(chat[0].drawnName, '<img=41>H A R L EM', 'its drawn form goes with it');
  // And it stays through the next batches put together again.
  const next = mergeFeed(carried, [{ seq: 9, key: false, gap: false, frames: [frame(T0 + 7800, { chat: [[0, '', 'later']] })] }], -Infinity)!;
  assert.deepEqual(lastChat(next).map((l) => l.text), ['Veyr', 'Selected: Obelisk 35', 'capturing', 'new', 'later']);
});

test('nothing held (a first join), or nothing older: the join as it came', () => {
  const join = assembleWindow([tape([frame(T0, { chat: [[0, '', 'a']] }), frame(T0 + 600)])], T0 + 600, Infinity)!;
  assert.equal(carryChat(null, join), join);
  const held = tape([frame(T0 + 600, { chat: [[0, '', 'b']] })]);
  assert.equal(carryChat(held, join), join, 'the held lines are no older than the join');
});

test('a join reads the ring back two minutes for its chat, not only from the key batch before it', () => {
  const gate = T0 + 10 * 60_000;
  // A batch a second, a key batch every 30.
  const ring: RingBatch[] = [];
  for (let i = 0; i < 200; i++) {
    const fromMs = gate - 200_000 + i * 1000;
    ring.push({ seq: 100 + i, fromMs, toMs: fromMs + 999, key: i % 30 === 0, bytes: 1000 });
  }
  const plan = windowPlan(ring, gate - 8000, gate, gate)!;
  const from = joinChatFrom(ring, plan, gate);
  assert.ok(from < plan.fromSeq, 'earlier than the join key batch');
  const fromMs = ring.find((r) => r.seq === from)!.fromMs;
  assert.ok(fromMs <= gate - LIVE_JOIN_WINDOW_MS, 'reaches two minutes back');
  // Never more batches than one read takes.
  const big: RingBatch[] = Array.from({ length: 1000 }, (_, i) => ({ seq: i, fromMs: gate - 1000 * 200 + i * 200, toMs: gate - 1000 * 200 + i * 200 + 199, key: i % 150 === 0, bytes: 1 }));
  const p2 = windowPlan(big, gate - 8000, gate, gate)!;
  const f2 = joinChatFrom(big, p2, gate);
  assert.ok(big.filter((r) => r.seq >= f2 && r.fromMs <= p2.to).length <= LIVE_WINDOW_MAX_BATCHES);
  assert.ok(f2 <= p2.fromSeq);
});

test('a clan notice with no channel takes the clan name its chat came in', () => {
  const chat = lastChat(
    tape([
      frame(T0, { chat: [[41, 'H A R L EM', 'Veyr', null, 'The AFK Spot']] }),
      frame(T0 + 600, { chat: [[43, '', '<img=86><col=7f0000>Gym Main has left.</col>'], [46, '', 'Guest has left.']] }),
    ]),
  );
  assert.equal(chat[1].channel, 'The AFK Spot');
  assert.equal(chat[2].channel, undefined, 'no guest clan line seen: none guessed');
});

test("a clan line's sender rank icon (newer Reel: RuneLite's clan title icon in the name) stays through a join's carry", () => {
  const held = tape([frame(T0, { chat: [[41, '<img=72>Yakatak', 'Omg wc', null, 'The AFK Spot']] }), frame(T0 + 600)]);
  const join = assembleWindow([tape([frame(T0 + 1200), frame(T0 + 1800)])], T0 + 1200, Infinity)!;
  const [l] = lastChat(carryChat(held, join));
  assert.deepEqual([l.name, l.channel], ['<img=72>Yakatak', 'The AFK Spot']);
});
