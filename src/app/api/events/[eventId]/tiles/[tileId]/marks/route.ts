import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { events, teams, tiles, users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { boardMarkLine, markableItems, parseBoardMark } from '@/lib/boardMarkRules';
import { boardMarkState, markItemGot, recordBoardMark } from '@/lib/boardMarks';
import { atLeast } from '@/lib/clanRoles';
import { eventHasStarted } from '@/lib/completionGate';
import { toggleCompletion } from '@/lib/completionToggle';
import { assertEventEditable } from '@/lib/eventLock';
import { eventForRequest } from '@/lib/eventScope';

// /api/events/<id>/tiles/<tileId>/marks: a clan admin marking a team's progress by hand from the
// tile's window (TileDetailModal), the clan's own version of what platform staff do from
// /staff/boards (POST /api/staff/boards/<id> 'set-done').
//
//   GET   every team on the event: done or not on this tile, and what each has of the tile's item
//         list (when it has one). Answers only to whoever may mark, so the window shows the
//         controls exactly when they would work.
//   POST  { teamId, action: 'item', itemId, reason? }   one piece of the item list got: a staff
//                                                       credit of what it still needs (lib/boardMarks)
//         { teamId, action: 'done' | 'not-done', reason? }  the whole tile (lib/completionToggle)
//
// WHO: the host clan's admins and up, on the clan's own address: the rule the completions route and
// a credit's "Edit amounts" (PATCH /api/events/<id>/submissions 'set-amount') already keep. A
// co-host's staff, a captain and a moderator get the same 401/403 as anyone else. Every mark lands
// in the clan audit log with the admin's name and the reason.

type Gate = { event: typeof events.$inferSelect; userId: number; name: string };

async function gate(request: Request, eId: number): Promise<Gate | NextResponse> {
  if (!Number.isInteger(eId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // Whose event is this? Ids are global and this one came from the URL.
  const scoped = await eventForRequest(request, eId);
  if (!scoped) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const user = await verifyUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!atLeast(user.role, 'admin')) return NextResponse.json({ error: 'Only a clan admin can mark progress by hand' }, { status: 403 });
  // clan-scope: this clan -- eId was matched to the request's clan by eventForRequest above.
  const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const u = await db.query.users.findFirst({ where: eq(users.id, user.userId), columns: { displayName: true, discordUsername: true } });
  return { event, userId: user.userId, name: u?.displayName || u?.discordUsername || user.username || 'An admin' };
}

async function tileOf(eId: number, tileId: string) {
  const tId = parseInt(tileId, 10);
  if (!Number.isInteger(tId)) return null;
  return (await db.query.tiles.findFirst({ where: and(eq(tiles.id, tId), eq(tiles.eventId, eId)) })) ?? null;
}

export async function GET(request: Request, { params }: { params: Promise<{ eventId: string; tileId: string }> }) {
  const { eventId, tileId } = await params;
  const eId = parseInt(eventId, 10);
  const g = await gate(request, eId);
  if (g instanceof NextResponse) return g;
  const tile = await tileOf(eId, tileId);
  if (!tile) return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  return NextResponse.json(await boardMarkState(eId, tile));
}

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string; tileId: string }> }) {
  const { eventId, tileId } = await params;
  const eId = parseInt(eventId, 10);
  const g = await gate(request, eId);
  if (g instanceof NextResponse) return g;
  const parsed = parseBoardMark(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const mark = parsed.value;

  // Finished events are read-only unless the clan unlocked them (lib/eventLock).
  const locked = await assertEventEditable(eId);
  if (locked) return locked;

  const [tile, team] = await Promise.all([
    tileOf(eId, tileId),
    db.query.teams.findFirst({ where: and(eq(teams.id, mark.teamId), eq(teams.eventId, eId)) }),
  ]);
  if (!tile) return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  if (!team) return NextResponse.json({ error: 'That team is not on this board' }, { status: 404 });
  const names = { team: team.name, tile: tile.label };

  if (mark.action === 'item') {
    const item = markableItems(tile.itemRequirements).find((it) => it.itemId === mark.itemId);
    if (!item) return NextResponse.json({ error: 'That item is not part of this tile' }, { status: 400 });
    // As any credit: nothing counts before the event starts (the completions toggle refuses it too).
    if (!eventHasStarted(g.event)) return NextResponse.json({ error: 'Event has not started yet' }, { status: 400 });
    const res = await markItemGot({ tile, teamId: team.id, item, by: g.name, reason: mark.reason });
    if (res.changed) {
      await recordBoardMark({
        event: g.event,
        actorUserId: g.userId,
        by: g.name,
        line: boardMarkLine({ kind: 'item', itemName: item.name, amount: res.amount }, names, mark.reason),
        detail: { change: 'item_marked_got', tileId: tile.id, teamId: team.id, itemId: item.itemId, amount: res.amount, submissionId: res.submissionId, reason: mark.reason },
      });
    }
    return NextResponse.json({ ok: true, ...res });
  }

  // The whole tile: the clan's own toggle, as an admin (rules blocks bypassed, never the start block).
  const done = mark.action === 'done';
  const existing = await db.query.completions.findFirst({ where: (c, { and: all, eq: is }) => all(is(c.teamId, team.id), is(c.tileId, tile.id)) });
  if (!!existing === done) return NextResponse.json({ ok: true, changed: false, action: done ? 'added' : 'removed' });
  const res = await toggleCompletion({ eId, event: g.event, team, tile, isAdmin: true, clanId: g.event.clanId });
  if (!res.ok) return res;
  await recordBoardMark({
    event: g.event,
    actorUserId: g.userId,
    by: g.name,
    line: boardMarkLine({ kind: mark.action }, names, mark.reason),
    detail: { change: done ? 'marked_done' : 'marked_not_done', tileId: tile.id, teamId: team.id, reason: mark.reason },
  });
  const body = (await res.json()) as Record<string, unknown>;
  return NextResponse.json({ ok: true, changed: true, ...body });
}
