// The tile lab — test any tile kind, with any constraint, on a real account, without a real bingo.
//
// A LAB SESSION IS AN ORDINARY EVENT, OWNED BY A HIDDEN CLAN. That is the whole isolation story, and
// it is chosen over an `is_lab` flag on purpose. A flag would have to be remembered by every one of
// the ~40 places that list, post, digest, recap or rank an event — the tenant-isolation leak class
// all over again. A separate clan is missed by all of them at once, because they are already
// clan-scoped: the lab clan has no Discord channels or webhooks, is `visibility = 'members'` (so no
// directory, leaderboard, showcase or monthly Wrapped lists it), and has no in-game clan name (so no
// roster sync can land in it). Everything that scores, though — tiles, submissions, completions,
// claims, the stat engine — is the real code, which is the point of testing there.
//
// TWO HOLES ARE DRILLED, BOTH HERE:
//
// 1. The plugin finds the session. A player's events are normally the ones their connected clan
//    hosts or co-hosts (lib/auth pluginParticipantScope, lib/eventScope eventForPluginRequest). A
//    lab participant row carries the ACCOUNT and no seat, and those two also accept a live lab event
//    the logged-in character is entered in. Its fresh start time makes it win the active-event pick.
//
// 2. Only FAKE pushes are QUARANTINED. The dev client's replay harness stamps every request of a
//    replayed scenario with SCENARIO_HEADER. Whatever such a push claims happened did not, so a faked
//    pet line must never post to the player's real clan channel, a faked clog unlock never write
//    their real log, a faked level-up never their real XP. From a character with a live session, the
//    routes that reach outside the event (notify, moments, clip, clog, pb, coffer, progress, stats,
//    mode-lines) answer such a push 200 and write it to `lab_log` instead; with no session it is
//    dropped. A replay aimed at a real board's submissions or counters is dropped too
//    (replayOutsideLab).
//
//    A push WITHOUT that header is real play, and real play is recorded everywhere it always is: the
//    clan's Discord and feed, the character's profile, every real board it is on. It is ALSO written
//    to `lab_log` and applied to the session's board, so the lab still tests it — the board's Feed
//    reads the logged moments (lib/labFeed), and a stats push credits the board's own stat tiles
//    (lib/labStats applyLabStatsPush). The routes that pick ONE board for a push themselves (stats,
//    moments) leave lab boards out of that pick (pluginParticipantScope { lab: false }): the lab board
//    would win it on its fresh start, so a real moment would be stamped with the lab board instead of
//    the real one, and a stats push would credit the lab board twice and the real board not at all.
//    Routes that credit every board a character is on (a clog unlock, a tile submission per board)
//    reach the lab board the ordinary way, with nothing extra.

import { settleCompeteTiles, unsettleCompeteTiles } from '@/lib/competeSettle';
import { slugIn } from '@/lib/clanSlugLookup';
import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { notifyBoardPeople } from '@/lib/pushNotify';
import { modeKeyFor } from '@/lib/eventModes';
import { db } from '@/db';
import { labMomentRows } from '@/lib/labFeed';
import type { MomentRow } from '@/lib/momentsStore';
import {
  accounts,
  clans,
  clanStaff,
  completions,
  eventDaySnapshots,
  eventHourSnapshots,
  eventParticipants,
  eventStartProofs,
  events,
  labLog,
  moments,
  pendingNotifications,
  playerEventFacts,
  statTileProgress,
  submissions,
  teams,
  tileClaims,
  tiles,
} from '@/db/schema';
import { purgeEventMedia } from '@/lib/eventMediaRetention';
import { LAB_CLAN_SLUG, LAB_KEEP_DAYS, labCreateWindow, MAX_LAB_HOURS, type LabStartChoice } from '@/lib/labRules';
import { parseEventRules, validateEventRules } from '@/lib/eventRules';
import {
  labBoardSize,
  labFormat,
  labRouteLayout,
  labRules,
  labTileSeeds,
  planLabTeams,
  type LabFormatKey,
  type LabPlacement,
  type LabRouteTemplate,
} from '@/lib/labPlan';
import { log } from '@/lib/logger';
import { personOf } from '@/lib/roster';

