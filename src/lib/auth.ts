import { tileWorkEventId } from '@/lib/tileWorkPath';
import { cookies, headers } from 'next/headers';
import { keptOffBoard } from '@/lib/boardOwner';
import { notFriendsEvent } from '@/lib/friendEventsSql';
import { clanKindOf } from '@/lib/creatorSpaces';
import { forgetRequestScope, scopedCache } from '@/lib/requestScope';
import { cache } from 'react';
import { atLeast, hasPlatformRole, holdsModeratorTier, type ClanRole } from '@/lib/clanRoles';
import { LAB_DUMMY_LOGIN } from '@/lib/labRules';
import { clanGrant } from '@/lib/clanGrants';
import { cohostBoardEventIds, grantedCohostedEventIds, settingsEventIdsForUser } from '@/lib/eventEditors';
import { settingsClosed } from '@/lib/eventSettingsAccess';
import { liveActAs } from '@/lib/actAs';
import { currentClan } from '@/lib/clanContext';
import crypto from 'crypto';
import { db } from '@/db';
import { resolveBothBySlug, resolveClanById, resolveClanFromRequest, type ClanContext } from '@/lib/clanContext';
import { accounts, clanAuditLog, clanMemberships, clanRoster, clanStaff, detectedAccounts, eventCohosts, eventEditors, eventParticipants, events, players, pluginLinks, teams, users, weeklyCompetitions, clans } from '@/db/schema';
import { sanitizeRsn, isPlausibleRsn } from '@/lib/rsnRules';
import { findOrCreateSeat, findRosterSeat, findRosterSeats, personOf, personOfOrCreate, seatsOwnedBy, seatsOwnedByAnywhere, updateAccountOfSeat } from '@/lib/roster';
import { type SQL, and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { weeklyStatus } from '@/lib/weeklyStage';
import { requireSecret } from '@/lib/env';
import { provenClan, provenPath } from '@/lib/requestHeaderProof';
import { applyPendingRole } from '@/lib/pending-role';
import { onCharacterLinked } from '@/lib/identity';
import { claimAccountForPerson } from '@/lib/accountClaim';
import { recordForeignSighting } from '@/lib/accountSightings';
import { IGNORED_STATUSES } from '@/lib/accountRelease';
import { pickActivePluginEvent } from '@/lib/pluginEventPick';
import { trackPluginRoute } from '@/lib/analytics';
import { noteNetwork } from '@/lib/integrityNetwork';
import { notePluginVersion } from '@/lib/pluginSeen';
import { lastSeenIsFresh } from '@/lib/rosterSync';
import { labParticipantScope } from '@/lib/lab';
import { admit, leftAtOnClaim } from '@/lib/guestAdmission';
import { isBannedFromClan } from '@/lib/clanBans';
import { getSetting } from '@/lib/settings';
import { LEAVER_KEY, parseLeaverPolicy, revivesOnPlay } from '@/lib/guestRules';
import { clanSeat, rosterClanSeat, rosterSeatOpensEventSql } from '@/lib/seatScope';
import { isEventSeat } from '@/lib/seatKinds';
import { parsePlayerSessionPayload, playerSessionMatchesRow } from '@/lib/playerSession';
import { pluginClientAllowed, readPluginClient, type PluginClient } from '@/lib/pluginClient';

const ADMIN_SESSION_SECRET = requireSecret('ADMIN_SESSION_SECRET', 'dev-admin-secret');
const CAPTAIN_SESSION_SECRET = requireSecret('CAPTAIN_SESSION_SECRET', 'dev-captain-secret');
const PLAYER_SESSION_SECRET = requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret');

function sign(payload: string, secret: string): string {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payload);
  const signature = hmac.digest('hex');
  return `${Buffer.from(payload).toString('base64')}.${signature}`;
}

function verify(token: string, secret: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  const payload = Buffer.from(encodedPayload, 'base64').toString('utf-8');
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payload);
  const expectedSignature = hmac.digest('hex');
  // Length-check the decoded buffers BEFORE timingSafeEqual — it throws a RangeError on
  // mismatched lengths, and `signature` is attacker-controlled (a crafted cookie can be any
  // length). A bad signature must read as an invalid token (null), never an uncaught 500.
  const sigBuf = Buffer.from(signature, 'hex');
  const expBuf = Buffer.from(expectedSignature, 'hex');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return payload;
}

// Session lifetime. Tokens carry `iat` (issued-at, ms). Anything older is rejected even with a
// valid signature, so a leaked/replayed token can't live forever (the cookie's maxAge is only a
// client-side hint the server never saw). Matches the 30-day cookie so normal sessions are
// unaffected. A small negative allowance absorbs clock skew between issuing and verifying hosts.
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function isFreshIat(iat: unknown): boolean {
  if (typeof iat !== 'number' || !Number.isFinite(iat)) return false;
  const age = Date.now() - iat;
  return age <= SESSION_MAX_AGE_MS && age >= -5 * 60 * 1000;
}

// Constant-time compare for shared secrets (cron bearer tokens, etc). Length-guarded so it never
// throws on attacker-sized input.
export function timingSafeStrEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function signUserToken(
  userId: number,
  username: string,
  role: string,
  editorScope: string = 'all',
  canEditTiles: boolean = false,
  treasurerScope: string = 'all',
  // The token's copy of users.session_version, minted from the row at login. verifyUser rejects a
  // token whose version is behind the row's, so bumping the column (a platform role change, a ban)
  // force-invalidates every existing session for that user on its next request — not just the coarse
  // live re-reads. A legacy token with no version reads as 0 and matches an un-bumped row.
  sessionVersion: number = 0,
): string {
  // editorScope rides in the token so middleware (edge, no DB) can tell a board-scoped editor
  // (role 'editor' + scope 'assigned') from a global editor and route them to /admin/events only.
  // Server gates (verifyUser/verifyAdminOrModerator) re-read the live scope from the DB, so a stale
  // token only affects coarse page-routing until the next login.
  return sign(
    JSON.stringify({ userId, username, role, editorScope, canEditTiles, treasurerScope, sessionVersion, iat: Date.now() }),
    ADMIN_SESSION_SECRET,
  );
}

/**
 * The captain cookie for `teamId`, held by `userId`. The person is part of the token so that
 * verifyCaptain can ask again, on every request, whether THIS person may still hold THIS seat — a
 * token naming only a team was a bearer pass to that team for a week, whoever had it.
 */
export function signCaptainToken(teamId: number, userId: number): string {
  return sign(JSON.stringify({ role: 'captain', teamId, userId, iat: Date.now() }), CAPTAIN_SESSION_SECRET);
}

/**
 * May `userId` hold the captain seat of `teamId`? Their own captaincy, or admin authority in the clan
 * that OWNS the team's board — never in whichever clan the request happens to be addressed to. Team
 * ids are global, and an admin check against the current clan let the owner of any clan (anyone can
 * found one) take the captain seat of every team on the platform.
 */
export async function captainSeatAllowed(teamId: number, userId: number): Promise<boolean> {
  const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId), columns: { captainUserId: true, eventId: true } });
  if (!team) return false;
  if (team.captainUserId === userId) return true;
  const event = await db.query.events.findFirst({ where: eq(events.id, team.eventId), columns: { clanId: true } });
  if (event?.clanId == null) return false;
  const grant = await clanGrant(event.clanId, userId);
  return grant != null && atLeast(grant.role, 'admin');
}

export interface UserPayload {
  userId: number;
  // The PERSON this login belongs to. Distinct from userId and not interchangeable with it: users
  // and players are separate id sequences, so comparing a user id against account ownership matches
  // whichever unrelated person happens to share the number. Anything asking "is this account mine?"
  // means this field.
  playerId: number;
  username: string;
  role: string;
  // Only meaningful for role 'editor': 'all' = global editor (edits every event), 'assigned' =
  // board-scoped editor (edits only granted events). Always present so callers don't branch on
  // undefined; non-editor roles carry 'all' but never consult it. See users.editorScope.
  editorScope: string;
  // 'all' = treasurer of the whole clan; 'assigned' = named boards only. Same shape as
  // editorScope, and like it this comes from the GRANT, not from the user row: a treasurer of one
  // clan must not hold the scope in another.
  treasurerScope: string;
  // Treasurer of one or more named boards here, beside whatever `role` says. Someone can hold both
  // board jobs, and one role string cannot say so. WHICH boards is verifyEventTreasurer's question.
  boardMoney: boolean;
  // Tile authoring, independent of role. A capability, not a tier.
  canEditTiles: boolean;
  // Guide authoring in this clan (lib/guideAccess) — for the nav; the guide routes re-check live.
  canEditGuides: boolean;
  // May start a new event here (lib/clanGrants); running it stays with admins.
  canCreateEvents: boolean;
  // Whose event settings they may change here: every event's, only the ones they were named on (or
  // co-host), or none. WHICH ones is verifyEventSettings's question.
  settingsScope: 'none' | 'all' | 'assigned';
  // Owner OF THIS CLAN. Undemotable here, and meaningless anywhere else.
  isOwner: boolean;
  // The other axis entirely: capability over the PLATFORM, which no clan role can confer.
  platformRole: string;
  // Set only while an operator is using a temporary borrowed grant in this clan. Present so the UI
  // can say so out loud — someone acting with authority that is not theirs should be able to tell,
  // and so should anyone looking over their shoulder.
  actingAs: { clanId: number; expiresAt: string } | null;
  // Set while platform staff are viewing the site as one of the lab's test users (lib/labCast).
  // Everything above is the TEST user's; this names them, so every page can say so and offer a way back.
  labViewAs: { name: string; staffUserId: number } | null;
}

/** The cookie that holds a staff member's "view as a lab test user" (signed, short-lived). */
export const LAB_VIEW_AS_COOKIE = 'lab_view_as';
const LAB_VIEW_AS_MAX_MS = 4 * 3_600_000;

/** The signed value for LAB_VIEW_AS_COOKIE: staff `by` viewing as test login `as`. */
export function signLabViewAs(by: number, as: number): string {
  return sign(JSON.stringify({ by, as, iat: Date.now() }), ADMIN_SESSION_SECRET);
}

/**
 * The lab test login a staff session is viewing as, or null. Every condition is checked on every
 * request, never trusted from the cookie: it was signed for THIS session's user, it is fresh, that
 * user is platform staff right now, and the target is a lab test login (never a real person).
 */
export async function labViewAsTarget(
  token: string | undefined,
  sessionUserId: number,
  sessionVersion = 0,
): Promise<{ id: number; name: string } | null> {
  if (!token) return null;
  const raw = verify(token, ADMIN_SESSION_SECRET);
  if (!raw) return null;
  let v: { by?: unknown; as?: unknown; iat?: unknown };
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (v.by !== sessionUserId || !Number.isInteger(v.as) || typeof v.iat !== 'number') return null;
  const age = Date.now() - v.iat;
  if (age < -5 * 60_000 || age > LAB_VIEW_AS_MAX_MS) return null;
  // The REAL session must pass everything verifyUser would ask of it before anyone is swapped in:
  // not banned (login or person), not force-logged-out (session version), and staff right now.
  const staff = await db.query.users.findFirst({
    where: eq(users.id, sessionUserId),
    columns: { platformRole: true, banned: true, sessionVersion: true, playerId: true },
  });
  if (!staff || staff.banned || !hasPlatformRole(staff.platformRole, 'staff')) return null;
  if (sessionVersion < (staff.sessionVersion ?? 0)) return null;
  if (staff.playerId != null) {
    const person = await db.query.players.findFirst({ where: eq(players.id, staff.playerId), columns: { banned: true } });
    if (person?.banned) return null;
  }
  const target = await db.query.users.findFirst({ where: eq(users.id, v.as as number), columns: { id: true, discordId: true, displayName: true, banned: true } });
  if (!target || target.banned || !target.discordId?.startsWith(LAB_DUMMY_LOGIN)) return null;
  return { id: target.id, name: target.displayName };
}

/**
 * Whose session cookie this is — for ATTRIBUTING a page view, never for authorising anything.
 *
 * Signature and age only; no database read. `verifyUser` re-reads the user, their bans and their
 * clan grant, which is right for a request that acts and is several queries too many for a beacon
 * fired on every navigation. The cost of skipping it: a page view by a user banned in the last 30
 * days still counts as theirs, which harms nothing.
 */
export async function sessionUserIdForAnalytics(): Promise<number | null> {
  try {
    const token = (await cookies()).get('admin_session')?.value;
    if (!token) return null;
    const payload = verify(token, ADMIN_SESSION_SECRET);
    if (!payload) return null;
    const data = JSON.parse(payload);
    return Number.isInteger(data.userId) && isFreshIat(data.iat) ? data.userId : null;
  } catch {
    return null;
  }
}

/**
 * When this browser's session was signed (ms since epoch), and for which login. Null when signed out.
 *
 * For the few acts that want a FRESH sign-in rather than a 30-day cookie (deleting the account).
 * It reads the token's own `iat`, so "sign in again" through the ordinary Discord login is all it
 * takes to pass: no second factor, no new mechanism. Never a permission check on its own.
 */
export async function sessionIssuedAt(): Promise<{ userId: number; issuedAtMs: number } | null> {
  try {
    const token = (await cookies()).get('admin_session')?.value;
    if (!token) return null;
    const payload = verify(token, ADMIN_SESSION_SECRET);
    if (!payload) return null;
    const data = JSON.parse(payload);
    if (!Number.isInteger(data.userId) || !isFreshIat(data.iat)) return null;
    return { userId: data.userId, issuedAtMs: data.iat };
  } catch {
    return null;
  }
}

/**
 * Who is signed in, and what they may do in the clan this request is for.
 *
 * MEMOISED PER RENDER (React `cache`). A single admin page ran this five to seven times — the root
 * layout, the admin layout, the event layout, the page and its guards — at three to six queries each,
 * every one answering the same question about the same cookie. Within one server render the answer
 * cannot change, so it is asked once. Outside a render (route handlers) `cache` is a pass-through and
 * every call re-reads, exactly as before; nothing here is shared between requests.
 */
export const verifyUser = cache(async (): Promise<UserPayload | null> => asOnThisBoard(await verifyUserUncached()));

/**
 * "HIDE THE TILES FROM OTHER STAFF" (lib/boardOwner). On that board's tile-work addresses, staff the
 * switch keeps off are members: every staff check behind them (verifyAdmin, the editor gates, a
 * route's own `atLeast(session.role, …)`) refuses them, and a read gives them what a member reads.
 * One rule here instead of one per route. Everything else on the board (teams, fees, proofs,
 * sign-ups) is untouched.
 *
 * The path is the one middleware signed (lib/requestHeaderProof); an unproven path changes nothing.
 */
async function asOnThisBoard(user: UserPayload | null): Promise<UserPayload | null> {
  if (!user || (user.role === 'member' && !user.canEditTiles)) return user;
  let path: { pathname: string } | null = null;
  try {
    path = await provenPath(await headers());
  } catch {
    return user; // no request (a script, a test)
  }
  const eventId = path ? tileWorkEventId(path.pathname) : null;
  if (eventId == null) return user;
  const asMember: UserPayload = { ...user, role: 'member', canEditTiles: false, editorScope: 'all', treasurerScope: 'all', boardMoney: false, canEditGuides: false, canCreateEvents: false };
  if (eventId === 'unclear') return asMember;
  // clan-scope: global -- only the switch is read; the route still scopes the id to its clan.
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { id: true, clanId: true, ownerUserId: true, ownerOnly: true },
  });
  if (!event?.ownerOnly || !(await keptOffBoard(user, event))) return user;
  return asMember;
}

