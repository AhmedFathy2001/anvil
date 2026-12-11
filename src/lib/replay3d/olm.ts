/**
 * The Great Olm (Chambers of Xeric) as the client draws him. His head and claws are not NPCs that
 * animate (those, 7550..7555, are an invisible model the server aims at): they are locs, and the
 * server moves them by sending each one animations (LOC_ANIM), which the recorder doesn't see. It
 * does see the locs change (`dl`: rising, up, gone) and every projectile with where it left from,
 * and Olm's come out of his mouth, three tiles in front of the head and two to the side he faces.
 * From those this works out the animations the server sent, as the client would play them:
 *  - a part rises (its rise animation) while its rising loc stands, ending as it turns into the up one;
 *  - the head idles facing its middle, or one side, turns between them, and lunges at each attack
 *    (the projectile leaves as the head snaps forward, half way through the lunge: one tick in);
 *  - once both claws of the last phase are gone the head is enraged (its own set of the same moves);
 *  - a part sinks (its sink animation) just before it turns into its gone loc, instead of vanishing.
 * Pure functions over the recorded locs and shots, so they can be tested on their own.
 */
import { CYCLE_MS, TICK_MS } from './actors';
import type { DynamicLoc } from './planner';

/** Olm's parts: their locs while rising, up and gone, and the animations each plays. */
interface Part {
  rising: number;
  up: number;
  gone: number;
  rise: number;
  idle: number;
  sink: number;
}
const LEFT_CLAW: Part = { rising: 29883, up: 29884, gone: 29885, rise: 7354, idle: 7355, sink: 7370 };
const RIGHT_CLAW: Part = { rising: 29886, up: 29887, gone: 29888, rise: 7350, idle: 7351, sink: 7352 };
const HEAD: Part = { rising: 29880, up: 29881, gone: 29882, rise: 7335, idle: 7336, sink: 7348 };
const PARTS = [HEAD, LEFT_CLAW, RIGHT_CLAW];

/**
 * Where the head faces: 0 its middle, 1 the side its model's -x is on, 2 the +x side. A loc turned
 * 90 degrees (rotation 1) has -x to the north.
 */
type Facing = 0 | 1 | 2;
interface HeadSet {
  idle: [number, number, number];
  attack: [number, number, number];
  /** turn[from][to]; -1 for none. */
  turn: [[number, number, number], [number, number, number], [number, number, number]];
}
const HEAD_CALM: HeadSet = {
  idle: [7336, 7337, 7338],
  attack: [7345, 7346, 7347],
  turn: [
    [-1, 7339, 7341],
    [7340, -1, 7344],
    [7342, 7343, -1],
  ],
};
const HEAD_ENRAGED: HeadSet = {
  idle: [7374, 7376, 7375],
  attack: [7371, 7373, 7372],
  turn: [
    [-1, 7381, 7377],
    [7382, -1, 7380],
    [7378, 7379, -1],
  ],
};

/** Every animation a loc may be given here (prefetch fetches their frames with the loc). */
export function olmLocSeqs(locId: number): number[] {
  const part = PARTS.find((p) => p.rising === locId || p.up === locId);
  if (!part) return [];
  const out = [part.rise, part.idle, part.sink];
  if (part === HEAD) for (const s of [HEAD_CALM, HEAD_ENRAGED]) out.push(...s.idle, ...s.attack, ...s.turn.flat().filter((t) => t >= 0));
  return out;
}

/** From `at` (ms) the loc plays `seq`, started at `start` (ms). */
export interface LocAnimSegment {
  at: number;
  seq: number;
  start: number;
}

/** What of a shot this needs: where it left from (world, 1/128 tile) and when (ms). */
export type OlmShot = { fromX: number; fromY: number; start: number; still?: boolean };

/** Head and claw animations last two ticks (60 cycles); the rise is five. */
const MOVE_MS = 60 * CYCLE_MS;
const RISE_MS = 150 * CYCLE_MS;
/** The projectile leaves this long after the lunge starts (the head snaps forward 27 to 37 cycles in). */
const LUNGE_LEAD_MS = 30 * CYCLE_MS;
/** Shots this close together are one attack (Olm hits two players at once). */
const SAME_ATTACK_MS = TICK_MS / 2;
/** A head still up this long after its claws went is in the last phase, enraged. */
const ENRAGED_AFTER_MS = 5 * TICK_MS;

