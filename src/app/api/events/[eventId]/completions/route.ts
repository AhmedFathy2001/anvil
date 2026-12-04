import { NextResponse } from 'next/server';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { requireClan } from '@/lib/clanContext';
import { db } from '@/db';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { completions, tiles, teams, events } from '@/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { verifyAdmin, verifyCaptain, resolveTeamMembership } from '@/lib/auth';
import { parseContributionSnapshot } from '@/lib/statTracking';
import type { Completion } from '@/lib/types';
import { assertEventEditable } from '@/lib/eventLock';
import { standingsScopeForRequest } from '@/lib/standingsAccess';
import { toggleCompletion } from '@/lib/completionToggle';
import { filterToVisibleTeams } from '@/lib/standingsVisibility';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  const id = parseInt(eventId, 10);

  // Whose event is this, and may this caller see it? Ids are global and this one came from the URL.
  const scopedEvent = await readableEventForRequest(request, id);
  if (!scopedEvent) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Only tiles this caller may see — a completion names its tile and when it fell.
  const eventTiles = await tilesForViewer(scopedEvent, await db.query.tiles.findMany({ where: eq(tiles.eventId, id) }));
  const tileIds = eventTiles.map((t) => t.id);

  let eventCompletions: Completion[] = [];
  if (tileIds.length > 0) {
    const rows = await db.select().from(completions)
      .where(inArray(completions.tileId, tileIds));
    eventCompletions = rows.map((c) => ({
      id: c.id,
      teamId: c.teamId,
      tileId: c.tileId,
      completedAt: c.completedAt,
      creditPlayerId: c.creditPlayerId,
      // Parse the frozen KC/XP split so clients feed it straight into computeMemberBreakdown.
      statContributions: parseContributionSnapshot(c.statContributions),
      // Frozen rule-modified award (first bonus / decay) — clients score it over the live weight.
      awardedPoints: c.awardedPoints,
    }));
  }

  // HIDDEN STANDINGS: a non-staff caller gets their own team(s)' completions only.
  const standingsScope = await standingsScopeForRequest(request, scopedEvent);
  return NextResponse.json(filterToVisibleTeams(standingsScope, eventCompletions, (c) => c.teamId));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const clan = await requireClan();
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const { teamId, tileId } = await request.json();

  if (!teamId || !tileId) {
    return NextResponse.json({ error: 'teamId and tileId are required' }, { status: 400 });
  }

  // Check auth: must be admin or captain of the specified team. Captaincy is recognised
  // via the legacy captain_session cookie OR the Discord web session (unified My Team).
  const isAdmin = await verifyAdmin();
  const captain = await verifyCaptain();
  let isCaptainOfTeam = !!captain && captain.teamId === teamId;
  if (!isAdmin && !isCaptainOfTeam) {
    const membership = await resolveTeamMembership(eId, teamId);
    if (membership?.isCaptain) isCaptainOfTeam = true;
  }

  if (!isAdmin && !isCaptainOfTeam) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Get event and check start date
  const event = await db.query.events.findFirst({
    where: eq(events.id, eId),
  });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  // Block completions before event starts (admin can bypass)
  if (!isAdmin && event.startDate) {
    const now = new Date().toISOString();
    if (now < event.startDate) {
      return NextResponse.json({ error: 'Event has not started yet' }, { status: 400 });
    }
  }

  // Verify team belongs to this event
  const team = await db.query.teams.findFirst({
    where: and(eq(teams.id, teamId), eq(teams.eventId, eId)),
  });
  if (!team) {
    return NextResponse.json({ error: 'Team not found in this event' }, { status: 404 });
  }

  // Verify tile belongs to this event
  const tile = await db.query.tiles.findFirst({
    where: and(eq(tiles.id, tileId), eq(tiles.eventId, eId)),
  });
  if (!tile) {
    return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  }

  // The toggle itself is shared with platform staff (lib/completionToggle).
  return toggleCompletion({ eId, event, team, tile, isAdmin, clanId: clan.id });
}
