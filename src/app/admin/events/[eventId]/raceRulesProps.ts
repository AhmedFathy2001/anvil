import { and, eq, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { tiles as tilesTable } from '@/db/schema';
import { parseEventRules } from '@/lib/eventRules';
import { mayChangeStaffHide } from '@/lib/raceHideAheadDb';

/** What RaceRulesPanel shows, for the Board & rules drawer and for Settings. */
export async function raceRulesProps(
  event: { id: number; rules: string | null; startDate: string | null; forceEndedAt: string | null },
  session: Parameters<typeof mayChangeStaffHide>[0],
) {
  const rules = parseEventRules(event.rules);
  // Board tiles with an easier option: the easier options are tiles of their own, under their tile.
  const easier = await db
    .selectDistinct({ parent: tilesTable.parentTileId })
    .from(tilesTable)
    .where(and(eq(tilesTable.eventId, event.id), isNotNull(tilesTable.easeLevel)));
  return {
    eventId: event.id,
    eventStarted: !!event.forceEndedAt || (!!event.startDate && new Date(event.startDate) <= new Date()),
    raceBank: rules.raceBank,
    raceRoad: rules.raceRoad,
    raceHideAhead: rules.raceHideAhead,
    raceEase: rules.raceEase,
    raceLifelines: rules.raceLifelines,
    standingsHidden: rules.standings.visibility !== 'live',
    canChangeStaffHide: await mayChangeStaffHide(session),
    withEasier: easier.filter((r) => r.parent != null).length,
  };
}
