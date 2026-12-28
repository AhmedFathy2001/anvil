import { NextResponse } from 'next/server';
import { timingSafeStrEqual } from '@/lib/auth';
import { repairCatchUps } from '@/lib/catchUpRepairDb';

// Run by hand, once, after lib/catchUp is live: spreads the backlogs already stored (lib/catchUpRepairDb).
// Says what it would do; `?apply=1` does it. `?after=<account id>&limit=300`, until `next` is null.

const CRON_SECRET = process.env.CRON_SECRET;

export const maxDuration = 300;

export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production' && !CRON_SECRET) {
    return NextResponse.json({ error: 'Server misconfigured: CRON_SECRET is required in production' }, { status: 500 });
  }
  const authHeader = request.headers.get('authorization');
  const hasValidSecret = !!CRON_SECRET && timingSafeStrEqual(authHeader ?? '', `Bearer ${CRON_SECRET}`);
  // Local dev only. In production a missing secret is a 500 above, never an open door.
  const devBypass = process.env.NODE_ENV !== 'production' && !CRON_SECRET && request.headers.get('x-vercel-cron') === '1';
  if (!hasValidSecret && !devBypass) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const q = new URL(request.url).searchParams;
  const result = await repairCatchUps({
    apply: q.get('apply') === '1',
    afterId: Math.max(0, Number(q.get('after')) || 0),
    limit: Math.min(1_000, Math.max(1, Number(q.get('limit')) || 300)),
  });
  return NextResponse.json({ success: true, applied: q.get('apply') === '1', ...result });
}
