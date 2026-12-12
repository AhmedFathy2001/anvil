import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlay settings first, as the app loads them (they list the hubx modules).
import '../src/lib/replay3d/overlays/parse.ts';

import { parseUiItems } from '../src/lib/replay3d/hud/state.ts';
import type { HudState } from '../src/lib/replay3d/hud/state.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { markerOutlines, parseMarkers, prayerMarkers, prayerMarkersRegion, prayerWidgets } from '../src/lib/replay3d/overlays/hubx/prayerMarkers.ts';
import {
  barPlaces,
  barSize,
  barText,
  fillRects,
  glowing,
  pulseAlpha,
  ringFill,
  ringProgress,
  shownBars,
  textAt,
  vitalBars,
  vitalBarsRegion,
  vitalBarsSettings,
} from '../src/lib/replay3d/overlays/hubx/vitalBars.ts';
import { healthColour, lineAt, partyStatus, partyStatusSettings, partyStatusTimeline, statusLines } from '../src/lib/replay3d/overlays/hubx/partyStatus.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';

/** The prayer book as s13 recorded it at 1797048509044 (w541): the whole book, Augury's tooltip over it. */
const BOOK = [
  [0, 704, 252, 30, 30, 115, 0, 0], [0, 741, 252, 30, 30, 116, 0, 0], [0, 778, 252, 30, 30, 117, 0, 0], [0, 704, 289, 30, 30, 118, 0, 0],
  [0, 741, 289, 30, 30, 119, 0, 0], [0, 778, 289, 30, 30, 120, 0, 0], [0, 815, 289, 30, 30, 121, 0, 0], [0, 852, 289, 30, 30, 122, 0, 0],
  [0, 704, 326, 30, 30, 123, 0, 0], [0, 815, 326, 30, 30, 124, 0, 0], [0, 852, 326, 30, 30, 125, 0, 0], [0, 704, 363, 30, 30, 126, 0, 0],
  [0, 739, 361, 34, 34, 4892, 0, 0], [0, 741, 363, 30, 30, 127, 0, 0], [0, 778, 363, 30, 30, 128, 0, 0], [0, 815, 363, 30, 30, 129, 0, 0],
  [0, 741, 400, 30, 30, 131, 0, 0], [0, 778, 400, 30, 30, 130, 0, 0], [0, 815, 400, 30, 30, 132, 0, 0], [0, 815, 252, 30, 30, 133, 0, 0],
  [0, 741, 326, 30, 30, 502, 0, 0], [0, 852, 363, 30, 30, 1422, 0, 0], [0, 852, 252, 30, 30, 134, 0, 0], [0, 778, 326, 30, 30, 503, 0, 0],
  [0, 704, 400, 30, 30, 505, 0, 0], [0, 778, 437, 30, 30, 1420, 0, 0], [0, 704, 437, 30, 30, 945, 0, 0], [0, 741, 437, 30, 30, 8595, 0, 0],
  [0, 813, 435, 34, 34, 4892, 0, 0], [0, 815, 437, 30, 30, 1421, 0, 0], [0, 852, 400, 30, 30, 947, 0, 0], [0, 817, 479, 6, 6, 1141, 0, 0],
  [0, 823, 479, 34, 6, 1142, 0, 1], [0, 857, 479, 6, 6, 1143, 0, 0], [1, 817, 479, 46, 18, 494, 16750623, 1, 1, 1, 'Filters'],
  [3, 711, 327, 177, 103, 16777120, 0, 1],
];

/** Ahmed's markers as RuneLite stores them (Gson with its Color adapter). */
const MARKERS =
  '[{"prayerInfo":"PROTECT_FROM_MAGIC","displayName":"Marker","overlayColor":"#FF0000FF","enabled":true,"visible":true,"collapsed":false,"borderWidth":1.0},' +
  '{"prayerInfo":"PROTECT_FROM_MISSILES","displayName":"Marker","overlayColor":"#FF00FF00","enabled":true,"visible":true,"collapsed":false,"borderWidth":1.0},' +
  '{"prayerInfo":"PROTECT_FROM_MELEE","displayName":"Marker","overlayColor":"#FFFF0000","enabled":true,"visible":true,"collapsed":false,"borderWidth":1.0}]';

