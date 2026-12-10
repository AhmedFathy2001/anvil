// Earned roles, the database side: read the clan's config and gather what Anvil knows about one
// person (lib/earnedRoles has the rules). Called from role sync for every member it handles.

import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanRoster, events, playerEventFacts, users } from '@/db/schema';
import { streakWeeksFor } from '@/lib/activityStreaks';
import { EARNED_ROLES_KEY, MAX_WIN_DAYS, earnedRoleIds, earnedTargets, parseEarnedRoles, type EarnedFacts, type EarnedRolesConfig } from '@/lib/earnedRoles';
import { rosterClanSeat } from '@/lib/seatScope';
import { getSetting, setSetting } from '@/lib/settings';
import { supporterForPlayer } from '@/lib/supporter';

export async function loadEarnedRoles(clanId: number): Promise<EarnedRolesConfig> {
  return parseEarnedRoles(await getSetting(clanId, EARNED_ROLES_KEY));
}

export async function saveEarnedRoles(clanId: number, cfg: EarnedRolesConfig): Promise<void> {
  await setSetting(clanId, EARNED_ROLES_KEY, JSON.stringify(cfg));
}

/** Both stored date shapes (SQLite-style "YYYY-MM-DD HH:MM:SS" and ISO) as UTC milliseconds. */
function utcMs(s: string): number {
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
}

/**
 * What Anvil knows about the person behind `seatId` in this clan: every seat of theirs here (the
 * signed-in Discord account's characters, plus the seat being synced), never another clan's.
 */
export async function earnedFactsFor(clanId: number, seatId: number, discordUserId: string, now = Date.now()): Promise<EarnedFacts> {
  const seats = await db
    .select({ id: clanRoster.id, accountId: clanRoster.accountId, playerId: clanRoster.playerId, verifiedAt: clanRoster.verifiedAt, accountType: accounts.accountType })
    .from(clanRoster)
    .innerJoin(accounts, eq(accounts.id, clanRoster.accountId))
    .leftJoin(users, eq(users.playerId, clanRoster.playerId))
    .where(
      and(
        eq(clanRoster.clanId, clanId),
        isNull(clanRoster.leftAt),
        rosterClanSeat(),
        or(eq(clanRoster.id, seatId), eq(users.discordId, discordUserId)),
      ),
    );
  const unique = [...new Map(seats.map((s) => [s.id, s])).values()];
  const seatIds = unique.map((s) => s.id);
  const accountIds = [...new Set(unique.map((s) => s.accountId))];
  const playerIds = [...new Set(unique.map((s) => s.playerId).filter((p): p is number => p != null))];

  let supporter = false;
  for (const p of playerIds) {
    if ((await supporterForPlayer(p))?.tier) {
      supporter = true;
      break;
    }
  }

  const weeks = accountIds.length ? await streakWeeksFor(accountIds) : new Map<number, number>();

  const wins: EarnedFacts['wins'] = [];
  if (seatIds.length) {
    // clan-scope: this clan -- events.clanId = clanId below.
    const rows = await db
      .select({ eventId: events.id, endDate: events.endDate })
      .from(playerEventFacts)
      .innerJoin(events, eq(events.id, playerEventFacts.eventId))
      .where(and(eq(events.clanId, clanId), inArray(playerEventFacts.clanMemberId, seatIds), eq(playerEventFacts.teamRank, 1)))
      .orderBy(desc(events.endDate))
      .limit(50);
    for (const r of rows) {
      const ms = r.endDate ? utcMs(r.endDate) : NaN;
      if (!Number.isFinite(ms)) continue;
      const daysAgo = Math.max(0, Math.floor((now - ms) / 86_400_000));
      if (daysAgo <= MAX_WIN_DAYS && !wins.some((w) => w.eventId === r.eventId)) wins.push({ eventId: r.eventId, daysAgo });
    }
  }

  return {
    accountTypes: unique.map((s) => s.accountType),
    verified: unique.some((s) => !!s.verifiedAt),
    supporter,
    streakWeeks: Math.max(0, ...weeks.values()),
    wins,
  };
}

/**
 * The earned roles for role sync: what to give this person, and every earned role sync may take
 * back. Only roles in `safe` (the bot may hand them out) are ever touched. Nothing at all when the
 * clan set none up, so a clan that never opens the section costs no queries.
 */
export async function earnedRolePlan(
  clanId: number,
  seatId: number,
  discordUserId: string,
  safe: Set<string>,
): Promise<{ give: Set<string>; managed: Set<string> }> {
  const cfg = await loadEarnedRoles(clanId);
  const all = [...earnedRoleIds(cfg)].filter((id) => safe.has(id));
  if (all.length === 0) return { give: new Set(), managed: new Set() };
  const facts = await earnedFactsFor(clanId, seatId, discordUserId);
  const give = new Set([...earnedTargets(cfg, facts)].filter((id) => safe.has(id)));
  return { give, managed: new Set(all) };
}

/**
 * Right after an event ends: hand its winner roles out now instead of on the next daily run. Only
 * when the clan set a winner role (its own or the clan-wide one). Best-effort.
 */
export async function giveWinnerRolesNow(clanId: number, eventId: number): Promise<void> {
  const cfg = await loadEarnedRoles(clanId);
  if (!cfg.eventWinner.roleId && !cfg.eventRoles.some((e) => e.eventId === eventId)) return;
  const winners = await db
    .selectDistinct({ seatId: playerEventFacts.clanMemberId })
    .from(playerEventFacts)
    .where(and(eq(playerEventFacts.eventId, eventId), eq(playerEventFacts.teamRank, 1)));
  const { syncRolesForClanMember } = await import('@/lib/discord-roles');
  for (const w of winners) if (w.seatId != null) await syncRolesForClanMember(w.seatId, undefined, true).catch(() => null);
}
