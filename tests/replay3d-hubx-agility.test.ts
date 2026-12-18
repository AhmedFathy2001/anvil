// Agility's redraw (overlays/hubx/agility): its settings, which objects it keeps and in what colour (a shortcut
// green when the player's level reaches it, orange when not, red while a mark of grace lies about), the
// clickbox as RuneLite builds it (faces' bounds grown 5 px, their union cut to the box's hull, outline then
// fill), the map's locs it outlines (three/locShapes), and old tapes.
// Run: npx tsx --test tests/replay3d-hubx-agility.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

// The overlay settings first, as the app loads them (they list the hubx modules).
import { pluginTimeline } from '../src/lib/replay3d/overlays/parse.ts';

import { agility, agilityGatesTimeline, agilitySettings, agilityTicks, agilityTimeline, AGILITY_IDS, kept, obstacleLook, shortcutFor } from '../src/lib/replay3d/overlays/hubx/agility.ts';
import { clickboxMask, clickboxPixels, hullOf, modelClickbox } from '../src/lib/replay3d/overlays/hubx/clickbox.ts';
import { HUBX_PLUGINS } from '../src/lib/replay3d/overlays/hubx/registry.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';
import { overlayRenderer } from '../src/lib/replay3d/overlays/overlayMap.ts';
import { locShapes } from '../src/lib/replay3d/three/locShapes.ts';
import { Model } from '../src/lib/replay3d/rs/model/Model.ts';
import { calculateEntityTag, EntityType } from '../src/lib/replay3d/rs/scene/entity/EntityTag.ts';

const GREEN = 0xff00ff00;
const ORANGE = 0xffffc800;
const RED = 0xffff0000;
const defaults = agilitySettings(new Map());

/** Falador's crumbling wall (level 5, at 2936,3357), the River Lum grapples (level 8, the same id at two places), a course obstacle. */
const FALADOR_WALL = 24222;
const LUM_GRAPPLE = 17068;
const DRAYNOR_ROUGH_WALL = 11404;

test('settings: RuneLite defaults, and its own keys', () => {
  assert.equal(defaults.highlightShortcuts, true);
  assert.equal(defaults.showClickboxes, true);
  assert.equal(defaults.overlayColour, GREEN);
  assert.equal(defaults.markColour, RED);
  const s = agilitySettings(new Map([['agility.highlightShortcuts', 'false'], ['agility.overlayColor', '-16776961']]));
  assert.equal(s.highlightShortcuts, false);
  assert.equal(s.overlayColour, 0xff0000ff);
});

test('shortcuts: the plugin pairs an object with the nearest placed one', () => {
  assert.equal(shortcutFor(FALADOR_WALL, 2936, 3357)?.[0], 5);
  const west = shortcutFor(LUM_GRAPPLE, 3246, 3179);
  const east = shortcutFor(LUM_GRAPPLE, 3257, 3179);
  assert.deepEqual(west?.[1], [3245, 3179, 0]);
  assert.deepEqual(east?.[1], [3258, 3179, 0]);
  assert.equal(shortcutFor(1, 0, 0), null);
  assert.ok(kept(FALADOR_WALL, 2936, 3357));
  assert.ok(kept(DRAYNOR_ROUGH_WALL, 3103, 3279));
  assert.ok(!kept(1, 0, 0));
  assert.ok(AGILITY_IDS.has(FALADOR_WALL) && AGILITY_IDS.has(DRAYNOR_ROUGH_WALL));
});

