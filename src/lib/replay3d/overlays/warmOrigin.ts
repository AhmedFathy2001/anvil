/**
 * Where a window's first tick sits in the ticks a plugin redraw's memory is worked over (overlays/index warmFrames: the
 * window's lead, then the window). The timelines count their replay ms from it, as the playback's clock does (0 at the
 * window's first tick, below 0 in the lead), so what they keep with a time (a globe's, a line's, an item's timer) is
 * read against the drawn frame's clock unchanged. A list never marked: its first tick.
 *
 * Pure, client-safe.
 */
const origins = new WeakMap<object, number>();

/** Marks `frames` (a list made for the warm-up) as having the window's first tick at index `at`. */
export function setWarmOrigin(frames: readonly unknown[], at: number): void {
  if (at > 0) origins.set(frames, at);
}

/** The index of the window's first tick in `frames` (0 unless setWarmOrigin marked it). */
export function warmOrigin(frames: readonly unknown[]): number {
  const at = origins.get(frames) ?? 0;
  return at < frames.length ? at : 0;
}