async function verifyUserUncached(): Promise<UserPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('admin_session')?.value;
  if (!token) return null;
  const payload = verify(token, ADMIN_SESSION_SECRET);
  if (!payload) return null;
  try {
    const data = JSON.parse(payload);
    if (!data.userId || !isFreshIat(data.iat)) return null;
    // Staff viewing as a lab test user: from here on the request is that test user's.
    const viewAs = await labViewAsTarget(
      cookieStore.get(LAB_VIEW_AS_COOKIE)?.value,
      data.userId,
      typeof data.sessionVersion === 'number' ? data.sessionVersion : 0,
    );
    const staffUserId = data.userId;
    if (viewAs) {
      data.userId = viewAs.id;
      data.username = viewAs.name;
      data.sessionVersion = 0;
    }
    // Re-read the CURRENT role (and existence) from the DB rather than trusting the role baked
    // into the token. A demotion or account deletion then takes effect immediately, instead of
    // lingering until the 30-day cookie is replaced, and sessions for removed users stop working.
    const dbUser = await db.query.users.findFirst({
      where: eq(users.id, data.userId),
      columns: { id: true, playerId: true, displayName: true, banned: true, platformRole: true, sessionVersion: true },
    });
    // A deleted OR banned user has no valid session — the ban takes effect on their very next
    // request, not just next login, so kicking someone is immediate.
    //
    // TWO BANS, TWO LEVELS. `users.banned` bars this login. `players.banned` is the PLATFORM ban and
    // bars the human behind it — the one a clan admin is structurally unable to reach, set only from
    // /staff. Checking only the first left the platform ban documented, writable, and enforced by
    // nothing at all.
    if (!dbUser || dbUser.banned) return null;
    // SESSION VERSION. The row's version is bumped whenever a session must be dropped wholesale — a
    // platform role change, a ban — so a token minted before the bump is stale and refused here, on
    // the next request. A legacy token carries no version (reads as 0) and matches an un-bumped row,
    // so this is inert until something actually bumps. This is what makes the bump in
    // /api/staff/people a real force-logout rather than a write nothing reads.
    {
      const tokenVersion = typeof data.sessionVersion === 'number' ? data.sessionVersion : 0;
      if (tokenVersion < (dbUser.sessionVersion ?? 0)) return null;
    }
    if (dbUser.playerId != null) {
      const person = await db.query.players.findFirst({
        where: eq(players.id, dbUser.playerId),
        columns: { banned: true },
      });
      if (person?.banned) return null;
    }
    // Self-heal a login that predates persons. Cheap, because it only runs while player_id is null,
    // and the alternative is a session whose identity is a number in the wrong id space.
    const playerId = dbUser.playerId ?? (await personOfOrCreate(dbUser.id));

    // AUTHORITY IS PER CLAN, and the clan is whichever one this request's host names.
    //
    // users.role is global. Left as the answer it made every admin an admin of every clan on the
    // deployment, which is the single worst thing a shared app can get wrong. The grant is read
    // live from clan_staff, so a demotion takes effect on the next request rather than whenever the
    // 30-day cookie happens to be replaced.
    //
    // No clan (the apex, or a host that names none) means no clan authority: the apex has no roster
    // to administer, and platform capability is a separate axis that lives on users.platformRole.
    const clan = await currentClan();
    const heldGrant = clan ? await clanGrant(clan.id, dbUser.id) : null;
    // BANNED HERE MEANS NO AUTHORITY HERE. A clan ban removes the person's staff row (lib/clanBans),
    // but this is the backstop for any row that survived it — one written before that cleanup existed,
    // or put back by a path that forgot to ask. Asked only when there is something to lose, so a
    // plain member pays nothing for it.
    const bannedHere = heldGrant != null && clan != null && (await isBannedFromClan(clan.id, playerId));
    const grant = bannedHere ? null : heldGrant;

    // THE ONE EXCEPTION, and it is deliberately narrow.
    //
    // An operator holds no clan authority by being an operator. They can take a temporary, expiring,
    // logged grant in a specific clan when they genuinely have to fix something — see lib/actAs for
    // why that beats the alternatives. It applies only where a real grant is absent, so it can never
    // quietly override what a clan actually decided about someone.
    //
    // Gated on platformRole first so this costs nothing for everyone else: a normal member has no
    // clan_staff row either, and without that check every one of their requests would pay for a
    // lookup that could only ever come back empty.
    const platformRole = dbUser.platformRole ?? 'none';
    const borrowed =
      !grant && clan && platformRole !== 'none' ? await liveActAs(clan.id, dbUser.id) : null;

    // A BOARD GRANT IS A GRANT. Someone can hold `event_editors` on one of this clan's boards while
    // holding no seat in the clan at all — which is the ordinary shape on a co-hosted event, where
    // the visiting side authors its own half. Read from clan_staff alone they came out `member`, the
    // /admin shell turned them away at the door, and the board they had been given was unreachable.
    //
    // Expressed as the role that already exists for this rather than a new one: a board-scoped
    // editor. lib/adminAccess then confines them to the authoring surfaces, and the event layout to
    // the boards they actually hold — both were already written, and neither had anyone to apply to.
    //
    // A plain-member row counts as no authority here. Such rows exist (a grant revoked back down,
    // a roster-created row), and gating this on "no row at all" is the shape that locked every board
    // editor out once already — see lib/clanGrants.
    const holdsNothing = !grant || (grant.role === 'member' && !grant.canEditTiles);
    const boardGrant =
      holdsNothing && !borrowed && clan && !bannedHere
        ? (await hasBoardGrantInClan(clan.id, dbUser.id)) && !(await isBannedFromClan(clan.id, playerId))
        : false;

    // BOTH BOARD JOBS AT ONCE. A grant sets the role to whichever job came first (lib/eventEditors),
    // so a person given a board's tiles AND its money was only ever let in for one of them. Read the
    // grants themselves, and say it one way whatever the order: a board editor who also has the money.
    // Asked only of staff below admin who are not already the clan's treasurer.
    const boardTreasurer = grant?.role === 'treasurer' && grant.treasurerScope === 'assigned';
    const staffBelowAdmin = grant != null && !holdsNothing && !atLeast(grant.role, 'admin');
    const boardJobs =
      clan && (boardGrant || boardTreasurer || (staffBelowAdmin && grant.role !== 'treasurer'))
        ? await boardJobsInClan(clan.id, dbUser.id)
        : null;
    const boardMoney = boardJobs?.has('treasurer') ?? false;
    const editsToo = boardTreasurer && !grant.canEditTiles && (boardJobs?.has('editor') ?? false);
    const asBoardEditor = boardGrant || editsToo;

    // Event settings: a capability beside the role, like tile editing. Asked for by name only of
    // people it isn't already theirs for.
    const effectiveRole = asBoardEditor ? 'editor' : grant?.role ?? borrowed?.role ?? 'member';
    const settingsScope: UserPayload['settingsScope'] =
      atLeast(effectiveRole, 'admin') || grant?.canEditSettings === true
        ? 'all'
        : clan && !bannedHere && (await settingsEventIdsForUser(dbUser.id, clan.id)).length > 0 && !(await isBannedFromClan(clan.id, playerId))
          ? 'assigned'
          : 'none';

    return {
      userId: dbUser.id,
      playerId,
      username: typeof data.username === 'string' ? data.username : 'user',
      role: effectiveRole,
      editorScope: asBoardEditor ? 'assigned' : grant?.editorScope ?? 'all',
      treasurerScope: grant?.treasurerScope ?? 'all',
      boardMoney,
      canEditTiles: grant?.canEditTiles === true || borrowed != null || asBoardEditor,
      canEditGuides: grant?.canEditGuides === true || (borrowed != null && atLeast(borrowed.role, 'admin')),
      canCreateEvents: grant?.canCreateEvents === true || (borrowed != null && atLeast(borrowed.role, 'admin')),
      settingsScope,
      // Never. The owner seat is the one thing a borrowed grant must not confer, or an operator can
      // transfer a clan away from the person who owns it.
      isOwner: grant?.isOwner === true,
      platformRole,
      actingAs: borrowed ? { clanId: borrowed.clanId, expiresAt: borrowed.expiresAt } : null,
      labViewAs: viewAs ? { name: viewAs.name, staffUserId } : null,
    };
  } catch {
    return null;
  }
}

/**
 * Does this person hold an authoring grant on any board this clan owns?
 *
 * Asked only when they hold no clan seat, so it costs nothing for staff and one indexed read for a
 * member. Scoped to the clan being visited: a grant on another clan's board is that clan's business
 * and buys nothing here.
 */
async function hasBoardGrantInClan(clanId: number, userId: number): Promise<boolean> {
  // Staff of a co-host clan the host let onto one of this clan's boards (lib/eventEditors) — the
  // visiting mods who otherwise had no Admin link here and bounced off /admin.
  if ((await cohostBoardEventIds(userId, { hostClanId: clanId })).length > 0) return true;
  // And the other direction: a board on ANOTHER clan that this one co-hosts, granted to this person
  // by its host. They reach it from here, their own clan's admin, which lists it under Co-hosted.
  if ((await grantedCohostedEventIds(userId, clanId)).length > 0) return true;
  const [row] = await db
    .select({ id: eventEditors.id })
    .from(eventEditors)
    .innerJoin(events, eq(events.id, eventEditors.eventId))
    .where(
      and(
        eq(eventEditors.userId, userId),
        eq(eventEditors.role, 'editor'),
        eq(events.clanId, clanId),
      ),
    )
    .limit(1);
  return !!row;
}

/** The board jobs this person was given on any of this clan's boards: 'editor', 'treasurer', or both. */
async function boardJobsInClan(clanId: number, userId: number): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ role: eventEditors.role })
    .from(eventEditors)
    .innerJoin(events, eq(events.id, eventEditors.eventId))
    .where(and(eq(eventEditors.userId, userId), eq(events.clanId, clanId)));
  return new Set(rows.map((r) => r.role));
}

export async function verifyAdmin(): Promise<boolean> {
  const user = await verifyUser();
  return atLeast(user?.role, 'admin');
}

/** Who may start a new event: an admin, or someone given "Can create events" on Staff & roles. */
export async function verifyEventCreator(): Promise<UserPayload | null> {
  const user = await verifyUser();
  return user && (atLeast(user.role, 'admin') || user.canCreateEvents) ? user : null;
}

/**
 * Who may change THIS event's settings: an admin, someone with "Can change event settings", someone
 * given that job on this event, or a co-host's staff the host let in. What they may change is
 * lib/eventSettingsAccess's to say. The caller still ties the event to its clan (lib/eventScope).
 */
export async function verifyEventSettings(eventId: number): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user || user.settingsScope === 'none') return null;
  if (user.settingsScope === 'all') return user;
  const clan = await currentClan();
  return clan && (await settingsEventIdsForUser(user.userId, clan.id)).includes(eventId) ? user : null;
}

/**
 * To SAVE one of the settings that has a route of its own (chat, rules, sign-up form, auto-enrol):
 * verifyEventSettings, and once the event is over only an admin, as lib/eventSettingsAccess says for the rest.
 */
export async function verifyEventSettingsSave(eventId: number): Promise<UserPayload | null> {
  const user = await verifyEventSettings(eventId);
  if (!user || (await verifyAdmin())) return user;
  // clan-scope: global -- two dates decide a refusal; the caller ties the event to its clan (lib/eventScope).
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { endDate: true, forceEndedAt: true } });
  return event && !settingsClosed(event, Date.now()) ? user : null;
}

export async function verifyAdminOrModerator(): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user) return null;
  // Moderator-tier and up in THIS clan. Treasurer ties with moderator by rank — same tier,
  // different extra capability — so one comparison covers both.
  //
  // SCOPED grants are not tiers. Someone given one board to author, or one event's money to run,
  // must not reach the roster, verification or weekly moderation surfaces through it.
  // A GLOBAL editor does everything a moderator can. lib/clanRoles does not rank 'editor' — it is a
  // capability, not a tier — so holdsModeratorTier names it explicitly. One rule, shared with the
  // admin pages that gate on the same question.
  return holdsModeratorTier(user) ? user : null;
}

// Per-event bingo-authoring gate. A caller may build/edit THIS event's tiles (Quick Build grid, CSV
// import, per-tile config, add/remove tiles) when they are:
//   • an admin, or
//   • a global editor (role 'editor' + scope 'all') — edits every event, the classic behavior, or
//   • the holder of an event_editors grant for this specific event (any role, incl. a board-scoped
//     editor or a moderator/treasurer given one board).
// They still cannot manage teams/signups/players/fees — those stay admin-only — and creating an event
// is its own grant (verifyEventCreator).
export async function verifyTileEditorForEvent(
  eventId: number,
  // What the caller is about to do. Only narrows a CO-HOST's staff, whose host decides per action
  // (lib/cohostBoardAccess); the host's own editors may do all of it.
  action?: 'create' | 'edit' | 'delete',
): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user) return null;
  // The capability, held in this clan.
  if (user.canEditTiles && user.editorScope === 'all') return user;
  // Or a grant on this specific board. The board belongs to one clan, so a grant on it is already
  // clan-scoped — a stranger holding no grant here reaches nothing.
  const grant = await db.query.eventEditors.findFirst({
    where: and(
      eq(eventEditors.eventId, eventId),
      eq(eventEditors.userId, user.userId),
      // A treasurer grant on the same board buys nothing here: money and tiles are separate jobs.
      eq(eventEditors.role, 'editor'),
    ),
    columns: { id: true },
  });
  if (grant) return user;
  // Or staff of a co-host clan the host let onto this board.
  return (await cohostBoardEventIds(user.userId, { eventId, action })).length > 0 ? user : null;
}

// Non-event authoring gate for the shared tile-editor helper APIs (item/NPC/clog/CA search) that
// carry no event-specific data. Passes admins, global editors, and anyone holding at least one
// board grant — i.e. anyone who can author tiles *somewhere* needs these lookups.
//
// PLATFORM-WIDE DATA ONLY. The fallback below is not clan-scoped, on purpose. Anything that reads a
// clan's own data (its task library) must use verifyTileEditorInClan instead.
export async function verifyTileEditorAnywhere(): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user) return null;
  if (user.canEditTiles) return user;
  const grant = await db.query.eventEditors.findFirst({
    where: and(eq(eventEditors.userId, user.userId), eq(eventEditors.role, 'editor')),
    columns: { id: true },
  });
  return grant ? user : null;
}

/**
 * The same gate for anything that reads or writes THIS clan's own authoring data — its task library,
 * its starters, a draw from it, its export.
 *
 * verifyTileEditorAnywhere is right for platform-wide lookups (items, NPCs, the collection log): a
 * grant on any board anywhere is reason enough to search them. It is wrong for a clan's catalogue,
 * where it let a board editor of clan A open clan B's library by visiting clan B's address. Here the
 * board grant has to be on one of this clan's boards (or a co-hosted one reached from it), which is
 * the question verifyUser already asks through hasBoardGrantInClan.
 */
export async function verifyTileEditorInClan(): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user) return null;
  if (user.canEditTiles) return user;
  // verifyUser only looks for a board grant when the person holds no seat at all, so a moderator
  // (staff, but not a tile author) who was given one board still has to be asked about it here.
  const clan = await currentClan();
  if (!clan) return null;
  if (!(await hasBoardGrantInClan(clan.id, user.userId))) return null;
  return (await isBannedFromClan(clan.id, user.playerId)) ? null : user;
}

// Fee-collection gate. Regular moderators cannot collect sign-up fees — only admins
// and treasurers can. Used by the fee-collection endpoints in the sign-up flow.
export async function verifyFeeCollector(): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user) return null;
  // A BOARD treasurer is not a clan treasurer: their reach is one event, checked by the
  // event-scoped gate. This one answers for the whole clan.
  if (user.role === 'treasurer' && user.treasurerScope === 'assigned') return null;
  // Treasurer or admin IN THIS CLAN. Moderators are mod-tier but deliberately excluded: collecting
  // money is the treasurer's job, and rank alone does not confer it.
  if (user.role === 'treasurer' || atLeast(user.role, 'admin')) return user;
  return null;
}

