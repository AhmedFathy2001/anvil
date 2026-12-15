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
 *  - Newer recordings carry more, all optional: the client's game cycle per tick (ticks then sit at
 *    their real cycle, and a gap of over one and a half ticks is a skip), each actor's true tile
 *    (the head of the server's path: the actor is then moved by the client's own path stepping,
 *    motion.ts, one cycle at a time from each recorded spot, and shows the walk, run or standing pose
 *    recorded for what it is drawn doing), the action's frame (which places the animation exactly and tells a
 *    restart from one still playing), its spot animations with their height and start delay, its
 *    overhead icons and its overhead text.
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
import { stepTrack, type MotionSample, type TickPath } from './motion';
import { instancesByTick, templateTile, type InstanceTemplate } from './instance';
import { KNOWN_SERVER_MODELS, npcOverrideOf, type NpcOverride } from './npcOverrides';

export const TICK_MS = 600;
export const CYCLE_MS = 20;
/** A start time meaning "not playing" (a placed start can be before the replay began). */
export const NO_START = -1e15;
/** The client's step a cycle (1/128 tile) walking and running. */
export const WALK_STEP = 4;
export const RUN_STEP = 8;
/** A tick's move longer than this (on its longer axis) is a run. */
const RUN_UNITS = 160;
/** The longest absence (ticks) bridged as if the actor had stayed; a longer one is a real exit. */
export const MAX_GAP_TICKS = 4;
/** The most a gap's slide may cover a tick (1/128 tile): a little over running's two tiles. */
const RUN_GAP_UNITS = 128 * 2.25;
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

/** The frame `cycles` into lengths[from..], and how far into it (cycles, fractional). */
function frameIn(lengths: number[], from: number, cycles: number, out?: FramePos): number {
  let c = cycles;
  for (let i = from; i < lengths.length; i++) {
    if (c < lengths[i]) {
      if (out) out.into = c;
      return i;
    }
    c -= lengths[i];
  }
  if (out) out.into = lengths[lengths.length - 1] ?? 0;
  return lengths.length - 1;
}

/**
 * Where in a seq a moment falls, for tweening (playback.ts): the frame, the frame after it (-1 when
 * the seq ends there), and the client's frame counter for the frame (`interval`, whole cycles: 0 when
 * the frame starts the play, else 1 up to the frame's length; the counter moves the frame on once it
 * is past the length) out of `length`, the frame's length in cycles.
 */
export interface FramePos {
  frame: number;
  next: number;
  interval: number;
  length: number;
  /** Cycles into the frame (scratch). */
  into: number;
}

/**
 * The frame shown `cycles` after a seq started, or -1 when it has finished. `loop` (pose animations)
 * starts over from the first frame; otherwise the seq loops back `frameStep` frames when it has one
 * (up to maxLoops times when `looping`), and ends when it hasn't.
 *
 * As the client steps it: each cycle bumps a counter from 0 and the frame moves on once the counter
 * is past the frame's length (then the counter is 1), so the frame a seq starts or wraps on shows
 * one cycle longer than its length and a whole play lasts one cycle more than the lengths add up to.
 */
export function seqFrameAt(t: SeqTiming, cycles: number, loop: boolean): number {
  return seqFramePos(t, cycles, loop, scratchPos).frame;
}

const scratchPos: FramePos = { frame: -1, next: -1, interval: 0, length: 0, into: 0 };