export { LAB_CLAN_SLUG };

let labClanIdMemo: number | null = null;

/** The lab clan's id, or null if no lab session was ever created on this database. */
export async function labClanId(): Promise<number | null> {
  if (labClanIdMemo != null) return labClanIdMemo;
  // clan-scope: global -- resolving the lab clan itself, by its reserved slug.
  const [row] = await db.select({ id: clans.id }).from(clans).where(slugIn(LAB_CLAN_SLUG, 'clan')).limit(1);
  if (row) labClanIdMemo = row.id;
  return row?.id ?? null;
}

/**
 * A lab board's moments, from the moments pushes its session logged (lib/labFeed), newest first. Only
 * for a board the lab clan owns; any other board gets nothing. Read-only.
 */
export async function labMomentsForEvent(eventId: number, pushes = 60): Promise<MomentRow[]> {
  const labId = await labClanId();
  if (labId == null) return [];
  // clan-scope: global -- the board is checked to be the lab clan's before anything is read.
  const ev = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { clanId: true } });
  if (ev?.clanId !== labId) return [];
  const rows = await db
    .select({ logId: labLog.id, payload: labLog.payload, rsn: accounts.rsn, teamId: eventParticipants.teamId })
    .from(labLog)
    .leftJoin(accounts, eq(accounts.id, labLog.accountId))
    .leftJoin(eventParticipants, and(eq(eventParticipants.eventId, labLog.eventId), eq(eventParticipants.accountId, labLog.accountId)))
    .where(and(eq(labLog.eventId, eventId), sql`${labLog.endpoint} like 'moments%'`))
    .orderBy(desc(labLog.id))
    .limit(pushes);
  return labMomentRows(
    rows.map((r) => ({ logId: Number(r.logId), payload: r.payload, rsn: r.rsn ?? 'Tester', teamId: r.teamId ?? null })),
    eventId,
  );
}

/**
 * The lab clan, created on first use, with `actorUserId` holding admin in it — so the ordinary
 * admin pages (tile editor, teams, everything) work on lab boards without a second editor.
 */
export async function ensureLabClan(actorUserId: number): Promise<number> {
  let id = await labClanId();
  if (id == null) {
    const [created] = await db
      .insert(clans)
      .values({
        slug: LAB_CLAN_SLUG,
        name: 'Anvil Tile Lab',
        // No in-game name: roster sync matches on it, and nothing may ever sync into the lab.
        inGameName: null,
        plan: 'free',
        status: 'active',
        // Closed to strangers, which is also what keeps it off every listing (lib/clanListing).
        visibility: 'members',
        // And hidden by the platform, so no listing or Discord card can ever name it.
        platformHidden: true,
        tagline: 'Platform test bench. Not a real clan.',
      })
      .onConflictDoNothing()
      .returning({ id: clans.id });
    id = created?.id ?? (await labClanId());
    if (id == null) throw new Error('lab clan could not be created');
    labClanIdMemo = id;
  }
  await db
    .insert(clanStaff)
    .values({ clanId: id, userId: actorUserId, role: 'admin', canEditTiles: true })
    .onConflictDoNothing();
  return id;
}

/** Whether `clanId` is the lab clan. Cheap after the first call. */
export async function isLabClan(clanId: number | null | undefined): Promise<boolean> {
  if (clanId == null) return false;
  return (await labClanId()) === clanId;
}

/**
 * The event with `lab` set when it is a tile-lab board, for lib/practiceRules tilesFrozenByStart:
 * a lab board's tiles (and their kinds) stay editable while it runs. Read off the lab clan, so a
 * real board can never carry it.
 */
export async function withLabFlag<T extends { clanId: number | null }>(event: T): Promise<T & { lab: boolean }> {
  return { ...event, lab: await isLabClan(event.clanId) };
}

