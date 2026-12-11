import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EMPTY_HUD, hudTimeline, MAX_CHANGE_PARTS, MAX_MENU_ENTRIES, parseInteract, parseUiItems, spliceLists as splice, subStates, type SideItem } from '../src/lib/replay3d/hud/state.ts';
import { drawSegments, hudFrame, writesQuantity } from '../src/lib/replay3d/hud/draw.ts';
import { interactRegions, menuRowAt, menuSize, mouseoverText } from '../src/lib/replay3d/hud/interact.ts';

const box = (x: number) => [3, x, 0, 4, 4, 0xff0000, 0, 1];
const frame = (ms: number, ui: Record<string, unknown> | null) => [ms, 0, [], [], [], ui, 0];

test('interface between ticks: a wf change shows from its client frame, not the next tick', () => {
  const frames = [
    frame(1000, { cv: [100, 100], wo: [149], w149: [box(0), box(10), box(20)], sl: [] }),
    // 150 ms after the tick the middle part changed; the tick after holds it too.
    frame(1600, { w149: [box(0), box(11), box(20)], wf: [[150, { w149: [1, 1, [box(11)]] }]] }),
    frame(2200, null),
  ];
  const tl = hudTimeline(frames);
  const xs = (t: number) => hudFrame(tl, t).state.side.get(149)!.map((it) => it.x);
  assert.deepEqual(xs(0.1), [0, 10, 20]);
  assert.deepEqual(xs(0.3), [0, 11, 20]);
  assert.deepEqual(xs(1.2), [0, 11, 20]);
});

test('interface between ticks: an interface closed and another opened on a frame', () => {
  const frames = [
    frame(0, { cv: [100, 100], wo: [161, 149], w161: [box(1)], w149: [box(0)] }),
    frame(600, { w149: [], w387: [box(5)], wo: [161, 387], wf: [[40, { w149: [0, 0, []], w387: [0, 0, [box(5)]], wo: [161, 387] }]] }),
  ];
  const tl = hudTimeline(frames);
  const st = hudFrame(tl, 0.5).state;
  assert.equal(st.side.has(149), false);
  assert.deepEqual(st.side.get(387)!.map((it) => it.x), [5]);
  assert.deepEqual(st.ui!.order, [161, 387]);
});

test('splices keep what the plugin kept and cap what a forged one adds', () => {
  const lists = new Map<string, unknown[]>([['w1', [1, 2, 3, 4]]]);
  const spliceLists = (l: Map<string, unknown[]>, c: Record<string, unknown>) => splice(l, c) as Record<string, unknown>;
  assert.deepEqual(spliceLists(lists, { w1: [1, 2, ['x']] }).w1 as unknown, [1, 'x', 3, 4]);
  // Kept counts larger than the list are clamped.
  assert.deepEqual(spliceLists(lists, { w1: [99, 99, []] }).w1 as unknown, [1, 'x', 3, 4]);
  assert.equal(spliceLists(lists, { w1: 'junk', bad: [0, 0, []] }).w1, undefined);
});

test('menu, mouseover text, selected and dragged items from ix', () => {
  const open = parseInteract([[200, 100], 3, ['Attack', '<col=ffff00>Goblin', 'Walk here', '', 'Cancel', ''], 0, 0])!;
  assert.deepEqual(open.menu, { x: 200, y: 100, entries: [['Attack', '<col=ffff00>Goblin'], ['Walk here', ''], ['Cancel', '']] });
  assert.equal(mouseoverText(open), null);
  const closed = parseInteract([0, 4, ['Attack', 'Goblin'], [600, 300, 4151], [640, 300, 995]])!;
  assert.equal(mouseoverText(closed), 'Attack Goblin<col=ffffff> / 2 more options');
  assert.deepEqual(closed.selected, { x: 600, y: 300, id: 4151 });
  assert.deepEqual(closed.dragged, { x: 640, y: 300, id: 995 });
  assert.equal(mouseoverText(parseInteract([0, 1, ['Cancel', ''], 0, 0])!), null);
  assert.equal(parseInteract('junk'), null);
  // Sized and hovered the client's way.
  const f = { taggedWidth: (s: string) => s.replace(/<[^>]*>/g, '').length * 6 };
  assert.deepEqual(menuSize(f, open.menu!.entries), { w: 'Attack Goblin'.length * 6 + 8, h: 3 * 15 + 22 });
  assert.equal(menuRowAt(open.menu!, 80, 3, 210, 100 + 31 - 5), 0);
  assert.equal(menuRowAt(open.menu!, 80, 3, 210, 100 + 46 - 5), 1);
  assert.equal(menuRowAt(open.menu!, 80, 3, 190, 100 + 31 - 5), -1);
});

