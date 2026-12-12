// Run: npx tsx --test tests/replay3d-gamecamera.test.ts (pure maths of the viewer's game camera).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clampDistance,
  DEFAULT_VIEW,
  clampPitch,
  MAX_DISTANCE,
  MAX_PITCH,
  MIN_DISTANCE,
  MIN_PITCH,
  orbitOffset,
  panOffset,
  viewOf,
  WHEEL_MIN_PX,
  wheelStep,
} from '../src/lib/replay3d/three/gameCamera.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('game camera: pitch stays within the client limits (128 to 383 of 2048)', () => {
  near(MIN_PITCH, (128 / 2048) * 2 * Math.PI);
  near(MAX_PITCH, (383 / 2048) * 2 * Math.PI);
  assert.equal(clampPitch(0), MIN_PITCH);
  assert.equal(clampPitch(Math.PI / 2), MAX_PITCH);
  assert.equal(clampPitch(0.7), 0.7);
  assert.equal(clampDistance(0), MIN_DISTANCE);
  assert.equal(clampDistance(1e6), MAX_DISTANCE);
});

test('game camera: yaw 0 sits south of the target (scene +z), above it; viewOf inverts orbitOffset', () => {
  const o = orbitOffset(0, 0.6, 10);
  near(o.x, 0);
  assert.ok(o.z > 0 && o.y > 0);
  near(Math.hypot(o.x, o.y, o.z), 10);
  for (const [yaw, pitch] of [
    [0.3, 0.5],
    [-2, 1.1],
    [3, 0.4],
  ]) {
    const v = viewOf(orbitOffset(yaw, pitch, 7));
    near(v.yaw, yaw);
    near(v.pitch, pitch);
    near(v.distance, 7);
  }
});

test('game camera: panning drags the ground with the pointer', () => {
  // Looking north from the south: dragging right moves the target west (-x), dragging down moves it north (-z).
  const r = panOffset(0, 100, 0, 10, 500, 45);
  assert.ok(r.x < 0);
  near(r.z, 0);
  const d = panOffset(0, 0, 100, 10, 500, 45);
  near(d.x, 0);
  assert.ok(d.z < 0);
  // Turned to look west from the east (yaw π/2), screen right is north: dragging right moves the target south (+z).
  assert.ok(panOffset(Math.PI / 2, 100, 0, 10, 500, 45).z > 0);
});

test('wheel: tiny deltas still zoom a whole step, big ones as sent', () => {
  assert.equal(wheelStep(0), 0);
  assert.equal(wheelStep(3), WHEEL_MIN_PX);
  assert.equal(wheelStep(-4), -WHEEL_MIN_PX);
  assert.equal(wheelStep(-100), -100);
  // A dozen notches of a 100 px wheel go from the default view to the closest.
  let d: number = DEFAULT_VIEW.distance;
  for (let i = 0; i < 12; i++) d = clampDistance(d * Math.exp(wheelStep(-100) * 0.0015));
  assert.equal(d, MIN_DISTANCE);
});

/** A stand-in canvas: records the camera's listeners so a test can send it pointer, wheel and key events. */
function fakeCanvas() {
  const on = new Map<string, ((e: unknown) => void)[]>();
  const el = {
    tabIndex: -1,
    style: {} as Record<string, string>,
    clientHeight: 500,
    addEventListener: (t: string, f: (e: unknown) => void) => on.set(t, [...(on.get(t) ?? []), f]),
    removeEventListener: () => undefined,
    focus: () => undefined,
    setPointerCapture: () => undefined,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  const send = (t: string, e: Record<string, unknown>) => {
    for (const f of on.get(t) ?? []) f({ pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: false, preventDefault: () => undefined, ...e });
  };
  return { el: el as unknown as HTMLElement, send };
}

async function steered() {
  const THREE = await import('three');
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  camera.position.set(0, 5, 10);
  const { GameCamera } = await import('../src/lib/replay3d/three/gameCamera.ts');
  const { el, send } = fakeCanvas();
  let tookOver = 0;
  const cam = new GameCamera(camera, new THREE.Vector3(), el, { onTakeOver: () => tookOver++ });
  cam.recorded = () => ({ position: new THREE.Vector3(0, 5, 10), forward: new THREE.Vector3(0, 0, -1) });
  return { cam, send, took: () => tookOver };
}

test('game camera: a click, or a press that barely moves, never takes the camera from the recording', async () => {
  const { cam, send, took } = await steered();
  send('pointerdown', { clientX: 100, clientY: 100 });
  send('pointerup', { clientX: 100, clientY: 100 });
  assert.equal(cam.free, false);
  // A focus click with a little wobble (under the threshold), then a right-click.
  send('pointerdown', { clientX: 100, clientY: 100 });
  send('pointermove', { clientX: 102, clientY: 101 });
  send('pointerup', { clientX: 102, clientY: 101 });
  send('pointerdown', { clientX: 100, clientY: 100, button: 2 });
  send('pointerup', { clientX: 100, clientY: 100, button: 2 });
  send('dblclick', { clientX: 100, clientY: 100 });
  assert.equal(cam.free, false);
  assert.equal(took(), 0);
  // Moving past the threshold: now it is the viewer's camera, and it turned.
  const yaw = cam.yaw;
  send('pointerdown', { clientX: 100, clientY: 100 });
  send('pointermove', { clientX: 120, clientY: 100 });
  assert.equal(cam.free, true);
  assert.equal(took(), 1);
  assert.notEqual(cam.yaw, yaw);
});

test('game camera: the wheel and the arrow keys take the camera at once', async () => {
  const a = await steered();
  a.send('wheel', { deltaY: -100, deltaMode: 0 });
  assert.equal(a.cam.free, true);
  const b = await steered();
  b.send('keydown', { key: 'ArrowLeft' });
  assert.equal(b.cam.free, true);
  // Other keys do nothing.
  const c = await steered();
  c.send('keydown', { key: 'a' });
  assert.equal(c.cam.free, false);
});
