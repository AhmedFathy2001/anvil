import { NextResponse } from 'next/server';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, rankReviews } from '@/db/schema';
import { verifyAdmin } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { BOSSES, SKILLS, bossMetricLabel, skillMetricLabel } from '@/lib/constants';
import { listBotChannels } from '@/lib/discord-broadcast';
import { anvilManagedRoleIds, fetchGuildRoles } from '@/lib/discord-roles';
import { isSafeAutomatedRole } from '@/lib/discordRoleSafety';
import { cleanLadder, ladderRoleIds, MAX_LADDERS, type Ladder, type ReviewEntry } from '@/lib/rankLadders';
import { loadLadders, RANK_STAFF_CHANNEL_KEY, saveLadders } from '@/lib/rankLaddersDb';
import { loadPointsConfig } from '@/lib/clanPointsDb';
import { loadPanels } from '@/lib/rolePanelsDb';
import { getSetting, setSetting } from '@/lib/settings';
import { gearItemName, gearPresets } from '@/lib/rankGearItems';
import { ladderReqs } from '@/lib/rankLadders';
import { RANKS_COMPLETE_KEY, RANK_NUMBERS_KEY, RANK_ORDER_KEY, STANDARD_RANKS, effectiveRankOrder, normalizeRank, parseRankNumbers, parseRankOrder, rankOrderWithNumbers, renamedTitles } from '@/lib/rankRules';
import { clanRankTitle } from '@/lib/clanRankIcons';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';

/**
 * Rank-ups (lib/rankLadders), for admins.
 *   GET   the ladders, the latest review of each, the roles a Discord ladder may give, channels, the
 *         roster's rank titles (to start a ladder from), and every skill and boss
 *   PUT   { ladders, staffChannel }
 */

