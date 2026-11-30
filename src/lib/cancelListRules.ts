// Memberships someone should cancel on Gumroad (lib/cancelList does the reads). Pure.
//
// Gumroad's API has no cancel call (its subscriber endpoints are read-only, checked 2026-11-30), so
// cancelling is always a person's own act: the member on Gumroad's manage page, or Anvil staff in the
// Gumroad dashboard. What Anvil can do is put the exact membership one click away, remind the holder
// before it charges again, and list every open one for staff.

/** Why a membership should be cancelled. */
export type ToCancelKind =
  /** An older clan / space membership after a new one took over (an upgrade, a switch to yearly, a second purchase). */
  | 'clan_extra'
  /** The older of two Supporter memberships that both renew. */
  | 'supporter_duplicate'
  /** A clan payer the owner took off (or who left) whose membership still renews. */
  | 'payer_stopped'
  /** A chip-in to a clan fund that is closing, still set to renew. */
  | 'fund_chip_in';

export interface ToCancel {
  /** Stable per membership: the subscription id. */
  key: string;
  kind: ToCancelKind;
  subscriptionId: string;
  /** Who holds it, as far as Anvil knows: only they see its cancel button and get its reminder. */
  holderUserIds: number[];
  /** "The AFK Spot's older Silver membership". */
  what: string;
  /** One line on why it should go. */
  why: string;
  /** When Gumroad charges it next (ms), when known. */
  nextChargeAt: number | null;
  /** Since when it has been waiting to be cancelled (ms), when known. */
  since: number | null;
  clanId: number | null;
  clanName: string | null;
  /** The sale behind it, for the staff link into Gumroad's dashboard. */
  saleId: string | null;
}

const DAY = 86_400_000;
/** A reminder goes this long before the next charge. */
export const REMIND_BEFORE_MS = 3 * DAY;

/** Is a reminder due now: the next charge is close, and still ahead? */
export function reminderDue(nextChargeAt: number | null, now: number): boolean {
  if (nextChargeAt == null || !Number.isFinite(nextChargeAt)) return false;
  const left = nextChargeAt - now;
  return left > 0 && left <= REMIND_BEFORE_MS;
}

/** The tag a reminder carries: one per membership per charge, so a daily sweep never repeats one. */
export function reminderTag(item: Pick<ToCancel, 'subscriptionId' | 'nextChargeAt'>): string {
  const day = item.nextChargeAt != null ? new Date(item.nextChargeAt).toISOString().slice(0, 10) : 'unknown';
  return `[cancel:${item.subscriptionId}:${day}]`;
}

const dayMonthYear = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The reminder's words. */
export function reminderText(item: Pick<ToCancel, 'what' | 'why' | 'nextChargeAt'>): { title: string; body: string } {
  const when = item.nextChargeAt != null ? ` on ${dayMonthYear(item.nextChargeAt)}` : ' soon';
  return {
    title: 'A membership to cancel before it charges again',
    body: `${item.what} charges again${when}. ${item.why} Cancel it on Gumroad from Settings, Account: it is one click there.`,
  };
}

/**
 * Staff's link to the sale in Gumroad's dashboard, searched by the sale id (never an email: an email
 * stays out of every URL). Null when no sale id is known.
 */
export function gumroadCustomerUrl(saleId: string | null | undefined): string | null {
  return saleId ? `https://gumroad.com/customers?query=${encodeURIComponent(saleId)}` : null;
}

/** "3 days", "1 day", "today". */
export function waitedFor(since: number | null, now: number): string | null {
  if (since == null || !Number.isFinite(since)) return null;
  const days = Math.floor((now - since) / DAY);
  return days <= 0 ? 'today' : `${days} day${days === 1 ? '' : 's'}`;
}

/** Only the holder sees a membership's cancel button. */
export function heldBy(item: Pick<ToCancel, 'holderUserIds'>, userId: number | null | undefined): boolean {
  return userId != null && item.holderUserIds.includes(userId);
}
