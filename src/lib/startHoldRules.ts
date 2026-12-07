// Holding a start for everyone's starting stats: the pure half of lib/weeklyStart and the
// start-line hold in lib/eventLifecycle.
//
// A competition or board used to go live at its start time whether or not anybody's starting stats
// had been read, and then took them over the next minutes. Created a few minutes after its own start
// time, nothing was read at all until the sweep came round: the Discord post said "Live now" and the
// standings had no starting line for most of the roster.
//
// Now the start waits for them: the reads begin before the start (PRESTART_LEAD_MS), and if the start
// time comes with players still being read, the start is pushed a little ahead each minute, the way
// the team-readiness hold already does, until they are in. Once it starts, gains count from that
// moment. It never waits on somebody whose read already came back empty (a 404, a new name), and it
// stops waiting START_HOLD_CAP_MS after it was first held: anybody still missing then is taken after
// the start, as before.
//
// No database here, so the rules are tested directly (tests/start-hold.test.ts).

/** Each held minute pushes the start this far ahead of now, so the date never lapses while held. */
export const START_HOLD_STEP_MS = 2 * 60_000;
/** The longest a start waits for starting stats, from when it was first held. */
export const START_HOLD_CAP_MS = 5 * 60_000;

export type StartStep =
  /** Not yet (still reading, or ready and waiting for the start time). */
  | { kind: 'early' }
  /** Players still being read: push the start to `until`; `heldFrom` is when the hold began. */
  | { kind: 'hold'; heldFrom: number; until: number }
  /** Go: the start moment is `at` (the start time, or now when it was held). */
  | { kind: 'start'; at: number };

/**
 * What one tick does with a start.
 *
 * `waiting` counts players who should have a starting line, have none, and whose read hasn't come
 * back empty: the ones worth waiting for.
 */
export function startStep(args: { startMs: number; heldFromMs: number | null; nowMs: number; waiting: number }): StartStep {
  const { startMs, heldFromMs, nowMs, waiting } = args;
  if (heldFromMs == null) {
    if (startMs - nowMs > START_HOLD_STEP_MS) return { kind: 'early' };
    // Imminent with players still out: hold now, while the date is still ahead, so nothing that reads
    // the date ever sees it started. A start already in the past (made after its own start time) is
    // held from now, so it still gets its full wait.
    if (waiting > 0) return { kind: 'hold', heldFrom: Math.max(startMs, nowMs), until: nowMs + START_HOLD_STEP_MS };
    if (startMs > nowMs) return { kind: 'early' };
    return { kind: 'start', at: startMs };
  }
  if (waiting > 0 && nowMs - heldFromMs < START_HOLD_CAP_MS) {
    return { kind: 'hold', heldFrom: heldFromMs, until: nowMs + START_HOLD_STEP_MS };
  }
  return { kind: 'start', at: nowMs };
}

/**
 * A plugin number raises a starting line, never lowers it: per key max(start, plugin at the start).
 * `start` is the line's own split for a metric over several keys, or `{ key: value }` for one key.
 * Null when nothing moved. Keys the plugin doesn't hold keep their value.
 */
export function raiseStart(start: Record<string, number>, plugin: Record<string, number>): Record<string, number> | null {
  let moved = false;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(start)) {
    const p = plugin[k];
    if (typeof p === 'number' && Number.isFinite(p) && p > v) {
      out[k] = p;
      moved = true;
    } else out[k] = v;
  }
  return moved ? out : null;
}