/** Roles a Discord ladder may give: safe to automate, and not handed out by anything else. */
async function usableRoles(clanId: number, current: Ladder[]) {
  const roles = await fetchGuildRoles(clanId).catch(() => []);
  const managed = (await anvilManagedRoleIds(clanId, roles).catch(() => null)) ?? new Set<string>();
  const mine = new Set(ladderRoleIds(current));
  const panel = new Set((await loadPanels(clanId)).flatMap((p) => p.items.map((i) => i.roleId)));
  return roles
    .filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, '') && (!managed.has(r.id) || mine.has(r.id)) && !panel.has(r.id))
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, name: r.name, color: r.color ?? 0 }));
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const ladders = await loadLadders(clan.id);
  const [roles, channels, staffChannel, points, roster, reviews] = await Promise.all([
    usableRoles(clan.id, ladders),
    listBotChannels(clan.id).catch(() => ({ enabled: false, channels: [] })),
    getSetting(clan.id, RANK_STAFF_CHANNEL_KEY),
    loadPointsConfig(clan.id),
    db
      .select({ id: clanRoster.id, rsn: clanRoster.rsn, rank: clanRoster.rank })
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clan.id), isNull(clanRoster.leftAt)))
      .orderBy(clanRoster.rsn),
    db.select().from(rankReviews).where(eq(rankReviews.clanId, clan.id)).orderBy(desc(rankReviews.id)).limit(20),
  ]);
  // In-game lines staff approved are done once the roster shows the new rank.
  const rankOf = new Map(roster.map((r) => [r.id, (r.rank ?? '').trim().toLowerCase()]));
  const latest = ladders.map((l) => {
    const r = reviews.find((x) => x.ladderId === l.id);
    if (!r) return null;
    const entries = (JSON.parse(r.entries) as ReviewEntry[]).map((e) =>
      e.decision === 'approved' && l.kind === 'ingame' && e.to && rankOf.get(e.seatId) === e.to.trim().toLowerCase() ? { ...e, decision: 'done' as const } : e,
    );
    return { id: r.id, ladderId: l.id, reviewAt: r.reviewAt, entries };
  });
  const titles = new Map<string, number>();
  for (const r of roster) if (r.rank) titles.set(r.rank, (titles.get(r.rank) ?? 0) + 1);
  // Lowest first, as a ladder is read: the game's own order where the plugin has sent it.
  const [savedOrder, numbers] = await Promise.all([getSetting(clan.id, RANK_ORDER_KEY).then(parseRankOrder), getSetting(clan.id, RANK_NUMBERS_KEY).then(parseRankNumbers)]);
  const seniority = rankOrderWithNumbers(numbers, effectiveRankOrder(savedOrder.length > 0 ? savedOrder : STANDARD_RANKS, [...titles].map(([rank, count]) => ({ rank, count }))));
  const place = (name: string) => seniority.indexOf(normalizeRank(name) ?? '');
  // The game sent every rank the clan has set up: offer the ones nobody holds too.
  if ((await getSetting(clan.id, RANKS_COMPLETE_KEY)) === 'true') {
    const held = new Set([...titles.keys()].map((t) => normalizeRank(t)));
    const renamed = renamedTitles(numbers, [...titles.keys()]);
    for (const r of Object.keys(numbers)) if (!held.has(r) && !renamed.has(r)) titles.set(clanRankTitle(r), 0);
  }
  const presets = gearPresets();
  const gearIds = [...ladders.flatMap(ladderReqs).flatMap((r) => r.gear?.lines.flatMap((l) => l.options) ?? []), ...presets.flatMap((p) => p.gear.lines.flatMap((l) => l.options))];
  return NextResponse.json({
    ladders,
    reviews: latest.filter(Boolean),
    roles,
    botReady: channels.enabled,
    channels: channels.channels,
    staffChannel,
    // A need can ask for clan points: whether they are on, and the days they count over.
    points: { on: points.on, windowDays: points.windowDays },
    gearPresets: presets,
    // Names for the items gear checks and presets list, so the editor can show them.
    gearNames: Object.fromEntries([...new Set(gearIds)].map((id) => [id, gearItemName(id)])),
    rosterRanks: [...titles].map(([name, count]) => ({ name, count })).sort((a, b) => place(b.name) - place(a.name)),
    members: roster.map((r) => ({ id: r.id, rsn: r.rsn, rank: r.rank })),
    metrics: {
      skills: SKILLS.filter((s) => s !== 'overall').map((s) => ({ key: s, label: skillMetricLabel(s) })),
      bosses: BOSSES.map((b) => ({ key: b.key, label: bossMetricLabel(b.key) })),
    },
  });
}

export async function PUT(request: Request) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const b = await request.json().catch(() => null);
  if (!Array.isArray(b?.ladders)) return NextResponse.json({ error: 'ladders is required' }, { status: 400 });
  const ladders = (b.ladders as unknown[]).map(cleanLadder).filter((l): l is Ladder => !!l).slice(0, MAX_LADDERS);
  if (new Set(ladders.map((l) => l.id)).size !== ladders.length) return NextResponse.json({ error: 'Two ladders share an id.' }, { status: 400 });

  // Every role a Discord ladder gives must be one it may give.
  const wanted = ladderRoleIds(ladders);
  if (wanted.length) {
    const usable = new Set((await usableRoles(clan.id, await loadLadders(clan.id))).map((r) => r.id));
    const bad = wanted.find((id) => !usable.has(id));
    if (bad) return NextResponse.json({ error: 'One of those roles can’t be given by a ladder: it’s above Anvil’s bot, has staff permissions, or something else already hands it out.' }, { status: 400 });
  }
  const staffChannel = typeof b.staffChannel === 'string' && b.staffChannel ? b.staffChannel : null;
  if (staffChannel) {
    const { channels } = await listBotChannels(clan.id).catch(() => ({ channels: [] as { id: string }[] }));
    if (!channels.some((c) => c.id === staffChannel)) return NextResponse.json({ error: 'Anvil’s bot can’t post in that channel.' }, { status: 400 });
  }
  await saveLadders(clan.id, ladders);
  await setSetting(clan.id, RANK_STAFF_CHANNEL_KEY, staffChannel);
  return NextResponse.json({ ok: true, ladders });
}
