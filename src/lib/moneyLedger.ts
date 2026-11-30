// Writes the billing ledger (schema billingLedger) from a Gumroad notification. Best-effort: a
// failure here must never fail or delay the webhook, whose real job is entitlements.

import { db } from '@/db';
import { billingLedger } from '@/db/schema';
import { gumroadPurchase } from '@/lib/billingCatalog';
import type { GumroadEvent } from '@/lib/gumroad';
import { ledgerRow } from '@/lib/moneyLedgerRules';
import { log } from '@/lib/logger';
import { isSupporterEvent } from '@/lib/supporterBilling';
import { isSupporterGiftEvent } from '@/lib/supporterGiftCheckout';

export function ledgerProduct(ev: GumroadEvent): 'supporter' | 'hosted' | 'creator' | 'other' {
  // A one-time gift is Supporter money too.
  if (isSupporterEvent(ev) || isSupporterGiftEvent(ev)) return 'supporter';
  const bought = gumroadPurchase(ev);
  if (!bought) return 'other';
  return bought.catalog === 'creator' ? 'creator' : 'hosted';
}

export async function recordLedger(ev: GumroadEvent, raw: string): Promise<void> {
  try {
    const p = new URLSearchParams(raw);
    const feeStr = p.get('gumroad_fee');
    const partial = p.get('partially_refunded') === 'true' || p.get('partially_refunded') === '1';
    const row = ledgerRow(ev, ledgerProduct(ev), feeStr != null && feeStr !== '' ? Number(feeStr) : null, partial);
    if (!row) return;
    // A redelivered notification (same sale, same kind) is already here. Events with no sale id
    // (a cancellation) can repeat harmlessly: NULLs are distinct in the unique index.
    await db.insert(billingLedger).values(row).onConflictDoNothing();
  } catch (err) {
    log.warn('money.ledger-failed', { err: String(err) });
  }
}

// ── Narrow reads for the rest of the site ────────────────────────────────────────────────────────
// The ledger is the owner's money surface (tests/owner-money-gate): nothing else reads it directly.
// These two hand out what other features need and nothing more: no amount, no email.

/** A membership's term and how many paid charges it has had (lib/yearlySwitch). */
export async function membershipTermFromLedger(subscriptionId: string): Promise<{ recurrence: string | null; paidCharges: number }> {
  const { and, desc, eq, gt, inArray } = await import('drizzle-orm');
  const rows = await db
    .select({ recurrence: billingLedger.recurrence })
    .from(billingLedger)
    .where(and(eq(billingLedger.subscriptionId, subscriptionId), inArray(billingLedger.kind, ['sale', 'recurring_charge']), gt(billingLedger.amountCents, 0)))
    .orderBy(desc(billingLedger.occurredAt));
  return { recurrence: rows[0]?.recurrence ?? null, paidCharges: rows.length };
}

/** The latest sale id per membership, for staff's link into the Gumroad dashboard (lib/cancelList). */
export async function latestSaleIds(subscriptionIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (subscriptionIds.length === 0) return out;
  const { and, desc, inArray, isNotNull } = await import('drizzle-orm');
  // clan-scope: global -- billing is the platform's; looked up by subscription id only.
  const rows = await db
    .select({ sub: billingLedger.subscriptionId, sale: billingLedger.saleId })
    .from(billingLedger)
    .where(and(inArray(billingLedger.subscriptionId, subscriptionIds), isNotNull(billingLedger.saleId)))
    .orderBy(desc(billingLedger.occurredAt));
  for (const r of rows) if (r.sub && r.sale && !out.has(r.sub)) out.set(r.sub, r.sale);
  return out;
}
