import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { events } from '@/db/schema';
import { parseEventRules } from '@/lib/eventRules';
import { standingsHidden } from '@/lib/standingsVisibility';
import { eventEndMs, tsMs } from '@/lib/gameModes/territoryDb';
import { MAP_POST_DAY_MS } from '@/lib/gameModes/territoryMapPost';
import { territoryMapData } from '@/lib/gameModes/territoryMapPostDb';
import { territoryMapBase, territoryMapImage, verifyTerritoryMapImageQuery } from '@/lib/territoryMapImage';

export const dynamic = 'force-dynamic';

/** Signed territory war map consumed by Discord's anonymous image proxy; see lib/territoryMapImage. */
export async function GET(request: Request) {
  const verified = verifyTerritoryMapImageQuery(new URL(request.url).searchParams);
  if (!verified) return new Response('Not found', { status: 404 });

  // clan-scope: global -- this anonymous image has no clan request context; the unforgeable HMAC
  // identifies the exact event and instant and is the read grant Discord's image proxy presents.
  const event = await db.query.events.findFirst({ where: eq(events.id, verified.eventId) });
  const rules = event ? parseEventRules(event.rules).territory : null;
  if (!event || !rules) return new Response('Not found', { status: 404 });

  const startMs = tsMs(event.startDate);
  const endMs = eventEndMs(event);
  const final = endMs != null && verified.atMs >= endMs;
  const day = final || startMs == null ? null : Math.max(1, Math.round((verified.atMs - startMs) / MAP_POST_DAY_MS));
  // The curtain as it is NOW: a host who hid the standings after the post went out hides the picture's
  // holders too (lib/standingsVisibility).
  const data = await territoryMapData(event, rules, verified.atMs, standingsHidden(event), day);
  return territoryMapImage({ ...data, base: await territoryMapBase() });
}
