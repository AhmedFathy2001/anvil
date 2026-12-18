/**
 * The client's game state steps as the tape gives them, for the plugins that forget on them (GameStateChanged).
 *
 * Newer Reel sends `gsn` [left LOGGED_IN, HOPPING, LOGIN_SCREEN]: how many times the game state stepped to each
 * since Reel started (leaving LOGGED_IN: any other state, a map LOADING the most). Sent when it changes, so key
 * frames carry it. A count that went up between two ticks is a step between them. Older tapes have none; a live
 * stream's pause tick (`pz`: 1 logged out, 2 hopping) then stands for the step it pauses on.
 */

export type GameStateCounts = readonly [left: number, hop: number, login: number];

/** A frame's `gsn`, or null when it has none (or a bad one). */
export function gameStateCounts(ui: Record<string, unknown> | null | undefined): GameStateCounts | null {
  const v = ui?.gsn;
  if (!Array.isArray(v) || v.length < 3) return null;
  const n = v.slice(0, 3);
  return n.every((x) => Number.isSafeInteger(x) && (x as number) >= 0) ? (n as unknown as GameStateCounts) : null;
}

/** The steps between two ticks' counts (`was` null: the first seen, nothing stepped). A count that fell (Reel restarted) is no step. */
export function gameStateSteps(was: GameStateCounts | null, now: GameStateCounts): { left: boolean; hop: boolean; login: boolean } {
  if (!was) return { left: false, hop: false, login: false };
  return { left: now[0] > was[0], hop: now[1] > was[1], login: now[2] > was[2] };
}
