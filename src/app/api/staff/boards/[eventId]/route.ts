import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventParticipants, submissions, teams, tiles } from '@/db/schema';
import { toggleCompletion } from '@/lib/completionToggle';
import { recordStaffBoardEdit, staffBoardEditor, staffLockGate } from '@/lib/staffBoardEdit';
import { describeStaffChange, parseStaffBoardAction } from '@/lib/staffBoardEditRules';
import { applyCreditAmount, creditInEvent } from '@/lib/submissionAmount';
import { removeSubmission } from '@/lib/submissionRemoval';

// POST /api/staff/boards/<id> — platform staff correcting one clan board's progress from
// /staff/boards/<id>: a credit's amount, a credit removed (with a reason), a tile marked done or not
// done for a team. Tile edits themselves go through the clan's own tiles route (PUT
// /api/events/<id>/tiles), which lets staff in on the apex the same way (lib/staffBoardEdit).
//
// 'staff' and up only; support gets the same 404 as everyone else. Every id is checked against THIS
// event, a finished event needs `overrideLock: true`, and every change is written to the staff log
// and the clan's own audit log (lib/staffBoardEdit recordStaffBoardEdit), on top of the trail the
// shared function already leaves (the credit's note, the Discord removal post).

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const staff = await staffBoardEditor(Number((await params).eventId));
  if (!staff) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { event } = staff;

  const parsed = parseStaffBoardAction(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const a = parsed.value;

  const lock = staffLockGate(event, a.overrideLock);
  if (lock.response) return lock.response;
  const lockOverridden = lock.decision === 'overridden';

  if (a.action === 'set-amount') {
    const row = await creditInEvent(event.id, a.submissionId);
    if (!row) return NextResponse.json({ error: 'That credit is not on this board' }, { status: 404 });
    const names = await namesOf(event.id, row.tileId, row.teamId);
    const changed = await applyCreditAmount(row, a.amount, staff.signature);
    if (changed) {
      await recordStaffBoardEdit({
        editor: staff,
        line: describeStaffChange({ kind: 'amount', team: names.team, tile: names.tile, before: row.amount, after: a.amount }, { reason: a.reason, lockOverridden }),
        detail: { change: 'credit_amount', submissionId: row.id, tileId: row.tileId, teamId: row.teamId, before: row.amount, after: a.amount, reason: a.reason, lockOverridden },
      });
    }
    return NextResponse.json({ ok: true, changed, amount: a.amount });
  }

  if (a.action === 'remove') {
    // clan-scope: global -- matched to this event's tile just below before anything is done with it.
    const submission = await db.query.submissions.findFirst({ where: eq(submissions.id, a.submissionId) });
    // clan-scope: global -- the tile must be THIS event's: the submission id came from the caller.
    const tile = submission ? await db.query.tiles.findFirst({ where: and(eq(tiles.id, submission.tileId), eq(tiles.eventId, event.id)) }) : null;
    if (!submission || !tile) return NextResponse.json({ error: 'That credit is not on this board' }, { status: 404 });
    const names = await namesOf(event.id, tile.id, submission.teamId);
    const player = submission.creditPlayerId ?? submission.playerId;
    const playerName = player
      ? (await db.select({ name: eventParticipants.name }).from(eventParticipants).where(and(eq(eventParticipants.id, player), eq(eventParticipants.eventId, event.id))).limit(1))[0]?.name ?? null
      : null;
    // The clan's own removal (lib/submissionRemoval): delete, completion worked out again, the
    // Discord post marked removed with who and why: "Name (Anvil staff)", role 'platform staff'.
    const sync = await removeSubmission({ submission, tile, clanId: event.clanId, deletedBy: staff.signature, deletedByRole: 'platform staff', reason: a.reason });
    await recordStaffBoardEdit({
      editor: staff,
      line: describeStaffChange({ kind: 'remove', team: names.team, tile: names.tile, amount: submission.amount, player: playerName }, { reason: a.reason, lockOverridden }),
      detail: { change: 'credit_removed', submissionId: submission.id, tileId: tile.id, teamId: submission.teamId, amount: submission.amount, imageUrl: submission.imageUrl, reason: a.reason, lockOverridden },
    });
    return NextResponse.json({ ok: true, sync });
  }

  // set-done: the team and the tile must both be this event's.
  const [team, tile] = await Promise.all([
    db.query.teams.findFirst({ where: and(eq(teams.id, a.teamId), eq(teams.eventId, event.id)) }),
    db.query.tiles.findFirst({ where: and(eq(tiles.id, a.tileId), eq(tiles.eventId, event.id)) }),
  ]);
  if (!team || !tile) return NextResponse.json({ error: 'That team or tile is not on this board' }, { status: 404 });
  const existing = await db.query.completions.findFirst({ where: and(eq(completions.teamId, team.id), eq(completions.tileId, tile.id)) });
  if (!!existing === a.done) return NextResponse.json({ ok: true, changed: false, action: a.done ? 'added' : 'removed' });
  // The clan admin's own toggle (lib/completionToggle), as an admin: rules blocks bypassed, the
  // completion announced in the clan's Discord as any admin's would be.
  const res = await toggleCompletion({ eId: event.id, event, team, tile, isAdmin: true, clanId: event.clanId });
  if (!res.ok) return res;
  await recordStaffBoardEdit({
    editor: staff,
    line: describeStaffChange({ kind: 'done', team: team.name, tile: tile.label, done: a.done }, { reason: a.reason, lockOverridden }),
    detail: { change: a.done ? 'marked_done' : 'marked_not_done', tileId: tile.id, teamId: team.id, reason: a.reason, lockOverridden },
  });
  return res;
}

/** The team and tile as the trail names them. Both are this event's (checked by the caller). */
async function namesOf(eventId: number, tileId: number, teamId: number): Promise<{ tile: string; team: string }> {
  const [tile, team] = await Promise.all([
    db.query.tiles.findFirst({ where: and(eq(tiles.id, tileId), eq(tiles.eventId, eventId)), columns: { label: true } }),
    db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eventId)), columns: { name: true } }),
  ]);
  return { tile: tile?.label ?? `tile ${tileId}`, team: team?.name ?? `team ${teamId}` };
}
