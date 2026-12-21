// The real boards on the signed-out landing: one public event per format, drawn with the same
// components a member sees, plus the latest completions on the hero's board.
//
// What may be shown is decided in lib/landingShowcaseRules (pure, tested); this file only reads.
// One shared answer for five minutes, like lib/platformStats: the landing is the busiest page on the
// site and crawlers arrive in bursts, so a board that is five minutes stale is the right trade.

import { and, desc, eq, gt, inArray, isNull, isNotNull, lte, or } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clans, completions, eventParticipants, events, players, settings, teams, tiles } from '@/db/schema';
import { listedClanWhere, showcaseJoinOn } from '@/lib/clanListing';
import { notPractice } from '@/lib/practiceScope';
import { parseEventRules, visibleTiles } from '@/lib/eventRules';
import { modeKeyFor, type EventMode } from '@/lib/eventModes';
import { standingsHidden } from '@/lib/standingsVisibility';
import { raceHideOn } from '@/lib/raceHideAheadDb';
import { deriveTileIcon } from '@/lib/tileIcons';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { openEventModes } from '@/lib/eventTypeRollout';
import { battleshipSquares, loadFleets, loadShots } from '@/lib/gameModes/battleshipDb';
import { cellName, publicWrecks, shotsForViewer } from '@/lib/gameModes/battleship';
import { eliminationView } from '@/lib/gameModes/eliminationDb';
import { territoryView } from '@/lib/gameModes/territoryView';
import { snakesView } from '@/lib/gameModes/snakesDb';
import { apexCharacter } from '@/lib/apexProfiles';
import { directoryClans } from '@/lib/apexDirectory';
import { landingClans } from '@/lib/landingClans';
import { heroModes as heroModesOf, pickShowcase, publicCreditName, showcaseStatus, type ShowcaseCandidate } from '@/lib/landingShowcaseRules';
import type { BoardTile, ShowcaseBoard, ShowcaseCard, ShowcaseSet, RecentCompletion } from '@/lib/landingShowcaseTypes';

const TTL_MS = 5 * 60_000;
/** How far back a finished board may still be the one shown. */
const LOOKBACK_DAYS = 120;
/** Boards read per pass: the newest ones, which is where every pick comes from anyway. */
const CANDIDATE_LIMIT = 80;

let cached: { at: number; value: Promise<ShowcaseSet> } | null = null;

/** The landing's boards. A failed read is an empty set (every card falls back to its sample). */
export function landingShowcase(): Promise<ShowcaseSet> {
  const now = Date.now();
  if (cached && now - cached.at < TTL_MS) return cached.value;
  const value = loadShowcase(now).catch((e) => {
    console.error('[landingShowcase]', e);
    return { boards: {}, heroModes: [], recent: {} } as ShowcaseSet;
  });
  cached = { at: now, value };
  return value;
}

type EventRow = typeof events.$inferSelect;
type TileRow = typeof tiles.$inferSelect;

