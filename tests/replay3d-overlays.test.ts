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

// ── RuneLite's panels, info boxes, mouse tooltips (overlays/panels.ts, tooltip.ts) ──────────────────

import { infoBoxImageSize, infoBoxLayout, placeOverlays, PRIORITY_DEFAULT, PRIORITY_HIGH } from '../src/lib/replay3d/overlays/panels.ts';
import { mouseTooltipText, tooltipBox } from '../src/lib/replay3d/overlays/tooltip.ts';
import { awtColour, parseInfoBoxes, partsBounds, runeLiteLook, TOP_LEFT_CLUSTER, TOP_LEFT_WIDGETS } from '../src/lib/replay3d/overlays/parse.ts';
import { instancePoints } from '../src/lib/replay3d/overlays/radius.ts';

test('ground markers: a template tile lands where its chunk sits in the instance', () => {
  // Chunk (tx 3200, ty 3200) plane 0, unrotated, placed at the instance's first chunk.
  const packed = ((3200 / 8) << 14) | ((3200 / 8) << 3);
  const chunks = [Array.from({ length: 169 }, (_, i) => (i === 0 ? packed : -1)), [], [], []];
  const t = { baseX: 6400, baseY: 6400, chunks };
  assert.deepEqual(instancePoints(t as never, 3203, 3205, 0), [[6403, 6405, 0]]);
  assert.deepEqual(instancePoints(t as never, 3203, 3205, 1), []);
  assert.deepEqual(instancePoints(null, 3203, 3205, 1), [[3203, 3205, 1]]);
});

test('RuneLite look: defaults and the stored places', () => {
  const d = runeLiteLook(new Map());
  assert.equal(d.infoBoxSize, 35);
  assert.equal(d.infoBoxVertical, false);
  assert.equal(d.background, 0x9c463d32);
  const m = runeLiteLook(new Map([
    ['runelite.infoBoxSize', '28'],
    ['runelite.infoBoxVertical', 'true'],
    ['runelite.InfoBoxOverlay_preferredLocation', '100:200'],
    ['runelite.OpponentInfoOverlay_preferredPosition', 'TOP_RIGHT'],
  ]));
  assert.equal(m.infoBoxSize, 28);
  assert.equal(m.infoBoxVertical, true);
  assert.deepEqual(m.places.get('InfoBoxOverlay')?.location, [100, 200]);
  assert.equal(m.places.get('OpponentInfoOverlay')?.position, 'TOP_RIGHT');
});

test('info boxes: parsed as shown, never more than 30, colours from Color.toString', () => {
  assert.equal(awtColour('java.awt.Color[r=255,g=0,b=0]'), 0xffff0000);
  assert.equal(awtColour('null'), 0xffffffff);
  const b = parseInfoBoxes([['Timers.TimerTimer', '1:56', 'java.awt.Color[r=255,g=255,b=255]', '-12345'], ['bad'], ['X', 'old', 'null', 'tooltip', '7']]);
  assert.equal(b.length, 2);
  assert.deepEqual(b[0], { name: 'Timers.TimerTimer', text: '1:56', colour: 0xffffffff, image: '-12345' });
  assert.equal(b[1].image, '7');
  assert.equal(parseInfoBoxes(Array.from({ length: 50 }, () => ['a', '', 'null', '1'])).length, 30);

  // v2 tapes (Reel) name the image by its pixels' sha256.
  const hash = '4493a04c2c71fa5dc35e8e1984ee2e6dc6be62caff8ff2e1eb4fe7a770a9eb54';
  assert.deepEqual(parseInfoBoxes([['NpcAggroAreaPlugin_UncalibratedInfobox', '?', 'java.awt.Color[r=255,g=255,b=255]', hash]]).map((x) => x.image), [hash]);
  assert.equal(parseInfoBoxes([['X', '', 'null', 'ABCDEF' + hash.slice(6)]]).length, 0);
});

test('info box panel: wraps after four, gap 1, the preferred size', () => {
  const h = infoBoxLayout(6, 35, false, null);
  assert.deepEqual(h.at.slice(0, 5), [[0, 0], [36, 0], [72, 0], [108, 0], [0, 36]]);
  assert.equal(h.w, 143);
  assert.equal(h.h, 71);
  const v = infoBoxLayout(5, 35, true, null);
  assert.deepEqual(v.at[4], [36, 0]);
  assert.equal(v.h, 143);
  assert.deepEqual(infoBoxLayout(0, 35, false, null), { at: [], w: 0, h: 0 });
  assert.deepEqual(infoBoxImageSize(20, 30, 35), [20, 30]);
  assert.deepEqual(infoBoxImageSize(70, 35, 35), [35, 17]);
});

