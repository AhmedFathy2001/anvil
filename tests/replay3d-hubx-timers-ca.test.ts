// Timers CA's redraw (overlays/hubx/timersCa, timersCaState): its settings, the time format, the Yama panel against a
// real fight (session 9014, checked against the client's own capture: tick count 1770 showed Total 1:31.2, Phase 1
// 1:02.4, Minion 1 0:24.6, Phase 2 0:03.0), each boss's start and stop triggers as the plugin's classes have them
// (com.TimersCA.Bosses), the last fight's values kept after a reset, Duke's respawn ticks, the display duration, a
// fight already on when a window starts (assembleWindow's lead-in), and old tapes.
// Run: npx tsx --test tests/replay3d-hubx-timers-ca.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The overlay settings first, as the app loads them (they list the hubx modules).
import { pluginTimeline } from '../src/lib/replay3d/overlays/parse.ts';

import { formatTicks, timersCa, timersCaSettings, timersCaTimeline, type TimersCaSettings, type TimersCaTick } from '../src/lib/replay3d/overlays/hubx/timersCa.ts';
import { timersCaLead } from '../src/lib/replay3d/overlays/hubx/timersCaState.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { overlayRenderer } from '../src/lib/replay3d/overlays/overlayMap.ts';
import { assembleWindow } from '../src/lib/replaySessionRules.ts';

const defaults = timersCaSettings(new Map());
const yamaTape = (JSON.parse(readFileSync(new URL('./fixtures/timers-ca-yama.json', import.meta.url), 'utf8')) as { frames: unknown[][] }).frames;
const linesOf = (tl: readonly TimersCaTick[]) => tl.map((t) => t.lines);

test('settings: the plugin defaults, and its own keys', () => {
  assert.equal(defaults.displayTicks, 100);
  assert.equal(defaults.yamaSplits, true);
  assert.equal(defaults.minionSplits, true);
  assert.equal(defaults.dukeRespawn, true);
  assert.equal(defaults.dukeTime, 'ALWAYS');
  assert.equal(defaults.prepTime, 'ALWAYS');
  assert.equal(defaults.hueySplit, true);
  assert.equal(defaults.araxxorStop, 'SIX_KILLS');
  assert.equal(defaults.maggotCaKills, 'CONDENSED');
  assert.ok(Object.values(defaults.show).every(Boolean));
  assert.equal(Object.keys(defaults.show).length, 17);
  const s = timersCaSettings(
    new Map([
      ['timersCaKat.yamaShow', 'false'],
      ['timersCaKat.maggotkingShow', 'false'],
      ['timersCaKat.showMinionSplits', 'false'],
      ['timersCaKat.displayTicksRemaining', '5'],
      ['timersCaKat.araxxorStop', 'NEVER'],
      ['timersCaKat.prepTime', 'ON_DEATH'],
    ]),
  );
  assert.equal(s.show.yama, false);
  assert.equal(s.show.maggotking, false);
  assert.equal(s.minionSplits, false);
  assert.equal(s.displayTicks, 5);
  assert.equal(s.araxxorStop, 'NEVER');
  assert.equal(s.prepTime, 'ON_DEATH');
});

test('time format: %2d:%02d.%d of ticks at 0.6 s', () => {
  assert.equal(formatTicks(0), ' 0:00.0');
  assert.equal(formatTicks(6), ' 0:03.6');
  assert.equal(formatTicks(152), ' 1:31.2');
  assert.equal(formatTicks(1100), '11:00.0');
  assert.equal(formatTicks(-3), '- 0:01.8');
});

