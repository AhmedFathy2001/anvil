/**
 * Animations the server played on locs that came after the map loaded, as newer recordings carry
 * them (`la`: [x, y, plane, animId, frame] flattened, only on ticks where one changed). From an entry
 * the loc on that spot plays animId from that frame, stepping on (and looping) as the client steps
 * a loc's, until the next entry for the spot; animId -1 stops it (its plain model). Before the first
 * entry a loc has (an older recording, or a cut that begins mid-animation: `la` is a per-tick event
 * a window's first tick doesn't carry), the playback works it out as before (its own animation, or
 * olm.ts for the Great Olm's parts).
 */
import { CYCLE_MS, type SeqTiming } from './actors';
import type { DynamicLoc } from './planner';

/** One `la` entry. */
export interface LocAnimEntry {
  x: number;
  y: number;
  plane: number;
  seq: number;
  frame: number;
}

/** From `at` (ms) the loc on the spot plays `seq` from `frame` (seq -1: none). */
export interface RecordedLocAnim {
  at: number;
  seq: number;
  frame: number;
}

/** Entries kept per tick (a tick's whole list is dropped past it, as broken). */
const MAX_PER_TICK = 500;

/** Parses a frame's `la` list, at most MAX_PER_TICK; broken entries dropped. */
export function parseLocAnims(v: unknown): LocAnimEntry[] {
  if (!Array.isArray(v)) return [];
  const out: LocAnimEntry[] = [];
  for (let i = 0; i + 4 < v.length && out.length < MAX_PER_TICK; i += 5) {
    const [x, y, plane, seq, frame] = v.slice(i, i + 5);
    if (![x, y, plane, seq, frame].every((n) => typeof n === 'number' && Number.isInteger(n))) continue;
    if (plane < 0 || plane > 3 || seq < -1) continue;
    out.push({ x, y, plane, seq, frame: Math.max(0, frame) });
  }
  return out;
}

/** A loc's spot, as `la` names it. */
export const locSpotKey = (l: Pick<DynamicLoc, 'x' | 'y' | 'plane'>) => `${l.x},${l.y},${l.plane}`;

/** The recording's `la` entries by spot (locSpotKey), each list in time order; empty for an older recording. */
export function recordedLocAnims(frames: readonly (readonly unknown[])[], times: readonly number[]): Map<string, RecordedLocAnim[]> {
  const out = new Map<string, RecordedLocAnim[]>();
  frames.forEach((f, i) => {
    const ui = f[5] as { la?: unknown } | null | undefined;
    if (!ui || typeof ui !== 'object' || !('la' in ui)) return;
    const at = times[i] ?? (typeof f[0] === 'number' ? f[0] : 0);
    for (const e of parseLocAnims(ui.la)) {
      const k = locSpotKey(e);
      const list = out.get(k) ?? [];
      // A spot named twice in one tick: the later wins.
      if (list.length && list[list.length - 1].at === at) list.pop();
      list.push({ at, seq: e.seq, frame: e.frame });
      out.set(k, list);
    }
  });
  return out;
}

/** Every animation the recording names (prefetch fetches their frames). */
export function recordedLocSeqs(frames: readonly (readonly unknown[])[]): number[] {
  const out = new Set<number>();
  for (const f of frames) {
    const ui = f[5] as { la?: unknown } | null | undefined;
    if (!ui || typeof ui !== 'object' || !('la' in ui)) continue;
    for (const e of parseLocAnims(ui.la)) if (e.seq >= 0) out.add(e.seq);
  }
  return [...out];
}

/**
 * The entry driving loc `l` at `ms`: the last for its spot at or before `ms`, given since the loc
 * came (an entry for whatever stood there before isn't its); null when none has (infer instead).
 */
export function recordedLocAnimAt(anims: ReadonlyMap<string, readonly RecordedLocAnim[]>, l: DynamicLoc, ms: number): RecordedLocAnim | null {
  const list = anims.get(locSpotKey(l));
  if (!list) return null;
  const from = l.since ?? -Infinity;
  let found: RecordedLocAnim | null = null;
  for (const e of list) {
    if (e.at > ms) break;
    if (e.at >= from) found = e;
  }
  return found;
}

/**
 * Cycles into its animation an entry's loc is at `ms` (for three/dynamicLocs locFrameAt), started at
 * the frame it was recorded on: the frames before it, plus the time since.
 */
export function recordedLocCycles(e: RecordedLocAnim, tm: SeqTiming, ms: number): number {
  const first = Math.min(e.frame, Math.max(0, tm.lengths.length - 1));
  let into = 0;
  for (let i = 0; i < first; i++) into += tm.lengths[i];
  return into + Math.max(0, ms - e.at) / CYCLE_MS;
}
