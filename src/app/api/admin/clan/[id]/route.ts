import { NextResponse } from 'next/server';
import { seatForRequest } from '@/lib/roster';
import { verifyAdminOrModerator } from '@/lib/auth';
import { db } from '@/db';
import { accounts, clanMemberships } from '@/db/schema';
import { findRosterSeat } from '@/lib/roster';
import { eq } from 'drizzle-orm';
import { isBannedFromClan } from '@/lib/clanBans';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { isEventSeat } from '@/lib/seatKinds';
import { staffEnteredDiscordLink } from '@/lib/discordLink';
import { DISCORD_ID_ADMIN_ONLY, rosterDiscordIdWrite } from '@/lib/discordRoleSafety';

// An event player's seat is not a roster seat — it is managed only under "Past viewers"
// (/api/admin/viewers), never edited, promoted or removed here.
const EVENT_SEAT_REFUSAL = { error: 'That is an event player, not a roster seat — manage it under Past viewers.' };

type UpdatableFields = Partial<{
  rank: string | null;
  discordId: string | null;
  isGuest: boolean;
  notes: string | null;
  rejoin: boolean;
  // Promote this account to the person's primary (main), demoting their other accounts. Drives the
  // default "which account represents this person" for per-person events + team naming.
  setPrimary: boolean;
}>;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // In-game clans only: a creator space has no roster, weeklies or coffer (lib/creatorGuard).
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  // Roster work is moderation: mods add, edit and remove members like admins do. Nothing here can
  // change what someone can DO on the site — UpdatableFields covers rank/notes/guest/primary only,
  // and site roles + the tile-authoring capability are set through /api/admin/staff, which stays
  // admin-only. So a moderator can never promote themselves or anyone else.
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const memberId = Number(id);
  if (!Number.isInteger(memberId)) return NextResponse.json({ error: 'Bad id' }, { status: 400 });

  let body: UpdatableFields;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const existing = await seatForRequest(request, memberId);
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (isEventSeat(existing)) return NextResponse.json(EVENT_SEAT_REFUSAL, { status: 409 });

  // Set-primary is the PERSON's choice — a main is a main in every clan, so one clan's staff picking
  // it for them reached into all the others. They set it on their own profile.
  if (body.setPrimary) {
    return NextResponse.json(
      { error: 'A player picks their own main on their profile. Clan staff manage the roster, not the character.' },
      { status: 403 },
    );
  }

  // Same refusal as re-adding ticked rows (../bulk): a ban is an admin's to lift, not something a
  // moderator undoes by re-adding the seat.
  if (body.rejoin && (await isBannedFromClan(existing.clanId, existing.playerId))) {
    return NextResponse.json({ error: 'They are banned from this clan. An admin has to lift the ban first.' }, { status: 409 });
  }

  // Split by where each field lives: the Discord id belongs to the account, everything else to
  // this clan's seat. An admin editing their own roster must not be able to reach past it.
  const seatPatch: Record<string, unknown> = {};
  if (body.rank !== undefined) seatPatch.rank = body.rank;
  if (body.isGuest !== undefined) seatPatch.kind = body.isGuest ? 'guest' : 'member';
  if (body.notes !== undefined) seatPatch.notes = body.notes;
  if (body.rejoin) seatPatch.leftAt = null;

  // The Discord id is a name-match CACHE on an unclaimed roster entry. Once a person has claimed the
  // character their own Discord login is the answer, and a clan overwriting it would be one clan
  // editing that person everywhere.
  //
  // And it is an admin's or the owner's to set, change or clear (lib/discordRoleSafety
  // rosterDiscordIdWrite): from a moderator the field is dropped, so a link an admin made cannot be
  // overwritten or cleared, and the other fields in the same request are still saved.
  const accountPatch: Record<string, unknown> = {};
  const discordWrite = rosterDiscordIdWrite(user.role, body.discordId);
  if (discordWrite.write) {
    if (existing.claimedAt != null) {
      return NextResponse.json(
        { error: 'This character belongs to a player — their Discord comes from their own login. Report it to Anvil if it is wrong.' },
        { status: 403 },
      );
    }
    // Stored with its source (lib/discordLink): a hand link only when an admin typed a real Discord
    // id; clearing it clears the source too.
    Object.assign(
      accountPatch,
      await staffEnteredDiscordLink({ clanId: existing.clanId, seatId: existing.id, claimed: false, discordId: body.discordId, actor: user }),
    );
  }

  if (Object.keys(seatPatch).length === 0 && Object.keys(accountPatch).length === 0) {
    // The Discord id was the only thing sent, and it was not theirs to change: say that.
    if (discordWrite.ignored) return NextResponse.json({ error: DISCORD_ID_ADMIN_ONLY }, { status: 403 });
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  if (Object.keys(seatPatch).length > 0) {
    await db.update(clanMemberships).set(seatPatch).where(eq(clanMemberships.id, memberId));
  }
  if (Object.keys(accountPatch).length > 0) {
    await db.update(accounts).set(accountPatch).where(eq(accounts.id, existing.accountId));
  }
  return NextResponse.json({ ok: true, ...(discordWrite.ignored ? { discordIdIgnored: DISCORD_ID_ADMIN_ONLY } : {}) });
}

// DELETE — soft-delete (mark as left). Preserves historical references.
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // In-game clans only: a creator space has no roster, weeklies or coffer (lib/creatorGuard).
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  // Roster work is moderation: mods add, edit and remove members like admins do. Nothing here can
  // change what someone can DO on the site — UpdatableFields covers rank/notes/guest/primary only,
  // and site roles + the tile-authoring capability are set through /api/admin/staff, which stays
  // admin-only. So a moderator can never promote themselves or anyone else.
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const memberId = Number(id);
  if (!Number.isInteger(memberId)) return NextResponse.json({ error: 'Bad id' }, { status: 400 });

  // Whose seat is this? The id came from the URL, and removing someone from a roster is not
  // something an admin of a different clan gets to do.
  const seat = await seatForRequest(request, memberId);
  if (!seat) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (isEventSeat(seat)) return NextResponse.json(EVENT_SEAT_REFUSAL, { status: 409 });

  await db
    .update(clanMemberships)
    .set({ leftAt: new Date().toISOString() })
    .where(eq(clanMemberships.id, memberId));

  return NextResponse.json({ ok: true });
}
