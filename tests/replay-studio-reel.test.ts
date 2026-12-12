import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cropGoal, cropTrack, cropViewOffset, markCorner, markViewBox, onScreen, parseReframe, reelFills, type Crop, type ScreenPoint } from '../src/lib/studio/reel.ts';
import { defaultSubject, subjectChoices } from '../src/lib/studio/subjects.ts';
import { parseSegment } from '../src/lib/studio/sequence.ts';
import type { ReplayEvent } from '../src/lib/studio/events.ts';


test('reels fill tall and square frames unless set to fit; 16:9 always fits', () => {
  assert.equal(reelFills({}, 9 / 16), true);
  assert.equal(reelFills({}, 1), true);
  assert.equal(reelFills({ fit: true }, 9 / 16), false);
  assert.equal(reelFills({}, 16 / 9), false);
});

test('an as-recorded video never crops: a frame about the recording\'s own shape shows the whole client', () => {
  // A tall client recorded about 1:1.1 in a 1:1 frame: shown whole, not cropped.
  assert.equal(reelFills({}, 1, 1.1), false);
  assert.equal(reelFills({}, 9 / 16, 1.1), true);
  assert.equal(reelFills({}, 9 / 16, 16 / 9), true);
  assert.equal(reelFills({}, 1.69, 1.69), false);
});

/** A wide recorded view (16:9) cropped to 9:16. */
const VA = 16 / 9;
const TALL = 9 / 16;
const goal = (player: ScreenPoint, other: ScreenPoint | null = null, r = {}) => cropGoal(VA, TALL, player, other, r);

test('the vertical crop is the player\'s own view at their own zoom, centred on them', () => {
  const c = goal({ x: 0.1, y: -0.1 });
  assert.equal(c.s, 1, 'as tall as what the player saw');
  assert.ok(Math.abs(c.cx - 0.1) < 1e-9);
  assert.equal(c.cy, 0, 'a full-height crop stays level');
  // Zoomed in by hand: smaller, and follows the player down too.
  const close = goal({ x: 0.1, y: -0.1 }, null, { zoom: 2 });
  assert.equal(close.s, 0.5);
  assert.ok(Math.abs(close.cy + 0.1) < 1e-9);
  // Placed right of centre: the crop sits left of them.
  assert.ok(goal({ x: 0, y: 0 }, null, { focusX: 0.2 }).cx < 0);
  // Kept across the recorded picture where it can be: near its edge the crop stops at the edge...
  assert.ok(Math.abs(goal({ x: 1.3, y: 0 }).cx - (VA - TALL)) < 1e-9);
  // ...but a player at the very edge is never left at the crop's own edge.
  const edge = goal({ x: 1.75, y: 0 });
  assert.ok(edge.cx >= VA - TALL);
  assert.ok(Math.abs(1.75 - edge.cx) < edge.s * TALL - 0.1);
});

test('the crop shifts, then widens, to keep in who they fight (or their loot)', () => {
  const me = { x: 0, y: 0 };
  // Close by: the same height, shifted between the two.
  const near = goal(me, { x: 0.4, y: 0 });
  assert.equal(near.s, 1);
  assert.ok(near.cx > 0 && near.cx < 0.4);
  const inside = (c: Crop, p: ScreenPoint) => Math.abs(p.x - c.cx) <= c.s * TALL;
  assert.ok(inside(near, me) && inside(near, { x: 0.4, y: 0 }));
  // Further: wider than the player's view, both in.
  const far = goal(me, { x: 1.2, y: 0 });
  assert.ok(far.s > 1);
  assert.ok(inside(far, me) && inside(far, { x: 1.2, y: 0 }));
  // Too far even at the widest: the player stays in.
  const tooFar = goal(me, { x: 5, y: 0 });
  assert.ok(tooFar.s <= 1.6 + 1e-9);
  assert.ok(inside(tooFar, me));
});

