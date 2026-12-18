/** The render loop's pace check (ReplayRenderer start): pure, for tests. */

/**
 * A frame this long or longer is a one-off stall (a new scene built, a live batch worked into the replay, the tab
 * coming back), not the drawing's cost: left out of a check's mean unless most of the check's frames are that long
 * (a machine under 10 fps). Counted in, two or three of them at a live stream's scene change made the mean "slow" and
 * stepped the picture down (and Auto quality to Light) for a whole fight: the "grainy" stream.
 */
export const HITCH_MS = 100;

/** A check's mean frame time (ms): the frames under HITCH_MS, unless most frames were longer. */
export function paceMean(sum: number, count: number, hitchSum: number, hitches: number): number {
  if (hitches > count) return (sum + hitchSum) / Math.max(1, count + hitches);
  return count ? sum / count : 0;
}
