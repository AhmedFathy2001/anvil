/**
 * Other actors' movement between recorded ticks, stepped by the client's own rules (rs/movement.ts)
 * instead of a straight slide from one tick's spot to the next.
 *
 * What a recording has per actor and tick: where the client drew it (x/y, 1/128 tile) and its true
 * tile (the newest step the server sent, the head of the client's path queue). Between two ticks the
 * client moves the drawn spot toward the oldest queued step, a cycle (20 ms) at a time: 4 units a
 * cycle walking, 8 running, 6/8 (12/16 running) once more than two/three steps are queued, 2 (4
 * running) while still turning to the way it goes. So a walker stays a step behind its true tile and
 * catches up in bursts, a runner goes 8 units a cycle (a little under its two tiles a tick) and
 * speeds up for a few cycles every few ticks, and a diagonal leg ends in a straight one.
 *
 * Measured against 19 recordings (scoreTrack, below), these matter, besides the speeds above:
 *  - a knight's-move run (two tiles one way, one the other) is two steps, straight then diagonal;
 *    other runs are one two-tile step;
 *  - the tick's new tile is queued one cycle after the tick is sampled;
 *  - an actor facing something else while it moves (it was recorded turned away from its way) keeps
 *    that facing and does not slow down to turn;
 *  - an actor first seen part way along, or more than the client's reach (256 units) behind its
 *    next step, had steps queued that the recording missed: they are filled in (bridge);
 *  - an actor that acts and was recorded short of where the rules take it was held in place by its
 *    animation: the hold that fits best (from the tick's start, or up to its end) is used, and the
 *    held cycles are made up afterwards at 8 a cycle.
 *
 * `stepTrack` replays that per tick: at each recorded tick it puts the actor where it was drawn
 * (dropping the steps it has already passed), queues the tick's true tile, and steps cycle by cycle to
 * the next tick. What is left between that and the next recorded spot (usually a few units) is spread
 * over the tick, so the drawn path still passes through every recorded spot and each tick is computed
 * from the recording alone (scrubbing shows the same as playing).
 *
 * `scoreTrack` measures the rules against a recording: from tick k's drawn spot and the true tiles
 * seen so far it predicts the drawn spot at tick k+1 and k+2 and compares with the recorded ones.
 */
import { MoveType, Mover } from './rs/movement';

/** One recorded tick of one actor that carries its true tile. */
export interface MotionSample {
  /** The client cycle the tick was recorded at. */
  cycle: number;
  x: number;
  y: number;
  orientation: number;
  tileX: number;
  tileY: number;
  /** Doing an action animation this tick (some hold the actor in place while they play). */
  acting?: boolean;
}

export interface MotionRules {
  /** Which two-tile steps are queued as two one-tile steps (else one two-tile step), both running:
   * 'knight' only a knight's move, through the straight neighbour first; 'knightDiag' the same
   * through the diagonal one; 'half' every run, through the tile half way (rounded toward the start);
   * 'diagonal' every run, through the diagonal neighbour first. */
  runSplit: false | 'half' | 'diagonal' | 'knight' | 'knightDiag';
  /** The longest step (tiles) the client still walks; a longer one is a jump to the new tile. */
  jumpTiles: number;
  /** Cycles stepped before the tick's new tile is queued (0: it is queued before the first). */
  queueLag: number;
  /** Half pace while turning (see Mover.slowTurn). */
  slowTurn: boolean;
  /** An actor first seen (or seen again) short of its true tile gets the steps in between queued. */
  seed: boolean;
  /** An actor drawn facing away from the way it moves faces that way all tick (and keeps its pace). */
  faceInfer: boolean;
  /** While acting, an actor that the record shows stopped short is held for the cycles that fit it
   * best (at the start of the tick or its end), as the client holds it for some animations. */
  stallFit: boolean;
  /** Held cycles are made up for afterwards at the catch-up pace (Mover.catchUp). */
  catchUp: boolean;
}

export const DEFAULT_RULES: MotionRules = { runSplit: 'knight', jumpTiles: 2, queueLag: 1, slowTurn: true, seed: true, faceInfer: true, stallFit: true, catchUp: true };

