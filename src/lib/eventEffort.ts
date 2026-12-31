// The board-balance effort model's inputs for one event (the clan's rate overrides, the event's
// length, team size, who can do what), read once for both the Tiles tab's balance audit
// (/api/admin/events/[id]/balance) and the difficulty words a game-mode board shows on its squares
// (lib/effortGrade). Server-only: analyzeEffort reads the wiki drop-rate dataset.

import { and, count, eq, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { eventParticipants, eventSignups, events, teams } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { getSetting } from '@/lib/settings';
import { analyzeEffort, type EffortReport } from '@/lib/balanceEffort';
import { BALANCE_RATES_SETTING_KEY } from '@/lib/balanceRates';
import { RAID_LUCK_SETTING_KEY } from '@/lib/raidLuck';
import { capabilityShares, type CapabilityShares } from '@/lib/capabilityPool';
import { boardActivityKeys } from '@/lib/draftCoverage';
import { isPointsMode } from '@/lib/utils';
import { settledTeamSize, type TeamSizeFacts } from '@/lib/expectedTeam';
import { tileBalanceRevision } from '@/lib/tileBalanceRevision';
import { gradeEfforts, type EffortGrade } from '@/lib/effortGrade';

type EventRow = typeof events.$inferSelect;
type BoardTile = Parameters<typeof analyzeEffort>[0][number];

function parseJson(stored: string | null | undefined): unknown {
  if (!stored) return null;
  try {
    return JSON.parse(stored);
  } catch {
    return null; // malformed overrides are ignored: defaults still apply
  }
}

/** The event fields the effort model reads. */
export type EffortEvent = Pick<EventRow, 'id' | 'startDate' | 'endDate' | 'scoringMode' | 'signupsEnabled' | 'signupDeadline' | 'draftStatus' | 'teamCap'>;

/** Everything analyzeEffort is told about the event, and whose capability it was priced for. */
export async function effortOptionsFor(
  event: EffortEvent,
  clanId: number,
  eventTiles: Parameters<typeof boardActivityKeys>[0],
): Promise<{ opts: Parameters<typeof analyzeEffort>[1]; capability: CapabilityShares; team: TeamSizeFacts }> {
  const [stored, storedRaidRates] = await Promise.all([getSetting(clanId, BALANCE_RATES_SETTING_KEY), getSetting(clanId, RAID_LUCK_SETTING_KEY)]);

  // Event window for the realizability (lottery) classification: falls back to the model's
  // default when dates aren't set yet at authoring time.
  const eventDays =
    event.startDate && event.endDate
      ? Math.max(1, Math.round((Date.parse(event.endDate) - Date.parse(event.startDate)) / 86_400_000))
      : null;

  // Players per team: a team-tracked XP/KC goal is fed by every member at once. Before the draft
  // there are no placed players, so approved sign-ups over the planned teams stand in. Only once the
  // line-up is settled (lib/expectedTeam): early sign-ups say nothing about how big the teams will be.
  const [teamCount, placed, approved] = await Promise.all([
    db.select({ n: count() }).from(teams).where(eq(teams.eventId, event.id)),
    db.select({ n: count() }).from(eventParticipants).where(and(eq(eventParticipants.eventId, event.id), isNotNull(eventParticipants.teamId))),
    db.select({ n: count() }).from(eventSignups).where(and(eq(eventSignups.eventId, event.id), eq(eventSignups.status, 'approved'))),
  ]);
  const nTeams = teamCount[0]?.n ?? 0;
  const players = (placed[0]?.n ?? 0) || (approved[0]?.n ?? 0);
  const team: TeamSizeFacts = {
    players,
    teams: nTeams,
    cap: event.teamCap,
    signupsEnabled: event.signupsEnabled,
    signupDeadline: event.signupDeadline,
    startDate: event.startDate,
    draftDone: event.draftStatus === 'completed',
  };
  const teamSize = settledTeamSize(team, Date.now());

  // Who it's priced for: the sign-up pool, else the clan, else the curated floors (lib/capabilityPool).
  // Best-effort: a read hiccup prices on the floors rather than failing.
  let capability: CapabilityShares = { pricedFor: 'baseline', population: 0, shares: new Map() };
  try {
    capability = await capabilityShares(clanId, event.id, boardActivityKeys(eventTiles));
  } catch {
    /* advisory */
  }

  return {
    opts: {
      pointsMode: isPointsMode(event.scoringMode),
      ratesOverride: parseJson(stored),
      raidRatesOverride: parseJson(storedRaidRates),
      eventDays,
      teamSize,
      capabilityShares: new Map([...capability.shares].map(([k, v]) => [k, v.share])),
    },
    capability,
    team,
  };
}

// The grades change only when the board does, and a board polls its view every few seconds: keep
// each event's last answer against the tiles' revision for a while.
const GRADE_TTL_MS = 10 * 60_000;
const gradeCache = new Map<number, { revision: string; at: number; grades: Map<number, EffortGrade> }>();

/**
 * Each board tile's difficulty word (lib/effortGrade), from the same effort report the balance panel
 * shows. Best-effort: an empty map when the model can't run.
 */
export async function eventEffortGrades(event: EffortEvent & Pick<EventRow, 'clanId'>): Promise<Map<number, EffortGrade>> {
  try {
    const eventTiles = await db.query.tiles.findMany({ where: eventBoardTiles(event.id) });
    const revision = tileBalanceRevision(eventTiles);
    const hit = gradeCache.get(event.id);
    if (hit && hit.revision === revision && Date.now() - hit.at < GRADE_TTL_MS) return hit.grades;
    const { opts } = await effortOptionsFor(event, event.clanId, eventTiles);
    const report: EffortReport = analyzeEffort(eventTiles as BoardTile[], opts);
    const grades = gradeEfforts(report.perTile);
    gradeCache.set(event.id, { revision, at: Date.now(), grades });
    if (gradeCache.size > 500) gradeCache.delete(gradeCache.keys().next().value!);
    return grades;
  } catch {
    return new Map();
  }
}
