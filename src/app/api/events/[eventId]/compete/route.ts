import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { eventParticipants, teams, tiles } from '@/db/schema';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { isRaceHidden } from '@/lib/raceHideAhead';
import { competeStandings } from '@/lib/competeSettle';
import { readableEventForRequest } from '@/lib/eventScope';
import { standingsScopeForRequest } from '@/lib/standingsAccess';
import { filterToVisibleTeams } from '@/lib/standingsVisibility';
import { ttlMemo } from '@/lib/ttlMemo';

/**
 * Competitive tiles' standings (lib/competeRules): per tile, each team's best result, leader first,
 * with who set it. Read by the tile popup; hidden standings are cut per request, after the memo.
 */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eId = parseInt((await params).eventId, 10);
  const scopedEvent = await readableEventForRequest(request, eId);
  if (!scopedEvent) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const board = await ttlMemo(`compete:${eId}`, () => load(eId), 10_000);
  // Per request, after the memo: only tiles this caller may see (lib/tilesForViewer), and only the
  // teams whose standings they may see.
  const shown = new Set((await tilesForViewer(scopedEvent, await db.query.tiles.findMany({ where: eq(tiles.eventId, eId) }))).filter((t) => !isRaceHidden(t)).map((t) => t.id));
  const scope = await standingsScopeForRequest(request, scopedEvent);
  return NextResponse.json({
    tiles: board.filter((t) => shown.has(t.tileId)).map((t) => ({ ...t, standings: filterToVisibleTeams(scope, t.standings, (s) => s.teamId) })),
  });
}

async function load(eId: number) {
  const [board, teamRows, people] = await Promise.all([
    competeStandings(eId),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, eId)),
    db.select({ id: eventParticipants.id, name: eventParticipants.name }).from(eventParticipants).where(eq(eventParticipants.eventId, eId)),
  ]);
  const team = new Map(teamRows.map((t) => [t.id, t.name]));
  const rsn = new Map(people.map((p) => [p.id, p.name]));
  return board.map((t) => ({
    tileId: t.tileId,
    measure: t.measure,
    standings: t.standings.map((s) => ({ teamId: s.teamId, team: team.get(s.teamId) ?? '', value: s.value, by: s.playerId != null ? rsn.get(s.playerId) ?? null : null, at: s.at })),
  }));
}
