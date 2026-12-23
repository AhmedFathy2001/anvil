import { NextResponse } from 'next/server';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { isDraftInProgress } from '@/lib/eventReadiness';
import crypto from 'crypto';
import { db } from '@/db';
import { teams, events, users } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { resolveTeamMembership, verifyAdmin, verifyCaptain } from '@/lib/auth';
import { updateTeamDiscordIdentity } from '@/lib/discord-teams';
import { updateTeamEventDiscordIdentity } from '@/lib/eventDiscord';
import { captainConflict, captainSeatNotice, placeCaptainOnTeam } from '@/lib/teamCaptain';
import { assertEventEditable } from '@/lib/eventLock';
import { refusePractice } from '@/lib/practiceGuard';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const { eventId } = await params;
  const id = parseInt(eventId, 10);

  // Whose event is this, and may this caller see it? Ids are global and this one came from the URL.
  if (!(await readableEventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const eventTeams = await db.query.teams.findMany({
    where: eq(teams.eventId, id),
  });

  // Public read: no captain password, and none of the team's Discord wiring (role and channel ids) —
  // nothing on a board needs them, and they map a clan's server for whoever asks.
  const safeTeams = eventTeams.map(({ captainPassword: _, ...rest }) =>
    Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('discord'))),
  );
  return NextResponse.json(safeTeams);
}

export async function POST(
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
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(id);
  if (lockedResponse) return lockedResponse;

  // Teams are part of the draft setup — once the draft is underway (or done) the team
  // set is frozen so the snake order stays valid. Adding a team mid-draft would leave it
  // out of the rotation; the admin must reset the draft to change teams.
  const eventRow = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!eventRow) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }
  // IN PROGRESS, not "has ever run". The reason for the freeze is that changing the team set
  // mid-draft bricks the snake order — the next pick would reference a team that no longer exists —
  // and that is true of 'active' and 'paused' only. `!== 'none'` also caught 'completed', so a board
  // that had finished its draft could never have its teams touched again: the lock was permanent and
  // the message told you to reset a draft that was already over. lib/eventReadiness has drawn this
  // exact distinction since the start safeguard was written.
  if (isDraftInProgress(eventRow.draftStatus)) {
    return NextResponse.json(
      { error: 'Teams are locked while the draft is running. Complete or reset it to change teams.' },
      { status: 409 },
    );
  }

  const { name, color, captainUserId } = await request.json();

  if (!name || !color) {
    return NextResponse.json({ error: 'Name and color are required' }, { status: 400 });
  }

  // Unique within the event (case-insensitive) — duplicates make the scoreboard,
  // Discord roles and draft board ambiguous.
  const siblings = await db.query.teams.findMany({ where: eq(teams.eventId, id) });
  if (siblings.some((t) => t.name.trim().toLowerCase() === String(name).trim().toLowerCase())) {
    return NextResponse.json({ error: `A team named "${String(name).trim()}" already exists in this event.` }, { status: 409 });
  }

  const captainUserIdInt =
    typeof captainUserId === 'number' && Number.isFinite(captainUserId) && captainUserId > 0
      ? captainUserId
      : null;
  // A captain is optional. Captains pick from their own login, so only people who have signed in to
  // Anvil with Discord can be one — and a clan whose roster came from the plugin often has nobody who
  // has yet. Requiring one made "Add team" a dead end for exactly those clans; without a captain the
  // admin picks for the team in the draft, and a captain can be set later from Edit.
  if (captainUserIdInt != null) {
    // Confirm the chosen user actually exists before we trust the FK.
    const captainUser = await db.query.users.findFirst({ where: eq(users.id, captainUserIdInt) });
    if (!captainUser) {
      return NextResponse.json({ error: 'Captain user not found.' }, { status: 404 });
    }
    // One captaincy per person per event — lib/teamCaptain#captainConflict.
    const conflict = await captainConflict(id, captainUserIdInt);
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
  }

  // captain_password is a legacy column we no longer read or hand out — but the live
  // DB may still have it as NOT NULL until migration 0019 lands. Stuff a random byte
  // string in regardless so the insert succeeds on either schema. The column is
  // strictly inert; no auth flow consults it anymore.
  const placeholderPassword = crypto.randomBytes(16).toString('hex');

  const [team] = await db.insert(teams).values({
    eventId: id,
    name,
    color,
    captainPassword: placeholderPassword,
    captainUserId: captainUserIdInt,
  }).returning();

  // Seat the captain on their own team (if they're a contestant in this event) so they show
  // in the roster and don't sit in the draft pool waiting to be picked onto themselves. When that
  // can't happen the team is still created — the reason rides back with it, because a captain who
  // was quietly not entered finds out by being told to go and sign up.
  const seat = captainUserIdInt != null ? await placeCaptainOnTeam(id, team.id, captainUserIdInt) : null;

  // If a draft order was already saved, fold the new team in (at the end) so the order
  // never silently drops teams created after it was first set.
  if (eventRow.draftOrder) {
    try {
      const order: number[] = JSON.parse(eventRow.draftOrder);
      const validIds = new Set(siblings.map((t) => t.id));
      const nextOrder = [...order.filter((tid) => validIds.has(tid)), team.id];
      await db.update(events).set({ draftOrder: JSON.stringify(nextOrder) }).where(eq(events.id, id));
    } catch {
      // Unparseable legacy value — leave it; set-order will overwrite it.
    }
  }

  const { captainPassword: _, ...safeTeam } = team;
  return NextResponse.json({ ...safeTeam, captainNotice: seat ? captainSeatNotice(seat) : null }, { status: 201 });
}

