import { NextResponse } from 'next/server';

import { isImageHash } from '@/lib/replay3d/imageRefs';
import { sessionSettings } from '@/lib/replaySession';

import { noStore, notFound, sessionGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/settings?h=<sha256>,<sha256>: the RuneLite plugin settings your session's
 * chunks name by hash (lib/reelTape), { values: { hash: settings } }; one you never uploaded is left out.
 * The session player (lib/studio/sessionLoader) puts them back in each chunk. Yours only, never cached.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await sessionGate(request, 'sessions-settings', 120, params);
  if (g instanceof NextResponse) return g;
  const hashes = (new URL(request.url).searchParams.get('h') ?? '').split(',').filter(isImageHash).slice(0, 50);
  const values = await sessionSettings(g.userId, g.id, hashes);
  if (!values) return notFound();
  return NextResponse.json({ values }, { headers: noStore });
}
