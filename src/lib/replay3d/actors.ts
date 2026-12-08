/**
 * Replay actors over time, as plain functions over the recorded ticks (no three.js, no cache), so the
 * motion rules can be tested on their own. playback.ts asks `actorStateAt` where every actor is, which
 * way it faces and which animation frame it shows at any millisecond of the replay.
 *
 * The rules follow the game client:
 *  - Time: one tick is 600 ms, one client cycle 20 ms; animation frame lengths are in cycles.
 *  - Walking/running: the client steps x and y on their own at 4 units (1/128 tile) a cycle walking,
 *    twice that running, so a step takes as long as its longer axis. A recorded position is where the
 *    actor stood when the tick was sampled, so between two ticks it slides from one to the next at
 *    that speed (never slower than needed to arrive by the next tick) and then stands; a jump of more
 *    than a few tiles is a teleport and happens at the tick boundary.
 *  - Turning: toward the next recorded orientation the short way round, 32 units a cycle.
 *  - Animations: the action animation (`animation`) plays from the tick it appears, frame-timed by the
 *    seq; when it has run out, or when there is none, the pose (idle/walk/run) loops. While moving,
 *    an action seq that leaves body parts to the movement (its interleave list) is mixed with the
 *    walk/run frame (playback.ts does the mixing). The recorder
 *    only sees ids, so an animation still there after its own length was started again (attacks
 *    repeat the same id) and restarts at that tick; a changed id restarts at once.
 *  - Spot animations work the same way as action animations.
 *  - An actor appears at the first tick it is recorded and goes at the tick it is no longer.
 */
import type { ReplayActor } from './planner';

export const TICK_MS = 600;
export const CYCLE_MS = 20;
/** 1/128-tile units per ms: one tile a tick walking, two running. */
export const WALK_SPEED = 128 / TICK_MS;
export const RUN_SPEED = 256 / TICK_MS;
/** A move longer than this (1/128 tile, on its longer axis) in one tick is a teleport. */
export const TELEPORT_UNITS = 128 * 4;
/** Orientation units a millisecond (32 a cycle). */
export const TURN_SPEED = 32 / CYCLE_MS;

/** What timing needs of a seq: per-frame lengths in cycles (a skeletal seq: one per cycle). */
export interface SeqTiming {
  lengths: number[];
  frameStep: number;
  maxLoops: number;
  looping: boolean;
}

export function seqDurationCycles(t: SeqTiming): number {
  let n = 0;
  for (const l of t.lengths) n += l;
  return n;
}

function frameIn(lengths: number[], from: number, cycles: number): number {
  let c = cycles;
  for (let i = from; i < lengths.length; i++) {
    if (c < lengths[i]) return i;
    c -= lengths[i];
  }
  return lengths.length - 1;
}

/**
 * The frame shown `cycles` after a seq started, or -1 when it has finished. `loop` (pose animations)
 * starts over from the first frame; otherwise the seq loops back `frameStep` frames when it has one
 * (up to maxLoops times when `looping`), and ends when it hasn't.
 */
export function seqFrameAt(t: SeqTiming, cycles: number, loop: boolean): number {
  const n = t.lengths.length;
  if (n === 0) return -1;
  const total = seqDurationCycles(t);
  if (total <= 0) return 0;
  const c = Math.max(0, cycles);
  if (c < total) return frameIn(t.lengths, 0, c);
  if (loop) return frameIn(t.lengths, 0, c % total);
  if (t.frameStep <= 0 || t.frameStep > n) return -1;
  const loopStart = n - t.frameStep;
  let loopLen = 0;
  for (let i = loopStart; i < n; i++) loopLen += t.lengths[i];
  if (loopLen <= 0) return -1;
  const over = c - total;
  const loops = Math.floor(over / loopLen) + 1;
  if (t.looping && loops >= t.maxLoops) return -1;
  return frameIn(t.lengths, loopStart, over % loopLen);
}

/** One recorded tick of one actor. */
export interface ActorSample {
  npcId: number;
  x: number;
  y: number;
  orientation: number;
  anim: number;
  pose: number;
  spot: number;
  hpRatio: number;
  hpScale: number;
  /** When the current action animation / pose / spot animation started (ms from replay start; -1 none). */
  animStart: number;
  poseStart: number;
  spotStart: number;
}

export interface ActorTrack {
  key: string;
  /** By tick index; undefined where the actor isn't in that tick. */
  samples: (ActorSample | undefined)[];
  first: number;
  last: number;
}

export interface Timeline {
  /** Tick start times, ms from the replay's start. */
  times: number[];
  duration: number;
  planes: number[];
  tracks: Map<string, ActorTrack>;
}

type Frame = [number, number, ReplayActor[], ...unknown[]];

/**
 * Builds every actor's track. `durationMs(seqId)` is how long a seq plays (for spot animations, the
 * spotanim's seq): used to tell a repeated animation from one still playing; undefined when unknown.
 */