/** seqFrameAt, with the frame after it and how far the client's counter is through the frame (FramePos). */
export function seqFramePos(t: SeqTiming, cycles: number, loop: boolean, out: FramePos = { frame: -1, next: -1, interval: 0, length: 0, into: 0 }): FramePos {
  out.frame = out.next = -1;
  out.interval = out.length = out.into = 0;
  const n = t.lengths.length;
  if (n === 0) return out;
  const total = seqDurationCycles(t);
  if (total <= 0) {
    out.frame = 0;
    return out;
  }
  const c = Math.max(0, cycles);
  const play = total + 1;
  // The counter: 0 through the cycle a play starts (or wraps) on, then 1 more each cycle.
  let counter: number;
  // Loops back done so far (a seq without a frameStep has none to do).
  let loops = 0;
  if (c < play) {
    out.frame = frameIn(t.lengths, 0, Math.max(0, c - 1), out);
    counter = c < 1 ? 0 : out.into + 1;
  } else if (loop) {
    const w = c % play;
    out.frame = frameIn(t.lengths, 0, Math.max(0, w - 1), out);
    counter = w < 1 ? 0 : out.into + 1;
  } else {
    if (t.frameStep <= 0 || t.frameStep > n) return out;
    const loopStart = n - t.frameStep;
    let loopLen = 1;
    for (let i = loopStart; i < n; i++) loopLen += t.lengths[i];
    const over = c - play;
    loops = Math.floor(over / loopLen) + 1;
    if (t.looping && loops >= t.maxLoops) return out;
    const w = over % loopLen;
    out.frame = frameIn(t.lengths, loopStart, Math.max(0, w - 1), out);
    counter = w < 1 ? 0 : out.into + 1;
  }
  out.length = t.lengths[out.frame];
  out.interval = Math.min(out.length, Math.floor(counter));
  if (out.frame + 1 < n) out.next = out.frame + 1;
  else if (loop) out.next = 0;
  // The last frame goes on to the loop's first, unless that loop is one too many (then the seq ends).
  else if (t.frameStep > 0 && t.frameStep <= n && !(t.looping && loops + 1 >= t.maxLoops)) out.next = n - t.frameStep;
  return out;
}

/** Cycles a seq plays before it ends or wraps (the client's stepping: one more than its lengths). */
export function seqPlayCycles(t: SeqTiming): number {
  return seqDurationCycles(t) + 1;
}

/** Cycles from a seq's start to the middle of frame `f` (to place a recorded frame). */
export function seqCyclesTo(t: SeqTiming, f: number): number {
  const i = Math.max(0, Math.min(t.lengths.length - 1, f));
  let c = i > 0 ? 1 : 0;
  for (let k = 0; k < i; k++) c += t.lengths[k];
  return c + (t.lengths[i] ?? 0) / 2;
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
  /** When the current action animation / pose / spot animation started (ms from replay start; NO_START none). */
  animStart: number;
  poseStart: number;
  spotStart: number;
  /** Not recorded: made up to bridge a short gap (see fillGaps). */
  filled?: boolean;
  /** The true tile (server path head), world tile x and y; absent in older recordings. */
  tileX?: number;
  tileY?: number;
  /** Spot animations on the actor and when each starts (ms from replay start). */
  spots: SpotSample[];
  /** Overhead icons: skull and protection prayer (-1 none), and overhead text. */
  skull: number;
  prayer: number;
  text: string | null;
  /** The models the server put on an npc in place of its config's (npcOverrides.ts); absent: none. */
  ov?: NpcOverride;
}

export interface SpotSample {
  id: number;
  /** Raised this far (1/128 tile) above the actor's feet. */
  height: number;
  start: number;
}

export interface ActorTrack {
  key: string;
  /** By tick index: the client's path stepping from that tick to the next, with the poses it shows
   * (recordings with true tiles; see motion.ts). Undefined where the tick isn't stepped that way. */
  motion?: (MotionTick | undefined)[];
  /** By tick index; undefined where the actor isn't in that tick. */
  samples: (ActorSample | undefined)[];
  first: number;
  last: number;
}

export interface Timeline {
  /** Tick start times, ms from the replay's start (the recorded game cycle, else tick i at i * TICK_MS). */
  times: number[];
  /** Ticks the recorder missed just before each tick (0 for a tick that came on time). */
  skips: number[];
  duration: number;
  planes: number[];
  tracks: Map<string, ActorTrack>;
}

