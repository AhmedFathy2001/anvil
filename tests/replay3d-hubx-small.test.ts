// The small redraws (overlays/hubx): Prayer's flick helper, FPS Control's corner number, Wilderness Lines,
// Line Markers, Amulet Of Bounty Alerter, Protect Item Notify and Imbued Heart Notifier. Pure halves, the
// HUD's regions, and old tapes without the new fields (nothing new drawn).
// Run: npx tsx --test tests/replay3d-hubx-small.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The overlay settings first, as the app loads them (they list the hubx modules).
import { parsePluginSettings, pluginTimeline } from '../src/lib/replay3d/overlays/parse.ts';

import { amuletOfBounty, amuletOfBountySettings, amuletOfBountyTimeline, nearAllotment } from '../src/lib/replay3d/overlays/hubx/amuletOfBounty.ts';
import { fpsDrawn, fpsText, fpsTimeline } from '../src/lib/replay3d/overlays/hubx/fpsControl.ts';
import { hubxAboveWidgets, hubxHudTimeline, hubxItemExtras } from '../src/lib/replay3d/overlays/hubx/hud.ts';
import { heartPaint, imbuedHeartSettings, imbuedHeartTimeline } from '../src/lib/replay3d/overlays/hubx/imbuedHeart.ts';
import { lineEnds, lineMarkers, parseLines } from '../src/lib/replay3d/overlays/hubx/lineMarkers.ts';
import { flickLine, prayerFlickDrawn, prayerFlickSettings } from '../src/lib/replay3d/overlays/hubx/prayerFlick.ts';
import { iconSize, protectItemNotifySettings, protectItemNotifyTimeline } from '../src/lib/replay3d/overlays/hubx/protectItemNotify.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { areaOutline, inWilderness, wildernessLinesSettings, wildernessLinesTimeline, wildernessPaths } from '../src/lib/replay3d/overlays/hubx/wildernessLines.ts';
import { overlayRenderer, overlaysNotDrawn } from '../src/lib/replay3d/overlays/overlayMap.ts';
import { hudExtrasTimeline, type HudExtras } from '../src/lib/replay3d/hud/runelite.ts';
import type { HudState } from '../src/lib/replay3d/hud/state.ts';
import { Surface } from '../src/lib/replay3d/hud/surface.ts';

/** A tape of `n` ticks, 600 ms apart by game cycle; `ui(i)` and `me(i)` fill in frame i. */
function tape(n: number, ui: (i: number) => Record<string, unknown> | null, me: (i: number) => unknown[] | null = () => null, plane = 0): unknown[][] {
  return Array.from({ length: n }, (_, i) => {
    const row = me(i);
    return [1_000_000 + i * 600, plane, row ? [row] : [], [], 0, ui(i), 5000 + i * 30];
  });
}
/** The recording player at world tile (x, y), with spot animations. */
const meAt = (x: number, y: number, spots: number[] = []) => ['me', -1, x * 128 + 64, y * 128 + 64, 0, -1, 808, -1, -1, -1, null, 0, -1, spots.length ? spots.map((g) => [g, 0, 0, 0]) : null, null, null];
const NEW_PLUGINS = ['prayerFlick', 'fpsControl', 'wildernessLines', 'lineMarkers', 'amuletOfBounty', 'protectItemNotify', 'imbuedHeart'];
const pixel = (sf: Surface, x: number, y: number) => Array.from(sf.data.slice((y * sf.width + x) * 4, (y * sf.width + x) * 4 + 4));

