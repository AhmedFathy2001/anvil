import { NextResponse } from 'next/server';

import { viewerIsClanInsider } from '@/lib/clanInsider';
import { replayFor } from '@/lib/liveReplay';
import { streamClips } from '@/lib/liveViewerMeta';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/live/:key/after — what the ended card offers a viewer who may watch the stream: its clips
 * and, when the streamer kept one, the replay they may open (lib/liveReplay replayFor; they came by its key).
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-after', 20, params);
  if (g instanceof NextResponse) return g;
  const [clips, replay] = await Promise.all([streamClips(g.stream.id, { userId: g.userId, insider: viewerIsClanInsider }, 4), replayFor(g.stream, g.userId, viewerIsClanInsider, true)]);
  return NextResponse.json({ clips, replay }, { headers: noStore });
}
