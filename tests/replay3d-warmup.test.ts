import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlay settings first, as the app loads them (they list the hubx modules).
import '../src/lib/replay3d/overlays/catalog.ts';
import '../src/lib/replay3d/overlays/parse.ts';

import { assembleWindow, type LooseReplay } from '../src/lib/replaySessionRules.ts';
import { pluginOverlays, warmFrames } from '../src/lib/replay3d/overlays/index.ts';
import { mergeFeed } from '../src/lib/liveBuffer.ts';

const T0 = 1_800_000_000_000;
/** Opponent Information and XP Globes on (RuneLite's own, so no hub listing needed). */
const RL = { opponentinfo: 'on', 'runelite.xpglobesplugin': 'true' };

/** Our player, interacting with `target` (the row's 17th element). */
const me = (target: string | null) => ['me', -1, 3200 * 128, 3200 * 128, 0, -1, 808, -1, -1, -1, null, 0, -1, null, null, null, target];
/** An NPC row with its health bar (ratio/scale, -1: none shown). */
const npc = (key: string, id: number, ratio = -1, scale = -1) => [key, id, 3202 * 128, 3200 * 128, 0, -1, 808, -1, ratio, scale];
const tick = (i: number, actors: unknown[], ui: Record<string, unknown> | null = null) => [T0 + i * 600, 0, actors, [], [], ui];

/**
 * A fight: Zebak (11730) hit down to 0 by tick 20, its bar gone after, our player still on it; an xp drop on tick 18.
 * Then the window starts at tick 25.
 */
function fight(): LooseReplay {
  const frames: unknown[][] = [];
  for (let i = 0; i < 40; i++) {
    const bar = i >= 10 && i <= 20 ? npc('n1', 11730, Math.max(0, 30 - (i - 10) * 3), 30) : npc('n1', 11730);
    const ui: Record<string, unknown> = {};
    if (i === 0) Object.assign(ui, { rl: RL, lv: new Array(23).fill(99) });
    if (i === 18) ui.xp = [3, 400, 4, 1200];
    if (i === 23) Object.assign(ui, { chat: [[0, '', 'Your Zebak kill count is: 3.']], mv: [[1, 2, 3]] });
    frames.push(tick(i, [me('n1'), bar], Object.keys(ui).length ? ui : null));
  }
  return { v: 1, frames, looks: {} };
}

const at = (i: number) => T0 + i * 600;

test('a window hands the ticks before it as its lead: the first carries the interface, the last is its first tick as it came', () => {
  const w = assembleWindow([fight()], at(25), at(39), -Infinity, false, 60_000)!;
  assert.equal(w.frames[0][0], at(25));
  assert.ok(w.lead, 'a viewer window has a lead');
  assert.equal(w.lead![0][0], at(0), 'back to the tape start (under a minute)');
  assert.equal(w.lead![w.lead!.length - 1][0], at(25), 'ends with the window first tick');
  assert.deepEqual((w.lead![0][5] as Record<string, unknown>).rl, RL, 'its first tick carries the settings');
  // The window's first tick as it came: no chat carried into it (the lead holds the line on its own tick).
  assert.equal((w.lead![w.lead!.length - 1][5] as Record<string, unknown> | null)?.chat, undefined);
  assert.ok(Array.isArray((w.frames[0][5] as Record<string, unknown>).chat), 'the drawn first tick still carries the chatbox');
  // Between-tick samples are left out of the lead.
  const t23 = w.lead!.find((f) => f[0] === at(23))!;
  assert.equal((t23[5] as Record<string, unknown>).mv, undefined);
  assert.ok((t23[5] as Record<string, unknown>).chat);
});

test('a window lead: none unless asked, never past its length or before `since`', () => {
  assert.equal(assembleWindow([fight()], at(25), at(39))!.lead, undefined, 'stored stretches never carry one');
  const short = assembleWindow([fight()], at(25), at(39), -Infinity, false, 3000)!;
  assert.deepEqual(short.lead!.map((f) => f[0]), [at(20), at(21), at(22), at(23), at(24), at(25)]);
  const ranged = assembleWindow([fight()], at(25), at(39), at(23), false, 60_000)!;
  assert.equal(ranged.lead![0][0], at(23), 'a shared range shows nothing before it, not even to the plugins');
  assert.equal(assembleWindow([fight()], at(0), at(39), -Infinity, false, 60_000)!.lead, undefined, 'nothing held before the tape start');
});

