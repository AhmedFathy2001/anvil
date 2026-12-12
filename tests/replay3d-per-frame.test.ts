import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildHits, buildShots, hitStart, shotTiming, timeShots } from '../src/lib/replay3d/effects';
import { othersTracks, ownAt } from '../src/lib/replay3d/gameView';
import { hudFrame } from '../src/lib/replay3d/hud/draw';
import { parseScrollLayers, parseScrollSamples, scrollSide } from '../src/lib/replay3d/hud/scroll';
import { hudTimeline, parseMusic, parseSounds, type SideItem } from '../src/lib/replay3d/hud/state';
import { parsePluginSettings } from '../src/lib/replay3d/overlays/parse';
import { BRIGHTNESS_STEPS, paletteAt, paletteCount, snapBrightness } from '../src/lib/replay3d/hud/itemIcon';
import { DEFAULT_LOOK, MAX_DISTANCE, sceneLooks } from '../src/lib/replay3d/sceneLook';

const actor = (key: string, x: number, y: number, ori = 0) => [key, key.startsWith('n') ? 3 : -1, x, y, ori, -1, 808, -1, -1, -1];

test('others between ticks: placed where the client drew them, the simulation where not sampled', () => {
  const frames = [
    [1000, 0, [actor('me', 0, 0), actor('n4', 1000, 2000), actor('p9', 500, 500)], [], [], null, 100],
    [1600, 0, [actor('me', 0, 0), actor('n4', 1240, 2000), actor('p9', 500, 500)], [], [], { af: [[200, [1, 1080, 2000, 512, 819, 3, 0]], [300, [1, 1160, 2000, 512, 819, 4, 0]]] }, 130],
  ];
  const tr = othersTracks(frames, [0, 600]);
  assert.deepEqual([...tr.keys()], ['n4']);
  const n4 = tr.get('n4')!;
  assert.deepEqual(n4.map((s) => [s.t, s.x]), [[0, 1000], [200, 1080], [300, 1160], [600, 1240]]);
  assert.equal(ownAt(n4, 250)!.x, 1120);
  assert.equal(ownAt(n4, 250)!.pose, 819);
  // On to the tick's own spot (taken as drawn), straight; past the last of them, back to the simulation.
  assert.ok(Math.abs(ownAt(n4, 500)!.x - (1160 + (80 * 200) / 300)) < 1e-9);
  assert.equal(ownAt(n4, 700), null);
});

test('others: a stop the client frames missed takes the tick’s own pose, never the walk held on in place', () => {
  // Reel takes 10 samples a tick (the first ~500 ms of it): an NPC that stops later in the tick is next seen
  // on the tick itself, standing (808), and its samples say nothing more until it moves again.
  const walk = (key: string, x: number, y: number) => [key, 3, x, y, 0, -1, 819, -1, -1, -1];
  const frames = [
    [1000, 0, [actor('me', 0, 0), walk('n4', 1000, 2000)], [], [], null, 100],
    [1600, 0, [actor('me', 0, 0), actor('n4', 1128, 2000)], [], [], { af: [[100, [1, 1020, 2000, 0, 819, 1, -1]], [400, [1, 1100, 2000, 0, 819, 4, -1]]] }, 130],
    [2200, 0, [actor('me', 0, 0), actor('n4', 1128, 2000)], [], [], null, 160],
    [2800, 0, [actor('me', 0, 0), actor('n4', 1128, 2000)], [], [], null, 190],
  ];
  const n4 = othersTracks(frames, [0, 600, 1200, 1800]).get('n4')!;
  assert.equal(ownAt(n4, 450)!.pose, 819, 'walking while it moves');
  for (const ms of [700, 1300, 1700]) {
    const o = ownAt(n4, ms)!;
    assert.equal(o.x, 1128);
    assert.equal(o.pose, 808, `standing at ${ms}, as the ticks have it`);
  }
});

