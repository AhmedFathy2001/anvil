/**
 * Replay actors over time, as plain functions over the recorded ticks (no three.js, no cache), so the
 * motion rules can be tested on their own. playback.ts asks `actorStateAt` where every actor is, which
 * way it faces and which animation frame it shows at any millisecond of the replay.
 *
 * The rules follow the game client:
 *  - Time: one tick is 600 ms, one client cycle 20 ms; animation frame lengths are in cycles. Tick i
 *    plays at i * 600 ms whatever the recorder's clock said: its timestamps wobble by tens of ms and
 *    jump when the client hitched, and playing those would stutter. A tick that came more than one
 *    tick late follows missed ticks (`skips`): nothing glides across it, the actors snap to where
 *    they are next, as the client does after lag.
 *  - Walking/running: the client steps x and y on their own, each by up to its speed a cycle (4
 *    units, 1/128 tile, walking; 8 running; it speeds up when it falls behind), so a diagonal leg
 *    ends in a straight one when the axes differ. A recorded position is where the actor stood when
 *    the tick was sampled, so between two ticks it moves at that speed, never slower than needed to
 *    arrive by the next tick (so a steady walk is one even glide), then stands; a jump of more than a
 *    few tiles is a teleport and happens at the tick boundary.
 *  - Poses: the client shows the walk or run pose while the actor moves and its idle (or turn) pose
 *    as soon as it stands. The recorder samples the pose once a tick, so while moving the actor
 *    shows the moving pose it was recorded in around this move, and when it arrives early it shows
 *    the pose recorded at the next tick (where it stands).
 *  - Turning: toward the next recorded orientation the short way round, 32 units a cycle.
 *  - Animations: the action animation (`animation`) plays from the tick it appears, frame-timed by the
 *    seq; when it has run out, or when there is none, the pose (idle/walk/run) loops. While moving,
 *    an action seq that leaves body parts to the movement (its interleave list) is mixed with the
 *    walk/run frame (playback.ts does the mixing). The recorder
 *    only sees ids, so an animation still there once its own length has run was started again
 *    (attacks repeat the same id) and restarts at that tick; one sampled again before its end is the
 *    same play going on (an attack a little over a tick long shows in two ticks; restarting it would
 *    swing twice); a changed id restarts at once.
 *  - Spot animations work the same way as action animations.
 *  - An actor appears at the first tick it is recorded and goes at the tick it is no longer. The
 *    recorder keeps at most 48 actors a tick, so in a crowd some drop out for a tick or two and come
 *    back: a gap of up to MAX_GAP_TICKS is filled (the actor stays, sliding from where it was to where
 *    it comes back, still in what it was doing) instead of popping out and in.
 */
import { lookKeyOf, type ReplayActor } from './planner';

export const TICK_MS = 600;
export const CYCLE_MS = 20;
/** The client's step a cycle (1/128 tile) walking and running. */
export const WALK_STEP = 4;
export const RUN_STEP = 8;
/** A tick's move longer than this (on its longer axis) is a run. */
const RUN_UNITS = 160;
/** The longest absence (ticks) bridged as if the actor had stayed; a longer one is a real exit. */
export const MAX_GAP_TICKS = 4;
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
  /** The `looks` entry worn this tick (planner.lookKeyOf). */
  look: string;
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
  /** Not recorded: made up to bridge a short gap (see fillGaps). */
  filled?: boolean;
}

export interface ActorTrack {
  key: string;
  /** By tick index; undefined where the actor isn't in that tick. */
  samples: (ActorSample | undefined)[];
  first: number;
  last: number;
}

export interface Timeline {
  /** Tick start times, ms from the replay's start (tick i at i * TICK_MS). */
  times: number[];
  /** Ticks the recorder missed just before each tick (0 for a tick that came on time). */
  skips: number[];
  duration: number;
  planes: number[];
  tracks: Map<string, ActorTrack>;
}

type Frame = [number, number, ReplayActor[], ...unknown[]];

/**
 * Bridges every gap of up to `maxGap` ticks in one actor's recorded ticks (undefined where it was
 * not recorded): the made-up ticks move it in a straight line from the last recorded spot to the
 * next and keep what it was doing (facing, animations, health). Edits `ticks` in place; returns the
 * indexes it filled.
 */
