import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { teams } from '@/db/schema';
import { verifyTileEditorForEvent, verifyUser } from '@/lib/auth';
import { assertEventEditable } from '@/lib/eventLock';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { teamVoice } from '@/lib/gameModes/common';
import { pickRegion, regionBoardView, regionRulesOf, setTileRegion, type ActionResult } from '@/lib/regionUnlocksDb';
import { standingsScopeForSession } from '@/lib/standingsAccess';

// Point Hunt region unlocks (rules.regionUnlocks, lib/regionUnlocks).
//   GET  — the viewer's board: every region's tiles and points, the tiles with their regions, and the
//          viewer's team (what it holds, its points, the pick it is owed and whether it may make it).
//   POST { action: 'pick', teamId, region }  — the captain (or team staff, or event staff) opens a region
//        { action: 'tag', tileId, region|null } — a tile editor sets a tile's region by hand (null = auto)

type Params = { params: Promise<{ eventId: string }> };

const err = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function answer(r: ActionResult) {
  return r.ok ? NextResponse.json({ ok: true, message: r.message ?? null }) : err(r.error, 409);
}

export async function GET(request: Request, { params }: Params) {
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isInteger(eId)) return err('Not found', 404);
  const event = await readableEventForRequest(request, eId);
  if (!event) return err('Not found', 404);
  const rules = regionRulesOf(event);
  if (!rules) return err('Region unlocks are off on this event.', 404);
  const user = await verifyUser();
  const scope = await standingsScopeForSession(event);
  const view = await regionBoardView(event, rules, { userId: user?.userId ?? null, playerId: user?.playerId ?? null }, scope, Date.now());
  return NextResponse.json(view, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request, { params }: Params) {
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isInteger(eId)) return err('Not found', 404);
  // Whose event is this? Ids are global and this one came from the URL.
  const event = await eventForRequest(request, eId);
  if (!event) return err('Not found', 404);
  const body = await readBody(request);
  const action = typeof body?.action === 'string' ? body.action : '';
  const user = await verifyUser();
  if (!user) return err('Sign in first.', 401);

  if (action === 'tag') {
    if (!(await verifyTileEditorForEvent(eId, 'edit'))) return err('Unauthorized', 401);
    const locked = await assertEventEditable(eId);
    if (locked) return locked;
    const tileId = Number(body?.tileId);
    if (!Number.isInteger(tileId)) return err('tileId is required');
    const region = body?.region == null ? null : String(body.region);
    return answer(await setTileRegion(eId, tileId, region));
  }

  if (action === 'pick') {
    const rules = regionRulesOf(event);
    if (!rules) return err('Region unlocks are off on this event.', 404);
    const teamId = Number(body?.teamId);
    if (!Number.isInteger(teamId)) return err('teamId is required');
    const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eId)) });
    if (!team) return err('Team not found', 404);
    const voice = await teamVoice(eId, teamId);
    if (!voice.decider) return err('Only your captain can pick.', 403);
    return answer(await pickRegion(event, rules, teamId, typeof body?.region === 'string' ? body.region : '', user.userId, Date.now()));
  }
  return err('Unknown action');
}
