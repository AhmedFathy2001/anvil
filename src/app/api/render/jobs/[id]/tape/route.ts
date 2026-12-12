import { NextResponse } from 'next/server';

import { renderTape } from '@/lib/clipRenders';
import { noStore, renderJobGate } from '@/lib/renderWorkerAuth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/render/jobs/:id/tape — the scene replay the worker draws for the job it holds (lib/clipRenders
 * renderTape: scrubbed as every replay is, with its owner's sound choice). The worker's secret and that
 * job's live claim only; 404 to anyone else, and once the job is done, failed or held by another attempt.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await renderJobGate(request, (await params).id);
  if (gate instanceof NextResponse) return gate;
  const tape = await renderTape(gate.job);
  if (!tape) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  return NextResponse.json(tape, { headers: noStore });
}