export function fillGaps(ticks: (ReplayActor | undefined)[], maxGap = MAX_GAP_TICKS): number[] {
  const filled: number[] = [];
  let last = -1;
  for (let i = 0; i < ticks.length; i++) {
    const a = ticks[i];
    if (!a) continue;
    const gap = i - last - 1;
    if (last >= 0 && gap > 0 && gap <= maxGap) {
      const from = ticks[last]!;
      // The npc id must match (a key is reused only by the same actor), else it is a different one.
      if (from[1] === a[1]) {
        for (let j = last + 1; j < i; j++) {
          const u = (j - last) / (i - last);
          const moved = from[2] !== a[2] || from[3] !== a[3];
          ticks[j] = [
            from[0],
            from[1],
            Math.round(from[2] + (a[2] - from[2]) * u),
            Math.round(from[3] + (a[3] - from[3]) * u),
            from[4],
            from[5],
            moved ? a[6] : from[6],
            from[7],
            from[8],
            from[9],
            ...(from.length > 10 ? [from[10]] : []),
          ] as ReplayActor;
          filled.push(j);
        }
      }
    }
    last = i;
  }
  return filled;
}

/**
 * Builds every actor's track. `durationMs(seqId)` is how long a seq plays (for spot animations, the
 * spotanim's seq): used to tell a repeated animation from one still playing; undefined when unknown.
 */
export function buildTimeline(
  frames: Frame[],
  durationMs: (seqId: number) => number | undefined,
  spotDurationMs: (spotId: number) => number | undefined = () => undefined,
): Timeline {
  const times = frames.map((_, i) => i * TICK_MS);
  const skips = tickSkips(frames.map((f) => f[0]));
  const tracks = new Map<string, ActorTrack>();
  let skipped = false;
  const restart = (prev: ActorSample | undefined, id: number, prevId: number | undefined, prevStart: number, t: number, dur: number | undefined) => {
    if (id < 0) return -1;
    if (!prev || prevId !== id || prevStart < 0 || skipped) return t;
    if (dur !== undefined && t - prevStart >= dur) return t;
    return prevStart;
  };
  // Each actor's recorded ticks, with short gaps bridged.
  const raw = new Map<string, (ReplayActor | undefined)[]>();
  frames.forEach((f, i) => {
    for (const a of f[2]) {
      let r = raw.get(a[0]);
      if (!r) raw.set(a[0], (r = new Array(frames.length)));
      r[i] = a;
    }
  });
  const madeUp = new Map<string, Set<number>>();
  for (const [key, r] of raw) {
    const filled = fillGaps(r);
    if (filled.length) madeUp.set(key, new Set(filled));
  }
  frames.forEach((_, i) => {
    const t = times[i];
    skipped = skips[i] > 0;
    for (const [k, r] of raw) {
      const a = r[i];
      if (!a) continue;
      const [key, npcId, x, y, orientation, anim, pose, spot, hpRatio, hpScale] = a;
      let tr = tracks.get(key);
      if (!tr) {
        tr = { key, samples: new Array(frames.length), first: i, last: i };
        tracks.set(key, tr);
      }
      tr.last = i;
      const prev = i > 0 ? tr.samples[i - 1] : undefined;
      const filled = madeUp.get(k)?.has(i) ?? false;
      const s: ActorSample = {
        npcId,
        look: lookKeyOf(a),
        x,
        y,
        orientation: orientation & 2047,
        anim,
        pose,
        spot,
        hpRatio,
        hpScale,
        animStart: restart(prev, anim, prev?.anim, prev?.animStart ?? -1, t, anim >= 0 ? durationMs(anim) : undefined),
        poseStart: pose < 0 ? -1 : prev && !skipped && prev.pose === pose && prev.poseStart >= 0 ? prev.poseStart : t,
        spotStart: restart(prev, spot, prev?.spot, prev?.spotStart ?? -1, t, spot >= 0 ? spotDurationMs(spot) : undefined),
      };
      if (filled && prev) {
        // A made-up tick never starts an animation again: whatever was playing plays on (or ends).
        s.animStart = prev.anim === anim ? prev.animStart : s.animStart;
        s.spotStart = prev.spot === spot ? prev.spotStart : s.spotStart;
        s.filled = true;
      }
      tr.samples[i] = s;
    }
  });
  const duration = times.length ? times[times.length - 1] + TICK_MS : 0;
  return { times, skips, duration, planes: frames.map((f) => f[1]), tracks };
}

