// Timers CA's redraw (overlays/hubx/timersCa): its settings, the time format, and the Yama panel against a real
// fight (session 9014, checked against the client's own capture: tick count 1770 showed Total 1:31.2, Phase 1
// 1:02.4, Minion 1 0:24.6, Phase 2 0:03.0), a single-line boss, the display duration, and old tapes.
// Run: npx tsx --test tests/replay3d-hubx-timers-ca.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The overlay settings first, as the app loads them (they list the hubx modules).
import { pluginTimeline } from '../src/lib/replay3d/overlays/parse.ts';

import { formatTicks, timersCa, timersCaSettings, timersCaTimeline, type TimersCaSettings } from '../src/lib/replay3d/overlays/hubx/timersCa.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { overlayRenderer } from '../src/lib/replay3d/overlays/overlayMap.ts';

const defaults = timersCaSettings(new Map());
const yamaTape = (JSON.parse(readFileSync(new URL('./fixtures/timers-ca-yama.json', import.meta.url), 'utf8')) as { frames: unknown[][] }).frames;

test('settings: the plugin defaults, and its own keys', () => {
  assert.equal(defaults.displayTicks, 100);
  assert.equal(defaults.yamaSplits, true);
  assert.equal(defaults.minionSplits, true);
  assert.deepEqual(defaults.show, { yama: true, leviathan: true, hespori: true, amoxliatl: true });
  const s = timersCaSettings(new Map([['timersCaKat.yamaShow', 'false'], ['timersCaKat.showMinionSplits', 'false'], ['timersCaKat.displayTicksRemaining', '5']]));
  assert.equal(s.show.yama, false);
  assert.equal(s.minionSplits, false);
  assert.equal(s.displayTicks, 5);
});

test('time format: %2d:%02d.%d of ticks at 0.6 s', () => {
  assert.equal(formatTicks(0), ' 0:00.0');
  assert.equal(formatTicks(6), ' 0:03.6');
  assert.equal(formatTicks(152), ' 1:31.2');
  assert.equal(formatTicks(1100), '11:00.0');
  assert.equal(formatTicks(-3), '- 0:01.8');
});

test('Yama: phases and minion splits as the client showed them', () => {
  const tl = timersCaTimeline(yamaTape, () => defaults);
  // The tape joins a fight already under way (Yama found on its first tick, not rising): nothing to show.
  assert.equal(tl[0], null);
  // She dies and despawns; the plugin resets, and nothing it showed before is known.
  assert.equal(tl[20], null);
  // The next one rises (her spawn animation): counted from 3 ticks before she is found.
  assert.deepEqual(tl[82], [['Total', ' 0:01.8'], ['Phase 1', ' 0:01.8']]);
  // The client's captures at game cycles 52638, 53838, 54438 and 55038.
  assert.deepEqual(tl[151], [['Total', ' 0:43.2'], ['Phase 1', ' 0:43.2']]);
  assert.deepEqual(tl[191], [['Total', ' 1:07.2'], ['Phase 1', ' 1:02.4'], ['Minion 1', ' 0:04.2']]);
  assert.deepEqual(tl[211], [['Total', ' 1:19.2'], ['Phase 1', ' 1:02.4'], ['Minion 1', ' 0:16.2']]);
  assert.deepEqual(tl[231], [['Total', ' 1:31.2'], ['Phase 1', ' 1:02.4'], ['Minion 1', ' 0:24.6'], ['Phase 2', ' 0:03.0']]);
});

test('Yama: splits off is one line under her name; minion splits off leaves them out; Show off hides it', () => {
  const one = timersCaTimeline(yamaTape, () => ({ ...defaults, yamaSplits: false }));
  assert.deepEqual(one[231], [['Yama', ' 1:31.2']]);
  const noMinions = timersCaTimeline(yamaTape, () => ({ ...defaults, minionSplits: false }));
  assert.deepEqual(noMinions[231], [['Total', ' 1:31.2'], ['Phase 1', ' 1:02.4'], ['Phase 2', ' 0:03.0']]);
  const hidden = timersCaTimeline(yamaTape, () => ({ ...defaults, show: { ...defaults.show, yama: false } }));
  assert.ok(hidden.every((t) => t === null));
  // Off from the start: nothing.
  assert.ok(timersCaTimeline(yamaTape, () => null).every((t) => t === null));
});