/**
 * WHERE fragment: this events.clan_id column is NOT the lab clan. For the few cross-clan reads keyed
 * on the account rather than a clan (yearly Wrapped), which would otherwise count lab boards.
 */
export function notLabClan(clanIdColumn: SQLWrapper): SQL {
  return sql`${clanIdColumn} is distinct from (select "id" from "clans" where "slug" = ${LAB_CLAN_SLUG} and "kind" <> 'creator')`;
}

/** The live-event condition, as SQL. Mirrors lib/pluginEventPick. */
function liveNow(nowIso: string): SQL {
  return and(
    isNull(events.forceEndedAt),
    lte(events.startDate, nowIso),
    or(isNull(events.endDate), gt(events.endDate, nowIso)),
  )!;
}

/**
 * The scope lib/auth adds for the plugin: a live lab event this account is entered in. Undefined
 * when no lab exists, so a database that never used the lab pays one memoised lookup and nothing
 * more.
 */
export async function labParticipantScope(accountId: number): Promise<SQL | undefined> {
  const labId = await labClanId();
  if (labId == null) return undefined;
  return and(eq(events.clanId, labId), eq(eventParticipants.accountId, accountId))!;
}

// A character's live session, memoised briefly: the lab check runs on every notify, clog and
// stats push, and a session changes a few times an hour at most.
const SESSION_TTL_MS = 15_000;
const sessionMemo = new Map<number, { at: number; eventId: number | null }>();

/** The live lab session this account is in, or null. */
export async function labSessionFor(accountId: number): Promise<number | null> {
  const hit = sessionMemo.get(accountId);
  if (hit && Date.now() - hit.at < SESSION_TTL_MS) return hit.eventId;
  const labId = await labClanId();
  let eventId: number | null = null;
  if (labId != null) {
    const [row] = await db
      .select({ id: events.id })
      .from(eventParticipants)
      .innerJoin(events, eq(events.id, eventParticipants.eventId))
      .where(and(eq(events.clanId, labId), eq(eventParticipants.accountId, accountId), liveNow(new Date().toISOString())))
      .orderBy(desc(events.startDate))
      .limit(1);
    eventId = row?.id ?? null;
  }
  sessionMemo.set(accountId, { at: Date.now(), eventId });
  return eventId;
}

/** Forget memoised sessions after the lab page changes one, so it takes effect on the next push. */
export function forgetLabSessions(accountIds?: number[]): void {
  if (!accountIds) sessionMemo.clear();
  else for (const id of accountIds) sessionMemo.delete(id);
}

const MAX_LOGGED_BYTES = 16_000;

/** Sent by the plugin's test harness while a replayed scenario is playing (its value is the name). */
export const SCENARIO_HEADER = 'x-anvil-scenario';

/** What labDivert did with a push. */
export interface LabDivert {
  /** Send this and stop: a replayed scenario, held back from everything real. Null: carry on as normal. */
  response: NextResponse | null;
  /** The live session the push was logged under, or null when there is none. */
  sessionEventId: number | null;
  /** What `onSession` returned (for a real push, the route may fold it into its own reply). */
  applied: Record<string, unknown>;
}

/**
 * Log a push from a character in a live lab session, and hold it back from everything real when it
 * is a replayed scenario (SCENARIO_HEADER). A push without the header is real play: it is logged and
 * applied to the session's board the same way, and then `response` is null so the route goes on to
 * record it exactly as it would with no session at all.
 */
