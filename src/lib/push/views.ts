import { easeHiddenFromOthers } from '@/lib/raceEaseDb';
import { loadRaceVeil, raceHideOn } from '@/lib/raceHideAheadDb';
import { raceTileHidden } from '@/lib/raceHideAhead';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { events, teams, tiles } from '@/db/schema';
import { resolveClanById } from '@/lib/clanContext';
import { isTileRevealed, parseEventRules } from '@/lib/eventRules';
import { buildEnrolledConfig } from '@/lib/pluginConfigEnrolled';
import { tileProgressView } from '@/lib/tileTrackerView';
import { teamGainTileIds } from '@/lib/push/gain';
import { parseViewKey } from '@/lib/push/hub';
import { withTileCounts } from '@/lib/pluginTileCounts';
import { ruleVersion } from '@/lib/pluginFacts/rules';

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// What the live push sends (push/server.ts asks api/internal/push/view for one key at a time):
//
//   team:<event>:<team>  everything on the side panel and in tracking that the whole team shares — the
//                        config route's own reading built with no caller (lib/pluginConfigEnrolled),
//                        and each member's own numbers in `members`. Team 0 = a viewer with no team
//                        on that board: a bare stamped "it moved", so the panel asks for its view.
//                        No board and no panel rows: the panel is a site view now (lib/pluginUi),
//                        fetched when this arrives, and a board a second was ~28 KB/s per listener.
//   tile:<event>:<tile>  one tile's tracker numbers for every team (lib/tileTrackerView).
//
// One answer per key, sent to everyone subscribed to it; each plugin marks itself.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Config fields that are the team's, not the caller's. The rest stays on /api/plugin/config. */
const TEAM_FIELDS = [
  'event', 'team', 'board', 'completedTiles',
  'trackedStats', 'trackedKcNames', 'trackedSkillNames', 'trackedActivityKeys',
  'trackedDrops', 'trackedKills', 'trackedPvp', 'trackedDiaries', 'trackedCombatTasks',
  'trackedTimed', 'trackedLms', 'trackedValues', 'trackedGains', 'trackedDeathless', 'trackedRaids', 'trackedClog',
  // Combo tiles (lib/combo): which tracked rows fold under which combo, and its progress.
  'trackedCombos',
] as const;

/** Ranked for one caller (their place on a ladder), so never in a view shared by a team. */
const CALLER_EVENT_FIELDS = ['standings', 'monthlyStandings'];

export async function pushView(key: string): Promise<Record<string, unknown> | null> {
  const k = parseViewKey(key);
  if (!k) return null;
  // clan-scope: global -- the push server's internal read by id; who may hear a view was settled by the
  // site when it signed the listener's ticket (api/plugin/push/ticket), the same resolution as config.
  const event = await db.query.events.findFirst({ where: eq(events.id, k.eventId) });
  if (!event) return null;
  return k.kind === 'team' ? teamView(event, k.id) : tileView(event, k.id);
}

async function teamView(event: typeof events.$inferSelect, teamId: number) {
  if (teamId === 0) return { t: 'team', eventId: event.id, teamId: 0, at: new Date().toISOString() };
  const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, event.id)) });
  if (!team) return null;
  // The team's own clan: a co-host's team plays from its home clan, which is the clan its members'
  // plugins are connected to.
  const clan = await resolveClanById(team.clanId ?? event.clanId);
  if (!clan) return null;
  const built = await buildEnrolledConfig({ eventId: event.id, teamId, clan, viewer: null });
  if (!built.ok) return null;
  const body = built.body as Record<string, unknown>;
  const config: Record<string, unknown> = {};
  for (const f of TEAM_FIELDS) if (body[f] !== undefined) config[f] = body[f];
  const ev = { ...(body.event as Record<string, unknown>) };
  for (const f of CALLER_EVENT_FIELDS) delete ev[f];
  config.event = ev;
  // The counts the panel and tracker read (lib/pluginTileCounts); the plugin lays its own number from
  // `members` over these rows as over the tracked lists.
  withTileCounts(config);
  // `at`: a rebuild only happens because something on the board changed (a rival's tile, a claim), which
  // the team's own share may not show; stamped, it still goes out, and the panel refetches its view.
  // `rv`: the team's rule table, as a fingerprint (lib/pluginFacts/rules). A plugin that sees it change
  // fetches its rules at once — a tile added, edited, reopened or newly watched — not at the slow poll.
  return { t: 'team', eventId: event.id, teamId, config, members: built.members, rv: ruleVersion(config), at: new Date().toISOString() };
}

async function tileView(event: typeof events.$inferSelect, tileId: number) {
  const tile = event.tilesRevealed
    ? await db.query.tiles.findFirst({ where: and(eq(tiles.id, tileId), eq(tiles.eventId, event.id)) })
    : undefined;
  // The same gates the tracker route applies: nothing about an unrevealed tile leaves the server.
  if (!tile || !isTileRevealed(parseEventRules(event.rules), tile)) return null;
  // Sent to every listener on the tile, whichever team: a race tile some team still sees as a locked
  // "?" (lib/raceHideAhead) isn't pushed at all — its trackers poll the per-viewer route instead.
  if (raceHideOn(event)) {
    const veil = await loadRaceVeil(event);
    if (raceTileHidden(veil, veil?.everyone ?? null, tile)) return null;
  }
  // Nor is an easier option only a lifeline opened (lib/raceEase): it is that team's alone.
  if (tile.parentTileId != null && (await easeHiddenFromOthers(event, tile.id))) return null;
  return { t: 'tile', eventId: event.id, tileId, progress: await tileProgressView(event, tile, null) };
}

/**
 * The tiles a team's plugins may send live gains for (lib/push/gain): its TEAM gain tiles, exactly as
 * the team's own tracked list has them, so every gate that list applies (revealed, on the team's race
 * route, an easier option only once open for it, not switched to by-hand) holds here too. An
 * individual tile (trackingMode 'individual'/'solo') is left out: one member's count is no teammate's.
 * Null when there is no such team on the board.
 */
export async function gainTiles(eventId: number, teamId: number): Promise<number[] | null> {
  // clan-scope: global -- the push server's internal read by id; the team was signed into the ticket by the site.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return null;
  const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, event.id)) });
  if (!team) return null;
  const clan = await resolveClanById(team.clanId ?? event.clanId);
  if (!clan) return null;
  const built = await buildEnrolledConfig({ eventId: event.id, teamId, clan, viewer: null, trackedOnly: true });
  if (!built.ok) return null;
  return teamGainTileIds((built.body as { trackedGains?: unknown }).trackedGains);
}