/**
 * Money on ONE event: collecting its sign-up fees, running its payouts.
 *
 * Passes an admin, a clan treasurer (every event), and the holder of a per-board treasurer grant
 * for this event. The board grant exists for the case a clan-wide treasurer role can't express —
 * "this person handles the money for the September bingo and nothing else" — which is how a visiting
 * clan's own treasurer runs their side of a clan-v-clan without being handed the whole ledger.
 */
export async function verifyEventTreasurer(eventId: number): Promise<UserPayload | null> {
  const user = await verifyUser();
  if (!user) return null;
  // `atLeast`, NOT equality: owner outranks admin, so `role === 'admin'` is false for the one person
  // who cannot be removed from the clan. The owner was redirected off their own event's payouts page
  // to the dashboard, with nothing to say why. Every sibling gate here already asks it this way —
  // this was the last equality check left.
  if (atLeast(user.role, 'admin')) return user;
  if (user.role === 'treasurer' && user.treasurerScope !== 'assigned') return user;
  const grant = await db.query.eventEditors.findFirst({
    where: and(
      eq(eventEditors.eventId, eventId),
      eq(eventEditors.userId, user.userId),
      eq(eventEditors.role, 'treasurer'),
    ),
    columns: { id: true },
  });
  return grant ? user : null;
}

// Unified web-session membership resolver. Given the logged-in Discord user, works out
// their relationship to a specific team in an event: are they its captain, and/or do they
// have a player row on it (a captain is usually also a player). This replaces the old
// captain-password / player-token sessions for the website — the RuneLite plugin still
// uses bearer tokens via verifyPluginToken. Returns null if not logged in or the user has
// no captain/player tie to that team.
export async function resolveTeamMembership(
  eventId: number,
  teamId: number,
): Promise<{ userId: number; isCaptain: boolean; playerId: number | null } | null> {
  const user = await verifyUser();
  if (!user) return null;

  const team = await db.query.teams.findFirst({
    where: and(eq(teams.id, teamId), eq(teams.eventId, eventId)),
  });
  if (!team) return null;

  const isCaptain = team.captainUserId === user.userId;

  let playerId: number | null = null;
  // clan-scope: global -- the subject is a PERSON, whose seats span clans by design; scoped to their own.
  const myMembers = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    // An event player's seat counts only for its own event.
    .where(and(eq(clanRoster.playerId, user.playerId), isNull(clanRoster.leftAt), rosterSeatOpensEventSql(eventId)));
  if (myMembers.length > 0) {
    const memberIds = myMembers.map((m) => m.id);
    const playerRow = await db.query.eventParticipants.findFirst({
      where: and(
        eq(eventParticipants.eventId, eventId),
        eq(eventParticipants.teamId, teamId),
        inArray(eventParticipants.clanMemberId, memberIds),
      ),
    });
    playerId = playerRow?.id ?? null;
  }

  if (!isCaptain && playerId == null) return null;
  return { userId: user.userId, isCaptain, playerId };
}

export async function verifyCaptain(): Promise<{ teamId: number } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('captain_session')?.value;
  if (!token) return null;
  const payload = verify(token, CAPTAIN_SESSION_SECRET);
  if (!payload) return null;
  try {
    const data = JSON.parse(payload);
    if (data.role !== 'captain' || typeof data.teamId !== 'number' || !isFreshIat(data.iat)) return null;
    // Bound to a person (tokens from before that carried none, and are refused — re-claiming is one
    // click on /team). The signed-in session must still be that person, and they must still be
    // allowed the seat: a captain swapped out, or an admin demoted, loses it on the next request.
    if (typeof data.userId !== 'number') return null;
    const session = await verifyUser();
    if (!session || session.userId !== data.userId) return null;
    if (!(await captainSeatAllowed(data.teamId, data.userId))) return null;
    return { teamId: data.teamId };
  } catch {
    return null;
  }
}

export function generatePlayerToken(): string {
  return crypto.randomUUID();
}

// Lightweight token validation: returns user info if the bearer token matches a
// per-user plugin token, regardless of whether the user has an active event.
// Use this for endpoints that should succeed for any valid token (e.g. "is my
// token working?"). For endpoints that need an event/team/player row, use
// `verifyPluginToken` which additionally resolves the active enrollment.
//
// Only a person's own plugin token (looked up by hash: `users.plugin_token_hash` or `plugin_links`) is accepted — legacy
// per-event `eventParticipants.player_token`s are no longer a plugin credential.
/**
 * The clan a plugin request is for.
 *
 * THE ADDRESS FIRST, THE TOKEN AS THE ANSWER.
 *
 * `anvilosrs.com` is the canonical address of the whole platform: one site, every clan. A request
 * arriving there names no clan, and that is the intended state rather than a missing detail — a
 * person should not have to know a slug, and should not have to change anything when they join a
 * second clan.
 *
 * So the order is:
 *
 *   1. `/c/<slug>/…`     — someone typed it, so it wins
 *   2. the Host          — the per-clan subdomains installed plugins still have stored
 *   3. the TOKEN         — the canonical path, resolving through the person to their seats
 *
 * Steps 1 and 2 exist only for URLs already in the wild. Anything new should be on the apex, where
 * this falls through to the token every time.
 *
 * WHY A TOKEN CAN ANSWER AT ALL: it identifies the PERSON, and a person's seats say which clans
 * they belong to. That was always true; it simply was not asked, because a deployment used to be a
 * clan and the Host was free.
 */
export async function resolvePluginClan(
  request: Request,
  userId?: number | null,
  opts?: { inGameClanName?: string | null },
): Promise<ClanContext | null> {
  const shared = await sharedSlugPick(request, userId);
  if (shared) return shared;
  const addressed = await resolveClanFromRequest(request);
  // A roster push is about an in-game clan, and a goals host is never one: the plugin only addresses it
  // because a goals board was the live board it was showing. The token and the pushed name answer instead.
  if (addressed && !(opts?.inGameClanName?.trim() && clanKindOf(addressed.kind) === 'goals')) return addressed;

  const id = userId ?? (await tokenUserId(request));
  if (id == null) return null;
  return clanOfPerson(id, opts?.inGameClanName ?? null);
}