test('Yama: phases and minion splits as the client showed them', () => {
  const tl = linesOf(timersCaTimeline(yamaTape, () => defaults));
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
  const one = linesOf(timersCaTimeline(yamaTape, () => ({ ...defaults, yamaSplits: false })));
  assert.deepEqual(one[231], [['Yama', ' 1:31.2']]);
  const noMinions = linesOf(timersCaTimeline(yamaTape, () => ({ ...defaults, minionSplits: false })));
  assert.deepEqual(noMinions[231], [['Total', ' 1:31.2'], ['Phase 1', ' 1:02.4'], ['Phase 2', ' 0:03.0']]);
  const hidden = linesOf(timersCaTimeline(yamaTape, () => ({ ...defaults, show: { ...defaults.show, yama: false } })));
  assert.ok(hidden.every((t) => t === null));
  // Off from the start: nothing.
  assert.ok(linesOf(timersCaTimeline(yamaTape, () => null)).every((t) => t === null));
});

// A synthetic tape. Each tick: where the player stands (a region id: its centre; or a tile), the NPCs there as
// [key, id, anim?, hp ratio?, overhead text?], hits on keys, and the chat that tick (Reel writes it with the frame after).
type Npc = [string, number, number?, number?, string?];
interface Tick {
  at: number | [number, number];
  npcs?: Npc[];
  hits?: string[];
  chat?: string;
  pz?: number;
  /** Newer Reel: game state counts, animation 11700's count, NPCs that died this tick. */
  gsn?: [number, number, number];
  pan?: number;
  ad?: string[];
}
const centre = (r: number): [number, number] => [(r >> 8) * 64 + 32, (r & 255) * 64 + 32];
function tape(ticks: readonly Tick[]): unknown[][] {
  return ticks.map((t, i) => {
    const [x, y] = typeof t.at === 'number' ? centre(t.at) : t.at;
    const rows: unknown[][] = [['me', -1, x * 128 + 64, y * 128 + 64, 0, -1]];
    for (const [key, id, anim = -1, hp = -1, text] of t.npcs ?? []) {
      const r: unknown[] = [key, id, x * 128 + 320, y * 128, 0, anim, -1, -1, hp, hp >= 0 ? 30 : -1];
      if (text != null) r.push(null, null, null, null, null, text);
      rows.push(r);
    }
    const ui: Record<string, unknown> = {};
    const said = ticks[i - 1]?.chat;
    if (said) ui.chat = [[0, '', said]];
    if (t.pz) ui.pz = t.pz;
    if (t.gsn) ui.gsn = t.gsn;
    if (t.pan != null) ui.pan = t.pan;
    if (t.ad) ui.ad = t.ad;
    return [i * 600, 0, rows, (t.hits ?? []).map((k) => [k, 5, 1, i * 30, i * 30 + 60]), [], ui, i * 30];
  });
}
/** n ticks of the same tick. */
const run = (n: number, t: Tick | ((i: number) => Tick)): Tick[] => Array.from({ length: n }, (_, i) => (typeof t === 'function' ? t(i) : t));
const AWAY: [number, number] = [3200, 3200];
const tl = (ticks: readonly Tick[], s: TimersCaSettings = defaults) => timersCaTimeline(tape(ticks), () => s);
const L = (ticks: readonly Tick[], s: TimersCaSettings = defaults) => linesOf(tl(ticks, s));
const time = (n: number) => formatTicks(n);

test('single-line bosses: from the spawn to the despawn, then the display duration once away', () => {
  const s: TimersCaSettings = { ...defaults, displayTicks: 3 };
  const lev = (n: number, from: number, to: number, away: number, chat: Record<number, string> = {}) =>
    run(n, (i) => ({ at: i >= away ? AWAY : 8291, npcs: i >= from && i < to ? [['n9', 12214]] : [], chat: chat[i] }));
  const tlv = L(lev(30, 5, 15, 20), s);
  // In the room before any fight the tape saw: the plugin's last lines are unknown, so nothing.
  assert.equal(tlv[4], null);
  assert.deepEqual(tlv[5], [['Leviathan', ' 0:00.6']]);
  assert.deepEqual(tlv[14], [['Leviathan', ' 0:06.0']]);
  // Despawned: the time stays where it stopped while the player stays.
  assert.deepEqual(tlv[15], [['Leviathan', ' 0:06.0']]);
  assert.deepEqual(tlv[19], [['Leviathan', ' 0:06.0']]);
  // Away: two more ticks of the 3 left, then gone.
  assert.deepEqual(tlv[21], [['Leviathan', ' 0:06.0']]);
  assert.equal(tlv[22], null);
  // A kill count message stops the clock too, before that tick's count (said on tick 8: 5, 6 and 7 counted).
  const kc = L(lev(30, 5, 25, 28, { 8: 'Your Leviathan kill count is: <col=ff0000>12</col>.' }), s);
  assert.deepEqual(kc[12], [['Leviathan', time(3)]]);
  // A boss there on the tape's first tick: its start is before the tape.
  assert.ok(L(lev(10, 0, 10, 99), s).every((t) => t === null));
});

