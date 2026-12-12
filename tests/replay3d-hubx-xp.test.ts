import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlay settings first, as the app loads them (they list the hubx modules).
import '../src/lib/replay3d/overlays/catalog.ts';
import '../src/lib/replay3d/overlays/parse.ts';

import { counterXp, levelForXp, xpForLevel, xpGains } from '../src/lib/replay3d/overlays/hubx/xpCommon.ts';
import { globesSize, iconSize, levelProgress, startXp, xpGlobesSettings, xpGlobesTimeline } from '../src/lib/replay3d/overlays/hubx/xpGlobes.ts';
import { dropAlpha, dropBox, dropStyle, dropText, frameAt, prayerStyle, tickDrops, xpDropsSettings, xpDropsTimeline } from '../src/lib/replay3d/overlays/hubx/xpDrops.ts';
import { hitFromXp, modifierFromStats, npcModifier, parseUserModifiers, toaHud } from '../src/lib/replay3d/overlays/hubx/xpHit.ts';
import { tableXpModifier } from '../src/lib/replay3d/overlays/hubx/xpBonus.ts';

/** A tape frame at replay time `ms` (its game cycle says so): [ms, ..., actors, hits, ..., ui, cycle]. */
const frame = (ms: number, ui: Record<string, unknown> | null = null, actors: unknown[] = [], hits: unknown[] = []) => [ms, 0, actors, hits, 0, ui ?? undefined, 1000 + ms / 20];
const LV99 = [...new Array(24).fill(99), ...new Array(24).fill(99)];

test('experience table and levels', () => {
  assert.equal(xpForLevel(99), 13_034_431);
  assert.equal(xpForLevel(92), 6_517_253);
  assert.equal(levelForXp(13_034_431), 99);
  assert.equal(levelForXp(13_034_430), 98);
  assert.equal(levelForXp(50_769_109), 112);
  assert.equal(levelForXp(200_000_000), 126);
});

test('xp gains and the xp counter read off the tape', () => {
  assert.deepEqual(xpGains(frame(0, { xp: [1, 193, 3, 257, 6, 257] })), [[1, 193], [3, 257], [6, 257]]);
  assert.deepEqual(xpGains(frame(0, { xp: [1, 0, 99, 5] })), []);
  const w122 = [[0, 524, 14, 140, 29, 297, 100, 1], [0, 526, 16, 25, 25, 202, 0, 0], [1, 524, 14, 136, 29, 496, 16777215, 2, 1, 1, '50,769,109']];
  assert.deepEqual(counterXp(w122), [6, 50_769_109]);
  // The total (no skill icon) says nothing of one skill.
  assert.equal(counterXp([[1, 524, 14, 136, 29, 496, 16777215, 2, 1, 1, '300,000,000']]), null);
});

test('XP Globes defaults', () => {
  const s = xpGlobesSettings(new Map());
  assert.equal(s.size, 40);
  assert.equal(s.arcWidth, 2);
  assert.equal(s.duration, 10);
  assert.equal(s.background, 0x7f808080);
  assert.equal(s.hideMaxed, false);
  // Keys with spaces, as the plugin names them.
  assert.equal(xpGlobesSettings(new Map([['xpglobes.Orb size', '30']])).size, 30);
});

test('XP Globes: the box and the icon size', () => {
  const s = xpGlobesSettings(new Map());
  // Arc offset ceil(max(5, 2) / 2) = 3: n * 43 + 10 * (n - 1) wide, 46 high.
  assert.deepEqual(globesSize(3, s), { w: 149, h: 46, offset: 3 });
  // (40 - 2) * 0.65 = 24 on the longer side.
  assert.deepEqual(iconSize(25, 25, s), [24, 24]);
  assert.deepEqual(iconSize(17, 19, s), [21, 24]);
  assert.deepEqual(iconSize(25, 13, s), [24, 12]);
});

test('XP Globes: a skill read off the counter is exact, the others the middle of their level', () => {
  const frames = [
    frame(0, { lv: LV99 }),
    frame(600, { xp: [6, 257], w122: [[0, 526, 16, 25, 25, 202, 0, 0], [1, 524, 14, 136, 29, 496, 16777215, 2, 1, 1, '50,769,109']] }),
  ];
  const { xp, known } = startXp(frames);
  assert.equal(xp[6], 50_769_109 - 257);
  assert.equal(known[6], true);
  // 99 with nothing read: the middle of 99 to 100.
  assert.equal(known[1], false);
  assert.equal(levelForXp(xp[1]), 99);
  assert.ok(Math.abs(levelProgress(xp[1]) - 0.5) < 0.01);
  // Magic at 50,769,109 is 72% of the way through 112.
  assert.ok(Math.abs(levelProgress(50_769_109) - 0.7217) < 0.001);
});