export function buildTimeline(
  frames: Frame[],
  durationMs: (seqId: number) => number | undefined,
  spotDurationMs: (spotId: number) => number | undefined = () => undefined,
): Timeline {
  const t0 = frames.length ? frames[0][0] : 0;
  const times = frames.map((f) => f[0] - t0);
  const tracks = new Map<string, ActorTrack>();
  const restart = (prev: ActorSample | undefined, id: number, prevId: number | undefined, prevStart: number, t: number, dur: number | undefined) => {
    if (id < 0) return -1;
    if (!prev || prevId !== id || prevStart < 0) return t;
    if (dur !== undefined && t - prevStart >= dur - CYCLE_MS) return t;
    return prevStart;
  };
  frames.forEach((f, i) => {
    const t = times[i];
    for (const a of f[2]) {
      const [key, npcId, x, y, orientation, anim, pose, spot, hpRatio, hpScale] = a;
      let tr = tracks.get(key);
      if (!tr) {
        tr = { key, samples: new Array(frames.length), first: i, last: i };
        tracks.set(key, tr);
      }
      tr.last = i;
      const prev = i > 0 ? tr.samples[i - 1] : undefined;
      const s: ActorSample = {
        npcId,
        x,
        y,
        orientation: orientation & 2047,
        anim,
        pose,
        spot,
        hpRatio,
        hpScale,
        animStart: restart(prev, anim, prev?.anim, prev?.animStart ?? -1, t, anim >= 0 ? durationMs(anim) : undefined),
        poseStart: pose < 0 ? -1 : prev && prev.pose === pose && prev.poseStart >= 0 ? prev.poseStart : t,
        spotStart: restart(prev, spot, prev?.spot, prev?.spotStart ?? -1, t, spot >= 0 ? spotDurationMs(spot) : undefined),
      };
      tr.samples[i] = s;
    }
  });
  const duration = times.length ? times[times.length - 1] + TICK_MS : 0;
  return { times, duration, planes: frames.map((f) => f[1]), tracks };
}

/** The tick showing at `ms` (the last one started), clamped to the replay. */
export function tickAt(times: number[], ms: number): number {
  if (!times.length || ms < times[0]) return 0;
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Where a move from (x0,y0) to (x1,y1) over a tick of `span` ms has got to after `dt` ms. */
export function moveAt(x0: number, y0: number, x1: number, y1: number, dt: number, span: number): [number, number] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  if (d === 0) return [x0, y0];
  if (d > TELEPORT_UNITS) return [x0, y0];
  const speed = d > 160 ? RUN_SPEED : WALK_SPEED;
  const moveMs = Math.min(span, d / speed);
  const u = Math.min(1, Math.max(0, dt / moveMs));
  return [x0 + dx * u, y0 + dy * u];
}

/** Orientation turned from `from` toward `to` the short way after `dt` ms (0-2047). */
export function turnAt(from: number, to: number, dt: number): number {
  let delta = (to - from) & 2047;
  if (delta > 1024) delta -= 2048;
  const step = TURN_SPEED * Math.max(0, dt);
  if (Math.abs(delta) <= step) return to & 2047;
  return (from + Math.sign(delta) * step + 2048) % 2048;
}

/** One actor at one moment. `seq`/`frame` are what to pose it in (-1: its resting model). */
export interface ActorState {
  key: string;
  npcId: number;
  x: number;
  y: number;
  orientation: number;
  plane: number;
  seq: number;
  frame: number;
  /** The pose (idle/walk/run) seq and its frame, also while an action animation plays (interleaving). */
  pose: number;
  poseFrame: number;
  spot: number;
  spotFrame: number;
  hpRatio: number;
  hpScale: number;
  /** Whether the actor is between two positions this tick. */
  moving: boolean;
}

export function actorStateAt(
  tl: Timeline,
  track: ActorTrack,
  ms: number,
  timing: (seqId: number) => SeqTiming | undefined,
  spotTiming: (spotId: number) => SeqTiming | undefined = () => undefined,
  tick = tickAt(tl.times, ms),
): ActorState | null {
  const s = track.samples[tick];
  if (!s) return null;
  const t = tl.times[tick];
  const next = track.samples[tick + 1];
  const span = tick + 1 < tl.times.length ? tl.times[tick + 1] - t : TICK_MS;
  const dt = ms - t;
  let x = s.x;
  let y = s.y;
  let orientation = s.orientation;
  let moving = false;
  if (next) {
    [x, y] = moveAt(s.x, s.y, next.x, next.y, dt, span);
    const d = Math.max(Math.abs(next.x - s.x), Math.abs(next.y - s.y));
    moving = d > 0 && d <= TELEPORT_UNITS && (x !== next.x || y !== next.y);
    orientation = turnAt(s.orientation, next.orientation, dt);
  }
  let seq = -1;
  let frame = -1;
  if (s.anim >= 0 && s.animStart >= 0) {
    const tm = timing(s.anim);
    if (tm) {
      const f = seqFrameAt(tm, (ms - s.animStart) / CYCLE_MS, false);
      if (f >= 0) {
        seq = s.anim;
        frame = f;
      }
    }
  }
  let poseFrame = -1;
  if (s.pose >= 0 && s.poseStart >= 0) {
    const tm = timing(s.pose);
    if (tm) poseFrame = seqFrameAt(tm, (ms - s.poseStart) / CYCLE_MS, true);
  }
  if (seq < 0 && poseFrame >= 0) {
    seq = s.pose;
    frame = poseFrame;
  }
  let spot = -1;
  let spotFrame = -1;
  if (s.spot >= 0 && s.spotStart >= 0) {
    const tm = spotTiming(s.spot);
    if (tm) {
      const f = seqFrameAt(tm, (ms - s.spotStart) / CYCLE_MS, false);
      if (f >= 0) {
        spot = s.spot;
        spotFrame = f;
      }
    }
  }
  return {
    key: track.key,
    npcId: s.npcId,
    x,
    y,
    orientation,
    plane: tl.planes[tick],
    seq,
    frame,
    pose: poseFrame >= 0 ? s.pose : -1,
    poseFrame,
    spot,
    spotFrame,
    hpRatio: s.hpRatio,
    hpScale: s.hpScale,
    moving,
  };
}
