// Monthly → yearly, offered to people already paying monthly (Ahmed, 2026-11-30).
//
// Monthly stays the default on /pricing: a first purchase is easier as one month. Once someone has paid
// for a couple of months they've decided they like it, and that is when yearly is worth offering.
//
// WHEN: only in the last week before the monthly renews. A clan plan's yearly is its own Gumroad
// product, so switching is a second purchase and then cancelling the monthly; offered near renewal,
// the days of the paid month they give up are a few at most, and nothing needs refunding.
//
// HOW (clan and creator plans): the yearly pay-now checkout with `switch=yearly` on it. The sale
// webhook (lib/clanSale) takes a same-tier yearly carrying that flag as the clan's membership, and the
// monthly becomes the one to cancel, which the plan page then asks for. Without the flag a same-tier
// purchase is still treated as a duplicate.
//
// Pure: no database import (the charge count is read in lib/yearlySwitchDb).

/** Paid monthly charges before the switch is offered. */
export const SWITCH_AFTER_CHARGES = 2;
/** The offer shows this long before the monthly renews. */
export const SWITCH_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** The url param the yearly checkout carries, read back by the sale webhook. */
export const SWITCH_PARAM = 'switch';
export const SWITCH_VALUE = 'yearly';

export interface SwitchState {
  /** The live membership's term: 'monthly', 'yearly', or null when unknown. */
  recurrence: string | null;
  /** Paid charges on it so far (the first sale and each renewal). */
  paidCharges: number;
  /** When it next charges, ms. */
  renewsAtMs: number;
  cancelAtPeriodEnd: boolean;
}

/** Is the switch to yearly worth offering right now? */
export function offerYearlySwitch(s: SwitchState, nowMs: number): boolean {
  if (s.recurrence !== 'monthly' || s.cancelAtPeriodEnd) return false;
  if (s.paidCharges < SWITCH_AFTER_CHARGES) return false;
  const left = s.renewsAtMs - nowMs;
  return Number.isFinite(left) && left > 0 && left <= SWITCH_WINDOW_MS;
}

/** The yearly checkout marked as a switch. */
export function withSwitch(url: string | null): string | null {
  if (!url) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${SWITCH_PARAM}=${SWITCH_VALUE}`;
}

/** Does this sale switch the same tier from monthly to yearly (and so replace the monthly)? */
export function isYearlySwitchSale(ev: { recurrence: string | null; urlParams: Record<string, string> }, samePlan: boolean): boolean {
  return samePlan && ev.recurrence === 'yearly' && ev.urlParams[SWITCH_PARAM] === SWITCH_VALUE;
}

/** What a year saves over twelve monthly charges, to the cent. */
export function yearlySavingUsd(monthlyUsd: number, yearlyUsd: number): number {
  return Math.round((monthlyUsd * 12 - yearlyUsd) * 100) / 100;
}
