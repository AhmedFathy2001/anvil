// Battleship (rules.battleship): the database half. The minute tick (fleets before the start, locking
// them at it, then shots, repairs, power-ups, auto-calls and the early end), the bonus for scoring,
// and the reads and writes behind /api/events/[id]/battleship. The rules themselves are pure, in
// lib/gameModes/battleship, so the tick only loads, asks planTick, and writes what it says.
//
// clan-scope: every query is keyed by an event id (or a team / shot id checked against it) that the
// caller already scoped; the tick is cron-driven across clans by design, like the lifecycle.

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { battleshipFleets, battleshipShots, clanAuditLog, completions, events, gameModeChoices, gameModeLog, teams, tiles } from '@/db/schema';
import { parseStamp } from '@/lib/dbTime';
import { log } from '@/lib/logger';
import type { BattleshipRules } from '@/lib/gameModes/rules';
import { logGameMode, makeChoice, postGameMode, suggestionTallies, type GameModeLogEntry } from '@/lib/gameModes/common';
import { hitPost, sunkPosts, teamLines, type ShotWords } from '@/lib/gameModes/battleshipMessages';
import { completionFinisher } from '@/lib/panelRows';
import { emitTeamLines } from '@/lib/chatFeed';
import { standingsHidden } from '@/lib/standingsVisibility';
import {
  autoCallPicks,
  cellName,
  doneKey,
  effectiveFleet,
  gridSide,
  planTick,
  randomFleet,
  seedOf,
  shipsAfloat,
  shouldEndWhenSunk,
  teamsAfloat,
  validateFleet,
  bonusFromShots,
  type Ship,
  type ShotResult,
  type ShotRow,
  type ShotVia,
} from '@/lib/gameModes/battleship';

type EventRow = typeof events.$inferSelect;
type TileRow = typeof tiles.$inferSelect;

const nowIsoOf = (ms: number) => new Date(ms).toISOString();

/** The board's squares: board tiles (no combo parts, no missions) in position order, the first N×N of them. */
export async function battleshipSquares(eventId: number): Promise<{ n: number; squares: TileRow[]; cellOfTile: Map<number, number> }> {
  const board = (await db.select().from(tiles).where(and(eq(tiles.eventId, eventId), isNull(tiles.parentTileId))))
    .filter((t) => !t.mission)
    .sort((a, b) => a.position - b.position || a.id - b.id);
  const n = gridSide(board.length);
  const squares = board.slice(0, n * n);
  return { n, squares, cellOfTile: new Map(squares.map((t, i) => [t.id, i])) };
}

/** Has the event started / ended, by the clock and the lifecycle's own flags. */
export function battleshipPhase(event: Pick<EventRow, 'startDate' | 'endDate' | 'forceEndedAt' | 'startNotified'>, nowMs: number) {
  const startMs = parseStamp(event.startDate);
  const endMs = parseStamp(event.forceEndedAt) ?? parseStamp(event.endDate);
  const started = event.startNotified === 1 || (startMs != null && startMs <= nowMs);
  const ended = endMs != null && endMs <= nowMs;
  return { started, ended, startMs, endMs, phase: ended ? 'ended' : started ? 'live' : 'setup' } as const;
}

export async function loadFleets(eventId: number) {
  return db.select().from(battleshipFleets).where(eq(battleshipFleets.eventId, eventId));
}

export async function loadShots(eventId: number): Promise<(ShotRow & { id: number })[]> {
  const rows = await db.select().from(battleshipShots).where(eq(battleshipShots.eventId, eventId));
  return rows.map((r) => ({
    id: r.id,
    shooterTeamId: r.shooterTeamId,
    targetTeamId: r.targetTeamId,
    tileId: r.tileId,
    cell: r.cell,
    result: r.result as ShotResult,
    via: r.via as ShotVia,
    firedAt: r.firedAt,
    repairedAt: r.repairedAt,
  }));
}

