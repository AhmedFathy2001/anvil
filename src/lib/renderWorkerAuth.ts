import { NextResponse } from 'next/server';

import { timingSafeStrEqual } from '@/lib/auth';
import type { ClipRender } from '@/db/schema';
import { jobForClaim } from '@/lib/clipRenders';

/**
 * The render worker's way in (api/render/*, lib/clipRenders): `Authorization: Bearer <RENDER_WORKER_SECRET>`,
 * compared in constant time. The secret lives only on the worker's box and in the site's env; without one
 * set (or one too short to be a secret) every render route answers 404, as if it were not there. A job's
 * own calls also carry the claim the worker got for that attempt (X-Render-Claim), so a worker taken for
 * dead can't read or write a job someone else holds now.
 */
const MIN_SECRET = 32;

export const noStore = { 'Cache-Control': 'private, no-store' };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

export function renderWorkerAllowed(request: Request): boolean {
  const secret = process.env.RENDER_WORKER_SECRET ?? '';
  if (secret.length < MIN_SECRET) return false;
  return timingSafeStrEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`);
}

/** The worker, or a 404 for anyone else. */
export function renderWorkerGate(request: Request): NextResponse | null {
  return renderWorkerAllowed(request) ? null : notFound();
}

/** The worker and the job its claim holds (route param `id`), or a 404. */
export async function renderJobGate(request: Request, rawId: string): Promise<{ job: ClipRender; claim: string } | NextResponse> {
  const denied = renderWorkerGate(request);
  if (denied) return denied;
  const id = /^\d{1,10}$/.test(rawId) ? Number(rawId) : 0;
  const claim = request.headers.get('x-render-claim') ?? '';
  const job = id > 0 && id <= 2_147_483_647 ? await jobForClaim(id, claim) : null;
  return job ? { job, claim } : notFound();
}
