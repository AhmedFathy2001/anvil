// View counts as words, and how long a page is watched before a view counts (lib/contentViewRules).
// No node modules: client components read it.

/** How long the page must be open and in view before the view counts. */
export const VIEW_MIN_WATCH_MS = 5_000;

/** "980", "1.2k", "14k", "2.1M": a count short enough for a card. */
export function compactCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n < 1000) return String(Math.floor(n));
  if (n < 10_000) return `${(Math.floor(n / 100) / 10).toString()}k`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}k`;
  return `${(Math.floor(n / 100_000) / 10).toString()}M`;
}

/** "No views yet", "1 view", "1.2k views". */
export function viewsLabel(n: number): string {
  if (!n || n <= 0) return 'No views yet';
  return n === 1 ? '1 view' : `${compactCount(n)} views`;
}

/** "1.4k watching" for a card (the number on its own reads as watchers, not views). */
export function watchingShort(n: number): string {
  return `${compactCount(Math.max(0, n))} watching`;
}
