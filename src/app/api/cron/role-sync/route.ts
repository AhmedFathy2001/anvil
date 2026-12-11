import { NextResponse, after } from 'next/server';

import { timingSafeStrEqual } from '@/lib/auth';
import { log } from '@/lib/logger';
import { sweepAllClanRoles } from '@/lib/roleSyncSweep';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CRON_SECRET = process.env.CRON_SECRET;

/**
 * Daily: role sync for every clan that has it on (lib/roleSyncSweep). It is what takes back roles
 * that run out by themselves (an event winner's, a lapsed streak's) and catches anything a login or
 * plugin link didn't. Answers at once and sweeps after, since a big guild takes minutes.
 * Same Bearer-CRON_SECRET auth as the other /api/cron jobs.
 */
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

  after(async () => {
    const started = Date.now();
    const r = await sweepAllClanRoles().catch((err) => {
      log.error('role-sync-cron.failed', { err: String(err) });
      return null;
    });
    if (r) log.info('role-sync-cron.done', { ...r, ms: Date.now() - started });
  });
  return NextResponse.json({ ok: true, started: true });
}