/**
 * The ticks missed before each tick, from the recorder's own clock: a gap of more than one and a
 * half ticks since the last sample. A late tick is often followed by one that came early (the client
 * catching up), which counts as on time.
 */
export function tickSkips(stamps: readonly number[]): number[] {
  return stamps.map((ms, i) => {
    if (i === 0) return 0;
    const gap = ms - stamps[i - 1];
    return gap > TICK_MS * 1.5 ? Math.round(gap / TICK_MS) - 1 : 0;
  });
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

/**
 * Where a move from (x0,y0) to (x1,y1) over a tick of `span` ms has got to after `dt` ms: each axis
 * on its own at the client's step a cycle (walk or run by the distance), or faster when that would
 * not arrive in time.
 */
export function moveAt(x0: number, y0: number, x1: number, y1: number, dt: number, span = TICK_MS): [number, number] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  if (d === 0) return [x0, y0];
  if (d > TELEPORT_UNITS) return [x0, y0];
  const step = Math.max(d > RUN_UNITS ? RUN_STEP : WALK_STEP, (d * CYCLE_MS) / span);
  const go = (step * Math.max(0, dt)) / CYCLE_MS;
  return [x0 + Math.sign(dx) * Math.min(Math.abs(dx), go), y0 + Math.sign(dy) * Math.min(Math.abs(dy), go)];
}

/** How long (ms) the move from one sample to the next takes (moveAt's pace); 0 when it stays. */
export function moveMs(dx: number, dy: number, span = TICK_MS): number {
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  if (d === 0 || d > TELEPORT_UNITS) return 0;
  const step = Math.max(d > RUN_UNITS ? RUN_STEP : WALK_STEP, (d * CYCLE_MS) / span);
  return (d / step) * CYCLE_MS;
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
  /** The `looks` entry it wears now. */
  look: string;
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
  // Across missed ticks nothing glides: the actor holds this sample, then snaps to the next.
  const next = tl.skips?.[tick + 1] ? undefined : track.samples[tick + 1];
  const dt = ms - t;
  let x = s.x;
  let y = s.y;
  let orientation = s.orientation;
  let moving = false;
  let arrived = false;
  if (next) {
    [x, y] = moveAt(s.x, s.y, next.x, next.y, dt);
    const took = moveMs(next.x - s.x, next.y - s.y);
    moving = took > 0 && dt < took;
    arrived = took > 0 && !moving;
    orientation = turnAt(s.orientation, next.orientation, dt);
  }
  // The pose: moving in the moving pose recorded around this move; standing again in the next tick's.
  let pose = s.pose;
  let poseStart = s.poseStart;
  if (next && moving && s.x === track.samples[tick - 1]?.x && s.y === track.samples[tick - 1]?.y && next.pose !== s.pose) {
    // Set off after this sample: the pose it was caught in at the next one is the moving one.
    pose = next.pose;
    poseStart = t;
  } else if (next && arrived && next.pose !== s.pose) {
    pose = next.pose;
    poseStart = t + moveMs(next.x - s.x, next.y - s.y);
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
  if (pose >= 0 && poseStart >= 0) {
    const tm = timing(pose);
    if (tm) poseFrame = seqFrameAt(tm, (ms - poseStart) / CYCLE_MS, true);
  }
  if (seq < 0 && poseFrame >= 0) {
    seq = pose;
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
    look: s.look,
    x,
    y,
    orientation,
    plane: tl.planes[tick],
    seq,
    frame,
    pose: poseFrame >= 0 ? pose : -1,
    poseFrame,
    spot,
    spotFrame,
    hpRatio: s.hpRatio,
    hpScale: s.hpScale,
    moving,
  };
}
