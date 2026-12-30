import { NextResponse } from 'next/server';
import { accountCap } from '@/lib/accountCap';
import { eventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { requireClan } from '@/lib/clanContext';
import { accounts, clanAuditLog, clanRoster, eventParticipants, events, teams, users } from '@/db/schema';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { findOrCreateClanMember } from '@/lib/clan';
import { placementOf } from '@/lib/teamPlacement';
import { liveStatsForMembers } from '@/lib/liveStats';
import { effectiveSnapshotJson } from '@/lib/statTracking';
import { placePoolAuto, placeUnassignedPlayers, upsertPlayers, backfillApprovedSignups, accountCapError, type MemberInput } from '@/lib/enroll';
import { assertEventEditable } from '@/lib/eventLock';
import { eventHasStarted } from '@/lib/completionGate';
import { withdrawSignupsOfPlayer } from '@/lib/participants';
import { acceptedCohostClanIds } from '@/lib/coHost';
import { swapTrackedAccount } from '@/lib/trackedAccount';
import { captureStartingStatsSoon } from '@/lib/startingStats';
import { syncEventServerMembersFireAndForget } from '@/lib/eventDiscord';
import { rosterSeatOpensEventSql } from '@/lib/seatScope';
import { PlanLimitError } from '@/lib/creatorPlansDb';
import { boardPlayer, staffPlayer } from '@/lib/clientRows';
import { refusePractice } from '@/lib/practiceGuard';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  // Admins only, and only what a roster screen reads (lib/clientRows). Nothing on the site calls
  // this GET any more; it used to hand moderators every column of every participant — Discord
  // handle, timezone, loot, deaths, plugin stats.
  const staff = await verifyAdmin();
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { eventId } = await params;
  const id = parseInt(eventId, 10);

  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const eventPlayers = await db
    .select()
    .from(eventParticipants)
    .where(eq(eventParticipants.eventId, id));

  return NextResponse.json(eventPlayers.map(boardPlayer));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  // The same gate as verifyAdmin, keeping the login: a Discord id typed beside a player is stored
  // with who entered it (lib/discordLink).
  const actor = await verifyUser();
  if (!actor || !atLeast(actor.role, 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const clan = await requireClan();

  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(id);
  if (lockedResponse) return lockedResponse;
  const body = await request.json();

  // Optional ?teamId= — drop the new player(s) straight onto a team (admin adding someone after
  // the draft). Validated against this event; null (default) leaves them in the pool.
  const rawTeamId = new URL(request.url).searchParams.get('teamId');
  let assignTeamId: number | null = null;
  if (rawTeamId) {
    const tid = parseInt(rawTeamId, 10);
    const team = Number.isFinite(tid)
      ? await db.query.teams.findFirst({ where: and(eq(teams.id, tid), eq(teams.eventId, id)) })
      : null;
    if (!team) return NextResponse.json({ error: 'Team not found in this event' }, { status: 404 });
    assignTeamId = tid;
  }

  // Normalize both payload shapes into a uniform member list, then upsert (see upsertPlayers):
  //   - [{ clanMemberId }]  — picker-driven, links directly to the synced roster
  //   - [{ name, discord?, timezone? }] — legacy text import, still accepted for guests/manual rows
  const members: MemberInput[] = [];

  if (Array.isArray(body)) {
    type Item = { clanMemberId?: number; name?: string; discord?: string; timezone?: string };
    const items = body as Item[];

    const fromIds = items.filter((i): i is { clanMemberId: number } =>
      typeof i.clanMemberId === 'number' && Number.isFinite(i.clanMemberId),
    );
    const fromText = items.filter(
      (i) => typeof i.name === 'string' && i.name.trim().length > 0 && typeof i.clanMemberId !== 'number',
    ) as { name: string; discord?: string; timezone?: string }[];

    if (fromIds.length > 0) {
      // THIS CLAN'S seats. The ids arrive in the request body, so unscoped an admin could enrol
      // another clan's members onto their own board by posting their seat ids — and the text path
      // below already goes through findOrCreateClanMember(clan.id, ...), so only this half was open.
      // A co-host fills its own side through /api/team/[teamId]/roster, which does its own check.
      const memberRows = await db
        .select()
        .from(clanRoster)
        .where(
          and(
            inArray(clanRoster.id, fromIds.map((i) => i.clanMemberId)),
            eq(clanRoster.clanId, clan.id),
            // An event player's seat joins only its own event.
            rosterSeatOpensEventSql(id),
          ),
        );
      for (const m of memberRows) {
        members.push({ clanMemberId: m.id, name: m.rsn, discord: null, timezone: null });
      }
    }
    for (const p of fromText) {
      const name = p.name.trim();
      const discord = p.discord?.trim() || null;
      const clanMemberId = await findOrCreateClanMember(clan.id, name, { discordId: discord, linkedBy: actor });
      members.push({ clanMemberId, name, discord, timezone: p.timezone?.trim() || null });
    }

    if (members.length === 0) {
      return NextResponse.json({ error: 'No valid players to import' }, { status: 400 });
    }
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    const capErr = await accountCapError(id, accountCap(event?.maxAccountsPerPerson), members.map((m) => m.clanMemberId));
    if (capErr) return NextResponse.json({ error: capErr }, { status: 409 });
    // Sign-ups first, under the host's room lock (lib/enroll backfillApprovedSignups): a refusal
    // from the plan's cap leaves nobody seated.
    const full = await signupsOrFull(id, members.map((m) => m.clanMemberId));
    if (full) return full;
    const result = await seatByPlacement(event, await upsertPlayers(id, members, assignTeamId));
    return NextResponse.json(result.map(staffPlayer), { status: 201 });
  }

  // Single player (legacy text add).
  const { name, discord, timezone } = body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return NextResponse.json({ error: 'Player name is required' }, { status: 400 });
  }
  const trimmedName = name.trim();
  const trimmedDiscord = discord?.trim() || null;
  const clanMemberId = await findOrCreateClanMember(clan.id, trimmedName, { discordId: trimmedDiscord, linkedBy: actor });
  members.push({ clanMemberId, name: trimmedName, discord: trimmedDiscord, timezone: timezone?.trim() || null });

  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  const capErr = await accountCapError(id, accountCap(event?.maxAccountsPerPerson), [clanMemberId]);
  if (capErr) return NextResponse.json({ error: capErr }, { status: 409 });
  const full = await signupsOrFull(id, [clanMemberId]);
  if (full) return full;
  const result = await seatByPlacement(event, await upsertPlayers(id, members, assignTeamId));
  return NextResponse.json(result[0] ? staffPlayer(result[0]) : result[0], { status: 201 });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const actor = await verifyUser();
  if (!actor || !atLeast(actor.role, 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  const event = await eventForRequest(request, eId);
  if (!event) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const { searchParams } = new URL(request.url);
  const playerId = searchParams.get('playerId');

  if (!playerId) {
    return NextResponse.json({ error: 'playerId query parameter required' }, { status: 400 });
  }

  const pId = parseInt(playerId, 10);

  const player = await db.query.eventParticipants.findFirst({
    where: and(eq(eventParticipants.id, pId), eq(eventParticipants.eventId, eId)),
  });

  if (!player) {
    return NextResponse.json({ error: 'Player not found' }, { status: 404 });
  }

  if (player.teamId !== null) {
    // Mid-draft the snake pick flow owns the teams, and once the event is on they may have points to
    // clear, which is players/reset's job. Before that, coming off a team is just coming off.
    if (event.draftStatus === 'active' || event.draftStatus === 'paused') {
      return NextResponse.json({ error: 'Cannot remove a player from a team while the draft is in progress.' }, { status: 409 });
    }
    if (event.forceEndedAt || eventHasStarted(event)) {
      return NextResponse.json({ error: 'The event has started, so their points have to be cleared too. Reload the page and remove them again.' }, { status: 409 });
    }
    // Never leave a team with a captain who is not playing.
    const team = await db.query.teams.findFirst({ where: and(eq(teams.id, player.teamId), eq(teams.eventId, eId)) });
    if (team?.captainUserId != null && player.accountId != null && (await loginOfAccount(player.accountId)) === team.captainUserId) {
      return NextResponse.json({ error: `${player.name} is captain of ${team.name}. Press "No longer captain" first.` }, { status: 409 });
    }
  }

  await db.delete(eventParticipants).where(and(eq(eventParticipants.id, pId), eq(eventParticipants.eventId, eId)));
  // Their sign-up closes with them, or they stay on the list as "In" and owing the fee.
  const closed = await withdrawSignupsOfPlayer(player);
  if (closed.length > 0) {
    db.insert(clanAuditLog)
      .values(closed.map((c) => ({
        clanMemberId: c.clanMemberId,
        eventType: 'signup_withdrawn',
        newValue: JSON.stringify({ eventId: eId, signupId: c.id, by: 'admin' }),
        actorUserId: actor.userId > 0 ? actor.userId : null,
      })))
      .catch(() => {});
  }

  return NextResponse.json({ success: true });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const isAdmin = await verifyAdmin();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  const scopedEvent = await eventForRequest(request, eId);
  if (!scopedEvent) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const { playerId, name, discord, timezone, teamId, clanMemberId, frozen } = await request.json();

  if (!playerId) {
    return NextResponse.json({ error: 'playerId is required' }, { status: 400 });
  }

  const pId = parseInt(playerId, 10);

  const player = await db.query.eventParticipants.findFirst({
    where: and(eq(eventParticipants.id, pId), eq(eventParticipants.eventId, eId)),
  });

  if (!player) {
    return NextResponse.json({ error: 'Player not found' }, { status: 404 });
  }

  const updateData: {
    name?: string;
    discord?: string | null;
    timezone?: string | null;
    teamId?: number | null;
    pickedAt?: string | null;
    pickNumber?: number | null;
    clanMemberId?: number;
    accountId?: number | null;
    statsSnapshot?: string | null;
    snapshotAt?: string | null;
    cachedStats?: string | null;
    lastStatsFetch?: string | null;
    pluginStats?: string | null;
    frozenAt?: string | null;
    frozenStats?: string | null;
  } = {};

  if (name !== undefined) {
    if (typeof name === 'string' && name.trim()) {
      updateData.name = name.trim();
    } else {
      return NextResponse.json({ error: 'Name cannot be empty' }, { status: 400 });
    }
  }

  if (discord !== undefined) {
    updateData.discord = discord?.trim() || null;
  }

  if (timezone !== undefined) {
    updateData.timezone = timezone?.trim() || null;
  }

  // Swap which linked RuneScape account this player tracks (e.g. the RSN got banned and they play
  // on an alt). The rules live in lib/trackedAccount so this route and the team-manager one cannot
  // drift apart; here we only say WHO may ask and whose seats are acceptable. Allowed mid-event.
  if (clanMemberId !== undefined && clanMemberId !== null) {
    const swap = await swapTrackedAccount({
      player,
      eventId: eId,
      toSeatId: parseInt(String(clanMemberId), 10),
      // The host plus its accepted co-hosts — the set of people who can legitimately be on this
      // board, and the same set a payout recipient comes from.
      allowedClanIds: [scopedEvent.clanId, ...(await acceptedCohostClanIds(eId))],
      // An admin correcting a mislinked row legitimately needs to move it onto another person.
      samePersonOnly: false,
    });
    if (!swap.ok) return NextResponse.json({ error: swap.error }, { status: swap.status });
    if (swap.updates) Object.assign(updateData, swap.updates);
  }

  // Bench / sub-out toggle. Freezing pins the player's stat gain to a snapshot of their current stats
  // (frozenStats) and the hiscores sweep stops re-fetching them; their locked gain still counts toward
  // team-mode tiles and their contribution split stays put. Unfreezing clears both and resumes live
  // tracking on the next tick (baseline is untouched, so gains pick up from real current − baseline).
  if (frozen !== undefined) {
    if (frozen) {
      // Capture the EFFECTIVE current, not just cachedStats: a member grinding since the last 15-min
      // hiscores sweep has fresh gains only in their live plugin overlay (clan_members.live_stats).
      // Baking that in means benching them mid-grind keeps their real locked gain instead of dropping
      // the un-synced overlay portion (which would make the team total fall the instant they're subbed).
      const overlay = player.clanMemberId != null
        ? (await liveStatsForMembers([player.clanMemberId])).get(player.clanMemberId) ?? {}
        : {};
      updateData.frozenAt = new Date().toISOString();
      updateData.frozenStats = effectiveSnapshotJson(player.cachedStats, player.statsSnapshot, overlay);
    } else {
      updateData.frozenAt = null;
      updateData.frozenStats = null;
    }
  }

  // Roster edits — assign to a team, or remove (teamId: null → back to the pool). Allowed before
  // the draft and once it's complete, but never mid-draft where the snake pick flow owns picks.
  if (teamId !== undefined) {
    const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
    if (event && (event.draftStatus === 'active' || event.draftStatus === 'paused')) {
      return NextResponse.json({ error: 'Cannot edit rosters while the draft is in progress.' }, { status: 409 });
    }
    if (teamId === null) {
      updateData.teamId = null;
      updateData.pickNumber = null;
      updateData.pickedAt = null;
    } else {
      const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eId)) });
      if (!team) {
        return NextResponse.json({ error: 'Team not found in this event' }, { status: 404 });
      }
      updateData.teamId = teamId;
      updateData.pickedAt = new Date().toISOString();
    }
  }

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  const [updated] = await db
    .update(eventParticipants)
    .set(updateData)
    .where(eq(eventParticipants.id, pId))
    .returning();

  // Placed on a team, swapped account (which clears the start line) or unbenched on a running
  // event → take their starting stats now. A no-op for anyone who already has them.
  captureStartingStatsSoon(eId, [pId]);
  // Benched, unbenched or moved: their event-server team role follows (no-op without an event server).
  if (frozen !== undefined || teamId !== undefined) syncEventServerMembersFireAndForget(eId);
  // The row as the draft screens read it (lib/clientRows): the write used to answer with every column.
  return NextResponse.json(updated ? staffPlayer(updated) : updated);
}

