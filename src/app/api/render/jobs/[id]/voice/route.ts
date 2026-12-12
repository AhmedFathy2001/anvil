import { NextResponse } from 'next/server';

import { renderVoice } from '@/lib/clipRenders';
import { noStore, renderJobGate } from '@/lib/renderWorkerAuth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/render/jobs/:id/voice — the voice tracks the job's video carries, as a public viewer hears
 * the clip (lib/clipRenders renderVoice: no PC audio its owner keeps off public replays, nothing staff
 * muted). Same gate as the tape.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await renderJobGate(request, (await params).id);
  if (gate instanceof NextResponse) return gate;
  const tracks = await renderVoice(gate.job);
  return NextResponse.json({ tracks: tracks.map((t) => ({ id: t.id, kind: t.kind, segments: t.segments })) }, { headers: noStore });
}
