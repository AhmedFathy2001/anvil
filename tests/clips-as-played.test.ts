// Run: npx tsx --test tests/clips-as-played.test.ts (pure: a clip's default shape, size and camera).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { presetPose } from '../src/lib/replay3d/camera/presets.ts';
import { actorTrack, type TrackFrame } from '../src/lib/replay3d/camera/track.ts';
import type { CameraPose, Vec3 } from '../src/lib/replay3d/camera/types.ts';
import { recordedSize } from '../src/lib/replay3d/export/formats.ts';
import { RENDER_HEIGHT, RENDER_WIDTH } from '../src/lib/clipRenderRules.ts';
import { aspectRatioOf, DEFAULT_ASPECT, parseSequence } from '../src/lib/studio/sequence.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';

const seg = { replayId: 7, inMs: 0, outMs: 5000, effects: [], camera: 'game', hud: true, transition: 'cut', label: 'x' };

test('a new video is as recorded: the recording\'s own shape, not vertical and not 16:9', () => {
  assert.equal(DEFAULT_ASPECT, 'source');
  const none = parseSequence({ title: 't', segments: [seg] });
  assert.ok(none.ok);
  assert.equal(none.ok && none.draft.aspect, 'source', 'saved with no shape: the new default');
  const junk = parseSequence({ title: 't', aspect: '4:3', segments: [seg] });
  assert.equal(junk.ok && junk.draft.aspect, 'source');
});

test('a sequence saved with a shape keeps it', () => {
  for (const a of ['16:9', '9:16', '1:1', 'source'] as const) {
    const p = parseSequence({ title: 't', aspect: a, segments: [seg] });
    assert.equal(p.ok && p.draft.aspect, a);
  }
  // And its segments keep the player's own camera.
  const p = parseSequence({ title: 't', segments: [seg] });
  assert.equal(p.ok && p.draft.segments[0].camera, 'game');
});

test('the shapes\' widths over heights: as recorded follows the recording', () => {
  assert.equal(aspectRatioOf('source', 914 / 539), 914 / 539);
  assert.equal(aspectRatioOf('source', null), 16 / 9, 'until the recording is known');
  assert.equal(aspectRatioOf('9:16', 914 / 539), 9 / 16);
  assert.equal(aspectRatioOf('1:1'), 1);
  assert.equal(aspectRatioOf('16:9', 1.2), 16 / 9);
});

test('a replay video is drawn at the recording\'s own size and shape, scaled down only past the worker\'s budget', () => {
  const budget = RENDER_WIDTH * RENDER_HEIGHT;
  // A stretched-mode client (914 x 539 canvas): its own pixels, even for H.264.
  assert.deepEqual(recordedSize([914, 539], { maxPixels: budget }), { width: 914, height: 540 });
  // The fixed-mode client.
  assert.deepEqual(recordedSize([765, 503], { maxPixels: budget }), { width: 766, height: 504 });
  // A big resizable window: its shape kept, scaled into the budget.
  const big = recordedSize([2560, 1080], { maxPixels: budget });
  assert.ok(big.width * big.height <= budget * 1.01);
  assert.ok(Math.abs(big.width / big.height - 2560 / 1080) < 0.01);
  assert.equal(big.width % 2, 0);
  assert.equal(big.height % 2, 0);
  // Exported from the studio at a quality: the short side is the quality's.
  assert.deepEqual(recordedSize([914, 539], { shortSide: 720 }), { width: 1220, height: 720 });
  assert.deepEqual(recordedSize([914, 539], { shortSide: 1080 }), { width: 1832, height: 1080 });
});

// "Your view" (the Director's default now): exactly the player's recorded camera when the replay has it.
const actor = (key: string, tx: number, ty: number, facing: number): ReplayActor => [key, -1, tx * 128, ty * 128, facing, -1, 808, -1, -1, 0];
const toScene = (x: number, y: number): Vec3 => ({ x: x / 128, y: 0, z: -y / 128 });
const frames: TrackFrame[] = [
  [1000, 0, [actor('me', 10, 10, 1024), actor('n1', 14, 10, 0)]],
  [1600, 0, [actor('me', 11, 10, 1536), actor('n1', 14, 10, 0)]],
];
const base = { actorsAt: actorTrack(frames, toScene), subject: 'me', aspect: 16 / 9, start: 0 };

test('Your view is the player\'s own camera as recorded, and follows them only when the replay has none', () => {
  const eye: CameraPose = { position: { x: 1, y: 2, z: 3 }, target: { x: 4, y: 5, z: 6 }, fov: 33 };
  assert.deepEqual(presetPose('yourView', { ...base, t: 1200, eyeAt: () => eye }), eye);
  assert.deepEqual(presetPose('yourView', { ...base, t: 1200, eyeAt: () => null }), presetPose('follow', { ...base, t: 1200 }));
  assert.deepEqual(presetPose('yourView', { ...base, t: 1200 }), presetPose('follow', { ...base, t: 1200 }));
});