/** A loc's spot: parts keep it as they rise, stand and go. */
const slotOf = (l: DynamicLoc) => `${l.x},${l.y},${l.plane}`;
const keyOf = (l: DynamicLoc) => `${l.id},${l.x},${l.y},${l.plane},${l.type},${l.rotation}`;

/** A world offset from the head (tiles) in its model's own axes: [x (sideways), z (-z ahead)]. */
export function headLocal(dx: number, dy: number, rotation: number): [number, number] {
  // The loc model is turned rotation times by (x, z) -> (z, -x); turn back.
  let x = dx;
  let z = dy;
  for (let i = 0; i < (rotation & 3); i++) [x, z] = [-z, x];
  // (+ 0: no negative zero.)
  return [x + 0, z + 0];
}

/**
 * Which way the head faced for a shot leaving from (dx, dy) tiles off it, or null when it isn't its
 * mouth's. Its shots leave from the front row of the head's own 5 x 8 footprint, where nobody can
 * stand; a shot from the row in front of it is a player's (they stand right up against him). The
 * recorded tile is the footprint's middle as RuneLite takes it (three tiles in from its low edge,
 * four from its high one: dynamicLocs locOrigin), so the front row is 3 tiles ahead facing south or
 * west and 4 facing north or east.
 */
export function shotFacing(dx: number, dy: number, rotation: number): Facing | null {
  const [x, z] = headLocal(dx, dy, rotation);
  if (z !== (rotation & 2 ? -4 : -3) || Math.abs(x) > 2) return null;
  return x <= -1 ? 1 : x >= 1 ? 2 : 0;
}

interface Stay {
  loc: DynamicLoc;
  part: Part;
  /** First and last tick the loc stood. */
  from: number;
  to: number;
  /** The tick after `to` showed this part's gone loc on the same spot. */
  sank: boolean;
}

/**
 * The animations Olm's parts play, by loc (dynamicLocKey), worked out from the locs each tick and
 * the shots. A loc not listed plays its own.
 */
export function olmLocAnims(locsByTick: readonly (readonly DynamicLoc[])[], times: readonly number[], shots: readonly OlmShot[]): Map<string, LocAnimSegment[]> {
  const out = new Map<string, LocAnimSegment[]>();
  // Each part loc's stays, in order.
  const stays: Stay[] = [];
  const open = new Map<string, Stay>();
  for (let i = 0; i < locsByTick.length; i++) {
    const now = new Set<string>();
    for (const l of locsByTick[i] ?? []) {
      const part = PARTS.find((p) => p.rising === l.id || p.up === l.id);
      if (!part) continue;
      const k = keyOf(l);
      now.add(k);
      const s = open.get(k);
      if (s) s.to = i;
      else {
        const st: Stay = { loc: l, part, from: i, to: i, sank: false };
        open.set(k, st);
        stays.push(st);
      }
    }
    for (const [k, s] of open)
      if (!now.has(k)) {
        open.delete(k);
        s.sank = s.loc.id === s.part.up && (locsByTick[i] ?? []).some((l) => l.id === s.part.gone && slotOf(l) === slotOf(s.loc));
      }
  }
  if (!stays.length) return out;
  const at = (i: number) => times[Math.max(0, Math.min(times.length - 1, i))] ?? 0;
  // When a stay began (ms): when its loc came, or long before when it was there from the first tick.
  const began = (s: Stay) => (s.from > 0 ? (s.loc.since ?? at(s.from)) : at(0) - 60_000);
  const ended = (s: Stay) => at(s.to + 1);

  for (const s of stays) {
    const segs: LocAnimSegment[] = [];
    const b = began(s);
    if (s.loc.id === s.part.rising) {
      // Rising until it turns into the up loc on the same spot: the rise ends as it does.
      const next = stays.find((o) => o.part === s.part && o.loc.id === s.part.up && slotOf(o.loc) === slotOf(s.loc) && o.from === s.to + 1);
      const start = next ? Math.max(b, ended(s) - RISE_MS) : b;
      segs.push({ at: b, seq: s.part.rise, start });
      add(out, keyOf(s.loc), segs);
      continue;
    }
    segs.push({ at: b, seq: s.part.idle, start: b });
    if (s.part === HEAD) headMoves(s, segs, stays, shots, b, ended(s), at);
    if (s.sank) {
      const start = Math.max(b, ended(s) - MOVE_MS);
      cutFrom(segs, start);
      segs.push({ at: start, seq: s.part.sink, start });
    }
    add(out, keyOf(s.loc), segs);
  }
  return out;
}