async function tokenUserId(request: Request): Promise<number | null> {
  const header = request.headers.get('Authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const user = await userByPluginToken(token, request);
  return user?.id ?? null;
}

/**
 * `/c/<slug>` when a clan AND a creator space both hold that slug.
 *
 * Every released plugin builds `"/c/" + slug` itself, so it addresses a space at /c/ too — and once a
 * clan of the same name exists, the address alone resolves the clan. The token knows better: the
 * person is in one of them. A seat in the space (and none in the clan) means the space; anything else
 * keeps the clan, which is what the address says. Null when the slug is not shared.
 */
async function sharedSlugPick(request: Request, userId?: number | null): Promise<ClanContext | null> {
  // Only a slug middleware signed (lib/requestHeaderProof), and only one addressed as a clan.
  const addressed = await provenClan(request.headers);
  if (!addressed || addressed.kind === 'creator') return null;
  const both = await resolveBothBySlug(addressed.slug);
  if (!both) return null;
  const id = userId ?? (await tokenUserId(request));
  if (id == null) return both.clan;
  const seatIn = async (clanId: number) =>
    (
      await db
        .select({ clanId: clanRoster.clanId })
        .from(clanRoster)
        .where(and(await seatsOwnedByAnywhere(id), isNull(clanRoster.leftAt), eq(clanRoster.clanId, clanId)))
        .limit(1)
    ).length > 0;
  const [inClan, inSpace] = await Promise.all([seatIn(both.clan.id), seatIn(both.space.id)]);
  return inSpace && !inClan ? both.space : both.clan;
}

/** As resolvePluginClan, but throws when nothing names a clan — the same standing requireClanFromRequest had. */
export async function requirePluginClan(
  request: Request,
  opts?: { inGameClanName?: string | null },
): Promise<ClanContext> {
  const clan = await resolvePluginClan(request, null, opts);
  if (!clan) throw new Error('No clan for this plugin request');
  return clan;
}

/**
 * Which of a person's clans a clanless request means.
 *
 * A live event wins, because that is what a plugin is for: someone playing a bingo wants that
 * clan's board, whatever else they have a seat in. Between two live events the LATEST START wins —
 * deliberately the same tie-break verifyPluginToken already applies to one clan running two events,
 * since "the freshest board is almost always the one being played" does not stop being true because
 * the second board belongs to a different clan.
 *
 * With nothing live, their most recently joined seat: the clan they most recently chose to be in is
 * the better guess about who they mean, and it keeps notifications and the schedule pointing
 * somewhere sensible between events.
 */
// Memoized per request (lib/requestScope); a play that claims a character clears it (forgetRequestScope).
const clanOfPerson = scopedCache('clanOfPerson', async (
  userId: number,
  inGameClanName: string | null = null,
): Promise<ClanContext | null> => {
  // A roster push can only mean a real clan, so hidden hosts (goals boards, friends events) are left
  // out of every guess below. Without this a goals board with no end date is always "live", and beat
  // the clan its owner had just made.
  const pushing = !!inGameClanName?.trim();
  // An exact answer beats every heuristic below. A roster push names the IN-GAME clan it came from,
  // and that names one of the person's seats outright — so a member of two Anvil clans syncs the
  // right roster instead of whichever had the most recent event. Matters more here than anywhere
  // else on this path, because a roster sync WRITES.
  if (inGameClanName?.trim()) {
    const named = await db
      .select({ clanId: clanRoster.clanId })
      .from(clanRoster)
      .innerJoin(clans, eq(clans.id, clanRoster.clanId))
      .where(
        and(
          await seatsOwnedByAnywhere(userId),
          isNull(clanRoster.leftAt),
          // An event player's seat is not membership of the in-game clan this push names.
          rosterClanSeat(),
          sql`lower(${clans.inGameName}) = lower(${inGameClanName.trim()})`,
        ),
      )
      .limit(1);
    if (named.length > 0) return resolveClanById(named[0].clanId);

    // NO SEAT, BUT A GRANT. Every branch here resolves through seats, which makes an active seat a
    // prerequisite for admin capability through the plugin — and the roster sync is itself the thing
    // that can remove one. That is a loop: the only tool that repairs a roster is disabled by the
    // roster being broken, and the more complete the damage the more certainly the admin is inside
    // it, since an admin is a member and a member is in the list that went missing. It closed on a
    // real clan on 2026-09-11, when a push that departed all 144 members took the owner's own seat
    // with them and left no way to sync the fix.
    //
    // The push NAMED its clan, which is exact rather than a guess, so it can be answered from the
    // grant instead. Authority is still decided downstream against whatever this returns — a grant
    // resolves WHICH clan, never what may be done to it.
    //
    // Branch 1 only. The heuristics below choose which BOARD to show a player, where "a clan I staff"
    // is a worse answer than "a clan I am in" — somebody who runs one clan and plays in another
    // should still get their own board.
    const staffed = await db
      .select({ clanId: clanStaff.clanId })
      .from(clanStaff)
      .innerJoin(clans, eq(clans.id, clanStaff.clanId))
      .where(
        and(
          eq(clanStaff.userId, userId),
          sql`lower(${clans.inGameName}) = lower(${inGameClanName.trim()})`,
        ),
      )
      .limit(1);
    if (staffed.length > 0) return resolveClanById(staffed[0].clanId);
  }

  const nowIso = new Date().toISOString();

  // YOUR OWN CLAN FIRST, WHEN ANYTHING IS HAPPENING IN IT.
  //
  // The live-board query below wins on recency alone, and it only looks at BOARDS — so a member of
  // one clan who guests in another had the plugin point at the guest clan the moment it started a
  // bingo, while their own clan's Skill of the Week was invisible to this decision entirely. The
  // panel then led with the guest clan's board, put their real clan under "Also live", and hid Sync
  // roster because admin is per clan and they are not an admin of the guest one.
  //
  // An account holds at most one member seat (the exclusivity index), so "their clan" is a single
  // unambiguous answer. It wins whenever that clan has something running — a board or a competition
  // — and NOT otherwise: a member whose own clan is quiet, guesting on somebody's live bingo, still
  // gets the board they are actually playing. Picking a clan explicitly overrides all of this.
  const memberSeat = await db
    .select({ clanId: clanRoster.clanId })
    .from(clanRoster)
    .where(and(await seatsOwnedByAnywhere(userId), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')))
    .limit(1);
  if (memberSeat.length > 0) {
    const homeId = memberSeat[0].clanId;
    const [homeBoards, homeWeeklies] = await Promise.all([
      // HOSTED OR CO-HOSTED. A board their clan co-hosts is their clan's — it is on their events
      // page, it tracks from their side (verifyPluginToken), and it is very often the thing they are
      // actually playing. Counting only owned boards would send the panel to the host clan for an
      // event both clans are running together.
      db
        .select({ id: events.id })
        .from(events)
        .leftJoin(
          eventCohosts,
          and(eq(eventCohosts.eventId, events.id), eq(eventCohosts.status, 'accepted')),
        )
        .where(
          and(
            or(eq(events.clanId, homeId), eq(eventCohosts.clanId, homeId)),
            isNull(events.forceEndedAt),
            or(isNull(events.startDate), lte(events.startDate, nowIso)),
            or(isNull(events.endDate), gte(events.endDate, nowIso)),
          ),
        )
        .limit(1),
      db
        .select({
          id: weeklyCompetitions.id,
          startDate: weeklyCompetitions.startDate,
          endDate: weeklyCompetitions.endDate,
          status: weeklyCompetitions.status,
        })
        .from(weeklyCompetitions)
        .where(and(eq(weeklyCompetitions.clanId, homeId), ne(weeklyCompetitions.status, 'completed')))
        .then((rows) => rows.filter((w) => weeklyStatus(w) === 'active')),
    ]);
    if (homeBoards.length > 0 || homeWeeklies.length > 0) {
      return resolveClanById(homeId);
    }
  }

  const live = await db
    .select({ clanId: clanRoster.clanId, startDate: events.startDate })
    .from(clanRoster)
    .innerJoin(eventParticipants, eq(eventParticipants.clanMemberId, clanRoster.id))
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .where(
      and(
        await seatsOwnedByAnywhere(userId),
        isNull(clanRoster.leftAt),
        pushing ? notFriendsEvent(clanRoster.clanId) : undefined,
        // An event player's seat reaches only the event it names.
        or(rosterClanSeat(), eq(clanRoster.eventId, eventParticipants.eventId)),
        isNull(events.forceEndedAt),
        or(isNull(events.startDate), lte(events.startDate, nowIso)),
        or(isNull(events.endDate), gte(events.endDate, nowIso)),
      ),
    )
    .orderBy(desc(events.startDate))
    .limit(1);

  if (live.length > 0) return resolveClanById(live[0].clanId);

  // Nothing live: default to their HOME clan — the one they're a MEMBER of — before any guest seat.
  // An account holds at most one member seat (the exclusivity index), so this is a single, correct
  // answer: "my clan", not "whichever clan I most recently guested in". Before this, someone who
  // guested into another clan after joining their own had the plugin quietly point at the guest clan
  // — which for a member with events elsewhere means an empty board, exactly the LFL-vs-theafkspot
  // case. Member-first, then most-recently-joined as the tie-break among seats of the same kind.
  const seat = await db
    .select({ clanId: clanRoster.clanId })
    .from(clanRoster)
    .where(and(await seatsOwnedByAnywhere(userId), isNull(clanRoster.leftAt), pushing ? notFriendsEvent(clanRoster.clanId) : undefined))
    // Member, then guest, then — last resort only — an open event seat: no home clan, but while its
    // event is upcoming or live it is the one clan with something for this person.
    .orderBy(desc(sql`(${clanRoster.kind} = 'member')`), desc(sql`(${clanRoster.kind} <> 'event')`), desc(clanRoster.joinedAt))
    .limit(1);

  return seat.length > 0 ? resolveClanById(seat[0].clanId) : null;
});

/**
 * The login a plugin token belongs to — whichever token it is.
 *
 * A person accumulates tokens: one per instance that ever issued them one, plus any device links.
 * `users.pluginTokenHash` holds an older account token, and `plugin_links` holds every per-client one
 * (by hash only, 0166), so both are checked and an older one keeps working. This matters most right after a clan is imported, when somebody in
 * two clans is one login holding two tokens and their client only knows the one it was given.
 */
// The "on play" bookkeeping in resolvePluginMember (observation breadcrumb, auto-claim, auto-link)
// reads several account/roster rows and writes last_seen_at — on EVERY plugin request, and a live
// event has every client polling. Its answer for one (person, character, clan) doesn't change from
// one 30s poll to the next, so it runs at most once a minute per key, per process. Best-effort: a
// failure just waits for the next window, as it already only retried on the next poll.
const PLAY_BOOKKEEPING_TTL_MS = 60_000;
const recentPlayBookkeeping = new Map<string, number>();
function playBookkeepingDue(key: string): boolean {
  // Production only: tests reset the database between cases and reuse the same ids, and dev wants
  // every poll to exercise the full path.
  if (process.env.NODE_ENV !== 'production') return true;
  const now = Date.now();
  const at = recentPlayBookkeeping.get(key);
  if (at != null && now - at < PLAY_BOOKKEEPING_TTL_MS) return false;
  recentPlayBookkeeping.set(key, now);
  if (recentPlayBookkeeping.size > 20_000) {
    for (const [k, v] of recentPlayBookkeeping) {
      if (now - v >= PLAY_BOOKKEEPING_TTL_MS) recentPlayBookkeeping.delete(k);
    }
  }
  return true;
}

// Memoized per request (lib/requestScope): config, rules and stats each resolved the token 2 to 5 times.
// The login a token belongs to, and which plugin it was minted for (lib/pluginClient).
const pluginLogin = scopedCache('pluginLogin', async (token: string) => {
  // By hash only: tokens are never stored in the clear (0138/0166).
  const hash = hashPluginToken(token);
  const direct = await db.query.users.findFirst({ where: eq(users.pluginTokenHash, hash) });
  // The older account token predates Reel: always the Anvil plugin's.
  if (direct) return (await pluginLoginBarred(direct)) ? undefined : { user: direct, client: 'anvil' as PluginClient };

  const link = await db.query.pluginLinks.findFirst({
    where: and(eq(pluginLinks.tokenHash, hash), isNull(pluginLinks.revokedAt)),
    columns: { id: true, userId: true, client: true },
  });
  if (!link) return undefined;
  const user = await db.query.users.findFirst({ where: eq(users.id, link.userId) });
  if (!user || (await pluginLoginBarred(user))) return undefined;
  touchPluginLink(link.id);
  return { user, client: readPluginClient(link.client) };
});

/**
 * The login behind a plugin token, when the token's plugin may use this route (lib/pluginClient): a
 * Reel token on an Anvil-only route, or an Anvil token on a Reel-only one, is no login at all.
 */
async function userByPluginToken(token: string, request: Request | null) {
  const login = await pluginLogin(token);
  return login && pluginClientAllowed(login.client, request) ? login.user : undefined;
}

/** Which plugin this request's token was minted for, or null with no valid token. Ignores the route's scope. */
export async function pluginTokenClient(request: Request): Promise<PluginClient | null> {
  const header = request.headers.get('Authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  return (await pluginLogin(token))?.client ?? null;
}

/**
 * The same two bans verifyUser enforces, for the plugin's door. Every plugin route resolves its
 * caller here, and nothing here asked — so a login barred (`users.banned`) or a person platform-banned
 * from /staff (`players.banned`) kept submitting, syncing and posting through the plugin as before;
 * the ban only ever reached the website. Lifting the ban lifts this too: the token is not revoked.
 */
async function pluginLoginBarred(user: { banned: boolean | number | null; playerId: number | null }): Promise<boolean> {
  if (user.banned) return true;
  if (user.playerId == null) return false;
  const person = await db.query.players.findFirst({ where: eq(players.id, user.playerId), columns: { banned: true } });
  return !!person?.banned;
}

/** When each sign-in's "last used" was last written, so a busy plugin writes it at most hourly. */
const linkTouchedAt = new Map<number, number>();
const LINK_TOUCH_EVERY_MS = 60 * 60 * 1000;

/**
 * Settings → Login & devices shows when each "Sign in with Discord" sign-in was last used. Every
 * plugin request resolves its token here, so the write is throttled per sign-in (in memory, then
 * once more in SQL so several app instances don't all write it). Fire-and-forget: never slows or
 * fails the request.
 */
function touchPluginLink(id: number, now = Date.now()): void {
  if (now - (linkTouchedAt.get(id) ?? 0) < LINK_TOUCH_EVERY_MS) return;
  linkTouchedAt.set(id, now);
  if (linkTouchedAt.size > 10_000) linkTouchedAt.clear();
  const stamp = new Date(now).toISOString();
  const cutoff = new Date(now - LINK_TOUCH_EVERY_MS).toISOString();
  db.update(pluginLinks)
    .set({ lastUsedAt: stamp })
    .where(and(eq(pluginLinks.id, id), or(isNull(pluginLinks.lastUsedAt), lt(pluginLinks.lastUsedAt, cutoff))))
    .catch(() => {});
}

/**
 * Revokes the ONE token it is given, so the plugin's Sign out can end that sign-in on the server
 * instead of only forgetting it locally. A token on a per-client link (`plugin_links`) is marked
 * revoked; the older account token (`users.pluginTokenHash`) is cleared. Other tokens the person
 * holds are untouched ("Revoke all" on the site is the sledgehammer). Returns whether anything was
 * revoked; an unknown token is simply not found, which is the same outcome as already signed out.
 */
export async function revokePluginToken(token: string): Promise<boolean> {
  const t = token.trim();
  if (!t) return false;
  const hash = hashPluginToken(t);
  const links = await db
    .update(pluginLinks)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(pluginLinks.tokenHash, hash), isNull(pluginLinks.revokedAt)))
    .returning({ id: pluginLinks.id });
  const direct = await db
    .update(users)
    .set({ pluginTokenHash: null })
    .where(eq(users.pluginTokenHash, hash))
    .returning({ id: users.id });
  return links.length + direct.length > 0;
}

export async function verifyPluginTokenUser(
  request: Request,
): Promise<{ userId: number } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const user = await userByPluginToken(token, request);
  if (user) return { userId: user.id };
  return null;
}

// Upgrade a clan_member to plugin-verified when authenticated plugin play confirms
// the caller is logged into that (RSN-matched) account. Only ever upgrades: it sets
// verifiedAt/method/provisional and captures the accountHash anchor, but never
// re-attributes the row to another user (the caller already owns it) and never
// downgrades. No-ops when the row is already fully verified, so the common request
// does zero extra writes. Best-effort — failures (e.g. an accountHash uniqueness
// collision) are swallowed so plugin auth is never blocked by verification.
async function ensurePluginVerifiedOnPlay(
  member: { id: number; verifiedAt: string | null; provisional: number | null; accountHash: string | null; verificationMethod: string | null },
  userId: number,
  accountHash: string | null,
  nowIso: string,
): Promise<void> {
  // A first-use claim IS a plugin play — playing again proves nothing new. It stays provisional until
  // staff confirm it on the review queue, or it would clear itself on the very next request.
  if (member.verificationMethod === 'plugin_first_use') return;
  const needsVerify = member.verifiedAt == null || member.provisional === 1;
  const needsHash = !!accountHash && !member.accountHash;
  if (!needsVerify && !needsHash) return;

  try {
    await updateAccountOfSeat(member.id, {
      verifiedAt: member.verifiedAt ?? nowIso,
      verificationMethod: 'plugin',
      provisional: 0,
      accountHash: member.accountHash ?? accountHash,
    });
    await db
      .update(clanMemberships)
      .set({ lastSeenInClan: nowIso })
      .where(eq(clanMemberships.id, member.id));

    // The character was only waiting on staff to vouch (asked, nothing proved): the plugin has now
    // proved it, so whatever was held for it completes, in every clan it holds a seat in.
    if (member.verifiedAt == null && member.verificationMethod === 'manual') {
      await completeHeldAfterPluginProof(member.id, userId).catch(() => {});
    }

    if (needsVerify) {
      db.insert(clanAuditLog)
        .values({
          clanMemberId: member.id,
          eventType: 'verified',
          newValue: JSON.stringify({
            method: 'plugin',
            via: 'play',
            accountHash: accountHash ?? member.accountHash ?? null,
          }),
          actorUserId: userId,
        })
        .catch(() => {});
    }
  } catch {
    // Verification is best-effort; a failure must not break the plugin request.
  }
}

/** The plugin proved a character that was waiting on a staff vouch: finish its held entries. */
async function completeHeldAfterPluginProof(seatId: number, userId: number): Promise<void> {
  const { completeHeldEntries, tellSeatOwner } = await import('@/lib/heldEntries');
  // clan-scope: global -- one account, every clan it holds a seat in: the proof is about the character.
  const seats = await db
    .select({ id: clanMemberships.id, clanId: clanMemberships.clanId })
    .from(clanMemberships)
    .where(
      and(
        eq(clanMemberships.accountId, db.select({ id: clanMemberships.accountId }).from(clanMemberships).where(eq(clanMemberships.id, seatId))),
        isNull(clanMemberships.leftAt),
      ),
    );
  for (const seat of seats) {
    const completed = await completeHeldEntries({ clanId: seat.clanId, seatId: seat.id, actorUserId: userId, by: 'plugin' });
    await tellSeatOwner({ clanId: seat.clanId, seatId: seat.id, outcome: 'plugin', completed });
  }
}

// Apply an in-game rename detected during plugin play: the caller's stable account hash matched a
// seat whose stored RSN differs from the name they're logged in as — proof it is the same character.
//
// Delegates to lib/characterRename, which ABSORBS a duplicate already holding the new name. That
// duplicate is the normal case, not an edge one: the in-game roster only carries names, so a sync
// that ran before this login seated the new name as a stranger. This used to see the clash and give
// up, leaving the real character on a dead name (stat tiles polling a 404) for the rest of the event.
// Best-effort: never blocks the plugin request.
async function applyRenameOnPlay(
  memberId: number,
  oldRsn: string,
  newRsnRaw: string,
  userId: number,
  nowIso: string,
  reportingHash: string | null,
): Promise<void> {
  try {
    if (normalizeRsn(oldRsn) === normalizeRsn(sanitizeRsn(newRsnRaw))) return;
    // clan-scope: global -- identity is global — one OSRS account is one account however many clans roster it.
    const member = await findRosterSeat(eq(clanRoster.id, memberId));
    if (!member) return;
    // Dynamic import: characterRename imports normalizeRsn/sanitizeRsn from this module. The hash
    // proves WHICH character; the name is still the client's word, so renameFromPlugin wants the
    // hiscores to agree and roster-split evidence before it absorbs anything.
    const { renameFromPlugin } = await import('@/lib/characterRename');
    await renameFromPlugin(member.accountId, newRsnRaw, {
      userId,
      reportingHash,
      clanId: member.clanId,
      note: 'Detected via plugin play (accountHash matched)',
    });
    await db.update(clanMemberships).set({ lastSeenInClan: nowIso }).where(eq(clanMemberships.id, memberId));
  } catch {
    // Best-effort — a failure must not break the plugin request. A rename request (Anvil staff)
    // remains the backstop.
  }
}

// On authenticated plugin play, AUTO-ADD the account the token's user is on — no manual "Add" step,
// so a member installs the plugin, plays, and their accounts just appear. It's opt-OUT: they Remove
// anything they don't want (an alt/mule), which drops it into a sticky "Ignored" list they can re-add
// from — and once ignored it won't auto-re-add.
//
// SECURITY: we never auto-claim an ESTABLISHED identity (a verified account or a real in-game roster
// member) that was matched only by its public, forgeable RSN — that would let anyone with a plugin
// token claim a verified member by typing their name (potential role/attribution takeover). Such a
// match falls back to an opt-in suggestion so the real owner links it with hash proof (or an admin
// does). Hash-matched established rows are already handled by maybeAutoClaimEstablishedOnPlay before
// this runs. Everything else — a brand-new account, or the user's own unverified ghost row — is safe
// to auto-link (it's their own authenticated play; the worst case is squatting a fresh name, which is
// reversible and already possible via the old play+Add path). Best-effort — never blocks plugin auth.
/**
 * May the caller AUTO-CLAIM this existing account row, or must they prove control first?
 *
 * One distinction the old code blurred, and the whole security model rests on it.
 *
 *   PROOF OF CONTROL is an account hash ALREADY ANCHORED to this row — `matchedByHash`. A modified
 *   RuneLite can put any 64-bit value on the wire (`client.getAccountHash()` is not authenticated),
 *   so a hash that matches nothing proves nothing, and a hash that is merely PRESENT must never lower
 *   the bar. A matching pre-existing hash is the practical continuity signal this flow accepts; a
 *   newly supplied value is not allowed to create that anchor and claim an established row at once.
 *
 *   A PUBLIC RSN is not proof. "The plugin said I'm playing as X" is a claim, and X's name is known
 *   to everyone. Auto-claiming an ESTABLISHED account on a name match is the hostile takeover this
 *   exists to stop: send a victim's RSN plus a random hash and the account was yours — demonstrated
 *   against a real roster member before this landed.
 *
 * So an established account — a real in-game roster member, a verified account, or one carrying a
 * pre-assigned role — auto-claims ONLY when matched by an anchored hash. Otherwise ownership needs
 * the XP-delta check or a moderator's approval. A bare unclaimed ghost (a guest artifact from a prior
 * ping, nobody's proven identity) still links freely: there is no victim and no identity to steal.
 *
 * The `!accountHash` waiver this replaces was itself the bug in the careful path — a non-matching
 * hash set `accountHash` truthy and skipped the guard, so sending a random hash *disabled* the very
 * check meant to stop the takeover.
 */
export function autoClaimAllowed(
  existing: { kind: string; verifiedAt: string | null; pendingRole: string | null },
  matchedByHash: boolean,
): boolean {
  if (matchedByHash) return true;
  const established =
    existing.kind === 'member' || existing.verifiedAt != null || !!existing.pendingRole;
  return !established;
}

/**
 * May somebody who knows only this character's NAME link it? Asked about every clan it has a live seat
 * in, not just the one the request names: pointing the plugin at another clan, or at none, must not
 * turn an established member into a "new" character. And nobody takes a character from a clan that
 * banned them. `firstUseAt` is the clan whose own first-use rule already said yes.
 */
export async function nameOnlyClaimRefused(
  account: { id: number; verifiedAt: string | null },
  playerId: number,
  clanId: number | null,
  firstUseAt: number | null = null,
): Promise<boolean> {
  if (account.verifiedAt != null) return true;
  if (clanId != null && (await isBannedFromClan(clanId, playerId))) return true;
  // clan-scope: global -- one character, every clan it is seated in.
  const seats = await db
    .select({ clanId: clanMemberships.clanId, kind: clanMemberships.kind, pendingRole: clanMemberships.pendingRole, leftAt: clanMemberships.leftAt })
    .from(clanMemberships)
    .where(and(eq(clanMemberships.accountId, account.id), clanSeat()));
  for (const seat of seats) {
    // A staff role waiting on a seat needs proof even after the seat ended: linking can reopen it.
    if (seat.pendingRole) return true;
    if (seat.leftAt) continue;
    if (seat.clanId !== firstUseAt && seat.kind === 'member') return true;
    if (await isBannedFromClan(seat.clanId, playerId)) return true;
  }
  return false;
}

/**
 * The owner of this character is playing, pointed at this clan. Make sure the clan can see that —
 * without this becoming a side door onto the roster.
 *
 * - A LIVE seat is stamped and left alone — a member stays a member, and a guest stays a guest.
 * - A DEPARTED seat comes back as a guest rather than as whatever it was (the in-game roster dropped
 *   them, so member is exactly what they are not) — and only when the person is not BANNED from the
 *   clan. A ban empties a person's seats; reviving one because they logged in would undo it. And
 *   only where the clan keeps its leavers as guests (lib/guestRules); otherwise staff decide.
 * - NO seat: only in the person's HOME clan, i.e. where they already hold a live member seat on
 *   another character — their alts do turn up there. Even then it goes through `admit()`, the one
 *   door onto a roster, so the clan's guest policy and bans apply; under `approval` nothing is filed
 *   from a background play (no request spam) and the alt simply is not seated. In a clan where the
 *   person is only a guest, or not seated at all, a play never seats another character. That used
 *   to happen via findOrCreateSeat directly, bypassing policy and bans for whatever clan the plugin
 *   resolved.
 *
 * `source: 'admin'` and `source: 'manual'` seats are left alone entirely, in both directions. An
 * admin placed that seat by hand, including the decision to end it, and `manual` is the mark a
 * person leaves when they take themselves off a roster (lib/leaveClan). A plugin ping is not an
 * argument against either decision — re-adding a seat somebody deliberately ended, because they
 * logged in, is exactly the powerlessness that control was added to fix.
 */
/** How stale `last_seen_in_clan` may get before a plugin play restamps it. */
export const LAST_SEEN_REFRESH_MS = 15 * 60_000;

async function seatOwnedCharacterAsGuest(
  clanId: number,
  accountId: number,
  playerId: number,
  nowIso: string,
): Promise<void> {
  const [seat] = await db
    .select({
      id: clanMemberships.id,
      kind: clanMemberships.kind,
      leftAt: clanMemberships.leftAt,
      source: clanMemberships.source,
      lastSeenInClan: clanMemberships.lastSeenInClan,
    })
    .from(clanMemberships)
    // The account's clan seat; an event player's seat is never revived or restamped as one.
    .where(and(eq(clanMemberships.clanId, clanId), eq(clanMemberships.accountId, accountId), clanSeat()))
    .limit(1);

  if (!seat) {
    // Home clan only: a live MEMBER seat on another of this person's characters.
    const [home] = await db
      .select({ id: clanMemberships.id })
      .from(clanMemberships)
      .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
      .where(
        and(
          eq(clanMemberships.clanId, clanId),
          eq(accounts.playerId, playerId),
          eq(clanMemberships.kind, 'member'),
          isNull(clanMemberships.leftAt),
        ),
      )
      .limit(1);
    if (!home) return;
    const admission = await admit({ clanId, accountId, source: 'plugin', fileRequest: false });
    if (admission.outcome === 'seated') {
      await db.update(clanMemberships).set({ lastSeenInClan: nowIso }).where(eq(clanMemberships.id, admission.seatId));
    }
    return;
  }
  if (seat.source === 'admin' || seat.source === 'manual') return;
  if (seat.leftAt == null) {
    // "Last seen" is a date on a profile, refreshed hourly by roster sync — restamping it on every
    // play (about once a minute per character) was over a million writes that moved nothing a person
    // reads. Within LAST_SEEN_REFRESH_MS of the last stamp, leave it.
    if (!lastSeenIsFresh(seat.lastSeenInClan, nowIso, LAST_SEEN_REFRESH_MS)) {
      await db.update(clanMemberships).set({ lastSeenInClan: nowIso }).where(eq(clanMemberships.id, seat.id));
    }
    return;
  }
  if (await isBannedFromClan(clanId, playerId)) return;
  // Only a clan that keeps its leavers as guests (lib/guestRules LeaverPolicy 'guest'). Under 'ask'
  // the seat is waiting for staff under "Left in game", and a login must not answer for them; under
  // 'remove' it stays gone.
  if (!revivesOnPlay(parseLeaverPolicy(await getSetting(clanId, LEAVER_KEY)))) return;
  await db
    .update(clanMemberships)
    .set({ kind: 'guest', leftAt: null, lastSeenInClan: nowIso })
    .where(eq(clanMemberships.id, seat.id));
}

/** Unconfirmed first-use claims one person may hold at once (see autoLinkOrSuggestOnPlay). */
const MAX_PROVISIONAL_FIRST_USE = 2;

/** How many accounts this login's person holds on a first-use claim nobody has confirmed yet. */
async function provisionalFirstUseClaims(userId: number): Promise<number> {
  const person = await personOf(userId);
  if (person == null) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(accounts)
    .where(
      and(
        eq(accounts.playerId, person),
        eq(accounts.verificationMethod, 'plugin_first_use'),
        eq(accounts.provisional, 1),
      ),
    );
  return row?.n ?? 0;
}

/**
 * This account's open event-player seat in this clan, if any (lib/eventPlayers). A claim made while
 * playing or adding a character must not mint a guest seat from it — an event seat is not membership.
 */
async function openEventSeat(clanId: number, accountId: number): Promise<number | null> {
  // clan-scope: this clan -- one account's event seats here.
  const [row] = await db
    .select({ id: clanMemberships.id })
    .from(clanMemberships)
    .where(
      and(
        eq(clanMemberships.clanId, clanId),
        eq(clanMemberships.accountId, accountId),
        eq(clanMemberships.kind, 'event'),
        isNull(clanMemberships.leftAt),
      ),
    )
    .orderBy(desc(clanMemberships.joinedAt))
    .limit(1);
  return row?.id ?? null;
}

async function autoLinkOrSuggestOnPlay(
  clanId: number,
  userId: number,
  rsn: string,
  normalizedRsn: string,
  accountHash: string | null,
  nowIso: string,
): Promise<void> {
  try {
    // OWNERSHIP IS GLOBAL, THE SEAT IS NOT — two questions, and this asked one query for both.
    //
    // "Has anybody claimed this character?" is about the ACCOUNT, which is one row platform-wide.
    // Asking a roster instead would miss an owner who plays for another clan, and the create branch
    // below would then take their account.
    const ownedAccount = accountHash
      ? await db.query.accounts.findFirst({ where: eq(accounts.accountHash, accountHash) })
      : null;
    let ownedByRsn =
      ownedAccount ?? (await db.query.accounts.findFirst({ where: eq(accounts.rsnNormalized, normalizedRsn) }));

    // A RENAME BEFORE THE HASH WAS EVER SEEN. Nobody's account carries this hash and the caller does
    // not own this name — but they may own the character under its OLD name (linked by the XP check
    // or a mod vouch, so never hash-anchored). Rename that one rather than minting a second account
    // for the same character; the hash is anchored on it by the play that follows
    // (ensurePluginVerifiedOnPlay). See lib/characterRename hashlessRenameCandidate for the evidence.
    if (!ownedAccount && accountHash && !(ownedByRsn?.claimedAt != null)) {
      const me = await personOf(userId);
      if (me != null) {
        const { hashlessRenameCandidate, renameFromPlugin } = await import('@/lib/characterRename');
        const candidate = await hashlessRenameCandidate(me, normalizedRsn);
        if (candidate != null) {
          // Same guards as a hash-proven rename: hiscores must agree, absorbing needs split evidence
          // and never takes an account anchored to a different hash than this play's.
          const done = await renameFromPlugin(candidate, rsn, {
            userId,
            reportingHash: accountHash,
            clanId,
            note: 'Old name gone from the hiscores; the owner’s plugin is playing the new one',
          });
          if (done) {
            ownedByRsn = await db.query.accounts.findFirst({ where: eq(accounts.id, candidate) });
          }
        }
      }
    }

    // Owned already — theirs (linked) or someone else's (not ours to touch). Nothing to CLAIM here.
    // Claimed, not "has a person": every account has a person, so player_id says nothing about
    // whether anyone has claimed it, and testing it here stopped this path linking anything at all.
    //
    // But an owned character is still being PLAYED, at a clan this token names, and that used to
    // mean nothing at all: the function returned, so somebody the in-game roster had dropped stayed
    // marked as gone while they played every day with the plugin pointed here. They disappeared from
    // the clan's surfaces and the clan had no way to tell they were still around.
    //
    // Seating them as a guest is the honest record of what just happened. Only for the owner — a
    // character somebody else claimed is not this login's to seat anywhere — never as a member,
    // which stays the in-game roster's word, and never past a ban or the clan's guest policy. A new
    // seat only in their home clan. See seatOwnedCharacterAsGuest.
    if (ownedByRsn?.claimedAt != null) {
      const mine = await personOf(userId);
      if (mine != null && ownedByRsn.playerId === mine) {
        await seatOwnedCharacterAsGuest(clanId, ownedByRsn.id, mine, nowIso);
      }
      // SOMEBODY ELSE'S: nothing to do here. The sighting (who else's plugin played it) is recorded
      // before clan resolution, in rememberPluginObservation, so a login with no clan is seen too.
      return;
    }

    // "Do they already have a seat HERE?" is about this clan, and only this clan. Unscoped, the
    // branch below reached whatever seat it found: someone playing with their plugin pointed at clan
    // A, who had a departed seat in clan B, had B's seat REVIVED (leftAt back to null), stamped as
    // seen and written into B's audit log — while clan A, the one they were actually playing for,
    // got no seat at all. The `clanId` parameter was passed in and then used by only one branch,
    // which is the tell.
    // Clan seats only: an event player's seat is never claimed through, revived or treated as "the" seat.
    const byHash = accountHash
      ? (await findRosterSeat(and(eq(clanRoster.clanId, clanId), eq(clanRoster.accountHash, accountHash), rosterClanSeat()))) ?? null
      : null;
    const byRsn =
      (await findRosterSeat(and(eq(clanRoster.clanId, clanId), eq(clanRoster.rsnNormalized, normalizedRsn), rosterClanSeat()))) ?? null;
    const existing = byHash ?? byRsn;

    // THE GATE. Established rows (member / verified / role-carrying) need proof of control — an
    // anchored hash — and a public RSN is not it. This was `existing?.pendingRole && !byHash`, which
    // guarded only role rows; every other established member auto-linked on a name, which is exactly
    // the takeover. When refused, the character becomes an opt-in SUGGESTION in the caller's own
    // inbox, from where "Add" runs claimAccountForUser — which applies the same gate and routes them
    // to the XP-delta check. The real owner clears it; an attacker's suggestion clears nothing.
    // TRUST ON FIRST PLUGIN USE. A member nobody has ever linked — no hash on the account, no
    // verification, no role waiting — is claimed by the first Discord login whose plugin plays it.
    // That includes both sources which can authoritatively create a MEMBER seat: an in-game roster
    // sync and a staff member adding the RSN by hand. Excluding `admin` here left the exact common
    // onboarding order broken: staff add the player, the player signs in with Discord and RuneLite,
    // and the two records never meet. It is the same provisional, reviewable claim either way.
    // Weaker than proof (someone who knows the RSN and holds a token could get there first), so it
    // lands PROVISIONAL on the staff review queue as "this Discord ↔ this RSN": usable at once,
    // confirmed or rejected by a mod afterwards. The hash from this play is anchored, so from here
    // on only that client matches. A role-carrying row stays gated — a takeover there is a promotion.
    //
    // CAPPED PER PERSON. Rosters are visible, so one token could walk a whole clan's list of unlinked
    // members and squat every one, each anchored to a hash of its choosing — locking the real owners
    // out until staff noticed. A real person plays a main and an alt or two; past
    // MAX_PROVISIONAL_FIRST_USE unconfirmed claims, the next one is a suggestion like any other.
    const firstUse =
      !!existing &&
      !byHash &&
      !!accountHash &&
      existing.kind === 'member' &&
      (existing.source === 'roster' || existing.source === 'admin') &&
      existing.leftAt == null &&
      existing.accountHash == null &&
      existing.verifiedAt == null &&
      !existing.pendingRole &&
      (await provisionalFirstUseClaims(userId)) < MAX_PROVISIONAL_FIRST_USE;
    // `ownedAccount` is the hash match, wherever the character is seated: that is proof. Without it, the
    // same question goes to every other clan it is in.
    // A hash that belongs to a different character than the seat the name found proves nothing about it.
    if (ownedAccount && existing && existing.accountId !== ownedAccount.id) return;
    const byName = ownedAccount ? null : ownedByRsn;
    const refusedElsewhere =
      !!byName && (await nameOnlyClaimRefused(byName, await personOfOrCreate(userId), clanId, firstUse ? clanId : null));
    if (refusedElsewhere || (existing && !firstUse && !autoClaimAllowed(existing, !!byHash))) {
      const suggestion = await db.query.detectedAccounts.findFirst({
        where: and(eq(detectedAccounts.userId, userId), eq(detectedAccounts.rsnNormalized, normalizedRsn)),
      });
      if (suggestion) {
        await db
          .update(detectedAccounts)
          .set({ lastSeenAt: nowIso, rsn, accountHash: accountHash ?? suggestion.accountHash })
          .where(eq(detectedAccounts.id, suggestion.id));
      } else {
        await db.insert(detectedAccounts).values({
          userId, rsn, rsnNormalized: normalizedRsn, accountHash: accountHash ?? null,
          status: 'pending', detectedAt: nowIso, lastSeenAt: nowIso,
        });
      }
      return;
    }

    // Honour a prior Remove/Ignore: don't auto-re-add an account the user chose to hide.
    const ignored = await db.query.detectedAccounts.findFirst({
      where: and(
        eq(detectedAccounts.userId, userId),
        eq(detectedAccounts.rsnNormalized, normalizedRsn),
        inArray(detectedAccounts.status, [...IGNORED_STATUSES]),
      ),
    });
    if (ignored) {
      await db.update(detectedAccounts).set({ lastSeenAt: nowIso, rsn }).where(eq(detectedAccounts.id, ignored.id));
      return;
    }

    // Safe to auto-link: a brand-new account, the user's own unverified ghost, or a hash match.
    let clanMemberId: number;
    if (existing) {
      const claimant = await personOfOrCreate(userId);
      // Without a hash match this is a claim on a NAME — first use of a roster member, or an unclaimed
      // ghost (which includes a character somebody just let go of). Either way it lands provisional
      // and reviewable; only a matched hash claims outright.
      const weak = firstUse || !byHash;
      const claim = await claimAccountForPerson({
        playerId: claimant,
        rsn,
        rsnNormalized: normalizedRsn,
        accountHash,
        // plugin_first_use whenever weak: ensurePluginVerifiedOnPlay skips that method, so a later
        // play can't quietly promote a name-only claim to verified by anchoring whatever hash it sends.
        method: weak ? 'plugin_first_use' : 'plugin',
        provisional: weak,
        actorUserId: userId,
      });
      if (!claim.ok) return;
      // Linking says whose character it is; a place staff ended (or a ban) is not undone by it.
      const leftAt = await leftAtOnClaim(existing, claimant, nowIso);
      await db
        .update(clanMemberships)
        .set({
          // A roster seat stays the roster's: claiming the account says who owns it, not how they
          // came to be in the clan.
          source: leftAt || existing.source === 'admin' || existing.source === 'roster' ? existing.source : 'application',
          leftAt,
          lastSeenInClan: nowIso,
        })
        .where(eq(clanMemberships.id, existing.id));
      clanMemberId = existing.id;
    } else {
      const claimant = await personOfOrCreate(userId);
      // A character nobody has ever seen links to whoever's plugin played it first — which, on a
      // shared RuneLite, is the token's owner and not necessarily the person playing. So it lands
      // PROVISIONAL, like a first-use roster claim: fully usable, on the staff review queue as
      // "this Discord ↔ this RSN", and undone in one click by the plugin's "Not my account".
      const claim = await claimAccountForPerson({
        playerId: claimant,
        rsn,
        rsnNormalized: normalizedRsn,
        accountHash,
        method: 'plugin_first_use',
        provisional: true,
        actorUserId: userId,
      });
      if (!claim.ok) return;
      // The character is theirs; a clan they are banned from gives it no seat.
      if (await isBannedFromClan(clanId, claimant)) return;
      // An event player playing their event: the claim stands, but no guest seat is minted from it.
      const eventSeat = await openEventSeat(clanId, claim.accountId);
      if (eventSeat != null) {
        clanMemberId = eventSeat;
      } else {
        // Guest: verification proves ownership of the account, not membership of the clan. Only the
        // in-game roster sync promotes a seat to 'member'.
        clanMemberId = await findOrCreateSeat(clanId, claim.accountId, { kind: 'guest' });
        await db
          .update(clanMemberships)
          .set({ lastSeenInClan: nowIso })
          .where(eq(clanMemberships.id, clanMemberId));
      }
    }
    db.insert(clanAuditLog)
      .values({
        clanMemberId,
        eventType: 'claimed',
        newValue: JSON.stringify({ userId, via: 'plugin-play-autolink', method: firstUse ? 'plugin_first_use' : 'plugin' }),
        actorUserId: userId,
      })
      .catch(() => {});
    // Character now has an owner: adopt its guest sign-ups.
    await onCharacterLinked(clanMemberId, userId);
  } catch {
    // Best-effort — a failure must not break plugin auth.
  }
}

/**
 * Remember an account reported by a valid token even when the token cannot resolve a clan yet.
 *
 * This is the roster-first/Discord-later bootstrap: on the canonical apex, clan resolution normally
 * follows the person's owned seats. Before their first proof the seat still belongs to a placeholder,
 * so returning early there used to mean the profile never even showed what the plugin had seen.
 * Recording the suggestion is global and grants nothing; established rows still go through XP or a
 * moderator, exactly as the takeover gate requires.
 */
async function rememberPluginObservation(
  userId: number,
  rsn: string,
  rsnNormalized: string,
  accountHash: string | null,
  nowIso: string,
): Promise<void> {
  const account = accountHash
    ? await db.query.accounts.findFirst({ where: eq(accounts.accountHash, accountHash) })
    : null;
  const byRsn = account ?? (await db.query.accounts.findFirst({ where: eq(accounts.rsnNormalized, rsnNormalized) }));
  if (!byRsn) return;
  if (byRsn.claimedAt != null) {
    await noteForeignPlay(byRsn, userId, accountHash, nowIso);
    return;
  }
  // Brand-new/seatless accounts are handled by the normal clan-aware auto-link below. This early
  // breadcrumb exists for an established identity that is what prevents clan resolution itself.
  // clan-scope: global -- this is asking whether the account is established on any roster; the
  // observation grants no seat and the later proof preserves whichever memberships already exist.
  const establishedSeat = await findRosterSeat(eq(clanRoster.accountId, byRsn.id));
  if (!establishedSeat && byRsn.verifiedAt == null) return;

  // A new, unanchored hash is attacker-controlled. Keep it only when it already identifies this row;
  // the observation remains useful by RSN without poisoning the account's eventual stable anchor.
  const anchoredHash = accountHash && byRsn.accountHash === accountHash ? accountHash : null;
  const suggestion = await db.query.detectedAccounts.findFirst({
    where: and(eq(detectedAccounts.userId, userId), eq(detectedAccounts.rsnNormalized, rsnNormalized)),
  });
  if (suggestion) {
    await db
      .update(detectedAccounts)
      // Status untouched: a DISMISSED suggestion is a decision — the player's Ignore, or staff
      // rejecting their claim — and resetting it to pending on every play undid both.
      .set({ rsn, lastSeenAt: nowIso, accountHash: anchoredHash ?? suggestion.accountHash })
      .where(eq(detectedAccounts.id, suggestion.id));
    return;
  }
  await db.insert(detectedAccounts).values({
    userId,
    rsn,
    rsnNormalized,
    accountHash: anchoredHash,
    status: 'pending',
    detectedAt: nowIso,
    lastSeenAt: nowIso,
  });
}

/**
 * A claimed character played through a login whose person doesn't own it — siblings on one RuneLite,
 * a friend at this PC, a booster, or a wrong link. Ownership stays put and nothing is sent for it
 * (lib/pluginForeign); the sighting is what the owner's settings and the event fair-play check read
 * (lib/accountSightings, lib/footprintCheck).
 *
 * ONLY when the play's hash equals the one anchored on the account. Both of those surfaces name or
 * flag somebody, and a name is free: on a bare RSN (or a made-up hash for an account with none on
 * record) anyone could pin a stranger's character on somebody else. The anchored hash is not public.
 */
async function noteForeignPlay(
  account: { id: number; playerId: number | null; accountHash: string | null },
  userId: number,
  accountHash: string | null,
  nowIso: string,
): Promise<void> {
  if (!accountHash || !account.accountHash || account.accountHash !== accountHash) return;
  const me = await personOf(userId);
  if (me != null && account.playerId === me) return;
  await recordForeignSighting(account.id, userId, true, nowIso);
}

/**
 * Link a character to the person whose plugin played it, when no clan is involved at all.
 *
 * The clanless half of autoLinkOrSuggestOnPlay's "brand-new account" branch, and only that half: a
 * character with any history — claimed by anyone, ever seated on a roster, verified, or anchored to
 * a different hash — is left to rememberPluginObservation's suggestion and the proof step. A prior
 * Ignore / "Not my account" is honoured. Provisional, exactly like the clan path: usable at once,
 * undone by "Not my account", and the hash from this play anchors it to this client from here on.
 */
async function linkClanlessCharacterOnPlay(
  userId: number,
  rsn: string,
  rsnNormalized: string,
  accountHash: string,
): Promise<void> {
  const byHash = await db.query.accounts.findFirst({ where: eq(accounts.accountHash, accountHash) });
  const existing = byHash ?? (await db.query.accounts.findFirst({ where: eq(accounts.rsnNormalized, rsnNormalized) }));
  if (existing) {
    // THEIR OWN character, linked earlier by the XP check (and still flagged for a look): the plugin
    // reporting it while they are signed in is the stronger proof, exactly as it is for a character
    // seated in a clan (ensurePluginVerifiedOnPlay). Same row, upgraded; never another person's, and
    // never one anchored to a different client.
    if (
      existing.claimedAt != null &&
      existing.verifiedAt != null &&
      existing.provisional === 1 &&
      existing.verificationMethod === 'stat_delta' &&
      (existing.accountHash == null || existing.accountHash === accountHash) &&
      existing.playerId === (await personOf(userId))
    ) {
      await db
        .update(accounts)
        .set({ verificationMethod: 'plugin', provisional: 0, accountHash: existing.accountHash ?? accountHash })
        .where(eq(accounts.id, existing.id));
      return;
    }
    if (existing.claimedAt != null || existing.verifiedAt != null) return;
    if (existing.accountHash != null && existing.accountHash !== accountHash) return;
    // clan-scope: global -- asking whether this character has ANY roster history, which is what makes it established.
    if (await findRosterSeat(eq(clanRoster.accountId, existing.id))) return;
  }
  const ignored = await db.query.detectedAccounts.findFirst({
    where: and(
      eq(detectedAccounts.userId, userId),
      eq(detectedAccounts.rsnNormalized, rsnNormalized),
      inArray(detectedAccounts.status, [...IGNORED_STATUSES]),
    ),
  });
  if (ignored) return;
  const claimant = await personOfOrCreate(userId);
  await claimAccountForPerson({
    playerId: claimant,
    rsn,
    rsnNormalized,
    accountHash,
    method: 'plugin_first_use',
    provisional: true,
    actorUserId: userId,
  });
}

// Re-attach an established account whose play matches its PRE-EXISTING continuity anchor. We match
// ONLY by the account hash already anchored on the row — never by RSN. A display name is public and the
// X-Account-Hash header is attacker-controllable from a modified client, so an RSN match is not proof
// of control; auto-claiming on it would let anyone with a plugin token forge `currentRsn = <victim>`
// and steal any unowned verified/roster account (incl. one carrying a pendingRole). Matching on an
// already-anchored hash is safe: an attacker can't produce a hash that's already stored against a
// specific row unless they actually control that account.
//
// This covers the legitimate re-link case (e.g. an account whose verification was revoked kept its
// hash, or a split left an unowned row that still carries the real hash). Accounts with NO anchored
// hash — a manually-verified member who never played — are intentionally left to the opt-in
// detected-accounts "Add" flow, whose suggestion is generated from the user's OWN real play and is
// therefore trustworthy. Audit-logged and admin-reversible. Best-effort: never blocks plugin auth.
async function maybeAutoClaimEstablishedOnPlay(
  userId: number,
  accountHash: string,
): Promise<void> {
  try {
    // clan-scope: global -- identity is global — one OSRS account is one account however many clans roster it.
    // A clan seat first: an event player's seat (kind 'event') found first would hide a member seat.
    const existing =
      (await findRosterSeat(and(eq(clanRoster.accountHash, accountHash), rosterClanSeat()))) ??
      (await findRosterSeat(eq(clanRoster.accountHash, accountHash)));
    if (!existing) return; // no row anchored to this hash — opt-in flow handles the rest
    if (existing.claimedAt != null) return; // already claimed (theirs or someone else's) — never steal
    // Only an ESTABLISHED identity auto-links: a verified account, or a real in-game roster member.
    if (existing.verifiedAt == null && existing.kind !== 'member') return;
    // This login said it isn't theirs — the plugin's "Not my account", or Remove on the profile.
    // Without this, the hash path re-claimed a released character on the very next request.
    const ignored = await db.query.detectedAccounts.findFirst({
      where: and(
        eq(detectedAccounts.userId, userId),
        eq(detectedAccounts.rsnNormalized, existing.rsnNormalized),
        inArray(detectedAccounts.status, [...IGNORED_STATUSES]),
      ),
      columns: { id: true },
    });
    if (ignored) return;

    const claimant = await personOfOrCreate(userId);
    const claim = await claimAccountForPerson({
      playerId: claimant,
      rsn: existing.rsn,
      rsnNormalized: existing.rsnNormalized,
      accountHash,
      method: 'plugin',
      actorUserId: userId,
    });
    if (!claim.ok) return;

    db.insert(clanAuditLog)
      .values({
        clanMemberId: existing.id,
        eventType: 'claimed',
        // hadHash, not the hash itself. The account hash is the credential the whole takeover fix
        // treats as proof; writing it here put it in plaintext in an audit trail the /staff feed
        // surfaces, so a platform operator could read one and replay it. The boolean keeps the
        // "was there hash proof" signal without persisting the secret.
        newValue: JSON.stringify({ userId, via: 'plugin-play', method: 'plugin', hadHash: !!accountHash }),
        actorUserId: userId,
      })
      .catch(() => {});
    // Character now has an owner: adopt its guest sign-ups.
    await onCharacterLinked(existing.id, userId);
  } catch {
    // Best-effort — a failure must not break plugin auth.
  }
}

// Attribute a RuneScape account to a user — the explicit opt-in "Add" action behind a
// detected-accounts suggestion (or any server-side claim). Mirrors /api/plugin/link:
// match an existing clan_member by accountHash (strongest, survives renames) then by
// rsnNormalized (ghosts / roster rows):
//   • already owned by this user → no-op success (idempotent);
//   • owned by a different user  → refused (never steals);
//   • unowned ghost              → claim it (userId) + plugin-verify;
//   • no row at all              → create one, owned + plugin-verified.
// The first account a user attributes becomes their primary. Returns the outcome so the
// caller can surface a 409 on a cross-user conflict.
export async function claimAccountForUser(
  clanId: number | null,
  userId: number,
  rsn: string,
  normalizedRsn: string,
  accountHash: string | null,
): Promise<{ ok: true; clanMemberId: number | null } | { ok: false; reason: 'owned-by-other' | 'needs-verification' }> {
  const nowIso = new Date().toISOString();

  // Match by account hash first — the strong, rename-proof continuity signal. The RSN lookup only
  // tells us whether a row already exists; on its own it proves nothing about who controls it.
  // Clan seats first: the gate reads `kind`, and an event player's seat (kind 'event') found ahead of
  // a member seat elsewhere would read as unestablished. An event seat still counts as a row.
  const byHash = accountHash
    // clan-scope: global -- identity is global — one OSRS account is one account however many clans roster it.
    ? (await findRosterSeat(and(eq(clanRoster.accountHash, accountHash), rosterClanSeat()))) ??
      (await findRosterSeat(eq(clanRoster.accountHash, accountHash))) ??
      null
    : null;
  const byRsn =
    // clan-scope: global -- identity is global — one OSRS account is one account however many clans roster it.
    (await findRosterSeat(and(eq(clanRoster.rsnNormalized, normalizedRsn), rosterClanSeat()))) ??
    (await findRosterSeat(eq(clanRoster.rsnNormalized, normalizedRsn))) ??
    null;
  const existing = byHash ?? byRsn;
  const claimant = await personOfOrCreate(userId);
  const alreadyOurs = existing?.claimedAt != null && existing.playerId === claimant;

  if (existing?.claimedAt != null) {
    if (!alreadyOurs) return { ok: false, reason: 'owned-by-other' };
  }

  // THE GATE, one condition for every established row (see autoClaimAllowed).
  //
  // This used to be two checks, and the second carried the bug: `!byHash && !accountHash && …`. A
  // present-but-non-matching hash made `!accountHash` false and skipped it, so an attacker who sent a
  // RANDOM hash alongside a victim's RSN waived the very guard meant to stop them. Proof is an
  // ANCHORED hash (`byHash`), never the mere presence of one. A hash-anchored match still one-clicks;
  // everything established-but-unproven goes to the XP-delta / link-code check.
  if (existing && !alreadyOurs && !autoClaimAllowed(existing, !!byHash)) {
    return { ok: false, reason: 'needs-verification' };
  }
  // The row above is one of its seats; a name alone has to pass in every clan it is in.
  if (existing && !alreadyOurs && !byHash && (await nameOnlyClaimRefused({ id: existing.accountId, verifiedAt: existing.verifiedAt }, claimant, clanId))) {
    return { ok: false, reason: 'needs-verification' };
  }

  // Every proven ownership change goes through the same transaction. Besides setting the account,
  // it folds the placeholder person a roster import minted before this Discord login existed.
  // An already-owned row needs no claim at all. In particular, an RSN-only request must not upgrade
  // a provisional XP/manual link to `plugin` verification merely because the owner clicked Add.
  let accountId: number;
  if (alreadyOurs && existing) {
    accountId = existing.accountId;
  } else {
    const claim = await claimAccountForPerson({
      playerId: claimant,
      rsn,
      rsnNormalized: normalizedRsn,
      accountHash,
      method: 'plugin',
      actorUserId: userId,
    });
    if (!claim.ok) return { ok: false, reason: 'owned-by-other' };
    accountId = claim.accountId;
  }

  // The apex names no clan. Ownership is still complete there; a roster seat is a separate grant
  // and must not be guessed from whichever clan happened to contain the RSN first.
  if (clanId == null) return { ok: true, clanMemberId: null };

  // Ownership is global; the seat is local. A global RSN/hash lookup may have found the account on
  // another clan's roster, so resolve or create the seat in the clan this action actually names.
  // The account's clan seat here; an event player's seat is never revived or relabelled as one.
  const seatHere = await findRosterSeat(
    and(eq(clanRoster.clanId, clanId), eq(clanRoster.accountId, accountId), rosterClanSeat()),
  );
  // Only an event player here: ownership is complete, but the claim mints no guest seat from it.
  const eventSeatOnly = seatHere ? null : await openEventSeat(clanId, accountId);
  let clanMemberId: number;
  if (eventSeatOnly != null) {
    clanMemberId = eventSeatOnly;
  } else if (seatHere) {
    const leftAt = await leftAtOnClaim(seatHere, claimant, nowIso);
    await db
      .update(clanMemberships)
      .set({
        source: leftAt || seatHere.source === 'admin' ? seatHere.source : 'application',
        // A previously-left ghost that's now linking is treated as returned; a seat ended on
        // purpose, or a ban, stays ended (a decision we don't override).
        leftAt,
        lastSeenInClan: nowIso,
      })
      .where(eq(clanMemberships.id, seatHere.id));
    clanMemberId = seatHere.id;
  } else if (await isBannedFromClan(clanId, claimant)) {
    // The character is theirs; the clan they are banned from gives it no seat.
    return { ok: true, clanMemberId: null };
  } else {
    // Verification proves account ownership, not clan membership. Seated as a guest; only the
    // in-game roster sync promotes a seat to 'member'.
    clanMemberId = await findOrCreateSeat(clanId, accountId, { kind: 'guest' });
    await db
      .update(clanMemberships)
      .set({ lastSeenInClan: nowIso })
      .where(eq(clanMemberships.id, clanMemberId));
  }

  db.insert(clanAuditLog)
    .values({
      clanMemberId,
      eventType: 'claimed',
      newValue: JSON.stringify({ userId, via: 'opt-in', method: 'plugin', hadHash: !!accountHash, rsn }),
      actorUserId: userId,
    })
    .catch(() => {});

  // First account a user attributes becomes their primary.
  //
  // ANYWHERE on purpose: `isPrimary` lives on the account, which is global, so "do they already have
  // a primary" is a question about the person and not about this clan. Scoping it would hand someone
  // a second primary the moment they joined a second clan.
  // clan-scope: global -- identity is global — one OSRS account is one account however many clans roster it.
  const owned = await findRosterSeats(and(await seatsOwnedByAnywhere(userId), isNull(clanRoster.leftAt)));
  if (owned.length > 0 && !owned.some((a) => a.isPrimary === 1)) {
    // KEYED ON THE ACCOUNT, not the seat. This was `.where(eq(clanMemberships.id, clanMemberId))` —
    // an UPDATE on `accounts` keyed on a column of `clan_memberships`, which Postgres rejects
    // outright ("missing FROM-clause entry"). Same bug, same table, as the one in accountClaim.ts:
    // it threw on exactly the case its own condition selects — a user's FIRST attributed account.
    // clan-scope: global -- identity is global — one OSRS account is one account however many clans roster it.
    const seat = await findRosterSeat(eq(clanRoster.id, clanMemberId));
    if (seat) await db.update(accounts).set({ isPrimary: 1 }).where(eq(accounts.id, seat.accountId));
  }

  // Now that the account is attributed to a Discord-authenticated user, apply any
  // pre-assigned pending role and sync Discord roles. Both fire-and-forget; the dynamic
  // import on discord-roles avoids a static import cycle (it imports normalizeRsn here).
  // Not for an event player's seat: it carries no clan role and no Discord roles.
  if (eventSeatOnly == null) {
    applyPendingRole(clanMemberId, userId, 'plugin').catch(() => {});
    import('@/lib/discord-roles')
      .then((m) => m.syncRolesForClanMemberFireAndForget(clanMemberId))
      .catch(() => {});
  }
  // Character now has an owner: adopt its guest sign-ups.
  onCharacterLinked(clanMemberId, userId).catch(() => {});

  return { ok: true, clanMemberId };
}

/**
 * The character the Jagex Launcher says is about to log in, sent by the plugin at the login screen.
 *
 * Separate from X-RSN on purpose. X-RSN is a played name, and a played name claims, links, renames and
 * verifies (resolvePluginMember). This one is a guess from the launcher with no account hash behind it,
 * so it may only choose which of the person's OWN characters a read is about — the panel warms up for
 * the right one before Play, and the real login takes over.
 */
export const RSN_HINT_HEADER = 'X-RSN-Hint';

/** True when the request names a character only by the launcher hint, never by a played RSN. */
export function pluginRsnHintOnly(request: Request): boolean {
  return !request.headers.get('X-RSN')?.trim() && !!request.headers.get(RSN_HINT_HEADER)?.trim();
}

/**
 * The participant rows a plugin request may act on: any seat THIS CHARACTER holds (its own clan's
 * roster and, on a co-hosted board, the host's), on a board the connected clan hosts or co-hosts.
 * See verifyPluginToken for why both halves are needed. Every plugin route that looks up "my
 * active event row" goes through this, so a co-host's members resolve exactly as far as config does.
 *
 * `lab: false` leaves out the character's tile-lab board (lib/lab). The plugin's own pick wants it —
 * the lab board is what its panel shows and its submissions credit — but a route that files a REAL
 * push on one board it picks itself (stats, moments) must not: the lab board would win that pick on
 * its fresh start, and the push would be stamped with the lab board instead of the real one. Those
 * routes apply the push to the lab board separately (lib/lab labDivert).
 */
export async function pluginParticipantScope(
  member: { clanMemberId: number; accountId: number; clanId: number },
  // `lab: false` leaves tile-lab boards out, `practice: false` practice boards (lib/practice): the
  // routes that stamp ONE board on something real (a moment, a milestone) must never pick either.
  opts: { lab?: boolean; practice?: boolean } = {},
): Promise<SQL> {
  const [cohosted, ownSeats] = await Promise.all([
    db
      .select({ eventId: eventCohosts.eventId })
      .from(eventCohosts)
      .where(and(eq(eventCohosts.clanId, member.clanId), eq(eventCohosts.status, 'accepted'))),
    // clan-scope: global -- one character's own seats in every clan; the event side below is scoped.
    db
      .select({ id: clanRoster.id, kind: clanRoster.kind, eventId: clanRoster.eventId })
      .from(clanRoster)
      .where(
        or(
          and(eq(clanRoster.accountId, member.accountId), isNull(clanRoster.leftAt)),
          eq(clanRoster.id, member.clanMemberId),
        ),
      ),
  ]);
  // An event player's seat reaches only the event it names; member and guest seats any board below.
  const seatIds = [...new Set(ownSeats.filter((s) => !isEventSeat(s)).map((s) => s.id))];
  const eventSeats = ownSeats.filter((s) => isEventSeat(s) && s.eventId != null);
  const seatMatch = or(
    seatIds.length > 0 ? inArray(eventParticipants.clanMemberId, seatIds) : sql`false`,
    ...eventSeats.map((s) => and(eq(eventParticipants.clanMemberId, s.id), eq(eventParticipants.eventId, s.eventId!))),
  )!;
  const cohostedIds = cohosted.map((c) => c.eventId);
  const ordinary = and(
    seatMatch,
    cohostedIds.length > 0
      ? or(eq(events.clanId, member.clanId), inArray(events.id, cohostedIds))
      : eq(events.clanId, member.clanId),
    opts.practice === false ? eq(events.practice, false) : undefined,
  )!;
  // A tile-lab board this character is entered in (lib/lab). Its row carries the account and no
  // seat, so the seat rule above can never reach it.
  if (opts.lab === false) return ordinary;
  const lab = await labParticipantScope(member.accountId);
  return lab ? or(ordinary, lab)! : ordinary;
}

/** The character a read may personalise on: the played RSN, else the launcher hint. Never for writes. */
export function pluginViewerRsn(request: Request): string | null {
  return request.headers.get('X-RSN')?.trim() || request.headers.get(RSN_HINT_HEADER)?.trim() || null;
}

// Plugin identity: resolve which of a caller's owned clan_members they're logged into, from an
// Authorization: Bearer header — WITHOUT requiring a live bingo event. This is the shared identity
// core: `verifyPluginToken` layers event resolution on top, and the live-stats ingest credits weekly
// SOTW/BOTW by clan member even when the caller isn't in any bingo.
//
// Only a **person's plugin token** (by hash: `users.plugin_token_hash` or `plugin_links`) is accepted; legacy per-event
// `eventParticipants.player_token`s are not a plugin credential. `currentRsn` (header `X-RSN`, fallback
// `?rsn=`) is the in-game name reported by the client; it scopes resolution to the matching
// clan_member — the check that blocks "a drop on the wrong account credits the right account" (the
// multi-RSN-on-one-Jagex problem). The optional `X-Account-Hash` is the rename-proof anchor.
//
// Side effects (same as before, all best-effort): hash-only auto-claim of an established owned row,
// opt-in detection of an unowned reported account, rename-on-play, and plugin auto-verify (a
// confirmed RSN match proves account control, so an unverified/provisional row is upgraded — no
// separate link-code dance).
//
// Returns null when: the token is invalid, the user owns no members, NO RSN hint was sent (we can't
// tell which of the user's accounts is logged in, so we must not guess), or the reported account
// isn't on this user's roster.
//
// `hintOnly` is the login-screen read (see pluginRsnHintOnly): the name comes from X-RSN-Hint, the
// hash is ignored, and EVERY side effect above is skipped. It can only pick between seats this
// token's person already owns, so it personalises a read and never decides who owns an account.
export async function resolvePluginMember(
  request: Request,
  opts?: { hintOnly?: boolean },
): Promise<{ userId: number; clanMemberId: number; accountId: number; rsn: string; clanId: number } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;

  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const hintOnly = opts?.hintOnly === true;

  // Pull the RSN hint from header (preferred), then ?rsn= query param.
  let currentRsn = (hintOnly ? request.headers.get(RSN_HINT_HEADER) : request.headers.get('X-RSN'))?.trim() || null;
  if (!currentRsn && !hintOnly) {
    try { currentRsn = new URL(request.url).searchParams.get('rsn'); } catch { /* not a URL we can parse */ }
  }
  // NOT A NAME YET. Mid-login the client can report a placeholder ("#Player2014"); taken as a played
  // name it was auto-linked, first-use, as a character of its own and landed on the review queue.
  // Treat it as no name: nothing is observed, linked or renamed, and the next poll carries the real one.
  if (currentRsn && !isPlausibleRsn(sanitizeRsn(currentRsn))) currentRsn = null;
  const normalizedRsn = currentRsn ? normalizeRsn(currentRsn) : null;

  // Stable Jagex identifier (client.getAccountHash()), captured for auto-verify so
  // a later in-game rename stays anchored to the same clan_member. There is none before login.
  const accountHash = hintOnly ? null : request.headers.get('X-Account-Hash')?.trim() || null;

  const user = await userByPluginToken(token, request);
  if (!user) return null;

  const nowIso = new Date().toISOString();

  // Do this before clan resolution. A new Discord person has no owned seat yet, so an apex token
  // cannot name a clan until after the first claim — but the profile should still show the account
  // the valid token reported and offer the proof step that completes that claim.
  if (currentRsn && normalizedRsn && !hintOnly && playBookkeepingDue(`obs|${user.id}|${normalizedRsn}|${accountHash ?? ''}`)) {
    await rememberPluginObservation(user.id, currentRsn.trim(), normalizedRsn, accountHash, nowIso).catch(() => {});
  }

  // Which clan is this plugin talking to? The address answers when it names one, and the TOKEN
  // answers when it does not — see resolvePluginClan. A person with no seat anywhere still cannot
  // resolve a member, because there is no roster to resolve against.
  // A brand-new Discord person on the apex owns no seat, so the token names no clan — and the
  // first-use claim below, the thing that would give them one, never ran. The roster itself answers:
  // an account holds a live member seat in at most one clan, so an UNCLAIMED one being played names
  // its clan unambiguously. A claimed account is someone's, and resolves through them or not at all.
  let clan = await resolvePluginClan(request, user.id);
  if (!clan && normalizedRsn && !hintOnly) {
    // clan-scope: global -- finding WHICH clan is the question; one live member seat per account.
    const [rosterSeat] = await db
      .select({ clanId: clanRoster.clanId })
      .from(clanRoster)
      .where(
        and(
          eq(clanRoster.rsnNormalized, normalizedRsn),
          eq(clanRoster.kind, 'member'),
          isNull(clanRoster.leftAt),
          isNull(clanRoster.claimedAt),
        ),
      )
      .limit(1);
    if (rosterSeat) clan = await resolveClanById(rosterSeat.clanId);
  }
  if (!clan) {
    // No clan anywhere — the ordinary first run now: sign in, play, join a clan later (or never; the
    // site keeps their log and records regardless). The clan-aware auto-link below is the only thing
    // that links a character, so returning here meant a newcomer's profile waited on a play it had
    // in fact already heard. Link the brand-new character to the person instead; no seat, since
    // there is no clan to seat it in.
    if (currentRsn && normalizedRsn && accountHash && !hintOnly) {
      await linkClanlessCharacterOnPlay(user.id, currentRsn.trim(), normalizedRsn, accountHash).catch(() => {});
      forgetRequestScope(); // a character may now be this person's: re-read who and where they are
    }
    return null;
  }

  // Re-link an established account whose pre-existing hash matches this play: if the hash is already
  // anchored to an unowned verified/roster row, attach it to them now, so
  // the freshly-claimed row flows through the normal owned-rows path below. Deliberately hash-only
  // — an RSN is public and not proof of control (see helper); RSN-only accounts stay on the opt-in
  // "Add" flow.
  const linkDue = !hintOnly && playBookkeepingDue(`link|${user.id}|${clan.id}|${normalizedRsn ?? ''}|${accountHash ?? ''}`);
  if (accountHash && linkDue) {
    await maybeAutoClaimEstablishedOnPlay(user.id, accountHash);
    forgetRequestScope(); // as below: a claim changes the answers memoized for this request
  }

  // Auto-add the account they're on (opt-out): safe cases link immediately, the forge-risky
  // established-by-RSN case falls back to an opt-in suggestion. Needs the RSN to know which account.
  if (currentRsn && normalizedRsn && !hintOnly && linkDue) {
    await autoLinkOrSuggestOnPlay(clan.id, user.id, currentRsn.trim(), normalizedRsn, accountHash, nowIso);
    forgetRequestScope(); // a character may now be linked or seated: re-read who and where they are
  }

  const memberRows = await db
    .select({
      id: clanRoster.id,
      accountId: clanRoster.accountId,
      rsn: clanRoster.rsn,
      rsnNormalized: clanRoster.rsnNormalized,
      previousRsns: clanRoster.previousRsns,
      verifiedAt: clanRoster.verifiedAt,
      verificationMethod: clanRoster.verificationMethod,
      provisional: clanRoster.provisional,
      accountHash: clanRoster.accountHash,
      kind: clanRoster.kind,
    })
    .from(clanRoster)
    // Scoped to the clan this plugin request named. The token identifies the PERSON, so unscoped
    // this hands back every seat they hold anywhere — and the code below picks one of them to serve
    // config, auto-submit scope and weekly credit for. That is the same leak the RSN-hint check
    // further down exists to prevent, one level up.
    .where(and(await seatsOwnedBy(clan.id, user.id), isNull(clanRoster.leftAt)));
  if (memberRows.length === 0) return null;
  // Event players' seats stay — they are how a viewer's plugin reaches their one event — but a clan
  // seat of the same character wins, so callers asking for "the" seat here get the clan's.
  memberRows.sort((a, b) => Number(isEventSeat(a)) - Number(isEventSeat(b)));

  // No RSN hint — we can't tell which of the user's accounts is logged in, so we must NOT guess.
  // Guessing would serve one account's bingo config / auto-submit scope (and now weekly credit) to
  // the user's OTHER accounts on the same token. The plugin re-calls with the RSN once it's stamped
  // after login.
  if (!currentRsn || !normalizedRsn) return null;

  // Build a per-member set of every RSN that's ever been theirs — covers in-game
  // renames where the plugin reports the new name before the next /hello sync has
  // had a chance to update clan_members.
  const memberRsnSets = new Map<number, Set<string>>(
    memberRows.map((m) => {
      const aliases = new Set<string>([m.rsnNormalized]);
      if (m.previousRsns) {
        try {
          const arr = JSON.parse(m.previousRsns);
          if (Array.isArray(arr)) {
            for (const prev of arr) {
              if (typeof prev === 'string') aliases.add(normalizeRsn(prev));
            }
          }
        } catch { /* ignore malformed */ }
      }
      return [m.id, aliases];
    }),
  );

  // Hash-FIRST identity. The account hash is the stable, rename-proof continuity anchor, so when
  // the client sends one we match on it BEFORE the (mutable, public) RSN. This makes an in-game
  // rename a non-event: the member resolves by hash and we record the new name, instead of the play
  // 401-parking tracking (unknown RSN) until a roster sync or rename request happens to fix the
  // stored name. RSN is only the fallback for members whose hash isn't captured yet — linked via
  // XP/manual/link-code, or last seen on a pre-hash plugin build.
  let matchedMember: (typeof memberRows)[number] | null = null;
  let renamedFrom: string | null = null;
  if (accountHash) {
    const hashMatch = memberRows.find((m) => m.accountHash && m.accountHash === accountHash) ?? null;
    if (hashMatch) {
      matchedMember = hashMatch;
      // Same account (proven by hash), different stored name → they renamed. Record it so the
      // display RSN + previousRsns alias set catch up; applyRenameOnPlay guards the RSN-unique
      // index and defers to the mod merge flow if another row already holds the new name.
      if (hashMatch.rsnNormalized !== normalizedRsn) {
        renamedFrom = hashMatch.rsn;
      }
    }
  }
  // No hash anchor yet (or none sent) — fall back to the RSN alias set (current name or a previously
  // recorded one). Once this play anchors the hash (below), future renames resolve hash-first.
  if (!matchedMember) {
    matchedMember = memberRows.find((m) => memberRsnSets.get(m.id)?.has(normalizedRsn)) ?? null;
  }
  if (!matchedMember) return null; // current account isn't on this user's roster (by hash or name)
  if (hintOnly) {
    // Nothing below is a read. The launcher's name has proved nothing yet; the real login will.
    return { userId: user.id, clanMemberId: matchedMember.id, accountId: matchedMember.accountId, rsn: currentRsn.trim(), clanId: clan.id };
  }
  if (renamedFrom) {
    await applyRenameOnPlay(matchedMember.id, renamedFrom, currentRsn.trim(), user.id, nowIso, accountHash);
  }
  // A confirmed RSN match means the caller is logged into an account they own — proof enough to
  // verify it, enrolled anywhere or not. Best-effort: never blocks, no-ops once verified + anchored.
  await ensurePluginVerifiedOnPlay(matchedMember, user.id, accountHash, nowIso);
  // Which plugin endpoint this account used today — once per (account, route, day), never per poll.
  trackPluginRoute(clan.id, matchedMember.accountId, user.id, request.url);
  // Opt-in boards only (rules.sharingChecks); throttled, fire-and-forget.
  noteNetwork(request, matchedMember.accountId);
  // Which plugin build plays this character, for "your plugin is too old for this tile" (lib/pluginSeen).
  notePluginVersion(request, matchedMember.accountId);

  // Both, deliberately: the SEAT is this clan's roster row, the ACCOUNT is what Jagex tracks and
  // what every stat, best and collection-log row hangs off — one history per account, not per clan.
  return {
    userId: user.id,
    clanMemberId: matchedMember.id,
    accountId: matchedMember.accountId,
    rsn: currentRsn.trim(),
    clanId: clan.id,
  };
}

