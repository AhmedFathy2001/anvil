import { NextResponse } from 'next/server';

import { verifyAdminOrModerator } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { decideTrial, gradeTrial } from '@/lib/clanTrialsDb';

// PATCH { grades?, notes? }: grade while it waits. PATCH { decide: 'passed' | 'failed', note? }: decide.
export async function PATCH(request: Request, { params }: { params: Promise<{ trialId: string }> }) {
  const session = await verifyAdminOrModerator();
  if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const trialId = Number((await params).trialId);
  const b = await request.json().catch(() => null);
  if (!Number.isInteger(trialId) || !b) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  if (b.decide === 'passed' || b.decide === 'failed') {
    const ok = await decideTrial(clan.id, clan.name, trialId, session.userId, b.decide, b.note);
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Someone already decided this one.' }, { status: 409 });
  }
  const ok = await gradeTrial(clan.id, trialId, session.userId, { grades: b.grades, notes: b.notes });
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'This trial isn’t waiting for grading.' }, { status: 409 });
}
