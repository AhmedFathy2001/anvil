import { NextResponse } from 'next/server';

import { failRender } from '@/lib/clipRenders';
import { noStore, renderJobGate } from '@/lib/renderWorkerAuth';

export const dynamic = 'force-dynamic';

/** POST /api/render/jobs/:id/fail — the worker couldn't draw the job: { error }. Tried again while tries are left (lib/clipRenders failRender). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await renderJobGate(request, (await params).id);
  if (gate instanceof NextResponse) return gate;
  const body = (await request.json().catch(() => ({}))) as { error?: unknown };
  await failRender(gate.job, gate.claim, typeof body.error === 'string' ? body.error : 'worker-failed');
  return NextResponse.json({ ok: true }, { headers: noStore });
}