test('the last fight stays up after a reset: leaving and coming back within the display duration', () => {
  const ticks = run(40, (i) => ({ at: i >= 20 && i < 25 ? AWAY : 8291, npcs: i >= 5 && i < 15 ? [['n9', 12214]] : [] }));
  const t = L(ticks);
  assert.deepEqual(t[22], [['Leviathan', time(10)]]);
  assert.deepEqual(t[30], [['Leviathan', time(10)]]);
  // Yama: a fight's splits stay after the reset that leaving the region makes, until her next fight.
  const yama = run(30, (i) => {
    const npcs: Npc[] = i >= 2 && i < 12 ? [['y', 14176, i === 2 ? 12156 : -1]] : [];
    const at: number | [number, number] = i >= 12 && i < 16 ? AWAY : i >= 7 && i < 10 ? [1480, 10080] : 6045;
    return { at, npcs };
  });
  const y = L(yama);
  assert.deepEqual(y[6], [['Total', time(7)], ['Phase 1', time(7)]]);
  assert.deepEqual(y[11], [['Total', time(12)], ['Phase 1', time(7)], ['Minion 1', time(2)], ['Phase 2', time(1)]]);
  // Away (reset), then back: the same lines.
  assert.deepEqual(y[14], y[11]);
  assert.deepEqual(y[20], y[11]);
});

test('Duke Sucellus: spawn, asleep (prep), awake (Duke), dead, the kill message and the respawn ticks over the player', () => {
  const ticks = run(40, (i) => {
    const id = i < 4 ? 12166 : i < 10 ? 12167 : i < 20 ? 12191 : 12192;
    return { at: 12132, npcs: i >= 2 && i < 30 ? [['d', id]] : [], chat: i === 21 ? 'Your Duke Sucellus kill count is: 5.' : undefined };
  });
  const t = tl(ticks);
  // Spawned on 2: Total from there; asleep on 4 restarts everything (prep from 4).
  assert.deepEqual(t[3].lines, [['Total', time(2)], ['Prep', ''], ['Duke', '']]);
  assert.deepEqual(t[9].lines, [['Total', time(6)], ['Prep', time(6)], ['Duke', '']]);
  // Awake on 10: prep keeps the Total it showed, the Duke clock starts.
  assert.deepEqual(t[15].lines, [['Total', time(12)], ['Prep', time(6)], ['Duke', time(6)]]);
  // The kill message (on 21) stops it before that tick's count; 20 respawn ticks, counted down from that tick.
  assert.deepEqual(t[25].lines, [['Total', time(17)], ['Prep', time(6)], ['Duke', time(11)]]);
  assert.equal(t[20].revive, 0);
  assert.equal(t[21].revive, 19);
  assert.equal(t[29].revive, 11);
  // His despawn (30) clears it.
  assert.equal(t[30].revive, 0);
  // ON_DEATH: the splits only once he is dead.
  const od = tl(ticks, { ...defaults, prepTime: 'ON_DEATH', dukeTime: 'ON_DEATH' });
  assert.deepEqual(od[15].lines, [['Total', time(12)]]);
  assert.equal(od[25].lines?.length, 3);
  assert.equal(tl(ticks, { ...defaults, dukeRespawn: false })[21].revive, 0);
});