test('ix holds across ticks until it changes', () => {
  const frames = [
    frame(0, { cv: [100, 100], wo: [] }),
    frame(600, { ix: [[300, [0, 3, ['Walk here', ''], 0, 0]]] }),
    frame(1200, null),
    frame(1800, null),
  ];
  const tl = hudTimeline(frames);
  assert.equal(hudFrame(tl, 0.2).interact, null);
  assert.equal(hudFrame(tl, 0.6).interact?.top?.[0], 'Walk here');
  assert.equal(hudFrame(tl, 2.5).interact?.top?.[0], 'Walk here');
});

test('a dragged item leaves its slot empty', () => {
  const frames = [
    frame(0, { cv: [100, 100], wo: [149], w149: [[2, 10, 20, 995, 5, 2], [2, 50, 20, 4151, 1, 2]] }),
    frame(600, { ix: [[100, [0, 2, ['Wield', 'Whip'], 0, [50, 20, 4151]]]] }),
  ];
  const st = hudFrame(hudTimeline(frames), 0.5).state;
  assert.deepEqual(st.side.get(149)!.map((it) => (it as { id: number }).id), [995]);
});

test('nested interfaces are drawn where they nest; old recordings draw a whole-canvas veil first', () => {
  const items = (v: unknown[]) => parseUiItems(v);
  const side = new Map<number, SideItem[]>([
    [161, items([box(1), [6, 174], box(2)])],
    [174, items([[3, 0, 0, 100, 100, 0, 102, 1]])],
    [149, items([box(3)])],
  ]);
  const order = (s: Map<number, SideItem[]>) => drawSegments(s, [161, 174, 149], [100, 100]).map((x) => `${x.g}:${x.items.length}`);
  assert.deepEqual(order(side), ['161:1', '174:1', '161:1', '149:1']);
  // The same without the mark: the fade goes under everything.
  side.set(161, items([box(1), box(2)]));
  assert.deepEqual(order(side), ['174:1', '161:2', '149:1']);
});

test("RuneLite's Bank Tags sprites are embedded whole by their negative ids", async () => {
  const { BANK_TAG_SPRITES } = await import('../src/lib/replay3d/hud/bankTagSprites.ts');
  for (const id of [-201, -202, -203, -204, -205]) {
    const s = BANK_TAG_SPRITES[id];
    assert.ok(s, `sprite ${id}`);
    assert.equal(Buffer.from(s.rgba, 'base64').length, s.w * s.h * 4);
  }
});

test('a forged recording can only make each change parse so much, and builds states lazily', () => {
  const lists = new Map<string, unknown[]>();
  const big = Array.from({ length: 4000 }, () => box(0));
  // Lists of 4000 parts (each kept to 3000): past MAX_CHANGE_PARTS in all, the rest of the change is left out.
  const patch = splice(lists, { w1: [0, 0, big], w2: [0, 0, big], w3: [0, 0, big] }) as Record<string, unknown>;
  assert.equal((patch.w1 as unknown[]).length, 3000);
  const kept = ['w1', 'w2', 'w3'].filter((k) => patch[k]).length;
  assert.equal(kept, Math.floor(MAX_CHANGE_PARTS / 3000));
  assert.equal(patch.w3, undefined);
  // More keys than interfaces can be open: the rest ignored.
  const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`w${i}`, [0, 0, [box(0)]]]));
  assert.ok(Object.keys(splice(new Map(), many)).length <= 66);
  // Between-tick states are built when asked for, not when the timeline is.
  const frames = [frame(0, { cv: [100, 100], wo: [1], w1: [box(0)] }), frame(600, { wf: [[10, { w1: [0, 0, [box(3)]] }]] })];
  const tl = hudTimeline(frames);
  assert.ok(tl[0].between);
  assert.equal(subStates(tl[0]).length, 1);
  assert.equal(subStates(tl[0]), subStates(tl[0]));
});