test('the new redraws are listed, each overlay mapped to one; the rest of those plugins stay not drawn', () => {
  const ids = HUBX_PLUGINS.map((p) => p.id);
  for (const id of NEW_PLUGINS) assert.ok(ids.includes(id), id);
  assert.equal(overlayRenderer('Prayer/PrayerFlickOverlay'), 'prayerFlick');
  assert.equal(overlayRenderer('Prayer/PrayerDoseOverlay'), undefined);
  assert.equal(overlayRenderer('FPS Control/FpsOverlay'), 'fpsControl');
  assert.equal(overlayRenderer('Wilderness Lines/WildernessLinesOverlay'), 'wildernessLines');
  assert.equal(overlayRenderer('Line Markers/LineMarkerSceneOverlay'), 'lineMarkers');
  assert.equal(overlayRenderer('Line Markers/LineMarkerMinimapOverlay'), undefined);
  assert.equal(overlayRenderer('Amulet Of Bounty Alerter/AmuletItemOverlay'), 'amuletOfBounty');
  assert.equal(overlayRenderer('Protect Item Notify/ProtectItemNotifyOverlay'), 'protectItemNotify');
  assert.equal(overlayRenderer('Imbued Heart Notifier/ImbuedHeartNotifierOverlay'), 'imbuedHeart');
  assert.equal(overlayRenderer('CoX Vanguards/CoxVanguardsHighlight'), 'vanguards');
  const frames = [[1, 0, [], [], [], { ov: ['FPS Control/FpsOverlay', 'Wilderness Lines/WildernessLinesOverlay', 'Bossing Info/KphOverlay'] }]];
  assert.deepEqual(overlaysNotDrawn(frames), ['Bossing Info/KphOverlay']);
});

test('hub ones are on only when Reel lists them installed and they are not switched off', () => {
  const hub = HUBX_PLUGINS.filter((p) => NEW_PLUGINS.includes(p.id) && p.hubName);
  for (const p of hub) {
    assert.equal(installedOn(new Map([['runelite.externalPlugins', `world-hider,${p.hubName}`]]), p), true, p.id);
    assert.equal(installedOn(new Map([['runelite.externalPlugins', `world-hider,${p.hubName}`], [`runelite.${p.enableKey}`, 'false']]), p), false, p.id);
    assert.equal(installedOn(new Map([['runelite.externalPlugins', 'world-hider']]), p), false, p.id);
  }
  // Through the settings the HUD and scene read: a recorded map with RuneLite's keys.
  const s = parsePluginSettings({ 'runelite.fontType': 'SMALL', 'runelite.externalPlugins': 'wilderness-multi-lines,protect-item-notifier' });
  assert.ok(s.hubx.wildernessLines && s.hubx.protectItemNotify);
  assert.equal(s.hubx.lineMarkers, undefined);
  assert.equal(s.hubx.prayerFlick, undefined, 'Prayer on, its flick helper at its default: none');
  assert.equal(s.hubx.fpsControl, undefined, 'FPS Control off by default');
});

test('prayer flick: on the orb or both only, its colour cyan; the line sweeps once a tick', () => {
  assert.equal(prayerFlickDrawn(new Map()), false, 'recordings before the group: not drawn');
  assert.equal(prayerFlickDrawn(new Map([['prayer', 'on']])), false, 'default NONE');
  assert.equal(prayerFlickDrawn(new Map([['prayer', 'on'], ['prayer.prayerFlickLocation', 'PRAYER_BAR']])), false);
  assert.equal(prayerFlickDrawn(new Map([['prayer', 'on'], ['prayer.prayerFlickLocation', 'BOTH']])), true);
  assert.deepEqual(prayerFlickSettings(new Map()), { colour: 0xff00ffff, always: false });
  const orb = { x: 520, y: 80, h: 34 };
  // Mid-tick: the tallest line, in the middle of the inner orb.
  assert.deepEqual(flickLine(orb, 0.5), { x: 520 + 24 + 17, y: 79, h: 34 });
  // At the tick: nothing (no height); a quarter in: left of centre, shorter.
  assert.equal(flickLine(orb, 0), null);
  const q = flickLine(orb, 0.25)!;
  assert.ok(q.x < 520 + 24 + 17 && q.h === Math.trunc(Math.sin(Math.PI / 4) * 34));
  assert.equal(flickLine({ x: 0, y: 80, h: 34 }, 0.5), null);
});

test('FPS: recorded while drawn, carried; yellow, red when limited, right-aligned 1 px in', () => {
  assert.equal(fpsDrawn(new Map()), false);
  assert.equal(fpsDrawn(new Map([['fpscontrol', 'on']])), true);
  assert.equal(fpsDrawn(new Map([['fpscontrol', 'on'], ['fpscontrol.drawFps', 'false']])), false);
  const frames = tape(4, (i) => (i === 1 ? { fps: 50 } : i === 3 ? { fps: 49 } : null));
  assert.deepEqual(fpsTimeline(frames), [null, 50, 50, 49]);
  assert.deepEqual(fpsText(50, false, 765, (s) => s.length * 5), { text: '50 FPS', x: 765 - 30 - 1, y: 11, rgb: 0xffff00 });
  assert.equal(fpsText(50, true, 765, () => 0).rgb, 0xff0000);
});

