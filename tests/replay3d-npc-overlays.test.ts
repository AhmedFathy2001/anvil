// Run: npx tsx --test tests/replay3d-npc-overlays.test.ts (pure: no database, no cache on disk).
// NPC indicators, Radius Markers, NPC Aggression Timer, Opponent Information, Monster HP and the client's health bars.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  barAlpha,
  barTypeOf,
  barShownSince,
  chargedRatio,
  NPC_BARS,
  barWidths,
  decodeHealthBar,
  healthFromRatio,
  hpHudTimeline,
  interactingAt,
  javaFormat,
  monsterHpLabel,
  monsterHpRule,
  monsterHpTimeline,
  opponentAt,
  opponentHealth,
  STANDARD_BARS,
} from '../src/lib/replay3d/overlays/health.ts';
import { drawOutline, isDying, MAX_OUTLINE_PIXELS, outlinePixels, silhouetteMask, trianglesHull } from '../src/lib/replay3d/overlays/npcs.ts';
import { npcHighlight, parsePluginSettings } from '../src/lib/replay3d/overlays/parse.ts';
import { aggroActive, aggroSegments, instancePoints, radiusStrokes, squareSegments } from '../src/lib/replay3d/overlays/radius.ts';
import { packChunk, type InstanceTemplate } from '../src/lib/replay3d/instance.ts';

/** The shapes the plugin records (`rl`): a player's settings for every plugin this covers, as RuneLite stores them. */
const RL: Record<string, string> = {
  npcindicators: 'on',
  'npcindicators.borderWidth': '2.0',
  'npcindicators.drawMinimapNames': 'false',
  'npcindicators.drawNames': 'false',
  'npcindicators.fillColor': '335609855',
  'npcindicators.highlightHull': 'true',
  'npcindicators.highlightOutline': 'false',
  'npcindicators.ignoreDeadNpcs': 'true',
  'npcindicators.ignorePets': 'true',
  'npcindicators.npcColor': '-16711681',
  'npcindicators.npcToHighlight': 'Jaguar warrior,Ba-Ba,Jal-*,<col=00ffff>Ancestral Glyph</col>,Phantom Muspah',
  'npcindicators.outlineFeather': '2',
  'npcindicators.tagstyle_11778': 'outline',
  'npcindicators.highlightcolor_11778': '-65536',
  opponentinfo: 'on',
  'opponentinfo.hitpointsDisplayStyle': 'BOTH',
  'opponentinfo.showOpponentHealthOverlay': 'true',
  radiusmarkers: 'on',
  'radiusmarkers.borderWidth': '3',
  'radiusmarkers.includeRetreatInteractionRange': 'false',
  'radiusmarkers.includeInteractionRange': 'true',
  'radiusmarkers.markers': JSON.stringify([
    {
      id: 1761505644039,
      name: 'Abyssal Pathfinder',
      visible: true,
      collapsed: false,
      z: 0,
      spawnX: 2070,
      spawnY: 6364,
      spawnColour: '#FF00FFFF',
      spawnVisible: true,
      wanderRadius: 5,
      wanderColour: '#FFFFFF00',
      wanderVisible: false,
      maxRadius: 7,
      maxColour: '#FFFF00FF',
      maxVisible: true,
      aggressionColour: '#FFFF0000',
      aggressionVisible: true,
      retreatInteractionColour: '#FF0000FF',
      retreatInteractionVisible: true,
      npcId: 12220,
      attackRadius: 1,
      attackColour: '#FFFFFFFF',
      attackType: 'MELEE',
      attackVisible: true,
      huntRadius: 1,
      huntColour: '#FFFF7F00',
      huntVisible: false,
      interactionRadius: 1,
      interactionColour: '#FF00C800',
      interactionVisible: true,
    },
    { id: 0, name: 'invalid' },
  ]),
  npcUnaggroArea: 'on',
  'npcUnaggroArea.npcUnaggroShowAreaLines': 'true',
  'npcUnaggroArea.npcUnaggroNames': 'Ankou*',
  'npcUnaggroArea.npcUnaggroAreaColor': '-256',
  'npcUnaggroArea.center1': '3200:3200:0',
  'npcUnaggroArea.center2': '3205:3200:0',
  MonsterHP: 'on',
  'MonsterHP.npcShowAll': 'true',
  'MonsterHP.npcHideFull': 'true',
  'MonsterHP.aboveHPBar': 'false',
  'MonsterHP.npcToShowHp': 'Zebak:n:30,Goblin*',
  'MonsterHP.npcShowAllBlacklist': 'Rat',
  'MonsterHP.fontName': 'roboto',
  'MonsterHP.fontSize': '15',
};

