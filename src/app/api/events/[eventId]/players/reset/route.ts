import { NextResponse } from 'next/server';
import { eventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { eventParticipants, tiles, submissions, completions, events } from '@/db/schema';
import { and, eq, inArray, or, isNotNull } from 'drizzle-orm';
import { verifyAdmin } from '@/lib/auth';
import { parseContributionSnapshot, buildContributionSnapshot } from '@/lib/statTracking';
import { assertEventEditable } from '@/lib/eventLock';
import { captureStartingStatsSoon } from '@/lib/startingStats';
import { afterPartCompletion } from '@/lib/comboCompletion';
import { withdrawSignupsOfPlayer } from '@/lib/participants';
import { refusePractice } from '@/lib/practiceGuard';

// Reset a single player's participation in an event — the "nuclear" option, minus the whole-team blast
// radius. Per the product decision: this resets THIS player's own progress only. Their solo/individual
// completions (which are 100% theirs) are un-completed, their submissions are voided, and their share is
// stripped from every team-mode tile's frozen contribution split — but the TEAM's completed tiles stay
// completed (we never reopen a team tile just because one member's contribution was pulled). It does NOT
// touch the clan-wide account (no ban). `remove: true` also drops them off the roster (teamId → null).
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  if (!(await verifyAdmin())) {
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
  // `remove` also drops them off the roster (back to the pool). `subOut` keeps them on the team
  // but benched (frozenAt set) so they still show as "subbed out" — a point-clearing sub-out, vs the
  // default freeze which keeps points. `drop` goes further than `remove`: the player row is deleted
  // outright, so they stop appearing (and being counted) anywhere in the event — for enrollments that
  // were a mistake or subs who shouldn't linger in the pool. Mutually exclusive; drop > remove > subOut.
  const { playerId, remove, subOut, drop } = await request.json();
  const pId = parseInt(String(playerId), 10);
  if (!Number.isFinite(pId)) {
    return NextResponse.json({ error: 'playerId is required' }, { status: 400 });
  }

  const player = await db.query.eventParticipants.findFirst({
    where: and(eq(eventParticipants.id, pId), eq(eventParticipants.eventId, eId)),
  });
  if (!player) {
    return NextResponse.json({ error: 'Player not found' }, { status: 404 });
  }

  // Removing from the roster mid-draft would corrupt the snake-pick flow (same guard as the roster PATCH).
  if (remove || drop) {
    const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
    if (event && (event.draftStatus === 'active' || event.draftStatus === 'paused')) {
      return NextResponse.json({ error: 'Cannot remove a player while the draft is in progress.' }, { status: 409 });
    }
  }

  // Every tile row, combo parts included: a part's credits and completions are the player's too.
  const eventTiles = await db
    .select({ id: tiles.id, parentTileId: tiles.parentTileId, label: tiles.label })
    .from(tiles)
    .where(eq(tiles.eventId, eId));
  const tileIds = eventTiles.map((t) => t.id);
  const partById = new Map(eventTiles.filter((t) => t.parentTileId != null).map((t) => [t.id, t]));

  let voidedSubmissions = 0;
  let removedCompletions = 0;
  let strippedFromSplits = 0;

  if (tileIds.length > 0) {
    // 1. Void their submissions on this event (whether they uploaded them or were credited).
    const delSubs = await db
      .delete(submissions)
      .where(
        and(
          inArray(submissions.tileId, tileIds),
          or(eq(submissions.playerId, pId), eq(submissions.creditPlayerId, pId)),
        ),
      )
      .returning({ id: submissions.id });
    voidedSubmissions = delSubs.length;

    // 2. Un-complete tiles they finished solo (individual stat completions are attributed to them and
    //    are entirely their own work, so resetting the player reopens them).
    const delComps = await db
      .delete(completions)
      .where(and(inArray(completions.tileId, tileIds), eq(completions.creditPlayerId, pId)))
      .returning({ id: completions.id, tileId: completions.tileId, teamId: completions.teamId });
    removedCompletions = delComps.length;
    // A combo part reopened may reopen its combo (lib/comboCompletion).
    for (const c of delComps) {
      const part = partById.get(c.tileId);
      if (part) await afterPartCompletion(part, c.teamId, { change: 'removed', silent: true });
    }

    // 3. Strip their share from every remaining team-mode frozen split, keeping the team's completion.
    const withSplits = await db
      .select({ id: completions.id, statContributions: completions.statContributions })
      .from(completions)
      .where(and(inArray(completions.tileId, tileIds), isNotNull(completions.statContributions)));
    for (const c of withSplits) {
      const snap = parseContributionSnapshot(c.statContributions);
      if (!snap || !snap.split.some((r) => r.playerId === pId)) continue;
      const remaining = snap.split.filter((r) => r.playerId !== pId);
      await db
        .update(completions)
        .set({ statContributions: remaining.length ? JSON.stringify(buildContributionSnapshot(snap.goal, remaining)) : null })
        .where(eq(completions.id, c.id));
      strippedFromSplits += 1;
    }
  }

  // 4. Drop deletes the row outright (FKs to players are all onDelete: 'set null', and their
  //    submissions/solo completions were already deleted above) — they vanish from the pool,
  //    rosters, and every headcount. Otherwise wipe their own stat state (baseline + current);
  //    if removing, also unassign from the team. Freeze state: a `subOut` clears points but keeps
  //    them benched (frozenAt set) so they still show as subbed out; otherwise clear the freeze so
  //    a plain reset leaves them active-but-zeroed.
  const benched = !!subOut && !remove && !drop;
  if (drop) {
    await db.delete(eventParticipants).where(eq(eventParticipants.id, pId));
    // Their sign-up closes with them, or they stay on the list as "In" and owing the fee.
    await withdrawSignupsOfPlayer(player);
  } else {
    await db
      .update(eventParticipants)
      .set({
        statsSnapshot: null,
        snapshotAt: null,
        cachedStats: null,
        lastStatsFetch: null,
        pluginStats: null,
        modeStats: null,
        frozenAt: benched ? new Date().toISOString() : null,
        frozenStats: null,
        ...(remove ? { teamId: null, pickNumber: null, pickedAt: null } : {}),
      })
      .where(eq(eventParticipants.id, pId));
    // A plain reset on a running event zeroes them from here: the new start line is taken now.
    if (!benched && !remove) captureStartingStatsSoon(eId, [pId]);
  }

  return NextResponse.json({
    ok: true,
    voidedSubmissions,
    removedCompletions,
    strippedFromSplits,
    removed: !!remove,
    dropped: !!drop,
    benched,
  });
}
