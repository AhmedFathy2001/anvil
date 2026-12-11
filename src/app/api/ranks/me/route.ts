import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { myProgress } from '@/lib/rankLaddersDb';

// GET /api/ranks/me: where the signed-in member's characters stand on this clan's rank ladders.
// Their own progress only; what other members need or have is staff's.
export async function GET(request: Request) {
  const session = await verifyUser();
  const clan = await requireClanFromRequest(request).catch(() => null);
  if (!session?.playerId || !clan) return NextResponse.json({ ladders: [] });
  return NextResponse.json({ ladders: await myProgress(clan.id, session.playerId) });
}
