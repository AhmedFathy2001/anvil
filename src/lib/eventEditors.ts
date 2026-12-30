import { allows, parseBoardAccess, staffCanEditFrom, type TileAction } from '@/lib/cohostBoardAccess';
import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, eventCohosts, eventEditors, eventStaffInvites, events, platformActAs, users } from '@/db/schema';
import { and, eq, gt, inArray, isNull, or, type SQL } from 'drizzle-orm';

// Board-scoped staff grants (event_editors). A grant lets someone do ONE job on ONE event without
// holding the clan-wide role for it: 'editor' authors that board's tiles, 'treasurer' collects its
// fees and runs its payouts, 'settings' changes how it is set up (lib/eventSettingsAccess). This module owns the grant lifecycle + the auto-provision side effects;
// the auth gates live in lib/auth (verifyTileEditorForEvent / verifyEventTreasurer).

/** The jobs a board grant can carry. */
export type BoardRole = 'editor' | 'treasurer' | 'settings';
export const BOARD_ROLES: readonly BoardRole[] = ['editor', 'treasurer', 'settings'];
export const isBoardRole = (v: unknown): v is BoardRole => BOARD_ROLES.includes(v as BoardRole);

// User ids holding a board-editing grant for this event.
export async function getEventEditorUserIds(eventId: number): Promise<number[]> {
  const rows = await db
    .select({ userId: eventEditors.userId })
    .from(eventEditors)
    .where(and(eq(eventEditors.eventId, eventId), eq(eventEditors.role, 'editor')));
  return rows.map((r) => r.userId);
}

// Event ids this user may edit via a board grant (does NOT include the all-events reach a global
// editor or admin has — this is purely the explicit grant set). Used to scope the admin events list.
//
// `clanId` narrows it to boards that clan owns. Anything that WRITES from this list must pass it: the
// per-user "Boards…" save diffed against every grant the person held anywhere, so saving one clan's
// picker revoked the boards other clans had given them.
export async function assignedEventIdsForUser(userId: number, role?: BoardRole, clanId?: number): Promise<number[]> {
  const rows = await db
    .select({ eventId: eventEditors.eventId })
    .from(eventEditors)
    .innerJoin(events, eq(events.id, eventEditors.eventId))
    .where(
      and(
        eq(eventEditors.userId, userId),
        role ? eq(eventEditors.role, role) : undefined,
        clanId != null ? eq(events.clanId, clanId) : undefined,
      ),
    );
  return [...new Set(rows.map((r) => r.eventId))];
}

export async function isEventEditor(userId: number, eventId: number): Promise<boolean> {
  if (await hasBoardGrant(userId, eventId, 'editor')) return true;
  return (await cohostBoardEventIds(userId, { eventId })).length > 0;
}

// ── Co-host staff ─────────────────────────────────────────────────────────────────────────────
//
// A CO-HOST'S STAFF WORK ON THE BOARD WITHOUT A GRANT EACH. When the host ticks "their staff can
// edit the board" on an accepted co-host (event_cohosts.staff_can_edit_board), everyone who runs
// that clan — moderator and up, or anyone holding authoring there — authors the board the way a
// board-scoped editor does. Derived live from the co-host clan's own clan_staff rather than copied
// into event_editors, so a mod that clan promotes tomorrow is in, and one it demotes is out, without
// the host having to hear about either.
//
// Scoped grants in the co-host clan (a board editor or board treasurer THERE) are not staff of it,
// and buy nothing here.

/** Holds real authority in their own clan — not a grant scoped to one of its boards. */
const coHostStaffPredicate = (): SQL =>
  or(
    inArray(clanStaff.role, ['owner', 'admin', 'moderator']),
    and(eq(clanStaff.role, 'treasurer'), eq(clanStaff.treasurerScope, 'all')),
    and(eq(clanStaff.role, 'editor'), eq(clanStaff.editorScope, 'all')),
    eq(clanStaff.canEditTiles, true),
  )!;

/**
 * Events this user may author as staff of a co-host clan the host let onto the board. Narrow it to
 * one board (`eventId`) or to the boards one host clan owns (`hostClanId`).
 */
