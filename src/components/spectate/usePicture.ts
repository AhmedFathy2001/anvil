'use client';

import { useEffect, useRef, useState } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { hudPace } from '@/lib/replay3d/hud/draw';
import { faceSorting } from '@/lib/replay3d/three/actorMesh';
import { CANVAS_SAMPLES } from '@/lib/replay3d/three/ReplayRenderer';
import { autoStart, autoStep, brightnessFor, drawTiles, qualityLevel, type AutoState, type PictureSettings, type QualityLevel } from '@/lib/spectate/pictureRules';

/** How often Auto looks at the frame times (the renderer measures them about once a second, ReplayRenderer pacing; each measure is read once). */
const AUTO_EVERY_MS = 500;

export interface PictureState {
  level: QualityLevel;
  auto: AutoState;
  /** Frames a second drawn lately (null before the renderer has measured). */
  fps: number | null;
  /** The player's own draw distance (tiles) as the tape gives it now, for the settings' hints. */
  theirTiles: number;
  /** The height the picture is drawn at now (drawing buffer pixels; null before the first look). */
  drawnHeight: number | null;
}

/**
 * Applies this viewer's picture settings (lib/spectate/pictureRules) to the scene on screen. Only the
 * drawing in this browser changes: the tape, the player and every other viewer are untouched.
 *
 *   draw distance and brightness: set over the player's own each frame (the playback sets theirs from
 *     the tape first; this runs after it, before the draw), the distance capped at what their client
 *     had loaded, never past it;
 *   quality: the renderer's render scale and frame cap, and the GPU plugin's MSAA dropped below Full;
 *     Auto steps down when frames drop and back up when smooth, never mid-fight.
 */
export function usePicture(scene: ViewerScene | null, settings: PictureSettings, device: { phone: boolean }): PictureState {
  const [auto, setAuto] = useState<AutoState>(() =>
    autoStart({
      phone: device.phone,
      memoryGb: typeof navigator === 'undefined' ? null : ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null),
      cores: typeof navigator === 'undefined' ? null : (navigator.hardwareConcurrency ?? null),
    }),
  );
  const [fps, setFps] = useState<number | null>(null);
  const [theirTiles, setTheirTiles] = useState(25);
  const [drawnHeight, setDrawnHeight] = useState<number | null>(null);
  const theirsRef = useRef(25);
  const level = qualityLevel(settings.quality, auto);
  const want = useRef({ settings, level });
  useEffect(() => {
    want.current = { settings, level };
  });

  // Render scale, frame cap and how often see-through faces are sorted: set once per change.
  useEffect(() => {
    if (!scene) return;
    const r = scene.view.renderer;
    r.setRenderScale(level.scale);
    r.setNativeView(level.native);
    r.setBaseSamples(level.baseAa ? CANVAS_SAMPLES : 0);
    r.setMaxFps(level.fps);
    faceSorting.everyMs = level.sortMs;
    hudPace.everyMs = level.hudMs;
    return () => {
      r.setRenderScale(1);
      r.setNativeView(false);
      r.setBaseSamples(CANVAS_SAMPLES);
      r.setMaxFps(0);
      faceSorting.everyMs = 0;
      hudPace.everyMs = 0;
    };
  }, [scene, level.scale, level.native, level.baseAa, level.fps, level.sortMs, level.hudMs]);

  // Draw distance, brightness and MSAA over the player's own, every frame, just before the draw.
  useEffect(() => {
    if (!scene) return;
    const r = scene.view.renderer;
    const c = r.culling;
    // What the tape set (the playback writes the player's own look before each draw); what this wrote last.
    const theirs = { distance: c.distance, brightness: c.brightness ?? 0.8, msaa: c.msaa ?? 0 };
    const wrote = { distance: NaN, brightness: NaN, msaa: NaN };
    const hook = () => {
      if (c.distance !== wrote.distance) theirsRef.current = theirs.distance = c.distance;
      if ((c.brightness ?? 0.8) !== wrote.brightness) theirs.brightness = c.brightness ?? 0.8;
      if ((c.msaa ?? 0) !== wrote.msaa) theirs.msaa = c.msaa ?? 0;
      const { settings: s, level: l } = want.current;
      c.distance = wrote.distance = Math.min(drawTiles(s.draw, theirs.distance), l.reach);
      if (c.fog != null && c.fog > c.distance) c.fog = c.distance;
      c.brightness = wrote.brightness = brightnessFor(s.bright, theirs.brightness);
      c.msaa = wrote.msaa = l.msaa ? Math.min(l.msaaMax, theirs.msaa) : 0;
    };
    r.beforeDraw.add(hook);
    return () => {
      r.beforeDraw.delete(hook);
      // The player's own again until the playback next writes them.
      c.distance = theirs.distance;
      c.brightness = theirs.brightness;
      c.msaa = theirs.msaa;
    };
  }, [scene]);

  // Auto: a look at the frame times now and then.
  useEffect(() => {
    if (!scene) return;
    const r = scene.view.renderer;
    let seen = -1;
    const t = setInterval(() => {
      setTheirTiles(Math.round(theirsRef.current));
      setDrawnHeight(r.renderer.domElement.height || null);
      const p = r.pacing;
      // Only a fresh measure (each check covers about a second, or 45 frames).
      if (!p.meanMs || p.n === seen) return;
      seen = p.n;
      setFps(p.fps);
      if (want.current.settings.quality !== 'auto' || document.hidden) return;
      // Time past the frame cap is what counts as slow (a 30 fps cap makes every frame 33 ms on purpose).
      const ms = Math.max(0, p.meanMs - Math.max(0, p.capMs - 1000 / 60));
      const pb = scene.playback;
      const inFight = !!pb.opponentAt(pb.time());
      setAuto((a) => {
        const n = autoStep(a, ms, inFight, performance.now(), p.workMs || null);
        return n.level === a.level && n.fast === a.fast && n.reason === a.reason && n.hold === a.hold ? a : n;
      });
    }, AUTO_EVERY_MS);
    return () => clearInterval(t);
  }, [scene]);

  return { level, auto, fps, theirTiles, drawnHeight };
}
