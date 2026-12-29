// Goals boards: the database half (rules: lib/goalBoardRules).
//
// THE HOST. One hidden `hosts` row per RS CHARACTER, kind 'goals', goals_hosts.account_id = the
// character. Hidden exactly like a friends host (platform-hidden, members-only, guests closed, no
// in-game name), so every listing, leaderboard and roster sync already misses it.
//
// THE OWNER is whoever has the character verified: the user whose player is the account's player,
// once the account is claimed. Their `clan_staff` owner row is kept in step by syncGoalsOwner, so
// the ordinary admin pages (tiles, settings) and every editor check work unchanged. Until the
// character is claimed, whoever prepared the board (platform staff) keeps editing it; the first
// sync after a claim leaves the owner as the only staff.
//
// THE BOARD is a points-scored solo event with one team and one player: the character, seated
// with an event seat (lib/eventPlayers) so the plugin and the stats sweep track it like any board.

import crypto from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanAuditLog, clanStaff, hosts, eventParticipants, events, teams, users, goalsHosts } from '@/db/schema';
import { FEATURES_OFF_SETTING, serializeFeaturesOff } from '@/lib/features';
import { setSetting } from '@/lib/settings';
import { seatEventPlayer } from '@/lib/eventPlayers';
import {
  GOALS_FEATURES_OFF,
  GOALS_KIND,
  MAX_GOAL_BOARDS,
  goalsHostName,
  goalsHostSlug,
  mayManageGoals,
} from '@/lib/goalBoardRules';
import { hasPlatformRole } from '@/lib/clanRoles';
import { platformRoleOf } from '@/lib/clanGrants';
import { DEFAULT_GOALS_BOARD_NAME } from '@/lib/simpleGoalTiles';

export interface GoalsHost {
  id: number;
  slug: string;
  accountId: number;
}

/** The character's goals host, if it has one. */
export async function goalsHostOf(accountId: number): Promise<GoalsHost | null> {
  // clan-scope: this clan -- the character's own hidden host, by its account column.
  const [row] = await db
    .select({ id: hosts.id, slug: hosts.slug })
    .from(goalsHosts)
    .innerJoin(hosts, eq(hosts.id, goalsHosts.hostId))
    .where(eq(goalsHosts.accountId, accountId))
    .limit(1);
  return row ? { id: row.id, slug: row.slug, accountId } : null;
}

/** The character's goals host, made on first use. `byUserId` is who made it (audit only). */
export async function ensureGoalsHost(accountId: number, byUserId: number | null): Promise<GoalsHost> {
  const existing = await goalsHostOf(accountId);
  if (existing) return existing;
  // clan-scope: global -- the character's name, for the host's private label.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { rsn: true } });
  if (!account) throw new Error('goals host: no such character');
  const made = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(hosts)
      .values({
        slug: goalsHostSlug(crypto.randomBytes(6).toString('hex')),
        name: goalsHostName(account.rsn),
        kind: GOALS_KIND,
        // A clan-ladder id, as `clans_plan_matches_kind` asks of anything that is not a creator space. Never read.
        plan: 'free',
        status: 'active',
        guestPolicy: 'closed',
        visibility: 'members',
        platformHidden: true,
        highlightsAutoClip: false,
      })
      .returning({ id: hosts.id, slug: hosts.slug });
    // One per character (goals_hosts_account_unique): the second of two tabs waits here for the first,
    // then takes its own host back.
    const [mine] = await tx.insert(goalsHosts).values({ hostId: row.id, accountId }).onConflictDoNothing().returning({ id: goalsHosts.hostId });
    if (!mine) {
      await tx.delete(hosts).where(eq(hosts.id, row.id));
      return null;
    }
    await tx.insert(clanAuditLog).values({
      clanId: row.id,
      eventType: 'clan_created',
      actorUserId: byUserId,
      newValue: JSON.stringify({ kind: GOALS_KIND, accountId }),
    });
    return row;
  });
  if (!made) {
    const raced = await goalsHostOf(accountId);
    if (raced) return raced;
    throw new Error('goals host could not be created');
  }
  await setSetting(made.id, FEATURES_OFF_SETTING, serializeFeaturesOff(GOALS_FEATURES_OFF));
  return { id: made.id, slug: made.slug, accountId };
}

/** The login that owns the character, or null while nobody has claimed it. */
export async function characterOwnerUserId(accountId: number): Promise<number | null> {
  // clan-scope: global -- a character and the login whose player it belongs to.
  const [row] = await db
    .select({ userId: users.id })
    .from(accounts)
    .innerJoin(users, eq(users.playerId, accounts.playerId))
    .where(and(eq(accounts.id, accountId), isNotNull(accounts.claimedAt)))
    .orderBy(asc(users.id))
    .limit(1);
  return row?.userId ?? null;
}