export async function cohostBoardEventIds(
  userId: number,
  // `action` narrows to boards whose host lets this co-host's staff do that (lib/cohostBoardAccess);
  // without one, any change to the tiles counts — the old "may author this board" question.
  opts: { eventId?: number; hostClanId?: number; action?: Exclude<TileAction, 'suggest'> } = {},
): Promise<number[]> {
  const permits = (row: { staffCanEditBoard: boolean; boardAccess: unknown }) => {
    const access = parseBoardAccess(row.boardAccess, row.staffCanEditBoard);
    return opts.action ? allows(access, opts.action, true) : staffCanEditFrom(access);
  };
  const rows = await db
    .select({ eventId: eventCohosts.eventId, staffCanEditBoard: eventCohosts.staffCanEditBoard, boardAccess: eventCohosts.boardAccess })
    .from(eventCohosts)
    .innerJoin(clanStaff, and(eq(clanStaff.clanId, eventCohosts.clanId), eq(clanStaff.userId, userId)))
    .innerJoin(events, eq(events.id, eventCohosts.eventId))
    .where(
      and(
        eq(eventCohosts.status, 'accepted'),
        coHostStaffPredicate(),
        opts.eventId != null ? eq(eventCohosts.eventId, opts.eventId) : undefined,
        opts.hostClanId != null ? eq(events.clanId, opts.hostClanId) : undefined,
      ),
    );
  // An operator with a live, unexpired "act as" grant in the co-host clan stands in for its staff
  // there (lib/actAs) — the same reach verifyUser gives them at that clan's address. Without this
  // they were admin of the co-host everywhere except on the boards it co-hosts.
  const borrowed = await db
    .select({ eventId: eventCohosts.eventId, staffCanEditBoard: eventCohosts.staffCanEditBoard, boardAccess: eventCohosts.boardAccess })
    .from(eventCohosts)
    .innerJoin(platformActAs, and(eq(platformActAs.clanId, eventCohosts.clanId), eq(platformActAs.userId, userId)))
    .innerJoin(events, eq(events.id, eventCohosts.eventId))
    .where(
      and(
        eq(eventCohosts.status, 'accepted'),
        isNull(platformActAs.revokedAt),
        gt(platformActAs.expiresAt, new Date().toISOString()),
        inArray(platformActAs.role, ['admin', 'moderator']),
        opts.eventId != null ? eq(eventCohosts.eventId, opts.eventId) : undefined,
        opts.hostClanId != null ? eq(events.clanId, opts.hostClanId) : undefined,
      ),
    );
  return [...new Set([...rows, ...borrowed].filter(permits).map((r) => r.eventId))];
}

/**
 * Boards on OTHER clans that `clanId` co-hosts and this user holds an explicit editor grant on.
 * What lets a member of the co-host clan, handed one board by the host, find it from their own
 * clan's admin rather than having to know the host's address.
 */
