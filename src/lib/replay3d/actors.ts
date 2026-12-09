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
 *    rs/movement.ts, one cycle at a time, and snapped back if it drifts more than two tiles from
 *    where it was recorded), the action's frame (which places the animation exactly and tells a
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
import { MoveType, Mover } from './rs/movement';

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
 *
 * As the client steps it: each cycle bumps a counter from 0 and the frame moves on once the counter
 * is past the frame's length (then the counter is 1), so the frame a seq starts or wraps on shows
 * one cycle longer than its length and a whole play lasts one cycle more than the lengths add up to.
 */
export function seqFrameAt(t: SeqTiming, cycles: number, loop: boolean): number {
  const n = t.lengths.length;
  if (n === 0) return -1;
  const total = seqDurationCycles(t);
  if (total <= 0) return 0;
  const c = Math.max(0, cycles);
  const play = total + 1;
  if (c < play) return frameIn(t.lengths, 0, Math.max(0, c - 1));
  if (loop) return frameIn(t.lengths, 0, Math.max(0, (c % play) - 1));
  if (t.frameStep <= 0 || t.frameStep > n) return -1;
  const loopStart = n - t.frameStep;
  let loopLen = 1;
  for (let i = loopStart; i < n; i++) loopLen += t.lengths[i];
  const over = c - play;
  const loops = Math.floor(over / loopLen) + 1;
  if (t.looping && loops >= t.maxLoops) return -1;
  return frameIn(t.lengths, loopStart, Math.max(0, (over % loopLen) - 1));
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
}

export interface SpotSample {
  id: number;
  /** Raised this far (1/128 tile) above the actor's feet. */
  height: number;
  start: number;
}

