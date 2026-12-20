import { NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { completions, gameModeChoices, gameModeLog, teams, users } from '@/db/schema';
import { verifyAdmin, verifyCaptain, verifyUser } from '@/lib/auth';
import { parseEventRules } from '@/lib/eventRules';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { standingsScopeForSession, viewerTeamIds } from '@/lib/standingsAccess';
import { canSeeTeamProgress } from '@/lib/standingsVisibility';
import { deriveTileIcon } from '@/lib/tileIcons';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { eventEffortGrades } from '@/lib/eventEffort';
import type { EffortGrade } from '@/lib/effortGrade';
import { parseStamp } from '@/lib/dbTime';
import {
  clearSuggestion,
  dropChoice,
  logGameMode,
  makeChoice,
  recentGameModeLog,
  suggestionTallies,
  teamVoice,
  toggleSuggestion,
  type TeamVoice,
} from '@/lib/gameModes/common';
import {
  BATTLESHIP_HOW_TO_PLAY,
  bonusFromShots,
  cellName,
  effectiveFleet,
  hitCounts,
  layoutKey,
  parseShips,
  publicWrecks,
  randomFleet,
  seedOf,
  shipsAfloat,
  shotsForViewer,
  validateFleet,
} from '@/lib/gameModes/battleship';
import { battleshipReminderPayload, remindWaitMs, waitWords, type RemindTeam } from '@/lib/gameModes/battleshipRemind';
import { sendEventBingoWebhook } from '@/lib/discord';
import { eventPageUrl } from '@/lib/eventLinks';
import { claimWindow } from '@/lib/crossProcess';
import { battleshipPhase, battleshipSquares, loadFleets, loadShots, revealAllFleets, openTeamFleet, saveFleet, undoShot } from '@/lib/gameModes/battleshipDb';

// Battleship (rules.battleship, lib/gameModes/battleship).
//   GET  — the viewer's board: squares, every shot they may see, their own fleet (never a rival's,
//          except sunk ships and, once the event is over, all of them), their team's calls and
//          suggestions, the standings strip and the feed.
//   POST { action, teamId?, ... } — place / random / suggest-layout (before the start), target /
//          dismiss / call / drop (while it runs), show-fleets / undo-shot / remind (staff).

/** When staff last sent "Remind in Discord" for this event (the mode's log keeps it), or null. */
async function lastRemindAt(eventId: number): Promise<string | null> {
  const [row] = await db
    .select({ at: gameModeLog.at })
    .from(gameModeLog)
    .where(and(eq(gameModeLog.eventId, eventId), eq(gameModeLog.kind, 'remind')))
    .orderBy(desc(gameModeLog.at))
    .limit(1);
  return row?.at ?? null;
}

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

/** Which of the event's teams the signed-in viewer is on (the first, if somehow several). */
async function viewerTeam(eventId: number, teamIdsInEvent: number[]): Promise<number | null> {
  const user = await verifyUser();
  const ids = new Set<number>();
  if (user) for (const t of await viewerTeamIds(eventId, { userId: user.userId, playerId: user.playerId })) ids.add(t);
  const captain = await verifyCaptain().catch(() => null);
  if (captain) ids.add(captain.teamId);
  return teamIdsInEvent.find((t) => ids.has(t)) ?? null;
}

export async function GET(request: Request, { params }: Params) {
  const eId = parseInt((await params).eventId, 10);
  const event = await readableEventForRequest(request, eId);
  if (!event) return err('Not found', 404);
  const rules = parseEventRules(event.rules).battleship;
  if (!rules) return err('Not a battleship event', 404);

  const nowMs = Date.now();
  const { n, squares, cellOfTile } = await battleshipSquares(eId);
  const phase = battleshipPhase(event, nowMs);
  const teamRows = await db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, eId));
  const myTeamId = await viewerTeam(eId, teamRows.map((t) => t.id));
  const voice: TeamVoice = myTeamId != null
    ? await teamVoice(eId, myTeamId)
    : { userId: (await verifyUser())?.userId ?? null, member: false, decider: false, staff: await verifyAdmin().catch(() => false) };
  const scope = await standingsScopeForSession(event);
  const canSee = (teamId: number) => voice.staff || canSeeTeamProgress(scope, teamId);

  const lens = effectiveFleet(rules.fleet, n);
  const fleetRows = await loadFleets(eId);
  const shots = await loadShots(eId);
  const myFleet = fleetRows.find((f) => f.teamId === myTeamId) ?? null;
  const onTeam = (teamId: number) => shots.filter((s) => s.targetTeamId === teamId);

  const visibleShots = shotsForViewer(shots, { teamId: myTeamId, staff: voice.staff, canSee });
  const bonus = bonusFromShots(shots, rules);
  const counts = hitCounts(shots);
  const standings = teamRows.map((t) => {
    const f = fleetRows.find((x) => x.teamId === t.id);
    const seen = canSee(t.id) || t.id === myTeamId;
    const c = counts.get(t.id);
    return {
      id: t.id,
      name: t.name,
      color: t.color,
      placed: !!f,
      ships: f ? f.ships.length : lens.length,
      // Every field past this reads the shots, so the standings curtain covers them.
      afloat: f && seen ? shipsAfloat(f.ships, n, onTeam(t.id)) : null,
      hits: seen ? (c?.hits ?? 0) : null,
      shots: seen ? (c?.shots ?? 0) : null,
      sinks: seen ? (c?.sinks ?? 0) : null,
      bonus: seen ? (bonus[t.id] ?? 0) : null,
    };
  });
  // Wrecks are public, but under the curtain only your own (a rival's wreck shows someone's progress).
  const wrecks = fleetRows.flatMap((f) =>
    f.teamId === myTeamId || canSee(f.teamId) || phase.ended
      ? publicWrecks(f.ships, n, onTeam(f.teamId)).map((ship) => ({ teamId: f.teamId, ship }))
      : [],
  );

  const myDone = myTeamId != null
    ? (await db.select({ tileId: completions.tileId }).from(completions).where(and(eq(completions.teamId, myTeamId), inArray(completions.tileId, squares.length ? squares.map((t) => t.id) : [-1])))).map((r) => r.tileId)
    : [];

  let calls: { id: number; tileId: number; auto: boolean; chosenAt: string }[] = [];
  let suggestions: { tileId: number; backers: number; mine: boolean; firstAt: string }[] = [];
  let layouts: { ships: unknown; backers: number; mine: boolean }[] = [];
  let nextAuto: { tileId: number; at: string } | null = null;
  if (myTeamId != null && (voice.member || voice.decider)) {
    const myCalls = await db
      .select()
      .from(gameModeChoices)
      .where(and(eq(gameModeChoices.teamId, myTeamId), eq(gameModeChoices.kind, 'call')));
    calls = myCalls.filter((k) => !k.resolvedAt).map((k) => ({ id: k.id, tileId: Number(k.subject), auto: k.auto, chosenAt: k.chosenAt }));
    const blocked = new Set([...myCalls.map((k) => k.subject), ...myDone.map(String)]);
    suggestions = (await suggestionTallies(myTeamId, 'target', voice.userId))
      .filter((t) => !blocked.has(t.subject) && cellOfTile.has(Number(t.subject)))
      .map((t) => ({ tileId: Number(t.subject), backers: t.backers, mine: t.mine, firstAt: t.firstAt }));
    if (phase.phase === 'setup') {
      layouts = (await suggestionTallies(myTeamId, 'layout', voice.userId)).map((t) => {
        let ships: unknown = null;
        try {
          ships = JSON.parse(t.subject);
        } catch {
          /* a broken suggestion shows as nothing */
        }
        return { ships, backers: t.backers, mine: t.mine };
      }).filter((l) => l.ships);
    }
    // When the top suggestion fills an empty slot on its own (targeting 'team').
    if (phase.phase === 'live' && rules.targeting === 'team' && rules.autoCallMinutes > 0 && calls.length < rules.callsAtOnce && suggestions[0]) {
      const lastFired = Math.max(0, ...myCalls.map((k) => parseStamp(k.resolvedAt) ?? 0));
      const from = Math.max(phase.startMs ?? 0, lastFired, parseStamp(suggestions[0].firstAt) ?? 0);
      nextAuto = { tileId: suggestions[0].tileId, at: new Date(from + rules.autoCallMinutes * 60_000).toISOString() };
    }
  }

  const PRIVATE = new Set(['call', 'sonar', 'fleet']);
  const STAFF_ONLY = new Set(['remind']);
  const feed = (await recentGameModeLog(eId, 40))
    .filter((l) => l.kind !== 'hit' && (!STAFF_ONLY.has(l.kind) || voice.staff))
    .filter((l) => (PRIVATE.has(l.kind) ? l.teamId != null && (l.teamId === myTeamId || voice.staff) : l.teamId == null || canSee(l.teamId)))
    .slice(0, 25)
    .map((l) => ({ id: l.id, kind: l.kind, teamId: l.teamId, text: l.text, at: l.at }));

  const tileIdByCell = squares.map((t) => t.id);
  const shownIds = new Set((await tilesForViewer(event, squares)).map((t) => t.id));
  // Each square's difficulty word, from the board-balance effort model (lib/eventEffort), only for
  // squares this viewer may see.
  const grades = shownIds.size ? await eventEffortGrades(event) : new Map<number, EffortGrade>();
  return NextResponse.json({
    howTo: BATTLESHIP_HOW_TO_PLAY,
    phase: phase.phase,
    startDate: event.startDate,
    endDate: event.endDate,
    n,
    rules: {
      fleet: lens,
      placement: rules.placement,
      targeting: rules.targeting,
      callsAtOnce: rules.callsAtOnce,
      autoCallMinutes: rules.autoCallMinutes,
      hitPoints: rules.hitPoints,
      sinkPoints: rules.sinkPoints,
      repairs: rules.repairs,
      endWhenSunk: rules.endWhenSunk,
      powerUps: rules.powerUps,
    },
    // A square's place is public (fleets are placed on it before the start); what the tile IS stays
    // hidden until the board is revealed to this viewer (lib/tilesForViewer).
    squares: squares.map((t, cell) => shownIds.has(t.id)
      ? { cell, name: cellName(cell, n), tileId: t.id, label: t.label, icon: deriveTileIcon(t), points: t.points, effort: grades.get(t.id) ?? null }
      : { cell, name: cellName(cell, n), tileId: t.id, label: 'Hidden until the board is revealed', icon: null, points: null, effort: null }),
    teams: standings,
    me: myTeamId != null || voice.staff
      ? { teamId: myTeamId, member: voice.member, decider: voice.decider, staff: voice.staff }
      : null,
    myFleet: myFleet && (voice.member || voice.decider)
      ? { ships: myFleet.ships, random: myFleet.random, bySite: myFleet.random && myFleet.placedByUserId == null, locked: !!myFleet.lockedAt }
      : null,
    myDone,
    shots: visibleShots,
    wrecks,
    // Once it's over every fleet is shown on the final board.
    allFleets: phase.ended ? fleetRows.map((f) => ({ teamId: f.teamId, ships: f.ships })) : null,
    calls,
    suggestions,
    layouts,
    nextAuto,
    feed,
    tileIdByCell,
    remindedAt: voice.staff && phase.phase === 'setup' ? await lastRemindAt(eId) : null,
  });
}

