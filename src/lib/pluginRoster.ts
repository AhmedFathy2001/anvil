import { raceStandingsForEvent } from '@/lib/raceRoutesDb';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, eventParticipants, teams, users } from '@/db/schema';
import { verifyPluginTokenUser } from '@/lib/auth';
import { formatScore } from '@/lib/boardScoring';
import { parseEventRules } from '@/lib/eventRules';
import { gameModeEndOrder } from '@/lib/gameModes/scores';
import { canSeeEvent } from '@/lib/eventAccess';
import { eventAxes } from '@/lib/eventAxes';
import { rosterOverview, rosterSearch, rosterTeam, type RosterInput, type RosterOverview, type RosterSearchPage, type RosterTeamPage } from '@/lib/eventRoster';
import { eventForPluginRequest } from '@/lib/eventScope';
import { getLadderBoards } from '@/lib/ladderStandings';
import { getTeamStandings } from '@/lib/statStandings';
import { teamMemberPoints } from '@/lib/teamMemberPoints';
import { isPointsMode } from '@/lib/utils';
import { standingsScopeForRequest } from '@/lib/standingsAccess';
import { canSeeTeamProgress } from '@/lib/standingsVisibility';
import { placementOf } from '@/lib/teamPlacement';

/**
 * One page of an event's roster for a plugin (lib/eventRoster): the teams ranked (or the players, when
 * every team is one person), one team's members, or players found by name. Null for an event the
 * caller may not see — the same answer as one that doesn't exist, so it can't probe for ids.
 *
 * WHO MAY READ IT is who may read the event's team pages on the website: canSeeEvent, with the plugin
 * token standing in for the cookie. Character names only — never Discord handles.
 */
export async function pluginRoster(
  request: Request,
  eventId: number,
  /** `window`: a players board also comes back cut to the top and the caller's neighbours (lib/standingsWindow). */
  opts: { query: string; team: number | null; page: number; pageSize: number; window?: boolean },
): Promise<RosterOverview | RosterTeamPage | RosterSearchPage | null> {
  const { query, page, pageSize } = opts;
  const event = (await eventForPluginRequest(request, eventId))?.event;
  if (!event) return null;

  const viewer = await verifyPluginTokenUser(request);
  const viewerPlayerId = viewer
    ? ((await db.query.users.findFirst({ where: eq(users.id, viewer.userId), columns: { playerId: true } }))?.playerId ?? null)
    : null;
  if (!(await canSeeEvent({ eventId, playerId: viewerPlayerId }))) return null;

  const individuals = eventAxes(event).competitors === 'individuals';
  // HIDDEN STANDINGS (lib/standingsVisibility): names and rosters stay; scores and ranks go. Even the
  // caller's own team is left unscored HERE — one scored team in a list ranks itself first. Its own
  // progress is on the panel's team view, and a team's own member split stays on its own page.
  const standingsScope = await standingsScopeForRequest(request, event);
  const scored = event.tilesRevealed && !standingsScope.hidden;

  const [teamRows, people] = await Promise.all([
    db
      .select({ id: teams.id, name: teams.name, color: teams.color, captainPlayerId: users.playerId })
      .from(teams)
      .leftJoin(users, eq(users.id, teams.captainUserId))
      .where(eq(teams.eventId, eventId)),
    db
      .select({
        participantId: eventParticipants.id,
        name: eventParticipants.name,
        teamId: eventParticipants.teamId,
        playerId: accounts.playerId,
      })
      .from(eventParticipants)
      .leftJoin(accounts, eq(accounts.id, eventParticipants.accountId))
      .where(eq(eventParticipants.eventId, eventId)),
  ]);

  // Scores only once there is a board to score: before the reveal every team is on nothing.
  const scoreByTeam = new Map<number, { score: number; text: string }>();
  // Elimination and shortcuts place their teams themselves (lib/gameModes/scores).
  const placed = scored && !individuals ? await gameModeEndOrder(eventId, parseEventRules(event.rules)) : null;
  if (scored && !individuals && teamRows.length > 0) {
    for (const s of await getTeamStandings(eventId, event.scoringMode)) {
      scoreByTeam.set(s.teamId, { score: s.score, text: formatScore({ ...s, unit: s.unit as 'pts' | 'tiles' }) });
    }
  }

  // A tile race ranks by the race's own order (lib/raceRoutesDb), the same ranks the site shows.
  const race = scored && !individuals ? await raceStandingsForEvent(event) : null;
  const raceBy = new Map((race?.standings ?? []).map((s) => [s.teamId, s]));
  const input: RosterInput = {
    teams: teamRows.map((t) => ({
      teamId: t.id,
      name: t.name,
      color: t.color,
      score: race ? raceBy.get(t.id)?.stepsDone ?? 0 : scoreByTeam.get(t.id)?.score ?? null,
      scoreText: race ? (raceBy.get(t.id)?.finished ? 'finished' : `${raceBy.get(t.id)?.stepsDone ?? 0}/${race.steps} steps`) : scoreByTeam.get(t.id)?.text ?? null,
      captainPlayerId: t.captainPlayerId ?? null,
      ...(race ? { rank: raceBy.get(t.id)?.rank ?? null } : placed?.includes(t.id) ? { rank: placed.indexOf(t.id) + 1 } : {}),
    })),
    people,
    viewerPlayerId,
    individuals,
    solo: placementOf(event) === 'solo',
  };

  if (query.trim()) return rosterSearch(input, query.slice(0, 40), page, pageSize);

  if (opts.team != null) {
    // Each member's share of the team's score, so the team's page reads best first.
    if (event.tilesRevealed && !individuals && canSeeTeamProgress(standingsScope, opts.team)) {
      input.memberPoints = await teamMemberPoints(eventId, opts.team);
      input.pointsUnit = isPointsMode(event.scoringMode) ? 'pts' : 'tiles';
    }
    return rosterTeam(input, opts.team, page, pageSize);
  }

  if (individuals && scored && people.length > 0) {
    const { allTime } = await getLadderBoards(event);
    input.individualPoints = allTime.map((s) => ({ participantId: s.playerId, name: s.name, points: s.points }));
  }
  return rosterOverview(input, page, pageSize, opts.window ? {} : undefined);
}