// Plugin auth for event-scoped actions: resolve the active player row from the account token.
// Delegates identity to `resolvePluginMember`, then layers on live-event resolution. Returns null
// when the token is invalid, no RSN was sent, the account isn't on the roster, OR the caller has no
// active event enrollment. Callers that need to distinguish "no event" from "bad token" layer
// `verifyPluginTokenUser` on top.
export async function verifyPluginToken(
  request: Request,
  opts?: { hintOnly?: boolean },
): Promise<{ playerId: number; teamId: number; eventId: number; userId: number | null; rsn: string; accountId: number } | null> {
  const member = await resolvePluginMember(request, opts);
  if (!member) return null;

  const nowIso = new Date().toISOString();

  // WHICH SEAT, on a co-hosted board.
  //
  // This asked for the seat in the CONNECTED clan and nothing else, which is right for an ordinary
  // board and wrong for one two clans share. A co-host fills its side of a board from its own
  // roster, so the participant row hangs off a seat in whichever clan enrolled them — and a member
  // connected to the other one resolved no active event at all. They were playing on their own
  // clan's team, on a board their clan co-hosts, and the plugin said there was nothing on.
  //
  // So: any seat THIS CHARACTER holds, on a board the connected clan hosts OR co-hosts. Both halves
  // matter. Keeping the event side narrow is what makes the reach exactly as far as the site's own
  // idea of whose board it is (lib/eventCards unions the same two sets for the clan's events page).
  //
  // THE CHARACTER, NOT THE PERSON. This took every seat the person owned, so somebody logged into an
  // ALT resolved to their MAIN's entry whenever the main was on a live board — and the alt's drops,
  // kills and XP were filed against the main's team. The co-host case this exists for is one
  // character seated twice (its own clan's roster and the host's), which is the same account.
  // clan-scope: this clan -- events this clan hosts, plus the ones it co-hosts; seats are the
  // person's own.
  const playerRows = await db
    .select({
      id: eventParticipants.id,
      name: eventParticipants.name,
      teamId: eventParticipants.teamId,
      eventId: eventParticipants.eventId,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
      // A real board wins the pick over a practice one (lib/pluginEventPick).
      practice: events.practice,
    })
    .from(eventParticipants)
    .innerJoin(events, eq(eventParticipants.eventId, events.id))
    .where(await pluginParticipantScope(member));

  // A member in two concurrent events resolves to ONE — the plugin scopes to a single active event
  // (until the multi-enrollment rework lands). Upcoming enrollments belong in /plugin/schedule, not
  // event-scoped config/activity: treating one as active leaked prepared completion rows into the
  // RuneLite "Team activity" section before the event began. Among genuinely live events, the
  // freshest start wins deterministically.
  const pick = pickActivePluginEvent(playerRows, nowIso);
  if (!pick) return null;

  return {
    playerId: pick.id,
    teamId: pick.teamId!,
    eventId: pick.eventId,
    userId: member.userId,
    rsn: pick.name,
    // The character itself, so a caller can find its OTHER live boards (lib/pluginBoards).
    accountId: member.accountId,
  };
}