test('XP Globes: a level-up pins the xp', () => {
  const lv = (l: number) => [...new Array(24).fill(l), ...new Array(24).fill(l)];
  const frames = [frame(0, { lv: lv(50) }), frame(600, { xp: [7, 100] }), frame(1200, { xp: [7, 50], lv: lv(51) })];
  const { xp } = startXp(frames);
  // 101,333 is level 50's xp: before the last gain it was below 51 (111,945), after it at or above.
  assert.ok(xp[7] + 150 >= xpForLevel(51) && xp[7] + 100 < xpForLevel(51));
});

test('XP Globes: order by skill, stay the duration, five at most', () => {
  const s = xpGlobesSettings(new Map());
  const frames = [
    frame(0, { lv: LV99 }),
    frame(600, { xp: [6, 10, 1, 5, 3, 7] }),
    frame(1200, { xp: [0, 1, 2, 1, 4, 1] }),
    frame(5000, { xp: [5, 1] }),
    frame(10_000, {}),
    frame(11_800, {}),
  ];
  const t = xpGlobesTimeline(frames, () => s);
  assert.deepEqual(t[1].globes.map((g) => g.skill), [1, 3, 6]);
  // Six skills: the oldest (from 600 ms; the first of those in skill order) goes.
  assert.deepEqual(t[2].globes.map((g) => g.skill), [0, 2, 3, 4, 6]);
  assert.deepEqual(t[3].globes.map((g) => g.skill), [0, 2, 4, 5, 6]);
  // Gone 10 s (plus the schedule's half second) after their last gain.
  assert.deepEqual(t[5].globes.map((g) => g.skill), [5]);
  // Off: nothing.
  assert.equal(xpGlobesTimeline(frames, () => null)[2].globes.length, 0);
});

test('Customizable XP Drops defaults', () => {
  const s = xpDropsSettings(new Map());
  assert.equal(s.grouped, true);
  assert.equal(s.frames, 100);
  assert.equal(s.ySpeed, 44);
  assert.equal(s.showHit, false);
  assert.equal(s.hidesVanilla, true);
  assert.equal(s.priority, 0.75);
  assert.equal(s.font, 'REGULAR');
  // Showing only the hit on the game's own drops keeps them.
  assert.equal(xpDropsSettings(new Map([['CustomizableXPDrops.useCustomizableXpDrops', 'false'], ['CustomizableXPDrops.showPredictedHit', 'true']])).hidesVanilla, false);
});

test('Customizable XP Drops: the box, the fade', () => {
  const s = xpDropsSettings(new Map());
  // The pattern's width; the font's height plus the 88 px it rises over its 100 frames.
  assert.deepEqual(dropBox(s, 66, 495), { w: 66, h: 104 });
  assert.equal(dropAlpha(60, s), 255);
  assert.equal(dropAlpha(66, s), 255);
  assert.equal(dropAlpha(83, s), 255 - (17 / 34) * 255);
  assert.equal(dropAlpha(100, s), 0);
});

test('Customizable XP Drops: a tick grouped into one line, icons in the game order', () => {
  const s = xpDropsSettings(new Map([['CustomizableXPDrops.showPredictedHit', 'true']]));
  const [d] = tickDrops([[1, 13], [3, 17], [6, 17]], 12, 'DEFAULT', s);
  assert.equal(d.amount, 47);
  assert.equal(d.hit, 12);
  // Magic, Defence, Hitpoints (priorities 4, 5, 6).
  assert.deepEqual(d.skills, [6, 1, 3]);
  assert.deepEqual(
    dropText({ ...d, ms: 0, offset: 0 }, s).map((p) => p.text),
    ['47', ' (12)'],
  );
  // Ungrouped: one line a skill.
  const u = tickDrops([[1, 13], [3, 17], [6, 17]], 12, 'DEFAULT', { ...s, grouped: false });
  assert.deepEqual(u.map((l) => l.skills[0]), [6, 1, 3]);
  // Never grouped: the hit has its own line first, with a hitsplat.
  const n = tickDrops([[3, 17], [6, 17]], 12, 'DEFAULT', { ...s, neverGroupHit: true });
  assert.equal(n[0].predicted, true);
  assert.equal(n[0].amount, 12);
  assert.equal(n[0].hitsplat, true);
  assert.equal(n[1].hit, 0);
  // Filtered skills drop out.
  assert.equal(tickDrops([[3, 17], [6, 17]], 0, 'DEFAULT', { ...s, filtered: new Set(['hitpoints']) })[0].amount, 17);
});

