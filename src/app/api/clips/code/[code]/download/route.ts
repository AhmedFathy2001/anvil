import { NextResponse } from 'next/server';

import { replayOf } from '@/lib/clipReplay';

import { codeGate, notFound } from '../gate';

export const dynamic = 'force-dynamic';

/**
 * GET /api/clips/code/:code/download — the clip's scene replay as a file (gzipped JSON, what the
 * site plays), for whoever may watch it: the streamer, their mods, the viewer who clipped it, and
 * anyone the clip's visibility lets in.
 */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const g = await codeGate(request, 'download', params);
  if (g instanceof NextResponse) return g;
  const replay = await replayOf(g.clip.id);
  if (!replay) return notFound();
  const name = `${g.clip.rsn.replace(/[^A-Za-z0-9_-]+/g, '-')}-clip-${g.clip.code}.anvilreplay.json.gz`;
  return new NextResponse(new Uint8Array(replay.data), {
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