export interface ActorTrack {
  key: string;
  /** The client's path stepping replayed from true tiles (recordings that have them). */
  sim?: SimPath;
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

/** Where an actor moved by the client's path stepping is at every cycle of its track. */
export interface SimPath {
  /** The first cycle (ms / CYCLE_MS from replay start) the arrays hold. */
  from: number;
  x: Float64Array;
  y: Float64Array;
  rotation: Int16Array;
  /** 1 when that cycle moved it. */
  moved: Uint8Array;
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
  for (const track of tracks.values()) {
    // Positions come straight from the recorded ones (the client's own, each tick): a re-stepped path
    // drifted from them and snapped back every tick. simulate() stays for a later, measured return.
    void simulate;
  }
  return tl;
}

/**
 * When an action recorded at `frame` started: the same play goes on while the frame keeps moving
 * forward (or holds), and a frame that went back (or a new id, or missed ticks) is a new play,
 * placed so that the recorded frame is the one showing at the tick.
 */
function framedStart(prev: ActorSample | undefined, anim: number, frame: number, t: number, tm: SeqTiming, skipped: boolean): number {
  const placed = t - seqCyclesTo(tm, frame) * CYCLE_MS;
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
 * Replays the client's path stepping for one actor across its whole track: at each tick the true
 * tile it was recorded at goes into the path queue (a two-tile move as two run steps, a longer one
 * as a jump), then the mover steps one cycle at a time. Standing, it turns to the recorded facing.
 */
/** How much of a correction is still left to ease out after each cycle (about 8 cycles). */
const EASE = 0.7;

function simulate(tl: Timeline, track: ActorTrack, opts: TimelineOptions): SimPath | undefined {
  const first = track.samples[track.first]!;
  const npc = first.npcId;
  const size = npc >= 0 ? Math.max(1, opts.size?.(npc) ?? 1) : 1;
  const turn = npc >= 0 ? (opts.turnSpeed?.(npc) ?? 32) : 32;
  const from = Math.round(tl.times[track.first] / CYCLE_MS);
  const endMs = track.last + 1 < tl.times.length ? tl.times[track.last + 1] : tl.times[track.last] + TICK_MS;
  const n = Math.max(1, Math.round(endMs / CYCLE_MS) - from + 1);
  // Bounded by the ticks it spans (buildTimeline already bounds the gaps; this is the backstop).
  if (n > (track.last - track.first + 2) * MAX_CYCLE_GAP) return undefined;
  const out: SimPath = { from, x: new Float64Array(n), y: new Float64Array(n), rotation: new Int16Array(n), moved: new Uint8Array(n) };
  const m = new Mover(first.x, first.y, first.orientation, turn, size);
  let lastX = -1;
  let lastY = -1;
  let offX = 0;
  let offY = 0;
  let next = track.first;
  for (let c = 0; c < n; c++) {
    const cycle = from + c;
    // Ticks that land on this cycle: queue their step (and correct a drift) before it steps.
    while (next <= track.last && Math.round(tl.times[next] / CYCLE_MS) <= cycle) {
      const s = track.samples[next];
      if (s && !s.filled) {
        const errX = s.x - m.x;
        const errY = s.y - m.y;
        if (tl.skips[next] > 0 || Math.max(Math.abs(errX), Math.abs(errY)) > 256) {
          m.place(s.x, s.y);
          lastX = lastY = -1;
          offX = offY = 0;
        } else if (errX || errY) {
          // The recorded spot is where the client really had it: move there, and ease the drawn
          // position over a few cycles so the correction doesn't show as a hop.
          m.x = s.x;
          m.y = s.y;
          offX -= errX;
          offY -= errY;
          // Steps it has already passed come off the queue (it would walk back to them).
          while (m.pathLength > 1) {
            const ox = m.pathX[m.pathLength - 1] * 128 + size * 64;
            const oy = m.pathY[m.pathLength - 1] * 128 + size * 64;
            const nx = m.pathX[m.pathLength - 2] * 128 + size * 64;
            const ny = m.pathY[m.pathLength - 2] * 128 + size * 64;
            if (Math.max(Math.abs(nx - m.x), Math.abs(ny - m.y)) > Math.max(Math.abs(nx - ox), Math.abs(ny - oy))) break;
            m.pathLength--;
          }
        }
        if (s.tileX != null && s.tileY != null) {
          const tx = s.tileX;
          const ty = s.tileY;
          if (lastX < 0) {
            if (m.x !== tx * 128 + size * 64 || m.y !== ty * 128 + size * 64) m.queue(tx, ty, MoveType.WALK);
          } else {
            const dx = tx - lastX;
            const dy = ty - lastY;
            const d = Math.max(Math.abs(dx), Math.abs(dy));
            if (d === 1) m.queue(tx, ty, MoveType.WALK);
            else if (d === 2) {
              m.queue(lastX + Math.sign(dx), lastY + Math.sign(dy), MoveType.RUN);
              m.queue(tx, ty, MoveType.RUN);
            } else if (d > 2) m.place(tx * 128 + size * 64, ty * 128 + size * 64);
          }
          lastX = tx;
          lastY = ty;
        }
        if (m.pathLength === 0) m.orientation = s.orientation;
      }
      next++;
    }
    m.cycle();
    offX = Math.abs(offX) < 1 ? 0 : offX * EASE;
    offY = Math.abs(offY) < 1 ? 0 : offY * EASE;
    out.x[c] = m.x + offX;
    out.y[c] = m.y + offY;
    out.rotation[c] = m.rotation;
    out.moved[c] = m.moved || m.pathLength > 0 ? 1 : 0;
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
  const sim = track.sim;
  if (sim) {
    const c = ms / CYCLE_MS - sim.from;
    const i = Math.max(0, Math.min(sim.x.length - 1, Math.floor(c)));
    // Cycle i's position is where it stands after that cycle; draw it between i-1 and i.
    const f = Math.max(0, Math.min(1, c - i));
    const px = i > 0 ? sim.x[i - 1] : sim.x[0];
    const py = i > 0 ? sim.y[i - 1] : sim.y[0];
    const pr = i > 0 ? sim.rotation[i - 1] : sim.rotation[0];
    const jump = Math.max(Math.abs(sim.x[i] - px), Math.abs(sim.y[i] - py)) > 256;
    x = jump ? sim.x[i] : px + (sim.x[i] - px) * f;
    y = jump ? sim.y[i] : py + (sim.y[i] - py) * f;
    let dr = (sim.rotation[i] - pr) & 2047;
    if (dr > 1024) dr -= 2048;
    orientation = (pr + dr * f + 2048) % 2048;
    moving = sim.moved[i] === 1;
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
  if (sim) {
    const movedAt = (k: number) => {
      const j = Math.round(tl.times[k] / CYCLE_MS) - sim.from;
      return j >= 0 && j < sim.moved.length ? sim.moved[j] === 1 : false;
    };
    if (moving !== movedAt(tick)) {
      const nx = track.samples[tick + 1];
      if (nx && tick + 1 < tl.times.length && moving === movedAt(tick + 1)) pose = nx.pose;
      else {
        // The pose it was last recorded in while doing the same (moving or standing), if any.
        for (let k = tick - 1; k >= track.first; k--) {
          const o = track.samples[k];
          if (o && !o.filled && movedAt(k) === moving) {
            pose = o.pose;
            break;
          }
        }
      }
      poseStart = t;
    }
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
  if (s.anim >= 0 && s.animStart > NO_START) {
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
  if (pose >= 0 && poseStart > NO_START) {
    const tm = timing(pose);
    if (tm) poseFrame = seqFrameAt(tm, (ms - poseStart) / CYCLE_MS, true);
  }
  if (seq < 0 && poseFrame >= 0) {
    seq = pose;
    frame = poseFrame;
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
    spots,
    skull: s.skull,
    prayer: s.prayer,
    text: s.text,
  };
}
