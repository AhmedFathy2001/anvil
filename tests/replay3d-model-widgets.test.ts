// Run: npx tsx --test tests/replay3d-model-widgets.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { widgetFrame, widgetView } from '../src/lib/replay3d/hud/modelWidget.ts';
import { hudModelNeeds } from '../src/lib/replay3d/hud/plan.ts';
import { hudTimeline, parseUiItems, type ModelItem } from '../src/lib/replay3d/hud/state.ts';

// As RuneLite reads a dialogue chathead: rotation X 40, Y 0, Z 1882.
const HANS = [5, 46, 427, 32, 32, 2, 3105, 588, 40, 0, 1882, 796];

test('parses an interface model (kind 5)', () => {
  const [it] = parseUiItems([HANS]);
  assert.deepEqual(it, { k: 'model', x: 46, y: 427, w: 32, h: 32, type: 2, id: 3105, anim: 588, rotX: 40, rotY: 0, rotZ: 1882, zoom: 796, since: 0 });
});

test("RuneLite's rotation Z is the client's yaw (yan2d) and Y its roll (zan2d)", () => {
  const [head] = parseUiItems([HANS]) as ModelItem[];
  assert.deepEqual(widgetView(head), { xan2d: 40, yan2d: 1882, zan2d: 0, offsetX2d: 0, offsetY2d: 0 });
  // The raids reward chest's Olm statue stands upright, turned to face out (it lay on its side read as a roll).
  const [olm] = parseUiItems([[5, 212, 117, 125, 130, 1, 32506, -1, 0, 0, 1536, 1500]]) as ModelItem[];
  assert.equal(widgetView(olm).yan2d, 1536);
  assert.equal(widgetView(olm).zan2d, 0);
});

test("leaves out other players' models and unknown types, keeps the player's own head without an id", () => {
  const items = parseUiItems([
    [5, 0, 0, 32, 32, 5, 12, -1, 0, 0, 0, 500],
    [5, 0, 0, 32, 32, 0, 12, -1, 0, 0, 0, 500],
    [5, 0, 0, 32, 32, 3, -1, 588, 0, 0, 0, 500],
  ]);
  assert.equal(items.length, 1);
  assert.equal((items[0] as ModelItem).type, 3);
});

test('keeps forged sizes, turns and zooms sane', () => {
  const [it] = parseUiItems([[5, 0, 0, 100000, 9, 1, 7, -1, 5000, -1, 2048, 1e9]]) as ModelItem[];
  assert.equal(it.w, 192);
  assert.equal(it.rotX, 5000 & 2047);
  assert.equal(it.rotY, 2047);
  assert.equal(it.rotZ, 0);
  assert.equal(it.zoom, 1 << 16);
});

const frame = (actors: unknown[], ui?: unknown) => [0, 0, actors, [], [], ui ?? null];

test("an animation's clock starts when its model shows and carries over while the same one stays up", () => {
  const frames = [
    frame([]),
    frame([], { w231: [HANS] }),
    frame([]),
    // The interface sent again (its text moved on): same head, same animation.
    frame([], { w231: [HANS, [1, 0, 0, 10, 10, 495, 0, 0, 0, 0, 'Hi']] }),
    // A new animation: a new clock.
    frame([], { w231: [[...HANS.slice(0, 7), 589, ...HANS.slice(8)]] }),
  ];
  const tl = hudTimeline(frames);
  const since = (i: number) => (tl[i].side.get(231)!.find((x) => x.k === 'model') as ModelItem).since;
  assert.equal(since(1), 1);
  assert.equal(since(3), 1);
  assert.equal(since(4), 4);
});

test("an npc's chathead by scene index is drawn as that npc's, and the player's look is kept", () => {
  const byIndex = [5, 0, 0, 32, 32, 6, 77, -1, 0, 0, 0, 796];
  const frames = [
    frame([['me', -1, 0, 0, 0, -1, -1, -1, -1, -1, 'me~2'], ['n77', 3105, 0, 0, 0, -1, -1, -1, -1, -1]], { w231: [byIndex] }),
    frame([['me', -1, 0, 0, 0, -1, -1, -1, -1, -1]], { w231: [byIndex] }),
  ];
  const tl = hudTimeline(frames);
  const it = tl[0].side.get(231)![0] as ModelItem;
  assert.equal(it.type, 2);
  assert.equal(it.id, 3105);
  assert.equal(tl[0].meLook, 'me~2');
  assert.equal(tl[1].meLook, 'me');
  // That npc gone: nothing to draw.
  assert.equal(tl[1].side.get(231), undefined);
  assert.deepEqual(hudModelNeeds(frames), { npcIds: [3105], modelIds: [], objIds: [], seqIds: [], playerHead: false });
});

test('lists what interface models need', () => {
  const needs = hudModelNeeds([frame([], { w231: [HANS, [5, 0, 0, 32, 32, 1, 900, -1, 0, 0, 0, 1], [5, 0, 0, 32, 32, 4, 995, -1, 0, 0, 0, 1], [5, 0, 0, 32, 32, 3, -1, 590, 0, 0, 0, 1]] })]);
  assert.deepEqual(needs, { npcIds: [3105], modelIds: [900], objIds: [995], seqIds: [588, 590], playerHead: true });
});

test('interface animations loop from their first frame', () => {
  const t = { lengths: [3, 3], frameStep: -1, maxLoops: 99, looping: false };
  // 30 cycles a tick: frame 0 for the first 4 cycles (it shows one longer), then 1, then again from 0.
  assert.equal(widgetFrame(t, 2, 2), 0);
  assert.equal(widgetFrame(t, 2, 2 + 5 / 30), 1);
  assert.equal(widgetFrame(t, 2, 2 + 8 / 30), 0);
  assert.equal(widgetFrame(undefined, 0, 1), -1);
});

test('keeps at most 8 interface models an interface', () => {
  const many = Array.from({ length: 40 }, (_, i) => [5, i, 0, 32, 32, 1, 100 + i, -1, 0, 0, 0, 796]);
  assert.equal(parseUiItems(many).filter((it) => it.k === 'model').length, 8);
});
