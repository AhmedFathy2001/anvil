import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { pollsForMember } from '@/lib/clanPollsDb';

// GET /api/polls: this clan's polls for its members: open ones with the caller's vote, recent
// results, and a winner's pick when the caller is one of the winners picking.
export async function GET(request: Request) {
  const clan = await requireClanFromRequest(request).catch(() => null);
  if (!clan) return NextResponse.json({ polls: [], picks: [], canVote: false, pickingCount: 0 });
  const session = await verifyUser();
  return NextResponse.json(await pollsForMember(clan.id, session?.playerId ?? null));
}
