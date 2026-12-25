import { restoreSeatByStaff } from '@/lib/guestAdmission';
import { NextResponse } from 'next/server';
import { pathOf } from '@/lib/characterState';
import { verifyAdminOrModerator } from '@/lib/auth';
import { db } from '@/db';
import { requireClan, requireClanFromRequest } from '@/lib/clanContext';
import { accounts, clanBans, clanMemberships, clanRoster, clanStaff, users } from '@/db/schema';
import { findOrCreateAccount, findOrCreateSeat, findRosterSeat } from '@/lib/roster';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { normalizeRsn } from '@/lib/auth';
import { latestClanReportByAccount } from '@/lib/characterReports';
import { BANNED_RESEAT, isBannedFromClan } from '@/lib/clanBans';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { rosterClanSeat } from '@/lib/seatScope';
import { staffEnteredDiscordLink } from '@/lib/discordLink';
import { DISCORD_ID_ADMIN_ONLY, rosterDiscordIdWrite } from '@/lib/discordRoleSafety';

// GET — list all clan members (active + departed) for the admin roster view.
export async function GET(request: Request) {
  // Moderator tier — the same gate as adding, editing and removing on this roster (POST/PUT/DELETE
  // below). A clan treasurer is in that tier ("everything a moderator can do, plus fees"); it used to
  // be refused the LIST while being allowed to edit the rows on it. A board-only grant is not.
  const user = await verifyAdminOrModerator();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const clan = await requireClanFromRequest(request);
  if (!clan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const rows = await db
    .select()
    .from(clanRoster)
    // The roster and the guest list: event players (lib/eventPlayers) are on "Past viewers" instead.
    .where(and(eq(clanRoster.clanId, clan.id), rosterClanSeat()))
    .orderBy(desc(clanRoster.joinedAt));

  // Resolve ban state + authoritative Discord id (users.discordId beats the legacy
  // clan_members.discordId column) so the roster can show/toggle the ban.
  // Found by PERSON, and keyed by person. A seat names the person who owns its account, and
  // users.id is a different sequence — matching it against a person id finds the wrong login.
  const personIds = [...new Set(rows.map((r) => r.playerId).filter((v): v is number => v != null))];
  const userRows = personIds.length
    ? await db
        .select({ id: users.id, playerId: users.playerId, discordId: users.discordId })
        .from(users)
        .where(inArray(users.playerId, personIds))
    : [];

  // From clan_bans, not users.banned. The button beside a member asks "is this person barred from
  // THIS clan" — reading the platform-level flag would answer a different question, and would show
  // "not banned" for someone this clan had just banned.
  const banRows = personIds.length
    ? await db
        .select({ playerId: clanBans.playerId })
        .from(clanBans)
        .where(and(eq(clanBans.clanId, clan.id), inArray(clanBans.playerId, personIds), isNull(clanBans.liftedAt)))
    : [];
  const bannedIds = new Set(banRows.map((b) => b.playerId));
  const userDiscordId = new Map(userRows.map((u) => [u.playerId, u.discordId]));
  // Person -> login. A seat names the PERSON who owns its account; `clan_roster` has no user column
  // and never did, so the row spread below carried no `userId` at all and the badge that reads it
  // drew "Roster only" on every member of every clan — 215 of 215, with "0 linked" above them, on a
  // roster where 117 accounts were reachable from a login. The join was already being made here for
  // the Discord id; it just was not being handed back.
  const userIdByPerson = new Map(userRows.map((u) => [u.playerId, u.id]));

  // The role shown beside a member is their role IN THIS CLAN. Read from the grants rather than the
  // person, so the roster of one clan never advertises someone's standing in another.
  const grants = userRows.length
    ? await db
        .select({ userId: clanStaff.userId, role: clanStaff.role })
        .from(clanStaff)
        .where(
          and(
            eq(clanStaff.clanId, clan.id),
            inArray(clanStaff.userId, userRows.map((u) => u.id)),
          ),
        )
    : [];
  const roleByUserId = new Map(grants.map((g) => [g.userId, g.role]));
  const userRole = new Map(userRows.map((u) => [u.playerId, roleByUserId.get(u.id) ?? 'member']));

  // Effective Discord id per member: users.discordId beats the legacy clan_members.discordId column.
  const effectiveDiscordId = (r: (typeof rows)[number]): string | null =>
    (r.playerId != null ? userDiscordId.get(r.playerId) : null) ?? r.discordId ?? null;

  // Where each character this clan reported to Anvil stands (waiting / done / reverted …) — this
  // clan's own reports only (lib/characterReports clanReports).
  const reports = await latestClanReportByAccount(clan.id, [...new Set(rows.map((r) => r.accountId))]);
  // Play the plugin didn't see (lib/pluginDropoff): when the hiscores last moved, and when they moved
  // past what the plugin pushed. Read beside the roster view rather than added to it.
  const accountIds = [...new Set(rows.map((r) => r.accountId))];
  // clan-scope: this clan -- the accounts behind this clan's own roster rows, read just above.
  const activity = accountIds.length
    ? await db.select({ id: accounts.id, statsChangedAt: accounts.statsChangedAt, unseenPlayAt: accounts.unseenPlayAt }).from(accounts).where(inArray(accounts.id, accountIds))
    : [];
  const activityOf = new Map(activity.map((a) => [a.id, a]));
  // The in-game join date the roster sync carries, so a brand-new member at no activity is not read
  // as inactive (lib/rosterActivity joinedMs).
  const seatIds = rows.map((r) => r.id);
  // clan-scope: this clan -- its own seats, read just above.
  const joinRows = seatIds.length
    ? await db
        .select({ id: clanMemberships.id, d: clanMemberships.ingameJoinedOn })
        .from(clanMemberships)
        .where(and(eq(clanMemberships.clanId, clan.id), inArray(clanMemberships.id, seatIds)))
    : [];
  const ingameJoinedOf = new Map(joinRows.map((j) => [j.id, j.d]));
  // A guest seat whose person also holds a member seat here, still in: somebody's alt.
  const memberPeople = new Set(rows.filter((r) => r.kind === 'member' && !r.leftAt && r.playerId != null).map((r) => r.playerId));

  return NextResponse.json(
    rows.map((r) => {
      const did = effectiveDiscordId(r);
      return {
        ...r,
        // The roster UI speaks isGuest; the database speaks kind. Translated here rather than
        // spread through, because spreading the row is what quietly dropped it: the client read
        // `isGuest`, got undefined, and drew every guest as a member.
        isGuest: r.kind === 'guest' ? 1 : 0,
        userId: r.playerId != null ? userIdByPerson.get(r.playerId) ?? null : null,
        userBanned: r.playerId != null && bannedIds.has(r.playerId),
        userRole: r.playerId != null ? userRole.get(r.playerId) ?? null : null,
        effectiveDiscordId: did,
        anvilReport: reports.get(r.accountId) ?? null,
        // How the character came in (lib/characterState pathChip): only for one somebody has claimed.
        path: r.claimedAt ? pathOf(r) : null,
        statsChangedAt: activityOf.get(r.accountId)?.statsChangedAt ?? null,
        unseenPlayAt: activityOf.get(r.accountId)?.unseenPlayAt ?? null,
        ingameJoinedOn: ingameJoinedOf.get(r.id) ?? null,
        memberAlt: r.kind === 'guest' && r.playerId != null && memberPeople.has(r.playerId),
      };
    }),
  );
}

// POST — manual add (admin entering a guest / member the plugin can't reach).
export async function POST(request: Request) {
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

  let body: { rsn?: string; discordId?: string; rank?: string; isGuest?: boolean; notes?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const rsn = (body.rsn || '').trim();
  if (!rsn) return NextResponse.json({ error: 'rsn required' }, { status: 400 });

  const clan = await requireClan();
  // A character's Discord id is an admin's or the owner's to set (lib/discordRoleSafety
  // rosterDiscordIdWrite). From a moderator the field is dropped and the rest of the add goes
  // ahead; the response says so.
  const discordWrite = rosterDiscordIdWrite(user.role, body.discordId ?? undefined);
  const discordIgnored = discordWrite.ignored ? { discordIdIgnored: DISCORD_ID_ADMIN_ONLY } : {};
  const rsnNormalized = normalizeRsn(rsn);
  // Scoped to this clan: the same RSN is legitimately on other clans' rosters, and an unscoped lookup
  // would 409 "already in roster" against a member of a clan this admin has nothing to do with.
  // Member/guest seats: an event player's seat is not "in roster", and is never turned into one here.
  const existing = await findRosterSeat(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.rsnNormalized, rsnNormalized), rosterClanSeat()));
  if (existing && !existing.leftAt) {
    return NextResponse.json({ error: 'Already in roster', id: existing.id }, { status: 409 });
  }
  if (existing && existing.leftAt) {
    // Adding by name is another way to re-add a seat: a ban refuses it here too (./[id], ./bulk).
    if (await isBannedFromClan(clan.id, existing.playerId)) return NextResponse.json({ error: BANNED_RESEAT }, { status: 409 });
    // The character itself is only this clan's to touch while nobody has claimed it.
    if (existing.claimedAt == null) {
      // A Discord id typed here is stored with its source (lib/discordLink); none typed leaves
      // whatever is stored, and its source, alone.
      const link =
        discordWrite.write
          ? await staffEnteredDiscordLink({ clanId: clan.id, seatId: existing.id, claimed: false, discordId: body.discordId, actor: user })
          : {};
      await db
        .update(accounts)
        .set({ rsn, ...link })
        .where(eq(accounts.id, existing.accountId));
    }
    await restoreSeatByStaff(existing.id);
    await db
      .update(clanMemberships)
      .set({
        rank: body.rank ?? existing.rank,
        kind: body.isGuest ? 'guest' : 'member',
        notes: body.notes ?? existing.notes,
      })
      .where(eq(clanMemberships.id, existing.id));
    return NextResponse.json({ id: existing.id, reactivated: true, ...discordIgnored });
  }

  const account = await findOrCreateAccount({ rsn, rsnNormalized });
  // The ban is on the person, so it covers a character of theirs this clan has never seated.
  if (await isBannedFromClan(clan.id, account.playerId)) return NextResponse.json({ error: BANNED_RESEAT }, { status: 409 });
  if (discordWrite.write && body.discordId && !account.claimedAt) {
    const link = await staffEnteredDiscordLink({ clanId: clan.id, seatId: null, claimed: false, discordId: body.discordId, actor: user });
    await db.update(accounts).set(link).where(eq(accounts.id, account.id));
  }
  // An admin saying so is one of the three ways membership is granted, so this may seat a member.
  const seatId = await findOrCreateSeat(clan.id, account.id, {
    kind: body.isGuest ? 'guest' : 'member',
    source: 'admin',
  });
  await db
    .update(clanMemberships)
    .set({ rank: body.rank ?? null, notes: body.notes ?? null })
    .where(eq(clanMemberships.id, seatId));

  const [seat] = await db
    .select()
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.id, seatId)));
  return NextResponse.json({ ...seat, ...discordIgnored });
}
