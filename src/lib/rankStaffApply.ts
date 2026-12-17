// Runs the automatic rank rules for one clan (lib/rankStaffGrants decides; this reads and writes).
// Called after every roster sync and whenever the rules are saved.

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanRoster, clanStaff, clans, eventEditors, events, users } from '@/db/schema';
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
} from '@/lib/rankStaffGrants';
import { getSetting, setSetting } from '@/lib/settings';

/** Gives and takes back site access by rank for this clan. Returns how many people changed. */
export async function applyRankStaffRules(clanId: number): Promise<number> {
  const clan = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { id: true, kind: true } });
  if (!clan || isCreatorSpace(clan)) return 0;
  const [rulesRaw, orderRaw, numbersRaw, grantsRaw, verification] = await Promise.all([
    getSetting(clanId, RANK_RULES_KEY),
    getSetting(clanId, RANK_ORDER_KEY),
    getSetting(clanId, RANK_NUMBERS_KEY),
    getSetting(clanId, RANK_STAFF_GRANTS_KEY),
    verificationOf(clanId),
  ]);
  const rules = parseRankRules(rulesRaw);
  const grants = parseStaffGrants(grantsRaw);
  // Nothing automatic and nothing given before: nothing to do (the common case, no queries).
  if (!rules.some((r) => r.staffAuto && r.staff !== 'none') && Object.keys(grants).length === 0) return 0;

  const seats = await db
    .select({ userId: users.id, name: users.displayName, rank: clanRoster.rank })
    .from(clanRoster)
    .innerJoin(users, eq(users.playerId, clanRoster.playerId))
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')));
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
  // Anyone a rule gave something to before, members or not: leaving takes it back.
  const ids = [...new Set([...byUser.keys(), ...Object.keys(grants).map(Number)])];
  if (ids.length === 0) return 0;
  const rows = await db
    .select({ userId: clanStaff.userId, role: clanStaff.role, canEditTiles: clanStaff.canEditTiles })
    .from(clanStaff)
    .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.userId, ids)));
  const rowOf = new Map(rows.map((r) => [r.userId, { role: r.role, canEditTiles: r.canEditTiles }]));
  const people: PersonRank[] = ids.map((userId) => ({
    userId,
    rank: byUser.has(userId) ? highestRank(byUser.get(userId)!.ranks, order) : null,
    row: rowOf.get(userId) ?? null,
  }));

  const actions = decideStaffGrants({ verified: verification.verified, rules, order, numbers, grants, people });
  if (actions.length === 0) return 0;

  const missingNames = ids.filter((id) => !byUser.has(id));
  const names = new Map<number, string | null>([...byUser].map(([id, u]) => [id, u.name]));
  if (missingNames.length > 0) {
    for (const u of await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, missingNames))) names.set(u.id, u.name);
  }

  let changed = 0;
  for (const a of actions) {
    if (a.kind === 'forget') continue;
    const before = rowOf.get(a.userId) ?? null;
    await db
      .insert(clanStaff)
      .values({ clanId, userId: a.userId, role: a.set.role, canEditTiles: a.set.canEditTiles, editorScope: 'all' })
      .onConflictDoUpdate({
        target: [clanStaff.clanId, clanStaff.userId],
        set: { role: a.set.role, canEditTiles: a.set.canEditTiles, editorScope: 'all' },
      });
    // As a change made by hand: board grants only make sense for a scoped editor (api/admin/users).
    if ((before?.role ?? 'member') !== a.set.role) {
      await db
        .delete(eventEditors)
        .where(and(eq(eventEditors.userId, a.userId), inArray(eventEditors.eventId, db.select({ id: events.id }).from(events).where(eq(events.clanId, clanId)))));
    }
    await db
      .insert(clanAuditLog)
      .values({
        clanId,
        eventType: a.kind === 'give' ? 'rank_role_given' : 'rank_role_taken',
        oldValue: JSON.stringify({ userId: a.userId, role: before?.role ?? 'member', canEditTiles: before?.canEditTiles ?? false }),
        newValue: JSON.stringify({ userId: a.userId, rsn: names.get(a.userId) ?? `user ${a.userId}`, role: a.set.role, canEditTiles: a.set.canEditTiles }),
        notes: grantNote(a),
        actorUserId: null,
      })
      .catch(() => {});
    changed += 1;
  }
  await setSetting(clanId, RANK_STAFF_GRANTS_KEY, JSON.stringify(nextGrants(grants, actions)));
  return changed;
}