const book = () => parseUiItems(BOOK);

test('prayer markers: the stored list, invalid and hidden ones dropped', () => {
  const m = parseMarkers(MARKERS);
  assert.deepEqual(
    m.map((x) => [x.prayer, x.colour.toString(16), x.width]),
    [
      ['PROTECT_FROM_MAGIC', 'ff0000ff', 1],
      ['PROTECT_FROM_MISSILES', 'ff00ff00', 1],
      ['PROTECT_FROM_MELEE', 'ffff0000', 1],
    ],
  );
  const odd = JSON.stringify([
    { prayerInfo: 'PIETY', displayName: 'a', overlayColor: { value: -65536 }, enabled: true, visible: true, borderWidth: 2 },
    { prayerInfo: 'PIETY', displayName: 'b', overlayColor: '#FF00FF00', enabled: true, visible: false, borderWidth: 2 },
    { prayerInfo: 'NOT_A_PRAYER', displayName: 'c', overlayColor: '#FF00FF00', enabled: true, visible: true, borderWidth: 2 },
    { prayerInfo: 'SMITE', displayName: 'd', overlayColor: '#FF00FF00', enabled: true, visible: true, borderWidth: 0 },
  ]);
  assert.deepEqual(parseMarkers(odd).map((x) => [x.prayer, x.colour >>> 0]), [['PIETY', 0xffff0000]]);
  assert.deepEqual(parseMarkers('not json'), []);
  assert.deepEqual(parseMarkers(undefined), []);
});

test('prayer markers: settings from the tape, on while installed', () => {
  const none = prayerMarkers.settings(new Map());
  assert.equal(none.markers.length, 0);
  assert.equal(none.recorded, false);
  const m = new Map([
    ['prayermarkers', 'on'],
    ['prayermarkers.markers', MARKERS],
    ['runelite.externalPlugins', 'chat-fade,prayer-markers'],
  ]);
  assert.equal(prayerMarkers.settings(m).markers.length, 3);
  assert.equal(prayerMarkers.settings(m).recorded, true);
  assert.equal(installedOn(m, prayerMarkers), true);
  assert.equal(installedOn(new Map([...m, ['runelite.prayermarkersplugin', 'false']]), prayerMarkers), false);
});

test("prayer markers: each prayer's widget is its icon 2 pixels out (the real frame's boxes)", () => {
  const at = prayerWidgets(book())!;
  // Measured on the real client at 1797048509044: blue 739..773, green 776..810, red 813..847, rows 361..395.
  assert.deepEqual(at.get('PROTECT_FROM_MAGIC'), { x: 739, y: 361, w: 34, h: 34 });
  assert.deepEqual(at.get('PROTECT_FROM_MISSILES'), { x: 776, y: 361, w: 34, h: 34 });
  assert.deepEqual(at.get('PROTECT_FROM_MELEE'), { x: 813, y: 361, w: 34, h: 34 });
  // The whole book: an icon the table doesn't know (8595, in Piety's slot) still lands by its slot.
  assert.deepEqual(at.get('PIETY'), { x: 739, y: 435, w: 34, h: 34 });
  assert.deepEqual(at.get('EAGLE_EYE'), { x: 850, y: 361, w: 34, h: 34 });
});

test('prayer markers: a filtered book by icon; nothing while the filters are open or the book is shut', () => {
  const some = parseUiItems([
    [0, 704, 252, 30, 30, 127, 0, 0],
    [0, 741, 252, 30, 30, 1422, 0, 0],
    [0, 778, 252, 30, 30, 149, 0, 0],
  ]);
  const at = prayerWidgets(some)!;
  assert.deepEqual([...at.keys()], ['PROTECT_FROM_MAGIC', 'EAGLE_EYE', 'PROTECT_FROM_MELEE']);
  assert.equal(prayerWidgets(parseUiItems([...BOOK, [0, 817, 479, 6, 6, 1150, 0, 0]])), null);
  assert.equal(prayerWidgets(undefined), null);
  const s = { markers: parseMarkers(MARKERS), recorded: true };
  assert.equal(markerOutlines(s, undefined).length, 0);
  assert.equal(markerOutlines(s, some).length, 2);
});