/**
 * Adding players by hand writes an approved sign-up for every seat that has none
 * (backfillApprovedSignups), as one write under the host's room lock: on a player-capped event, the
 * plan's cap on players at once across the host's overlapping events applies (lib/creatorPlansDb
 * withEventRoom). The refusal as a response, or null when the sign-ups are in.
 */
/**
 * Players staff add land where a sign-up would: on a team of their own (a ladder, a solo board) or on
 * the team with the fewest players. Left in the pool, a board that never drafts had nobody on a team
 * and could not start, with no button to fix it. Only the people just added: anyone staff put back in
 * the pool by hand stays there.
 */
async function seatByPlacement(
  event: typeof events.$inferSelect | undefined,
  added: (typeof eventParticipants.$inferSelect)[],
): Promise<(typeof eventParticipants.$inferSelect)[]> {
  const waiting = added.filter((p) => p.teamId == null).map((p) => p.id);
  if (!event || waiting.length === 0 || event.draftStatus !== 'none') return added;
  const placement = placementOf(event);
  if (placement !== 'solo' && placement !== 'auto') return added;
  const slotMode = event.accountSlotMode === 'per-account' ? 'per-account' : 'per-person';
  if (placement === 'auto') await placePoolAuto(event.id, event.teamCount, slotMode, waiting);
  else await placeUnassignedPlayers(event.id, 'individual', slotMode, waiting);
  return db.select().from(eventParticipants).where(inArray(eventParticipants.id, added.map((p) => p.id)));
}

/** The login that has claimed this character, if any. */
async function loginOfAccount(accountId: number): Promise<number | null> {
  const [row] = await db
    .select({ userId: users.id })
    .from(accounts)
    .innerJoin(users, eq(users.playerId, accounts.playerId))
    .where(and(eq(accounts.id, accountId), isNotNull(accounts.claimedAt)))
    .limit(1);
  return row?.userId ?? null;
}

async function signupsOrFull(eventId: number, clanMemberIds: number[]): Promise<NextResponse | null> {
  try {
    // Staff adding someone by name or from the roster is a yes, even to a sign-up closed earlier.
    await backfillApprovedSignups(eventId, clanMemberIds, { reopen: true });
    return null;
  } catch (e) {
    if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'full' }, { status: 403 });
    throw e;
  }
}