/**
 * Keep the host's staff in step with the character: once it is claimed, its owner is the host's
 * one owner and nobody else is staff (whoever prepared it steps away). Unclaimed, a preparer stays.
 * The rule lives in the database (drizzle/0328 anvil_sync_goals_staff), where triggers on accounts
 * and users run it whenever a character changes hands, so no code path can leave an old owner in.
 * Returns the owner's user id, or null when unclaimed.
 */
export async function syncGoalsOwner(host: GoalsHost): Promise<number | null> {
  await db.execute(sql`select anvil_sync_goals_staff(${host.accountId})`);
  return characterOwnerUserId(host.accountId);
}

/** Give a platform staff member editing rights on an UNCLAIMED character's host, to prepare boards. */
async function seatPreparer(host: GoalsHost, userId: number): Promise<void> {
  // clan-scope: this clan -- the goals host's own staff rows.
  await db
    .insert(clanStaff)
    .values({ clanId: host.id, userId, role: 'admin', canEditTiles: true })
    .onConflictDoNothing();
}

/**
 * The session as the goals rules see it. Staff and up run anybody's board; support only reads, as
 * everywhere else on /staff.
 */
export async function goalViewer(session: { userId: number; playerId?: number | null }): Promise<{ playerId: number | null; isPlatformStaff: boolean }> {
  return { playerId: session.playerId ?? null, isPlatformStaff: hasPlatformRole(await platformRoleOf(session.userId), 'staff') };
}

/** May this viewer manage the character's boards? (The verified owner, or platform staff.) */
export async function mayManageCharacterGoals(accountId: number, viewer: { playerId: number | null; isPlatformStaff: boolean } | null): Promise<boolean> {
  // clan-scope: global -- the character's claim state.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { playerId: true, claimedAt: true } });
  if (!account) return false;
  return mayManageGoals(viewer, { accountPlayerId: account.playerId, claimedAt: account.claimedAt });
}

export interface GoalBoardRow {
  id: number;
  name: string;
  endDate: string | null;
  startDate: string | null;
  forceEndedAt: string | null;
  rules: string | null;
}

/** The character's goals boards, newest first. */
export async function goalBoardsOf(accountId: number): Promise<GoalBoardRow[]> {
  const host = await goalsHostOf(accountId);
  if (!host) return [];
  // clan-scope: this clan -- the character's goals host.
  return db
    .select({ id: events.id, name: events.name, endDate: events.endDate, startDate: events.startDate, forceEndedAt: events.forceEndedAt, rules: events.rules })
    .from(events)
    .where(eq(events.clanId, host.id))
    .orderBy(asc(events.id));
}

export type CreateBoardResult = { ok: true; eventId: number; host: GoalsHost } | { ok: false; error: string };

/**
 * A new goals board for the character, running from now: a points-scored solo event with the
 * character as its one player. `worldModes`/`mainGameOff` as on any board (lib/eventRules).
 * The caller has checked the viewer may manage this character's goals.
 */
export async function createGoalBoard(opts: {
  accountId: number;
  name: string;
  endDate: string | null;
  worldModes?: string[] | null;
  mainGameOff?: boolean;
  /** Who made it; null for the quick-add board, which the character's own plugin or profile makes. */
  byUserId: number | null;
  byPlatformStaff: boolean;
}): Promise<CreateBoardResult> {
  const host = await ensureGoalsHost(opts.accountId, opts.byUserId);
  const owner = await syncGoalsOwner(host);
  if (owner == null && opts.byPlatformStaff && opts.byUserId != null) await seatPreparer(host, opts.byUserId);
  if ((await goalBoardsOf(opts.accountId)).length >= MAX_GOAL_BOARDS) {
    return { ok: false, error: `A character can keep ${MAX_GOAL_BOARDS} goals boards.` };
  }
  // clan-scope: global -- the character's current name, for its player row.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, opts.accountId), columns: { rsn: true } });
  if (!account) return { ok: false, error: 'That character is gone.' };
  const now = new Date().toISOString();
  const rules = opts.worldModes?.length ? JSON.stringify({ worldModes: opts.worldModes, mainGameOff: opts.mainGameOff ? true : null }) : null;
  const [event] = await db
    .insert(events)
    .values({
      clanId: host.id,
      name: opts.name,
      format: 'bingo',
      scoringMode: 'points',
      boardSize: 0,
      teamPlacement: 'solo',
      // Its one player is seated below; nobody else signs up.
      entry: 'approval',
      visibility: 'public',
      startDate: now,
      endDate: opts.endDate,
      tilesRevealed: 1,
      startNotified: 1,
      rules,
    })
    .returning({ id: events.id });
  const [team] = await db.insert(teams).values({ eventId: event.id, name: account.rsn, color: '#d4a017' }).returning({ id: teams.id });
  const seatId = await seatEventPlayer({ clanId: host.id, eventId: event.id, accountId: opts.accountId });
  const [player] = await db
    .insert(eventParticipants)
    .values({ eventId: event.id, clanMemberId: seatId, accountId: opts.accountId, name: account.rsn, teamId: team.id })
    .returning({ id: eventParticipants.id });
  // The starting line for level and kill-count goals (lib/startingStats), after the response. Named
  // by id: without ids it only takes players seated AFTER the start, and this one is seated with it.
  void import('@/lib/startingStats').then((m) => m.captureStartingStats(event.id, [player.id])).catch(() => {});
  return { ok: true, eventId: event.id, host };
}