export async function DELETE(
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
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const { searchParams } = new URL(request.url);
  const teamId = searchParams.get('teamId');

  if (!teamId) {
    return NextResponse.json({ error: 'teamId query parameter required' }, { status: 400 });
  }

  const tId = parseInt(teamId, 10);

  // Same freeze as team creation, and the same correction — see the note there.
  const eventRow = await db.query.events.findFirst({ where: eq(events.id, eId) });
  if (eventRow && isDraftInProgress(eventRow.draftStatus)) {
    return NextResponse.json(
      { error: 'Teams are locked while the draft is running. Complete or reset it to remove a team.' },
      { status: 409 },
    );
  }

  await db.delete(teams).where(and(eq(teams.id, tId), eq(teams.eventId, eId)));

  // Scrub the deleted team from any saved draft order — otherwise the order keeps a
  // ghost id and the setup UI reports "order set" while missing real teams.
  if (eventRow?.draftOrder) {
    try {
      const order: number[] = JSON.parse(eventRow.draftOrder);
      const nextOrder = order.filter((id) => id !== tId);
      await db
        .update(events)
        .set({ draftOrder: nextOrder.length > 0 ? JSON.stringify(nextOrder) : null })
        .where(eq(events.id, eId));
    } catch {
      // Unparseable legacy value — leave it; set-order will overwrite it.
    }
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
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const { teamId, name, color, captainUserId } = await request.json();

  if (!teamId) {
    return NextResponse.json({ error: 'teamId is required' }, { status: 400 });
  }

  // Check auth: admin or captain of this team
  const isAdmin = await verifyAdmin();
  const captain = isAdmin ? null : await verifyCaptain();
  // The captain by their Discord sign-in, which is how captains work now; the cookie is the old way.
  const isTeamCaptain = isAdmin
    ? false
    : captain?.teamId === teamId || (Number.isInteger(teamId) && !!(await resolveTeamMembership(eId, teamId))?.isCaptain);

  if (!isAdmin && !isTeamCaptain) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verify team belongs to this event
  const team = await db.query.teams.findFirst({
    where: and(eq(teams.id, teamId), eq(teams.eventId, eId)),
  });
  if (!team) {
    return NextResponse.json({ error: 'Team not found' }, { status: 404 });
  }

  const event = await db.query.events.findFirst({
    where: eq(events.id, eId),
  });
  const now = new Date();
  const eventStarted = event?.startDate && new Date(event.startDate) <= now;

  // Captains may rebrand before the event goes live as long as a draft is not actively assembling
  // the roster. Directly assigned teams never enter a completed-draft state, so requiring that flag
  // would permanently lock their captains out. Admins can edit any time.
  if (!isAdmin) {
    if (event && isDraftInProgress(event.draftStatus)) {
      return NextResponse.json(
        { error: 'Team name and color are locked while the draft is in progress.' },
        { status: 403 },
      );
    }
    if (eventStarted) {
      return NextResponse.json(
        { error: 'Team name and color are locked once the event starts.' },
        { status: 403 },
      );
    }
  }

  const updateData: { name?: string; color?: string; captainUserId?: number } = {};
  if (captainUserId !== undefined) {
    // Reassigning the captain seat is an admin call — captains can rebrand, not hand off.
    if (!isAdmin) {
      return NextResponse.json({ error: 'Only admins can change the team captain.' }, { status: 403 });
    }
    if (typeof captainUserId !== 'number' || !Number.isFinite(captainUserId) || captainUserId <= 0) {
      return NextResponse.json({ error: 'captainUserId must be a user id.' }, { status: 400 });
    }
    const captainUser = await db.query.users.findFirst({ where: eq(users.id, captainUserId) });
    if (!captainUser) {
      return NextResponse.json({ error: 'Captain user not found.' }, { status: 404 });
    }
    const conflict = await captainConflict(eId, captainUserId, teamId);
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
    updateData.captainUserId = captainUserId;
  }
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 50) {
      return NextResponse.json({ error: 'Team name must be 1–50 characters.' }, { status: 400 });
    }
    updateData.name = name.trim();
  }
  if (color !== undefined) {
    if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color.trim())) {
      return NextResponse.json({ error: 'Color must be a hex value like #d4af37.' }, { status: 400 });
    }
    updateData.color = color.trim().toLowerCase();
  }

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  // Team names stay unique within the event (case-insensitive) — duplicate names make the
  // scoreboard, Discord roles and draft board ambiguous.
  if (updateData.name && updateData.name.toLowerCase() !== team.name.toLowerCase()) {
    const siblings = await db.query.teams.findMany({ where: eq(teams.eventId, eId) });
    if (siblings.some((t) => t.id !== teamId && t.name.trim().toLowerCase() === updateData.name!.toLowerCase())) {
      return NextResponse.json({ error: `A team named "${updateData.name}" already exists in this event.` }, { status: 409 });
    }
  }

  const [updated] = await db
    .update(teams)
    .set(updateData)
    .where(eq(teams.id, teamId))
    .returning();

  // If the captain seat changed, seat the new captain on this team (same rule as create —
  // only when they're an unassigned contestant in the event).
  let captainNotice: string | null = null;
  if (updateData.captainUserId != null && updateData.captainUserId !== team.captainUserId) {
    captainNotice = captainSeatNotice(await placeCaptainOnTeam(eId, teamId, updateData.captainUserId));
  }

  // Mirror the rebrand onto Discord (role name/color + channel names) — fire-and-forget,
  // the site edit must not fail on a Discord hiccup.
  updateTeamDiscordIdentity(teamId).catch(() => {});
  // ...and onto a co-hosted event's own server + planning channels (lib/eventDiscord). The acting
  // clan may rename planning in its own server: the host for a host admin, the team's own clan for its
  // captain. Anyone else's planning follows only where that clan switched team sync on.
  if (updateData.name !== undefined || updateData.color !== undefined) {
    const actingClanId = isAdmin ? event?.clanId : team.clanId ?? undefined;
    updateTeamEventDiscordIdentity(teamId, actingClanId ?? undefined).catch(() => {});
  }

  const { captainPassword: _, ...safeTeam } = updated;
  return NextResponse.json({ ...safeTeam, captainNotice });
}
