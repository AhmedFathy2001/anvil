import { NextResponse } from 'next/server';
import { timingSafeStrEqual } from '@/lib/auth';
import { runClipStorageSweep } from '@/lib/clipStorage';
import { log } from '@/lib/logger';

// Daily: count everyone's kept clip videos against their storage (lib/clipStorage), send the 80% and
// 100% warnings not sent yet, and for people over it longer than the 7-day grace, expire their oldest
// unpinned videos until they fit (deleted from storage; the clip cards and replays stay; they're told).
// `?dryRun=1` lists what it WOULD expire and sends and changes nothing.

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
  const r = await runClipStorageSweep(Date.now(), { dryRun });
  const videos = r.expired.reduce((t, e) => t + e.clipIds.length, 0);
  log.info('clip-storage.tick', { dryRun, people: r.people, expiredFor: r.expired.length, videos });
  return NextResponse.json({ success: true, dryRun, people: r.people, videos, expired: r.expired });
}
