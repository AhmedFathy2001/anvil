// Run: npx tsx --test tests/replay3d-overlays.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cursorSurface } from '../src/lib/replay3d/hud/cursor.ts';
import { convexHull } from '../src/lib/replay3d/overlays/paint.ts';
import { css, matchesName, npcHighlight, parseColour, parsePluginSettings, pluginTimeline, settingsMap, unpackTile, wildcard } from '../src/lib/replay3d/overlays/parse.ts';

const region = (x: number, y: number) => ((x >> 6) << 8) | (y >> 6);

test('colours: every way RuneLite stores one', () => {
  assert.equal(parseColour('-256'), 0xffffff00);
  assert.equal(parseColour(-16711681), 0xff00ffff);
  assert.equal(parseColour('#FF0000'), 0xffff0000);
  assert.equal(parseColour('#80FF0000'), 0x80ff0000);
  assert.equal(parseColour({ value: -1 }), 0xffffffff);
  assert.equal(parseColour('red'), null);
  assert.equal(parseColour(1.5), null);
  assert.equal(parseColour('99999999999'), null);
  assert.equal(css(0x80ff0000), 'rgba(255,0,0,0.5019607843137255)');
  assert.equal(css(0xffff0000, 0), 'rgba(255,0,0,0)');
});

test('wildcards: whole name, case ignored, regex characters literal', () => {
  const p = ['Banker', 'goblin*', '*guard', '(x)'].map((s) => wildcard(s)!);
  assert.ok(matchesName(p, 'banker'));
  assert.ok(!matchesName(p, 'Banker tutor'));
  assert.ok(matchesName(p, 'Goblin chief'));
  assert.ok(matchesName(p, 'Tower guard'));
  assert.ok(matchesName(p, '(x)'));
  assert.ok(!matchesName(p, 'x'));
  // Names are matched with their tags, as RuneLite's WildcardMatcher gets NPC.getName().
  assert.ok(!matchesName(p, '<col=ff0000>Banker</col>'));
  assert.ok(matchesName([wildcard('<col=00ffff>Ancestral Glyph</col>')!], '<col=00ffff>Ancestral Glyph</col>'));
  assert.ok(matchesName(p, 'Tower\u00a0guard'));
  assert.equal(wildcard(''), null);
  assert.equal(wildcard('a'.repeat(121)), null);
});

test('ground markers: only when the plugin is on; colour, label, world tile from region', () => {
  const r = region(3185, 3436);
  const pts = [
    { regionId: r, regionX: 3185 & 63, regionY: 3436 & 63, z: 0, color: '#FFFF0000', label: 'bank' },
    { regionId: r, regionX: 1, regionY: 2, z: 0 },
    { regionId: r, regionX: 99, regionY: 2, z: 0 },
    'junk',
  ];
  assert.equal(parsePluginSettings({ [`groundMarker.region_${r}`]: JSON.stringify(pts) }).ground, null);
  const s = parsePluginSettings({ groundMarker: 'on', [`groundMarker.region_${r}`]: JSON.stringify(pts), 'groundMarker.fillOpacity': '80', 'groundMarker.markerColor': '-16711936' });
  assert.ok(s.ground);
  assert.equal(s.ground.marks.length, 2);
  assert.deepEqual(s.ground.marks[0], { x: 3185, y: 3436, plane: 0, colour: 0xffff0000, label: 'bank' });
  assert.equal(s.ground.marks[1].colour, 0xff00ff00);
  assert.equal(s.ground.marks[1].label, null);
  assert.equal(s.ground.fillAlpha, 80);
  assert.equal(s.ground.border, 2);
});

test('ground markers: broken JSON and huge labels are safe', () => {
  const r = region(3200, 3200);
  const s = parsePluginSettings({ groundMarker: 'on', [`groundMarker.region_${r}`]: '{not json', 'groundMarker.borderWidth': '1e9' });
  assert.equal(s.ground!.marks.length, 0);
  assert.equal(s.ground!.border, 10);
  const long = parsePluginSettings({ groundMarker: 'on', [`groundMarker.region_${r}`]: JSON.stringify([{ regionId: r, regionX: 0, regionY: 0, z: 0, label: 'x\u0000'.repeat(100) }]) });
  assert.ok(long.ground!.marks[0].label!.length <= 40);
});

test('settings map: non-strings, long keys and long values are dropped', () => {
  const m = settingsMap({ a: 'b', n: 1, ['k'.repeat(100)]: 'x', big: 'x'.repeat(300_000) });
  assert.deepEqual([...m.keys()], ['a']);
  assert.equal(settingsMap(null).size, 0);
  assert.equal(settingsMap(['a']).size, 0);
});