/**
 * The plugin seat a write to board `eventId` acts as. The token's live pick when that IS this board;
 * otherwise this character's own seat on the named board — one drop credits every board the player
 * is on, so a newer plugin files board B's tiles straight at board B (X-Anvil-Boards). When the
 * character has no seat there, the live pick comes back unchanged so the caller's "another team"
 * check still refuses it; null only when the token resolves no seat at all.
 */
export async function verifyPluginTokenOnEvent(
  request: Request,
  eventId: number,
): Promise<{ playerId: number; teamId: number; eventId: number; userId: number | null; rsn: string; accountId: number } | null> {
  const live = await verifyPluginToken(request);
  if (live && live.eventId === eventId) return live;
  if (!request.headers.get('Authorization')?.startsWith('Bearer ')) return live;
  return (await verifyPluginTokenForEvent(request, eventId)) ?? live;
}

/**
 * Resolve this exact logged-in character on one named event, including an upcoming event.
 * Unlike verifyPluginToken this does not pick a live event: callers already supplied the event id,
 * and the participant lookup is what proves the token may see and mutate that team's private plan.
 */
export async function verifyPluginTokenForEvent(
  request: Request,
  eventId: number,
  opts?: { hintOnly?: boolean },
): Promise<{ playerId: number; teamId: number; eventId: number; userId: number; rsn: string; accountId: number } | null> {
  if (!Number.isInteger(eventId) || eventId <= 0) return null;
  const member = await resolvePluginMember(request, opts);
  if (!member) return null;
  const participant = await db.query.eventParticipants.findFirst({
    where: and(
      eq(eventParticipants.eventId, eventId),
      isNotNull(eventParticipants.teamId),
      or(eq(eventParticipants.accountId, member.accountId), eq(eventParticipants.clanMemberId, member.clanMemberId)),
    ),
    columns: { id: true, teamId: true, name: true },
  });
  if (!participant || participant.teamId == null) return null;
  return {
    playerId: participant.id,
    teamId: participant.teamId,
    eventId,
    userId: member.userId,
    rsn: participant.name,
    // The character being played: what a fact id is remembered under (lib/pluginFacts/factIdStore).
    accountId: member.accountId,
  };
}