export async function grantedCohostedEventIds(userId: number, clanId: number): Promise<number[]> {
  const rows = await db
    .select({ eventId: eventEditors.eventId })
    .from(eventEditors)
    .innerJoin(
      eventCohosts,
      and(eq(eventCohosts.eventId, eventEditors.eventId), eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted')),
    )
    .where(and(eq(eventEditors.userId, userId), eq(eventEditors.role, 'editor')));
  return [...new Set(rows.map((r) => r.eventId))];
}

/**
 * Events of `hostClanId` whose settings this person may change by name or as a co-host's staff: a
 * 'settings' job on the event, or owner, admin or moderator of an accepted co-host the host let in
 * (event_cohosts.staff_can_edit_settings), an operator's live "act as" there included. Their own
 * clan's "every event" tick is not read here (lib/clanGrants canEditSettings).
 */
export async function settingsEventIdsForUser(userId: number, hostClanId: number): Promise<number[]> {
  const coHostStaff = and(
    eq(eventCohosts.status, 'accepted'),
    eq(eventCohosts.staffCanEditSettings, true),
    eq(events.clanId, hostClanId),
  );
  const rows = await db
    .select({ id: eventEditors.eventId })
    .from(eventEditors)
    .innerJoin(events, eq(events.id, eventEditors.eventId))
    .where(and(eq(eventEditors.userId, userId), eq(eventEditors.role, 'settings'), eq(events.clanId, hostClanId)))
    .unionAll(
      db
        .select({ id: eventCohosts.eventId })
        .from(eventCohosts)
        .innerJoin(events, eq(events.id, eventCohosts.eventId))
        .innerJoin(clanStaff, and(eq(clanStaff.clanId, eventCohosts.clanId), eq(clanStaff.userId, userId)))
        .where(and(coHostStaff, inArray(clanStaff.role, ['owner', 'admin', 'moderator']))),
    )
    .unionAll(
      db
        .select({ id: eventCohosts.eventId })
        .from(eventCohosts)
        .innerJoin(events, eq(events.id, eventCohosts.eventId))
        .innerJoin(platformActAs, and(eq(platformActAs.clanId, eventCohosts.clanId), eq(platformActAs.userId, userId)))
        .where(
          and(
            coHostStaff,
            isNull(platformActAs.revokedAt),
            gt(platformActAs.expiresAt, new Date().toISOString()),
            inArray(platformActAs.role, ['admin', 'moderator']),
          ),
        ),
    );
  return [...new Set(rows.map((r) => r.id))];
}

/** Does this user run the money on this one board? */
export async function isEventTreasurer(userId: number, eventId: number): Promise<boolean> {
  return hasBoardGrant(userId, eventId, 'treasurer');
}

async function hasBoardGrant(userId: number, eventId: number, role: BoardRole): Promise<boolean> {
  const row = await db.query.eventEditors.findFirst({
    where: and(
      eq(eventEditors.eventId, eventId),
      eq(eventEditors.userId, userId),
      eq(eventEditors.role, role),
    ),
    columns: { id: true },
  });
  return !!row;
}

// Grant one board job on `eventId` to `userId`. Idempotent (unique index). Auto-provisions login
// access for a plain member: an editor grant bumps them to role editor + scope assigned, a
// treasurer grant to role treasurer + treasurerScope assigned — enough to reach that board's tab
// and nothing else. Higher roles already authenticate, so they're left as-is; the grant just widens
// what they may touch.
//
// The scoped role is what gets a member through the middleware at all. It goes with a SCOPE of
// 'assigned' precisely so the clan-wide gates (verifyFeeCollector, verifyAdminOrModerator) keep
// refusing them: the role is the door, the grant is the room.
export async function grantEventEditor(
  eventId: number,
  userId: number,
  grantedByUserId: number | null,
  role: BoardRole = 'editor',
): Promise<void> {
  await db.insert(eventEditors).values({ eventId, userId, grantedByUserId, role }).onConflictDoNothing();
  // WHICH CLAN? The board's. A grant on one clan's event must not change what this person is
  // anywhere else, which is what writing to `users` did.
  const ev = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { clanId: true } });
  if (!ev) return;
  const u = await db.query.clanStaff.findFirst({
    where: and(eq(clanStaff.clanId, ev.clanId), eq(clanStaff.userId, userId)),
    columns: { role: true },
  });
  // The settings job is read from the grant itself (lib/auth settingsScope), so it needs no role: only
  // a row here, so a private clan's pages open for them.
  if (role === 'settings') {
    if (!u) await db.insert(clanStaff).values({ clanId: ev.clanId, userId }).onConflictDoNothing();
    return;
  }
  if (!u || u.role === 'member') {
    const set =
      role === 'treasurer'
        ? { role: 'treasurer', treasurerScope: 'assigned' }
        : { role: 'editor', editorScope: 'assigned' };
    if (u) {
      await db
        .update(clanStaff)
        .set(set)
        .where(and(eq(clanStaff.clanId, ev.clanId), eq(clanStaff.userId, userId)));
    } else {
      // No grant here yet: being handed a board IS the grant.
      await db.insert(clanStaff).values({ clanId: ev.clanId, userId, ...set });
    }
  }
}

// Revoke a board grant. If that leaves a *scoped* editor (role 'editor' + scope 'assigned') with
// zero grants, reverse the auto-provision back to a plain member so they no longer hold admin
// access. Global editors (scope 'all') and non-editor roles are never touched.
export async function revokeEventEditor(
  eventId: number,
  userId: number,
  role?: BoardRole,
): Promise<void> {
  await db
    .delete(eventEditors)
    .where(
      role
        ? and(eq(eventEditors.eventId, eventId), eq(eventEditors.userId, userId), eq(eventEditors.role, role))
        : and(eq(eventEditors.eventId, eventId), eq(eventEditors.userId, userId)),
    );
  const ev = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { clanId: true } });
  if (!ev) return;
  const u = await db.query.clanStaff.findFirst({
    where: and(eq(clanStaff.clanId, ev.clanId), eq(clanStaff.userId, userId)),
    columns: { role: true, editorScope: true, treasurerScope: true },
  });
  if (!u) return;
  // Deprovision only the scoped flavours, and only once their LAST grant of that job is gone. A
  // global editor or a real clan treasurer is never touched by revoking one board.
  // Grants on THIS clan's boards: the scoped role being decided is this clan's, and a board another
  // clan handed them is no reason to keep a door open here.
  const remainingOfRole = async (r: BoardRole) =>
    (await assignedEventIdsForUser(userId, r, ev.clanId)).length > 0;
  if (u.role === 'editor' && u.editorScope === 'assigned' && !(await remainingOfRole('editor'))) {
    // They may still hold treasurer grants — hand them that door instead of locking them out.
    const nextRole = (await remainingOfRole('treasurer')) ? 'treasurer' : 'member';
    await db
      .update(clanStaff)
      .set({ role: nextRole, editorScope: 'all' })
      .where(and(eq(clanStaff.clanId, ev.clanId), eq(clanStaff.userId, userId)));
  } else if (u.role === 'treasurer' && u.treasurerScope === 'assigned' && !(await remainingOfRole('treasurer'))) {
    const nextRole = (await remainingOfRole('editor')) ? 'editor' : 'member';
    await db
      .update(clanStaff)
      .set({ role: nextRole, treasurerScope: 'all', ...(nextRole === 'editor' ? { editorScope: 'assigned' } : {}) })
      .where(and(eq(clanStaff.clanId, ev.clanId), eq(clanStaff.userId, userId)));
  }
  await dropOutsiderRow(ev.clanId, userId);
}