export interface ActorBody {
  /** Size in tiles (an npc's square; players 1). */
  size: number;
  /** Units a cycle it turns (players 32). */
  turnSpeed: number;
}

const PLAYER: ActorBody = { size: 1, turnSpeed: 32 };

/** An actor's mover and the last true tile it was sent. */
class Track {
  lastX = -1;
  lastY = -1;
  constructor(
    readonly m: Mover,
    readonly body: ActorBody,
    readonly rules: MotionRules,
  ) {
    m.slowTurn = rules.slowTurn;
    m.catchUp = rules.catchUp;
  }

  centre(s: { x: number; y: number }): [number, number] {
    return [s.x * 128 + this.body.size * 64, s.y * 128 + this.body.size * 64];
  }

  /** Queues the tick's true tile (the steps it takes to get there), or jumps there. */
  receive(tx: number, ty: number): void {
    const m = this.m;
    if (this.lastX < 0) {
      this.lastX = tx;
      this.lastY = ty;
      const [cx, cy] = this.centre({ x: tx, y: ty });
      if (m.x === cx && m.y === cy) return;
      // Seen first part way along: the client had the steps from where it is drawn to its true tile
      // queued already (bridge() adds the ones in between).
      const far = Math.max(Math.abs(cx - m.x), Math.abs(cy - m.y)) > 160;
      this.push(tx, ty, far ? MoveType.RUN : MoveType.WALK);
      if (this.rules.seed) this.bridge();
      return;
    }
    const dx = tx - this.lastX;
    const dy = ty - this.lastY;
    const d = Math.max(Math.abs(dx), Math.abs(dy));
    if (d === 0) return;
    if (d > this.rules.jumpTiles) {
      const [cx, cy] = this.centre({ x: tx, y: ty });
      m.place(cx, cy);
    } else if (d === 1) this.push(tx, ty, MoveType.WALK);
    else if (d === 2 && this.rules.runSplit && (!this.rules.runSplit.startsWith('knight') || (Math.abs(dx) !== Math.abs(dy) && dx !== 0 && dy !== 0))) {
      const half = this.rules.runSplit === 'half' || this.rules.runSplit === 'knight';
      this.push(this.lastX + (half ? Math.trunc(dx / 2) : Math.sign(dx)), this.lastY + (half ? Math.trunc(dy / 2) : Math.sign(dy)), MoveType.RUN);
      this.push(tx, ty, MoveType.RUN);
    } else this.push(tx, ty, MoveType.RUN);
    this.lastX = tx;
    this.lastY = ty;
    if (this.rules.seed) this.bridge();
  }

  /**
   * When the oldest queued step is more than the client's 256 units from where the actor is drawn
   * (it would jump there), the actor was sent steps the recording missed (it came into view part way
   * along, or was recorded only every other tick): queues the steps in between, two tiles at a time
   * where that stays within reach. Farther than 8 tiles is a real jump and is left alone.
   */
  bridge(): void {
    const m = this.m;
    if (m.pathLength === 0 || m.pathLength >= 9) return;
    const half = this.body.size * 64;
    const tx = m.pathX[m.pathLength - 1];
    const ty = m.pathY[m.pathLength - 1];
    const type = m.pathType[m.pathLength - 1];
    const within = (x: number, y: number, ax: number, ay: number) => Math.max(Math.abs(x * 128 + half - ax), Math.abs(y * 128 + half - ay)) <= 256;
    if (within(tx, ty, m.x, m.y)) return;
    if (Math.max(Math.abs(tx * 128 + half - m.x), Math.abs(ty * 128 + half - m.y)) > 8 * 128) return;
    const add: [number, number][] = [];
    let px = m.x;
    let py = m.y;
    let x = Math.round((m.x - half) / 128);
    let y = Math.round((m.y - half) / 128);
    while (!within(tx, ty, px, py) && add.length + m.pathLength < 9) {
      let nx = x + Math.sign(tx - x) * Math.min(2, Math.abs(tx - x));
      let ny = y + Math.sign(ty - y) * Math.min(2, Math.abs(ty - y));
      if (!within(nx, ny, px, py)) {
        nx = x + Math.sign(tx - x);
        ny = y + Math.sign(ty - y);
      }
      if (nx === tx && ny === ty) break;
      add.push([nx, ny]);
      x = nx;
      y = ny;
      px = x * 128 + half;
      py = y * 128 + half;
    }
    // Older than every queued step: the first to walk goes last in the queue.
    const n = m.pathLength;
    for (let k = 0; k < add.length; k++) {
      const at = n + add.length - 1 - k;
      m.pathX[at] = add[k][0];
      m.pathY[at] = add[k][1];
      m.pathType[at] = type;
    }
    m.pathLength = n + add.length;
  }

