import { NextResponse } from 'next/server';

import { noStore, voiceGate } from '@/lib/voice/voiceGate';
import { setVoicePrefs } from '@/lib/voice/voiceStore';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/voice/prefs {pcAck?, pcOn?, mutePcPublic?} — your voice choices, kept on your account so
 * they follow you to any device: the PC audio warning accepted (once), the PC audio switch as you
 * left it, and whether PC audio stays off public streams and replays others watch.
 */
export async function PATCH(request: Request) {
  const g = await voiceGate(request, 'voice-prefs', 30);
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request' }, { status: 400, headers: noStore });
  const pick = (k: string) => (typeof body[k] === 'boolean' ? (body[k] as boolean) : undefined);
  const prefs = await setVoicePrefs(g.userId, { pcAck: pick('pcAck'), pcOn: pick('pcOn'), mutePcPublic: pick('mutePcPublic') });
  return NextResponse.json({ prefs }, { headers: noStore });
}