test('Vardorvis: the first hit on him starts it, his despawn stops it', () => {
  const t = L(run(20, (i) => ({ at: 4405, npcs: i < 12 ? [['v', 12223]] : [], hits: i === 4 || i === 6 ? ['v'] : [] })));
  assert.equal(t[3], null);
  assert.deepEqual(t[4], [['Vardorvis', time(1)]]);
  // A second hit doesn't restart it.
  assert.deepEqual(t[8], [['Vardorvis', time(5)]]);
  assert.deepEqual(t[15], [['Vardorvis', time(8)]]);
});

test('Whisperer: the odd figure turning into her starts it; leaving the fight areas stops it', () => {
  const t = L(run(20, (i) => ({ at: i >= 10 ? [2630, 6340] : [2650, 6360], npcs: [['w', i < 3 ? 12203 : 12204]] })));
  assert.deepEqual(t[3], [['Whisperer', time(1)]]);
  assert.deepEqual(t[9], [['Whisperer', time(7)]]);
  // Still her region, out of the arena: stopped.
  assert.deepEqual(t[14], [['Whisperer', time(7)]]);
});

test('Phantom Muspah: a Muspah spawning starts it, a form despawning stops it', () => {
  const t = L(run(20, (i) => ({ at: 11330, npcs: i >= 2 && i < 8 ? [['m', 12077]] : i >= 8 && i < 12 ? [['m2', 12080]] : [] })));
  assert.deepEqual(t[5], [['Muspah', time(4)]]);
  // The final form spawning (a name with Muspah) restarts it, as the plugin does.
  assert.deepEqual(t[9], [['Muspah', time(2)]]);
  assert.deepEqual(t[15], [['Muspah', time(4)]]);
});

test('Zulrah: an animation after her rise starts it a tick back; her death animation stops it', () => {
  const anim = (i: number) => (i < 3 ? 5071 : i < 15 ? 5068 : 5804);
  const t = L(run(20, (i) => ({ at: 9007, npcs: [['z', 2042, anim(i)]] })));
  assert.equal(t[2], null);
  assert.deepEqual(t[3], [['Zulrah', time(2)]]);
  assert.deepEqual(t[14], [['Zulrah', time(13)]]);
  assert.deepEqual(t[18], [['Zulrah', time(13)]]);
});

test('Vorkath: waking starts it; dead (health 0) stops it from the next tick; his despawn too', () => {
  const t = L(run(20, (i) => ({ at: 9023, npcs: [['k', i < 2 ? 8058 : 8061, -1, i >= 10 ? 0 : 20]] })));
  assert.deepEqual(t[2], [['Vorkath', time(1)]]);
  // Health 0 on 10: that tick still counts (his GameTick runs after the plugin's).
  assert.deepEqual(t[10], [['Vorkath', time(9)]]);
  assert.deepEqual(t[15], [['Vorkath', time(9)]]);
});