test('settings: every plugin read back from the recorded shapes', () => {
  const s = parsePluginSettings(RL);
  const n = s.npcs!;
  assert.equal(n.border, 2);
  assert.equal(n.feather, 2);
  assert.equal(n.fill, 335609855);
  assert.ok(npcHighlight(n, 1, '<col=00ffff>Ancestral Glyph</col>'));
  assert.equal(npcHighlight(n, 1, 'Ancestral Glyph'), null);
  assert.ok(npcHighlight(n, 1, 'Jal-Xil'));
  assert.deepEqual([...npcHighlight(n, 11778, 'Ba-Ba')!.styles], ['outline']);
  assert.equal(npcHighlight(n, 11778, 'Ba-Ba')!.colour, 0xffff0000);
  assert.deepEqual(s.opponent, { style: 'BOTH', overlay: true });
  const r = s.radius!;
  assert.equal(r.markers.length, 1);
  assert.equal(r.border, 3);
  const m = r.markers[0];
  assert.equal(m.aggression.radius, 8);
  assert.equal(m.retreat.radius, 18);
  assert.equal(m.spawn.colour, 0xff00ffff);
  assert.equal(r.include.interaction, true);
  assert.equal(r.include.retreat, false);
  const a = s.aggro!;
  assert.equal(a.lines, true);
  assert.deepEqual(a.centres, [
    { x: 3200, y: 3200, plane: 0 },
    { x: 3205, y: 3200, plane: 0 },
  ]);
  assert.equal(a.unaggroColour, 0xffffff00);
  const hp = s.monsterHp!;
  assert.equal(hp.showAll, true);
  assert.equal(hp.font, 'roboto');
  assert.equal(hp.names.length, 2);
  assert.equal(hp.names[0].display, 'NUMERIC');
  assert.equal(hp.names[0].threshold, 30);
  // Plugins not switched on stay off; a bad markers list reads as none.
  const off = parsePluginSettings({ npcindicators: 'on', radiusmarkers: 'on', 'radiusmarkers.markers': '{bad' });
  assert.equal(off.opponent, null);
  assert.equal(off.monsterHp, null);
  assert.equal(off.radius!.markers.length, 0);
});

test('dying NPCs: the client rules RuneLite hides them by', () => {
  const attackable = { attack: true, deathExclude: false };
  assert.equal(isDying(3029, attackable, 0, 30), true);
  assert.equal(isDying(3029, attackable, 5, 30), false);
  assert.equal(isDying(3029, attackable, -1, -1), false);
  assert.equal(isDying(3029, { attack: false, deathExclude: false }, 0, 30), false);
  assert.equal(isDying(3029, { attack: true, deathExclude: true }, 0, 30), false);
  // Gargoyles reach 0 without dying; death forms are always dying; Zalcano at 0 whatever its menu.
  assert.equal(isDying(412, attackable, 0, 30), false);
  assert.equal(isDying(413, { attack: false, deathExclude: false }, 30, 30), true);
  assert.equal(isDying(9050, { attack: false, deathExclude: false }, 0, 30), true);
});

test('outline: pixels within the width of the silhouette, the feather fading the outer ones', () => {
  // One model pixel in a 7x7 grid, width 2: a disc of radius 2 around it, the pixel itself left alone.
  const mask = new Uint8Array(49);
  mask[3 * 7 + 3] = 1;
  const px = outlinePixels(mask, 7, 7, 2, 0, 0xffff0000);
  const at = (x: number, y: number) => px[(y * 7 + x) * 4 + 3];
  assert.equal(at(3, 3), 0);
  assert.equal(at(3, 1), 255);
  assert.equal(at(4, 4), 255);
  assert.equal(at(5, 5), 0);
  assert.equal(px[(1 * 7 + 3) * 4], 255);
  // Feather 4 fades the outer ring: the pixel at distance 2 is fainter than the one at 1.
  const soft = outlinePixels(mask, 7, 7, 2, 4, 0xffff0000);
  assert.ok(soft[(1 * 7 + 3) * 4 + 3] < soft[(2 * 7 + 3) * 4 + 3]);
});

