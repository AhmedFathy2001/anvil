import { NextResponse } from 'next/server';

import { ingestMoments } from '@/lib/momentsIngest';

// POST /api/plugin/moments — the Anvil plugin's highlights: pets, notable drops, deaths, combat tasks,
// levels, log slots, diaries and quests, plus clip-only reports (player kills, the clip hotkey). The
// work is lib/momentsIngest, shared with Anvil Reel's POST /api/plugin/event. Body { moments: [...] }.
export async function POST(request: Request): Promise<NextResponse> {
  return ingestMoments(request, {
    client: 'anvil',
    bucket: 'moments',
    read: (body) => {
      const moments = (body as { moments?: unknown } | null)?.moments;
      return Array.isArray(moments) ? { pushed: moments } : { error: 'moments[] required' };
    },
  });
}
