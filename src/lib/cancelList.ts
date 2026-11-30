// Memberships someone should cancel on Gumroad: the reads, the reminder sweep (rules in lib/cancelListRules).
//
// Four sources, each already recorded elsewhere, gathered into one list:
//   clan_extra           clan_extra_memberships 'to_cancel', not yet cancelled (lib/extraMemberships)
//   supporter_duplicate  the older of two renewing Supporter memberships (lib/supporterDuplicates)
//   payer_stopped        a clan's recorded payer who may no longer pay, membership still renewing (lib/planPayers)
//   fund_chip_in         a chip-in still renewing on a clan fund that is closing (lib/clanFund)
//
// HOLDER. Only the person who holds a membership sees its cancel button and gets its reminder. Supporter
// rows, chip-ins and a stopped payer's membership name their holder. An extra clan membership does not
// (Anvil never stored who bought the older one), so it is the clan's recorded payer, else its owners:
// the people its plan page already asks to cancel it.

import { and, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { billingLedger, clanFundPledges, clanStaff, clans, supporterSubscriptions, userNotices } from '@/db/schema';
import { isFreePlanId } from '@/lib/billingCatalog';
import { reminderDue, reminderTag, reminderText, waitedFor, type ToCancel } from '@/lib/cancelListRules';
import { listOpenExtras } from '@/lib/extraMemberships';
import { log } from '@/lib/logger';
import { canPayForPlan } from '@/lib/planPayers';
import { tierNameOf } from '@/lib/planTrialRules';
import { membershipsToCancel } from '@/lib/supporterDuplicates';
import { SUPPORTER_TIERS, parseStamp, type SupporterTierId } from '@/lib/supporterTiers';

const NOTICE_KIND = 'cancel_reminder';

/** Swappable so a test can see what would be DMed, without Discord. */
export const cancelDeps = {
  dm: async (userId: number, msg: { title: string; description: string }, path: string): Promise<boolean> => {
    const { discordDm } = await import('@/lib/ownershipClaims');
    return discordDm(userId, msg, path);
  },
};

const ms = (v: Date | string | null | undefined): number | null => {
  if (v == null) return null;
  const n = v instanceof Date ? v.getTime() : parseStamp(v);
  return Number.isFinite(n) ? n : null;
};

/** The latest sale Gumroad sent for each of these memberships (for staff's dashboard link). */
async function salesFor(subscriptionIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (subscriptionIds.length === 0) return out;
  // clan-scope: global -- billing is the platform's; looked up by subscription id only.
  const rows = await db
    .select({ sub: billingLedger.subscriptionId, sale: billingLedger.saleId })
    .from(billingLedger)
    .where(and(inArray(billingLedger.subscriptionId, subscriptionIds), isNotNull(billingLedger.saleId)))
    .orderBy(desc(billingLedger.occurredAt));
  for (const r of rows) if (r.sub && r.sale && !out.has(r.sub)) out.set(r.sub, r.sale);
  return out;
}

/** Every open membership to cancel, with its holder(s). */
export async function allToCancel(): Promise<ToCancel[]> {
  const items: ToCancel[] = [];

  // ── An older / extra clan membership ──────────────────────────────────────────────────────────
  const extras = (await listOpenExtras()).filter((e) => e.state === 'to_cancel' && e.cancelledAt == null);
  if (extras.length > 0) {
    const clanIds = [...new Set(extras.map((e) => e.clanId))];
    // clan-scope: global -- staff and the billing sweep read every clan's open items.
    const [payers, owners] = await Promise.all([
      db.select({ id: clans.id, payer: clans.planPaidByUserId }).from(clans).where(inArray(clans.id, clanIds)),
      db.select({ clanId: clanStaff.clanId, userId: clanStaff.userId }).from(clanStaff).where(and(inArray(clanStaff.clanId, clanIds), eq(clanStaff.role, 'owner'))),
    ]);
    const payerOf = new Map(payers.map((p) => [p.id, p.payer]));
    for (const e of extras) {
      const payer = payerOf.get(e.clanId) ?? null;
      const tier = tierNameOf(e.kind, e.plan);
      items.push({
        key: e.subscriptionId,
        kind: 'clan_extra',
        subscriptionId: e.subscriptionId,
        holderUserIds: payer != null ? [payer] : owners.filter((o) => o.clanId === e.clanId).map((o) => o.userId),
        what: e.reason === 'lower_tier' ? `${e.clanName}'s extra ${tier} membership` : `${e.clanName}'s older ${tier} membership`,
        why:
          e.reason === 'lower_tier'
            ? `The ${e.kind === 'creator' ? 'space' : 'clan'} is on ${tierNameOf(e.kind, e.currentPlan)}, so this one would charge you twice.`
            : `A newer membership pays for the ${e.kind === 'creator' ? 'space' : 'clan'}'s plan now, so this one would charge you twice.`,
        nextChargeAt: ms(e.periodEndsAt),
        since: ms(e.notedAt),
        clanId: e.clanId,
        clanName: e.clanName,
        saleId: null,
      });
    }
  }

  // ── Two Supporter memberships renewing ────────────────────────────────────────────────────────
  // clan-scope: global -- billing is the platform's; every person paying for Supporter.
  const paid = await db
    .select({
      id: supporterSubscriptions.id,
      userId: supporterSubscriptions.userId,
      tier: supporterSubscriptions.tier,
      status: supporterSubscriptions.status,
      startedAt: supporterSubscriptions.startedAt,
      currentPeriodEnd: supporterSubscriptions.currentPeriodEnd,
      gumroadSubscriptionId: supporterSubscriptions.gumroadSubscriptionId,
      gumroadSaleId: supporterSubscriptions.gumroadSaleId,
    })
    .from(supporterSubscriptions)
    .where(and(eq(supporterSubscriptions.status, 'active'), isNotNull(supporterSubscriptions.gumroadSubscriptionId)));
  const byUser = new Map<number, typeof paid>();
  for (const r of paid) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
  for (const rows of byUser.values()) {
    const newest = [...rows].sort((a, b) => parseStamp(b.startedAt) - parseStamp(a.startedAt))[0];
    for (const m of membershipsToCancel(rows)) {
      const row = rows.find((r) => r.id === m.rowId)!;
      items.push({
        key: m.subscriptionId,
        kind: 'supporter_duplicate',
        subscriptionId: m.subscriptionId,
        holderUserIds: [row.userId],
        what: `Your older ${SUPPORTER_TIERS[row.tier as SupporterTierId]?.name ?? m.tierName} Supporter membership`,
        why: 'Your newer Supporter membership replaces it, so it would charge you twice.',
        nextChargeAt: ms(row.currentPeriodEnd),
        since: ms(newest?.startedAt),
        clanId: null,
        clanName: null,
        saleId: row.gumroadSaleId ?? null,
      });
    }
  }

  // ── A payer who may no longer pay, membership still renewing ──────────────────────────────────
  // clan-scope: global -- every clan with a recorded payer and a live membership.
  const paying = await db
    .select({
      id: clans.id,
      name: clans.name,
      kind: clans.kind,
      plan: clans.plan,
      payer: clans.planPaidByUserId,
      sub: clans.gumroadSubscriptionId,
      sale: clans.gumroadSaleId,
      periodEnd: clans.currentPeriodEnd,
    })
    .from(clans)
    .where(and(isNotNull(clans.planPaidByUserId), isNotNull(clans.gumroadSubscriptionId), eq(clans.cancelAtPeriodEnd, false), eq(clans.fundFunded, false), ne(clans.kind, 'friends')));
  for (const c of paying) {
    if (c.payer == null || !c.sub || isFreePlanId(c.plan)) continue;
    if (await canPayForPlan(c.id, c.payer).catch(() => true)) continue;
    items.push({
      key: c.sub,
      kind: 'payer_stopped',
      subscriptionId: c.sub,
      holderUserIds: [c.payer],
      what: `${c.name}'s ${tierNameOf(c.kind, c.plan)} membership`,
      why: 'You no longer pay for it on Anvil, but Gumroad keeps charging you until you cancel it.',
      nextChargeAt: ms(c.periodEnd),
      since: null,
      clanId: c.id,
      clanName: c.name,
      saleId: c.sale ?? null,
    });
  }

  // ── A chip-in still renewing on a closing fund ────────────────────────────────────────────────
  // clan-scope: global -- every closing fund's renewing chip-ins.
  const chips = await db
    .select({
      sub: clanFundPledges.gumroadSubscriptionId,
      sale: clanFundPledges.gumroadSaleId,
      userId: clanFundPledges.userId,
      periodEnd: clanFundPledges.currentPeriodEnd,
      clanId: clans.id,
      clanName: clans.name,
      closingAt: clans.fundClosingAt,
    })
    .from(clanFundPledges)
    .innerJoin(clans, eq(clans.id, clanFundPledges.clanId))
    .where(and(eq(clanFundPledges.status, 'active'), isNotNull(clans.fundClosingAt), isNotNull(clanFundPledges.gumroadSubscriptionId)));
  for (const p of chips) {
    if (!p.sub || p.userId == null) continue;
    items.push({
      key: p.sub,
      kind: 'fund_chip_in',
      subscriptionId: p.sub,
      holderUserIds: [p.userId],
      what: `Your chip-in to ${p.clanName}'s fund`,
      why: 'The fund is closing, so a renewal would not count toward anything.',
      nextChargeAt: ms(p.periodEnd),
      since: ms(p.closingAt),
      clanId: p.clanId,
      clanName: p.clanName,
      saleId: p.sale ?? null,
    });
  }

  // The same membership can only be one thing; first source wins.
  const seen = new Set<string>();
  const out = items.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)));
  const missing = out.filter((i) => !i.saleId).map((i) => i.subscriptionId);
  const sales = await salesFor(missing);
  for (const i of out) i.saleId ??= sales.get(i.subscriptionId) ?? null;
  return out;
}