/** One tick of an actor stepped by the client's rules, and the poses it shows over it. */
export interface MotionTick {
  path: TickPath;
  /** Pose changes over the tick in cycle order: the first holds from cycle 0 (carried over). */
  poses: PoseSpan[];
}

export interface PoseSpan {
  /** The cycle (from the tick's start) it shows from. */
  c: number;
  pose: number;
  /** When its animation started (ms from replay start): it runs on across ticks and pose swaps of the same gait. */
  start: number;
  moving: boolean;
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
      const ex = from as unknown as unknown[];
      // The npc id must match (a key is reused only by the same actor), else it is a different one.
      // Farther than running could take it in the gap is a teleport or another life: no slide.
      const far = Math.max(Math.abs(a[2] - from[2]), Math.abs(a[3] - from[3])) > (gap + 1) * RUN_GAP_UNITS;
      if (from[1] === a[1] && !far) {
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
            // Not its true tile or action frame (it moved on; the action plays on regardless), but
            // the overhead icons and text it had: they stay up through the gap as everything else does.
            ...(ex.length > 14 ? [null, null, null, ex[14], ex[15] ?? null] : []),
            // The models the server put on it (npcOverrides.ts) stay on it through the gap.
            ...(ex.length > 17 ? [null, ex[17]] : []),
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
export interface TimelineOptions {
  /** Frame lengths of a seq and of a spot animation's seq (to place recorded frames). */
  timing?: (seqId: number) => SeqTiming | undefined;
  spotTiming?: (spotId: number) => SeqTiming | undefined;
  /** An npc's turn speed (units a cycle) and size in tiles; players turn 32 and are 1 tile. */
  turnSpeed?: (npcId: number) => number;
  size?: (npcId: number) => number;
}

/** The most cycles between two frames still read as game time (100 ticks). */
export const MAX_CYCLE_GAP = 3000;

/** The game cycle a frame was recorded at (frame element 6), when the recording has it. */
export function frameCycle(f: readonly unknown[]): number | null {
  const c = f[6];
  return typeof c === 'number' && Number.isSafeInteger(c) && c >= 0 ? c : null;
}

export function buildTimeline(
  frames: Frame[],
  durationMs: (seqId: number) => number | undefined,
  spotDurationMs: (spotId: number) => number | undefined = () => undefined,
  opts: TimelineOptions = {},
): Timeline {
  const cycles = frames.map(frameCycle);
  // Game cycles time the ticks only when every frame has one and each comes after the last by no
  // more than MAX_CYCLE_GAP (garbage or a huge jump would stretch the replay and its buffers).
  const byCycle =
    cycles.length > 0 && cycles.every((c, i) => c != null && (i === 0 || (c > cycles[i - 1]! && c - cycles[i - 1]! <= MAX_CYCLE_GAP)));
  const times = byCycle ? cycles.map((c) => (c! - cycles[0]!) * CYCLE_MS) : frames.map((_, i) => i * TICK_MS);
  const skips = tickSkips(byCycle ? times : frames.map((f) => f[0]));
  const tracks = new Map<string, ActorTrack>();
  let skipped = false;
  const restart = (prev: ActorSample | undefined, id: number, prevId: number | undefined, prevStart: number, t: number, dur: number | undefined) => {
    if (id < 0) return NO_START;
    if (!prev || prevId !== id || prevStart <= NO_START || skipped) return t;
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
  let instances: (InstanceTemplate | null)[] | undefined;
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
      const ex = a as unknown as unknown[];
      const tile = typeof ex[11] === 'number' ? (ex[11] as number) : null;
      const animFrame = typeof ex[12] === 'number' ? (ex[12] as number) : null;
      const heads = Array.isArray(ex[14]) ? (ex[14] as unknown[]) : null;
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
        animStart:
          animFrame != null && anim >= 0 && opts.timing?.(anim)
            ? framedStart(prev, anim, animFrame, t, opts.timing(anim)!, skipped)
            : restart(prev, anim, prev?.anim, prev?.animStart ?? NO_START, t, anim >= 0 ? durationMs(anim) : undefined),
        poseStart: pose < 0 ? NO_START : prev && !skipped && prev.pose === pose && prev.poseStart > NO_START ? prev.poseStart : t,
        spotStart: restart(prev, spot, prev?.spot, prev?.spotStart ?? NO_START, t, spot >= 0 ? spotDurationMs(spot) : undefined),
        skull: heads && typeof heads[0] === 'number' ? (heads[0] as number) : -1,
        prayer: heads && typeof heads[1] === 'number' ? (heads[1] as number) : -1,
        text: typeof ex[15] === 'string' && ex[15] ? (ex[15] as string) : null,
        spots: [],
      };
      const ov = npcOverrideOf(npcId, ex[17], KNOWN_SERVER_MODELS[npcId] ? () => {
        // Its map tile, the template's in an instance (worked out once, and only for an npc listed there;
        // those listed fight on the ground floor).
        instances ??= instancesByTick(frames);
        const x = a[2] >> 7;
        const y = a[3] >> 7;
        const it = instances[i];
        return it ? templateTile(it, 0, x, y) : [x, y];
      } : undefined);
      if (ov) s.ov = ov;
      if (tile != null) {
        s.tileX = tile >>> 16;
        s.tileY = tile & 0xffff;
      }
      s.spots = spotsOf(ex[13], s, prev, t, skipped, opts.spotTiming, spotDurationMs);
      if (filled && prev) {
        // A made-up tick never starts an animation again: whatever was playing plays on (or ends).
        s.animStart = prev.anim === anim ? prev.animStart : s.animStart;
        s.spotStart = prev.spot === spot ? prev.spotStart : s.spotStart;
        s.spots = prev.spots;
        s.filled = true;
      }
      tr.samples[i] = s;
    }
  });
  const duration = times.length ? times[times.length - 1] + TICK_MS : 0;
  const tl: Timeline = { times, skips, duration, planes: frames.map((f) => f[1]), tracks };
  for (const track of tracks.values()) attachMotion(tl, track, opts);
  return tl;
}

