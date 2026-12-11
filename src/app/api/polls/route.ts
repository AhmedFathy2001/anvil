import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { weeklyCompetitions } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { optionLabel, parseWinnersPick, pickPool, WINNERS_PICK_KEY } from '@/lib/clanPolls';
import { isClanMemberPlayer, memberPolls, parsePickers, picksOf, pollView } from '@/lib/clanPollsDb';
import { getSetting } from '@/lib/settings';

// GET /api/polls: this clan's polls for its members: open ones with the caller's vote, recent
// results, and a winner's pick when the caller is one of the winners picking.
export async function GET(request: Request) {
  const clan = await requireClanFromRequest(request).catch(() => null);
  if (!clan) return NextResponse.json({ polls: [], picks: [], canVote: false });
  const session = await verifyUser();
  const playerId = session?.playerId ?? null;
  const rows = await memberPolls(clan.id);
  const canVote = playerId != null && (await isClanMemberPlayer(clan.id, playerId));
  const polls = await Promise.all(rows.filter((r) => r.status !== 'picking').map((r) => pollView(r, canVote ? playerId : null)));

  const picks = [];
  if (playerId != null) {
    const cfg = parseWinnersPick(await getSetting(clan.id, WINNERS_PICK_KEY));
    for (const r of rows) {
      if (r.status !== 'picking' || !parsePickers(r.pickers).includes(playerId)) continue;
      const source = r.sourceCompetitionId
        ? await db.query.weeklyCompetitions.findFirst({ where: and(eq(weeklyCompetitions.id, r.sourceCompetitionId), eq(weeklyCompetitions.clanId, clan.id)) })
        : null;
      picks.push({
        pollId: r.id,
        competition: source?.title ?? null,
        pickBy: r.pickBy,
        maxPicks: r.maxPicks,
        pool: pickPool(cfg, source?.type ?? 'skill').map((o) => ({ ...o, label: optionLabel(o) })),
        mine: await picksOf(r.id, playerId),
      });
    }
  }
  // Someone else's pick in progress: members see that it's coming, not what's being picked.
  const pickingCount = rows.filter((r) => r.status === 'picking').length;
  return NextResponse.json({ polls, picks, canVote, pickingCount });
}
