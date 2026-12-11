'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { anglesOf, CineRig, forwardOf, nextFlySpeed, type CamKey, type RigInput, type RigState } from '@/lib/studio/campath';

/** Keys by their place on the keyboard (so the same keys fly on any layout). */
const FORWARD = new Set(['KeyW', 'ArrowUp']);
const BACK = new Set(['KeyS', 'ArrowDown']);
const LEFT = new Set(['KeyA', 'ArrowLeft']);
const RIGHT = new Set(['KeyD', 'ArrowRight']);
const UP = new Set(['KeyE', 'Space']);
const DOWN = new Set(['KeyQ']);
const FLY_CODES = new Set([...FORWARD, ...BACK, ...LEFT, ...RIGHT, ...UP, ...DOWN]);
const LOOK_RAD_PER_PX = 0.0035;

const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

export interface CinematicOptions {
  /** Flying: the keys and the mouse over `area` drive the camera. */
  on: boolean;
  smoothing: number;
  area: RefObject<HTMLElement | null>;
  /** Recording: each frame's camera while the replay plays goes to onSample. */
  recording: boolean;
  /** The replay's playback rate meanwhile (flying is measured in clip time). */
  rate: number;
  onSample: (k: CamKey) => void;
  /** Escape: stop recording, or stop flying. */
  onEscape: () => void;
  /** Enter: a keyframe where the camera is now. */
  onKeyframe: () => void;
  /** Where the camera starts when flying begins (read once then; null: wherever it is). */
  startPose: RefObject<RigState | null>;
}

/**
 * The cinematic free camera on a scene: while `on`, every fly key anywhere on the page (the studio's
 * own shortcuts stand aside meanwhile) and the mouse over `area` fly a CineRig, and the scene's camera
 * follows the rig's smoothed camera (after the viewer's own camera, which it overrides). W A S D or
 * the arrows move along the view, Q and E (or Space) go down and up, a drag looks round, the wheel
 * sets the flying speed, Shift is faster and Alt slower. Returns the flying speed picked.
 */
export function useCinematicCamera(scene: ViewerScene | null, o: CinematicOptions): { speed: number } {
  const [speed, setSpeed] = useState(1);
  const live = useRef({ ...o, speed });
  useEffect(() => {
    live.current = { ...o, speed };
  });
  const { on, area } = o;

  useEffect(() => {
    const el = area.current;
    if (!scene || !on || !el) return;
    const { renderer } = scene.view;
    const camera = renderer.camera;
    // Start from the pose asked for, else wherever the camera is now.
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const a = anglesOf(dir);
    const start = live.current.startPose.current ?? { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: a.yaw, pitch: a.pitch, fov: camera.fov };
    const r = new CineRig(start);
    const keys = new Set<string>();
    const mods = { fast: false, slow: false };
    let look = { dyaw: 0, dpitch: 0 };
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
    const menu = (e: Event) => {
      stop(e);
      e.preventDefault();
    };
    const wheel = (e: WheelEvent) => {
      stop(e);
      e.preventDefault();
      if (e.deltaY) setSpeed((s) => nextFlySpeed(s, e.deltaY < 0 ? 1 : -1));
    };
    const key = (e: KeyboardEvent, isDown: boolean) => {
      if (typingIn(e.target) || (e.target as HTMLElement | null)?.closest?.('[role="dialog"],[data-studio-menu]')) return;
      mods.fast = e.shiftKey;
      mods.slow = e.altKey;
      // Alt alone would open the browser's menu on some systems.
      if (e.key === 'Alt') e.preventDefault();
      if (e.ctrlKey || e.metaKey) return;
      if (isDown && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        live.current.onEscape();
        return;
      }
      if (isDown && e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        live.current.onKeyframe();
        return;
      }
      if (!FLY_CODES.has(e.code)) return;
      e.preventDefault();
      e.stopPropagation();
      if (isDown) keys.add(e.code);
      else keys.delete(e.code);
    };
    const kd = (e: KeyboardEvent) => key(e, true);
    const ku = (e: KeyboardEvent) => key(e, false);
    const blur = () => {
      keys.clear();
      mods.fast = mods.slow = false;
    };
    const opts = { capture: true } as const;
    el.addEventListener('pointerdown', down, opts);
    el.addEventListener('pointermove', move, opts);
    el.addEventListener('pointerup', up, opts);
    el.addEventListener('pointercancel', up, opts);
    el.addEventListener('dblclick', stop, opts);
    el.addEventListener('contextmenu', menu, opts);
    el.addEventListener('wheel', wheel, { capture: true, passive: false });
    window.addEventListener('keydown', kd, opts);
    window.addEventListener('keyup', ku, opts);
    window.addEventListener('blur', blur);
    scene.playback.follow(null);

    const held = (set: Set<string>) => [...set].some((c) => keys.has(c));
    let last = performance.now();
    let lastSampleT = -Infinity;
    const hook = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const L = live.current;
      r.smoothing = L.smoothing;
      const input: RigInput = {
        move: { f: (held(FORWARD) ? 1 : 0) - (held(BACK) ? 1 : 0), r: (held(RIGHT) ? 1 : 0) - (held(LEFT) ? 1 : 0), u: (held(UP) ? 1 : 0) - (held(DOWN) ? 1 : 0) },
        dyaw: look.dyaw,
        dpitch: look.dpitch,
        dolly: 0,
        fast: mods.fast,
        slow: mods.slow,
        speed: L.speed,
        rate: L.recording ? L.rate : 1,
      };
      look = { dyaw: 0, dpitch: 0 };
      // The rig keeps the viewer's field of view (it fits the replay's own to the viewport).
      r.aim.fov = camera.fov;
      const c = r.step(input, dt);
      const f = forwardOf(c.yaw, c.pitch);
      camera.position.set(c.x, c.y, c.z);
      camera.lookAt(c.x + f.x, c.y + f.y, c.z + f.z);
      renderer.controls.target.set(c.x + f.x * 8, c.y + f.y * 8, c.z + f.z * 8);
      if (L.recording && scene.playback.playing()) {
        const t = scene.playback.time();
        if (t !== lastSampleT) L.onSample({ t, x: c.x, y: c.y, z: c.z, yaw: c.yaw, pitch: c.pitch, fov: camera.fov });
        lastSampleT = t;
      }
    };
    renderer.beforeRender.add(hook);
    return () => {
      renderer.beforeRender.delete(hook);
      el.removeEventListener('pointerdown', down, opts);
      el.removeEventListener('pointermove', move, opts);
      el.removeEventListener('pointerup', up, opts);
      el.removeEventListener('pointercancel', up, opts);
      el.removeEventListener('dblclick', stop, opts);
      el.removeEventListener('contextmenu', menu, opts);
      el.removeEventListener('wheel', wheel, opts);
      window.removeEventListener('keydown', kd, opts);
      window.removeEventListener('keyup', ku, opts);
      window.removeEventListener('blur', blur);
    };
  }, [scene, on, area]);

  return { speed };
}
