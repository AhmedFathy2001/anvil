/**
 * The "where you are" box at the top of the side panel (components/shell/AppRail).
 *
 * An event's box is filled in by the event's own layout (components/shell/RailHere), which the
 * panel cannot see while the page is first drawn. So the panel keeps the box's room from the first
 * paint, by the address alone, and the clan rows under it never move when it fills in. That only
 * works if the box is the same height every time: a title and a fixed number of rows per kind of page.
 */

/** Rows the box holds on this page, or null where no box is filled in. */
export function railHereRows(path: string): number | null {
  if (/^\/admin\/events\/weekly\/\d+(\/|$)/.test(path)) return WEEKLY_ROWS;
  if (/^\/admin\/events\/\d+(\/|$)/.test(path)) return EVENT_ROWS;
  return null;
}

/** An event: Overview, and the one queue its stage has (sign-ups, proofs or prizes). */
export const EVENT_ROWS = 2;
/** A weekly competition: Overview. */
export const WEEKLY_ROWS = 1;

export type RailHereStage = 'build' | 'run' | 'wrap';

/**
 * An event's box rows: always two, so the box never changes height (see above). Only pages this
 * person may open (`may`, the admin gate lib/adminAccess redirectFor): a board editor never sees the
 * sign-up or proof counts, a board treasurer never the Overview. Short of two, All events fills in.
 */
export function eventHereRows(o: {
  eventId: number;
  stage: RailHereStage;
  pendingSignups: number;
  flaggedProofs: number;
  unpaidPayouts: number;
  may?: (href: string) => boolean;
}): { href: string; label: string; count: number; attn: boolean }[] {
  const may = o.may ?? (() => true);
  const base = `/admin/events/${o.eventId}`;
  const queue =
    o.stage === 'run'
      ? { href: `${base}/proofs`, label: 'Proofs to check', count: o.flaggedProofs, attn: o.flaggedProofs > 0 }
      : o.stage === 'wrap'
        ? { href: `${base}/payouts`, label: 'Prizes to pay', count: o.unpaidPayouts, attn: o.unpaidPayouts > 0 }
        : { href: `${base}/signups`, label: 'Sign-ups waiting', count: o.pendingSignups, attn: o.pendingSignups > 0 };
  const candidates = [
    { href: base, label: 'Overview', count: 0, attn: false },
    { href: `${base}/tiles`, label: 'Board', count: 0, attn: false },
    queue,
    { href: '/admin/events', label: 'All events', count: 0, attn: false },
  ];
  const allowed = candidates.filter((c) => may(c.href));
  // Overview and Board are one place for whoever has both: keep the queue as the second row.
  const rows = allowed.some((c) => c.href === base) ? allowed.filter((c) => c.href !== `${base}/tiles`) : allowed;
  return rows.slice(0, EVENT_ROWS);
}

