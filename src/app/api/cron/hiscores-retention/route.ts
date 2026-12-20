import { NextResponse } from 'next/server';
import { timingSafeStrEqual } from '@/lib/auth';
import { runHiscoresRetention } from '@/lib/hiscoresMembersDb';

// Daily: the keep-rules for names not on Anvil (lib/hiscoresMembers). Readings of a name nothing reads
// any more are deleted 30 days after the last one; every other unclaimed account is folded to its
// latest reading plus one point a week. Claimed accounts are never touched. `?dryRun=1` counts what
// it WOULD delete and fold, changing nothing.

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
  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';
  const result = await runHiscoresRetention({ dryRun });
  return NextResponse.json({ success: true, timestamp: new Date().toISOString(), ...result });
}