  private push(x: number, y: number, type: MoveType): void {
    this.m.queue(x, y, type);
  }

  /** Puts the actor where it was drawn and drops the steps it has already reached. */
  resync(x: number, y: number): void {
    const m = this.m;
    m.x = x;
    m.y = y;
    while (m.pathLength > 0) {
      const [ox, oy] = this.centre({ x: m.pathX[m.pathLength - 1], y: m.pathY[m.pathLength - 1] });
      if (ox === x && oy === y) {
        m.pathLength--;
        continue;
      }
      if (m.pathLength < 2) break;
      const [nx, ny] = this.centre({ x: m.pathX[m.pathLength - 2], y: m.pathY[m.pathLength - 2] });
      if (Math.max(Math.abs(nx - x), Math.abs(ny - y)) > Math.max(Math.abs(nx - ox), Math.abs(ny - oy))) break;
      m.pathLength--;
    }
    if (this.rules.seed) this.bridge();
  }
}

/** Where the actor is after each cycle of one tick, stepped by the client's rules. */
export interface TickPath {
  /** Positions after cycle 1..n (index c-1), with what was left to the next recorded spot spread in. */
  x: Float64Array;
  y: Float64Array;
  /** Facing after each cycle (0-2048, not wrapped: blend neighbours the short way). */
  rotation: Float32Array;
  /** 1 where that cycle moved it (by the rules, before the spread-in correction). */
  moved: Uint8Array;
  /** 1 where it stepped at a run's pace (8 units a cycle or more). */
  fast: Uint8Array;
  /** The correction spread over the tick (recorded next spot minus where the rules put it). */
  errX: number;
  errY: number;
}

/** Turn units between two facings, the short way (0-1024). */
function turnGap(a: number, b: number): number {
  const d = (a - b) & 2047;
  return d > 1024 ? 2048 - d : d;
}

/**
 * Steps a track over one tick, from sample `s` (where it has been put back on the record) toward `nx`
 * over `n` cycles; `queued` says s's tile is already queued. Fills `p` when given.
 */
function runTick(t: Track, s: MotionSample, nx: MotionSample, n: number, queued: boolean, fit: boolean, p?: TickPath): void {
  const rules = t.rules;
  const m = t.m;
  if (!queued && rules.queueLag === 0) t.receive(s.tileX, s.tileY);
  m.facing = -1;
  // Held by an animation: of no hold, holds from the start and holds to the end, the one that puts
  // it nearest where it was drawn next (only when it acts, and only a clear improvement counts).
  let from = 0;
  let to = 0;
  if (fit && rules.stallFit && (s.acting || nx.acting)) {
    const miss = (a: number, b: number) => {
      const d = cloneTrack(t);
      cycles(d, s, nx, n, undefined, a, b);
      return Math.max(Math.abs(d.m.x - nx.x), Math.abs(d.m.y - nx.y));
    };
    const none = miss(0, 0);
    if (none > 16) {
      let best = none;
      for (let k = 1; k <= n; k++) {
        for (const [a, b] of [[0, k], [n - k, n]] as const) {
          const e = miss(a, b);
          if (e < best) {
            best = e;
            from = a;
            to = b;
          }
        }
      }
      if (none - best < 12) from = to = 0;
    }
  }
  // Facing something while it moves (the recording shows it turned away from the way it went):
  // it keeps facing that and does not slow to turn. Decided by a dry run of the tick.
  if (rules.faceInfer && (m.pathLength > 0 || rules.queueLag > 0)) {
    const dry = cloneTrack(t);
    cycles(dry, s, nx, n, undefined, from, to);
    if (dry.m.pathLength > 0 || dry.m.moved || dry.m.x !== m.x || dry.m.y !== m.y) {
      if (turnGap(dry.m.rotation, nx.orientation) > 128) m.facing = nx.orientation & 2047;
    }
  }
  cycles(t, s, nx, n, p, from, to);
  m.facing = -1;
}