test('the crop holds still while nothing important moves, and never jitters with small steps', () => {
  // Shuffling about the middle (and the recorded camera swaying a little): the crop does not move.
  const sway = cropTrack(0, TALL, (ms) => ({ player: { x: Math.sin(ms / 300) * 0.08, y: 0 }, other: null }), (p, o) => goal(p, o));
  const first = sway(0)!;
  for (let t = 0; t < 4000; t += 100) assert.equal(sway(t)!.cx, first.cx, `still at ${t}`);
  // An NPC standing a little to the side the whole time, the player shuffling: still.
  const fight = cropTrack(0, TALL, (ms) => ({ player: { x: Math.sin(ms / 250) * 0.05, y: 0 }, other: { x: 0.35, y: 0 } }), (p, o) => goal(p, o));
  const f0 = fight(0)!;
  for (let t = 0; t < 4000; t += 100) assert.equal(fight(t)!.cx, f0.cx, `still in the fight at ${t}`);
});

test('the crop eases to a new subject smoothly, cuts on a jump, and gives the same answer however asked', () => {
  // An NPC appears well to the right at 1 s: the crop eases over, in small even steps, and settles on the pair.
  const subjects = (ms: number) => ({ player: { x: 0, y: 0 }, other: ms >= 1000 ? { x: 1.0, y: 0 } : null });
  const track = cropTrack(0, TALL, subjects, (p, o) => goal(p, o));
  assert.equal(track(900)!.cx, 0);
  let last = track(1000)!;
  for (let t = 1033; t < 4000; t += 33) {
    const c = track(t)!;
    assert.ok(Math.abs(c.cx - last.cx) < 0.06, `eased at ${t}`);
    last = c;
  }
  const end = track(5000)!;
  const want = goal({ x: 0, y: 0 }, { x: 1.0, y: 0 });
  assert.ok(Math.abs(end.cx - want.cx) < 0.02 && Math.abs(end.s - want.s) < 0.02, 'settled on the pair');
  // Asked out of order: the same.
  const again = cropTrack(0, TALL, subjects, (p, o) => goal(p, o));
  assert.equal(again(2500)!.cx, track(2500)!.cx);
  // The picture jumps (the camera snapped round): a cut, not a long pan.
  const jump = cropTrack(0, TALL, (ms) => ({ player: { x: ms < 1000 ? -1.5 : 1.5, y: 0 }, other: null }), (p, o) => goal(p, o));
  assert.ok(Math.abs(jump(1040)!.cx - goal({ x: 1.5, y: 0 }).cx) < 1e-9);
});

test('a crop is a window on the recorded camera\'s picture: the whole height at its own zoom, off centre when shifted', () => {
  const whole = cropViewOffset({ cx: 0, cy: 0, s: 1 }, TALL);
  assert.deepEqual(whole, { fullW: 1000 * TALL, fullH: 1000, x: 0, y: 0, w: 1000 * TALL, h: 1000 });
  const right = cropViewOffset({ cx: 0.5, cy: 0, s: 1 }, TALL);
  assert.ok(Math.abs(right.x - 250) < 1e-9 && right.y === 0);
  const wide = cropViewOffset({ cx: 0, cy: 0, s: 1.5 }, TALL);
  assert.ok(wide.y < 0 && wide.h === 1500, 'wider than the view runs past its picture');
});

test('points land on the recorded picture as the game\'s camera sees them', () => {
  const look = { position: { x: 0, y: 10, z: 10 }, forward: { x: 0, y: -Math.SQRT1_2, z: -Math.SQRT1_2 }, fov: 40 };
  const mid = onScreen(look, { x: 0, y: 0, z: 0 })!;
  assert.ok(Math.abs(mid.x) < 1e-9 && Math.abs(mid.y) < 1e-9);
  // East is to the right (looking north and down), up is up.
  assert.ok(onScreen(look, { x: 2, y: 0, z: 0 })!.x > 0);
  assert.ok(onScreen(look, { x: 0, y: 2, z: 0 })!.y > 0);
  assert.equal(onScreen(look, { x: 0, y: 20, z: 20 }), null, 'behind the camera');
});

