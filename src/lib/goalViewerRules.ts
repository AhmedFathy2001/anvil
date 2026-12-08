// The viewers' side of a goals board (lib/goalViewers), the pure part: what a call needs to count,
// what a cheer may say, and how a finish settles the open calls. Shared by the routes, the tick and
// the tests; no database here.

/** A call counts only if it was made this long before the goal finished: no calling it at 99%. */
export const CALL_LEAD_MS = 10 * 60_000;

export const MAX_CHEER = 80;

/** 'YYYY-MM-DD HH:MM:SS' (UTC, the completions table's own format) → ms. */
export function utcStampMs(stamp: string): number {
  return Date.parse(`${stamp.replace(' ', 'T')}Z`);
}

/** A cheer as stored, or why not: one line, short, not empty. */
export function cleanCheer(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!text) return { ok: false, error: 'Say something.' };
  if (text.length > MAX_CHEER) return { ok: false, error: `Keep it under ${MAX_CHEER} characters.` };
  return { ok: true, value: text };
}

/**
 * A goal finished at `completedAt`: which open calls it settles, and which of those were right.
 * Only calls made before the finish are settled (a later one waits for the next goal); a call is
 * right when it named this goal and was made at least CALL_LEAD_MS before.
 */
export function settleCalls<C extends { id: number; tileId: number; createdAt: string }>(
  open: C[],
  finished: { tileId: number; completedAt: string },
): { id: number; correct: boolean }[] {
  const at = utcStampMs(finished.completedAt);
  return open
    .filter((c) => utcStampMs(c.createdAt) <= at)
    .map((c) => ({ id: c.id, correct: c.tileId === finished.tileId && at - utcStampMs(c.createdAt) >= CALL_LEAD_MS }));
}