/** Staff's list: every open one, with how long each has waited ("3 days"). */
export async function staffToCancel(now = Date.now()): Promise<(ToCancel & { waited: string | null })[]> {
  return (await allToCancel()).map((i) => ({ ...i, waited: waitedFor(i.since, now) }));
}

/** The memberships this person holds and should cancel. */
export async function toCancelFor(userId: number): Promise<ToCancel[]> {
  return (await allToCancel()).filter((i) => i.holderUserIds.includes(userId));
}

/**
 * Daily (api/cron/billing): a notice, and a DM where a bot can reach them, to each holder of a
 * membership that charges again within three days (REMIND_BEFORE_MS). Once per membership per charge.
 */
export async function sweepCancelReminders(now = Date.now()): Promise<{ reminded: number }> {
  let reminded = 0;
  const due = (await allToCancel()).filter((i) => reminderDue(i.nextChargeAt, now));
  for (const item of due) {
    const tag = reminderTag(item);
    const text = reminderText(item);
    for (const userId of item.holderUserIds) {
      const seen = await db
        .select({ body: userNotices.body })
        .from(userNotices)
        .where(and(eq(userNotices.userId, userId), eq(userNotices.kind, NOTICE_KIND)))
        .orderBy(desc(userNotices.id))
        .limit(50);
      if (seen.some((n) => n.body.endsWith(tag))) continue;
      await db
        .insert(userNotices)
        .values({ userId, kind: NOTICE_KIND, refId: null, title: text.title, body: `${text.body} ${tag}`, createdAt: new Date(now).toISOString() })
        .catch((e) => log.warn('cancel-reminder.notice-failed', { error: String(e) }));
      cancelDeps.dm(userId, { title: text.title, description: text.body }, '/settings/account#cancel').catch(() => false);
      reminded++;
    }
  }
  return { reminded };
}
