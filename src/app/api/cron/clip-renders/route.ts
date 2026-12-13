import { NextResponse } from 'next/server';
import { timingSafeStrEqual } from '@/lib/auth';
import { runClipRenderSweep } from '@/lib/clipRenders';
import { log } from '@/lib/logger';
import { recordingSwitchOn } from '@/lib/recordingSwitch';

// Every minute (lib/clipRenders runClipRenderSweep): clips whose OBS clip didn't come within the grace post
// with their replay video (the embed first when it isn't drawn yet), finished replay videos are edited into
// posts that went out without one, and render jobs out of tries or too old are let go.

const CRON_SECRET = process.env.CRON_SECRET;

export const maxDuration = 120;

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
  // The recording switch is off (lib/recordingSwitch): no new replay posts or renders.
  if (!(await recordingSwitchOn())) return NextResponse.json({ success: true, skipped: 'recording_off' });
  const r = await runClipRenderSweep(Date.now());
  if (r.gaveUp || r.posted || r.attached || r.queued) log.info('clip-renders.tick', r);
  return NextResponse.json({ success: true, ...r });
}