async function loadShowcase(nowMs: number): Promise<ShowcaseSet> {
  const nowIso = new Date(nowMs).toISOString();
  const since = new Date(nowMs - LOOKBACK_DAYS * 86_400_000).toISOString();

  // clan-scope: global -- the platform landing reads public boards of LISTED clans only; every consent
  // (listed clan, readable board, not practice, no private link) is in the WHERE or in showcaseEligible.
  const rows = await db
    .select({ event: events, clanSlug: clans.slug, clanKind: clans.kind, clanName: clans.name, clanLogoUrl: clans.logoUrl })
    .from(events)
    .innerJoin(clans, eq(clans.id, events.clanId))
    .leftJoin(settings, showcaseJoinOn())
    .where(
      and(
        listedClanWhere(),
        notPractice(),
        inArray(events.visibility, ['public', 'clan']),
        isNull(events.inviteToken),
        inArray(clans.kind, ['clan', 'creator']),
        isNotNull(events.startDate),
        lte(events.startDate, nowIso),
        or(isNull(events.endDate), gt(events.endDate, since)),
      ),
    )
    .orderBy(desc(events.startDate))
    .limit(CANDIDATE_LIMIT);
  if (!rows.length) return { boards: {}, heroModes: [], recent: {} };

  const ids = rows.map((r) => r.event.id);
  // clan-scope: global -- tiles, teams and completions of the boards just read, by their ids.
  const [tileRows, teamRows] = await Promise.all([
    db.select().from(tiles).where(and(inArray(tiles.eventId, ids), isNull(tiles.parentTileId))),
    db.select({ id: teams.id, eventId: teams.eventId, name: teams.name, color: teams.color }).from(teams).where(inArray(teams.eventId, ids)),
  ]);
  const shownByEvent = new Map<number, TileRow[]>();
  for (const r of rows) {
    const rules = parseEventRules(r.event.rules);
    const all = tileRows.filter((t) => t.eventId === r.event.id);
    shownByEvent.set(r.event.id, r.event.tilesRevealed ? visibleTiles(rules, all) : []);
  }
  const shownIds = [...shownByEvent.values()].flat().map((t) => t.id);
  // clan-scope: global -- completions on the tiles of the boards above.
  const doneRows = shownIds.length
    ? await db.select({ tileId: completions.tileId, teamId: completions.teamId, completedAt: completions.completedAt, creditId: completions.creditPlayerId, id: completions.id }).from(completions).where(inArray(completions.tileId, shownIds))
    : [];
  const doneByTile = new Map<number, number>();
  for (const d of doneRows) doneByTile.set(d.tileId, (doneByTile.get(d.tileId) ?? 0) + 1);

  const cands: ShowcaseCandidate[] = rows.map((r) => {
    const e = r.event;
    const shown = shownByEvent.get(e.id) ?? [];
    return {
      eventId: e.id,
      name: e.name,
      clanSlug: r.clanSlug,
      clanKind: r.clanKind,
      clanName: r.clanName,
      clanLogoUrl: r.clanLogoUrl ?? null,
      mode: modeKeyFor(e.format, e.scoringMode, e.rules),
      format: e.format,
      startDate: e.startDate,
      endDate: e.endDate,
      forceEndedAt: e.forceEndedAt,
      visibility: e.visibility,
      practice: e.practice,
      hasInviteToken: e.inviteToken != null,
      tilesRevealed: !!e.tilesRevealed,
      standingsHidden: standingsHidden(e, nowMs),
      raceHidden: raceHideOn(e),
      solo: e.teamPlacement === 'solo',
      tiles: shown.length,
      completions: shown.reduce((s, t) => s + (doneByTile.get(t.id) ?? 0), 0),
      teams: teamRows.filter((t) => t.eventId === e.id).length,
    };
  });

  const picked = pickShowcase(cands, nowMs);
  const eventById = new Map(rows.map((r) => [r.event.id, r.event]));
  const boards: ShowcaseSet['boards'] = {};
  for (const [mode, c] of picked) {
    const e = eventById.get(c.eventId)!;
    const shown = shownByEvent.get(c.eventId) ?? [];
    const shownSet = new Set(shown.map((t) => t.id));
    const board: ShowcaseBoard = {
      source: 'real',
      mode,
      eventId: c.eventId,
      name: c.name,
      clanName: c.clanName,
      clanSlug: c.clanSlug,
      clanLogoUrl: c.clanLogoUrl,
      href: clanPathOf({ slug: c.clanSlug, kind: c.clanKind }, `/events/${c.eventId}`),
      status: showcaseStatus(c, nowMs),
      format: e.format,
      pointsMode: e.scoringMode === 'points',
      boardSize: e.boardSize,
      boardCols: e.boardCols ?? null,
      tiles: shown.map(boardTile),
      completions: doneRows.filter((d) => shownSet.has(d.tileId)).map((d) => ({ teamId: d.teamId, tileId: d.tileId, completedAt: d.completedAt })),
      teams: teamRows.filter((t) => t.eventId === c.eventId).map((t) => ({ id: t.id, name: t.name, color: t.color })),
      game: null,
    };
    board.game = await gameFor(mode, e, nowMs).catch((err) => {
      console.error('[landingShowcase] game view', mode, c.eventId, err);
      return null;
    });
    // A game mode with no picture to draw is no better than its sample.
    if (isGameMode(mode) && !board.game) continue;
    boards[mode] = board;
  }

  // A type held back at /staff/rollouts is shown to nobody here, not even through a clan that has it.
  const open = new Set(await openEventModes());
  for (const m of Object.keys(boards) as EventMode[]) if (!open.has(m)) delete boards[m];
  const heroModes = heroModesOf(new Map(Object.entries(boards)) as Map<EventMode, ShowcaseBoard>);
  const recent: ShowcaseSet['recent'] = {};
  for (const m of heroModes) recent[m] = await recentOn(boards[m]!, doneRows);
  const features = await featuresFor(Object.values(recent).flat()).catch((err) => {
    console.error('[landingShowcase] features', err);
    return undefined;
  });
  return { boards, heroModes, recent, features };
}