test('Vorkath, newer Reel: isDead is his ActorDeath (ad), not a health bar at 0; cleared by health over 0', () => {
  // The bar reads 0 from tick 6 but he only dies (ActorDeath) on 10: the plugin goes by isDead.
  const t = L(run(20, (i) => ({ at: 9023, gsn: [1, 0, 0], npcs: [['k', i < 2 ? 8058 : 8061, -1, i >= 6 ? 0 : 20]], ad: i === 10 ? ['k'] : [] })));
  assert.deepEqual(t[8], [['Vorkath', time(7)]]);
  assert.deepEqual(t[10], [['Vorkath', time(9)]]);
  assert.deepEqual(t[15], [['Vorkath', time(9)]]);
  // Dead before he woke (the same NPC, no health over 0 since): stopped on waking, as the plugin's isDead is still set.
  const pre = L(run(10, (i) => ({ at: 9023, gsn: [1, 0, 0], npcs: [['k', i < 4 ? 8058 : 8061, -1, i === 2 ? 0 : -1]], ad: i === 2 ? ['k'] : [] })));
  assert.deepEqual(pre[4], [['Vorkath', time(1)]]);
  assert.deepEqual(pre[8], [['Vorkath', time(1)]]);
  // A health bar over 0 after the death clears it: the next waking runs.
  const back = L(run(12, (i) => ({ at: 9023, gsn: [1, 0, 0], npcs: [['k', i < 6 ? 8058 : 8061, -1, i === 2 ? 0 : i === 4 ? 30 : -1]], ad: i === 2 ? ['k'] : [] })));
  assert.deepEqual(back[11], [['Vorkath', time(6)]]);
  // A despawn forgets it: one that comes back under the same key is a new NPC.
  const re = L(run(12, (i) => ({ at: 9023, gsn: [1, 0, 0], npcs: i === 3 ? [] : [['k', i < 6 ? 8058 : 8061, -1, i === 2 ? 0 : -1]], ad: i === 2 ? ['k'] : [] })));
  assert.deepEqual(re[11], [['Vorkath', time(6)]]);
});

test('Vardorvis: a game state step off LOGGED_IN (a map loading) stops it; older tapes only on a pause', () => {
  const t = L(run(20, (i) => ({ at: 4405, gsn: [i >= 9 ? 2 : 1, 0, 0], npcs: [['v', 12223]], hits: i === 4 ? ['v'] : [] })));
  assert.deepEqual(t[8], [['Vardorvis', time(5)]]);
  // The load between ticks 8 and 9: off before tick 9's GameTick.
  assert.deepEqual(t[9], [['Vardorvis', time(5)]]);
  assert.deepEqual(t[15], [['Vardorvis', time(5)]]);
  // A later hit starts it again (HitsplatApplied while off).
  const again = L(run(20, (i) => ({ at: 4405, gsn: [i >= 9 ? 2 : 1, 0, 0], npcs: [['v', 12223]], hits: i === 4 || i === 12 ? ['v'] : [] })));
  assert.deepEqual(again[14], [['Vardorvis', time(3)]]);
  // The first tick's counts are where it starts from, not a step.
  const first = L(run(6, (i) => ({ at: 4405, gsn: [7, 2, 1], npcs: [['v', 12223]], hits: i === 1 ? ['v'] : [] })));
  assert.deepEqual(first[5], [['Vardorvis', time(5)]]);
});

test('the login screen (gsn) stops every boss, as TimersCAPlugin does', () => {
  const t = L(run(12, (i) => ({ at: 9023, gsn: i >= 6 ? [2, 0, 1] : [1, 0, 0], npcs: [['k', i < 2 ? 8058 : 8061, -1, 20]] })));
  assert.deepEqual(t[5], [['Vorkath', time(4)]]);
  assert.deepEqual(t[9], [['Vorkath', time(4)]]);
});

test('Hespori: from a tick after its spawn to its despawn', () => {
  const t = L(run(15, (i) => ({ at: 5021, npcs: i >= 2 && i < 10 ? [['h', 8583]] : [] })));
  assert.deepEqual(t[2], [['Hespori', time(0)]]);
  assert.deepEqual(t[9], [['Hespori', time(7)]]);
  assert.deepEqual(t[12], [['Hespori', time(7)]]);
});

test('Grotesque Guardians: Dawn spawning starts it; Dusk dying stops it', () => {
  const t = L(run(20, (i) => ({ at: 6727, npcs: i >= 2 ? [['dawn', 7852], ['dusk', i < 12 ? 7888 : 7889]] : [['dusk', 7888]] })));
  assert.deepEqual(t[2], [['Grotesque', time(1)]]);
  assert.deepEqual(t[11], [['Grotesque', time(10)]]);
  assert.deepEqual(t[16], [['Grotesque', time(10)]]);
  // Its death animation does it too.
  const a = L(run(20, (i) => ({ at: 6727, npcs: i >= 2 ? [['dawn', 7852], ['dusk', 7888, i >= 8 ? 7803 : -1]] : [] })));
  assert.deepEqual(a[15], [['Grotesque', time(6)]]);
});

