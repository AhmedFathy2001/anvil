import { NextResponse } from 'next/server';
import { and, count, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, clanStaff, users } from '@/db/schema';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { requireClan } from '@/lib/clanContext';
import { refuseCreatorSpace } from '@/lib/creatorGuard';
import { fetchGuildRoles } from '@/lib/discord-roles';
import { isSafeAutomatedRole } from '@/lib/discordRoleSafety';
import {
  MAX_RANK_RULES,
  RANK_ORDER_KEY,
  RANK_RULES_KEY,
  RANK_RULES_REMOVE_KEY,
  STAFF_LEVELS,
  STANDARD_RANKS,
  applyRankRules,
  effectiveRankOrder,
  highestRank,
  normalizeRank,
  parseRankNumbers,
  parseRankOrder,
  parseRankRules,
  RANKS_COMPLETE_KEY,
  RANK_NUMBERS_KEY,
  rankOrderWithNumbers,
  renamedTitles,
  type StaffSuggestion,
} from '@/lib/rankRules';
import { applyRankStaffRules } from '@/lib/rankStaffApply';
import { mayAutoGrant } from '@/lib/rankStaffGrants';
import { getSetting, setSetting } from '@/lib/settings';

/**
 * Rank rules on the Roles page (lib/rankRules): which Discord role each in-game rank earns, the
 * clan's rank ladder that "or higher" reads, and site access: an automatic rule gives and takes it
 * back on its own (lib/rankStaffApply, after every roster sync and every save here); an "ask me" rule
 * only suggests it, and approving goes through the ordinary staff route with its usual checks.
 * Admins only.
 */

/** Where someone's current grant sits on the suggestion scale. */
function currentLevel(row: { role: string; canEditTiles: boolean } | undefined): StaffSuggestion {
  if (!row) return 'none';
  if (row.role === 'owner' || row.role === 'admin') return 'admin';
  if (row.role === 'treasurer') return 'treasurer';
  if (row.role === 'moderator') return 'moderator';
  return row.canEditTiles ? 'editor' : 'none';
}

async function view(clanId: number) {
  const [rulesRaw, orderRaw, numbersRaw, completeRaw, removeRaw, guildRoles, rankCounts] = await Promise.all([
    getSetting(clanId, RANK_RULES_KEY),
    getSetting(clanId, RANK_ORDER_KEY),
    getSetting(clanId, RANK_NUMBERS_KEY),
    getSetting(clanId, RANKS_COMPLETE_KEY),
    getSetting(clanId, RANK_RULES_REMOVE_KEY),
    fetchGuildRoles(clanId).catch(() => []),
    db
      .select({ rank: clanRoster.rank, n: count() })
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')))
      .groupBy(clanRoster.rank),
  ]);
  const rules = parseRankRules(rulesRaw);
  const position = new Map<string, number>();
  for (const r of guildRoles) {
    const k = normalizeRank(r.name);
    if (k) position.set(k, r.position);
  }
  const roster = rankCounts.filter((r) => r.rank).map((r) => ({ rank: r.rank as string, count: Number(r.n) }));
  // A clan with nothing saved starts from the standard OSRS titles, plus whatever its roster holds.
  const saved = parseRankOrder(orderRaw);
  const ladder = effectiveRankOrder(saved.length > 0 ? saved : STANDARD_RANKS, roster, (k) => position.get(k) ?? null);
  // The game's own order wherever the plugin has sent it. A title renamed away in game goes, unless
  // a rule still names it.
  const numbers = parseRankNumbers(numbersRaw);
  const gone = renamedTitles(numbers, roster.map((r) => r.rank));
  // The game sent the whole list: a rank that isn't on it, and nobody holds, isn't the clan's.
  if (completeRaw === 'true') {
    const held = new Set(roster.map((r) => normalizeRank(r.rank)));
    for (const r of ladder) if (!(r in numbers) && !held.has(r)) gone.add(r);
  }
  for (const r of rules) gone.delete(r.rank);
  const order = rankOrderWithNumbers(numbers, ladder).filter((r) => !gone.has(r));

  // Site-access suggestions: linked members whose highest rank a rule says should have more access
  // than they hold now. Promotions only — a grant made by hand is never second-guessed downward.
  const suggestions: { userId: number; name: string; rank: string; current: StaffSuggestion; suggested: StaffSuggestion }[] = [];
  // Only "ask me" rules suggest; an automatic rule has already given what it gives.
  const askRules = rules.filter((r) => !r.staffAuto);
  if (askRules.some((r) => r.staff !== 'none')) {
    const seats = await db
      .select({ userId: users.id, name: users.displayName, rank: clanRoster.rank })
      .from(clanRoster)
      .innerJoin(users, eq(users.playerId, clanRoster.playerId))
      .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')));
    const byUser = new Map<number, { name: string; ranks: (string | null)[] }>();
    for (const s of seats) {
      const e = byUser.get(s.userId) ?? { name: s.name ?? 'Member', ranks: [] };
      e.ranks.push(s.rank);
      byUser.set(s.userId, e);
    }
    const grants = await db
      .select({ userId: clanStaff.userId, role: clanStaff.role, canEditTiles: clanStaff.canEditTiles })
      .from(clanStaff)
      .where(eq(clanStaff.clanId, clanId));
    const grantOf = new Map(grants.map((g) => [g.userId, g]));
    for (const [userId, u] of byUser) {
      const top = highestRank(u.ranks, order);
      const suggested = applyRankRules(askRules, order, top).staff;
      const current = currentLevel(grantOf.get(userId));
      if (STAFF_LEVELS.indexOf(suggested) > STAFF_LEVELS.indexOf(current)) {
        suggestions.push({ userId, name: u.name, rank: top ?? '', current, suggested });
      }
    }
  }

  return {
    rules,
    order,
    /** Ranks whose place comes from the game; the rest can be moved by hand. */
    fromGame: order.filter((r) => r in numbers),
    /** The game sent every rank the clan has, so one that isn't among them is gone. */
    complete: completeRaw === 'true',
    remove: removeRaw !== 'false',
    rosterRanks: Object.fromEntries(roster.map((r) => [normalizeRank(r.rank), r.count])),
    roles: guildRoles
      .filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, ''))
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color ?? 0 })),
    suggestions,
  };
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  return NextResponse.json(await view(clan.id));
}