test('panels: top left stacks under the raid hud, then opponent, then info boxes', () => {
  assert.deepEqual(partsBounds([[0, 10, 29, 100, 20], [1, 12, 120, 50, 14], [9, 0, 0, 999, 999]]), { x: 10, y: 29, w: 100, h: 105 });
  // The ToB hud (28): its names column is TOP_LEFT, its boss bar (far right) TOP_CENTER and left out.
  const tob = [[0, 4, 27, 34, 34], [1, 4, 62, 34, 34], [0, 4, 97, 34, 34], [0, 4, 132, 34, 34], [0, 4, 167, 34, 34], [3, 142, 25, 379, 16], [1, 144, 27, 375, 12]];
  assert.deepEqual(partsBounds(tob, true), { x: 4, y: 27, w: 34, h: 174 });
  assert.deepEqual(partsBounds(tob), { x: 4, y: 25, w: 517, h: 176 });
  assert.ok(TOP_LEFT_WIDGETS.has(28) && TOP_LEFT_CLUSTER.has(28));
  // The ToB party panel's frame corners poke past its layer, which cuts them (rows 27..133, columns 4..124).
  assert.deepEqual(partsBounds([[0, 4, 27, 120, 106, 297, 100, 1], [0, 20, 113, 88, 32, 989, 0, 1, 27, 133, 4, 124], [0, -10, 43, 32, 74, 988, 0, 1, 27, 133, 4, 124]], true), { x: 4, y: 27, w: 120, h: 106 });
  const vp = { x: 0, y: 0, w: 765, h: 503 };
  const overlays = [
    { name: 'InfoBoxOverlay', position: 'TOP_LEFT' as const, priority: PRIORITY_DEFAULT, w: 71, h: 35 },
    { name: 'OpponentInfoOverlay', position: 'TOP_LEFT' as const, priority: PRIORITY_HIGH, w: 129, h: 38 },
  ];
  const [box, opp] = placeOverlays(vp, [765, 503], true, [{ x: 5, y: 29, w: 120, h: 105 }], overlays, new Map());
  assert.deepEqual(opp, [5, 136]);
  assert.deepEqual(box, [5, 176]);
  // Nothing above: the corner itself; a dragged overlay stays put and moves nothing.
  const [b2, o2] = placeOverlays(vp, [765, 503], true, [], overlays, new Map([['OpponentInfoOverlay', { position: null, location: [300, 40] as [number, number], size: null }]]));
  assert.deepEqual(o2, [300, 40]);
  assert.deepEqual(b2, [5, 20]);
});

test('mouse tooltips: the top entry, not walking or cancelling, kept on the canvas', () => {
  const m = { ui: true, chatbox: true, spellbook: true };
  assert.equal(mouseTooltipText(m, ['Attack', '<col=ffff00>Kephri</col>'], false), 'Attack <col=ffff00>Kephri</col>');
  assert.equal(mouseTooltipText(m, ['Walk here', ''], false), null);
  assert.equal(mouseTooltipText(m, ['Attack', 'Kephri'], true), null);
  assert.equal(mouseTooltipText(null, ['Attack', 'Kephri'], false), null);
  assert.equal(mouseTooltipText(m, ['Move', 'Sliding piece'], false), null);
  assert.deepEqual(tooltipBox(100, 1, 300, 100, [765, 503], false), { x: 300, y: 124, w: 108, h: 20 });
  assert.equal(tooltipBox(100, 1, 700, 100, [765, 503], false).x, 657);
  assert.equal(tooltipBox(100, 1, 300, 100, [765, 503], true).y, 78);
});

import { brighter, regenTimeline } from '../src/lib/replay3d/overlays/regen.ts';

test('regeneration meter: counts from the first point regained, hidden when full', () => {
  const o = (hp: number, spec = 100) => ({ hp, maxHp: 99, prayer: 1, maxPrayer: 1, run: 100, spec });
  const orbs = [o(50), o(50), o(51), o(51), o(51), o(40), o(99), o(98, 80), o(98, 90), o(98, 90)];
  const r = regenTimeline(orbs, orbs.map(() => 0));
  assert.equal(r[1].hp, null);
  assert.equal(r[2].hp, 0);
  assert.equal(r[4].hp, 0.02);
  assert.equal(r[5].hp, 0.03); // a hit doesn't restart the count
  assert.equal(r[6].hp, null); // full
  assert.equal(r[8].spec, 0);
  assert.equal(r[9].spec, 0.02);
  // Rapid Heal halves the wait.
  assert.equal(regenTimeline(orbs, orbs.map(() => 1 << 9))[4].hp, 0.04);
  assert.equal(brighter(0x9b0703), 0xdd0a04);
});
