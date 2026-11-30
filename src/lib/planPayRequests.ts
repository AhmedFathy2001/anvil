// Staff asking the owner to let them pay: the database half (rules and wording in lib/planPayRequestRules).

import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanStaff, clans, userNotices, users } from '@/db/schema';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { isPayerRole } from '@/lib/planPayerRules';
import {
  PAYER_GRANTED_EVENT,
  PAY_REQUEST_DISMISSED_EVENT,
  PAY_REQUEST_EVENT,
  canAskToPay,
  payGrantedText,
  payRequestOwnerText,
  payRequestStates,
  type PayRequestState,
} from '@/lib/planPayRequestRules';

const NOTICE_KIND = 'plan_pay_request';

/** Swappable so a test can see what would be DMed, without Discord. */
export const payRequestDeps = {
  dm: async (userId: number, msg: { title: string; description: string }, path: string): Promise<boolean> => {
    const { discordDm } = await import('@/lib/ownershipClaims');
    return discordDm(userId, msg, path);
  },
};

const stampMs = (s: string) => Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

/** Each person's latest ask to pay in this clan. */
export async function payRequestStatesFor(clanId: number): Promise<Map<number, PayRequestState>> {
  // clan-scope: this clan.
  const rows = await db
    .select({ eventType: clanAuditLog.eventType, actor: clanAuditLog.actorUserId, value: clanAuditLog.newValue, at: clanAuditLog.occurredAt })
    .from(clanAuditLog)
    .where(and(eq(clanAuditLog.clanId, clanId), inArray(clanAuditLog.eventType, [PAY_REQUEST_EVENT, PAY_REQUEST_DISMISSED_EVENT, PAYER_GRANTED_EVENT])));
  return payRequestStates(
    rows.map((r) => {
      let subject: number | null = null;
      try {
        const v = JSON.parse(r.value ?? '{}') as { userId?: unknown };
        subject = typeof v.userId === 'number' ? v.userId : null;
      } catch {
        subject = null;
      }
      return { eventType: r.eventType, userId: r.eventType === PAY_REQUEST_EVENT ? r.actor : subject, atMs: stampMs(r.at) };
    }),
  );
}

/** Open asks, for the owner's "Who can pay" list: newest first. */
export async function openPayRequests(clanId: number): Promise<{ userId: number; name: string; role: string; askedAt: string }[]> {
  const states = await payRequestStatesFor(clanId);
  const open = [...states].filter(([, s]) => s.open);
  if (open.length === 0) return [];
  // clan-scope: this clan -- only people still on its staff in a payer role are shown.
  const staff = await db
    .select({ userId: clanStaff.userId, role: clanStaff.role, canPay: clanStaff.canPayPlan, name: users.displayName, username: users.username })
    .from(clanStaff)
    .innerJoin(users, eq(users.id, clanStaff.userId))
    .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.userId, open.map(([id]) => id))));
  return staff
    .filter((s) => isPayerRole(s.role) && !s.canPay)
    .map((s) => ({ userId: s.userId, name: s.name || s.username || 'someone', role: s.role, askedAt: new Date(states.get(s.userId)!.askedAtMs).toISOString() }))
    .sort((a, b) => b.askedAt.localeCompare(a.askedAt));
}

async function notice(userId: number, clanId: number, text: { title: string; body: string }, path: string) {
  await db.insert(userNotices).values({ userId, kind: NOTICE_KIND, refId: clanId, title: text.title, body: text.body, createdAt: new Date().toISOString() }).catch(() => {});
  payRequestDeps.dm(userId, { title: text.title, description: text.body }, path).catch(() => false);
}

/**
 * The asker asks. The caller checked they're signed in and on this clan; this checks the role, that they
 * can't pay already, and the once-a-week rule, then tells the owner.
 */
export async function askToPay(clanId: number, userId: number, nowMs = Date.now()): Promise<{ ok: true; askedAt: string } | { ok: false; error: string; status: number }> {
  const row = await db.query.clanStaff.findFirst({ where: and(eq(clanStaff.clanId, clanId), eq(clanStaff.userId, userId)) });
  if (!row || !isPayerRole(row.role)) return { ok: false, error: 'Only an admin, treasurer or moderator can ask to pay.', status: 403 };
  if (row.canPayPlan) return { ok: false, error: 'You can already pay for the plan.', status: 400 };
  const state = (await payRequestStatesFor(clanId)).get(userId);
  if (!canAskToPay(state, nowMs)) return { ok: false, error: 'You asked this week. The owner has been told.', status: 429 };
  const clan = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { id: true, name: true, slug: true, kind: true } });
  if (!clan) return { ok: false, error: 'Clan not found', status: 404 };
  await db.insert(clanAuditLog).values({ clanId, eventType: PAY_REQUEST_EVENT, actorUserId: userId, newValue: JSON.stringify({ userId, role: row.role }), notes: 'plan payer' });
  // clan-scope: this clan -- its owner(s).
  const owners = await db.select({ userId: clanStaff.userId }).from(clanStaff).where(and(eq(clanStaff.clanId, clanId), eq(clanStaff.role, 'owner')));
  const u = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { displayName: true, username: true } });
  const text = payRequestOwnerText({ name: u?.displayName || u?.username || 'Someone', role: row.role, clanName: clan.name });
  for (const o of owners) await notice(o.userId, clanId, text, `${clanBasePath(clan)}/admin/plan#payers`);
  return { ok: true, askedAt: new Date(nowMs).toISOString() };
}

/** The owner dismisses an ask. Nothing changes for the asker but that it closes. */
export async function dismissPayRequest(clanId: number, ownerUserId: number, userId: number): Promise<void> {
  const state = (await payRequestStatesFor(clanId)).get(userId);
  if (!state?.open) return;
  await db.insert(clanAuditLog).values({ clanId, eventType: PAY_REQUEST_DISMISSED_EVENT, actorUserId: ownerUserId, newValue: JSON.stringify({ userId }), notes: 'plan payer' });
}

/** Once the owner lets someone pay: tell them (lib/planPayers setPlanPayer). */
export async function tellPayGranted(clanId: number, userId: number): Promise<void> {
  const clan = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { name: true, slug: true, kind: true } });
  if (!clan) return;
  await notice(userId, clanId, payGrantedText(clan.name), `${clanBasePath(clan)}/admin/plan`);
}