function isGameMode(m: EventMode): boolean {
  return m === 'battleship' || m === 'territory' || m === 'elimination' || m === 'snakes';
}

function boardTile(t: TileRow): BoardTile {
  return {
    id: t.id,
    position: t.position,
    label: t.label,
    icon: deriveTileIcon(t),
    tileType: t.tileType,
    requiredAmount: t.requiredAmount,
    trackedStat: t.trackedStat,
    statGoal: t.statGoal,
    statType: t.statType,
    optional: t.optional,
    points: t.points,
    compete: t.compete ?? null,
    firstOnly: t.firstOnly ?? null,
    mission: t.mission ?? null,
    raceStep: t.raceStep ?? null,
    raceNext: t.raceNext ?? null,
    parentTileId: t.parentTileId ?? null,
  };
}

/**
 * The newest completions on the hero's board, with the character's name only when it is on Anvil
 * (lib/landingShowcaseRules publicCreditName). Otherwise the line credits the team.
 */
async function recentOn(board: ShowcaseBoard, doneRows: { id: number; tileId: number; teamId: number; completedAt: string; creditId: number | null }[]): Promise<RecentCompletion[]> {
  const tileIds = new Set(board.tiles.map((t) => t.id));
  const latest = doneRows
    .filter((d) => tileIds.has(d.tileId))
    .sort((a, b) => (a.completedAt < b.completedAt ? 1 : a.completedAt > b.completedAt ? -1 : b.id - a.id))
    .slice(0, 4);
  const creditIds = latest.map((d) => d.creditId).filter((x): x is number => x != null);
  // clan-scope: global -- the credited participants of the completions above, by id; names leave only
  // through publicCreditName (claimed, not erased, owner not banned).
  const people = creditIds.length
    ? await db
        .select({ id: eventParticipants.id, rsn: accounts.rsn, claimedAt: accounts.claimedAt, erasedAt: accounts.erasedAt, banned: players.banned })
        .from(eventParticipants)
        .leftJoin(accounts, eq(accounts.id, eventParticipants.accountId))
        .leftJoin(players, eq(players.id, accounts.playerId))
        .where(inArray(eventParticipants.id, creditIds))
    : [];
  const nameOf = new Map(people.map((p) => [p.id, publicCreditName({ rsn: p.rsn, claimed: p.claimedAt != null, erased: p.erasedAt != null, banned: !!p.banned })]));
  const tileById = new Map(board.tiles.map((t) => [t.id, t]));
  const teamById = new Map(board.teams.map((t) => [t.id, t]));
  return latest.map((d) => {
    const tile = tileById.get(d.tileId)!;
    const team = teamById.get(d.teamId);
    return {
      id: d.id,
      label: tile.label,
      icon: tile.icon ?? null,
      teamName: team?.name ?? 'A team',
      teamColor: team?.color ?? '#8f8170',
      player: d.creditId != null ? nameOf.get(d.creditId) ?? null : null,
      at: d.completedAt,
    };
  });
}

/**
 * A game mode's own picture, read the way a signed-out visitor's request reads it (the standings
 * curtain is already known to be up, see showcaseEligible), then stripped of every line that could
 * carry a person's name: feeds, awards, "who set the best", suggestions.
 */
