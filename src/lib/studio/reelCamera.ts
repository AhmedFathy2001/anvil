/**
 * Reel framing on a loaded replay (reel.ts): the player's recorded camera and their character at a
 * moment, and the followed centre for each segment start, kept per playback so the preview and the
 * export of a segment share one track. Client only (the renderer's scene units).
 */
import * as THREE from 'three';

import { cameraDistance, clientCamera, clientFrame, clientSize, FOCAL_HEIGHT, gameViews, viewFov, viewportIn, type Playback, type RecordedEye, type Replay3D } from '@/lib/replay3d';
import type { CameraPose, Vec3 } from '@/lib/replay3d/camera';
import type { ReplayRenderer } from '@/lib/replay3d/three/ReplayRenderer';

import { followTrack, reelPose, type FollowState, type RecordedLook, type Reframe } from './reel';

/** The recording player's key among the actors. */
const ME = 'me';

export interface ReelCamera {
  /** The filled reel camera for a segment starting at `inMs`, at scene ms `ms`, in a frame of shape `aspect`; null without a character to frame. */
  pose(inMs: number, ms: number, aspect: number, r: Reframe, subject?: string): CameraPose | null;
  /** The player's own recorded camera at `ms` (where clicks were cast from), or null without a character. */
  eyeAt(ms: number): RecordedEye | null;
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
  const tracks = new Map<string, (ms: number) => FollowState | null>();
  return {
    eyeAt(ms) {
      const aim = aimOf(ME, ms);
      if (!aim) return null;
      const l = look(ms, aim);
      return { position: new THREE.Vector3(l.position.x, l.position.y, l.position.z), forward: new THREE.Vector3(l.forward.x, l.forward.y, l.forward.z), fov: l.fov };
    },
    pose(inMs, ms, aspect, r, subject = ME) {
      const player = (t: number) => aimOf(subject, t);
      const aim = player(ms);
      if (!aim) return null;
      const key = `${inMs}|${subject}`;
      let track = tracks.get(key);
      if (!track) {
        if (tracks.size > 16) tracks.clear();
        const opponent = (t: number) => aimOf(subject === ME ? playback.opponentAt(t) : nearestNpc(subject, t), t);
        tracks.set(key, (track = followTrack(inMs, player, opponent)));
      }
      const f = track(ms);
      return f ? reelPose(look(ms, aim), aim, f, aspect, r) : null;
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