/** A gait: what the client shows for a cycle's step (run at 8 units a cycle or more, as it does). */
type Gait = 'idle' | 'walk' | 'run';

/** Per cycle of a stepped tick: the gait of what is drawn (after the spread-in correction). */
function gaitsOf(p: TickPath, x0: number, y0: number, carried?: Gait): Gait[] {
  const out: Gait[] = new Array(p.x.length);
  let px = x0;
  let py = y0;
  for (let c = 0; c < p.x.length; c++) {
    const d = Math.max(Math.abs(p.x[c] - px), Math.abs(p.y[c] - py));
    out[c] = d < 0.5 || d > 256 ? 'idle' : d >= 7 ? 'run' : 'walk';
    px = p.x[c];
    py = p.y[c];
  }
  // Steady over a cycle or two: a gait shows only after holding two cycles (the client's pose for a
  // cycle that pauses mid-step, or one at a turn's half pace, is not worth a flicker of legs).
  const steady: Gait[] = new Array(out.length);
  let cur: Gait = carried ?? out[0] ?? 'idle';
  for (let c = 0; c < out.length; c++) {
    if (out[c] !== cur && (c + 1 >= out.length || out[c + 1] === out[c])) cur = out[c];
    steady[c] = cur;
  }
  return steady;
}

/**
 * Steps an actor that carries true tiles by the client's rules (motion.ts), tick by tick, and picks
 * its poses from what it is drawn doing: the walk or run (by pace) while it moves and its standing pose
 * while it stands, each the one recorded for that gait nearest in time, so it never runs on the spot
 * or glides along standing.
 */