/** Steps `n` cycles, held in place over cycles [holdFrom, holdTo). */
function cycles(t: Track, s: MotionSample, nx: MotionSample, n: number, p: TickPath | undefined, holdFrom = 0, holdTo = 0): void {
  const m = t.m;
  const lag = t.rules.queueLag > 0 ? Math.min(t.rules.queueLag, n) : -1;
  for (let c = 0; c < n; c++) {
    m.hold = c >= holdFrom && c < holdTo;
    if (c === lag) t.receive(s.tileX, s.tileY);
    const bx = m.x;
    const by = m.y;
    // Standing, it turns toward the facing it is drawn with at the next tick.
    if (m.pathLength === 0) m.orientation = nx.orientation & 2047;
    m.cycle();
    if (p) {
      p.x[c] = m.x;
      p.y[c] = m.y;
      p.rotation[c] = m.rotation;
      p.moved[c] = m.moved ? 1 : 0;
      p.fast[c] = Math.max(Math.abs(m.x - bx), Math.abs(m.y - by)) >= 8 ? 1 : 0;
    }
  }
  m.hold = false;
  if (lag >= n) t.receive(s.tileX, s.tileY);
}

/** Puts a track back on a recorded tick: its spot and facing, its tile queued when it comes at once. */
function startTick(t: Track, s: MotionSample): void {
  if (t.rules.queueLag === 0) t.receive(s.tileX, s.tileY);
  t.resync(s.x, s.y);
  t.m.rotation = s.orientation & 2047;
  t.m.orientation = t.m.rotation;
}

/**
 * Steps one actor through every tick of its track (samples in tick order; `follows[i]` says sample
 * i+1 is the very next tick after sample i). Returns one TickPath per sample, from it to the next
 * (undefined for the last sample and where the next tick is missing).
 */
export function stepTrack(
  samples: readonly MotionSample[],
  body: ActorBody = PLAYER,
  rules: MotionRules = DEFAULT_RULES,
  follows?: readonly boolean[],
  /** Also step the last sample's tick (30 cycles, by the rules alone): it walks on as it leaves. */
  tail = false,
): (TickPath | undefined)[] {
  const out: (TickPath | undefined)[] = new Array(samples.length).fill(undefined);
  let tr: Track | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!tr || (follows && !follows[i - 1])) tr = newTrack(s, body, rules);
    startTick(tr, s);
    const nx = samples[i + 1];
    if (!nx || (follows && !follows[i])) {
      if (tail && i === samples.length - 1) {
        const p = newPath(30);
        runTick(tr, s, { ...s, cycle: s.cycle + 30 }, 30, true, false, p);
        out[i] = p;
      } else if (rules.queueLag > 0) tr.receive(s.tileX, s.tileY);
      continue;
    }
    const n = Math.max(1, Math.min(300, nx.cycle - s.cycle));
    const p = newPath(n);
    runTick(tr, s, nx, n, true, true, p);
    p.errX = nx.x - tr.m.x;
    p.errY = nx.y - tr.m.y;
    // A big miss (a jump it didn't make, a path it wasn't sent) is not a correction to ease in.
    const big = Math.max(Math.abs(p.errX), Math.abs(p.errY)) > 256;
    let errR = ((nx.orientation - tr.m.rotation) & 2047) as number;
    if (errR > 1024) errR -= 2048;
    // Spread over the tick; but where the rules kept it standing all tick, the miss is a move that
    // began late (it set off a cycle or so before the next tick was recorded): made at a walk's pace
    // at the end of the tick, not a creep across all of it.
    let still = true;
    for (let c = 0; c < n && still; c++) still = Math.abs(p.x[c] - s.x) < 1 && Math.abs(p.y[c] - s.y) < 1;
    const late = still ? Math.min(n, Math.max(1, Math.ceil(Math.max(Math.abs(p.errX), Math.abs(p.errY)) / 4))) : n;
    for (let c = 0; c < n; c++) {
      const k = (c + 1) / n;
      if (!big) {
        const kp = Math.max(0, (c + 1 - (n - late)) / late);
        p.x[c] += p.errX * kp;
        p.y[c] += p.errY * kp;
      }
      p.rotation[c] = (((p.rotation[c] + errR * k) % 2048) + 2048) % 2048;
    }
    out[i] = p;
  }
  return out;
}