export async function POST(request: Request, { params }: Params) {
  const eId = parseInt((await params).eventId, 10);
  const event = await eventForRequest(request, eId);
  if (!event) return err('Not found', 404);
  const rules = parseEventRules(event.rules).battleship;
  if (!rules) return err('Not a battleship event', 404);
  const body = await readBody(request);
  const action = String(body?.action ?? '');
  const nowMs = Date.now();
  const phase = battleshipPhase(event, nowMs);
  const { n, cellOfTile, squares } = await battleshipSquares(eId);
  if (n === 0) return err('This board needs a square grid of tiles first.');
  const lens = effectiveFleet(rules.fleet, n);

  // ── Staff actions.
  if (action === 'remind') {
    const user = await verifyUser();
    if (!user || !(await verifyAdmin())) return err('Only event staff can do that.', 403);
    if (phase.started) return err('Fleets are locked: the event has started.');
    const wait = remindWaitMs(parseStamp(await lastRemindAt(eId)), nowMs);
    if (wait > 0) return err(`A reminder went out a few minutes ago. You can send another in ${waitWords(wait)}.`, 429);
    // Two staff pressing at once: the first one sends.
    if (!(await claimWindow('battleship-remind', String(eId), 30_000, nowMs))) return err('A reminder is already on its way.', 429);
    const placed = new Set((await loadFleets(eId)).map((f) => f.teamId));
    const rows = await db
      .select({ id: teams.id, name: teams.name, roleId: teams.discordRoleId, captainDiscordId: users.discordId })
      .from(teams)
      .leftJoin(users, eq(users.id, teams.captainUserId))
      .where(eq(teams.eventId, eId));
    const waiting: RemindTeam[] = rows
      .filter((t) => !placed.has(t.id))
      .map((t) => ({ name: t.name, captainDiscordId: t.captainDiscordId ?? null, roleId: t.roleId ?? null }));
    if (waiting.length === 0) return err('Every fleet is already placed.');
    const payload = battleshipReminderPayload({ eventName: event.name, teams: waiting, boardUrl: eventPageUrl(eId), startIso: event.startDate });
    const sent = await sendEventBingoWebhook(event.clanId, eId, payload, { post: 'gameMode' }).catch(() => false);
    if (!sent) {
      return err('The reminder did not post. Check that Discord is connected and that game mode posts are on for this event (Discord tab).', 502);
    }
    const pinged = payload.allowed_mentions.users.length + payload.allowed_mentions.roles.length;
    await logGameMode(eId, [{
      kind: 'remind',
      text: `Staff reminded ${waiting.length === 1 ? '1 team' : `${waiting.length} teams`} in Discord to place ${waiting.length === 1 ? 'its fleet' : 'their fleets'}.`,
    }]);
    return NextResponse.json({ ok: true, teams: waiting.length, pinged });
  }

  // Staff opening ONE team's fleet to move it for them (before the start). Logged like show-fleets:
  // it shows staff a fleet rivals never see.
  if (action === 'team-fleet') {
    const user = await verifyUser();
    if (!user || !(await verifyAdmin())) return err('Only event staff can do that.', 403);
    if (phase.started) return err('Fleets are locked: the event has started.');
    const tid = Number(body?.teamId);
    const team = Number.isInteger(tid) ? await db.query.teams.findFirst({ where: and(eq(teams.id, tid), eq(teams.eventId, eId)) }) : null;
    if (!team) return err('Team not found', 404);
    return NextResponse.json({ ships: await openTeamFleet(event, team, user.userId) });
  }

  if (action === 'show-fleets' || action === 'undo-shot') {
    const user = await verifyUser();
    if (!user || !(await verifyAdmin())) return err('Only event staff can do that.', 403);
    if (action === 'show-fleets') return NextResponse.json({ fleets: await revealAllFleets(event, user.userId) });
    const shotId = Number(body?.shotId);
    if (!Number.isInteger(shotId)) return err('shotId is required');
    return (await undoShot(event, shotId, user.userId)) ? NextResponse.json({ ok: true }) : err('That shot is already gone.', 404);
  }

  // ── Team actions.
  const teamId = Number(body?.teamId);
  if (!Number.isInteger(teamId)) return err('teamId is required');
  const team = await db.query.teams.findFirst({ where: and(eq(teams.id, teamId), eq(teams.eventId, eId)) });
  if (!team) return err('Team not found', 404);
  const voice = await teamVoice(eId, teamId);
  if (!voice.userId && !voice.staff) return err('Sign in first.', 401);

  if (action === 'place' || action === 'random' || action === 'suggest-layout') {
    if (phase.started) return err('Fleets are locked: the event has started.');
    if (action === 'suggest-layout') {
      if (!voice.member || !voice.userId) return err('Only your team can suggest a layout.', 403);
      const ships = parseShips(body?.ships);
      const bad = ships ? validateFleet(ships, lens, n) : 'That layout is not a fleet.';
      if (bad) return err(bad);
      const backing = await toggleSuggestion(eId, teamId, 'layout', layoutKey(ships!), voice.userId);
      return NextResponse.json({ ok: true, backing });
    }
    if (!voice.decider) return err('Your captain places the fleet. Drag ships to suggest a layout instead.', 403);
    if (rules.placement === 'random' && !voice.staff) return err('This event places every fleet at random.');
    const ships = action === 'random' ? randomFleet(lens, n, seedOf(eId, teamId, nowMs)) : parseShips(body?.ships);
    if (!ships) return err('That is not a fleet.');
    const bad = validateFleet(ships, lens, n);
    if (bad) return err(bad);
    const saved = await saveFleet(eId, teamId, ships, { byUserId: voice.userId, random: action === 'random' });
    if (!saved) return err('Fleets are locked: the event has started.');
    return NextResponse.json({ ok: true, ships });
  }

  if (action === 'target' || action === 'dismiss' || action === 'call' || action === 'drop') {
    if (phase.phase !== 'live') return err(phase.phase === 'setup' ? 'Targets open when the event starts.' : 'The event is over.');
    if (rules.targeting === 'every') return err('Every finished tile fires on this event, so there is nothing to call.');
    const tileId = Number(body?.tileId);
    if (!cellOfTile.has(tileId)) return err('That is not a square on the board.');
    const subject = String(tileId);
    const finished = await db.query.completions.findFirst({ where: and(eq(completions.teamId, teamId), eq(completions.tileId, tileId)), columns: { id: true } });
    const name = `${cellName(cellOfTile.get(tileId)!, n)} (${squares[cellOfTile.get(tileId)!].label})`;

    if (action === 'target') {
      if (rules.targeting !== 'team') return err('Your captain calls the targets on this event.');
      if (!voice.member || !voice.userId) return err('Only your team can suggest a target.', 403);
      if (finished) return err('Your team already finished that square.');
      const called = await db.query.gameModeChoices.findFirst({ where: and(eq(gameModeChoices.teamId, teamId), eq(gameModeChoices.kind, 'call'), eq(gameModeChoices.subject, subject)), columns: { id: true } });
      if (called) return err('That square was already called.');
      const backing = await toggleSuggestion(eId, teamId, 'target', subject, voice.userId);
      return NextResponse.json({ ok: true, backing });
    }
    if (!voice.decider) return err('Your captain makes the calls.', 403);
    if (action === 'dismiss') {
      await clearSuggestion(teamId, 'target', subject);
      return NextResponse.json({ ok: true });
    }
    if (action === 'drop') {
      const dropped = await dropChoice(teamId, 'call', subject);
      if (!dropped) return err('That call already fired or was dropped.');
      await logGameMode(eId, [{ kind: 'call', teamId, tileId, subject, text: `The call on ${name} was dropped.` }]);
      return NextResponse.json({ ok: true });
    }
    // call
    if (finished) return err('Your team already finished that square.');
    const open = await db
      .select({ id: gameModeChoices.id, resolvedAt: gameModeChoices.resolvedAt, subject: gameModeChoices.subject })
      .from(gameModeChoices)
      .where(and(eq(gameModeChoices.teamId, teamId), eq(gameModeChoices.kind, 'call')));
    if (open.some((k) => k.subject === subject)) return err('That square was already called.');
    if (open.filter((k) => !k.resolvedAt).length >= rules.callsAtOnce) return err(`You already hold ${rules.callsAtOnce} calls. Drop one first.`);
    if (!(await makeChoice(eId, teamId, 'call', subject, voice.userId, false))) return err('That square was already called.');
    await logGameMode(eId, [{ kind: 'call', teamId, tileId, subject, text: `${name} was called. Finishing it fires at every rival.` }]);
    return NextResponse.json({ ok: true });
  }

  return err('Unknown action');
}
