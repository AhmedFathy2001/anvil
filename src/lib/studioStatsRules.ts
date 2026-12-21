// Your studio's stream stats (lib/studioStats has the queries): the window, and how a list of peaks is drawn as bars. Pure.

/** The stats look back this many days. */
export const STATS_DAYS = 28;

export interface PeakBar {
  /** 0 to 1 of the tallest bar. */
  height: number;
  peak: number;
  /** "Dec 19", from the stream's start. */
  label: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDay = (ms: number): string => {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

/** Each stream's most-watching-at-once as a bar, oldest first (the newest `max` of them), each against the tallest. */
export function peakBars(streams: readonly { startedAtMs: number; peakViewers: number }[], max = 12): PeakBar[] {
  const last = [...streams].sort((a, b) => a.startedAtMs - b.startedAtMs).slice(-max);
  const top = Math.max(1, ...last.map((s) => s.peakViewers));
  return last.map((s) => ({ height: s.peakViewers / top, peak: s.peakViewers, label: shortDay(s.startedAtMs) }));
}