test('colours: green at or above the level, orange below, red with a mark of grace about, off when switched off', () => {
  assert.deepEqual(obstacleLook(defaults, FALADOR_WALL, 2936, 3357, 5, false), { colour: GREEN, trap: false });
  assert.deepEqual(obstacleLook(defaults, FALADOR_WALL, 2936, 3357, 4, false), { colour: ORANGE, trap: false });
  // The level not known yet: as the plugin starting with it, drawn as usable.
  assert.deepEqual(obstacleLook(defaults, FALADOR_WALL, 2936, 3357, null, false), { colour: GREEN, trap: false });
  assert.deepEqual(obstacleLook(defaults, FALADOR_WALL, 2936, 3357, 99, true), { colour: RED, trap: false });
  assert.equal(obstacleLook({ ...defaults, highlightShortcuts: false }, FALADOR_WALL, 2936, 3357, 99, false), null);
  // Course obstacles: by "Show clickboxes", never orange.
  assert.deepEqual(obstacleLook(defaults, DRAYNOR_ROUGH_WALL, 3103, 3279, 1, false), { colour: GREEN, trap: false });
  assert.equal(obstacleLook({ ...defaults, showClickboxes: false }, DRAYNOR_ROUGH_WALL, 3103, 3279, 99, false), null);
});

test('the boosted Agility level each tick, from the tape', () => {
  const lv = (b: number) => [...Array(16).fill(1), b, ...Array(7).fill(1), ...Array(24).fill(99)];
  const frames = [
    [0, 0, [], [], [], {}],
    [600, 0, [], [], [], { lv: lv(70) }],
    [1200, 0, [], [], [], {}],
    [1800, 0, [], [], [], { lv: lv(73) }],
  ];
  assert.deepEqual(agilityTimeline(frames), [null, 70, 70, 73]);
});

test('clickbox: grown face bounds, their union cut to the hull', () => {
  // Two faces' bounds overlapping, a hull taking the top-left corner off.
  const rects = [0, 0, 10, 10, 5, 5, 20, 12];
  const hull: [number, number][] = [
    [3, 0],
    [30, 0],
    [30, 30],
    [0, 30],
    [0, 3],
  ];
  const m = clickboxMask(rects, hull, 100, 100)!;
  assert.ok(m);
  const at = (x: number, y: number) => m.inside[(y - m.y) * m.w + (x - m.x)];
  assert.equal(at(9, 9), 1);
  assert.equal(at(15, 11), 1);
  assert.equal(at(15, 2), 0, 'outside both faces');
  assert.equal(at(0, 0), 0, 'cut by the hull');
  // The picture: the outline opaque, the fill at a fifth inside, the outline's far edges one pixel out.
  const px = clickboxPixels(m, GREEN, 0x3300ff00);
  const rgba = (x: number, y: number) => [...px.rgba.slice(((y - m.y) * px.w + (x - m.x)) * 4, ((y - m.y) * px.w + (x - m.x)) * 4 + 4)];
  assert.deepEqual(rgba(5, 0), [0, 255, 0, 255], 'top edge');
  assert.deepEqual(rgba(5, 10), [0, 255, 0, 255], 'the bottom edge of the first face, a pixel past its fill');
  assert.deepEqual(rgba(3, 11), [0, 0, 0, 0], 'below the first face, left of the second');
  assert.deepEqual(rgba(4, 5), [0, 255, 0, 0x33], 'inside: the fill');
  assert.deepEqual(rgba(20, 8), [0, 255, 0, 255], 'right edge, a pixel past the fill');
  assert.equal(clickboxMask(rects, hull, 0, 0), null);
});

test('clickbox of a model through a camera', () => {
  const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  cam.position.set(0, 0, 5);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  // A unit square of two triangles facing the camera.
  const verts = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const faces = new Uint32Array([0, 1, 2, 0, 2, 3]);
  const m = modelClickbox(cam, 400, 400, 2, verts, faces, [-0.5, -0.5, 0, 0.5, 0.5, 0])!;
  assert.ok(m);
  // The square fills about 35 game pixels of the 200; its hull is the square itself, so the 5 px growth is cut away.
  assert.ok(m.w > 30 && m.w < 40 && Math.abs(m.x + m.w / 2 - 100) <= 1, JSON.stringify([m.x, m.w]));
  assert.equal(hullOf([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2]]).length, 4);
  // Behind the camera: nothing.
  cam.position.set(0, 0, -5);
  cam.lookAt(0, 0, -10);
  cam.updateMatrixWorld();
  assert.equal(modelClickbox(cam, 400, 400, 2, verts, faces, [-0.5, -0.5, 0, 0.5, 0.5, 0]), null);
});