test('hostile config: huge widths and areas stay bounded', () => {
  const s = parsePluginSettings({ npcindicators: 'on', 'npcindicators.borderWidth': '1e9', 'npcindicators.outlineFeather': '99', 'npcindicators.npcToHighlight': '*' });
  assert.equal(s.npcs!.border, 50);
  assert.equal(s.npcs!.feather, 4);
  // A width far past the renderer's 50 is cut to 50; a big grid finishes in linear time.
  const mw = 900;
  const mh = 900;
  const mask = new Uint8Array(mw * mh);
  mask[450 * mw + 450] = 1;
  const t0 = performance.now();
  const px = outlinePixels(mask, mw, mh, 1e9, 4, 0xffffffff);
  assert.ok(performance.now() - t0 < 2000);
  assert.equal(px[(450 * mw + 450 + 51) * 4 + 3], 0);
  assert.ok(px[(450 * mw + 450 + 50) * 4 + 3] > 0);
  // An outline over more than the cap is not worked out at all.
  let called = 0;
  const c = { save() {}, restore() {}, drawImage() { called++; } } as unknown as CanvasRenderingContext2D;
  drawOutline(c, Float32Array.from([0, 0, 1e6, 0, 0, 1e6]), 1, 2, 0, 0xffffffff);
  assert.equal(called, 0);
  assert.ok(MAX_OUTLINE_PIXELS <= 1_000_000);
});

test('hull: every projected corner', () => {
  const tris = Float32Array.from([0, 0, 10, 0, 0, 10, 5, 5, 10, 10, 2, 2]);
  assert.deepEqual(trianglesHull(tris), [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]);
  assert.equal(trianglesHull(new Float32Array(0)), null);
});

test('radius markers: the plugin square, its melee corners and draw distance', () => {
  // Radius 0, size 1: the tile itself, four edges.
  const tile = squareSegments(10, 10, 0, 1, false, [10, 10]);
  assert.deepEqual(tile, [
    [10, 10, 11, 10],
    [11, 10, 11, 11],
    [11, 11, 10, 11],
    [10, 11, 10, 10],
  ]);
  // Radius 1 around a 1-tile NPC: a 3x3 square, 12 unit edges.
  const sq = squareSegments(10, 10, 1, 1, false, [10, 10]);
  assert.equal(sq.length, 12);
  // Melee: the corners cut in a tile (the path steps in at each corner).
  const melee = squareSegments(10, 10, 1, 1, true, [10, 10]);
  assert.ok(melee.every(([x0, y0, x1, y1]) => !(x1 === 9 && y1 === 9) && !(x0 === 9 && y0 === 9)));
  assert.ok(melee.some(([x0, y0]) => x0 === 10 && y0 === 10));
  // Far from the player: nothing.
  assert.equal(squareSegments(10, 10, 1, 1, false, [100, 100]).length, 0);
  const s = parsePluginSettings(RL).radius!;
  const strokes = radiusStrokes(s, 0, [2070, 6364], [{ id: 12220, tile: [2072, 6366], plane: 0, size: 2, name: 'Abyssal pathfinder' }], null, () => 2);
  // Aggression, max, spawn at the spawn; interaction and attack around the NPC (retreat is switched off).
  assert.deepEqual(
    strokes.map((x) => x.colour),
    [0xffff0000, 0xffff00ff, 0xff00ffff, 0xff00c800, 0xffffffff],
  );
});

test('instances: a template tile lands where its chunk was copied, turned', () => {
  const chunks = [0, 1, 2, 3].map(() => new Int32Array(169).fill(-1));
  chunks[0][1 * 13 + 2] = packChunk({ plane: 0, chunkX: 3200 >> 3, chunkY: 3208 >> 3, rotation: 1 });
  const t: InstanceTemplate = { baseX: 8000, baseY: 9000, chunks, key: 'k' };
  // (3201, 3210): chunk offset (1, 2) turned once is (2, 6).
  assert.deepEqual(instancePoints(t, 3201, 3210, 0), [[8000 + 8 + 2, 9000 + 16 + 6, 0]]);
  assert.deepEqual(instancePoints(t, 3300, 3300, 0), []);
  assert.deepEqual(instancePoints(null, 1, 2, 0), [[1, 2, 0]]);
});