/** Lay a fleet down (or replace one not yet locked). False when the fleet is already locked. */
export async function saveFleet(eventId: number, teamId: number, ships: Ship[], opts: { byUserId: number | null; random: boolean; lock?: boolean }): Promise<boolean> {
  const at = new Date().toISOString();
  const rows = await db
    .insert(battleshipFleets)
    .values({ eventId, teamId, ships, placedByUserId: opts.byUserId, random: opts.random, placedAt: at, lockedAt: opts.lock ? at : null })
    .onConflictDoUpdate({
      target: battleshipFleets.teamId,
      set: { ships, placedByUserId: opts.byUserId, random: opts.random, placedAt: at },
      setWhere: isNull(battleshipFleets.lockedAt),
    })
    .returning({ id: battleshipFleets.id });
  return rows.length > 0;
}

/**
 * Every minute (lib/gameModes/engine). Before the start: drop fleets a rules change made invalid,
 * and with placement 'random' lay every fleet. From the start: any team without a fleet gets a random
 * one, every fleet locks, then completions fire, repair and power up; empty call slots fill from the
 * top suggestion; and when one fleet is left the event ends.
 */
export async function battleshipTick(event: EventRow, rules: BattleshipRules, nowMs: number): Promise<void> {
  const { n, squares, cellOfTile } = await battleshipSquares(event.id);
  if (n === 0) return;
  const phase = battleshipPhase(event, nowMs);
  const nowIso = nowIsoOf(nowMs);
  const teamRows = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, event.id));
  if (!teamRows.length) return;
  const teamName = new Map(teamRows.map((t) => [t.id, t.name]));
  const lens = effectiveFleet(rules.fleet, n);
  let fleetRows = await loadFleets(event.id);

  if (!phase.started) {
    // A fleet that no longer fits the rules (the host changed the fleet or the board) is cleared,
    // and the team's captain sees it on the board as "not placed".
    for (const f of fleetRows) {
      if (!f.lockedAt && validateFleet(f.ships, lens, n)) {
        await db.delete(battleshipFleets).where(and(eq(battleshipFleets.id, f.id), isNull(battleshipFleets.lockedAt)));
        await logGameMode(event.id, [{ kind: 'fleet', teamId: f.teamId, text: 'The fleet rules changed, so your fleet was cleared. Place it again.' }], nowIso);
      }
    }
    if (rules.placement === 'random') {
      const have = new Set((await loadFleets(event.id)).map((f) => f.teamId));
      for (const t of teamRows) {
        if (have.has(t.id)) continue;
        const ships = randomFleet(lens, n, seedOf(event.id, t.id, nowMs));
        if (ships) await saveFleet(event.id, t.id, ships, { byUserId: null, random: true });
      }
    }
    return;
  }

  // ── The start: every team on the water, every fleet locked.
  const have = new Set(fleetRows.map((f) => f.teamId));
  const fallbacks: GameModeLogEntry[] = [];
  for (const t of teamRows) {
    if (have.has(t.id)) continue;
    const ships = randomFleet(lens, n, seedOf(event.id, t.id, nowMs));
    if (!ships) continue;
    const inserted = await db
      .insert(battleshipFleets)
      .values({ eventId: event.id, teamId: t.id, ships, placedByUserId: null, random: true, placedAt: nowIso, lockedAt: nowIso })
      .onConflictDoNothing()
      .returning({ id: battleshipFleets.id });
    if (inserted.length) fallbacks.push({ kind: 'fleet', teamId: t.id, text: 'Nobody placed your fleet by the start, so it went down at random.' });
  }
  await logGameMode(event.id, fallbacks, nowIso);
  if (fleetRows.some((f) => !f.lockedAt) || fallbacks.length) {
    const locked = await db
      .update(battleshipFleets)
      .set({ lockedAt: nowIso })
      .where(and(eq(battleshipFleets.eventId, event.id), isNull(battleshipFleets.lockedAt)))
      .returning({ id: battleshipFleets.id });
    // Said once, by the tick that locked them (the rows it locked are the proof nobody else did).
    if (locked.length || fallbacks.length) {
      const total = have.size + fallbacks.length;
      postGameMode(event, 'battleship', {
        title: 'Fleets locked',
        description: `${total} ${total === 1 ? 'fleet is' : 'fleets are'} on the water${fallbacks.length ? `, ${fallbacks.length} placed at random` : ''}. Finish your team's called squares to open fire.`,
      });
    }
  }
  fleetRows = await loadFleets(event.id);
  const fleets = new Map<number, Ship[]>(fleetRows.map((f) => [f.teamId, f.ships]));

  // ── Shots, repairs and power-ups, from completions inside the event window.
  const squareIds = squares.map((t) => t.id);
  const done = await db
    .select({ teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt, who: completionFinisher })
    .from(completions)
    .where(inArray(completions.tileId, squareIds));
  const teamIds = new Set(teamRows.map((t) => t.id));
  const inWindow = done
    .map((c) => ({ ...c, ms: parseStamp(c.completedAt) ?? NaN }))
    .filter((c) => teamIds.has(c.teamId) && Number.isFinite(c.ms) && (phase.startMs == null || c.ms >= phase.startMs) && (phase.endMs == null || c.ms <= phase.endMs))
    .sort((a, b) => a.ms - b.ms);
  const markers = await db
    .select({ subject: gameModeLog.subject, teamId: gameModeLog.teamId, tileId: gameModeLog.tileId })
    .from(gameModeLog)
    .where(and(eq(gameModeLog.eventId, event.id), inArray(gameModeLog.kind, ['shot', 'sonar'])));
  const doneSet = new Set<string>();
  for (const m of markers) {
    if (m.teamId == null || m.tileId == null) continue;
    if (m.subject === 'shot' || m.subject === 'strike' || m.subject === 'sonar') doneSet.add(doneKey(m.subject, m.teamId, m.tileId));
  }
  const openCalls = await db
    .select({ id: gameModeChoices.id, teamId: gameModeChoices.teamId, subject: gameModeChoices.subject })
    .from(gameModeChoices)
    .where(and(eq(gameModeChoices.eventId, event.id), eq(gameModeChoices.kind, 'call'), isNull(gameModeChoices.resolvedAt)));
  const shots = await loadShots(event.id);
  const label = new Map(squares.map((t) => [t.id, t.label]));
  const plan = planTick({
    n,
    rules,
    cellOfTile,
    tileLabel: (id) => label.get(id) ?? 'a tile',
    teamName: (id) => teamName.get(id) ?? 'A team',
    fleets,
    shots,
    completions: inWindow,
    done: doneSet,
    openCalls,
    stampMs: parseStamp,
    nowIso,
  });

  if (plan.newShots.length) {
    await db
      .insert(battleshipShots)
      .values(plan.newShots.map((s) => ({ eventId: event.id, shooterTeamId: s.shooterTeamId, targetTeamId: s.targetTeamId, tileId: s.tileId, cell: s.cell, result: s.result, via: s.via, firedAt: s.firedAt, repairedAt: s.repairedAt })))
      .onConflictDoNothing();
  }
  for (const r of plan.repairs) {
    await db.update(battleshipShots).set({ repairedAt: r.at }).where(and(eq(battleshipShots.id, r.id), isNull(battleshipShots.repairedAt)));
  }
  // A call on a square the team finished outside the window (or that fired) is used up either way.
  const doneByTeam = new Set(done.map((c) => `${c.teamId}:${c.tileId}`));
  const stale = openCalls.filter((k) => !plan.resolveCallIds.includes(k.id) && doneByTeam.has(`${k.teamId}:${k.subject}`)).map((k) => k.id);
  const resolve = [...plan.resolveCallIds, ...stale];
  if (resolve.length) {
    await db.update(gameModeChoices).set({ resolvedAt: nowIso }).where(and(inArray(gameModeChoices.id, resolve), isNull(gameModeChoices.resolvedAt)));
  }
  await logGameMode(event.id, plan.logs, nowIso);

  // Discord (a hit post, or a sink post per ship) and the in-game lines each team hears.
  if (plan.fired.length) {
    const finisher = new Map(done.map((c) => [`${c.teamId}:${c.tileId}`, c.who]));
    const resolvedNow = new Set(resolve);
    const openAfter = new Map<number, number>();
    for (const k of openCalls) if (!resolvedNow.has(k.id)) openAfter.set(k.teamId, (openAfter.get(k.teamId) ?? 0) + 1);
    const tileOfCell = new Map(squares.map((t, i) => [i, t.id]));
    const words: ShotWords = {
      n,
      teamName: (id) => teamName.get(id) ?? 'A team',
      tileLabel: (id) => label.get(id) ?? 'a tile',
      tileOfCell: (cell) => tileOfCell.get(cell) ?? null,
      finisher: (teamId, tileId) => finisher.get(`${teamId}:${tileId}`) ?? null,
      targeting: rules.targeting,
      callsAtOnce: rules.callsAtOnce,
      openCalls: (teamId) => openAfter.get(teamId) ?? 0,
      bonus: bonusFromShots(shots, rules),
      teamIds: teamRows.map((t) => t.id),
      repairs: rules.repairs,
      teamDone: (teamId, tileId) => doneByTeam.has(`${teamId}:${tileId}`),
      afloat: (teamId) => shipsAfloat(fleets.get(teamId) ?? [], n, shots.filter((x) => x.targetTeamId === teamId)),
      curtain: standingsHidden(event, nowMs),
    };
    const lines = new Map<number, string[]>();
    for (const v of plan.fired) {
      // While standings are hidden (lib/standingsVisibility) the public hit and sunk posts would give
      // away who is hitting whom and the rank, so only the teams' own in-game lines go out.
      if (!words.curtain) {
        const hit = hitPost(v, words);
        if (hit) postGameMode(event, 'battleship', { ...hit, teamId: v.shooterTeamId, tileId: v.tileId });
        for (const p of sunkPosts(v, words)) postGameMode(event, 'battleship', { title: p.title, description: p.description, teamId: v.shooterTeamId, tileId: v.tileId });
      }
      for (const l of teamLines(v, words)) lines.set(l.teamId, [...(lines.get(l.teamId) ?? []), l.text]);
    }
    for (const [teamId, texts] of lines) void emitTeamLines(event.id, teamId, texts.slice(0, 8));
  }
  for (const t of plan.fleetsOut) {
    postGameMode(event, 'battleship', { title: `${teamName.get(t)}'s fleet is gone`, description: 'Every one of their ships is at the bottom of the sea. Their tiles still score.', teamId: t });
  }

  // ── One fleet left: the event ends now (the lifecycle's end step posts results and payouts).
  if (!phase.ended && plan.newShots.length && shouldEndWhenSunk(rules, fleets, n, shots)) {
    const winner = teamsAfloat(fleets, n, shots)[0];
    const ended = await db
      .update(events)
      .set({ endDate: nowIso, originalEndDate: sql`coalesce(${events.originalEndDate}, ${events.endDate})` })
      .where(and(
        eq(events.id, event.id),
        eq(events.endNotified, 0),
        isNull(events.forceEndedAt),
        event.endDate == null ? isNull(events.endDate) : eq(events.endDate, event.endDate),
      ))
      .returning({ id: events.id });
    if (ended.length) {
      log.info('battleship.ended-early', { eventId: event.id, winner: winner ?? null });
      postGameMode(event, 'battleship', {
        title: winner != null ? `${teamName.get(winner)} rule the waves` : 'Every fleet is sunk',
        description: winner != null ? 'Theirs is the last fleet afloat, so the event ends now. Final results follow.' : 'Nobody has a ship left, so the event ends now. Final results follow.',
        teamId: winner ?? null,
      });
    }
    return;
  }

  // ── Auto-calls ('team' targeting): an empty slot takes the most-backed suggestion after the wait.
  if (!phase.ended && rules.targeting === 'team' && rules.autoCallMinutes > 0) {
    const allCalls = await db
      .select({ teamId: gameModeChoices.teamId, subject: gameModeChoices.subject, resolvedAt: gameModeChoices.resolvedAt })
      .from(gameModeChoices)
      .where(and(eq(gameModeChoices.eventId, event.id), eq(gameModeChoices.kind, 'call')));
    const entries: GameModeLogEntry[] = [];
    for (const t of teamRows) {
      const mine = allCalls.filter((k) => k.teamId === t.id);
      const openCount = mine.filter((k) => !k.resolvedAt).length;
      if (openCount >= rules.callsAtOnce) continue;
      const tallies = await suggestionTallies(t.id, 'target', null);
      if (!tallies.length) continue;
      const blocked = new Set<string>([...mine.map((k) => k.subject), ...done.filter((c) => c.teamId === t.id).map((c) => String(c.tileId))]);
      for (const sub of tallies.map((x) => x.subject)) if (!cellOfTile.has(Number(sub))) blocked.add(sub);
      const lastFired = Math.max(...mine.map((k) => parseStamp(k.resolvedAt) ?? 0), 0);
      const picks = autoCallPicks({
        callsAtOnce: rules.callsAtOnce,
        autoCallMinutes: rules.autoCallMinutes,
        openCount,
        tallies,
        blocked,
        freeSinceMs: Math.max(phase.startMs ?? 0, lastFired),
        nowMs,
        stampMs: parseStamp,
      });
      for (const sub of picks) {
        if (await makeChoice(event.id, t.id, 'call', sub, null, true)) {
          const tileId = Number(sub);
          entries.push({ kind: 'call', teamId: t.id, tileId, subject: sub, text: `${cellName(cellOfTile.get(tileId) ?? 0, n)} (${label.get(tileId) ?? 'a tile'}) was called automatically: the slot was empty and it was the team's top suggestion.` });
        }
      }
    }
    await logGameMode(event.id, entries, nowIso);
  }
}

