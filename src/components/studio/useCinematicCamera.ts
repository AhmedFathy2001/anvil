'use client';

import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { anglesOf, CineRig, forwardOf, type CamKey, type RigInput } from '@/lib/studio/campath';

const FLY_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e']);
const LOOK_RAD_PER_PX = 0.0042;
const WHEEL_TILES = 0.004;

const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

/**
 * The cinematic free camera on a scene: while `on`, mouse and keys over `area` fly a CineRig and the
 * scene's camera follows the rig's smoothed camera (after the viewer's own camera, which it
 * overrides). The viewer's own camera controls get none of that input meanwhile. While `recording`
 * and the replay plays, every frame's camera goes to `onSample` (scene ms, pose).
 */
export function useCinematicCamera(scene: ViewerScene | null, on: boolean, smoothing: number, area: RefObject<HTMLElement | null>, recording: boolean, onSample: (k: CamKey) => void): void {
  const rig = useRef<CineRig | null>(null);
  const live = useRef({ smoothing, recording, onSample });
  useEffect(() => {
    live.current = { smoothing, recording, onSample };
  });

  useEffect(() => {
    const el = area.current;
    if (!scene || !on || !el) return;
    const { renderer } = scene.view;
    const camera = renderer.camera;
    // Start from wherever the camera is now.
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const a = anglesOf(dir);
    const r = new CineRig({ x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: a.yaw, pitch: a.pitch, fov: camera.fov });
    rig.current = r;
    const keys = new Set<string>();
    let fast = false;
    let look = { dyaw: 0, dpitch: 0 };
    let dolly = 0;
    let drag: { id: number; x: number; y: number } | null = null;

    const stop = (e: Event) => e.stopPropagation();
    const down = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 2) return;
      stop(e);
      e.preventDefault();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // A synthetic pointer: moves still arrive over the viewport.
      }
      el.focus?.();
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      stop(e);
      look.dyaw -= (e.clientX - drag.x) * LOOK_RAD_PER_PX;
      look.dpitch -= (e.clientY - drag.y) * LOOK_RAD_PER_PX;
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      stop(e);
      drag = null;
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    const wheel = (e: WheelEvent) => {
      stop(e);
      e.preventDefault();
      dolly -= e.deltaY * WHEEL_TILES;
    };
    const key = (e: KeyboardEvent, isDown: boolean) => {
      if (typingIn(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      fast = e.shiftKey;
      const k = e.key.toLowerCase();
      if (!FLY_KEYS.has(k)) return;
      e.preventDefault();
      e.stopPropagation();
      if (isDown) keys.add(k);
      else keys.delete(k);
    };
    const kd = (e: KeyboardEvent) => key(e, true);
    const ku = (e: KeyboardEvent) => key(e, false);
    const blur = () => keys.clear();
    const opts = { capture: true } as const;
    el.addEventListener('pointerdown', down, opts);
    el.addEventListener('pointermove', move, opts);
    el.addEventListener('pointerup', up, opts);
    el.addEventListener('pointercancel', up, opts);
    el.addEventListener('dblclick', stop, opts);
    el.addEventListener('wheel', wheel, { capture: true, passive: false });
    window.addEventListener('keydown', kd, opts);
    window.addEventListener('keyup', ku, opts);
    window.addEventListener('blur', blur);
    scene.playback.follow(null);

    let last = performance.now();
    const hook = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      r.smoothing = live.current.smoothing;
      const input: RigInput = {
        move: { f: (keys.has('w') ? 1 : 0) - (keys.has('s') ? 1 : 0), r: (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0), u: (keys.has('e') ? 1 : 0) - (keys.has('q') ? 1 : 0) },
        dyaw: look.dyaw,
        dpitch: look.dpitch,
        dolly,
        fast,
      };
      look = { dyaw: 0, dpitch: 0 };
      dolly = 0;
      // The rig keeps the viewer's field of view (it fits the replay's own to the viewport).
      r.aim.fov = camera.fov;
      const c = r.step(input, dt);
      const f = forwardOf(c.yaw, c.pitch);
      camera.position.set(c.x, c.y, c.z);
      camera.lookAt(c.x + f.x, c.y + f.y, c.z + f.z);
      renderer.controls.target.set(c.x + f.x * 8, c.y + f.y * 8, c.z + f.z * 8);
      const L = live.current;
      if (L.recording && scene.playback.playing()) L.onSample({ t: scene.playback.time(), x: c.x, y: c.y, z: c.z, yaw: c.yaw, pitch: c.pitch, fov: camera.fov });
    };
    renderer.beforeRender.add(hook);
    return () => {
      renderer.beforeRender.delete(hook);
      el.removeEventListener('pointerdown', down, opts);
      el.removeEventListener('pointermove', move, opts);
      el.removeEventListener('pointerup', up, opts);
      el.removeEventListener('pointercancel', up, opts);
      el.removeEventListener('dblclick', stop, opts);
      el.removeEventListener('wheel', wheel, opts);
      window.removeEventListener('keydown', kd, opts);
      window.removeEventListener('keyup', ku, opts);
      window.removeEventListener('blur', blur);
      rig.current = null;
    };
  }, [scene, on, area]);
}
