import { NextResponse } from 'next/server';

import { claimRenderJob } from '@/lib/clipRenders';
import { noStore, renderWorkerGate } from '@/lib/renderWorkerAuth';
import { recordingSwitchOn } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/render/claim — the render worker (scripts/render-worker) asks for its next job
 * (lib/clipRenders claimRenderJob): 200 { job } with the claim for this attempt, 204 none waiting.
 * The worker's secret only (lib/renderWorkerAuth); 404 to anyone else. While the recording switch is off
 * (lib/recordingSwitch) it hands out nothing new: 204, as with none waiting.
 */
export async function POST(request: Request) {
  const denied = renderWorkerGate(request);
  if (denied) return denied;
  if (!(await recordingSwitchOn())) return new NextResponse(null, { status: 204, headers: noStore });
  const job = await claimRenderJob();
  if (!job) return new NextResponse(null, { status: 204, headers: noStore });
  return NextResponse.json({ job }, { headers: noStore });
}