/** Hit and sink points per team, for scoreTeams. */
export async function battleshipBonus(eventId: number, rules: BattleshipRules): Promise<Record<number, number>> {
  const rows = await db
    .select({ shooterTeamId: battleshipShots.shooterTeamId, result: battleshipShots.result, via: battleshipShots.via })
    .from(battleshipShots)
    .where(eq(battleshipShots.eventId, eventId));
  return bonusFromShots(rows as { shooterTeamId: number; result: ShotResult; via: ShotVia }[], rules);
}

/** Staff: every fleet, written to the host clan's audit log with who looked. */
export async function revealAllFleets(event: { id: number; clanId: number; name: string }, byUserId: number | null) {
  const rows = await loadFleets(event.id);
  await db
    .insert(clanAuditLog)
    .values({
      clanId: event.clanId,
      eventType: 'battleship_fleets_revealed',
      actorUserId: byUserId,
      newValue: JSON.stringify({ eventId: event.id }),
      notes: `Showed every battleship fleet on ${event.name}`,
    })
    .catch((err) => log.warn('battleship.audit-failed', { eventId: event.id, message: (err as Error).message }));
  log.info('battleship.fleets-revealed', { eventId: event.id, byUserId });
  return rows.map((f) => ({ teamId: f.teamId, ships: f.ships }));
}

