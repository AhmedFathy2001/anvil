import { NextResponse } from 'next/server';

import { idParam, noStore, notFound, voiceGate } from '@/lib/voice/voiceGate';
import { deleteTrack } from '@/lib/voice/voiceStore';

export const dynamic = 'force-dynamic';

/** DELETE /api/voice/tracks/:id — deletes one of your audio tracks now (the replay stays). */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await voiceGate(request, 'voice-write', 30);
  if (g instanceof NextResponse) return g;
  const id = idParam((await params).id);
  if (!id) return notFound();
  return (await deleteTrack(g.userId, id)) ? NextResponse.json({ ok: true }, { headers: noStore }) : notFound();
}