test('others: bad indexes, the player and samples far from the tick are dropped', () => {
  const frames = [
    [1000, 0, [actor('me', 0, 0), actor('n4', 1000, 2000)], [], [], null, 100],
    [1600, 0, [actor('me', 0, 0), actor('n4', 1000, 2000)], [], [], { af: [[100, [0, 5, 5, 0, 1, 1, 1], [7, 1, 1, 0, 1, 1, 1], [1, 99999, 2000, 0, 1, 1, 1], [1, 1010, 2000, 0, 1, 1, 'x']], 'junk'] }, 130],
  ];
  assert.equal(othersTracks(frames, [0, 600]).size, 0);
});

test('scroll layers and samples are checked and capped', () => {
  assert.deepEqual(parseScrollLayers([[786444, 10, 20, 100, 50, 0, 30], [9764864 * 300, 0, 0, 5, 5, 0, 0], [1, 0, 0, -5, 5, 0, 0], 'x']), [{ id: 786444, x: 10, y: 20, w: 100, h: 50, sx: 0, sy: 30 }]);
  const s = parseScrollSamples([[100, [786444, 0, 40]], [300, [99, 0, 5]], [200, [786444, 0, 50]]], 600);
  assert.equal(s.length, 2);
  assert.deepEqual([...s[1].scroll.entries()], [[786444, [0, 40]], [99, [0, 5]]]);
  assert.deepEqual(parseScrollSamples([[100, [1, 0, 1]]], 0), []);
});

test('a scrolled layer moves its pieces and cuts them to the layer; others stay', () => {
  const layer = { id: (12 << 16) | 3, x: 10, y: 20, w: 100, h: 50, sx: 0, sy: 30 };
  const inside: SideItem = { k: 'item', x: 20, y: 30, id: 4151, qty: 1 };
  const outside: SideItem = { k: 'item', x: 200, y: 30, id: 995, qty: 5 };
  const box: SideItem = { k: 'box', x: 20, y: 22, w: 10, h: 5, colour: 0, opacity: 0, filled: true };
  const side = new Map([[12, [inside, outside, box]]]);
  const out = scrollSide(side, [layer], new Map([[layer.id, [0, 40] as const]])).get(12)!;
  assert.deepEqual(out[0], { ...inside, y: 20, rows: [20, 70], cols: [10, 110] });
  assert.equal(out[1], outside);
  // The box scrolled wholly above the layer is gone.
  assert.equal(out.length, 2);
  assert.equal(scrollSide(side, [layer], new Map([[layer.id, [0, 30] as const]])), side);
});

test('hudFrame shows the interface scrolled between ticks', () => {
  const ui = { cv: [765, 503, 400, 765, 70], w12: [[2, 20, 30, 4151, 1, 0]], wo: [12], sl: [[(12 << 16) | 3, 10, 20, 100, 50, 0, 30]] };
  const frames = [
    [1000, 0, [], [], [], ui, 100],
    [1600, 0, [], [], [], { sc: [[300, [(12 << 16) | 3, 0, 40]]] }, 130],
  ];
  const tl = hudTimeline(frames);
  assert.equal(tl[0].brightness, 0.7);
  const at = (t: number) => (hudFrame(tl, t).state.side.get(12)![0] as { y: number }).y;
  assert.equal(at(0.2), 30);
  assert.equal(at(0.6), 20);
  assert.equal(hudFrame(tl, 0.6).state, hudFrame(tl, 0.9).state);
});

