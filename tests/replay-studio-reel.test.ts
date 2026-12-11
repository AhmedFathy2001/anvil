import { test } from 'node:test';
import assert from 'node:assert/strict';

import { followTrack, markCorner, markViewBox, parseReframe, reelFills, reelPose, REEL_ZOOM } from '../src/lib/studio/reel.ts';
import { defaultSubject, subjectChoices } from '../src/lib/studio/subjects.ts';
import { parseSegment } from '../src/lib/studio/sequence.ts';
import type { ReplayEvent } from '../src/lib/studio/events.ts';

const at = (x: number, z = 0) => ({ x, y: 1, z });

test('reels fill tall and square frames unless set to fit; 16:9 always fits', () => {
  assert.equal(reelFills({}, 9 / 16), true);
  assert.equal(reelFills({}, 1), true);
  assert.equal(reelFills({ fit: true }, 9 / 16), false);
  assert.equal(reelFills({}, 16 / 9), false);
});

test('the followed centre stays put inside the dead zone, catches up smoothly, and cuts on a teleport', () => {
  // Shuffling 0.3 tiles back and forth: the centre does not move.
  const shuffle = followTrack(0, (ms) => at(Math.sin(ms / 300) * 0.3), () => null);
  for (let t = 0; t < 3000; t += 100) assert.ok(Math.abs(shuffle(t)!.centre.x) < 0.05, `at ${t}`);
  // Walking 1 tile in 600 ms then a teleport 20 tiles on at 3000.
  const walk = followTrack(0, (ms) => at(ms < 3000 ? ms / 600 : 40), () => null);
  let last = walk(0)!.centre.x;
  for (let t = 33; t < 2990; t += 33) {
    const x = walk(t)!.centre.x;
    assert.ok(x >= last - 1e-9 && x - last < 0.2, `even at ${t}`);
    last = x;
  }
  assert.equal(walk(3020)!.centre.x, 40);
  // Asked out of order, the same answers.
  const again = followTrack(0, (ms) => at(ms < 3000 ? ms / 600 : 40), () => null);
  assert.equal(again(2000)!.centre.x, walk(2000)!.centre.x);
});

test('a reel shot looks the way the player did, centred on them, and widens for who they fight', () => {
  const look = { position: { x: 0, y: 10, z: 10 }, forward: { x: 0, y: -Math.SQRT1_2, z: -Math.SQRT1_2 }, fov: 40 };
  const aim = { x: 0, y: 1, z: 1 };
  const alone = reelPose(look, aim, { centre: aim, spread: 0 }, 9 / 16, {});
  const d = (p: typeof alone) => Math.hypot(p.position.x - p.target.x, p.position.y - p.target.y, p.position.z - p.target.z);
  assert.deepEqual(alone.target, aim);
  assert.ok(Math.abs(d(alone) - (Math.hypot(0, 9, 9) / REEL_ZOOM)) < 0.01);
  const fighting = reelPose(look, aim, { centre: aim, spread: 8 }, 9 / 16, {});
  assert.ok(d(fighting) > d(alone));
  const closer = reelPose(look, aim, { centre: aim, spread: 0 }, 9 / 16, { zoom: 2 });
  assert.ok(d(closer) < d(alone));
  // Placed to the right of centre: the camera's aim moves left.
  assert.ok(reelPose(look, aim, { centre: aim, spread: 0 }, 9 / 16, { focusX: 0.2 }).target.x < aim.x);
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
