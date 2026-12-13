'use client';

import { useEffect, useRef } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { PORTRAIT_REFRAME } from '@/lib/spectate/portraitRules';
import { applyCrop, clearCrop, reelCamera } from '@/lib/studio/reelCamera';

/**
 * The portrait phone's game view: the player's own recorded camera exactly, cropped tall round their
 * character (and what they fight), following them as they move (lib/studio/reel, the studio's tall
 * videos use the same crop). `subject`: the actor to keep in frame (the player, or the one the viewer
 * follows). Off while the viewer steers the camera by hand (free camera) or the page says so.
 */
export function usePortraitCrop(scene: ViewerScene | null, on: boolean, subject: string | null = null): void {
  const who = useRef(subject);
  useEffect(() => {
    who.current = subject;
  });
  useEffect(() => {
    if (!scene || !on) return;
    const { renderer } = scene.view;
    const reel = reelCamera(scene.playback, renderer);
    // The crop eases from where it was: its track starts where this scene was when the phone went upright.
    const from = scene.playback.time();
    const hook = () => {
      if (scene.cam.free) {
        clearCrop(renderer.camera);
        return;
      }
      const el = renderer.canvas;
      const aspect = el.clientWidth / Math.max(1, el.clientHeight) || 0.5;
      const c = reel.crop(from, scene.playback.time(), aspect, PORTRAIT_REFRAME, who.current ?? undefined);
      if (!c) return clearCrop(renderer.camera);
      applyCrop(renderer.camera, c.look, c.crop, aspect);
      const f = c.look.forward;
      renderer.controls.target.set(c.look.position.x + f.x * 8, c.look.position.y + f.y * 8, c.look.position.z + f.z * 8);
    };
    renderer.beforeRender.add(hook);
    return () => {
      renderer.beforeRender.delete(hook);
      clearCrop(renderer.camera);
      // The camera's aspect back to the canvas (applyCrop set the crop's).
      const el = renderer.canvas;
      renderer.camera.aspect = el.clientWidth / Math.max(1, el.clientHeight) || renderer.camera.aspect;
      renderer.camera.updateProjectionMatrix();
    };
  }, [scene, on]);
}
