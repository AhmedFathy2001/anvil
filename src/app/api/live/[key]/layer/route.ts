import { NextResponse } from 'next/server';

import { viewerIsClanInsider } from '@/lib/clanInsider';
import { streamChannels } from '@/lib/liveLayer/channels';
import { HISTORY_PAGE_MS, historyCut, historyPage, pagesUpTo, streamerPbs } from '@/lib/liveLayer/history';
import { replayFor } from '@/lib/liveReplay';
import { recordingApiGate } from '@/lib/recordingSwitch';

import { noStore, notFound, streamGate } from '../gate';

export const dynamic = 'force-dynamic';

/**
 * GET /api/live/:key/layer — the Anvil layer's server half for a stream this viewer may watch (the
 * stream's gate: visibility, bans, the key):
 *
 *   no page    { firstMs, pageMs, pages, pbs, replay, channels }: how many history pages there are up
 *              to `before`, the streamer's tracked PBs, the stored recording's path when "keep a
 *              public replay" lets this viewer open it (else null), and their video channels now.
 *   ?page=n    { part }: the stats of that page of the stream (lib/liveLayer/history).
 *
 * `before` is the first tick of the viewer's own ring: nothing at or past it, nor past the delay, is read.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-layer', 120, params);
  if (g instanceof NextResponse) return g;
  const q = new URL(request.url).searchParams;
  const beforeRaw = q.get('before');
  const before = beforeRaw != null && /^\d{1,15}$/.test(beforeRaw) ? Number(beforeRaw) - 1 : null;
  const pageRaw = q.get('page');
  if (pageRaw != null) {
    if (!/^\d{1,4}$/.test(pageRaw)) return notFound();
    const part = await historyPage(g.stream, Number(pageRaw), before);
    return part ? NextResponse.json({ part }, { headers: noStore }) : notFound();
  }
  const now = Date.now();
  const [pbs, replay, channels] = await Promise.all([
    streamerPbs(g.stream.accountId).catch(() => []),
    replayFor(g.stream, g.userId, viewerIsClanInsider, true).catch(() => null),
    streamChannels(g.stream),
  ]);
  return NextResponse.json(
    { firstMs: g.stream.firstMs, pageMs: HISTORY_PAGE_MS, pages: pagesUpTo(g.stream.firstMs, historyCut(g.stream, before, now)), pbs, replay, channels },
    { headers: noStore },
  );
}
