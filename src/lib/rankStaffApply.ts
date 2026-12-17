// Runs the automatic rank rules for one clan (lib/rankStaffGrants decides; this reads and writes).
// Called after every roster sync and whenever the rules are saved.
//
// ONE TRANSACTION, ONE CLAN AT A TIME. A sync and a save (or two syncs) can run together; each reads
// the grants record, decides and writes it back, so without the lock the second write would drop the
// first one's records — and a grant whose record is lost can never be taken back. The advisory lock
// is per clan and released at commit.

import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanAuditLog, clanRoster, clanStaff, clans, eventEditors, events, settings, users } from '@/db/schema';
import { pendingClaimRequests } from '@/lib/claimRequests';
import { verificationOf } from '@/lib/clanVerification';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import {
  RANK_NUMBERS_KEY,
  RANK_ORDER_KEY,
  RANK_RULES_KEY,
  STANDARD_RANKS,
  effectiveRankOrder,
  highestRank,
  parseRankNumbers,
  parseRankOrder,
  parseRankRules,
  rankOrderWithNumbers,
} from '@/lib/rankRules';
import {
  RANK_STAFF_GRANTS_KEY,
  decideStaffGrants,
  grantNote,
  nextGrants,
  parseStaffGrants,
  type PersonRank,
  type StaffRow,
} from '@/lib/rankStaffGrants';
import { invalidateSettings } from '@/lib/settings';

/** Lock namespace for this job (pg_advisory_xact_lock(ns, clanId)). */
const LOCK_NS = 7_710_391;

