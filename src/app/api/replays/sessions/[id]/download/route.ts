import { NextResponse } from 'next/server';

import { recordingDownload, recordingMeta } from '@/lib/recordingAccess';

import { notFound, recordingGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/download — the original recording as one file, for its owner only
 * (never their mods or anyone it is shared with): every stored chunk in order, gzipped JSON. Few a
 * minute: a long session is a big read.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-download', 4, params, 'owner');
  if (g instanceof NextResponse) return g;
  const meta = await recordingMeta(g.id);
  if (!meta) return notFound();
  const day = meta.startedAt.slice(0, 10);
  return new NextResponse(recordingDownload(g.ownerId, g.id, meta), {
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="anvil-recording-${g.id}-${day}.anvilrecording.json.gz"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