test('menus are capped in entries and never drawn bigger than the canvas', () => {
  const texts = Array.from({ length: 2000 }, (_, i) => (i % 2 ? '' : 'W'.repeat(200)));
  const ix = parseInteract([[0, 0], 1000, texts, 0, 0])!;
  assert.equal(ix.menu!.entries.length, MAX_MENU_ENTRIES);
  const font = { taggedWidth: (t: string) => t.length * 7, drawTagged: () => {} };
  const layout = { assets: { font: () => font, icon: () => undefined, selectedIcon: () => undefined }, world: undefined } as never;
  const state = { ...EMPTY_HUD, ui: { canvas: [100, 80] as const, order: [] } };
  const regions = interactRegions({ state, xp: [], interact: ix }, layout);
  assert.equal(regions.length, 1);
  assert.ok(regions[0].surface.width <= 100 && regions[0].surface.height <= 80);
  // Drawn once per sample.
  assert.equal(interactRegions({ state, xp: [], interact: ix }, layout)[0].surface, regions[0].surface);
});

test('old recordings: a fade over the game view moves between its tick shades instead of holding one', () => {
  const veil = (o: number) => [[3, 0, 0, 100, 100, 0, o, 1]];
  const frames = [frame(0, { cv: [100, 100], wo: [174], w174: veil(255) }), frame(600, { w174: veil(0) }), frame(1200, { w174: [] }), frame(1800, null)];
  const tl = hudTimeline(frames);
  const shade = (t: number) => (hudFrame(tl, t).state.side.get(174)?.[0] as { opacity: number } | undefined)?.opacity;
  assert.equal(shade(0), 255);
  assert.equal(shade(0.5), 128);
  assert.equal(shade(1), 0);
  // Closing counts as clear: it fades back in over the tick.
  assert.equal(shade(1.5), 128);
  assert.equal(shade(2.1), undefined);
});

test('a frame the client drew mid-rebuild (prayer book parts gone for one frame) keeps the parts either side show', () => {
  const full = [box(0), box(10), box(20), box(30), box(40)];
  const frames = [
    frame(0, { cv: [100, 100], wo: [541], w541: full }),
    // Late in the tick the book shows only its filter button; the next tick has it whole again.
    frame(600, { w541: full, wf: [[100, { w541: [0, 0, [box(0), box(10), box(20), box(30), box(41)]] }], [560, { w541: [0, 0, [box(0)]] }]] }),
    frame(1200, null),
  ];
  const tl = hudTimeline(frames);
  const xs = (t: number) => hudFrame(tl, t).state.side.get(541)!.map((it) => it.x);
  assert.deepEqual(xs(0.5), [0, 10, 20, 30, 41]);
  // Held at the frame before, not drawn with one part.
  assert.deepEqual(xs(0.97), [0, 10, 20, 30, 41]);
  // A change that lasts is drawn.
  const kept = hudTimeline([frames[0], frame(600, { w541: [box(0)], wf: [[560, { w541: [0, 0, [box(0)]] }]] }), frame(1200, { w541: [box(0)] })]);
  assert.deepEqual(hudFrame(kept, 0.97).state.side.get(541)!.map((it) => it.x), [0]);
});

test('item numbers: mode 2 writes a non-stacking item held more than once (a storage vial); -1 writes none', () => {
  const no = () => false;
  assert.equal(writesQuantity(2, 4, no), true);
  assert.equal(writesQuantity(2, 1, no), false);
  assert.equal(writesQuantity(2, 1, () => true), true);
  assert.equal(writesQuantity(1, -1, no), false);
  assert.equal(writesQuantity(0, 50, () => true), false);
});

test('the boss bar fades as one: its text takes its box opacity mid-fade', async () => {
  const { layerFaded } = await import('../src/lib/replay3d/hud/state.ts');
  const items = parseUiItems([[3, 219, 26, 226, 40, 1643793, 96, 0], [1, 226, 27, 212, 19, 494, 16750623, 1, 1, 1, 'Kephri']]);
  const t = layerFaded(303, items).find((it) => it.k === 'text')!;
  assert.equal(t.k === 'text' && t.opacity, 96);
  assert.equal(layerFaded(149, items), items);
});