test('wilderness lines: defaults, the outline of an area, and the paths near Ferox', () => {
  const d = wildernessLinesSettings(new Map());
  assert.deepEqual(d, { onlyInWilderness: true, multi: 0xffff0000, spear: null, twenty: null, thirty: 0xff00ffff });
  // A 2x1 area: 6 one-tile pieces round it.
  const box = areaOutline((x, y) => x >= 10 && x < 12 && y === 5, [0, 0], [20, 20]);
  assert.equal(box.length, 6);
  assert.ok(box.some((p) => p.join() === '10,5,10,6') && box.some((p) => p.join() === '10,6,11,6'));
  // A scene round Ferox Enclave (base 3104, 3584; clipped to 3105..3207, 3585..3687): multi and spear
  // outlines, the 20 line (y 3680) across it, the 30 line (y 3760) beyond it.
  const p = wildernessPaths(3104, 3584);
  assert.ok(p.multi.length > 0);
  assert.ok(p.spear.length > p.multi.length);
  assert.equal(p.twenty.length, 3207 - 3105);
  assert.equal(p.thirty.length, 0);
  // Every piece is one tile long and inside the scene's clip square.
  for (const [x1, y1, x2, y2] of [...p.multi, ...p.spear]) {
    assert.equal(Math.abs(x2 - x1) + Math.abs(y2 - y1), 1);
    for (const [x, y] of [[x1, y1], [x2, y2]]) assert.ok(x >= 3105 && x <= 3207 && y >= 3585 && y <= 3687);
  }
  // A scene over the level 20 line (y 3680, x 2946 to 3384) has its pieces along it.
  const q = wildernessPaths(3000, 3630);
  assert.equal(q.twenty.length, 3103 - 3001);
  assert.ok(q.twenty.every(([, y1, , y2]) => y1 === 3680 && y2 === 3680));
  // Lumbridge: no wilderness lines at all.
  const l = wildernessPaths(3200, 3200);
  assert.deepEqual([l.multi.length, l.spear.length, l.twenty.length, l.thirty.length], [0, 0, 0, 0]);
});

test('wilderness lines: the recorded scene base, else one round the player (live viewers have no sc)', () => {
  const t = wildernessLinesTimeline(tape(2, (i) => (i === 1 ? { sc: [3104, 3584, 104, 104] } : null), () => meAt(3150, 3630)));
  assert.deepEqual(t[0].base, [((3150 >> 3) - 6) << 3, ((3630 >> 3) - 6) << 3]);
  assert.deepEqual(t[1].base, [3104, 3584]);
  assert.equal(t[1].wild, true);
});

test('in the Wilderness: varbit 5963 when recorded, else the player in its rectangle', () => {
  const byVar = tape(3, (i) => ({ vb: [2176, 0, 5963, i === 1 ? 1 : 0] }), () => meAt(3200, 3200));
  assert.deepEqual(inWilderness(byVar), [false, true, false]);
  const byTile = tape(3, () => null, (i) => (i === 0 ? meAt(3200, 3200) : i === 1 ? meAt(3100, 3700) : meAt(3100, 10100)));
  assert.deepEqual(inWilderness(byTile), [false, true, true]);
});

