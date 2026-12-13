import { NextResponse } from 'next/server';

import { itemCards, npcCards, readIds } from '@/lib/liveLayer/lookup';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/live/layer/lookup?items=4151,11840&npcs=8061 — the facts behind the live layer's inspect
 * cards (lib/liveLayer/lookup): names, bonuses, prices, NPC stats and a short wiki-style line. Public
 * game data by id only: the route never learns whose gear is being looked at. Cached in the browser
 * (per viewer: the recording switch decides who gets an answer at all).
 */
export async function GET(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'live-lookup', { limit: 120, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const q = new URL(request.url).searchParams;
  const [items, npcs] = await Promise.all([itemCards(readIds(q.get('items'))), npcCards(readIds(q.get('npcs')))]);
  return NextResponse.json({ items, npcs }, { headers: { 'Cache-Control': 'private, max-age=3600' } });
}