/** Staff: one team's fleet, opened to move it for them before the start. Logged, as it shows a hidden fleet. */
export async function openTeamFleet(event: { id: number; clanId: number; name: string }, team: { id: number; name: string }, byUserId: number | null): Promise<Ship[] | null> {
  const row = (await loadFleets(event.id)).find((f) => f.teamId === team.id) ?? null;
  await db
    .insert(clanAuditLog)
    .values({
      clanId: event.clanId,
      eventType: 'battleship_fleets_revealed',
      actorUserId: byUserId,
      newValue: JSON.stringify({ eventId: event.id, teamId: team.id }),
      notes: `Opened ${team.name}'s battleship fleet on ${event.name} to place it for them`,
    })
    .catch((err) => log.warn('battleship.audit-failed', { eventId: event.id, message: (err as Error).message }));
  return row ? row.ships : null;
}

/** Staff: take one shot back (a mistaken completion). Its points go with it; its log line stays. */
export async function undoShot(event: { id: number; clanId: number; name: string }, shotId: number, byUserId: number | null): Promise<boolean> {
  const removed = await db
    .delete(battleshipShots)
    .where(and(eq(battleshipShots.id, shotId), eq(battleshipShots.eventId, event.id)))
    .returning();
  if (!removed.length) return false;
  const s = removed[0];
  await db
    .insert(clanAuditLog)
    .values({
      clanId: event.clanId,
      eventType: 'battleship_shot_undone',
      actorUserId: byUserId,
      oldValue: JSON.stringify({ eventId: event.id, shotId, shooterTeamId: s.shooterTeamId, targetTeamId: s.targetTeamId, cell: s.cell, result: s.result, via: s.via }),
      notes: `Took back a battleship shot on ${event.name}`,
    })
    .catch((err) => log.warn('battleship.audit-failed', { eventId: event.id, message: (err as Error).message }));
  log.info('battleship.shot-undone', { eventId: event.id, shotId, byUserId });
  return true;
}