test('line markers: recorded rows read, junk dropped; edges start and run as the plugin has them', () => {
  const lines = parseLines(JSON.stringify([[3222, 3218, 0, 3, 3, -2130771968], [1, 2, 0, 9, 1, -1], 'x', [1, 2, 5, 0, 1, -1], [1, 2, 0, 0, 0, -1], [3200, 3200, 1, 0, 1.5, -1]]));
  assert.deepEqual(lines, [
    { x: 3222, y: 3218, plane: 0, edge: 3, width: 3, colour: 0x80ff0000 },
    { x: 3200, y: 3200, plane: 1, edge: 0, width: 1.5, colour: 0xffffffff },
  ]);
  assert.deepEqual(parseLines('nope'), []);
  assert.deepEqual(parseLines(undefined), []);
  assert.deepEqual(lineEnds({ x: 10, y: 20, edge: 0 }), [10, 20, 10, 21]);
  assert.deepEqual(lineEnds({ x: 10, y: 20, edge: 1 }), [11, 20, 11, 21]);
  assert.deepEqual(lineEnds({ x: 10, y: 20, edge: 2 }), [10, 20, 11, 20]);
  assert.deepEqual(lineEnds({ x: 10, y: 20, edge: 3 }), [10, 21, 11, 21]);
  assert.equal(lineMarkers.settings(new Map()).lines.length, 0);
});

test('amulet of bounty: not wearing it and near an allotment (or not asked to be)', () => {
  assert.equal(nearAllotment(3050, 3305, 0), true);
  assert.equal(nearAllotment(3050, 3305, 1), false);
  const s = amuletOfBountySettings(new Map());
  assert.deepEqual(s, { onlyNearAllotment: true, highlightInInventory: true });
  const eq = (amulet: number) => [-1, 0, -1, 0, amulet, 1];
  const frames = tape(
    4,
    (i) => (i === 0 ? { eq: eq(-1) } : i === 2 ? { eq: eq(21140) } : null),
    (i) => (i === 0 ? meAt(3200, 3200) : meAt(3050, 3305)),
  );
  assert.deepEqual(amuletOfBountyTimeline(frames, () => s), [false, true, false, false]);
  assert.deepEqual(amuletOfBountyTimeline(frames, () => ({ ...s, onlyNearAllotment: false })), [true, true, false, false]);
  assert.deepEqual(amuletOfBountyTimeline(frames, () => null), [false, false, false, false]);
  assert.ok(amuletOfBounty.panels);
});

test('protect item: shown while Protect Item is off; PvP only: in the Wilderness only; scaled within the canvas', () => {
  const s = protectItemNotifySettings(new Map());
  assert.deepEqual(s, { scale: 1, pvpOnly: false });
  const frames = tape(4, (i) => (i === 0 ? { pray: 0 } : i === 2 ? { pray: 1 << 10 } : i === 3 ? { pray: 0, vb: [5963, 1] } : null), () => meAt(3200, 3200));
  assert.deepEqual(protectItemNotifyTimeline(frames, () => s), [true, true, false, true]);
  assert.deepEqual(protectItemNotifyTimeline(frames, () => ({ ...s, pvpOnly: true })), [false, false, false, true]);
  assert.deepEqual(protectItemNotifyTimeline(tape(2, () => null), () => s), [false, false], 'no prayers known yet: nothing');
  assert.deepEqual(iconSize(1, [765, 503]), [150, 148]);
  assert.deepEqual(iconSize(0.5, [765, 503]), [75, 74]);
  assert.deepEqual(iconSize(10, [765, 503]), [765, 503]);
});

test('imbued heart: ready until a use; an Invigorate lasts 700 ticks, the drained message its minutes, the regained message ends it', () => {
  assert.deepEqual(imbuedHeartSettings(new Map()), { colour: 0xfff5ff36, fill: true, fillAlpha: 50, outline: false });
  assert.deepEqual(heartPaint(imbuedHeartSettings(new Map())), { outline: null, fill: 0x32f5ff36 });
  const frames = tape(800, (i) => (i === 0 ? { inv: [20724, 1] } : null), (i) => meAt(3200, 3200, i === 10 ? [1316] : []));
  const t = imbuedHeartTimeline(frames);
  assert.equal(t[9], false);
  assert.equal(t[10], true);
  assert.equal(t[710], true);
  assert.equal(t[711], false);
  // Chat rides on the frame after its tick.
  const chat = tape(
    20,
    (i) =>
      i === 3
        ? { chat: [[0, '', 'The heart is still drained of its power. Judging by how it feels, it will be ready in around 1 minutes.']] }
        : i === 9
          ? { chat: [[0, '', '<col=ef1020>Your imbued heart has regained its magical power.</col>']] }
          : null,
  );
  const c = imbuedHeartTimeline(chat);
  assert.deepEqual(c.slice(0, 10), [false, false, true, true, true, true, true, true, false, false]);
});