test('Alchemical Hydra: walking into her room starts it a tick on; her despawn stops it', () => {
  const t = L(run(20, (i) => ({ at: i < 3 ? [1350, 10250] : [1365, 10265], npcs: i < 14 ? [['a', 8615]] : [] })));
  assert.equal(t[2], null);
  assert.deepEqual(t[3], [['Hydra', time(0)]]);
  assert.deepEqual(t[13], [['Hydra', time(10)]]);
  assert.deepEqual(t[18], [['Hydra', time(10)]]);
});

test('The Hueycoatl: the seer calls it (3 ticks back), its head splits Body from Hueycoatl, its death stops it', () => {
  const t = L(
    run(30, (i) => ({
      at: 5939,
      npcs: [
        ['s', 14008, -1, -1, i >= 2 ? "Let's convince that beastie to move!" : 'Hello'],
        ['h', i < 20 ? 14009 : 14012, i >= 10 && i < 12 ? 11700 : -1],
      ],
    })),
  );
  assert.deepEqual(t[2], [['Total', time(4)], ['Body', time(4)], ['Hueycoatl', '']]);
  assert.deepEqual(t[15], [['Total', time(17)], ['Body', time(11)], ['Hueycoatl', time(6)]]);
  assert.deepEqual(t[25], [['Total', time(21)], ['Body', time(11)], ['Hueycoatl', time(10)]]);
  const one = L(run(5, (i) => ({ at: 5939, npcs: [['s', 14008, -1, -1, i >= 2 ? "Let's convince that beastie to move!" : '']] })), { ...defaults, hueySplit: false });
  assert.deepEqual(one[3], [['Total', time(5)]]);
});

test('The Hueycoatl, newer Reel: its head splits on the client making animation 11700 (pan), wherever it played', () => {
  const seer = (i: number): Npc => ['s', 14008, -1, -1, i >= 2 ? "Let's convince that beastie to move!" : 'Hello'];
  // The client makes 11700 on tick 10 (pan steps); the Hueycoatl playing it again on 14 (already made) doesn't split again.
  const t = L(run(30, (i) => ({ at: 5939, pan: i >= 10 ? 4 : 3, npcs: [seer(i), ['h', i < 20 ? 14009 : 14012, (i >= 10 && i < 12) || i === 14 ? 11700 : -1]] })));
  assert.deepEqual(t[15], [['Total', time(17)], ['Body', time(11)], ['Hueycoatl', time(6)]]);
  // The animation played but not made (cached from before): no split, Body runs on.
  const cached = L(run(16, (i) => ({ at: 5939, pan: 3, npcs: [seer(i), ['h', 14009, i >= 10 && i < 12 ? 11700 : -1]] })));
  assert.deepEqual(cached[15], [['Total', time(17)], ['Body', time(17)], ['Hueycoatl', '']]);
  // Made with no Hueycoatl id on it (another NPC, or none in view): the plugin splits all the same.
  const other = L(run(16, (i) => ({ at: 5939, pan: i >= 10 ? 1 : 0, npcs: [seer(i)] })));
  assert.deepEqual(other[15], [['Total', time(17)], ['Body', time(11)], ['Hueycoatl', time(6)]]);
});

test('Amoxliatl: its spawn to the kill count message', () => {
  const t = L(run(15, (i) => ({ at: 5446, npcs: i >= 2 ? [['x', 13685]] : [], chat: i === 8 ? 'Your Amoxliatl kill count is: 3.' : undefined })));
  assert.deepEqual(t[7], [['Amoxliatl', time(6)]]);
  assert.deepEqual(t[12], [['Amoxliatl', time(6)]]);
});

