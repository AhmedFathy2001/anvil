import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { teams } from '@/db/schema';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { parseEventRules } from '@/lib/eventRules';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { standingsScopeForSession } from '@/lib/standingsAccess';
import { teamVoice } from '@/lib/gameModes/common';
import { backDraftPick, draftPick, eliminationView, holdCut, undoLastCut, type ActionResult } from '@/lib/gameModes/eliminationDb';

// Elimination (rules.elimination, lib/gameModes/elimination).
//   GET  — the viewer's board: the rounds, this round's tiles and standings (behind the standings
//          curtain), the shrinking pool (later rounds' tiles as blanks), knocked-out teams, the draft
//          when one is open, staff controls for staff, and the feed.
//   POST { action, ... }
//          back { teamId, participantId }  — a team member backs a free agent in the draft
//          pick { teamId, participantId }  — the captain / team staff (any member on a team with
//                                            neither) picks a free agent; they join straight away
//          hold                            — staff: push the current cut back 15 minutes
//          undo                            — staff: take the last cut back, inside the undo window

type Params = { params: Promise<{ eventId: string }> };

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const err = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(request: Request, { params }: Params) {
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isInteger(eId)) return err('Not found', 404);
  const event = await readableEventForRequest(request, eId);
  if (!event) return err('Not found', 404);
  const rules = parseEventRules(event.rules).elimination;
  if (!rules) return err('This event is not an elimination board.', 404);
  const user = await verifyUser();
  const scope = await standingsScopeForSession(event);
  const view = await eliminationView(event, rules, { userId: user?.userId ?? null, playerId: user?.playerId ?? null }, scope, Date.now());
  return NextResponse.json(view, { headers: { 'Cache-Control': 'no-store' } });
}

function answer(r: ActionResult) {
  return r.ok ? NextResponse.json({ ok: true, message: r.message ?? null }) : err(r.error, 409);
}

export async function POST(request: Request, { params }: Params) {
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isInteger(eId)) return err('Not found', 404);
  // Whose event is this? Ids are global and this one came from the URL.
  const event = await eventForRequest(request, eId);
  if (!event) return err('Not found', 404);
  const rules = parseEventRules(event.rules).elimination;
  if (!rules) return err('This event is not an elimination board.', 404);
  const body = await readBody(request);
  const action = typeof body?.action === 'string' ? body.action : '';
  const user = await verifyUser();
  if (!user) return err('Sign in first.', 401);
  const nowMs = Date.now();

  if (action === 'hold' || action === 'undo') {
    if (!(await verifyAdmin())) return err('Only event staff can do that.', 403);
    return answer(action === 'hold' ? await holdCut(event, rules, nowMs) : await undoLastCut(event, rules, nowMs));
  }

  if (action === 'back' || action === 'pick') {
    const teamId = Number(body?.teamId);
    const participantId = Number(body?.participantId);
    if (!Number.isInteger(teamId) || !Number.isInteger(participantId)) return err('teamId and participantId are required');
    const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eId)) });
    if (!team) return err('Team not found', 404);
    const voice = await teamVoice(eId, teamId);
    if (action === 'back') {
      if (!voice.member) return err('Only players on this team can back a pick.', 403);
      return answer(await backDraftPick(event, rules, teamId, participantId, user.userId, nowMs));
    }
    if (!voice.decider) return err('Your captain makes the pick. Back the player you want instead.', 403);
    return answer(await draftPick(event, rules, teamId, participantId, user.userId, nowMs));
  }

  return err('Unknown action');
}
