import { NextResponse } from 'next/server';

import { claimRenderJob } from '@/lib/clipRenders';
import { noStore, renderWorkerGate } from '@/lib/renderWorkerAuth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/render/claim — the render worker (scripts/render-worker) asks for its next job
 * (lib/clipRenders claimRenderJob): 200 { job } with the claim for this attempt, 204 none waiting.
 * The worker's secret only (lib/renderWorkerAuth); 404 to anyone else.
 */
export async function POST(request: Request) {
  const denied = renderWorkerGate(request);
  if (denied) return denied;
  const job = await claimRenderJob();
  if (!job) return new NextResponse(null, { status: 204, headers: noStore });
  return NextResponse.json({ job }, { headers: noStore });
}