test('HUD: the flick line on the prayer orb, the FPS text, the heart and amulet boxes', () => {
  const frame = (y: number) => ({ k: 'sprite', x: 520, y, w: 57, h: 34, sprite: 1071, opacity: 0 });
  const st = { pray: 1, side: new Map([[160, [frame(40), frame(80), frame(120), frame(160)]]]) } as unknown as HudState;
  const settings = parsePluginSettings({ 'runelite.fontType': 'SMALL', prayer: 'on', 'prayer.prayerFlickLocation': 'PRAYER_ORB', fpscontrol: 'on', 'runelite.fpsplugin': 'true' });
  assert.ok(settings.hubx.prayerFlick && settings.hubx.fpsControl);
  const font = { draw: () => {}, width: (s: string) => s.length * 5 };
  const ex: HudExtras = { settings, sinceHit: Infinity, hubx: { fpsControl: 50 } };
  const r = hubxAboveWidgets({ font: () => font }, ex, st, [765, 503], 10.5);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].x, r[0].y, r[0].surface.width, r[0].surface.height], [520 + 24 + 17, 79, 1, 34]);
  assert.deepEqual(pixel(r[0].surface, 0, 0), [0, 255, 255, 255]);
  assert.equal(r[1].x, 765 - 30 - 1);
  // No prayers on: no line.
  assert.equal(hubxAboveWidgets({ font: () => font }, ex, { ...st, pray: 0 } as HudState, [765, 503], 10.5).length, 1);

  const icon = { width: 2, height: 1, pixels: new Int32Array([0xff0000, 0]) } as unknown as Parameters<Parameters<typeof hubxItemExtras>[7]>[0];
  const items = parsePluginSettings({ 'runelite.fontType': 'SMALL', 'runelite.externalPlugins': 'imbued-heart-notifier,amulet-of-bounty-alerter' });
  const sf = new Surface(40, 40);
  const a = { icon: () => icon, bareIcon: () => icon };
  hubxItemExtras(sf, a, { settings: items, sinceHit: 0, hubx: { imbuedHeart: false, amuletOfBounty: true } }, 20724, 1, 0, 0, () => []);
  assert.notDeepEqual(pixel(sf, 0, 0), [0, 0, 0, 0], 'the ready heart filled');
  assert.deepEqual(pixel(sf, 1, 0), [0, 0, 0, 0], 'only its icon pixels');
  const used = new Surface(40, 40);
  hubxItemExtras(used, a, { settings: items, sinceHit: 0, hubx: { imbuedHeart: true, amuletOfBounty: true } }, 20724, 1, 0, 0, () => []);
  assert.deepEqual(pixel(used, 0, 0), [0, 0, 0, 0], 'in use: nothing');
  const box = new Surface(40, 40);
  hubxItemExtras(box, a, { settings: items, sinceHit: 0, hubx: { amuletOfBounty: true } }, 21140, 1, 0, 0, () => []);
  assert.deepEqual(pixel(box, 36, 32), [0, 255, 0, 255], 'the outline covers 37 by 33');
});

test('GOLDEN: an old tape without the new fields still reads and draws none of them', () => {
  const golden = JSON.parse(readFileSync(new URL('./fixtures/tape-golden/frames.json', import.meta.url), 'utf8')) as { frames: unknown[][] };
  const frames = golden.frames;
  const tl = pluginTimeline(frames);
  for (const t of tl ?? []) for (const id of NEW_PLUGINS) assert.equal(t.settings.hubx[id], undefined, id);
  assert.equal(hubxHudTimeline(frames, () => ({})), null);
  const ex = hudExtrasTimeline(frames);
  for (const e of ex ?? []) assert.equal(e.hubx, undefined);
  // The timelines run over it without a fault and find nothing to show.
  assert.ok(fpsTimeline(frames).every((v) => v === null));
  assert.ok(imbuedHeartTimeline(frames).every((v) => !v));
  assert.ok(amuletOfBountyTimeline(frames, () => null).every((v) => !v));
  assert.ok(protectItemNotifyTimeline(frames, () => null).every((v) => !v));
  assert.equal(overlaysNotDrawn(frames).length, 0);
});
