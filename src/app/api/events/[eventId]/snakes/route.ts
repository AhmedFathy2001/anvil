import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { teams } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { parseEventRules } from '@/lib/eventRules';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { standingsScopeForSession } from '@/lib/standingsAccess';
import { teamVoice } from '@/lib/gameModes/common';
import { rollNow, snakesView, staffPlace, swapNow, type ActionResult } from '@/lib/gameModes/snakesDb';

// Shortcuts and skulls (rules.snakes, lib/gameModes/snakes).
//   GET  — the viewer's board: the road (tiles, jump squares, ring steps), where each team stands
//          (behind the standings curtain), the viewer's Roll and Swap, and the feed.
//   POST { action, teamId, ... }
//          roll            — the captain / team staff (any member on a team with neither) rolls a
//                            done tile; the die is rolled on the server
//          swap            — the same, for a tile the team has been stuck on past the swap time
//          place { step }  — staff: put a team on a step by hand (no jump fires)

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
  const rules = parseEventRules(event.rules).snakes;
  if (!rules) return err('This event is not a shortcuts and skulls road.', 404);
  const user = await verifyUser();
  const scope = await standingsScopeForSession(event);
  const view = await snakesView(event, rules, { userId: user?.userId ?? null, playerId: user?.playerId ?? null }, scope, Date.now());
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
  const rules = parseEventRules(event.rules).snakes;
  if (!rules) return err('This event is not a shortcuts and skulls road.', 404);
  const body = await readBody(request);
  const action = typeof body?.action === 'string' ? body.action : '';
  const user = await verifyUser();
  if (!user) return err('Sign in first.', 401);
  const teamId = Number(body?.teamId);
  if (!Number.isInteger(teamId)) return err('teamId is required');
  const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eId)) });
  if (!team) return err('Team not found', 404);
  const voice = await teamVoice(eId, teamId);
  const nowMs = Date.now();

  if (action === 'roll' || action === 'swap') {
    if (!voice.decider) return err('Your captain rolls for the team.', 403);
    return answer(action === 'roll' ? await rollNow(event, rules, teamId, user.userId, nowMs) : await swapNow(event, rules, teamId, user.userId, nowMs));
  }
  if (action === 'place') {
    if (!voice.staff) return err('Only event staff can move a team by hand.', 403);
    return answer(await staffPlace(event, rules, teamId, Number(body?.step), nowMs, user.username || 'Staff'));
  }
  return err('Unknown action');
}