export async function labDivert(
  request: Request,
  /** The pushing character's account, or a resolver for routes that only hold the token's user. */
  account: number | null | undefined | (() => Promise<number | null | undefined>),
  endpoint: string,
  payload: unknown,
  /**
   * The board-scoped half of the push, run against the session's own board after the push is logged
   * (the stats route credits the lab board's KC / XP tiles this way). Its result rides on the 200 of
   * a replay, and comes back as `applied` for a real push. Never called with no session — a replay
   * with none is dropped whole.
   */
  onSession?: (eventId: number, accountId: number) => Promise<Record<string, unknown>>,
): Promise<LabDivert> {
  const carryOn: LabDivert = { response: null, sessionEventId: null, applied: {} };
  // The dev client's replay harness stamps every request while a scenario plays (and briefly after).
  // Whatever that push claims happened did not, so it never reaches anything real — session or not.
  const scenario = request.headers.get(SCENARIO_HEADER)?.trim().slice(0, 64) || null;
  // No lab on this database and no replay: nothing to look up, and a resolver is never called.
  if (!scenario && (await labClanId()) == null) return carryOn;
  const accountId = typeof account === 'function' ? await account() : account;
  const eventId = accountId == null ? null : await labSessionFor(accountId);
  if (eventId == null) {
    if (!scenario) return carryOn;
    // A replay with no session to file it under: drop it, and say so to the harness.
    return { ...carryOn, response: NextResponse.json({ ok: true, lab: true, dropped: endpoint, scenario }) };
  }
  let stored: unknown = payload ?? null;
  try {
    const text = JSON.stringify(stored);
    if (text && text.length > MAX_LOGGED_BYTES) stored = { truncated: true, head: text.slice(0, MAX_LOGGED_BYTES) };
  } catch {
    stored = { unserializable: true };
  }
  try {
    await db.insert(labLog).values({ eventId, accountId, endpoint: scenario ? `${endpoint} · ${scenario}` : endpoint, payload: stored });
  } catch (e) {
    log.warn('lab.log-fail', { eventId, endpoint }, e);
  }
  let applied: Record<string, unknown> = {};
  if (onSession && accountId != null) {
    try {
      applied = await onSession(eventId, accountId);
    } catch (e) {
      log.warn('lab.apply-fail', { eventId, endpoint }, e);
    }
  }
  // Real play: logged and applied to the lab board above, and now on to everything real as usual.
  if (!scenario) return { response: null, sessionEventId: eventId, applied };
  return {
    response: NextResponse.json({ ...applied, ok: true, lab: true, quarantined: endpoint }),
    sessionEventId: eventId,
    applied,
  };
}

/**
 * labDivert for a route that needs nothing back: the response to send for a held-back replay, or
 * null to carry on as normal (no session, or real play — which has been logged to the session).
 */
export async function labQuarantine(
  request: Request,
  account: number | null | undefined | (() => Promise<number | null | undefined>),
  endpoint: string,
  payload: unknown,
  onSession?: (eventId: number, accountId: number) => Promise<Record<string, unknown>>,
): Promise<NextResponse | null> {
  return (await labDivert(request, account, endpoint, payload, onSession)).response;
}

// ── Session management (the /staff/lab page) ─────────────────────────────────────────────────

/**
 * The caller's own characters, main first. A session takes over its characters' plugin (the lab board
 * becomes their active board) and logs everything they push, so it may only ever hold the staffer's
 * own — never a member's.
 */
export async function ownLabCharacters(userId: number): Promise<{ id: number; rsn: string }[]> {
  const person = await personOf(userId);
  if (person == null) return [];
  return db
    .select({ id: accounts.id, rsn: accounts.rsn })
    .from(accounts)
    .where(and(eq(accounts.playerId, person), ne(accounts.status, 'ignored')))
    .orderBy(desc(accounts.isPrimary), accounts.id);
}

/**
 * "Test in lab" from a real tile: a fresh one-tile session on the caller's main character, the tile
 * copied whole. By default mission and reveal state are dropped — the lab tests what the tile tracks,
 * so it is visible and open from the first poll. With `keepMission`, a mission tile is copied AS a
 * mission: its flag and its own scoring (tiles.rules: lockout, places, expiry…) come along, it starts
 * hidden, and the session gets a manual announce policy so the mission controls can drop it. Null
 * when the caller has no character.
 */