test('Araxxor: each kill from its rise, the C.A. clock from the instance’s first, kills counted, stopping at six', () => {
  // In from tick 1; each kill: rise animation 11482 for a tick, then fighting, then 13669 (dead) and a new one.
  const ticks: Tick[] = [{ at: AWAY }];
  let k = 0;
  for (let n = 0; n < 7; n++) {
    ticks.push({ at: 14489, npcs: [[`a${n}`, 13668, 11482]] });
    for (let j = 0; j < 4; j++) ticks.push({ at: 14489, npcs: [[`a${n}`, 13668, 11483]] });
    ticks.push({ at: 14489, npcs: [[`a${n}`, 13669]] });
    k++;
  }
  const t = L(ticks);
  // Kill 1: risen on 1, fighting from 2 (start a tick back).
  assert.deepEqual(t[2], [['Araxxor', time(2)], ['C.A.', time(2)], ['Kills', '0']]);
  assert.deepEqual(t[6], [['Araxxor', time(6)], ['C.A.', time(6)], ['Kills', '1']]);
  // Kill 2 restarts its own clock; C.A. runs on.
  assert.deepEqual(t[8], [['Araxxor', time(2)], ['C.A.', time(8)], ['Kills', '1']]);
  // Six kills: the C.A. clock as it stood; NEVER keeps it running; DONT_SHOW one line.
  const six = t[ticks.length - 1]!;
  assert.deepEqual(six[2], ['Kills', '7']);
  assert.deepEqual(six[1], ['C.A.', time(35)]);
  const never = L(ticks, { ...defaults, araxxorStop: 'NEVER' });
  assert.deepEqual(never[ticks.length - 1]![1], ['C.A.', time(42)]);
  assert.deepEqual(L(ticks, { ...defaults, araxxorStop: 'DONT_SHOW' })[6], [['Araxxor', time(6)]]);
  assert.equal(k, 7);
});

test('Maggot King: kills from entering, its spawn to the kill message, the C.A. sum and the estimate', () => {
  const ticks: Tick[] = [{ at: AWAY }];
  for (let n = 0; n < 2; n++) {
    for (let j = 0; j < 10; j++) ticks.push({ at: 11645, npcs: [[`m${n}`, 15742]], chat: j === 9 ? 'Your Maggot King kill count is: 9.' : undefined });
    ticks.push({ at: 11645 });
  }
  const t = L(ticks);
  assert.deepEqual(t[5], [['Maggot King', time(5)], ['Kills', '0'], ['C.A. (0)', time(5)], ['Estimated', time(180), 0xffffffff]]);
  // Kill 1 counted 9 ticks when its message came: estimate (900 - 9) / 4 = 222 ticks a kill.
  assert.deepEqual(t[13], [['Maggot King', time(2)], ['Kills', '1'], ['C.A. (1)', time(11)], ['Estimated', time(222), 0xffffffff]]);
  const detailed = L(ticks, { ...defaults, maggotCaKills: 'DETAILED' });
  assert.deepEqual(detailed[13]![2], ['Kill 1', time(9), 0xff96ff96]);
});

test('Royal Titans: Branda spawning starts it next tick; both titans down stops it', () => {
  const t = L(run(20, (i) => ({ at: 11669, npcs: i >= 2 ? [['b', i < 10 ? 12596 : 14148], ['e', i < 12 ? 14147 : 14149]] : [] })));
  assert.deepEqual(t[2], [['Royal Titans', time(0)]]);
  assert.deepEqual(t[11], [['Royal Titans', time(9)]]);
  assert.deepEqual(t[16], [['Royal Titans', time(9)]]);
});

test('Mad Angel: its spawn to its dead form', () => {
  const t = L(run(15, (i) => ({ at: 10018, npcs: i >= 2 ? [['g', i < 9 ? 16305 : 16308]] : [] })));
  assert.deepEqual(t[8], [['Mad Angel', time(7)]]);
  assert.deepEqual(t[12], [['Mad Angel', time(7)]]);
});

