// Who a person is on Anvil, as one snapshot: their clans and roles, how many events they have played,
// their Supporter tier, whether they use the plugin, how long they have had an account.
//
// Taken when someone answers a platform survey or sends feedback, and stored with the answer, so
// staff can read results split by it. STAFF-ONLY: the person answering is never shown it, and no
// page outside /staff reads the column it is stored in.
import { and, countDistinct, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accountPluginSeen, accounts, clanMemberships, clanStaff, clans, eventParticipants, pluginLinks, users } from '@/db/schema';
import { parseStamp } from '@/lib/dbTime';
import { topRoleOf, type RespondentContext } from '@/lib/platformSurvey';
import { supporterForUser } from '@/lib/supporter';

export async function respondentContext(userId: number): Promise<RespondentContext | null> {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { playerId: true, createdAt: true, pluginTokenHash: true },
  });
  if (!user) return null;

  const accountIds = user.playerId
    ? (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.playerId, user.playerId))).map((r) => r.id)
    : [];

  // clan-scope: global -- one person's standing across every clan, for the platform's own surveys.
  const [staffRows, seatRows, events, pluginSeen, links, supporter] = await Promise.all([
    db
      .select({ id: clans.id, name: clans.name, role: clanStaff.role })
      .from(clanStaff)
      .innerJoin(clans, eq(clans.id, clanStaff.clanId))
      .where(eq(clanStaff.userId, userId)),
    accountIds.length
      ? db
          .selectDistinct({ id: clans.id, name: clans.name })
          .from(clanMemberships)
          .innerJoin(clans, eq(clans.id, clanMemberships.clanId))
          .where(and(inArray(clanMemberships.accountId, accountIds), eq(clanMemberships.kind, 'member'), isNull(clanMemberships.leftAt)))
      : Promise.resolve([] as { id: number; name: string }[]),
    accountIds.length
      ? db.select({ n: countDistinct(eventParticipants.eventId) }).from(eventParticipants).where(inArray(eventParticipants.accountId, accountIds))
      : Promise.resolve([{ n: 0 }]),
    accountIds.length
      ? db.select({ id: accountPluginSeen.accountId }).from(accountPluginSeen).where(inArray(accountPluginSeen.accountId, accountIds)).limit(1)
      : Promise.resolve([]),
    db.select({ id: pluginLinks.id }).from(pluginLinks).where(and(eq(pluginLinks.userId, userId), isNull(pluginLinks.revokedAt))).limit(1),
    supporterForUser(userId),
  ]);

  // A clan's staff row says the role; a roster seat alone makes them a member of it.
  const byClan = new Map<number, { id: number; name: string; role: string }>();
  for (const s of staffRows) byClan.set(s.id, { id: s.id, name: s.name, role: s.role });
  for (const s of seatRows) if (!byClan.has(s.id)) byClan.set(s.id, { id: s.id, name: s.name, role: 'member' });
  const clanList = [...byClan.values()].sort((a, b) => a.name.localeCompare(b.name));

  const created = parseStamp(user.createdAt);
  return {
    clans: clanList,
    topRole: topRoleOf(clanList.map((c) => c.role)),
    eventsJoined: Number(events[0]?.n ?? 0),
    supporterTier: supporter?.tier.id ?? 'free',
    usesPlugin: pluginSeen.length > 0 || links.length > 0 || !!user.pluginTokenHash,
    accountAgeDays: created ? Math.max(0, Math.floor((Date.now() - created) / 86_400_000)) : 0,
  };
}
