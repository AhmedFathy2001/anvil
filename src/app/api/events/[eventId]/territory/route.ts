import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { teams } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { parseEventRules } from '@/lib/eventRules';
import { setSingleChoice, teamVoice, toggleSuggestion } from '@/lib/gameModes/common';
import { fillTerritoryPools, setHome, setTerritoryPool, staffSetHolder, swapTerritoryTile, addTerritoryListTile, tsMs } from '@/lib/gameModes/territoryDb';
import { verifyTileEditorForEvent } from '@/lib/auth';
import { territoryView } from '@/lib/gameModes/territoryView';
import { isRegionKey } from '@/lib/gameModes/territoryMap';

// Territory war (rules.territory, lib/gameModes/territory).
//   GET  — the board as this viewer may see it (the standings curtain holds for other teams).
//   POST { action, ... }
//     'suggest-focus' { teamId, region }        a member backs (or un-backs) a region to attack
//     'set-focus'     { teamId, region | null } the captain (team staff, event staff) sets the focus
//     'suggest-home'  { teamId, region }        homes = captains, before the start: back a home
//     'pick-home'     { teamId, region | null } homes = captains: the captain picks; staff any mode
//     'assign-home'   { teamId, region | null } staff: assign a home (homes = host, or any mode)
//     'set-holder'    { region, teamId | null } staff, while it runs: set a region's holder by hand
//   Pools (rotating regions), tile editors, before the start:
//     'fill-pools'    { mode: 'fill' | 'over' }   fill every short region from its list, or deal them all again
//     'swap-pool'     { region, tileId }          swap one tile for another from that region's list
//     'set-pool'      { region, tileIds }         reorder, remove, or add one of the board's spare tiles

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === 'object' ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isInteger(eId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const event = await readableEventForRequest(request, eId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const rules = parseEventRules(event.rules).territory;
  if (!rules) return NextResponse.json({ error: 'Not a territory war' }, { status: 404 });
  const view = await territoryView(event, rules);
  return NextResponse.json(view, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isInteger(eId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const event = await eventForRequest(request, eId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const rules = parseEventRules(event.rules).territory;
  if (!rules) return NextResponse.json({ error: 'Not a territory war' }, { status: 404 });
  const user = await verifyUser();
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const body = await readBody(request);
  const action = String(body?.action ?? '');
  const now = Date.now();
  const startMs = tsMs(event.startDate);
  const endMs = tsMs(event.forceEndedAt) ?? tsMs(event.endDate);
  if (endMs != null && now >= endMs) return NextResponse.json({ error: 'The war is over.' }, { status: 400 });
  const before = startMs == null || now < startMs;

  // Pools: the tile editors' (the same people who may change the tiles themselves).
  if (action === 'fill-pools' || action === 'swap-pool' || action === 'set-pool' || action === 'add-pool') {
    // Gate by what the action does to tiles: filling makes tiles (and 'over' deletes the old ones),
    // a swap replaces one; set-pool checks delete itself, against the pool it actually edits.
    const needs: ('create' | 'edit' | 'delete')[] = ['edit'];
    if (action === 'fill-pools') needs.push('create', ...(body?.mode === 'over' ? (['delete'] as const) : []));
    if (action === 'swap-pool') needs.push('create', 'delete');
    if (action === 'add-pool') needs.push('create');
    for (const n of needs) {
      if (!(await verifyTileEditorForEvent(eId, n))) return NextResponse.json({ error: 'Only people who can edit this board’s tiles can change its pools.' }, { status: 403 });
    }
    let err: string | null;
    if (action === 'fill-pools') {
      err = await fillTerritoryPools(event, rules, body?.mode === 'over' ? 'over' : 'fill');
    } else {
      if (!isRegionKey(body?.region)) return NextResponse.json({ error: 'Unknown region.' }, { status: 400 });
      if (action === 'swap-pool') {
        const tileId = Number(body?.tileId);
        if (!Number.isInteger(tileId)) return NextResponse.json({ error: 'tileId is required.' }, { status: 400 });
        err = await swapTerritoryTile(event, rules, body.region, tileId);
      } else if (action === 'add-pool') {
        if (typeof body?.label !== 'string' || !body.label) return NextResponse.json({ error: 'label is required.' }, { status: 400 });
        err = await addTerritoryListTile(event, rules, body.region, body.label);
      } else {
        const ids = Array.isArray(body?.tileIds) ? body.tileIds.map(Number) : null;
        if (!ids || ids.some((n) => !Number.isInteger(n))) return NextResponse.json({ error: 'tileIds must be a list of tile ids.' }, { status: 400 });
        err = await setTerritoryPool(event, rules, body.region, ids, !!(await verifyTileEditorForEvent(eId, 'delete')));
      }
    }
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  const regionRaw = body?.region;
  const region = regionRaw == null ? null : isRegionKey(regionRaw) ? regionRaw : undefined;
  if (region === undefined) return NextResponse.json({ error: 'Unknown region.' }, { status: 400 });

  const teamIdRaw = body?.teamId;
  const teamId = teamIdRaw == null ? null : Number(teamIdRaw);
  if (teamId != null) {
    if (!Number.isInteger(teamId)) return NextResponse.json({ error: 'Bad team.' }, { status: 400 });
    const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eId)) });
    if (!team) return NextResponse.json({ error: 'Team not found' }, { status: 404 });
  }
  const voice = await teamVoice(eId, teamId ?? -1);

  switch (action) {
    case 'suggest-focus':
    case 'suggest-home': {
      if (teamId == null || region == null) return NextResponse.json({ error: 'teamId and region are required.' }, { status: 400 });
      if (!voice.member && !voice.decider) return NextResponse.json({ error: 'Only your own team can suggest.' }, { status: 403 });
      if (action === 'suggest-home' && (rules.homes !== 'captains' || !before)) return NextResponse.json({ error: 'Homes are not picked by teams on this board.' }, { status: 400 });
      const backed = await toggleSuggestion(eId, teamId, action === 'suggest-home' ? 'home' : 'focus', region, user.userId);
      return NextResponse.json({ ok: true, backed });
    }
    case 'set-focus': {
      if (teamId == null) return NextResponse.json({ error: 'teamId is required.' }, { status: 400 });
      if (!voice.decider) return NextResponse.json({ error: 'Your captain sets the focus. Back a region to suggest it.' }, { status: 403 });
      await setSingleChoice(eId, teamId, 'focus', region, user.userId);
      return NextResponse.json({ ok: true });
    }
    case 'pick-home':
    case 'assign-home': {
      if (teamId == null) return NextResponse.json({ error: 'teamId is required.' }, { status: 400 });
      const allowed = voice.staff || (action === 'pick-home' && rules.homes === 'captains' && voice.decider);
      if (!allowed) return NextResponse.json({ error: rules.homes === 'host' ? 'The host assigns homes on this board.' : 'Your captain picks the home.' }, { status: 403 });
      const err = await setHome(event, teamId, region, user.userId, now);
      if (err) return NextResponse.json({ error: err }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    case 'set-holder': {
      if (!voice.staff) return NextResponse.json({ error: 'Only staff can set a holder.' }, { status: 403 });
      if (region == null) return NextResponse.json({ error: 'region is required.' }, { status: 400 });
      const err = await staffSetHolder(event, region, teamId, now, user.username || 'Staff');
      if (err) return NextResponse.json({ error: err }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    default:
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  }
}