/**
 * The character's quick-add board ("My goals", lib/simpleGoalTiles): the one simple goals from the
 * profile and the plugin land on. Made on first use when `create`; null when there is none yet.
 */
export async function defaultGoalBoard(accountId: number, create: boolean): Promise<number | null> {
  const host = create ? await ensureGoalsHost(accountId, null) : await goalsHostOf(accountId);
  if (!host) return null;
  // clan-scope: this clan -- the character's own goals host.
  const row = await db.query.goalsHosts.findFirst({ where: eq(goalsHosts.hostId, host.id), columns: { defaultEventId: true } });
  if (row?.defaultEventId) {
    // clan-scope: this clan -- still one of the host's boards?
    const ev = await db.query.events.findFirst({ where: and(eq(events.id, row.defaultEventId), eq(events.clanId, host.id)), columns: { id: true } });
    if (ev) return ev.id;
  }
  if (!create) return null;
  const made = await createGoalBoard({ accountId, name: DEFAULT_GOALS_BOARD_NAME, endDate: null, byUserId: null, byPlatformStaff: false });
  if (!made.ok) return null;
  // Two quick-adds at once each make a board: the first to claim the slot keeps its, the other's goes.
  const won = await db
    .update(goalsHosts)
    .set({ defaultEventId: made.eventId })
    .where(
      and(
        eq(goalsHosts.hostId, host.id),
        // Empty, or still naming the board that was deleted when we looked.
        row?.defaultEventId ? eq(goalsHosts.defaultEventId, row.defaultEventId) : isNull(goalsHosts.defaultEventId),
      ),
    )
    .returning({ id: goalsHosts.hostId });
  if (won.length > 0) return made.eventId;
  await db.delete(events).where(eq(events.id, made.eventId));
  return defaultGoalBoard(accountId, false);
}

/** The board behind a goals page: the event, its host's character, or null when it is not a goals board. */
export async function goalBoard(eventId: number): Promise<{ event: typeof events.$inferSelect; accountId: number; hostSlug: string } | null> {
  // clan-scope: global -- a goals page is addressed by its event id on the apex; the host is checked below.
  const [row] = await db
    .select({ event: events, accountId: goalsHosts.accountId, kind: hosts.kind, slug: hosts.slug })
    .from(events)
    .innerJoin(hosts, eq(hosts.id, events.clanId))
    .innerJoin(goalsHosts, eq(goalsHosts.hostId, hosts.id))
    .where(eq(events.id, eventId))
    .limit(1);
  if (!row || row.kind !== GOALS_KIND || row.accountId == null) return null;
  return { event: row.event, accountId: row.accountId, hostSlug: row.slug };
}

/** The characters this login has verified, for the "whose board" picker. */
export async function verifiedCharactersOf(playerId: number): Promise<{ id: number; rsn: string }[]> {
  // clan-scope: global -- the person's own characters.
  return db
    .select({ id: accounts.id, rsn: accounts.rsn })
    .from(accounts)
    .where(and(eq(accounts.playerId, playerId), isNotNull(accounts.claimedAt)))
    .orderBy(asc(accounts.rsn));
}

/** Every goals host id, for the few places that must leave them out by id. */
export async function goalsHostIds(ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  // clan-scope: global -- a kind lookup over ids the caller already holds.
  const rows = await db.select({ id: hosts.id }).from(hosts).where(and(inArray(hosts.id, ids), eq(hosts.kind, GOALS_KIND)));
  return new Set(rows.map((r) => r.id));
}
