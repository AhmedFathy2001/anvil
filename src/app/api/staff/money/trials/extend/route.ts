import { NextResponse } from 'next/server';

import { requireOwnerApi } from '@/lib/ownerAccess';
import { TrialError, extendPlanTrial } from '@/lib/ownerTrials';

/** POST { clanId, days }: move a clan's running plan trial's end later. Platform root, like every trial. */
export async function POST(request: Request) {
  const gate = await requireOwnerApi();
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as { clanId?: unknown; days?: unknown } | null;
  const clanId = Number(body?.clanId);
  if (!Number.isInteger(clanId) || clanId <= 0) return NextResponse.json({ error: 'Bad clan id' }, { status: 400 });
  try {
    const { endsAt } = await extendPlanTrial(clanId, Number(body?.days), gate.actor.user.userId);
    return NextResponse.json({ ok: true, endsAt: endsAt.toISOString() });
  } catch (err) {
    if (err instanceof TrialError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
