import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { cleanPluginRequest } from '@/lib/pluginRequestRules';
import { createPluginRequest, listPluginRequests } from '@/lib/pluginRequests';
import { rateLimitByKey } from '@/lib/rate-limit';
import { isManagedMediaUrl } from '@/lib/storage';
import { recordingApiGate } from '@/lib/recordingSwitch';

/** A screenshot must be one /api/feedback/upload stored: our media host, under a feedback folder. */
function isFeedbackMedia(url: string): boolean {
  if (!isManagedMediaUrl(url)) return false;
  try {
    return new URL(url).pathname.split('/').includes('feedback');
  } catch {
    return false;
  }
}

/** GET /api/plugin-requests: the queue (lib/pluginRequests), most votes first. Signed in only. */
export async function GET() {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const user = await verifyUser();
  if (!user?.userId) return NextResponse.json({ error: 'Sign in to see plugin requests.' }, { status: 401 });
  return NextResponse.json({ requests: await listPluginRequests(user.userId) });
}

/**
 * POST /api/plugin-requests { name, want, shot? }: ask for a RuneLite plugin in replays and live.
 * Signed in only; a few a minute and PLUGIN_REQUESTS_PER_DAY a day. One already asked for gets a vote.
 */
export async function POST(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const user = await verifyUser();
  if (!user?.userId) return NextResponse.json({ error: 'Sign in to request a plugin.' }, { status: 401 });
  const rl = await rateLimitByKey('plugin-request', String(user.userId), { limit: 3, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Slow down a little.' }, { status: 429 });
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = cleanPluginRequest(raw, isFeedbackMedia);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const out = await createPluginRequest(user.userId, parsed.value);
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ id: out.id, existing: out.existing, requests: await listPluginRequests(user.userId) });
}