/** What a lab copy of a tile leaves behind: its identity, place, and mission/reveal state. */
const NOT_COPIED = ['id', 'eventId', 'position', 'updatedAt', 'revealAt', 'revealedAt', 'closedAt', 'revealStats', 'mission'] as const;
/** What a lab copy that keeps the mission leaves behind: identity, place and live announce state only. */
const NOT_COPIED_MISSION = ['id', 'eventId', 'position', 'updatedAt', 'revealAt', 'revealedAt', 'closedAt', 'revealStats'] as const;

export async function labSessionFromTile(
  actorUserId: number,
  source: typeof tiles.$inferSelect,
  opts: { keepMission?: boolean } = {},
): Promise<number | null> {
  const [main] = await ownLabCharacters(actorUserId);
  if (!main) return null;
  const asMission = !!opts.keepMission && (source.mission === 1 || (source.mission as unknown) === true);
  const eventId = await createLabSession(actorUserId, {
    name: `Lab: ${source.label}`.slice(0, 80),
    hours: 2,
    boardSize: 1,
    accounts: [{ accountId: main.id, name: main.rsn }],
  });
  const copy: Partial<typeof tiles.$inferInsert> = { ...source };
  for (const k of asMission ? NOT_COPIED_MISSION : NOT_COPIED) delete copy[k];
  await db.update(tiles).set(copy).where(and(eq(tiles.eventId, eventId), eq(tiles.position, 0)));
  if (asMission) await db.update(events).set({ rules: LAB_MANUAL_MISSIONS }).where(eq(events.id, eventId));
  return eventId;
}

/** A session's rules when it drops missions by hand (the mission controls' announce button). */
const LAB_MANUAL_MISSIONS = JSON.stringify(
  parseEventRules(JSON.stringify({ rulesAtStart: false, mission: { announceMode: 'manual', order: 'random' } })),
);

export interface LabSessionInput {
  name: string;
  /** How long the session runs from its start. Capped at MAX_LAB_HOURS (lib/labRules labCreateWindow). */
  hours: number;
  /** When it starts: now (the default), in 30 minutes, in an hour, or at `customStart`. */
  start?: LabStartChoice;
  /** ISO start time, for start 'custom'. */
  customStart?: string | null;
  /** N of the grid on a square format, else the tile count (lib/labPlan labBoardSize clamps it). */
  boardSize: number;
  accounts: { accountId: number; name: string }[];
  /** Event type (lib/labPlan LAB_FORMATS). Classic bingo when absent. */
  format?: LabFormatKey;
  /** Your characters on one team, or each on their own. The format's default when absent. */
  placement?: LabPlacement;
  /** Tile race only, and only where the branching-route columns exist: how the steps are laid out. */
  route?: LabRouteTemplate;
}

export { MAX_LAB_HOURS };

/**
 * Do tiles carry a race route on this build (tiles.race_step / race_next, the race-branches work)?
 * Read off the schema object itself, so the lab offers route templates exactly when the columns are
 * there and quietly sticks to the straight line when they are not.
 */
export const LAB_RACE_ROUTES: boolean = 'raceStep' in tiles && 'raceNext' in tiles;

