import { NextResponse } from 'next/server';

import { verifyAdmin } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { cleanLadder } from '@/lib/rankLadders';
import { clanFacts, previewCounts, reviewEntries } from '@/lib/rankLaddersDb';

/**
 * POST { ladder }: a ladder as it is being edited, checked against today's roster. How many meet
 * each rank, and the list a review would make right now. Nothing is saved and nobody is told.
 */
export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const b = await request.json().catch(() => null);
  const ladder = cleanLadder(b?.ladder);
  if (!ladder) return NextResponse.json({ error: 'Name the ladder first.' }, { status: 400 });
  const [counts, data] = await Promise.all([previewCounts(clan.id, ladder), clanFacts(clan.id, [ladder])]);
  return NextResponse.json({ counts, list: reviewEntries(ladder, data, Date.now()).slice(0, 200) });
}