/** Gives and takes back site access by rank for this clan. Returns how many people changed. */
export async function applyRankStaffRules(clanId: number): Promise<number> {
  const clan = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { id: true, kind: true } });
  if (!clan || isCreatorSpace(clan)) return 0;
  const [verification, claims] = await Promise.all([verificationOf(clanId), pendingClaimRequests(clanId).catch(() => [])]);
  // An account somebody else is claiming is in dispute: it earns nothing until that is settled.
  const disputed = new Set(claims.map((c) => c.accountId));

  const changed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NS}, ${clanId})`);
    const read = async (key: string) =>
      (await tx.select({ value: settings.value }).from(settings).where(and(eq(settings.clanId, clanId), eq(settings.key, key))).limit(1))[0]?.value ?? null;
    const [rulesRaw, orderRaw, numbersRaw, grantsRaw] = [await read(RANK_RULES_KEY), await read(RANK_ORDER_KEY), await read(RANK_NUMBERS_KEY), await read(RANK_STAFF_GRANTS_KEY)];
    const rules = parseRankRules(rulesRaw);
    const grants = parseStaffGrants(grantsRaw);
    // Nothing automatic and nothing remembered: nothing to do (the common case).
    if (!rules.some((r) => r.staffAuto && r.staff !== 'none') && Object.keys(grants).length === 0) return 0;

    // PROVEN owners only: a verified character, not a provisional seat or first-use claim, and not one
    // somebody else is claiming. Anyone else counts as not in the clan.
    const seats = (
      await tx
        .select({ userId: users.id, name: users.displayName, rank: clanRoster.rank, accountId: clanRoster.accountId })
        .from(clanRoster)
        .innerJoin(users, eq(users.playerId, clanRoster.playerId))
        .innerJoin(accounts, eq(accounts.id, clanRoster.accountId))
        .where(
          and(
            eq(clanRoster.clanId, clanId),
            isNull(clanRoster.leftAt),
            eq(clanRoster.kind, 'member'),
            eq(clanRoster.provisional, 0),
            isNotNull(accounts.verifiedAt),
            eq(accounts.provisional, 0),
          ),
        )
    ).filter((s) => !disputed.has(s.accountId));

    const counts = new Map<string, number>();
    for (const s of seats) if (s.rank) counts.set(s.rank, (counts.get(s.rank) ?? 0) + 1);
    const saved = parseRankOrder(orderRaw);
    const ladder = effectiveRankOrder(saved.length > 0 ? saved : STANDARD_RANKS, [...counts].map(([rank, count]) => ({ rank, count })));
    const numbers = parseRankNumbers(numbersRaw);
    const order = rankOrderWithNumbers(numbers, ladder);

    const byUser = new Map<number, { name: string | null; ranks: (string | null)[] }>();
    for (const s of seats) {
      const e = byUser.get(s.userId) ?? { name: s.name, ranks: [] };
      e.ranks.push(s.rank);
      byUser.set(s.userId, e);
    }
    // Anyone the rules remember, members or not: leaving takes back what a rule gave.
    const ids = [...new Set([...byUser.keys(), ...Object.keys(grants).map(Number)])];
    if (ids.length === 0) return 0;
    const rows = await tx
      .select({ userId: clanStaff.userId, role: clanStaff.role, canEditTiles: clanStaff.canEditTiles, editorScope: clanStaff.editorScope })
      .from(clanStaff)
      .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.userId, ids)));
    const rowOf = new Map<number, StaffRow>(rows.map((r) => [r.userId, { role: r.role, canEditTiles: r.canEditTiles, editorScope: r.editorScope }]));
    const people: PersonRank[] = ids.map((userId) => ({
      userId,
      rank: byUser.has(userId) ? highestRank(byUser.get(userId)!.ranks, order) : null,
      row: rowOf.get(userId) ?? null,
    }));

    const actions = decideStaffGrants({ verified: verification.verified, rules, order, numbers, grants, people });
    if (actions.length === 0) return 0;

    const names = new Map<number, string | null>([...byUser].map(([id, u]) => [id, u.name]));
    const missing = ids.filter((id) => !names.has(id));
    if (missing.length > 0) {
      for (const u of await tx.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, missing))) names.set(u.id, u.name);
    }

    let n = 0;
    for (const a of actions) {
      if (a.kind !== 'give' && a.kind !== 'take') continue;
      const before = rowOf.get(a.userId) ?? null;
      await tx
        .insert(clanStaff)
        .values({ clanId, userId: a.userId, role: a.set.role, canEditTiles: a.set.canEditTiles, editorScope: a.set.editorScope })
        .onConflictDoUpdate({
          target: [clanStaff.clanId, clanStaff.userId],
          set: { role: a.set.role, canEditTiles: a.set.canEditTiles, editorScope: a.set.editorScope },
        });
      // Taken back to something that is not a board-scoped editor: their board grants go, as when an
      // admin lowers a role by hand (a leftover grant would still open the tile APIs). A scoped editor
      // keeps the boards they had before the rule; a grant leaves them alone.
      const scopedEditor = a.set.canEditTiles && a.set.editorScope === 'assigned';
      if (a.kind === 'take' && !scopedEditor && (before?.role ?? 'member') !== a.set.role) {
        await tx
          .delete(eventEditors)
          .where(and(eq(eventEditors.userId, a.userId), inArray(eventEditors.eventId, tx.select({ id: events.id }).from(events).where(eq(events.clanId, clanId)))));
      }
      await tx.insert(clanAuditLog).values({
        clanId,
        eventType: a.kind === 'give' ? 'rank_role_given' : 'rank_role_taken',
        oldValue: JSON.stringify({ userId: a.userId, role: before?.role ?? 'member', canEditTiles: before?.canEditTiles ?? false, editorScope: before?.editorScope ?? 'all' }),
        newValue: JSON.stringify({ userId: a.userId, rsn: names.get(a.userId) ?? `user ${a.userId}`, ...a.set }),
        notes: grantNote(a),
        actorUserId: null,
      });
      n += 1;
    }
    const value = JSON.stringify(nextGrants(grants, actions));
    await tx
      .insert(settings)
      .values({ clanId, key: RANK_STAFF_GRANTS_KEY, value })
      .onConflictDoUpdate({ target: [settings.clanId, settings.key], set: { value } });
    return n;
  });
  invalidateSettings(clanId);
  return changed;
}
