import { NextResponse } from 'next/server';

import { bad, idParam, noStore, notFound, voiceDroppedGate, voiceGate } from '@/lib/voice/voiceGate';
import { VOICE_SEGMENT_MAX_MS } from '@/lib/voice/voiceRules';
import { addTrackMute } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/voice/tracks/:id/mutes {from, to} — a stretch you muted this track live (tape ms), kept so
 * the recording plays it silent. Long mutes come in pieces (the page sends one every few minutes).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await voiceGate(request, 'voice-mutes', 30);
  if (g instanceof NextResponse) return g;
  const id = idParam((await params).id);
  if (!id) return notFound();
  const body = (await request.json().catch(() => null)) as { from?: unknown; to?: unknown } | null;
  const from = typeof body?.from === 'number' ? body.from : NaN;
  const to = typeof body?.to === 'number' ? body.to : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > VOICE_SEGMENT_MAX_MS * 4) return bad('Bad stretch');
  return (await addTrackMute(g.userId, id, { from, to })) ? NextResponse.json({ ok: true }, { headers: noStore }) : notFound();
}
