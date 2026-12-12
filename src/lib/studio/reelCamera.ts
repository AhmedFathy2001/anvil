/**
 * Vertical framing on a loaded replay (reel.ts): the player's recorded camera at a moment, where their
 * character and the one they fight (or that one's loot) land on its picture, and the crop for each
 * segment start, kept per playback so the preview and the export of a segment share one track. Client
 * only (the renderer's scene units).
 */
import * as THREE from 'three';

import { cameraDistance, clientCamera, clientFrame, clientSize, FOCAL_HEIGHT, gameViews, viewFov, viewportIn, type Playback, type RecordedEye, type Replay3D } from '@/lib/replay3d';
import type { Vec3 } from '@/lib/replay3d/camera';
import type { ReplayRenderer } from '@/lib/replay3d/three/ReplayRenderer';

import { cropGoal, cropTrack, cropViewOffset, onScreen, type Crop, type RecordedLook, type Reframe, type ScreenPoint } from './reel';

/** The recording player's key among the actors. */
const ME = 'me';
/** How far (tiles) the one they fight may be and still be kept in the crop with them. */
const PAIR_REACH = 12;
/** After the one they fought goes down, its spot (where the loot lands) is kept in for this long (ms). */
const LOOT_HOLD_MS = 4_800;
const TICK_MS = 600;

export interface ReelCamera {
  /** The player's own recorded camera at `ms`, and the crop of its picture for a segment starting at `inMs` in a frame of shape `aspect`; null without a character to frame. */
  crop(inMs: number, ms: number, aspect: number, r: Reframe, subject?: string): { look: RecordedLook; crop: Crop } | null;
  /** The player's own recorded camera at `ms` (where clicks were cast from), or null without a character. */
  eyeAt(ms: number): RecordedEye | null;
}

/**
 * Puts `camera` where the player's was (`look`) and narrows it to `crop` of the picture, for a frame of
 * shape `aspect`. Undo with clearViewOffset (the next "as recorded" frame does, see applyRecordedLook).
 */