test('the map locs of the ids asked: place, plane and model in scene units', () => {
  const model = Object.assign(Object.create(Model.prototype) as Model, {
    verticesCount: 3,
    verticesX: new Int32Array([0, 128, 0]),
    verticesY: new Int32Array([0, -64, 0]),
    verticesZ: new Int32Array([0, 0, 128]),
    faceCount: 2,
    indices1: new Int32Array([0, 0]),
    indices2: new Int32Array([1, 1]),
    indices3: new Int32Array([2, 2]),
    faceColors3: new Int32Array([5, -2]),
  });
  const tile = { locs: [{ tag: calculateEntityTag(1, 1, EntityType.LOC, false, FALADOR_WALL), startX: 1, startY: 1, x: 192, y: 192, height: -10, entity: model }] };
  const other = { locs: [{ tag: calculateEntityTag(0, 0, EntityType.LOC, false, 1), startX: 0, startY: 0, x: 64, y: 64, height: 0, entity: model }] };
  const scene = { levels: 1, sizeX: 2, sizeY: 2, tiles: [[[other, null], [null, tile]]] };
  const built = { scene, bounds: { baseX: 2935, baseY: 3356 } } as unknown as Parameters<typeof locShapes>[1];
  const out = locShapes({} as Parameters<typeof locShapes>[0], built, new Set([FALADOR_WALL]));
  assert.equal(out.length, 1);
  const s = out[0];
  assert.deepEqual([s.id, s.tileX, s.tileY, s.plane], [FALADOR_WALL, 2936, 3357, 0]);
  assert.equal(s.x, 2935 * 128 + 192);
  // The hidden face (colour -2) is left out; vertices as the map mesh has them (x / 128, -y / 128, -z / 128).
  assert.equal(s.faces.length, 3);
  assert.deepEqual([...s.verts.slice(0, 6)], [1.5, 10 / 128, -1.5, 2.5, 74 / 128, -1.5]);
});

test('drawn only with Reel recording the group; listed and mapped', () => {
  const tick = (rl: Record<string, string>) => pluginTimeline([[0, 0, [['me', -1, 64, 64]], [], [], { rl }]] as unknown[][])![0].settings.hubx.agility;
  // An older tape: no agility group recorded, nothing drawn though the plugin is on by default.
  assert.equal(tick({ 'runelite.fontType': 'SMALL' }), undefined);
  assert.deepEqual(tick({ 'runelite.fontType': 'SMALL', agility: 'on' }), defaults);
  assert.equal(tick({ 'runelite.fontType': 'SMALL', agility: 'on', 'runelite.agilityplugin': 'false' }), undefined);
  assert.ok(installedOn(new Map(), agility));
  assert.ok(HUBX_PLUGINS.includes(agility));
  assert.equal(overlayRenderer('Agility/AgilityOverlay'), 'agility');
});

// The shortcuts AgilityShortcut.matches gates: the trellis (Garden of Tranquillity), the Darkmeyer rocks (Sins of the
// Father), the Wyrmscraig rocks (varbit 15720), the Vampyrium pillar (15445), the Mausoleum bridge (4441 and 5023 at 2),
// the Weiss fence (its multiloc showing 46817), the Al Kharid window (its second id at one place only).
const TRELLIS = 2149;
const DARKMEYER = 29044;
const WYRMSCRAIG = 62267;
const VAMPYRIUM = 61116;
const MAUSOLEUM = 57715;
const WEISS = 46815;
const WINDOW_EAST = 33348;
/** agq: [garden done, sins done, 15720, 15445, 4441, 5023]. */
const ALL_OPEN = [1, 1, 1, 1, 2, 2];

