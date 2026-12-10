import { NextResponse } from 'next/server';

import { requirePlatformApi } from '@/lib/platformAccess';
import { reportShotKey } from '@/lib/replayProblems';
import { clipsBucket, presignedGet } from '@/lib/storage';

export const dynamic = 'force-dynamic';

/**
 * A viewer report's screenshot, for staff: a redirect to a short-lived signed link into the private
 * bucket (lib/replayProblems). The guard runs here: the /staff layout covers pages, not /api.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const key = await reportShotKey(id);
  const bucket = clipsBucket();
  if (!key || !bucket) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const url = await presignedGet(key, 300, bucket);
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
}