// ── Staff actions over the plugin (roster sync) ─────────────────────────────────────────────
//
// WHO is asking and WHAT THEY MAY DO are two questions here, and they have to be asked in that
// order, because the clan is not known until the second one.
//
// They used to be one question, answered by `users.role === 'admin'`. That column is deprecated —
// the schema says so in as many words — and on a platform it cannot express the thing it is being
// asked: with many clans on one deployment, a global role makes every admin an admin everywhere.
// It also made roster sync unreachable for the people who actually run the clans. A clan created
// here gets `clan_staff.role = 'owner'` and leaves `users.role` at 'member', so every clan except
// the genesis account's was refused — and roster sync is the only path to membership AND to
// in-game verification, which meant a new clan could not get its members in at all.
//
// `clan-sync` is why these are split rather than one clan-aware call. It resolves its clan from the
// IN-GAME NAME in the body, deliberately, because that is an exact answer where every other signal
// is a guess and this endpoint writes a roster. So the body has to be parsed before the clan is
// known, and the caller has to be authenticated before the body is parsed.

/**
 * WHO — the person behind a plugin bearer token. Says nothing about what they may do.
 *
 * Transition: a legacy dedicated admin link token (`pluginLinks`) is still accepted so existing
 * installs keep working until they switch to sending the account token. Drop that fallback once
 * every install has migrated.
 */