test('a frame drawn mid-rebuild at the tick (the bank tab row gone as an item comes out) keeps the frames either side', () => {
  const tabs = [box(0), box(10), box(20), box(30)];
  const rest = [box(50), box(60)];
  const frames = [
    frame(0, { cv: [100, 100], wo: [12], w12: [...tabs, ...rest] }),
    // 590 ms in, the tab row goes; the tick (600) reads it gone too; 7 ms after the tick it is back.
    frame(600, { w12: rest, wf: [[590, { w12: [0, 2, []] }]] }),
    frame(1200, { wf: [[7, { w12: [0, 2, tabs] }]] }),
    frame(1800, null),
  ];
  const tl = hudTimeline(frames);
  const n = (t: number) => hudFrame(tl, t).state.side.get(12)!.length;
  assert.equal(n(0.5), 6);
  assert.equal(n(0.99), 6, 'the frame before the tick');
  assert.equal(n(1), 6, 'the tick itself');
  assert.equal(n(1.5), 6);
  // Gone for good: drawn gone.
  const kept = hudTimeline([frames[0], frame(600, { w12: rest, wf: [[590, { w12: [0, 2, []] }]] }), frame(1200, null), frame(1800, null)]);
  assert.equal(hudFrame(kept, 0.99).state.side.get(12)!.length, 2);
  assert.equal(hudFrame(kept, 1.5).state.side.get(12)!.length, 2);
});

test('an interface closed for one frame and back as it was stays open (in its place in the drawing order)', () => {
  const frames = [
    frame(0, { cv: [100, 100], wo: [161, 513, 149], w161: [box(0)], w513: [box(5)], w149: [box(9)] }),
    frame(600, { w513: [], wo: [161, 149], wf: [[595, { w513: [0, 0, []], wo: [161, 149] }]] }),
    frame(1200, { wf: [[10, { w513: [0, 0, [box(5)]], wo: [161, 513, 149] }]] }),
    frame(1800, null),
  ];
  const tl = hudTimeline(frames);
  for (const t of [0.995, 1, 1.005]) {
    const st = hudFrame(tl, t).state;
    assert.ok(st.side.has(513), `open at ${t}`);
    assert.deepEqual(st.ui!.order, [161, 513, 149]);
  }
  // Closed for longer than a frame or two: drawn closed.
  const shut = hudTimeline([frames[0], frame(600, { w513: [], wo: [161, 149], wf: [[400, { w513: [0, 0, []], wo: [161, 149] }]] }), frames[2], frames[3]]);
  assert.equal(hudFrame(shut, 0.8).state.side.has(513), false);
});

test('the same frame drawn twice draws the same pixels', async () => {
  const { HudAssets, renderHudRegions } = await import('../src/lib/replay3d/hud/draw.ts');
  const frames = [
    frame(0, { cv: [60, 40], wo: [12, 541], w12: [box(0), box(10)], w541: [box(20)] }),
    frame(600, { w541: [], wf: [[300, { w541: [0, 0, []] }], [590, { w12: [1, 0, []] }]] }),
    frame(1200, { wf: [[8, { w12: [1, 0, [box(10)]] }]] }),
    frame(1800, null),
  ];
  const tl = hudTimeline(frames);
  const assets = new HudAssets({ store: { holds: () => false } } as never);
  const draw = (t: number) => {
    const layout = { width: 60, height: 40, scale: 1, tab: 'inventory' as const, assets, place: { x: 0, y: 0 } };
    return renderHudRegions(hudFrame(tl, t), layout, t).map((r) => `${r.x},${r.y}:${Buffer.from(r.surface.data).toString('base64')}`).join('|');
  };
  for (const t of [0, 0.4, 0.99, 1, 1.01, 1.5]) {
    const first = draw(t);
    // Something else drawn in between (another tick) must not change it either.
    draw(t > 1 ? 0.2 : 1.6);
    assert.equal(draw(t), first, `at ${t}`);
  }
});

test('a dragged item moves with the mouse from where it was picked up', async () => {
  const assets = { font: () => null, icon: () => ({ width: 36, height: 32, pixels: new Int32Array(36 * 32).fill(0xff0000) }), selectedIcon: () => undefined };
  const ix = parseInteract([0, 1, [], 0, [700, 250, 4151]])!;
  const state = { ...EMPTY_HUD, ui: { canvas: [800, 600] as const, order: [] } };
  // Picked up at (710, 260), the mouse now at (750, 300): the item 40 across and down from its slot.
  const world = { map: null, me: null, yaw: 0, dots: [], pointer: { x: 750, y: 300, crosses: [] }, pointerAt: (t: number) => (t === 3.25 ? { x: 710, y: 260 } : null) };
  const [r] = interactRegions({ state, xp: [], interact: ix, interactSince: 3.25 }, { assets, world } as never);
  assert.deepEqual([r.x, r.y], [740, 290]);
  // Not known: held by its middle.
  const [m] = interactRegions({ state, xp: [], interact: ix }, { assets, world } as never);
  assert.deepEqual([m.x, m.y], [750 - 18, 300 - 16]);
});