function newPath(n: number): TickPath {
  return { x: new Float64Array(n), y: new Float64Array(n), rotation: new Float32Array(n), moved: new Uint8Array(n), fast: new Uint8Array(n), errX: 0, errY: 0 };
}

function newTrack(s: MotionSample, body: ActorBody, rules: MotionRules): Track {
  return new Track(new Mover(s.x, s.y, s.orientation, body.turnSpeed, body.size), body, rules);
}

/** One prediction from a recorded tick. */
export interface ScoredTick {
  /** Index of the tick predicted from. */
  from: number;
  /** Chebyshev error (1/128 tile) one tick ahead, and two (NaN when there is no tick k+2). */
  err1: number;
  err2: number;
  /** Whether the recorded spot changed over that tick. */
  moving: boolean;
}

/**
 * From each tick's drawn spot and the true tiles so far, predicts the drawn spot one and two ticks on
 * with the rules (no correction toward the recorded spots) and compares with the recorded ones.
 */
export function scoreTrack(samples: readonly MotionSample[], body: ActorBody = PLAYER, rules: MotionRules = DEFAULT_RULES, follows?: readonly boolean[]): ScoredTick[] {
  const out: ScoredTick[] = [];
  let tr: Track | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!tr || (follows && !follows[i - 1])) tr = newTrack(s, body, rules);
    startTick(tr, s);
    const a = samples[i + 1];
    if (!a || (follows && !follows[i])) {
      if (rules.queueLag > 0) tr.receive(s.tileX, s.tileY);
      continue;
    }
    // A copy runs on two ticks; the track itself only to the next (where it is put back on the record).
    const copy = cloneTrack(tr);
    runTick(copy, s, a, a.cycle - s.cycle, true, true);
    const err1 = Math.max(Math.abs(copy.m.x - a.x), Math.abs(copy.m.y - a.y));
    let err2 = NaN;
    const b = samples[i + 2];
    if (b && (!follows || follows[i + 1])) {
      runTick(copy, a, b, b.cycle - a.cycle, false, false);
      err2 = Math.max(Math.abs(copy.m.x - b.x), Math.abs(copy.m.y - b.y));
    }
    out.push({ from: i, err1, err2, moving: a.x !== s.x || a.y !== s.y });
    runTick(tr, s, a, a.cycle - s.cycle, true, true);
  }
  return out;
}

function cloneTrack(t: Track): Track {
  const m = new Mover(t.m.x, t.m.y, t.m.rotation, t.m.turnSpeed, t.m.size);
  m.orientation = t.m.orientation;
  m.slowTurn = t.m.slowTurn;
  m.facing = t.m.facing;
  m.stalled = t.m.stalled;
  m.catchUp = t.m.catchUp;
  m.pathX.set(t.m.pathX);
  m.pathY.set(t.m.pathY);
  m.pathType.set(t.m.pathType);
  m.pathLength = t.m.pathLength;
  const c = new Track(m, t.body, t.rules);
  c.lastX = t.lastX;
  c.lastY = t.lastY;
  return c;
}

/** The median and 90th percentile of a list (0 when empty). */
export function spread(v: readonly number[]): { median: number; p90: number; n: number } {
  const s = v.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  const at = (p: number) => (s.length ? s[Math.floor((s.length - 1) * p)] : 0);
  return { median: at(0.5), p90: at(0.9), n: s.length };
}