test('reel settings and the subject are read back from saved segments, clamped', () => {
  assert.deepEqual(parseReframe({ fit: true, zoom: 99, focusX: -3, focusY: 0 }), { fit: true, zoom: 2.5, focusX: -0.35 });
  const seg = parseSegment({ replayId: 1, inMs: 0, outMs: 1000, effects: [], camera: 'pullOut', subject: 'p12', zoom: 1.2 });
  assert.equal(seg?.camera, 'follow', 'a retired shot plays as Follow');
  assert.equal(seg?.subject, 'p12');
  assert.equal(seg?.zoom, 1.2);
  assert.equal(parseSegment({ replayId: 1, inMs: 0, outMs: 1000, effects: [], subject: '<x>' })?.subject, undefined);
});

test('a clip about a teammate going down follows them; your own death or a boss kill keeps you', () => {
  const ev = (at: number, kind: ReplayEvent['kind'], label: string, actor?: string): ReplayEvent => ({ at, tick: 0, kind, label, ...(actor ? { actor } : {}) });
  const events = [ev(500, 'death', 'Teammate Zezima died', 'p7'), ev(900, 'kill', 'Great Olm went down', 'n3'), ev(5000, 'death', 'You died', 'me')];
  assert.equal(defaultSubject(events, 0, 1000), 'p7');
  assert.equal(defaultSubject(events, 0, 6000), 'me');
  assert.equal(defaultSubject(events, 800, 1000), 'me');
  assert.deepEqual(subjectChoices(events), [{ value: 'me', label: 'You' }, { value: 'p7', label: 'Zezima' }, { value: 'n3', label: 'Great Olm' }]);
});

test('the Anvil mark: bottom right, top left beside the player interface, away from the character in a filled reel', () => {
  assert.equal(markCorner({ camera: 'game', hud: false }, 16 / 9), 'br');
  assert.equal(markCorner({ camera: 'game', hud: true }, 16 / 9), 'view');
  assert.equal(markCorner({ camera: 'follow', hud: true }, 16 / 9), 'br');
  // Filled, character centred: bottom right; placed low right: top left, unless the compact interface is there.
  assert.equal(markCorner({ camera: 'game', hud: true }, 9 / 16), 'br');
  assert.equal(markCorner({ camera: 'game', focusX: 0.2, focusY: 0.2 }, 9 / 16), 'tl');
  assert.equal(markCorner({ camera: 'game', focusX: 0.2, focusY: 0.2, compact: true }, 9 / 16), 'bl');
  assert.equal(markCorner({ camera: 'game', fit: true, hud: true }, 9 / 16), 'view');
});

test('the compact interface switch is kept with the segment', () => {
  assert.equal(parseReframe({ compact: true }).compact, true);
  assert.equal(parseReframe({ compact: 'yes' }).compact, undefined);
});

test('film letterboxes only bar wide videos: a tall or square one keeps its whole frame', async () => {
  const { letterboxBar } = await import('../src/lib/studio/draw2d.ts');
  assert.ok(letterboxBar(1920, 1080, 2.39) > 0);
  assert.equal(letterboxBar(1080, 1920, 1.85), 0);
  assert.equal(letterboxBar(1080, 1080, 2.39), 0);
});

test('beside the whole interface the mark goes in the game view, unless the view is the whole window', () => {
  assert.deepEqual(markViewBox({ x: 10, y: 0, w: 1000, h: 650 }, { x: 0, y: 0, w: 1920, h: 1080 }), { x: 10, y: 0, w: 1000, h: 650 });
  assert.equal(markViewBox({ x: 0, y: 0, w: 1900, h: 1070 }, { x: 0, y: 0, w: 1920, h: 1080 }), null);
  // A tall video with the client whole in a band: the frame's corner below it.
  assert.equal(markViewBox({ x: 0, y: 656, w: 1080, h: 608 }, { x: 0, y: 656, w: 1080, h: 608 }, { w: 1080, h: 1920 }), 'corner');
});