test('a held replay cut again keeps a lead and never plays it', () => {
  const held = assembleWindow([fight()], at(25), at(30), -Infinity, false, 60_000)!;
  // A live viewer's next batch: ticks 31 to 39.
  const more = { seq: 1, key: false, gap: false, frames: fight().frames.slice(31) };
  const grown = mergeFeed(held, [more], -Infinity)!;
  assert.equal(grown.frames[0][0], at(25), 'the lead ticks never become drawn ticks');
  assert.equal(grown.frames.length, 15);
  assert.equal(grown.lead![grown.lead!.length - 1][0], at(25));
  // Cut at tick 28 (the oldest dropped): those dropped join the lead.
  const cut = mergeFeed(grown, [], at(28))!;
  assert.equal(cut.frames[0][0], at(28));
  assert.equal(cut.lead![cut.lead!.length - 1][0], at(28));
  assert.equal(cut.lead![0][0], at(0));
  assert.deepEqual((cut.lead![0][5] as Record<string, unknown>).rl, RL);
});

test('a live held replay drops its lead once it holds a lead\'s worth of its own (each extend would work it over again)', () => {
  const held = assembleWindow([fight()], at(25), at(39), -Infinity, false, 60_000)!;
  const later = { seq: 2, key: false, gap: false, frames: Array.from({ length: 100 }, (_, k) => tick(40 + k, [me(null)])) };
  const grown = mergeFeed(held, [later], -Infinity)!;
  assert.equal(grown.frames[0][0], at(25), 'still never plays the lead');
  assert.equal(grown.lead, undefined);
});

test('warm-up: a window starting after a kill shows the box and globes the client showed', () => {
  const w = assembleWindow([fight()], at(25), at(39), -Infinity, false, 60_000)!;
  const keyAt = (o: NonNullable<ReturnType<typeof pluginOverlays>>) => (i: number) => o.opponent(i) ?? null;

  const cold = pluginOverlays(w.frames)!;
  assert.equal(cold.opponentBox(0, keyAt(cold)), null, 'from its first tick alone: the bar is never seen');
  assert.deepEqual(cold.hubxState('xpGlobes', 0), { globes: [] });

  const warm = pluginOverlays(w.frames, w.lead)!;
  assert.deepEqual(warm.opponentBox(0, keyAt(warm)), { key: 'n1', npcId: 11730, ratio: 0, scale: 30 }, 'Zebak 0.0%, kept');
  const globes = (warm.hubxState('xpGlobes', 0) as { globes: { skill: number; time: number }[] }).globes;
  assert.deepEqual(globes.map((g) => g.skill), [3, 4], 'the globes of the drop before the window');
  // Timed against the window's clock: 7 ticks before its first.
  assert.deepEqual(globes.map((g) => g.time), [-4200, -4200]);
  // The globes leave on time (10 s, plus slack) in the window too.
  assert.deepEqual((warm.hubxState('xpGlobes', 14) as { globes: unknown[] }).globes, []);
  // Ticks asked for are the window's.
  assert.equal(warm.at(0).settings.opponent != null, true);
  assert.deepEqual(warm.trueTiles(3), cold.trueTiles(3));
  assert.deepEqual(warm.frame(3).hud, cold.frame(3).hud);
});

test('warm-up: a lead that does not end on the window first tick is ignored', () => {
  const w = assembleWindow([fight()], at(25), at(39), -Infinity, false, 60_000)!;
  assert.equal(warmFrames(w.frames, w.lead).off, w.lead!.length - 1);
  assert.equal(warmFrames(w.frames, w.lead!.slice(0, -1)).off, 0);
  assert.equal(warmFrames(w.frames, [w.lead![0]]).off, 0);
  assert.equal(warmFrames(w.frames, [...w.lead!].reverse()).off, 0);
  assert.equal(warmFrames(w.frames, null).all, w.frames);
});