test('aggression lines: the outline of the safe squares, edges between covered tiles left out', () => {
  const one = aggroSegments([{ x: 100, y: 100, plane: 0 }]);
  assert.equal(one.length, 21 * 4);
  const two = aggroSegments([
    { x: 100, y: 100, plane: 0 },
    { x: 105, y: 100, plane: 0 },
  ]);
  assert.equal(two.length, 26 * 2 + 21 * 2);
  const a = parsePluginSettings(RL).aggro!;
  assert.equal(aggroActive(a, [{ name: 'Ankou', combatLevel: 75 }], 100, false), true);
  assert.equal(aggroActive(a, [{ name: 'Ankou', combatLevel: 40 }], 100, false), false);
  assert.equal(aggroActive(a, [{ name: 'Goblin', combatLevel: 2 }], 100, false), false);
});

test('health bars: the type by scale, widths, the fade', () => {
  // Type 0 as the cache has it: sprites 2176/2177, scale 30, shown 300 cycles, no fade.
  const t0 = decodeHealthBar(Int8Array.from([2, 250, 3, 250, 5, 1, 44, 7, 8, 128, 8, 8, 129, 0]));
  assert.deepEqual(t0, { front: 2176, back: 2177, scale: 30, fadeAt: -1, duration: 300, pad: 0 });
  const t19 = decodeHealthBar(Int8Array.from([11, 1, 24, 5, 1, 44, 7, 8, 136, 8, 8, 137, 14, 100, 0]));
  assert.equal(t19.scale, 100);
  assert.equal(t19.fadeAt, 280);
  assert.equal(STANDARD_BARS[100], 19);
  assert.equal(barTypeOf(100, (id) => (id === 19 ? t19 : null)), t19);
  assert.equal(barTypeOf(37, () => t0), null);
  assert.deepEqual(barWidths(t19, 100, 63, 100), { full: 100, filled: 63, pad: 0 });
  assert.deepEqual(barWidths(null, null, 1, 120), { full: 120, filled: 1, pad: 0 });
  assert.equal(barWidths(null, null, 0, 30).filled, 0);
  assert.equal(barAlpha(t19, 100), 255);
  assert.equal(barAlpha(t19, 290), 128);
  assert.equal(barAlpha(t0, 299), 255);
  assert.equal(barAlpha(t19, null), 255);
});

test('opponent information: hitpoints from the ratio, the labels', () => {
  // A 570 hp Obelisk at 63/120: 297 to 301 hp stand for that ratio; the plugin shows the middle.
  assert.equal(healthFromRatio(63, 120, 570), 299);
  assert.equal(healthFromRatio(0, 30, 50), 0);
  assert.equal(healthFromRatio(30, 30, 10), 10);
  // 52.15 is a little under in binary; 52.25 is exact and goes to the even digit.
  assert.equal(javaFormat(52.15, 1, true), '52.1');
  assert.equal(javaFormat(52.25, 1, true), '52.2');
  assert.equal(javaFormat(52.35, 1, true), '52.4');
  assert.equal(javaFormat(0.5, 2, false), '.50');
  assert.equal(javaFormat(0, 0, false), '0');
  assert.deepEqual(opponentHealth('BOTH', 63, 120, 570), { text: '299/570 (52.5%)', fill: 299 / 570 });
  assert.equal(opponentHealth('HITPOINTS', 63, 120, null).text, '52.5%');
  assert.equal(opponentHealth('PERCENTAGE', 15, 30, 100).text, '50.0%');
  const hits = [
    { key: 'n5', type: 17, start: 0 },
    { key: 'n7', type: 16, start: 1000 },
    { key: 'me', type: 16, start: 1200 },
  ];
  assert.equal(opponentAt(hits, 500), null);
  assert.equal(opponentAt(hits, 2000), 'n7');
  assert.equal(opponentAt(hits, 20000), null);
});