test('shots and hits use their recorded cycles; older ones keep the estimates', () => {
  const shot = [27, 'me', 'n4', 10, 10, 15, 10, 50, 95, 145, 16, 172, 124, 64];
  assert.deepEqual(shotTiming(shot, 100, 6000), { start: 5900, cycles: 50, arc: { slope: 16, startDistance: 64, startHeight: 172, endHeight: 124 } });
  assert.equal(shotTiming(shot, 1000, 6000), null);
  assert.equal(shotTiming(shot.slice(0, 8), 100, 6000), null);
  const frames = [[1000, 0, [actor('me', 1344, 1344)], [], [shot], null, 100]];
  const shots = buildShots(frames, [6000]);
  assert.equal(shots[0].start, 5900);
  assert.ok(shots[0].timed);
  timeShots(shots, { times: [6000], tracks: new Map(), planes: [0] } as never);
  assert.equal(shots[0].start, 5900);
  // Hits: shown for their type's time before the cycle they go.
  assert.equal(hitStart(['me', 5, 1, 100, 200], 100, 6000, 70 * 20), 6000 + 30 * 20);
  assert.equal(hitStart(['me', 5, 1, 100, 150], 100, 6000, 70 * 20), 6000);
  assert.equal(hitStart(['me', 5, 1], 100, 6000, 1400), 6000);
  assert.equal(hitStart(['me', 5, 1, 100, 99], 100, 6000, 1400), 6000);
  assert.equal(buildHits([[1000, 0, [], [['me', 5, 1, 100, 200]], [], null, 100]], [6000], 1400)[0].start, 6600);
});

test('sounds, music and the GPU plugin are read back checked', () => {
  assert.deepEqual(parseSounds([[2266, 0, 0, -1, -1, 0], [3000, 5, 0, 409600, 409600, 10], [1, 2], [-4, 0, 0, 0, 0, 0]]), [
    { id: 2266, delay: 0, loops: 0, x: -1, y: -1, range: 0 },
    { id: 3000, delay: 5, loops: 0, x: 409600, y: 409600, range: 10 },
  ]);
  assert.equal(parseSounds(Array.from({ length: 500 }, () => [1, 0, 0, -1, -1, 0])).length, 64);
  assert.deepEqual(parseMusic([123, 255, 127, 999, 50]), { track: 123, music: 255, sound: 127, area: 255, master: 50 });
  assert.equal(parseMusic(['x']), null);
  const gpu = parsePluginSettings({ gpu: 'on', 'gpu.drawDistance': '90', 'gpu.fogDepth': '15', 'gpu.antiAliasingMode': 'MSAA_8' }).gpu!;
  assert.equal(gpu.drawDistance, 90);
  assert.equal(gpu.fogDepth, 15);
  assert.equal(gpu.antiAliasing, 'MSAA_8');
  assert.equal(gpu.uiScaling, 'HYBRID');
  assert.equal(parsePluginSettings({ groundMarker: 'on' }).gpu, null);
  const looks = sceneLooks([
    [0, 0, [], [], [], null],
    [600, 0, [], [], [], { rl: { gpu: 'on', 'gpu.drawDistance': '184', 'gpu.fogDepth': '20', 'gpu.anisotropicFilteringLevel': '8', 'gpu.antiAliasingMode': 'MSAA_16' }, cv: [765, 503, 400, 765, 90] }],
  ]);
  assert.equal(looks[0], DEFAULT_LOOK);
  assert.equal(DEFAULT_LOOK.anisotropic, 1, 'the GPU plugin default: mipmaps, no anisotropy');
  assert.deepEqual(looks[1], { distance: MAX_DISTANCE, fog: 20, brightness: 0.9, anisotropic: 8, msaa: 16 });
});

test('brightness snaps to the client steps: a forged recording never builds more than four palettes', () => {
  assert.equal(snapBrightness(0.71), 0.7);
  assert.equal(snapBrightness(5), 0.9);
  assert.equal(snapBrightness(Number.NaN), 0.8);
  assert.equal(snapBrightness('x'), 0.8);
  const seen = new Set<number>();
  for (let i = 0; i < 10_000; i++) {
    const b = 0.4 + i * 0.0000837;
    seen.add(snapBrightness(b));
    paletteAt(b);
  }
  assert.ok(seen.size <= BRIGHTNESS_STEPS.length);
  assert.ok(paletteCount() <= BRIGHTNESS_STEPS.length);
  const tl = hudTimeline(Array.from({ length: 50 }, (_, i) => [i * 600, 0, [], [], [], { cv: [765, 503, 400, 765, 40 + i * 1.6], wo: [] }, i]));
  assert.ok(new Set(tl.map((s) => s.brightness)).size <= BRIGHTNESS_STEPS.length);
});
