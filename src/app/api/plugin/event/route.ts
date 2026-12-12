import { NextResponse } from 'next/server';

import { pluginTokenClient } from '@/lib/auth';
import { ingestMoments } from '@/lib/momentsIngest';
import { acceptPluginClients, BOTH } from '@/lib/pluginClient';
import { clipOnlyMoments, eventAsMoment, readEvents } from '@/lib/pluginEventRules';

/**
 * POST /api/plugin/event — one raw event per occurrence (lib/pluginEventRules has the shape): Anvil
 * Reel's moments today, built so the Anvil plugin can move its moments here later and send each
 * occurrence once. The site fans it out (lib/momentsIngest): the clan feed and chat feed, and clips.
 * The reply is the moments reply: { ok, duplicates: [keys the other plugin already sent], clips,
 * replays, clipSkips, ... }, the clips to save now.
 */
export async function POST(request: Request): Promise<NextResponse> {
  acceptPluginClients(request, BOTH);
  const client = (await pluginTokenClient(request)) ?? 'anvil';
  let events: Record<string, unknown>[] = [];
  return ingestMoments(request, {
    client,
    bucket: 'events',
    // Anvil Reel sending what it clipped while signed out (lib/momentsIngest backlog).
    backlog: client === 'reel' && request.headers.get('x-reel-backlog') === '1',
    read: (body) => {
      const r = readEvents(body);
      if ('error' in r) return r;
      events = r.events;
      return {
        pushed: events.map(eventAsMoment).filter((m): m is Record<string, unknown> => m != null),
        // Reel's own kinds (boss kills, bests, raid rooms, wipes, purples) clip only, and never pair
        // with the other plugin's: only Reel reports them.
        clipOnly: () => clipOnlyMoments(events),
      };
    },
  });
}