test('boss hud: name and hitpoints from interface 303', () => {
  const f = (ui: unknown) => [0, 0, [], [], [], ui, 0];
  const hud = hpHudTimeline([
    f({ w303: [[1, 226, 27, 212, 19, 494, 0, 1, 1, 1, 'Obelisk'], [1, 221, 44, 222, 21, 494, 0, 1, 1, 1, '297 / 570 (52.1%)']] }),
    f({}),
    f({ w303: [] }),
  ]);
  assert.deepEqual(hud[0], { name: 'Obelisk', hp: 297, max: 570 });
  assert.deepEqual(hud[1], hud[0]);
  assert.equal(hud[2], null);
});

test('monster hp: the plugin memory per NPC, its rules and text', () => {
  const a = (ratio: number, scale: number) => [0, 0, [['n1', 100, 0, 0, 0, -1, -1, -1, ratio, scale]], [], [], null, 0];
  const tl = monsterHpTimeline([a(-1, -1), a(15, 30), a(-1, -1), a(30, 30), a(0, 30)]);
  assert.deepEqual(
    tl.map((m) => m.get('n1')),
    [100, 50, 50, 50, 0],
  );
  const m = parsePluginSettings(RL).monsterHp!;
  assert.equal(monsterHpRule(m, 1, 'Rat'), null);
  assert.deepEqual(monsterHpRule(m, 1, 'Zebak'), { display: 'NUMERIC', threshold: 30 });
  assert.deepEqual(monsterHpRule(m, 1, 'Cow'), { display: 'DEFAULT', threshold: null });
  // Akkha's waiting form is never followed.
  assert.equal(monsterHpRule(m, 11789, 'Akkha'), null);
  assert.equal(monsterHpLabel(m, 100, { display: 'DEFAULT', threshold: null }, 50, null), null);
  const half = monsterHpLabel(m, 50, { display: 'DEFAULT', threshold: null }, 50, null)!;
  assert.equal(half.text, '50');
  // Gradient from green (full) to red (empty): halfway is (127, 127, 0).
  assert.equal(half.colour, 0xff7f7f00);
  assert.equal(monsterHpLabel(m, 0.5, { display: 'DEFAULT', threshold: null }, null, null)!.text, '.50');
  // A numeric rule's threshold is in hitpoints; a boss's own number comes from its hud.
  const zebak = monsterHpLabel(m, 2, { display: 'NUMERIC', threshold: 30 }, 1000, { hp: 20, max: 1000 })!;
  assert.equal(zebak.text, '20');
  assert.equal(zebak.colour, m.lowColour);
  assert.notEqual(monsterHpLabel(m, 20, { display: 'NUMERIC', threshold: 30 }, 1000, null)!.colour, m.lowColour);
});

test('Interact Highlight follows whom our player interacts with (the "me" row\'s 17th element), in its attack colour', () => {
  const me = ['me', -1, 0, 0, 0, -1, 808, -1, -1, -1, null, null, -1, null, null, null, 'n43076'];
  assert.equal(interactingAt([0, 0, [me], [], [], null]), 'n43076');
  assert.equal(interactingAt([0, 0, [me.slice(0, 16)], [], [], null]), null);
  assert.equal(interactingAt(undefined), null);
  const s = parsePluginSettings({ interacthighlight: 'on', 'interacthighlight.npcAttackHighlightColor': '-1862336512', 'interacthighlight.borderWidth': '4' });
  assert.equal(s.interact?.npcInteract, true);
  assert.equal(s.interact?.attack, 0x90ff0000);
  assert.equal(s.interact?.border, 4);
});