test('Customizable XP Drops: prayer colours', () => {
  // Augury (bit 27) while casting: magic xp is a mage drop.
  assert.equal(prayerStyle(1 << 27), 'MAGE');
  assert.equal(prayerStyle((1 << 26) | (1 << 27)), 'MELEE');
  assert.equal(dropStyle(6, 'MAGE', new Set([6, 3])), 'MAGE');
  assert.equal(dropStyle(1, 'MAGE', new Set([6, 1, 3])), 'MAGE');
  assert.equal(dropStyle(3, 'MAGE', new Set([6, 3])), 'DEFAULT');
  assert.equal(dropStyle(2, 'RANGE', new Set([2, 3])), 'DEFAULT');
  const s = xpDropsSettings(new Map([['CustomizableXPDrops.xpDropColorMage', '-16711681']]));
  const [d] = tickDrops([[6, 64], [3, 64]], 0, 'MAGE', s);
  assert.equal(d.style, 'MAGE');
  assert.equal(dropText({ ...d, ms: 0, offset: 0 }, s)[0].colour, 0xff00ffff);
});

test('Customizable XP Drops: lines in flight', () => {
  const s = xpDropsSettings(new Map());
  const frames = [frame(0, { xp: [3, 10] }), frame(100, { xp: [3, 10] }), frame(600, {}), frame(3000, {})];
  const t = xpDropsTimeline(frames, () => s);
  assert.equal(t[0].drops.length, 1);
  // 5 frames after the first: the second waits until 20 frames after it.
  const second = t[1].drops[1];
  assert.equal(second.offset, -15);
  assert.equal(frameAt(second, 100), -15);
  // Both gone after their 100 frames (2 s).
  assert.equal(t[3].drops.length, 0);
  // The game's xp drops switched off (its counter closed): drawn as off.
  const off = xpDropsTimeline([frame(0, { w122: [], xp: [3, 10] })], () => s);
  assert.equal(off[0].open, false);
});

test('predicted hit: the plugin rules', () => {
  assert.equal(hitFromXp(17, 1), 13);
  assert.equal(hitFromXp(64, 1.0), 48);
  assert.equal(hitFromXp(10, 0), 0);
  // Its table: (bonus + 100) / 100.
  assert.equal(tableXpModifier(11730), 1.625);
  assert.equal(tableXpModifier(-12214), 2.875);
  assert.equal(npcModifier(1, { raidLevel: 0, partySize: 1, pathLevel: 0 }), 1);
  // Chambers of Xeric scales with what the tape lacks.
  assert.equal(npcModifier(7554, { raidLevel: 0, partySize: 1, pathLevel: 0 }), null);
  assert.deepEqual(parseUserModifiers('123:1.5\nbad\n7:2'), new Map([[123, 1.5], [7, 2]]));
  // Zebak at raid level 500, two players, path level 3: 3,900 hp, counted as 2,000.
  const zebak = npcModifier(11730, { raidLevel: 500, partySize: 2, pathLevel: 3 })!;
  assert.equal(zebak, modifierFromStats({ hp: 3900, att: 250, str: 140, def: 70, offAtt: 160, offStr: 100, stab: 160, slash: 160, crush: 260 }));
  assert.equal(zebak, 2.35);
});

test('predicted hit: the ToA hud says level, party and path', () => {
  const w481 = [
    [0, 5, 100, 34, 34, 2138, 0, 0], [1, 5, 100, 34, 34, 495, 16777215, 1, 1, 1, 'Me'], [1, 40, 100, 34, 34, 495, 16777215, 1, 1, 1, 'H'],
    [1, 50, 31, 148, 16, 495, 16777215, 0, 1, 1, 'Level: 500'], [0, 16, 72, 17, 17, 8777, 0, 0], [1, 36, 72, 17, 18, 495, 16777215, 1, 1, 1, '3'],
  ];
  assert.deepEqual(toaHud(w481), { raidLevel: 500, partySize: 2, pathLevel: 3 });
});

test('predicted hit: the target from the player interacting, else the next hitsplat it deals', () => {
  const s = xpDropsSettings(new Map([['CustomizableXPDrops.showPredictedHit', 'true']]));
  const npc = ['n5', 1, 0, 0];
  const withTarget = xpDropsTimeline([frame(0, { xp: [3, 17] }, [npc, ['me', -1, 0, 0, 0, 0, 0, 0, -1, -1, 'me', 0, 0, [], null, null, 'n5']])], () => s);
  assert.equal(withTarget[0].drops[0].hit, 13);
  // Older tapes: my hitsplat a few ticks on.
  const byHit = xpDropsTimeline([frame(0, { xp: [3, 17] }, [npc]), frame(600, null, [npc]), frame(1200, null, [npc], [['n5', 12, 16]])], () => s);
  assert.equal(byHit[0].drops[0].hit, 13);
  // No target: no hit.
  assert.equal(xpDropsTimeline([frame(0, { xp: [3, 17] })], () => s)[0].drops[0].hit, 0);
});
