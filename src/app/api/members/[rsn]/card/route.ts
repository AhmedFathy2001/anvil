import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { canSeeClan } from '@/lib/clanAccess';
import { requireClan } from '@/lib/clanContext';
import { memberCard } from '@/lib/memberCard';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** One member's tier, five sides and pictures, for the Members page's side panel. As public as their page. */
export async function GET(request: Request, { params }: { params: Promise<{ rsn: string }> }) {
  const clan = await requireClan();
  const user = await verifyUser();
  const limit = await rateLimit(request, 'member-card', { limit: 90, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Slow down a moment.' }, { status: 429 });
  const sees = await canSeeClan({ clanId: clan.id, visibility: clan.visibility, playerId: user?.playerId, userId: user?.userId });
  const card = sees ? await memberCard(clan.id, (await params).rsn, user?.playerId ?? null) : null;
  if (!card) return NextResponse.json({ error: 'No such member.' }, { status: 404 });
  return NextResponse.json(card, { headers: { 'Cache-Control': 'private, max-age=60' } });
}
