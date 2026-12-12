import { and, asc, eq, gte } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { db } from '@/db';
import { replayAudioReports, replayAudioSegments } from '@/db/schema';
import { requirePlatformApi } from '@/lib/platformAccess';
import { clipsBucket, presignedGet } from '@/lib/storage';
import { idParam } from '@/lib/voice/voiceGate';

export const dynamic = 'force-dynamic';

/**
 * A reported track's segment around the reported moment, for staff to listen to: a redirect to a
 * short-lived signed link into the private bucket. Staff hear it even when it is muted.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi('support');
  if ('response' in gate) return gate.response;
  const id = idParam((await params).id);
  const [rep] = id ? await db.select().from(replayAudioReports).where(eq(replayAudioReports.id, id)).limit(1) : [];
  const bucket = clipsBucket();
  if (!rep?.trackId || !bucket) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [seg] = await db
    .select({ key: replayAudioSegments.objectKey })
    .from(replayAudioSegments)
    .where(rep.atMs != null ? and(eq(replayAudioSegments.trackId, rep.trackId), gte(replayAudioSegments.toMs, rep.atMs)) : eq(replayAudioSegments.trackId, rep.trackId))
    .orderBy(asc(replayAudioSegments.fromMs))
    .limit(1);
  if (!seg) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const url = await presignedGet(seg.key, 300, bucket);
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
}