test('prayer markers: the region outlines each box one pixel wide, its colour, inside clear', () => {
  const r = prayerMarkersRegion({ markers: parseMarkers(MARKERS), recorded: true }, book())!;
  assert.deepEqual([r.x, r.y, r.surface.width, r.surface.height], [739, 361, 813 + 35 - 739, 35]);
  const px = (x: number, y: number) => {
    const i = ((y - r.y) * r.surface.width + (x - r.x)) * 4;
    return [...r.surface.data.slice(i, i + 4)];
  };
  assert.deepEqual(px(739, 361), [0, 0, 255, 255]);
  assert.deepEqual(px(773, 395), [0, 0, 255, 255]);
  assert.deepEqual(px(756, 378), [0, 0, 0, 0]);
  assert.deepEqual(px(776, 380), [0, 255, 0, 255]);
  assert.deepEqual(px(847, 361), [255, 0, 0, 255]);
  assert.equal(prayerMarkersRegion({ markers: [], recorded: false }, book()), null);
});

test('custom vital bars: defaults (all four bars off) and stored values', () => {
  const d = vitalBarsSettings(new Map());
  for (const v of ['hitpoints', 'prayer', 'energy', 'special'] as const) {
    assert.equal(d.bars[v].show, false);
    assert.deepEqual([d.bars[v].w, d.bars[v].h, d.bars[v].outline, d.bars[v].dir, d.bars[v].textAt], [129, 15, 3, 'RIGHT', 'TOP']);
  }
  assert.equal(d.bars.hitpoints.format, 'SHOW_CURRENT_AND_MAXIMUM');
  assert.equal(d.bars.energy.format, 'SHOW_CURRENT');
  assert.equal(d.bars.special.glow, 'ABOVE_PERCENTAGE');
  assert.equal(d.bars.prayer.main >>> 0, ((175 << 24) | (50 << 16) | (200 << 8) | 200) >>> 0);
  assert.equal(d.hideForInterfaces, true);
  const g = 'Custom Vital Bars';
  const s = vitalBarsSettings(
    new Map([
      [`${g}.showPrayer`, 'true'],
      [`${g}.prayerSize`, '100x20'],
      [`${g}.prayerFullnessDirection`, 'LEFT'],
      [`${g}.energyTexFormat`, 'SHOW_PERCENTAGE'],
      [`${g}.hitpointstextOffsetX`, '7'],
      [`${g}.energyBackgroundColour`, '-1778384896'],
    ]),
  );
  assert.deepEqual([s.bars.prayer.show, s.bars.prayer.w, s.bars.prayer.h, s.bars.prayer.dir], [true, 100, 20, 'LEFT']);
  assert.equal(s.bars.energy.format, 'SHOW_PERCENTAGE');
  assert.equal(s.bars.hitpoints.textDx, 7);
  assert.equal(s.bars.energy.background >>> 0, 0x96000000);
  // Its switch: off on Ahmed's tapes.
  const m = new Map([['runelite.externalPlugins', 'custom-vital-bars'], ['runelite.customvitalbarsplugin', 'false']]);
  assert.equal(installedOn(m, vitalBars), false);
  m.delete('runelite.customvitalbarsplugin');
  assert.equal(installedOn(m, vitalBars), true);
});

