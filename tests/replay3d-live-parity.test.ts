import { test } from 'node:test';
import assert from 'node:assert/strict';
// Loaded first: the hubx registry and the overlays import each other.
import '../src/lib/replay3d/overlays/parse.ts';
import { assembleWindow } from '../src/lib/replaySessionRules.ts';
import { hudTimeline, recentXp } from '../src/lib/replay3d/hud/state.ts';
import { frameAt, xpDropsSettings, xpDropsTimeline } from '../src/lib/replay3d/overlays/hubx/xpDrops.ts';
import { toaSettings, toaTimeline } from '../src/lib/replay3d/overlays/hubx/toaQol.ts';
import { unpottedReminderSettings, unpottedReminderTimeline } from '../src/lib/replay3d/overlays/hubx/unpottedReminder.ts';
import { coxQolTimeline } from '../src/lib/replay3d/overlays/hubx/coxQol.ts';
import { MAX_TICKS_BEFORE, ticksBefore } from '../src/lib/replay3d/overlays/hubx/reminderTape.ts';
import type { TapeFrame } from '../src/lib/replay3d/overlays/hubx/types.ts';

/**
 * Live parity: a live viewer's buffer cut at a teleport (LivePlayer rebuilds it with assembleWindow from
 * there) must draw what the whole tape draws from that tick on.
 */
const T0 = 1_000_000;
function tape(n: number, ui: (i: number) => Record<string, unknown> | null): unknown[][] {
  return Array.from({ length: n }, (_, i) => [T0 + i * 600, 0, [], [], 0, ui(i), 5000 + i * 30]);
}
const cutAt = (full: unknown[][], at: number) => assembleWindow([{ v: 1, frames: full }], full[at][0] as number, Infinity)!.frames as TapeFrame[];
const lv = () => new Array(48).fill(99);

test('live parity: game xp drops still floating up at the cut keep showing', () => {
  const full = tape(20, (i) => (i === 0 ? { lv: lv() } : i === 6 ? { xp: [3, 40] } : i === 7 ? { xp: [6, 25, 3, 8] } : null));
  for (const at of [7, 8, 9, 12]) {
    const cut = cutAt(full, at);
    const a = hudTimeline(full as TapeFrame[]);
    const b = hudTimeline(cut);
    for (let i = at; i < full.length; i++) {
      const age = (evs: { tick: number; skill: number; amount: number }[], now: number) => evs.map((d) => `${d.skill}:${d.amount}@${now - d.tick}`);
      assert.deepEqual(age(recentXp(b, i - at, 4), i - at), age(recentXp(a, i, 4), i), `cut ${at}, tick ${i}`);
    }
  }
});

test('live parity: Customizable XP Drops lines in flight at the cut keep flying', () => {
  const s = xpDropsSettings(new Map());
  const full = tape(20, (i) => (i === 0 ? { lv: lv() } : i === 6 ? { xp: [3, 40] } : i === 7 ? { xp: [6, 25] } : null));
  const fullT = xpDropsTimeline(full as TapeFrame[], () => s);
  const msOf = (i: number) => i * 600;
  for (const at of [7, 8, 10]) {
    const cutT = xpDropsTimeline(cutAt(full, at), () => s);
    for (let i = at; i < full.length; i++) {
      const view = (ds: (typeof fullT)[number]['drops'], now: number) => ds.map((d) => `${JSON.stringify(d.skills)}:${d.amount}@${frameAt(d, now).toFixed(3)}`);
      assert.deepEqual(view(cutT[i - at].drops, msOf(i - at)), view(fullT[i].drops, msOf(i)), `cut ${at}, tick ${i}`);
    }
  }
  assert.ok(xpDropsTimeline(cutAt(full, 8), () => s)[0].drops.length > 0);
});

test('live parity: the ToA Path of Het beam timer started before the cut runs on in step', () => {
  const s = toaSettings(new Map());
  const statue = [45485, 113, 110, 0, 10];
  const source = [45486, 107, 110, 0, 10];
  const full = tape(14, (i) => (i === 0 ? { dl: [] } : i === 1 ? { dl: [...statue, ...source], chat: [[0, '', 'Challenge started: Path of Het.']] } : null));
  const a = toaTimeline(full as TapeFrame[], () => s).map((t) => t.beam?.progress ?? null);
  assert.ok(a.some((p) => p != null));
  for (const at of [3, 5, 8]) {
    const b = toaTimeline(cutAt(full, at), () => s).map((t) => t.beam?.progress ?? null);
    assert.deepEqual(b, a.slice(at), `cut ${at}`);
  }
});

test('live parity: Unpotted Reminder takes no old drink from the cut buffer for its first tick', () => {
  const s = { ...unpottedReminderSettings(new Map()), ranged: true };
  const full = tape(30, (i) => {
    if (i === 0) return { lv: lv(), inv: [23733, 1] };
    if (i === 3) return { chat: [[0, '', 'You drink some of your divine ranging potion.']] };
    if (i === 6) return { xp: [4, 40] };
    return null;
  });
  const shown = (t: { since: number | null }[]) => t.map((x) => x.since != null);
  const a = shown(unpottedReminderTimeline(full as TapeFrame[], () => s));
  assert.equal(a[6], true);
  const b = shown(unpottedReminderTimeline(cutAt(full, 6), () => s));
  assert.deepEqual(b, a.slice(6));
});

test('live parity: a tape time from far away is capped and costs nothing (no loop over it)', () => {
  // A crafted tape: a frame an age before the window, and lines bringing their own times.
  const huge: unknown[][] = [
    [-8e15, 0, [], [], 0, { chat: [[0, '', 'Inviting party...', -1e300]] }, 0],
    [T0, 0, [], [], 0, { chat: [[0, '', 'hello', -9e15]] }, 5000],
    [T0 + 600, 0, [], [], 0, null, 5030],
  ];
  const cut = cutAt(huge, 1);
  const chat = (cut[0][5] as { chat: unknown[][] }).chat;
  // The window's times are its own ticks', never what the lines brought.
  assert.deepEqual(chat[0], [0, '', 'Inviting party...', -8e15]);
  assert.deepEqual(chat[1], [0, '', 'hello']);
  assert.equal(ticksBefore(cut, chat[0]), MAX_TICKS_BEFORE);
  assert.equal(ticksBefore(cut, [0, '', 'x', -Infinity]), 0);
  const started = Date.now();
  const t = coxQolTimeline(cut);
  assert.ok(Date.now() - started < 1000);
  assert.ok(t[0].timer != null && t[0].timer >= 0 && t[0].timer <= 5);
});