/** The same loc standing again later (a phase on the same side): its segments follow the earlier ones. */
function add(out: Map<string, LocAnimSegment[]>, k: string, segs: LocAnimSegment[]): void {
  const had = out.get(k);
  out.set(k, had ? [...had, ...segs] : segs);
}

/** Drops what starts at or after `ms`. */
function cutFrom(segs: LocAnimSegment[], ms: number): void {
  while (segs.length > 1 && segs[segs.length - 1].at >= ms) segs.pop();
}

/** The head's turns and lunges while it stands (from `b` to `e`, ms), from the shots out of its mouth. */
function headMoves(s: Stay, segs: LocAnimSegment[], stays: readonly Stay[], shots: readonly OlmShot[], b: number, e: number, at: (i: number) => number): void {
  const hx = s.loc.x;
  const hy = s.loc.y;
  // Enraged once both claws standing with it have gone (the last phase).
  const claws = stays.filter((o) => o.part !== HEAD && o.loc.id === o.part.up && o.loc.plane === s.loc.plane && o.from <= s.to && o.to >= s.from && Math.abs(o.loc.x - hx) + Math.abs(o.loc.y - hy) <= 8);
  const left = claws.filter((o) => o.part === LEFT_CLAW);
  const right = claws.filter((o) => o.part === RIGHT_CLAW);
  // (Before the last phase the head sinks a tick or two after its claws instead.)
  const clawsGone = left.length && right.length && left.every((o) => o.sank) && right.every((o) => o.sank) ? Math.max(...claws.map((o) => at(o.to + 1))) : Infinity;
  const enragedAt = e - clawsGone > ENRAGED_AFTER_MS ? clawsGone : Infinity;
  const setAt = (ms: number) => (ms >= enragedAt ? HEAD_ENRAGED : HEAD_CALM);

  const attacks: { start: number; facing: Facing }[] = [];
  for (const sh of shots) {
    if (sh.still || !(sh.start > b && sh.start < e)) continue;
    const f = shotFacing((sh.fromX >> 7) - hx, (sh.fromY >> 7) - hy, s.loc.rotation);
    if (f === null) continue;
    const last = attacks[attacks.length - 1];
    if (last && Math.abs(sh.start - last.start) < SAME_ATTACK_MS) continue;
    attacks.push({ start: sh.start, facing: f });
  }
  attacks.sort((x, y) => x.start - y.start);

  let facing: Facing = 0;
  let free = b;
  let enraged = false;
  for (const a of attacks) {
    let lunge = Math.max(free, a.start - LUNGE_LEAD_MS);
    if (!enraged && lunge >= enragedAt) {
      enraged = true;
      const t = Math.max(free, enragedAt);
      segs.push({ at: t, seq: HEAD_ENRAGED.idle[facing], start: t });
    }
    let set = setAt(lunge);
    if (a.facing !== facing) {
      // The whole turn, then the lunge: the server gives the turn and the client plays every frame
      // of it, never cut short (no room before the lunge: the lunge waits for it).
      const turn = Math.max(free, lunge - MOVE_MS);
      cutFrom(segs, turn);
      segs.push({ at: turn, seq: setAt(turn).turn[facing][a.facing], start: turn });
      lunge = turn + MOVE_MS;
      set = setAt(lunge);
      facing = a.facing;
    }
    segs.push({ at: lunge, seq: set.attack[facing], start: lunge });
    free = lunge + MOVE_MS;
    segs.push({ at: free, seq: set.idle[facing], start: free });
  }
  if (!enraged && enragedAt < e) {
    const t = Math.max(free, enragedAt);
    segs.push({ at: t, seq: HEAD_ENRAGED.idle[facing], start: t });
  }
}

/** Whether a shot left from the mouth of an Olm head standing in `locs` (that tick's). */
export function olmMouthShot(sh: Pick<OlmShot, 'fromX' | 'fromY'>, locs: readonly DynamicLoc[]): boolean {
  return locs.some((l) => (l.id === HEAD.up || l.id === HEAD.rising) && shotFacing((sh.fromX >> 7) - l.x, (sh.fromY >> 7) - l.y, l.rotation) !== null);
}

/** The segment playing at `ms`, or null before the first. */
export function locAnimAt(segs: readonly LocAnimSegment[], ms: number): LocAnimSegment | null {
  let found: LocAnimSegment | null = null;
  for (const s of segs) {
    if (s.at > ms) break;
    found = s;
  }
  return found;
}
