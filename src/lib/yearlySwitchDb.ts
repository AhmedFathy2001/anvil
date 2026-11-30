import { and, desc, eq, gt, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { billingLedger, supporterSubscriptions } from '@/db/schema';
import { supporterSubscriptionIdForUser } from '@/lib/supporter';
import type { SwitchState } from '@/lib/yearlySwitch';

/** A membership's term and how many paid charges it has had, from the billing ledger (lib/yearlySwitch). */
export async function membershipTerm(subscriptionId: string | null | undefined): Promise<{ recurrence: string | null; paidCharges: number }> {
  if (!subscriptionId) return { recurrence: null, paidCharges: 0 };
  const rows = await db
    .select({ recurrence: billingLedger.recurrence })
    .from(billingLedger)
    .where(and(eq(billingLedger.subscriptionId, subscriptionId), inArray(billingLedger.kind, ['sale', 'recurring_charge']), gt(billingLedger.amountCents, 0)))
    .orderBy(desc(billingLedger.occurredAt));
  return { recurrence: rows[0]?.recurrence ?? null, paidCharges: rows.length };
}

/**
 * A Supporter's switch state: their paid membership's term, charges and renewal. Supporter is one Gumroad
 * product with both terms, so the switch itself happens on Gumroad's manage page.
 */
export async function supporterSwitchState(userId: number): Promise<{ subscriptionId: string; state: SwitchState } | null> {
  const subscriptionId = await supporterSubscriptionIdForUser(userId);
  if (!subscriptionId) return null;
  const [row] = await db
    .select({ status: supporterSubscriptions.status, currentPeriodEnd: supporterSubscriptions.currentPeriodEnd })
    .from(supporterSubscriptions)
    .where(eq(supporterSubscriptions.gumroadSubscriptionId, subscriptionId))
    .limit(1);
  if (!row) return null;
  const term = await membershipTerm(subscriptionId);
  const end = row.currentPeriodEnd ? Date.parse(row.currentPeriodEnd.includes('T') ? row.currentPeriodEnd : `${row.currentPeriodEnd.replace(' ', 'T')}Z`) : NaN;
  return { subscriptionId, state: { ...term, renewsAtMs: end, cancelAtPeriodEnd: row.status !== 'active' } };
}