/**
 * Somebody who came in through an outside-helper link (lib/eventStaffInvites) and whose last board job
 * is gone: their row here was only ever that job, and a leftover 'member' row would keep a private
 * clan's pages open to them. Anyone the clan added itself, or who has a character here, keeps theirs.
 */
async function dropOutsiderRow(clanId: number, userId: number): Promise<void> {
  // Another job here (the settings one adds no role, so the row alone doesn't show it).
  if ((await assignedEventIdsForUser(userId, undefined, clanId)).length > 0) return;
  const [viaLink] = await db
    .select({ id: eventStaffInvites.id })
    .from(eventStaffInvites)
    .innerJoin(events, eq(events.id, eventStaffInvites.eventId))
    .where(and(eq(eventStaffInvites.usedByUserId, userId), eq(events.clanId, clanId)))
    .limit(1);
  if (!viaLink) return;
  const [seat] = await db
    .select({ id: clanMemberships.id })
    .from(users)
    .innerJoin(accounts, eq(accounts.playerId, users.playerId))
    .innerJoin(clanMemberships, and(eq(clanMemberships.accountId, accounts.id), eq(clanMemberships.clanId, clanId), isNull(clanMemberships.leftAt)))
    .where(eq(users.id, userId))
    .limit(1);
  if (seat) return;
  await db
    .delete(clanStaff)
    .where(and(
      eq(clanStaff.clanId, clanId),
      eq(clanStaff.userId, userId),
      eq(clanStaff.role, 'member'),
      eq(clanStaff.canEditTiles, false),
      eq(clanStaff.canEditGuides, false),
      eq(clanStaff.canEditSettings, false),
    ));
}

// Replace the full set of boards a user may edit (per-user assignment path). Diffs against current
// grants and routes each change through grant/revoke so the auto-provision/-deprovision side effects
// stay consistent. Additions run before removals so a member is promoted before any final revoke
// could consider demoting them.
//
// SCOPED TO ONE CLAN. `eventIds` is that clan's picker, so only that clan's grants are diffed against
// it; grants on other clans' boards are not this caller's to revoke.
export async function setUserAssignedEvents(
  clanId: number,
  userId: number,
  eventIds: number[],
  grantedByUserId: number | null,
): Promise<void> {
  const current = new Set(await assignedEventIdsForUser(userId, 'editor', clanId));
  const next = new Set(eventIds);
  for (const id of next) {
    if (!current.has(id)) await grantEventEditor(id, userId, grantedByUserId, 'editor');
  }
  for (const id of current) {
    if (!next.has(id)) await revokeEventEditor(id, userId, 'editor');
  }
}

/**
 * The co-host clan this user runs sign-ups for on this event, or null.
 *
 * A co-host's staff (moderator and up, or a live operator "act as" grant in that clan) handle their
 * OWN clan's sign-ups — approve, reject, withdraw — and nobody else's. Unlike board authoring this
 * needs no host opt-in: who joins from LFL is LFL's call, the same way their roster and fees already
 * are (lib/teamStaff). The caller still checks that the sign-up's seat belongs to this clan.
 */
export async function cohostSignupClanFor(eventId: number, userId: number): Promise<number | null> {
  const viaStaff = await db
    .select({ clanId: eventCohosts.clanId })
    .from(eventCohosts)
    .innerJoin(clanStaff, and(eq(clanStaff.clanId, eventCohosts.clanId), eq(clanStaff.userId, userId)))
    .where(
      and(
        eq(eventCohosts.eventId, eventId),
        eq(eventCohosts.status, 'accepted'),
        inArray(clanStaff.role, ['owner', 'admin', 'moderator']),
      ),
    )
    .limit(1);
  if (viaStaff[0]) return viaStaff[0].clanId;
  const viaActAs = await db
    .select({ clanId: eventCohosts.clanId })
    .from(eventCohosts)
    .innerJoin(platformActAs, and(eq(platformActAs.clanId, eventCohosts.clanId), eq(platformActAs.userId, userId)))
    .where(
      and(
        eq(eventCohosts.eventId, eventId),
        eq(eventCohosts.status, 'accepted'),
        isNull(platformActAs.revokedAt),
        gt(platformActAs.expiresAt, new Date().toISOString()),
        inArray(platformActAs.role, ['admin', 'moderator']),
      ),
    )
    .limit(1);
  return viaActAs[0]?.clanId ?? null;
}