test('custom vital bars: fills, ring, label', () => {
  assert.equal(barSize(99, 99, 129), 129);
  assert.equal(barSize(99, 50, 129), 65);
  assert.deepEqual(fillRects('RIGHT', 129, 15, 50, 99), [[1, 1, 64, 14]]);
  assert.deepEqual(fillRects('LEFT', 129, 15, 50, 99), [[65, 1, 64, 14]]);
  assert.deepEqual(fillRects('TOP', 129, 15, 50, 100), [[1, 8, 128, 7]]);
  assert.deepEqual(fillRects('MIDDLE_HORIZONTAL', 129, 15, 50, 100), [
    [33, 1, 32, 14],
    [65, 1, 31, 14],
  ]);
  // The ring at a quarter: a quarter of (129 + 2*3 + 1) from the left, the ring's whole height.
  assert.deepEqual(ringFill('RIGHT', 129, 15, 3, 0.25), [[-3, -3, 34, 22]]);
  assert.equal(barText('SHOW_CURRENT_AND_MAXIMUM', 89, 99), '89 / 99');
  assert.equal(barText('SHOW_PERCENTAGE', 2, 3), '66%');
  assert.equal(barText('HIDE', 1, 1), null);
  // Over the bar, centred, lifted by the ring (floor(3 * 1.75) = 5).
  assert.deepEqual(textAt('TOP', 129, 15, 3, 40, 12), [44, -5]);
  assert.deepEqual(textAt('RIGHT', 129, 15, 3, 40, 12), [138, 13]);
  assert.equal(glowing('BELOW_PERCENTAGE', 10, 9, 99), true);
  assert.equal(glowing('BELOW_PERCENTAGE', 10, 10, 99), false);
  assert.equal(glowing('NONE', 10, 0, 99), false);
  assert.equal(pulseAlpha(0), 255);
  assert.equal(pulseAlpha(1), 252);
  assert.ok(pulseAlpha(70) >= 50 && pulseAlpha(70) <= 255);
});

test('custom vital bars: the ring follows regeneration, empty at full', () => {
  const b = vitalBarsSettings(new Map()).bars;
  assert.equal(ringProgress('hitpoints', b.hitpoints, 99, 99, { hp: null, spec: null }, 0), 0);
  assert.equal(ringProgress('hitpoints', b.hitpoints, 50, 99, { hp: 0.5, spec: null }, 0), 0.5);
  assert.equal(ringProgress('special', b.special, 50, 100, { hp: null, spec: 0.2 }, 0), 0.2);
  assert.equal(ringProgress('prayer', b.prayer, 50, 99, { hp: 0.5, spec: 0.5 }, 0), 0);
});

const orbs = { hp: 89, maxHp: 99, prayer: 91, maxPrayer: 99, run: 100, spec: 50 };
const state = (o = orbs, extra: Partial<HudState> = {}) => ({ orbs: o, pray: 0, openTab: 3, ...extra }) as unknown as HudState;

test('custom vital bars: shown bars, their places and the region drawn', () => {
  const g = 'Custom Vital Bars';
  const s = vitalBarsSettings(new Map([[`${g}.showHitpoints`, 'true'], [`${g}.showPrayer`, 'true'], [`${g}.prayerTextFormat`, 'HIDE']]));
  const look = { places: new Map([['CustomVitalBarsPrayerOverlay', { position: null, location: [300, 200] as [number, number], size: null }]]) } as never;
  const n = { st: state(), groups: new Set([161, 149]), canvas: [914, 539] as const, look, sinceHit: Infinity, t: 10 };
  const bars = shownBars(s, n);
  assert.deepEqual(
    bars.map((b) => [b.v, b.at, b.cur, b.max]),
    [
      ['hitpoints', [0, 0], 89, 99],
      ['prayer', [300, 200], 91, 99],
    ],
  );
  // The bank open: none (hideWhenLargeInterfacePanelsOpen).
  assert.equal(shownBars(s, { ...n, groups: new Set([12]) }).length, 0);
  // Snapped to the bottom right: there, the second one left of the first.
  const snapped = { places: new Map(['CustomVitalBarsHitpointsOverlay', 'CustomVitalBarsPrayerOverlay'].map((k) => [k, { position: 'BOTTOM_RIGHT', location: null, size: null }])) } as never;
  const two = [
    { v: 'hitpoints' as const, b: s.bars.hitpoints },
    { v: 'prayer' as const, b: s.bars.prayer },
  ];
  const places = barPlaces(two, snapped, [914, 539]);
  assert.deepEqual(places[0], [914 - 5 - 129, 539 - 5 - 15]);
  assert.equal(places[1][0], places[0][0] - 2 - 129);

  const r = vitalBarsRegion({ font: () => null, sprite: () => undefined }, s, n)!;
  const px = (x: number, y: number) => {
    const i = ((y - r.y) * r.surface.width + (x - r.x)) * 4;
    return [...r.surface.data.slice(i, i + 4)];
  };
  // The prayer bar at 300, 200: frame's right edge solid black, fill cyan-ish over the dark background.
  assert.deepEqual(px(300 + 129, 205), [0, 0, 0, 255]);
  const fill = px(310, 205);
  assert.ok(fill[1] > fill[0] && fill[2] > fill[0], `prayer fill ${fill}`);
  // Past the fill (91 of 99 of 129: 119), only the background.
  const bg = px(300 + 125, 205);
  assert.ok(bg[0] < 10 && bg[1] < 10 && bg[2] < 10, `background ${bg}`);
  // The ring's frame 4 out.
  assert.deepEqual(px(296, 196), [0, 0, 0, 255]);
});

