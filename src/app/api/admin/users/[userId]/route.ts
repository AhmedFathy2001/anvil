import { NextResponse } from 'next/server';
import { verifyUser } from '@/lib/auth';
import { db } from '@/db';
import { clanAuditLog, clanStaff, eventEditors, events, users } from '@/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { atLeast, canGrantRole, canModify, type ClanRole } from '@/lib/clanRoles';
import { clanGrant, hasClanPresence } from '@/lib/clanGrants';
import { requireClanFromRequest } from '@/lib/clanContext';

const SETTABLE_ROLES = new Set<ClanRole>(['admin', 'treasurer', 'moderator', 'member']);

/**
 * Set someone's role IN THIS CLAN.
 *
 * The grant is a clan_staff row, not a column on the user: being an admin here must confer nothing
 * anywhere else, and a role written onto the person would confer it everywhere at once.
 *
 * Two escalation guards, both server-side because the UI cannot be the check: nobody may hand out a
 * role at or above their own, and nobody may modify someone at or above their own grade. Without the
 * first, a moderator's first act is to promote themselves; without the second, two admins can demote
 * each other.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const clan = await requireClanFromRequest(request);
  if (!clan) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { userId } = await params;
  const targetId = parseInt(userId, 10);
  if (!Number.isInteger(targetId)) return NextResponse.json({ error: 'Bad id' }, { status: 400 });

  // Only someone this clan can see: a grant or a seat here. Any user id was accepted, so an admin of
  // any clan — and anyone can found a clan — could reach every account on Anvil.
  if (!(await hasClanPresence(clan.id, targetId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const { displayName, role, canEditTiles, canEditGuides, canCreateEvents, canEditSettings } = await request.json();

  // The name is the person's Anvil account, shown in every clan they're in — not this clan's to set.
  if (displayName !== undefined) {
    return NextResponse.json({ error: "A person's name belongs to their Anvil account — only they can change it" }, { status: 403 });
  }

  if (role !== undefined && !SETTABLE_ROLES.has(role)) {
    return NextResponse.json({ error: 'Role must be admin, treasurer, moderator, or member' }, { status: 400 });
  }

  const existing = await clanGrant(clan.id, targetId);
  // The stored flag, not the derived one: clanGrant reports guide authoring as true for every admin,
  // and writing that back would leave it set after a demotion.
  const existingRow = await db.query.clanStaff.findFirst({
    where: and(eq(clanStaff.clanId, clan.id), eq(clanStaff.userId, targetId)),
    columns: { canEditGuides: true, canEditTiles: true, canCreateEvents: true, canEditSettings: true },
  });

  // The owner's grant is locked — it moves only through the transfer-ownership flow, so the person
  // who set the clan up cannot be demoted by an admin they appointed.
  if (existing?.isOwner && role !== undefined) {
    return NextResponse.json(
      { error: "Cannot change the owner's role — transfer ownership instead" },
      { status: 403 },
    );
  }

  // Never act on a peer or a superior.
  if (!canModify(session.role, existing?.role ?? 'member')) {
    return NextResponse.json({ error: 'You cannot modify someone at or above your own role' }, { status: 403 });
  }
  // Never hand out a role at or above your own.
  if (role !== undefined && !canGrantRole(session.role, role)) {
    return NextResponse.json({ error: 'You cannot grant a role at or above your own' }, { status: 403 });
  }

  // The clan must keep an admin. Counted within this clan — another clan's admins are no help here.
  if (role !== undefined && role !== 'admin' && existing && atLeast(existing.role, 'admin')) {
    const admins = await db
      .select({ userId: clanStaff.userId })
      .from(clanStaff)
      .where(and(eq(clanStaff.clanId, clan.id), inArray(clanStaff.role, ['admin', 'owner'])));
    if (admins.length <= 1) {
      return NextResponse.json({ error: 'Cannot demote the last admin' }, { status: 400 });
    }
  }

  const wantsGrant = role !== undefined || canEditTiles !== undefined || canEditGuides !== undefined || canCreateEvents !== undefined || canEditSettings !== undefined;
  if (wantsGrant) {
    const nextRole: ClanRole = (role ?? existing?.role ?? 'member') as ClanRole;
    // Creating events rides on editing tiles: ticking it ticks tiles too, and unticking tiles takes it away.
    const nextCreate =
      canEditTiles === false
        ? false
        : canCreateEvents !== undefined
          ? canCreateEvents === true
          : existingRow?.canCreateEvents === true && existingRow.canEditTiles;
    const nextCanEdit = nextCreate || (canEditTiles !== undefined ? canEditTiles === true : existing?.canEditTiles === true);
    const nextGuides =
      canEditGuides !== undefined ? canEditGuides === true : existingRow?.canEditGuides === true;
    const nextSettings = canEditSettings !== undefined ? canEditSettings === true : existingRow?.canEditSettings === true;
    // Event settings alone change nothing else: the rest here is partly worked out from the role and the
    // one-board jobs, and saving that would leave a one-board editor every board's tiles for good.
    const more = role !== undefined || canEditTiles !== undefined || canEditGuides !== undefined || canCreateEvents !== undefined;
    await db
      .insert(clanStaff)
      .values({
        clanId: clan.id,
        userId: targetId,
        role: nextRole,
        canEditTiles: nextCanEdit,
        canEditGuides: nextGuides,
        canCreateEvents: nextCreate,
        canEditSettings: nextSettings,
        // A manual role pick supersedes board scoping: picking a tier here always means clan-wide
        // reach. Board scoping is established only through the Boards control.
        editorScope: 'all',
      })
      .onConflictDoUpdate({
        target: [clanStaff.clanId, clanStaff.userId],
        set: {
          canEditSettings: nextSettings,
          ...(more ? { role: nextRole, canEditTiles: nextCanEdit, canEditGuides: nextGuides, canCreateEvents: nextCreate, editorScope: 'all' } : {}),
        },
      });
  }

  if (!wantsGrant) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  // Board grants are purged on any role change: they only make sense for a scoped editor, and a
  // leftover grant on a demoted member would still pass verifyTileEditorForEvent (the tile APIs
  // aren't behind middleware). Board editing must be re-granted afterwards.
  //
  // THIS CLAN'S boards only. It deleted every grant the person held anywhere, so changing someone's
  // role here silently took away the board another clan had handed them.
  if (role !== undefined && role !== existing?.role) {
    await db
      .delete(eventEditors)
      .where(
        and(
          eq(eventEditors.userId, targetId),
          inArray(eventEditors.eventId, db.select({ id: events.id }).from(events).where(eq(events.clanId, clan.id))),
        ),
      );

    db.insert(clanAuditLog)
      .values({
        clanId: clan.id,
        eventType: role === 'member' ? 'demoted' : (existing?.role ?? 'member') === 'member' ? 'promoted' : 'role_changed',
        oldValue: JSON.stringify({ userId: targetId, role: existing?.role ?? 'member' }),
        newValue: JSON.stringify({ userId: targetId, role }),
        actorUserId: session.userId > 0 ? session.userId : null,
      })
      .catch(() => {});
  }

  const [updatedUser] = await db
    .select({ id: users.id, displayName: users.displayName, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, targetId));
  if (!updatedUser) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const grant = await clanGrant(clan.id, targetId);
  return NextResponse.json({ ...updatedUser, role: grant?.role ?? 'member' });
}

/**
 * Deleting a site account is not a clan's power. The account is the person's across every clan they
 * play in; a clan removes their seat (roster) or bans them here, and Anvil staff handle the rest.
 * This used to delete any user id on the platform for any clan admin.
 */
export async function DELETE() {
  return NextResponse.json(
    { error: 'Site accounts are managed by Anvil. Remove their roster seat or ban them from this clan instead.' },
    { status: 403 },
  );
}