test('gated shortcuts: kept only with their quest or varbit as the plugin checks it; coloured by level like the rest', () => {
  const none = { gates: null };
  const open = { gates: ALL_OPEN };
  for (const [id, x, y] of [
    [TRELLIS, 3227, 3471],
    [DARKMEYER, 3563, 3380],
    [WYRMSCRAIG, 2551, 2208],
    [VAMPYRIUM, 2571, 7797],
    [MAUSOLEUM, 3504, 3560],
  ]) {
    // An older tape (no agq): left out, as before.
    assert.equal(kept(id, x, y), false, `${id} without gates`);
    assert.equal(kept(id, x, y, none), false);
    assert.ok(kept(id, x, y, open), `${id} open`);
    assert.ok(AGILITY_IDS.has(id));
  }
  // Each gate on its own value.
  assert.equal(kept(TRELLIS, 3227, 3471, { gates: [0, 1, 1, 1, 2, 2] }), false);
  assert.equal(kept(DARKMEYER, 3563, 3380, { gates: [1, 0, 1, 1, 2, 2] }), false);
  assert.equal(kept(WYRMSCRAIG, 2551, 2208, { gates: [1, 1, 0, 1, 2, 2] }), false);
  assert.equal(kept(VAMPYRIUM, 2571, 7797, { gates: [1, 1, 1, 0, 2, 2] }), false);
  assert.equal(kept(MAUSOLEUM, 3504, 3560, { gates: [1, 1, 1, 1, 2, 1] }), false);
  // Level colour as any shortcut: the trellis is 35, the Darkmeyer rocks 86.
  assert.deepEqual(obstacleLook(defaults, TRELLIS, 3227, 3471, 35, false, open), { colour: GREEN, trap: false });
  assert.deepEqual(obstacleLook(defaults, DARKMEYER, 3563, 3380, 85, false, open), { colour: ORANGE, trap: false });
  assert.equal(kept(DARKMEYER, 3563, 3380, none), false);
  // The Weiss fence by its multiloc now; not known: left out.
  assert.equal(kept(WEISS, 2850, 3950, { gates: null, variant: () => 46817 }), true);
  assert.equal(kept(WEISS, 2850, 3950, { gates: null, variant: () => 46816 }), false);
  assert.equal(kept(WEISS, 2850, 3950, { gates: null, variant: () => null }), false);
  // The Al Kharid window: its first id anywhere, its second only at 3295,3158.
  assert.ok(kept(33344, 3293, 3158));
  assert.ok(kept(WINDOW_EAST, 3295, 3158));
  assert.equal(kept(WINDOW_EAST, 3296, 3158), false);
});