test('party status: settings, colours, lines and places', () => {
  const d = partyStatusSettings(new Map());
  assert.deepEqual(d, { health: false, prayer: false, stamina: false, spec: false, self: true });
  const s = partyStatusSettings(new Map([['party.statusOverlayHealth', 'true'], ['party.statusOverlayPrayer', 'true']]));
  const lines = statusLines(s, { hp: 89, maxHp: 89, prayer: 91, run: 100, spec: 100 });
  assert.deepEqual(lines, [
    { text: '89', colour: 0xff00ff00 },
    { text: '91', colour: 0xff32c8c8 },
  ]);
  assert.equal(healthColour(0, 99) >>> 0, 0xffff0000);
  assert.deepEqual(lineAt(100, 200, 1), [121, 216]);
  assert.equal(partyStatus.enabledByDefault, false);
  assert.equal(installedOn(new Map([['runelite.partyplugin2', 'true']]), partyStatus), true);
  assert.equal(installedOn(new Map(), partyStatus), false);
  assert.ok(HUBX_PLUGINS.includes(partyStatus));
});

test("party status: the player's own values carried from the tick they change on", () => {
  const f = (ui: unknown) => [0, 0, [], [], 0, ui, 0];
  const tl = partyStatusTimeline([f({ py: 1 }), f({ orbs: [89, 89, 91, 99, 100, 100] }), f({}), f({ orbs: [70, 89, 90, 99, 100, 100] })]);
  assert.equal(tl[0], null);
  assert.equal(tl[1]?.hp, 89);
  assert.equal(tl[2]?.prayer, 91);
  assert.equal(tl[3]?.hp, 70);
});

test('party status: nothing out of a party (no party members recorded, or none left)', () => {
  const f = (ui: unknown) => [0, 0, [], [], 0, ui, 0];
  const orbs = { orbs: [108, 108, 90, 99, 100, 100] };
  // Out of a party, or a tape that can't tell (no party flag): nothing.
  assert.deepEqual(partyStatusTimeline([f({ ...orbs, py: 0 }), f({}), f(orbs)]), [null, null, null]);
  assert.deepEqual(partyStatusTimeline([f({ ...orbs, pm: [] })]), [null], 'an older tape: no members, no party');
  assert.equal(partyStatusTimeline([f({ ...orbs, pm: [['Bob', 50, 99, 40, 99, 100, 0]] })])[0]?.hp, 108, 'an older tape in a party');
  assert.deepEqual(partyStatusTimeline([f(orbs), f({})]), [null, null]);
  const left = partyStatusTimeline([f({ ...orbs, py: 1 }), f({ py: 0 })]);
  assert.equal(left[0]?.hp, 108);
  assert.equal(left[1], null, 'the party left');
});