/** Create a running lab board of the chosen type holding every given account. Returns the event id. */
export async function createLabSession(actorUserId: number, input: LabSessionInput): Promise<number> {
  const clanId = await ensureLabClan(actorUserId);
  const now = new Date();
  // The route checks the start first (labCreateWindow), so a bad one here is a caller bug: start now.
  let times = labCreateWindow({ hours: input.hours, start: input.start, customStart: input.customStart, nowMs: now.getTime() });
  if ('error' in times) times = labCreateWindow({ hours: input.hours, nowMs: now.getTime() });
  if ('error' in times) throw new Error(times.error);
  const { startMs, endMs } = times;
  const end = new Date(endMs);
  const fmt = labFormat(input.format ?? 'classic');
  const size = labBoardSize(fmt, input.boardSize);
  const placement: LabPlacement = input.placement ?? fmt.defaultPlacement;
  const validated = validateEventRules(labRules(fmt));
  const rules = 'rules' in validated ? validated.rules : null;

  const eventId = await db.transaction(async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({
        clanId,
        name: input.name.trim() || 'Lab session',
        boardSize: size,
        format: fmt.format,
        scoringMode: fmt.scoringMode,
        rules,
        // Solo boards rank players; the rest keep the column default (teams placed by hand).
        teamPlacement: placement === 'solo' ? 'solo' : 'draft',
        startDate: new Date(startMs).toISOString(),
        endDate: end.toISOString(),
        // Tiles visible from the first poll: the lab tests the tiles, not the reveal.
        tilesRevealed: 1,
        // The board's chat on too, so the plugin's Feed tab can be tested here like any board's.
        chatEnabled: true,
        draftStatus: 'complete',
        // Nothing to announce, and nothing that may announce it: latch every lifecycle post as done.
        startNotified: 1,
        startHoldNotified: 1,
        halfwayNotified: true,
        draftNotified: 1,
        draftStartNotified: 1,
      })
      .returning({ id: events.id });
    const made = await tx
      .insert(tiles)
      .values(labTileSeeds(fmt, size, startMs).map((t) => ({ eventId: event.id, ...t })))
      .returning({ id: tiles.id, position: tiles.position });
    if (fmt.format === 'tilerace' && LAB_RACE_ROUTES && input.route && input.route !== 'line') {
      const ids = made.sort((a, b) => a.position - b.position).map((t) => t.id);
      for (const entry of labRouteLayout(input.route, ids)) {
        // Typed loosely on purpose: these columns only exist on builds that have race routes.
        await tx
          .update(tiles)
          .set({ raceStep: entry.step, raceNext: entry.next } as unknown as Partial<typeof tiles.$inferInsert>)
          .where(eq(tiles.id, entry.id));
      }
    }
    const seen = new Set<number>();
    const own = input.accounts.filter((a) => (seen.has(a.accountId) ? false : (seen.add(a.accountId), true)));
    const planned = planLabTeams({
      placement,
      entrants: own.map((a) => ({ key: String(a.accountId), name: a.name, own: true })),
      teamSize: 1,
    });
    for (const p of planned) {
      const [team] = await tx
        .insert(teams)
        .values({ eventId: event.id, name: p.name, color: placement === 'team' ? '#d4a84b' : p.color })
        .returning({ id: teams.id });
      for (const key of p.members) {
        const a = own.find((x) => String(x.accountId) === key)!;
        // No seat: the account is the identity (lib/auth labParticipantScope matches on it).
        await tx.insert(eventParticipants).values({ eventId: event.id, accountId: a.accountId, name: a.name, teamId: team.id });
      }
    }
    return event.id;
  });
  forgetLabSessions(input.accounts.map((a) => a.accountId));
  return eventId;
}

/** The lab event with this id, or null if it is not one. Every lab route starts here. */
export async function labEvent(eventId: number) {
  const labId = await labClanId();
  if (labId == null || !Number.isInteger(eventId)) return null;
  const [row] = await db.select().from(events).where(and(eq(events.id, eventId), eq(events.clanId, labId))).limit(1);
  return row ?? null;
}

/** End now (null), or set a session's end, and its start when given. Clears a hand-ended session. */
export async function setLabSessionEnd(eventId: number, endIso: string | null, startIso?: string): Promise<void> {
  const ended = endIso == null;
  const before = startIso ? await labEvent(eventId) : null;
  await db
    .update(events)
    .set(
      ended
        ? { forceEndedAt: new Date().toISOString(), endNotified: 1 }
        : { endDate: endIso, forceEndedAt: null, ...(startIso ? { startDate: startIso } : {}) },
    )
    .where(eq(events.id, eventId));
  // A moved start moves the scheduled reveals with it (labTileSeeds spaces them from the start).
  const shift = before && startIso ? Date.parse(startIso) - Date.parse(before.startDate ?? '') : 0;
  if (Number.isFinite(shift) && shift !== 0) {
    const scheduled = await db
      .select({ id: tiles.id, revealAt: tiles.revealAt })
      .from(tiles)
      .where(and(eq(tiles.eventId, eventId), sql`${tiles.revealAt} is not null`));
    for (const t of scheduled) {
      const at = Date.parse(t.revealAt ?? '');
      if (Number.isFinite(at)) await db.update(tiles).set({ revealAt: new Date(at + shift).toISOString() }).where(eq(tiles.id, t.id));
    }
  }
  // Competitive tiles (lib/competeRules): ended → their leaders get them; reopened → back in play.
  await (ended ? settleCompeteTiles(eventId) : unsettleCompeteTiles(eventId)).catch(() => undefined);
  forgetLabSessions();
  notifyBoardPeople(eventId);
}