export function applyCrop(camera: THREE.PerspectiveCamera, look: RecordedLook, crop: Crop, aspect: number): void {
  camera.position.set(look.position.x, look.position.y, look.position.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(look.position.x + look.forward.x, look.position.y + look.forward.y, look.position.z + look.forward.z);
  camera.fov = look.fov;
  camera.aspect = aspect;
  const o = cropViewOffset(crop, aspect);
  camera.setViewOffset(o.fullW, o.fullH, o.x, o.y, o.w, o.h);
  camera.updateProjectionMatrix();
}

/** A camera cropped by applyCrop back to its whole picture. */
export function clearCrop(camera: THREE.PerspectiveCamera): void {
  if (camera.view?.enabled) camera.clearViewOffset();
}

export function reelCamera(playback: Playback, renderer: ReplayRenderer): ReelCamera {
  const aimOf = (key: string | null, ms: number): Vec3 | null => {
    if (!key) return null;
    const a = playback.actorAt(key, ms);
    return a ? { x: a.pos.x, y: a.pos.y + FOCAL_HEIGHT / 128, z: a.pos.z } : null;
  };
  // Someone else's fight is not known from hits: the nearest NPC close by.
  const nearestNpc = (key: string, ms: number): string | null => {
    const me = playback.actorAt(key, ms);
    if (!me) return null;
    let best: string | null = null;
    let d = 6;
    for (const a of playback.actorsAt(ms)) {
      if (a.key[0] !== 'n') continue;
      const e = Math.hypot(a.pos.x - me.pos.x, a.pos.z - me.pos.z);
      if (e < d) {
        d = e;
        best = a.key;
      }
    }
    return best;
  };
  const look = (ms: number, aim: Vec3): RecordedLook => {
    const v = playback.gameView(ms);
    const c = clientCamera(v, { x: 0, y: 0, h: 0 });
    // Scene axes: x east, y up, z south (client h is down +, y north).
    const forward = { x: c.forward.x, y: -c.forward.h, z: -c.forward.y };
    const position =
      v.camX != null
        ? (({ x, y, z }) => ({ x, y, z }))(renderer.clientToScene(v.camX, v.camY!, v.camZ!))
        : { x: aim.x - (forward.x * cameraDistance(v.pitch)) / 128, y: aim.y - (forward.y * cameraDistance(v.pitch)) / 128, z: aim.z - (forward.z * cameraDistance(v.pitch)) / 128 };
    return { position, forward, fov: viewFov(v) };
  };
  /** The recorded view's own shape at `ms` (its game view; the whole canvas in resizable mode). */
  const viewAspect = (ms: number): number => {
    const v = playback.gameView(ms);
    return v.width > 0 && v.height > 0 ? v.width / v.height : 16 / 9;
  };
  /**
   * Who else the crop keeps in: the one the subject fights (within reach), else for a little while
   * after it went down the spot it fell on, where its loot lands.
   */
  const otherOf = (subject: string, ms: number, at: Vec3): Vec3 | null => {
    const fought = (t: number) => (subject === ME ? playback.opponentAt(t) : nearestNpc(subject, t));
    const near = (p: Vec3 | null) => (p && Math.hypot(p.x - at.x, p.z - at.z) <= PAIR_REACH ? p : null);
    const now = near(aimOf(fought(ms), ms));
    if (now) return now;
    for (let back = TICK_MS; back <= LOOT_HOLD_MS; back += TICK_MS) {
      const key = fought(ms - back);
      if (!key) continue;
      // Still standing (they only stopped fighting): not loot.
      if (playback.actorAt(key, ms)) return null;
      // Its last spot: the latest tick it was still there.
      for (let t = ms - TICK_MS; t >= ms - back; t -= TICK_MS) {
        const p = aimOf(key, t);
        if (p) return near({ x: p.x, y: p.y - FOCAL_HEIGHT / 128, z: p.z });
      }
      return near(aimOf(key, ms - back));
    }
    return null;
  };
  const tracks = new Map<string, (ms: number) => Crop | null>();
  return {
    eyeAt(ms) {
      const aim = aimOf(ME, ms);
      if (!aim) return null;
      const l = look(ms, aim);
      return { position: new THREE.Vector3(l.position.x, l.position.y, l.position.z), forward: new THREE.Vector3(l.forward.x, l.forward.y, l.forward.z), fov: l.fov };
    },
    crop(inMs, ms, aspect, r, subject = ME) {
      const own = aimOf(ME, ms);
      if (!own) return null;
      const key = `${inMs}|${subject}|${aspect.toFixed(3)}|${r.zoom ?? ''}|${r.focusX ?? ''}|${r.focusY ?? ''}`;
      let track = tracks.get(key);
      if (!track) {
        if (tracks.size > 16) tracks.clear();
        const subjects = (t: number): { player: ScreenPoint; other: ScreenPoint | null } | null => {
          const me = aimOf(ME, t);
          const at = aimOf(subject, t) ?? me;
          if (!me || !at) return null;
          const l = look(t, me);
          const player = onScreen(l, at);
          if (!player) return null;
          const o = otherOf(subject, t, at);
          return { player, other: o ? onScreen(l, o) : null };
        };
        const va = viewAspect(inMs);
        tracks.set(key, (track = cropTrack(inMs, aspect, subjects, (p, o) => cropGoal(va, aspect, p, o, r))));
      }
      const c = track(ms);
      return c ? { look: look(ms, own), crop: c } : null;
    },
  };
}

const framing = new WeakMap<Replay3D, { hasUi: boolean; frameOf: (w: number, h: number) => ReturnType<typeof clientFrame> }>();

/** A replay's recorded client fitted into a w×h frame (clientFrame), and whether it recorded the interface: worked out once per replay. */
export function replayFraming(replay: Replay3D): { hasUi: boolean; frameOf: (w: number, h: number) => ReturnType<typeof clientFrame> } {
  let f = framing.get(replay);
  if (!f) {
    const client = clientSize(replay.frames);
    const viewport = viewportIn(client, gameViews(replay.frames)[0]);
    f = { hasUi: replay.frames.some((fr) => fr[5] != null), frameOf: (w, h) => clientFrame(w, h, client, viewport) };
    framing.set(replay, f);
  }
  return f;
}
