import { NextResponse } from 'next/server';

import { pushEnabled } from '@/lib/serverInfo';
import { clipsBucket } from '@/lib/storage';
import { voiceGate, noStore } from '@/lib/voice/voiceGate';
import { voicePrefs, voiceTarget } from '@/lib/voice/voiceStore';

export const dynamic = 'force-dynamic';

/**
 * GET /api/voice/state — what the voice page (/live/voice) works with, asked every few seconds: your
 * stream running now (voice goes live with it) and the session recording now (voice is kept with it),
 * your voice choices, and whether this deployment can carry live voice and keep recordings.
 */
export async function GET(request: Request) {
  const g = await voiceGate(request, 'voice-state', 40);
  if (g instanceof NextResponse) return g;
  const [target, prefs] = await Promise.all([voiceTarget(g.userId), voicePrefs(g.userId)]);
  return NextResponse.json({ ...target, prefs, push: pushEnabled(), storage: !!clipsBucket(), now: Date.now() }, { headers: noStore });
}
