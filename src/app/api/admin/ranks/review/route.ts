import { NextResponse } from 'next/server';

import { verifyAdmin, verifyUser } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { decideEntry } from '@/lib/rankLaddersDb';

/**
 * POST { reviewId, seatId, decision: 'approved' | 'declined' }: staff's call on one line of a review.
 * A Discord ladder's role moves now; an in-game rank is changed in game, and the line shows done
 * once the roster has the new rank.
 */
export async function POST(request: Request) {
  const session = (await verifyAdmin()) ? await verifyUser() : null;
  if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const b = await request.json().catch(() => null);
  if (!Number.isInteger(b?.reviewId) || !Number.isInteger(b?.seatId) || (b.decision !== 'approved' && b.decision !== 'declined')) {
    return NextResponse.json({ error: 'reviewId, seatId and decision are required' }, { status: 400 });
  }
  const entry = await decideEntry(clan.id, b.reviewId, b.seatId, b.decision, session.userId);
  if (!entry) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ ok: true, entry });
}