/** { rules?, order?, remove? } — each saved when present. */
export async function PUT(request: Request) {
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  // Rank rules read the in-game roster's ranks; a creator space has none.
  const refused = refuseCreatorSpace(clan);
  if (refused) return refused;
  const body = (await request.json().catch(() => ({}))) as { rules?: unknown; order?: unknown; remove?: unknown };
  if (body.rules !== undefined) {
    if (Array.isArray(body.rules) && body.rules.length > MAX_RANK_RULES) {
      return NextResponse.json({ error: `At most ${MAX_RANK_RULES} rules.` }, { status: 400 });
    }
    // Stamp each rule with its rank's in-game number, so automatic access compares numbers and a
    // title renamed in game later can't move it (lib/rankStaffGrants).
    const numbers = parseRankNumbers(await getSetting(clan.id, RANK_NUMBERS_KEY));
    const stored = new Map(parseRankRules(await getSetting(clan.id, RANK_RULES_KEY)).map((r) => [r.id, r]));
    const rules = parseRankRules(body.rules).map((r) => ({ ...r, rankNum: numbers[r.rank] ?? null, autoBy: null as string | null }));
    // WHO MAY MAKE ACCESS AUTOMATIC: only someone who could give that role by hand, so an automatic
    // Admin rule needs the owner. The author's role is stored on the rule and caps what it gives
    // (lib/rankStaffGrants mayAutoGrant). An automatic rule saved unchanged keeps its author, so an
    // admin editing another rule doesn't trip over the owner's.
    for (const r of rules) {
      if (!r.staffAuto || r.staff === 'none') continue;
      const was = stored.get(r.id);
      if (was && was.staffAuto && was.autoBy && was.rank === r.rank && was.mode === r.mode && was.staff === r.staff) {
        r.autoBy = was.autoBy;
        r.rankNum = was.rankNum ?? r.rankNum;
        continue;
      }
      if (!mayAutoGrant(session.role, r.staff)) {
        return NextResponse.json(
          { error: r.staff === 'admin' ? 'Only the owner can give Admin automatically.' : 'You can only make a role automatic if you could give it by hand.' },
          { status: 403 },
        );
      }
      r.autoBy = session.role;
    }
    // Only roles the bot may safely automate (no admin / manage permissions, not bot-managed). Roles
    // already saved passed this once and role sync checks them again, so one deleted in Discord doesn't
    // stop an admin changing another rank.
    const saved = new Set([...stored.values()].map((r) => r.roleId));
    const picked = rules.map((r) => r.roleId).filter((id): id is string => !!id && !saved.has(id));
    if (picked.length > 0) {
      const safe = new Set(
        (await fetchGuildRoles(clan.id)).filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, '')).map((r) => r.id),
      );
      if (picked.some((id) => !safe.has(id))) {
        return NextResponse.json({ error: 'That role has powerful permissions, so Anvil won’t hand it out. Pick another.' }, { status: 400 });
      }
    }
    await setSetting(clan.id, RANK_RULES_KEY, JSON.stringify(rules));
  }
  if (body.order !== undefined) await setSetting(clan.id, RANK_ORDER_KEY, JSON.stringify(parseRankOrder(body.order)));
  if (typeof body.remove === 'boolean') await setSetting(clan.id, RANK_RULES_REMOVE_KEY, body.remove ? 'true' : 'false');
  // Automatic site access follows the rules as saved, now rather than at the next sync.
  if (body.rules !== undefined || body.order !== undefined) await applyRankStaffRules(clan.id).catch(() => 0);
  return NextResponse.json(await view(clan.id));
}
