import { tilesForStaffPage } from '@/lib/tilesForViewer';
import { eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';

import { db } from '@/db';
import { events, tiles } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { atLeast } from '@/lib/clanRoles';
import { withoutParts } from '@/lib/combo';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { requireEventForPage } from '@/lib/eventScope';
import { extraScoring, openingSettings } from '@/lib/eventAxes';
import { placementOf } from '@/lib/teamPlacement';
import type { SettingsKind } from '@/lib/eventSettingsTabs';
import { gameModeOf } from '@/lib/gameModes/rules';
import { parseEventRules } from '@/lib/eventRules';

/**
 * What every settings tab starts from: the event (scoped to this clan — ids are global and this one
 * came from the URL), the host, the viewer's say, and which shape of settings this host has
 * (lib/eventSettingsTabs). Tabs load anything heavier themselves, so a tab costs only what it shows.
 */
export async function loadSettings(rawId: string) {
  const id = parseInt(rawId, 10);
  await requireEventForPage(id);
  const [event, session, clan] = await Promise.all([db.query.events.findFirst({ where: eq(events.id, id) }), verifyUser(), requireClan()]);
  if (!event) notFound();
  const kind = settingsKindFor(clan, event);
  return { id, event, session, clan, kind, isAdmin: atLeast(session?.role, 'admin') };
}

/**
 * Which shape of Settings this host and board get (lib/eventSettingsTabs). One function, so the page's
 * sections and the layout's jump strip can never disagree.
 */
export function settingsKindFor(clan: Parameters<typeof isGoalsHost>[0] & Parameters<typeof isCreatorSpace>[0] & Parameters<typeof streamsEvents>[0], event: { rules: string | null; format?: string | null; scoringMode?: string | null; teamPlacement?: string | null; teamFormation?: string | null }): SettingsKind {
  const goals = isGoalsHost(clan);
  const weekly = ['sotw', 'botw', 'eff'].includes(event.format ?? '');
  const rules = parseEventRules(event.rules);
  const extra = extraScoring(event);
  return {
    creator: isCreatorSpace(clan),
    streams: streamsEvents(clan) || goals,
    goals,
    weekly,
    solo: playsSolo(event),
    mode: goals ? null : gameModeOf(rules),
    opens: !rules.elimination && openingSettings(event).policy,
    extraScoring: extra.firstBonus || extra.decay || extra.lockout || extra.tierBonus,
    tierBonus: extra.tierBonus,
  };
}

/** Everyone plays alone on this board, so there are no teams to make. */
export function playsSolo(event: { format?: string | null; teamPlacement?: string | null; teamFormation?: string | null }): boolean {
  return placementOf(event) === 'solo' || event.format === 'individual';
}

/** The board's own tiles (combo parts left out), for the tabs that read them. */
export async function boardTiles(eventId: number) {
  const rows = withoutParts(await db.select().from(tiles).where(eq(tiles.eventId, eventId)));
  // "Also hide from event staff" (lib/raceHideAhead): staff who can't see through get locked "?" cells.
  // clan-scope: this clan -- every settings page scoped the id first (requireEventForPage in loadSettings).
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  // "Hide the tiles from other staff" (lib/boardOwner) too: those staff get the member's view.
  return event ? tilesForStaffPage(event, rows) : rows;
}