function attachMotion(tl: Timeline, track: ActorTrack, opts: TimelineOptions): void {
  const idx: number[] = [];
  const samples: MotionSample[] = [];
  for (let i = track.first; i <= track.last; i++) {
    const s = track.samples[i];
    if (!s || s.filled || s.tileX == null || s.tileY == null) continue;
    idx.push(i);
    samples.push({ cycle: Math.round(tl.times[i] / CYCLE_MS), x: s.x, y: s.y, orientation: s.orientation, tileX: s.tileX, tileY: s.tileY, acting: s.anim >= 0 });
  }
  if (samples.length < 2) return;
  const follows = idx.map((i, j) => idx[j + 1] === i + 1 && !(tl.skips[i + 1] > 0));
  if (!follows.some(Boolean)) return;
  const npc = samples.length ? track.samples[idx[0]]!.npcId : -1;
  const body = npc >= 0 ? { size: Math.max(1, opts.size?.(npc) ?? 1), turnSpeed: opts.turnSpeed?.(npc) ?? 32 } : { size: 1, turnSpeed: 32 };
  const paths = stepTrack(samples, body, undefined, follows, idx[idx.length - 1] === track.last);

  // Which gait each recorded pose is: what the actor was drawn doing around the cycle it was recorded
  const gaits: (Gait[] | undefined)[] = [];
  paths.forEach((p, j) => {
    const before = j > 0 && follows[j - 1] ? gaits[j - 1] : undefined;
    gaits.push(p ? gaitsOf(p, samples[j].x, samples[j].y, before?.[before.length - 1]) : undefined);
  });
  const votes = new Map<number, Record<Gait, number>>();
  // (the cycle before the sample and the one after it: either moving is moving, the faster counts).
  const rank: Record<Gait, number> = { idle: 0, walk: 1, run: 2 };
  for (let j = 0; j < idx.length; j++) {
    const before = j > 0 ? gaits[j - 1] : undefined;
    const after = gaits[j];
    const pose = track.samples[idx[j]]!.pose;
    if ((!before && !after) || pose < 0) continue;
    const a: Gait = before ? before[before.length - 1] : 'idle';
    const b: Gait = after ? after[0] : 'idle';
    const v = votes.get(pose) ?? { idle: 0, walk: 0, run: 0 };
    v[rank[a] >= rank[b] ? a : b]++;
    votes.set(pose, v);
  }
  const gaitOf = (pose: number): Gait | null => {
    const v = votes.get(pose);
    if (!v) return null;
    return v.run > v.walk && v.run > v.idle ? 'run' : v.walk >= v.idle ? 'walk' : 'idle';
  };
  /** The pose for a gait around tick i: the recorded one if it is that gait, else the nearest that is. */
  const poseFor = (i: number, g: Gait, fallback = true): number => {
    const own = track.samples[i]!.pose;
    if (own >= 0 && gaitOf(own) === g) return own;
    for (let d = 1; d <= track.last - track.first; d++) {
      for (const k of [i + d, i - d]) {
        const o = k >= track.first && k <= track.last ? track.samples[k] : undefined;
        if (o && !o.filled && o.pose >= 0 && gaitOf(o.pose) === g) return o.pose;
      }
    }
    // None recorded: a walk and a run stand in for each other; standing keeps what was recorded.
    if (g !== 'idle' && fallback) {
      const other = poseFor(i, g === 'run' ? 'walk' : 'run', false);
      if (other >= 0) return other;
    }
    if (!fallback) return -1;
    return g === 'idle' && own >= 0 && gaitOf(own) !== 'idle' ? -1 : own;
  };

  track.motion = new Array(tl.times.length);
  let cur: PoseSpan | null = null;
  for (let j = 0; j < idx.length; j++) {
    const p = paths[j];
    const g = gaits[j];
    if (!p || !g) {
      cur = null;
      continue;
    }
    const i = idx[j];
    const t = tl.times[i];
    const poses: PoseSpan[] = [];
    const memo = new Map<Gait, number>();
    const pick = (k: Gait) => {
      if (!memo.has(k)) memo.set(k, poseFor(i, k));
      return memo.get(k)!;
    };
    for (let c = 0; c < g.length; c++) {
      const want = pick(g[c]);
      const moving = g[c] !== 'idle';
      if (c === 0 || !cur || cur.pose !== want || cur.moving !== moving) {
        // Keeps its stride across a tick boundary or a swap between poses of the same gait.
        const prev: PoseSpan | null = cur;
        const same: boolean = !!prev && prev.moving === moving && (prev.pose === want || (moving && gaitOf(prev.pose) === g[c]));
        const start: number = same && prev ? prev.start : t + c * CYCLE_MS;
        if (want < 0) {
          // No pose known for the gait: the recorded one at the tick (as before).
          const own = track.samples[i]!;
          cur = { c, pose: own.pose, start: own.poseStart, moving };
        } else cur = { c, pose: want, start, moving };
        poses.push(cur);
      }
    }
    track.motion[i] = { path: p, poses };
  }
}