test('a drag carried into the next tick starts where it began', () => {
  const frames = [
    frame(0, { cv: [100, 100], wo: [149], w149: [[2, 10, 10, 4151, 1]] }),
    frame(600, { ix: [[300, [0, 1, [], 0, [10, 10, 4151]]]] }),
    frame(1200, null),
    frame(1800, null),
  ];
  const tl = hudTimeline(frames);
  assert.equal(hudFrame(tl, 0.7).interactSince, 0.5);
  assert.equal(hudFrame(tl, 1.4).interactSince, 0.5);
});

test('a piece replaced in its place (the prayer orb at 0, then 1 again) is drawn as it changed, never beside the old one', () => {
  const text = (v: string) => [1, 707, 97, 20, 10, 494, 0xffffff, 1, 1, 1, v];
  const drained = (rows: number[]) => [0, 730, 85, 27, 27, 1059, 0, 0, ...rows];
  const one = [text('1'), drained([85, 110, 0, 900])];
  const zero = [text('0'), drained([])];
  const frames = [
    frame(0, { cv: [100, 100], wo: [160], w160: one }),
    // Prayer hits 0 at 300 ms (Redemption) and Prayer enhance brings it back to 1 at 500 ms.
    frame(600, { wf: [[300, { w160: [0, 0, zero] }], [500, { w160: [0, 0, one] }]] }),
    frame(1200, null),
  ];
  const tl = hudTimeline(frames);
  const at = (t: number) => hudFrame(tl, t).state.side.get(160)!;
  const drainedParts = (t: number) => at(t).filter((it) => it.k === 'sprite' && it.sprite === 1059).length;
  const shown = (t: number) => at(t).filter((it) => it.k === 'text').map((it) => it.k === 'text' && it.text);
  assert.deepEqual(shown(0.6), ['0'], 'a change that lasts is drawn, not held back');
  assert.equal(drainedParts(0.6), 1, 'the drained part drawn once, as it changed');
  assert.deepEqual(shown(0.9), ['1']);
  assert.equal(drainedParts(0.9), 1);
});

test('an item held but not yet dragged (newer recordings) leaves its slot and shows faded there', async () => {
  const { HudAssets, renderHudRegions } = await import('../src/lib/replay3d/hud/draw.ts');
  const ix = parseInteract([0, 1, ['Wield', 'Whip'], 0, 0, 1])!;
  assert.equal(ix.held, true);
  assert.equal(parseInteract([0, 1, [], 0, 0])!.held, undefined, 'older recordings: no button');
  const st = hudTimeline([frame(0, { cv: [100, 100], wo: [149], w149: [[2, 10, 10, 4151, 1], [2, 50, 10, 4153, 1]] })])[0];
  const assets = new HudAssets({ store: { holds: () => false } } as never);
  (assets as unknown as { icon: unknown }).icon = () => ({ width: 36, height: 32, pixels: new Int32Array(36 * 32).fill(0xff0000) });
  const world = { map: null, me: null, yaw: 0, dots: [], pointer: { x: 20, y: 20, crosses: [] } };
  const layout = { width: 100, height: 100, scale: 1, tab: 'inventory' as const, assets, place: { x: 0, y: 0 }, world };
  const regions = renderHudRegions({ state: st, xp: [], interact: ix }, layout, 0);
  const faded = regions.find((r) => r.x === 10 && r.y === 10 && r.surface.width === 36);
  assert.ok(faded, 'drawn in its slot');
  assert.equal(faded!.surface.data[3], 128, 'half see-through');
  // Same pixels drawn again.
  const again = renderHudRegions({ state: st, xp: [], interact: ix }, layout, 0);
  assert.deepEqual(again.map((r) => [r.x, r.y, Buffer.from(r.surface.data).toString('base64')]), regions.map((r) => [r.x, r.y, Buffer.from(r.surface.data).toString('base64')]));
});