test('the gates hold as they stood at the last map load (the plugin matches on spawn)', () => {
  const f = (ui: Record<string, unknown>) => [0, 0, [], [], [], ui];
  const tl = agilityGatesTimeline([
    f({ gsn: [3, 0, 0], agq: [0, 0, 0, 0, 0, 0] }),
    f({ agq: [1, 0, 0, 0, 0, 0] }), // done mid-scene: not until the next load
    f({}),
    f({ gsn: [4, 0, 0] }), // a map load
    f({}),
  ]);
  assert.deepEqual(tl[0], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(tl[2], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(tl[3], [1, 0, 0, 0, 0, 0]);
  assert.deepEqual(tl[4], [1, 0, 0, 0, 0, 0]);
  // None known: null; the first known is held.
  assert.deepEqual(agilityGatesTimeline([f({}), f({ agq: ALL_OPEN })]), [null, ALL_OPEN]);
  assert.deepEqual(agilityTicks([f({ agq: ALL_OPEN })]), [{ level: null, gates: ALL_OPEN }]);
});

test("Port Roberts' stepping stones: skipped while their multiloc shows the dangerous stone; not known, left out", () => {
  assert.equal(obstacleLook(defaults, 63486, 0, 0, 99, false, { gates: null, variant: () => 63485 }), null);
  assert.deepEqual(obstacleLook(defaults, 63486, 0, 0, 99, false, { gates: null, variant: () => 63486 }), { colour: GREEN, trap: false });
  assert.equal(obstacleLook(defaults, 63486, 0, 0, 99, false), null);
});

test("Hallowed Sepulchre: the obstacles and skill statues by their switches; the arrows' and swords' tiles in the projectile colour", () => {
  assert.equal(defaults.sepulchreNpcs, true);
  assert.equal(defaults.sepulchreColour, GREEN);
  const s = agilitySettings(new Map([['agility.highlightSepulchreNpcs', 'false'], ['agility.sepulchreHighlightColor', '-65536'], ['agility.highlightSepulchreSkilling', 'false']]));
  assert.equal(s.sepulchreNpcs, false);
  assert.equal(s.sepulchreColour, RED);
  // HALLOWED_PATH_END_GATE (an obstacle) and HALLOWED_MAGIC_MULTI (a skill challenge statue).
  assert.deepEqual(obstacleLook(defaults, 38460, 0, 0, 1, false), { colour: GREEN, trap: false });
  assert.deepEqual(obstacleLook(defaults, 39533, 0, 0, 1, false), { colour: GREEN, trap: false });
  assert.equal(obstacleLook(s, 39533, 0, 0, 1, false), null);
  assert.equal(obstacleLook({ ...defaults, sepulchreObstacles: false }, 38460, 0, 0, 1, false), null);

  // The arrows and swords (9669 to 9674): their tiles drawn, a 2-wide one over two tiles; others not.
  const cam = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 100);
  cam.position.set(0, 50, 0);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const polys: { colour: string; pts: number[][] }[] = [];
  let pts: number[][] = [];
  const c = new Proxy({} as Record<string, unknown>, {
    get: (o, k) => {
      if (k === 'beginPath') return () => (pts = []);
      if (k === 'moveTo' || k === 'lineTo') return (x: number, y: number) => pts.push([Math.round(x), Math.round(y)]);
      if (k === 'stroke') return () => polys.push({ colour: String(o.strokeStyle), pts });
      if (typeof o[k as string] !== 'undefined') return o[k as string];
      return () => undefined;
    },
    set: (o, k, v) => ((o[k as string] = v), true),
  }) as unknown as CanvasRenderingContext2D;
  const actor = (key: string, npcId: number, x: number, y: number) => ({ key, npcId, x, y, plane: 0, trueTile: null, hpRatio: -1, hpScale: -1, model: () => null });
  const world = {
    worldToScene: (x: number, y: number) => new THREE.Vector3(x / 128, 0, -y / 128),
    inBounds: () => true,
    npc: (id: number) => ({ size: id === 9672 ? 2 : 1 }) as never,
    loc: () => null,
    locShapes: () => [],
  };
  const scene = { c, cam, w: 400, h: 400, scale: 1, tick: 0, ms: 0, cycle: 0, plane: 0, world, frame: {}, look: {}, frames: [] } as never as Parameters<NonNullable<typeof agility.scene>>[0];
  const actors = [actor('me', -1, 64, 64), actor('n1', 9669, 64 + 128, 64), actor('n2', 9672, 512, 512), actor('n3', 1, 64, 64)];
  agility.scene!({ ...scene, actors }, defaults, { level: 99, gates: null });
  assert.equal(polys.length, 2);
  assert.ok(polys.every((p) => p.colour === 'rgba(0,255,0,1)' || /0, ?255, ?0/.test(p.colour)), JSON.stringify(polys.map((p) => p.colour)));
  const span = (p: number[][]) => Math.max(...p.map((q) => q[0])) - Math.min(...p.map((q) => q[0]));
  assert.ok(Math.abs(span(polys[1].pts) - 2 * span(polys[0].pts)) <= 1, JSON.stringify(polys.map((p) => p.pts)));
  polys.length = 0;
  agility.scene!({ ...scene, actors }, { ...defaults, sepulchreNpcs: false }, { level: 99, gates: null });
  assert.equal(polys.length, 0);
});
