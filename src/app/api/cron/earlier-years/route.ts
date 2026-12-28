import { NextResponse } from 'next/server';
import { timingSafeStrEqual } from '@/lib/auth';
import { fillEarlierYears } from '@/lib/earlierYear';

// Run by hand, once a minute, before a year's Wrapped is announced: fills in the months before Anvil
// first read each member (lib/earlierYear), a few members a call. `?year=2026&limit=4`. Done when
// `left` is 0. Leaves part of the minute's allowance to people looking players up.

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
  const year = q.get('year') ?? '';
  if (!/^\d{4}$/.test(year)) return NextResponse.json({ error: 'year is needed, like ?year=2026' }, { status: 400 });
  const result = await fillEarlierYears(year, Math.min(5, Math.max(1, Number(q.get('limit')) || 4)));
  return NextResponse.json({ success: true, timestamp: new Date().toISOString(), ...result });
}
