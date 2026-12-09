// Run: npx tsx --test tests/replay-studio-editor.test.ts (pure: sequence cards, clip fitting, the mouse, zoom easing, the wide shot).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { presetPose } from '../src/lib/replay3d/camera/presets.ts';
import { actorTrack, type TrackFrame } from '../src/lib/replay3d/camera/track.ts';
import type { Vec3 } from '../src/lib/replay3d/camera/types.ts';
import { END_CARD_MS, outputLength, phaseAt, TITLE_CARD_MS } from '../src/lib/replay3d/overlay/timeline.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';
import { zoomAt, ZOOM_EASE_MS, type Effect } from '../src/lib/studio/effects.ts';
import { pointerShown } from '../src/lib/studio/pointer.ts';
import { fitSegments, segmentLengths, sequenceLength, type Segment } from '../src/lib/studio/sequence.ts';

const seg = (replayId: number, inMs: number, outMs: number): Segment => ({
  replayId,
  inMs,
  outMs,
  effects: [],
  look: { grade: 'none', letterbox: 0, vignette: false },
  transition: 'fade',
  camera: 'game',
  hud: true,
  label: '',
});

test('a stitched video has one title card at its start and one end card after its last clip', () => {
  const segments = [seg(1, 0, 4000), seg(2, 1000, 6000), seg(1, 2000, 5000)];
  const body = sequenceLength(segmentLengths(segments));
  const branding = { title: 'Big fight', titleCard: true, endCard: true };
  assert.equal(outputLength(body, branding), body + END_CARD_MS);
  const ends: number[] = [];
  const titles: number[] = [];
  for (let t = 0; t < outputLength(body, branding); t += 50) {
    const ph = phaseAt(t, body, branding);
    if (ph.end > 0) ends.push(t);
    if (ph.title > 0) titles.push(t);
  }
  // The end card only after the whole body, never at a cut between clips (4000, 9000).
  assert.ok(ends.length > 0 && ends.every((t) => t >= body));
  assert.ok(titles.length > 0 && titles.every((t) => t < TITLE_CARD_MS));
});

test('clips added before their replay loaded are trimmed to its real length', () => {
  const list = [seg(1, 0, 12000), seg(2, 0, 5000), seg(1, 11800, 12000)];
  const fitted = fitSegments(list, (id) => (id === 1 ? 7000 : undefined));
  assert.equal(fitted[0].outMs, 7000);
  assert.equal(fitted[0].inMs, 0);
  // Unknown replay: untouched (same object).
  assert.equal(fitted[1], list[1]);
  // A clip wholly past the end keeps at least a tick inside the replay.
  assert.equal(fitted[2].outMs, 7000);
  assert.equal(fitted[2].inMs, 6400);
});

test('the recorded mouse only shows on the player’s own, unsteered, un-zoomed view', () => {
  const base = { mouse: true, camera: 'game' as const, recorded: true, free: false, zoom: 1 };
  assert.equal(pointerShown(base), true);
  assert.equal(pointerShown({ ...base, mouse: false }), false);
  assert.equal(pointerShown({ ...base, camera: 'wide' }), false);
  assert.equal(pointerShown({ ...base, camera: 'follow' }), false);
  assert.equal(pointerShown({ ...base, free: true }), false);
  assert.equal(pointerShown({ ...base, recorded: false }), false);
  assert.equal(pointerShown({ ...base, zoom: 1.4 }), false);
});

test('punch-ins ease in and out, and the focus glides from one to the next', () => {
  const effects: Effect[] = [
    { id: 'a', kind: 'zoom', from: 0, to: 3000, scale: 2, x: 0.2, y: 0.5 },
    { id: 'b', kind: 'zoom', from: 2500, to: 6000, scale: 2, x: 0.8, y: 0.5 },
  ];
  // Eases: no step bigger than a small fraction of the change between nearby moments.
  let prev = zoomAt(effects, 0);
  for (let s = 10; s <= 6000; s += 10) {
    const z = zoomAt(effects, s);
    assert.ok(Math.abs(z.scale - prev.scale) < 0.06, `scale jumps at ${s}`);
    if (prev.scale > 1.001 && z.scale > 1.001) assert.ok(Math.abs(z.x - prev.x) < 0.05, `focus jumps at ${s}: ${prev.x} -> ${z.x}`);
    prev = z;
  }
  assert.ok(zoomAt(effects, ZOOM_EASE_MS / 2).scale < 2);
  assert.equal(zoomAt(effects, 1500).scale, 2);
});

const actor = (key: string, tx: number, ty: number): ReplayActor => [key, -1, tx * 128, ty * 128, 1536, -1, 808, -1, -1, 0];
const toScene = (x: number, y: number): Vec3 => ({ x: x / 128, y: 0, z: -y / 128 });

test('the wide shot holds the people near you, not someone at the far edge of the map', () => {
  const near: TrackFrame[] = [
    [1000, 0, [actor('me', 10, 10), actor('n1', 13, 10)]],
    [1600, 0, [actor('me', 10, 10), actor('n1', 13, 10)]],
  ];
  const far: TrackFrame[] = near.map(([t, p, list]) => [t, p, [...list, actor('n2', 70, 70)]] as TrackFrame);
  const ctx = (frames: TrackFrame[]) => ({ actorsAt: actorTrack(frames, toScene), subject: 'me', aspect: 16 / 9, t: 600, start: 0 });
  const a = presetPose('wide', ctx(near));
  const b = presetPose('wide', ctx(far));
  // The distant NPC moves neither the aim nor the distance.
  assert.ok(Math.abs(a.target.x - b.target.x) < 1e-6 && Math.abs(a.target.z - b.target.z) < 1e-6);
  const dist = (p: typeof a) => Math.hypot(p.position.x - p.target.x, p.position.y - p.target.y, p.position.z - p.target.z);
  assert.ok(Math.abs(dist(a) - dist(b)) < 1e-6);
  assert.ok(dist(b) <= 30 + 1e-6);
});
