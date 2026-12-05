import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { tiles, users } from '@/db/schema';
import { verifyTileEditorForEvent } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { assertEventEditable } from '@/lib/eventLock';
import { eventForRequest } from '@/lib/eventScope';
import { STAFF_HIDE_ERROR, raceTileHiddenForAuthoring } from '@/lib/raceHideAheadDb';
import { recordStaffBoardEdit, staffBoardEditor, staffLockGate, type StaffBoardEditor } from '@/lib/staffBoardEdit';
import { ClearRefused, clearTileCredits, countTileCredits, listTileCredits, teamInEvent } from '@/lib/tileCreditClear';
import { clearLine, parseClearRequest } from '@/lib/tileCreditClearRules';

// /api/events/<id>/tiles/<tileId>/credits — a tile's credits, for "Clear credits" in the tile editor.
//
//   GET            the credits (the picker's list), the event's teams and the tile's completions
//   GET ?count=1   just how many credits the tile holds (the editor's guard on a change of kind)
//   POST           { teamId?: number | null, keepIds?: number[] } — remove every credit on the tile
//                  (one team's, or all teams'), except the kept ones, and work the completions out
//                  again (lib/tileCreditClear). The removed rows are kept in the clan audit log.
//
// Clan admins who may edit the board's tiles (verifyTileEditorForEvent, then admin: a board editor
// or a moderator may not wipe a tile's credits), or platform staff on the apex from /staff/boards
// (lib/staffBoardEdit), who also land in the staff access log.

type Actor = { userId: number; name: string; staff: StaffBoardEditor | null };

async function gate(request: Request, eId: number): Promise<{ actor: Actor; event: { id: number; clanId: number; name: string } } | NextResponse> {
  if (!Number.isInteger(eId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const scoped = await eventForRequest(request, eId);
  // Platform staff only on the apex, never on a clan's own address (the clan's rules answer there).
  const staff = scoped ? null : await staffBoardEditor(eId);
  if (!scoped && !staff) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (staff) return { actor: { userId: staff.actor.user.userId, name: staff.signature, staff }, event: staff.event };
  const editor = await verifyTileEditorForEvent(eId, 'edit');
  if (!editor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!atLeast(editor.role, 'admin')) {
    return NextResponse.json({ error: 'Only a clan admin can clear a tile’s credits' }, { status: 403 });
  }
  const u = await db.query.users.findFirst({ where: eq(users.id, editor.userId), columns: { displayName: true, discordUsername: true } });
  return { actor: { userId: editor.userId, name: u?.displayName || u?.discordUsername || editor.username || 'An admin', staff: null }, event: scoped! };
}

async function tileOf(eId: number, tileId: string, actor: Actor) {
  const tId = parseInt(tileId, 10);
  if (!Number.isInteger(tId)) return null;
  const tile = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tId), eq(tiles.eventId, eId)) });
  if (!tile) return null;
  // A combo's part is cleared with its combo; the editor opens the combo.
  if (tile.parentTileId != null && tile.easeLevel == null) return 'part' as const;
  // "Also hide from event staff" (lib/raceHideAhead): a tile shown as "?" is not the admin's to clear.
  if (!actor.staff) {
    // clan-scope: this clan -- eId was matched to the request's clan by eventForRequest in gate().
    const event = await db.query.events.findFirst({ where: (e, { eq: is }) => is(e.id, eId) });
    if (event && (await raceTileHiddenForAuthoring(event, tile))) return 'hidden' as const;
  }
  return tile;
}

export async function GET(request: Request, { params }: { params: Promise<{ eventId: string; tileId: string }> }) {
  const { eventId, tileId } = await params;
  const eId = parseInt(eventId, 10);
  const g = await gate(request, eId);
  if (g instanceof NextResponse) return g;
  const tile = await tileOf(eId, tileId, g.actor);
  if (!tile) return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  if (tile === 'hidden') return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });
  if (tile === 'part') return NextResponse.json({ error: 'That tile is part of a combo: open the combo.' }, { status: 400 });
  if (new URL(request.url).searchParams.get('count') === '1') {
    return NextResponse.json({ count: await countTileCredits(tile) });
  }
  return NextResponse.json(await listTileCredits(tile));
}

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string; tileId: string }> }) {
  const { eventId, tileId } = await params;
  const eId = parseInt(eventId, 10);
  const g = await gate(request, eId);
  if (g instanceof NextResponse) return g;
  const parsed = parseClearRequest(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const req = parsed.value;

  // Finished events are read-only unless the clan unlocked them (lib/eventLock); staff may override
  // by saying so, and the override is written into the trail.
  let lockOverridden = false;
  if (g.actor.staff) {
    const lock = staffLockGate(g.actor.staff.event, req.overrideLock);
    if (lock.response) return lock.response;
    lockOverridden = lock.decision === 'overridden';
  } else {
    const locked = await assertEventEditable(eId);
    if (locked) return locked;
  }

  const tile = await tileOf(eId, tileId, g.actor);
  if (!tile) return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  if (tile === 'hidden') return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });
  if (tile === 'part') return NextResponse.json({ error: 'That tile is part of a combo: clear the combo.' }, { status: 400 });
  if (req.teamId != null && !(await teamInEvent(eId, req.teamId))) {
    return NextResponse.json({ error: 'That team is not on this board' }, { status: 404 });
  }

  let result;
  try {
    result = await clearTileCredits({ event: g.event, tile, teamId: req.teamId, keepIds: req.keepIds, actorUserId: g.actor.userId, actorName: g.actor.name });
  } catch (err) {
    if (err instanceof ClearRefused) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }

  if (g.actor.staff && result.removed > 0) {
    const teamName = req.teamId != null ? (await db.query.teams.findFirst({ where: (t, { eq: is }) => is(t.id, req.teamId!), columns: { name: true } }))?.name ?? null : null;
    const line = clearLine({ tileLabel: tile.label, teamName, removed: result.removed, kept: result.kept, completionsRemoved: result.completionsRemoved });
    await recordStaffBoardEdit({
      editor: g.actor.staff,
      line: lockOverridden ? `${line} (finished event, lock overridden)` : line,
      detail: { change: 'credits_cleared', tileId: tile.id, teamId: req.teamId, removed: result.removed, kept: result.kept, completionsRemoved: result.completionsRemoved, backupAuditId: result.auditId, lockOverridden },
    });
  }
  return NextResponse.json({ ok: true, ...result });
}