/**
 * Wipe every trace of play on a lab board — completions, submissions, claims, stat progress, starting
 * shots, recap counters, moments, the log — keeping the tiles and who is entered, so the same test
 * can run again from nothing.
 */
export async function resetLabSession(eventId: number, opts: { keepLog?: boolean } = {}): Promise<void> {
  await db.transaction(async (tx) => {
    const teamIds = (await tx.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId))).map((t) => t.id);
    if (teamIds.length) {
      await tx.delete(completions).where(inArray(completions.teamId, teamIds));
      await tx.delete(submissions).where(inArray(submissions.teamId, teamIds));
      await tx.delete(statTileProgress).where(inArray(statTileProgress.teamId, teamIds));
    }
    await tx.delete(tileClaims).where(eq(tileClaims.eventId, eventId));
    await tx.delete(eventStartProofs).where(eq(eventStartProofs.eventId, eventId));
    await tx.delete(playerEventFacts).where(eq(playerEventFacts.eventId, eventId));
    await tx.delete(eventDaySnapshots).where(eq(eventDaySnapshots.eventId, eventId));
    await tx.delete(eventHourSnapshots).where(eq(eventHourSnapshots.eventId, eventId));
    await tx.delete(moments).where(eq(moments.eventId, eventId));
    await tx.delete(pendingNotifications).where(eq(pendingNotifications.eventId, eventId));
    if (!opts.keepLog) await tx.delete(labLog).where(eq(labLog.eventId, eventId));
    await tx
      .update(eventParticipants)
      .set({
        statsSnapshot: null,
        snapshotAt: null,
        cachedStats: null,
        pluginStats: null,
        modeStats: null,
        frozenAt: null,
        frozenStats: null,
        deaths: 0,
        lootGpGained: 0,
        pvpKills: 0,
        biggestHit: 0,
        minutesPlayed: 0,
        caTasks: 0,
      })
      .where(eq(eventParticipants.eventId, eventId));
  });
}

/**
 * Swap a lab board's tiles for the real lab tile set (labTileSeeds), laid out on a race route —
 * for sessions made before real tiles existed (placeholder "Step 1"…). Wipes all progress first
 * (resetLabSession), then replaces the tiles in one transaction. False when it is not a lab event.
 */