test('npc indicators: defaults, names list, per-id colour and style', () => {
  const s = parsePluginSettings({ npcindicators: 'on', 'npcindicators.npcToHighlight': 'Banker, Goblin*,,', 'npcindicators.highlightcolor_1613': '-65536', 'npcindicators.tagstyle_1613': 'truetile', 'npcindicators.tagstyle_5': 'bogus' });
  const n = s.npcs!;
  assert.equal(n.patterns.length, 2);
  assert.deepEqual([...n.styles], ['hull']);
  assert.equal(n.colour, 0xff00ffff);
  assert.equal(n.names, false);
  const banker = npcHighlight(n, 1613, 'Banker');
  assert.equal(banker!.colour, 0xffff0000);
  assert.deepEqual([...banker!.styles], ['truetile']);
  const other = npcHighlight(n, 3010, 'Banker');
  assert.deepEqual([...other!.styles], ['hull']);
  assert.equal(npcHighlight(n, 1, 'Cow'), null);
  assert.equal(npcHighlight(n, 1, 'null'), null);
  assert.equal(n.byId.get(5)?.style, undefined);
});

test('tile indicators: destination on by default, others when switched on', () => {
  const s = parsePluginSettings({ tileindicators: 'on', 'tileindicators.highlightCurrentTile': 'true' });
  assert.ok(s.tiles!.destination);
  assert.equal(s.tiles!.destination!.colour, 0xff808080);
  assert.equal(s.tiles!.hovered, null);
  assert.equal(s.tiles!.current!.colour, 0xff00ffff);
  assert.equal(s.tiles!.current!.fill, 0x32000000);
});

test('object markers and the cursor', () => {
  const r = region(3200, 3200);
  const s = parsePluginSettings({
    objectindicators: 'on',
    [`objectindicators.region_${r}`]: JSON.stringify([{ id: 10583, name: 'Bank booth', regionId: r, regionX: 3, regionY: 4, z: 0, borderColor: '#FF00FF00', tile: true }, { name: 'no id', regionId: r, regionX: 3, regionY: 4, z: 0 }]),
    customcursor: 'on',
    'customcursor.cursorStyle': 'DRAGON_DAGGER',
  });
  assert.equal(s.objects!.marks.length, 1);
  assert.deepEqual(s.objects!.marks[0], { id: 10583, name: 'Bank booth', x: 3203, y: 3204, plane: 0, border: 0xff00ff00, fill: null, flags: 8 });
  assert.equal(s.objects!.flags, 1);
  assert.equal(s.cursor, 'DRAGON_DAGGER');
  assert.equal(parsePluginSettings({ customcursor: 'on', 'customcursor.cursorStyle': '../x' }).cursor, 'RS3_GOLD');
  assert.equal(parsePluginSettings({ customcursor: 'on' }).cursor, 'RS3_GOLD');
  assert.equal(parsePluginSettings({ npcindicators: 'on' }).cursor, null);
});

test('timeline: settings hold until changed; tiles unpack', () => {
  assert.equal(pluginTimeline([[0, 0, [], [], [], null]]), null);
  const frames = [
    [0, 0, [], [], [], { rl: { tileindicators: 'on' }, tl: [(3200 << 16) | 3201, -1] }],
    [600, 0, [], [], [], null],
    [1200, 0, [], [], [], { tl: [-1, (3202 << 16) | 3203] }],
    [1800, 0, [], [], [], { rl: {} }],
  ];
  const tl = pluginTimeline(frames)!;
  assert.deepEqual(tl[0].destination, [3200, 3201]);
  assert.equal(tl[0].hovered, null);
  assert.deepEqual(tl[1].destination, [3200, 3201]);
  assert.ok(tl[1].settings.tiles);
  assert.equal(tl[2].destination, null);
  assert.deepEqual(tl[2].hovered, [3202, 3203]);
  assert.equal(tl[3].settings.tiles, null);
  assert.equal(unpackTile(-1), null);
  assert.equal(unpackTile('1'), null);
});

test('convex hull', () => {
  const h = convexHull([
    [0, 0],
    [2, 0],
    [1, 1],
    [2, 2],
    [0, 2],
  ]);
  assert.equal(h.length, 4);
  assert.ok(!h.some(([x, y]) => x === 1 && y === 1));
});

test('cursor art: gold arrow by default, picked style, weapon icon', () => {
  const gold = cursorSurface(null);
  assert.equal(gold.width, 32);
  // The point is the top-left pixel, drawn.
  assert.ok(gold.data[3] > 0);
  assert.equal(cursorSurface('CUSTOM_IMAGE'), gold);
  assert.notEqual(cursorSurface('TROUT'), gold);
  assert.equal(cursorSurface('DRAGON_SCIMITAR').width, 29);
  const icon = { width: 2, height: 1, pixels: Int32Array.from([0xff0000, 0]) };
  const w = cursorSurface('EQUIPPED_WEAPON', icon);
  assert.equal(w.width, 2);
  assert.deepEqual([...w.data.slice(0, 4)], [255, 0, 0, 255]);
  assert.equal(cursorSurface('EQUIPPED_WEAPON'), gold);
});