test('instancePoints finds what a search of every template chunk found', () => {
  // The search it replaced (WorldPoint.toLocalInstance over all chunks), for comparison.
  const search = (t: InstanceTemplate, x: number, y: number, plane: number) => {
    const out: [number, number, number][] = [];
    for (let z = 0; z < t.chunks.length; z++)
      for (let i = 0; i < t.chunks[z].length; i++) {
        const c = t.chunks[z][i];
        if (c < 0) continue;
        const rot = (c >> 1) & 3;
        const tx = ((c >> 14) & 0x3ff) * 8;
        const ty = ((c >> 3) & 0x7ff) * 8;
        if (((c >> 24) & 3) !== plane || x < tx || x >= tx + 8 || y < ty || y >= ty + 8) continue;
        const bx = t.baseX + Math.floor(i / 13) * 8;
        const by = t.baseY + (i % 13) * 8;
        const lx = x & 7;
        const ly = y & 7;
        const [rx, ry] = rot === 1 ? [ly, 7 - lx] : rot === 2 ? [7 - lx, 7 - ly] : rot === 3 ? [7 - ly, lx] : [lx, ly];
        out.push([bx + rx, by + ry, z]);
      }
    return out;
  };
  let s = 5;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  // Templates copying a few source chunks (some more than once, turned), as raids and bosses do.
  for (let round = 0; round < 40; round++) {
    const sources = Array.from({ length: 4 }, () => [Math.floor(r() * 4), 390 + Math.floor(r() * 4), 1180 + Math.floor(r() * 4)]);
    const chunks = Array.from({ length: 4 }, () =>
      Int32Array.from({ length: 169 }, () => {
        if (r() < 0.6) return -1;
        const [p, cx, cy] = sources[Math.floor(r() * sources.length)];
        return (p << 24) | (cx << 14) | (cy << 3) | (Math.floor(r() * 4) << 1);
      }),
    );
    const t: InstanceTemplate = { baseX: 6400, baseY: 6400, chunks, key: String(round) };
    for (let q = 0; q < 300; q++) {
      const x = 390 * 8 - 4 + Math.floor(r() * 44);
      const y = 1180 * 8 - 4 + Math.floor(r() * 44);
      const plane = Math.floor(r() * 6) - 1;
      assert.deepEqual(instancePoints(t, x, y, plane), search(t, x, y, plane));
    }
  }
});

test('silhouette: the game pixels whose centres the triangles cover, either winding', () => {
  // A 4 x 3 game-pixel box (CSS scale 2) from two triangles wound opposite ways, its corner at grid (1, 1).
  const s = 2;
  const tris = Float32Array.from([2, 2, 10, 2, 10, 8, 2, 2, 2, 8, 10, 8]);
  const mask = silhouetteMask(tris, s, 0, 0, 6, 5);
  const rows = Array.from({ length: 5 }, (_, y) => [...mask.slice(y * 6, y * 6 + 6)].join(''));
  assert.deepEqual(rows, ['000000', '011110', '011110', '011110', '000000']);
  // A sliver with no area draws nothing.
  assert.equal(silhouetteMask(Float32Array.from([0, 0, 4, 4, 8, 8]), 1, 0, 0, 10, 10).reduce((a, b) => a + b, 0), 0);
});

test("health bars: Royal Titans' charging orb is its own bar (brown over orange), filling over the 7 ticks it stands", () => {
  // Type 78 as the cache has it: front 2452 (brown), back 2451 (orange), scale 30.
  const t78 = decodeHealthBar(Int8Array.from([2, 250, 3, 250, 5, 1, 44, 7, 9, 148, 8, 9, 147, 11, 1, 24, 0]));
  assert.deepEqual([t78.front, t78.back, t78.scale], [2452, 2451, 30]);
  const t0 = decodeHealthBar(Int8Array.from([2, 250, 3, 250, 5, 1, 44, 7, 8, 128, 8, 8, 129, 0]));
  const load = (id: number) => (id === 78 ? t78 : id === 0 ? t0 : null);
  assert.equal(barTypeOf(30, load, 14154), t78);
  assert.equal(barTypeOf(30, load, 12596), t0);
  // The recorded ratio is where the charge ends (30/30 every tick); the client fills towards it.
  const charge = NPC_BARS[14154].chargeMs;
  assert.equal(chargedRatio(30, charge, 0), 0);
  assert.equal(chargedRatio(30, charge, 3600), 25);
  assert.equal(chargedRatio(30, charge, 9999), 30);
  assert.equal(chargedRatio(30, undefined, 0), 30);
  // Its first showing: the earliest tick of the current run with a bar.
  const orb = (r: number) => ['n5', 14154, 0, 0, 0, -1, -1, -1, r, 30];
  const frames = [[1000, 0, []], [1600, 0, [orb(30)]], [2200, 0, [orb(30)]], [2800, 0, [orb(30)]]];
  assert.equal(barShownSince(frames, [1000, 1600, 2200, 2800], 'n5', 3), 1600);
  assert.equal(barShownSince(frames, [1000, 1600, 2200, 2800], 'n5', 0), null);
});