/**
 * When an action recorded at `frame` started: the same play goes on while the frame keeps moving
 * forward (or holds), and a frame that went back (or a new id, or missed ticks) is a new play,
 * placed so that the recorded frame is the one showing at the tick.
 */
function framedStart(prev: ActorSample | undefined, anim: number, frame: number, t: number, tm: SeqTiming, skipped: boolean): number {
  // Frame 0 at a tick is a play the server started on that tick (a long first frame would otherwise
  // put its start half that frame early, and the herb-picking loop, restarted every 3 ticks, jumps).
  const placed = frame === 0 ? t : t - seqCyclesTo(tm, frame) * CYCLE_MS;
  if (!prev || skipped || prev.anim !== anim || prev.animStart <= NO_START) return placed;
  const was = seqFrameAt(tm, (t - prev.animStart) / CYCLE_MS, false);
  // Still running and within a frame of the recorded one: the same play.
  return was >= 0 && Math.abs(frame - was) <= 1 ? prev.animStart : placed;
}

/** A sample's spot animations: the recorded list, else the single legacy one at the feet. */
function spotsOf(
  raw: unknown,
  s: ActorSample,
  prev: ActorSample | undefined,
  t: number,
  skipped: boolean,
  spotTiming: ((id: number) => SeqTiming | undefined) | undefined,
  spotDurationMs: (spotId: number) => number | undefined,
): SpotSample[] {
  if (!Array.isArray(raw)) return s.spot >= 0 && s.spotStart > NO_START ? [{ id: s.spot, height: 0, start: s.spotStart }] : [];
  const out: SpotSample[] = [];
  for (const e of raw) {
    if (!Array.isArray(e) || typeof e[0] !== 'number' || e[0] < 0) continue;
    const id = e[0];
    const height = typeof e[1] === 'number' ? e[1] : 0;
    const delay = typeof e[2] === 'number' ? e[2] : 0;
    const frame = typeof e[3] === 'number' ? e[3] : 0;
    const was = skipped ? undefined : prev?.spots.find((p) => p.id === id);
    let start: number;
    if (delay > 0) start = t + delay * CYCLE_MS;
    else {
      const tm = spotTiming?.(id);
      start = tm ? t - seqCyclesTo(tm, frame) * CYCLE_MS : t;
      // The same spot still playing keeps its start (it was placed at an earlier tick).
      const dur = spotDurationMs(id);
      if (was && was.start <= t && (dur === undefined || t - was.start < dur)) start = was.start;
    }
    out.push({ id, height, start });
  }
  return out;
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
  const step = paceOf(d, span);
  const go = (step * Math.max(0, dt)) / CYCLE_MS;
  return [x0 + Math.sign(dx) * Math.min(Math.abs(dx), go), y0 + Math.sign(dy) * Math.min(Math.abs(dy), go)];
}

/** Units a cycle for a move of `d` over a tick of `span` ms: the client's walk or run step, or spread over
 * the whole tick when the move nearly fills it (a steady walk on a slightly long tick never pauses). */
function paceOf(d: number, span: number): number {
  const client = d > RUN_UNITS ? RUN_STEP : WALK_STEP;
  const even = (d * CYCLE_MS) / span;
  return even >= client * 0.85 ? even : client;
}