async function gameFor(mode: EventMode, e: EventRow, nowMs: number): Promise<ShowcaseBoard['game']> {
  const rules = parseEventRules(e.rules);
  const scope = { hidden: false } as const;
  const nobody = { userId: null, playerId: null };
  if (mode === 'battleship' && rules.battleship) {
    const { n, squares } = await battleshipSquares(e.id);
    if (n < 2) return null;
    const [fleets, shots] = await Promise.all([loadFleets(e.id), loadShots(e.id)]);
    const shown = new Set(visibleTiles(rules, squares).map((t) => t.id));
    return {
      kind: 'battleship',
      n,
      squares: squares.map((t, cell) => ({ cell, name: cellName(cell, n), tileId: t.id, label: shown.has(t.id) ? t.label : '', icon: shown.has(t.id) ? deriveTileIcon(t) : null, points: null })),
      shots: shotsForViewer(shots, { teamId: null, staff: false, canSee: () => true }),
      wrecks: fleets.flatMap((f) => publicWrecks(f.ships, n, shots.filter((s) => s.targetTeamId === f.teamId)).map((ship) => ({ teamId: f.teamId, ship }))),
    };
  }
  if (mode === 'elimination' && rules.elimination) {
    const v = await eliminationView(e, rules.elimination, nobody, scope, nowMs);
    return { kind: 'elimination', pool: v.pool, phase: v.phase, roundTotal: v.roundTotal };
  }
  if (mode === 'territory' && rules.territory) {
    const v = await territoryView(e, rules.territory, nowMs);
    return {
      kind: 'territory',
      view: {
        ...v,
        regions: v.regions.map((r) => ({ ...r, best: r.best ? { ...r.best, by: null } : null, mine: null, challenger: r.challenger ? { ...r.challenger, by: null } : null, canAttack: false })),
        viewer: { signedIn: false, teamId: null, member: false, decider: false, staff: false },
        focus: null,
        homeSuggestions: null,
        feed: [],
        awards: null,
      },
    };
  }
  if (mode === 'snakes' && rules.snakes) {
    const v = await snakesView(e, rules.snakes, nobody, scope, nowMs);
    return {
      kind: 'snakes',
      view: {
        ...v,
        road: v.road.map((s) => (s.jump ? { ...s, jump: { ...s.jump, usedBy: null } } : s)),
        teams: v.teams.map((t) => ({ ...t, mine: false })),
        viewer: null,
        staff: false,
        feed: [],
      },
    };
  }
  return null;
}

/**
 * One real page per audience for "Everything Anvil does": a player who just finished a tile on the
 * hero's board (named there already, so on Anvil), the busiest listed clan this week, and a listed
 * creator space. Each is checked the way a stranger's visit to it is (apexCharacter with no viewer;
 * the directory is listed clans only), and each is shown by its own social card.
 */
async function featuresFor(recent: RecentCompletion[]): Promise<NonNullable<ShowcaseSet['features']>> {
  let player: ShowcaseCard | null = null;
  for (const name of [...new Set(recent.map((r) => r.player).filter((x): x is string => !!x))]) {
    const c = await apexCharacter(name, null);
    if (c) {
      const rsn = encodeURIComponent(c.rsn);
      player = { name: c.rsn, href: `/p/${rsn}`, image: `/api/og/player/${rsn}` };
      break;
    }
  }
  const top = (await landingClans())[0] ?? null;
  const clan: ShowcaseCard | null = top ? { name: top.name, href: clanPathOf(top, ''), image: `/api/og/clan/${encodeURIComponent(top.slug)}` } : null;
  const creator = (await directoryClans()).filter((c) => c.kind === 'creator').sort((a, b) => b.activeThisWeek - a.activeThisWeek || b.members - a.members)[0] ?? null;
  const space: ShowcaseCard | null = creator ? { name: creator.name, href: clanPathOf(creator, ''), image: `/api/og/clan/${encodeURIComponent(creator.slug)}` } : null;
  return { player, clan, space };
}