export async function pluginTokenPerson(request: Request): Promise<{ userId: number } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  // Preferred: the per-user account token.
  const user = await userByPluginToken(token, request);
  if (user) return { userId: user.id };

  const link = await db.query.pluginLinks.findFirst({
    where: and(eq(pluginLinks.tokenHash, hashPluginToken(token)), isNull(pluginLinks.revokedAt)),
  });
  // A legacy admin link is always the Anvil plugin's; a Reel sign-in never comes in this way.
  if (!link || !pluginClientAllowed(readPluginClient(link.client), request)) return null;

  // The legacy token still has to name a live user; authority is asked for separately below, so a
  // revoked grant stops it just as it stops the account-token path.
  //
  // AND AN UNBANNED ONE. userByPluginToken above already refuses a barred login on this same link,
  // and this fallback then looked the link up again and let them straight back in.
  const linkUser = await db.query.users.findFirst({
    where: eq(users.id, link.userId),
    columns: { id: true, banned: true, playerId: true },
  });
  if (!linkUser || (await pluginLoginBarred(linkUser))) return null;

  // Fire-and-forget lastUsedAt bump — ok if it races
  db.update(pluginLinks)
    .set({ lastUsedAt: new Date().toISOString() })
    .where(eq(pluginLinks.id, link.id))
    .catch(() => {});

  return { userId: link.userId };
}

/**
 * WHAT — does this person hold at least `min` in THIS clan?
 *
 * The same rule `verifyUser` applies to a web session, and deliberately so: an authority model with
 * two answers depending on which client asked is a model with a hole in it. A real `clan_staff`
 * grant first; failing that, an operator's temporary, expiring, logged act-as grant — which is
 * gated on `platformRole` first so a normal member never pays for a lookup that could only come
 * back empty.
 */
export async function pluginClanAuthority(
  clanId: number,
  userId: number,
  min: ClanRole = 'admin',
): Promise<boolean> {
  const grant = await clanGrant(clanId, userId);
  if (grant) return atLeast(grant.role, min);

  const row = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { platformRole: true },
  });
  if ((row?.platformRole ?? 'none') === 'none') return false;
  const borrowed = await liveActAs(clanId, userId);
  return borrowed != null && atLeast(borrowed.role, min);
}

/**
 * Is this person staff anywhere at all, at `min` or better?
 *
 * For the plugin's "should I show the sync button?" probe, which happens before any clan is named:
 * the roster push that follows carries its own clan name and is authorised against THAT clan, so
 * this only has to answer whether the button could ever do anything.
 */
export async function staffsAnyClan(userId: number, min: ClanRole = 'admin'): Promise<boolean> {
  const rows = await db
    .select({ role: clanStaff.role })
    .from(clanStaff)
    // Owning a goals board (or hosting for friends) is a staff grant on a hidden host with no roster.
    .where(and(eq(clanStaff.userId, userId), notFriendsEvent(clanStaff.clanId)));
  return rows.some((r) => atLeast(r.role, min));
}

/** SHA-256 (hex) of a plugin token: how one is stored and looked up (users.pluginTokenHash, 0138). */
export function hashPluginToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Mint a token for one more RuneLite client, stored as its hash, and hand the token back — the only
 * time anyone sees it. Every client gets its own (plugin_links), so adding one never signs another out
 * and each can be revoked on its own.
 */
export async function mintDeviceToken(userId: number, client: PluginClient = 'anvil'): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.insert(pluginLinks).values({ userId, tokenHash: hashPluginToken(token), client });
  return token;
}

export function generatePluginLinkCode(): string {
  // 6 chars from an unambiguous alphabet (no 0/O/1/I/L)
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function normalizeRsn(rsn: string): string {
  // OSRS treats space and underscore as the same character in a name: display names
  // render with spaces, but logins, hiscores lookups, and older/manually-entered rows
  // use underscores. Collapse both to a single space so "GIM_nisbro" and "GIM Nisbro"
  // normalize identically — otherwise a roster sync sees them as two different accounts
  // and reports one "left" + one "joined" for what is really the same person.
  // NOTE: existing rsn_normalized columns must be backfilled when this changes —
  // see scripts/backfill-rsn-normalized.ts.
  return rsn.trim().toLowerCase().replace(/[\s_]+/g, ' ');
}

export { sanitizeRsn, isPlausibleRsn };

/**
 * The legacy player-link session. Signature, a 7-day age cap, and a re-read of the participant row:
 * a player since moved to another team, removed from the event, or whose link was regenerated no
 * longer passes (lib/playerSession). Memoised per render like verifyUser; a pass-through in route handlers.
 */
export const verifyPlayer = cache(verifyPlayerUncached);

async function verifyPlayerUncached(): Promise<{ playerId: number; teamId: number } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('player_session')?.value;
  if (!token) return null;
  const payload = verify(token, PLAYER_SESSION_SECRET);
  if (!payload) return null;
  let session;
  try {
    session = parsePlayerSessionPayload(JSON.parse(payload));
  } catch {
    return null;
  }
  if (!session) return null;
  const row = await db.query.eventParticipants.findFirst({
    columns: { teamId: true, playerToken: true },
    where: eq(eventParticipants.id, session.playerId),
  });
  if (!playerSessionMatchesRow(session, row)) return null;
  return { playerId: session.playerId, teamId: session.teamId };
}