test('a fight from before the tape: Duke waking starts his split, Total and Prep blank', () => {
  const t = L(run(10, (i) => ({ at: 12132, npcs: [['d', i < 4 ? 12167 : 12191]] })));
  assert.equal(t[3], null);
  assert.deepEqual(t[6], [['Total', ''], ['Prep', ''], ['Duke', time(3)]]);
});

test('a Yama fight from before the tape: shown from her next jump, numbered by her health', () => {
  // Joined in phase 1 (her bar at 80%), jumped to the left minion on 5, back on 9.
  const t = L(run(14, (i) => ({ at: i >= 5 && i < 9 ? [1480, 10080] : 6045, npcs: [['y', 14176, -1, 24]] })));
  assert.equal(t[4], null);
  // Phase 1's split is from before: its line blank; the minion split counted from the jump.
  assert.deepEqual(t[5], [['Total', ''], ['Phase 1', ''], ['Minion 1', time(0)]]);
  assert.deepEqual(t[9], [['Total', ''], ['Phase 1', ''], ['Minion 1', time(3)], ['Phase 2', time(0)]]);
  // Her bar below half: the second minion phase.
  const late = L(run(8, (i) => ({ at: i >= 5 ? [1480, 10080] : 6045, npcs: [['y', 14176, -1, 10]] })));
  assert.equal(late[4], null);
  assert.deepEqual(late[5], [['Total', ''], ['Phase 1', ''], ['Minion 1', ''], ['Phase 2', ''], ['Minion 2', time(0)]]);
});

test("a window that starts mid-fight: the ticks held before it give the fight's start (assembleWindow)", () => {
  const ticks = run(30, (i) => ({ at: 8291, npcs: i >= 5 ? [['n9', 12214]] : [] }));
  const frames = tape(ticks).map((f) => {
    f[0] = 1_000_000 + (f[0] as number);
    return f;
  });
  // The window from tick 12: the fight began on 5.
  const w = assembleWindow([{ v: 1, frames, looks: {} }], 1_000_000 + 12 * 600, Infinity)!;
  const t = linesOf(timersCaTimeline(w.frames as unknown[][], () => defaults));
  assert.deepEqual(t[0], [['Leviathan', time(8)]]);
  assert.deepEqual(t[10], [['Leviathan', time(18)]]);
  // Put together again from that window (a live viewer's held replay cut further on): the state goes on.
  const again = assembleWindow([w], 1_000_000 + 20 * 600, Infinity, -Infinity, true)!;
  assert.deepEqual(linesOf(timersCaTimeline(again.frames as unknown[][], () => defaults))[0], [['Leviathan', time(16)]]);
  // Without the ticks before it, the same window shows nothing.
  assert.equal(linesOf(timersCaTimeline(frames.slice(12), () => defaults))[0], null);
  // Nothing of a boss before it: nothing handed on.
  assert.equal(timersCaLead(tape(run(5, { at: AWAY })), tape(run(1, { at: AWAY }))[0]), null);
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
  assert.equal(overlayRenderer('Timers CA/TimersCAOverlay'), 'timersCa');
});

test('an old tape with no Timers CA settings parses with it off', () => {
  const frames = [[0, 0, [['me', -1, 64, 64]], [], [], { rl: { 'runelite.fontType': 'SMALL', 'runelite.externalPlugins': 'chat-fade' } }]];
  const tlx = pluginTimeline(frames as unknown[][]);
  assert.equal(tlx![0].settings.hubx.timersCa, undefined);
  const now = pluginTimeline([[0, 0, [['me', -1, 64, 64]], [], [], { rl: { 'runelite.fontType': 'SMALL', 'runelite.externalPlugins': 'timers-ca' } }]] as unknown[][]);
  assert.deepEqual(now![0].settings.hubx.timersCa, defaults);
});