/** A tape at Leviathan's (region 8291): the player, and the boss from `from` to `to` (exclusive); then away from `away` on. */
function leviathan(n: number, from: number, to: number, away: number, chat: Record<number, string> = {}): unknown[][] {
  return Array.from({ length: n }, (_, i) => {
    const at = i >= away ? [3200 * 128, 3200 * 128] : [2080 * 128 + 64, 6360 * 128 + 64];
    const rows: unknown[][] = [['me', -1, at[0], at[1], 0, -1]];
    if (i >= from && i < to) rows.push(['n9', 12214, 2080 * 128, 6370 * 128, 0, -1]);
    const ui: Record<string, unknown> = {};
    // Reel writes a tick's chat with the frame after it.
    if (chat[i - 1]) ui.chat = [[0, '', chat[i - 1]]];
    return [i * 600, 0, rows, [], [], ui, i * 30];
  });
}

test('single-line bosses: from the spawn to the despawn, then the display duration once away', () => {
  const s: TimersCaSettings = { ...defaults, displayTicks: 3 };
  const tl = timersCaTimeline(leviathan(30, 5, 15, 20), () => s);
  // In the room before any fight the tape saw: the plugin's last lines are unknown, so nothing.
  assert.equal(tl[4], null);
  assert.deepEqual(tl[5], [['Leviathan', ' 0:00.6']]);
  assert.deepEqual(tl[14], [['Leviathan', ' 0:06.0']]);
  // Despawned: the time stays where it stopped while the player stays.
  assert.deepEqual(tl[15], [['Leviathan', ' 0:06.0']]);
  assert.deepEqual(tl[19], [['Leviathan', ' 0:06.0']]);
  // Away: two more ticks of the 3 left, then gone.
  assert.deepEqual(tl[21], [['Leviathan', ' 0:06.0']]);
  assert.equal(tl[22], null);
  // A kill count message stops the clock too, before that tick's count (at tick 8's: 4 ticks).
  const kc = timersCaTimeline(leviathan(30, 5, 25, 28, { 9: 'Your Leviathan kill count is: <col=ff0000>12</col>.' }), () => s);
  assert.deepEqual(kc[12], [['Leviathan', ' 0:02.4']]);
  // A boss there on the tape's first tick: its start is before the tape.
  assert.ok(timersCaTimeline(leviathan(10, 0, 10, 99), () => s).every((t) => t === null));
});

test('installed only when Reel lists it; drawn from Reel and the overlay map', () => {
  const on = (m: [string, string][]) => installedOn(new Map(m), timersCa);
  assert.equal(on([['runelite.externalPlugins', 'chat-fade,timers-ca']]), true);
  assert.equal(on([['runelite.externalPlugins', 'chat-fade,timers-ca'], ['runelite.timerscaplugin', 'false']]), false);
  // An older Reel never lists it: not drawn.
  assert.equal(on([['runelite.externalPlugins', 'chat-fade,attacktimer']]), false);
  assert.equal(on([]), false);
  assert.ok(HUBX_PLUGINS.includes(timersCa));
  assert.equal(overlayRenderer('Timers CA/TimersCAPanelOverlay'), 'timersCa');
});

test('an old tape with no Timers CA settings parses with it off', () => {
  const frames = [[0, 0, [['me', -1, 64, 64]], [], [], { rl: { 'runelite.fontType': 'SMALL', 'runelite.externalPlugins': 'chat-fade' } }]];
  const tl = pluginTimeline(frames as unknown[][]);
  assert.equal(tl![0].settings.hubx.timersCa, undefined);
  const now = pluginTimeline([[0, 0, [['me', -1, 64, 64]], [], [], { rl: { 'runelite.fontType': 'SMALL', 'runelite.externalPlugins': 'timers-ca' } }]] as unknown[][]);
  assert.deepEqual(now![0].settings.hubx.timersCa, defaults);
});