export async function reseedLabTiles(eventId: number, opts: { route?: LabRouteTemplate } = {}): Promise<boolean> {
  const event = await labEvent(eventId);
  if (!event) return false;
  // events.format is the stored format ('tilerace'); the lab formats are keyed by mode.
  const fmt = labFormat(modeKeyFor(event.format, event.scoringMode, event.rules));
  const startMs = Date.parse(event.startDate ?? '') || Date.now();
  await db.transaction(async (tx) => {
    // Progress first (the same wipe as Reset), inside this transaction so a failure leaves it all.
    const teamIds = (await tx.select({ id: teams.id }).from(teams).where(eq(teams.eventId, eventId))).map((t) => t.id);
    if (teamIds.length) {
      await tx.delete(completions).where(inArray(completions.teamId, teamIds));
      await tx.delete(submissions).where(inArray(submissions.teamId, teamIds));
      await tx.delete(statTileProgress).where(inArray(statTileProgress.teamId, teamIds));
    }
    await tx.delete(tileClaims).where(eq(tileClaims.eventId, eventId));
    // Sub-tiles point at their parents: children first.
    await tx.delete(tiles).where(and(eq(tiles.eventId, eventId), sql`${tiles.parentTileId} is not null`));
    await tx.delete(tiles).where(eq(tiles.eventId, eventId));
    const made = await tx
      .insert(tiles)
      .values(labTileSeeds(fmt, event.boardSize, startMs).map((t) => ({ eventId, ...t })))
      .returning({ id: tiles.id, position: tiles.position });
    const route = opts.route ?? 'diamond';
    if (fmt.format === 'tilerace' && LAB_RACE_ROUTES && route !== 'line') {
      const ids = made.sort((a, b) => a.position - b.position).map((t) => t.id);
      for (const entry of labRouteLayout(route, ids)) {
        await tx
          .update(tiles)
          .set({ raceStep: entry.step, raceNext: entry.next } as unknown as Partial<typeof tiles.$inferInsert>)
          .where(eq(tiles.id, entry.id));
      }
    }
  });
  // The rest of the wipe (snapshots, moments, log, participant counters).
  await resetLabSession(eventId);
  forgetLabSessions();
  notifyBoardPeople(eventId);
  return true;
}

export { LAB_KEEP_DAYS };

/** When a session stopped: ended by hand, else its end time. Null while it has no end. */
function labEndedAt(e: { endDate: string | null; forceEndedAt: string | null }): number | null {
  const t = Date.parse(e.forceEndedAt ?? e.endDate ?? '');
  return Number.isFinite(t) ? t : null;
}

/**
 * Delete a lab session outright: its stored proof images first (lib/eventMediaRetention — the rows
 * that name them are about to go, and nothing else would ever find the files), then the event, whose
 * tiles, team, entrants, credits, snapshots, moments and lab log all cascade with it. False when the
 * id is not a lab board, so no route or sweep can reach a real event through here.
 */
export async function deleteLabSession(eventId: number): Promise<boolean> {
  const event = await labEvent(eventId);
  if (!event) return false;
  await purgeEventMedia(event.id);
  await db.delete(events).where(eq(events.id, event.id));
  forgetLabSessions();
  return true;
}

/** Delete every lab session that ended more than LAB_KEEP_DAYS ago. Rides the lifecycle tick. */
export async function sweepEndedLabSessions(now: Date = new Date()): Promise<number> {
  const labId = await labClanId();
  if (labId == null) return 0;
  const cutoff = now.getTime() - LAB_KEEP_DAYS * 86_400_000;
  // clan-scope: this clan -- the lab clan's own boards, nothing else.
  const rows = await db
    .select({ id: events.id, endDate: events.endDate, forceEndedAt: events.forceEndedAt })
    .from(events)
    .where(eq(events.clanId, labId));
  let deleted = 0;
  for (const row of rows) {
    // Bounded per tick: a first run over a long backlog finishes over the next few minutes.
    if (deleted >= 25) break;
    const ended = labEndedAt(row);
    if (ended == null || ended > cutoff) continue;
    try {
      if (await deleteLabSession(row.id)) deleted++;
    } catch (err) {
      log.warn('lab.sweep-delete-failed', { eventId: row.id }, err);
    }
  }
  if (deleted) log.info('lab.sweep', { deleted });
  return deleted;
}

/**
 * A replayed scenario (SCENARIO_HEADER) aimed at a board that is NOT a lab board: answered 200 and
 * dropped. A faked pet must never credit a real bingo, whichever site the dev client points at.
 * Null when the request is not a replay, or the event is a lab board and the credit may go ahead.
 */
export async function replayOutsideLab(request: Request, eventId: number | null | undefined): Promise<NextResponse | null> {
  const scenario = request.headers.get(SCENARIO_HEADER)?.trim().slice(0, 64);
  if (!scenario) return null;
  if (eventId != null && (await labEvent(eventId))) return null;
  return NextResponse.json({ ok: true, lab: true, dropped: 'not a lab board', scenario });
}
