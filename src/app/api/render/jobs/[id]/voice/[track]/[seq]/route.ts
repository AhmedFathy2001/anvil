import { NextResponse } from 'next/server';

import { renderVoiceSegment } from '@/lib/clipRenders';
import { noStore, renderJobGate } from '@/lib/renderWorkerAuth';

export const dynamic = 'force-dynamic';

const int = (raw: string) => (/^\d{1,10}$/.test(raw) && Number(raw) <= 2_147_483_647 ? Number(raw) : -1);

/** GET /api/render/jobs/:id/voice/:track/:seq — one voice segment's bytes for the job, on the same terms as its track list. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; track: string; seq: string }> }) {
  const p = await params;
  const gate = await renderJobGate(request, p.id);
  if (gate instanceof NextResponse) return gate;
  const track = int(p.track);
  const seq = int(p.seq);
  const bytes = track > 0 && seq >= 0 ? await renderVoiceSegment(gate.job, track, seq) : null;
  if (!bytes) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  return new NextResponse(new Uint8Array(bytes), { headers: { ...noStore, 'Content-Type': 'application/octet-stream' } });
}