/** How long (ms) the move from one sample to the next takes (moveAt's pace); 0 when it stays. */
export function moveMs(dx: number, dy: number, span = TICK_MS): number {
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  if (d === 0 || d > TELEPORT_UNITS) return 0;
  const step = paceOf(d, span);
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

/** A frame's next frame and the client's counter through it (FramePos). */
export interface SeqTween {
  next: number;
  interval: number;
  length: number;
}

const tweenOf = (p: FramePos): SeqTween | undefined => (p.next >= 0 && p.length > 0 ? { next: p.next, interval: p.interval, length: p.length } : undefined);

/** One actor at one moment. `seq`/`frame` are what to pose it in (-1: its resting model). */
export interface ActorState {
  key: string;
  npcId: number;
  /** The models the server put on an npc in place of its config's (npcOverrides.ts); absent: none. */
  ov?: NpcOverride;
  /** The `looks` entry it wears now. */
  look: string;
  x: number;
  y: number;
  orientation: number;
  plane: number;
  seq: number;
  frame: number;
  /**
   * For tweening `frame` toward the frame after it (playback.ts, the client's animation smoothing):
   * that frame (-1: none, the seq ends), and the client's counter through `frame` (whole cycles) out
   * of its length. Absent: shown as the keyframe.
   */
  tween?: SeqTween;
  /** The pose (idle/walk/run) seq and its frame, also while an action animation plays (interleaving). */
  pose: number;
  poseFrame: number;
  /** The same for the pose frame. */
  poseTween?: SeqTween;
  spot: number;
  spotFrame: number;
  hpRatio: number;
  hpScale: number;
  /** Whether the actor is between two positions this tick. */
  moving: boolean;
  /** Spot animations showing now, with their frame and height (1/128 tile above the feet). */
  spots: { id: number; frame: number; height: number }[];
  /** Overheads: skull and protection prayer icons (-1 none), overhead text. */
  skull: number;
  prayer: number;
  text: string | null;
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
  // Moving at a run's pace through this whole tick (tick-to-tick moves only).
  let running = false;
  const mt = track.motion?.[tick];
  let span: PoseSpan | undefined;
  if (mt) {
    // Cycle i's position is where it stands after i cycles of the tick; drawn between i and i+1.
    const p = mt.path;
    const n = p.x.length;
    const c = Math.max(0, (ms - t) / CYCLE_MS);
    const i = Math.min(n, Math.floor(c));
    const f = i >= n ? 0 : c - i;
    const ax = i > 0 ? p.x[i - 1] : s.x;
    const ay = i > 0 ? p.y[i - 1] : s.y;
    const ar = i > 0 ? p.rotation[i - 1] : s.orientation;
    const bx = i < n ? p.x[i] : ax;
    const by = i < n ? p.y[i] : ay;
    const br = i < n ? p.rotation[i] : ar;
    const jump = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) > 256;
    x = jump ? ax : ax + (bx - ax) * f;
    y = jump ? ay : ay + (by - ay) * f;
    let dr = (br - ar) % 2048;
    if (dr > 1024) dr -= 2048;
    else if (dr < -1024) dr += 2048;
    orientation = (((ar + dr * f) % 2048) + 2048) % 2048;
    for (const sp of mt.poses) if (sp.c <= c) span = sp;
    moving = span?.moving ?? false;
  } else if (next) {
    // Paced to this tick's real length (ticks run 570 to 630 ms), so a steady walk never waits.
    const span = tick + 1 < tl.times.length ? tl.times[tick + 1] - t : TICK_MS;
    const took = moveMs(next.x - s.x, next.y - s.y, span);
    // Still moving at the next tick too: the client was paced to be exactly where it was recorded
    // then, so spread the move over the whole tick (never there early, standing, then off again).
    const after = tl.skips?.[tick + 2] ? undefined : track.samples[tick + 2];
    const keepsMoving = took > 0 && !!after && (after.x !== next.x || after.y !== next.y);
    [x, y] = moveAt(s.x, s.y, next.x, next.y, keepsMoving ? (dt * took) / span : dt, span);
    moving = took > 0 && (keepsMoving ? dt < span : dt < took);
    arrived = took > 0 && !moving;
    if (keepsMoving) {
      // Its pace this tick: faster than halfway from a walk to a run is a run.
      const d = Math.max(Math.abs(next.x - s.x), Math.abs(next.y - s.y));
      running = (d / span) * CYCLE_MS > (WALK_STEP + RUN_STEP) / 2 - 0.5;
    }
    orientation = turnAt(s.orientation, next.orientation, dt);
  }
  // The pose: moving in the moving pose recorded around this move; standing again in the next tick's.
  let pose = s.pose;
  let poseStart = s.poseStart;
  if (span) {
    pose = span.pose;
    poseStart = span.start;
  } else if (next && running && next.pose >= 0 && next.pose !== s.pose) {
    // Caught still in the walk it set off in, though it runs this tick: run, as the next tick shows,
    // so it never glides along at a run's pace with walking legs.
    pose = next.pose;
    poseStart = t;
  } else if (next && moving && s.x === track.samples[tick - 1]?.x && s.y === track.samples[tick - 1]?.y && next.pose !== s.pose) {
    // Set off after this sample: the pose it was caught in at the next one is the moving one.
    pose = next.pose;
    poseStart = t;
  } else if (next && arrived && next.pose !== s.pose) {
    pose = next.pose;
    poseStart = t + moveMs(next.x - s.x, next.y - s.y);
  }
  let seq = -1;
  let frame = -1;
  let tween: SeqTween | undefined;
  if (s.anim >= 0 && s.animStart > NO_START) {
    const tm = timing(s.anim);
    if (tm) {
      const p = seqFramePos(tm, (ms - s.animStart) / CYCLE_MS, false);
      if (p.frame >= 0) {
        seq = s.anim;
        frame = p.frame;
        tween = tweenOf(p);
      }
    }
  }
  let poseFrame = -1;
  let poseTween: SeqTween | undefined;
  if (pose >= 0 && poseStart > NO_START) {
    const tm = timing(pose);
    if (tm) {
      const p = seqFramePos(tm, (ms - poseStart) / CYCLE_MS, true);
      poseFrame = p.frame;
      poseTween = tweenOf(p);
    }
  }
  if (seq < 0 && poseFrame >= 0) {
    seq = pose;
    frame = poseFrame;
    tween = poseTween;
  }
  let spot = -1;
  let spotFrame = -1;
  if (s.spot >= 0 && s.spotStart > NO_START) {
    const tm = spotTiming(s.spot);
    if (tm) {
      const f = seqFrameAt(tm, (ms - s.spotStart) / CYCLE_MS, false);
      if (f >= 0) {
        spot = s.spot;
        spotFrame = f;
      }
    }
  }
  const spots: ActorState['spots'] = [];
  for (const sp of s.spots) {
    if (ms < sp.start) continue;
    const tm = spotTiming(sp.id);
    const f = tm ? seqFrameAt(tm, (ms - sp.start) / CYCLE_MS, false) : 0;
    if (f >= 0) spots.push({ id: sp.id, frame: f, height: sp.height });
  }
  if (spot < 0 && spots.length) {
    spot = spots[0].id;
    spotFrame = spots[0].frame;
  }
  return {
    key: track.key,
    npcId: s.npcId,
    ...(s.ov ? { ov: s.ov } : {}),
    look: s.look,
    x,
    y,
    orientation,
    plane: tl.planes[tick],
    seq,
    frame,
    tween,
    pose: poseFrame >= 0 ? pose : -1,
    poseFrame,
    poseTween: poseFrame >= 0 ? poseTween : undefined,
    spot,
    spotFrame,
    hpRatio: s.hpRatio,
    hpScale: s.hpScale,
    moving,
    spots,
    skull: s.skull,
    prayer: s.prayer,
    text: s.text,
  };
}
