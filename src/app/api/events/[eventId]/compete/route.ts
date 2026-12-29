import { NextResponse } from 'next/server';
import { eq, inArray } from 'drizzle-orm';

import { db } from '@/db';
import { eventParticipants, submissions, teams, tiles } from '@/db/schema';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { isRaceHidden } from '@/lib/raceHideAhead';
import { competeStandings } from '@/lib/competeSettle';
import { resultWords } from '@/lib/competeRules';
import type { RunRef } from '@/lib/competeRuns';
import { scoreSentence } from '@/lib/competeScore';
import { kitOf } from '@/lib/competeKit';
import { gearCheckForTiles, itemNames, loadGearCheck } from '@/lib/gearCheck';
import { formatGp } from '@/lib/itemPrices';
import { readableEventForRequest } from '@/lib/eventScope';
import { standingsScopeForRequest } from '@/lib/standingsAccess';
import { filterToVisibleTeams } from '@/lib/standingsVisibility';
import { ttlMemo } from '@/lib/ttlMemo';

/**
 * Competitive tiles' standings (lib/competeRules): per tile, each team's best result, leader first,
 * with who set it, the result in words (a score's breakdown) and the kit of the run that set it, and
 * the runs that didn't count. Read by the tile popup; hidden standings (kits and the runs that didn't
 * count included) are cut per request, after the memo.
 */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eId = parseInt((await params).eventId, 10);
  const scopedEvent = await readableEventForRequest(request, eId);
  if (!scopedEvent) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const board = await ttlMemo(`compete:${eId}`, () => load(eId), 10_000);
  // Per request, after the memo: only tiles this caller may see (lib/tilesForViewer), and only the
  // teams whose standings they may see.
  const shown = new Set((await tilesForViewer(scopedEvent, await db.query.tiles.findMany({ where: eq(tiles.eventId, eId) }))).filter((t) => !isRaceHidden(t)).map((t) => t.id));
  const scope = await standingsScopeForRequest(request, scopedEvent);
  return NextResponse.json({
    tiles: board
      .filter((t) => shown.has(t.tileId))
      .map((t) => ({ ...t, standings: filterToVisibleTeams(scope, t.standings, (s) => s.teamId), out: filterToVisibleTeams(scope, t.out, (o) => o.teamId) })),
  });
}

async function load(eId: number) {
  const [board, teamRows, people] = await Promise.all([
    competeStandings(eId),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, eId)),
    db.select({ id: eventParticipants.id, name: eventParticipants.name }).from(eventParticipants).where(eq(eventParticipants.eventId, eId)),
  ]);
  const team = new Map(teamRows.map((t) => [t.id, t.name]));
  const rsn = new Map(people.map((p) => [p.id, p.name]));
  // The run behind each standing: its first row's encounter is the kit it was set in.
  // A team gear run is every member's report: each one's kit is shown.
  const rowsOf = (ref: unknown) => (ref as RunRef | undefined)?.rows ?? [];
  const rowIds = [...new Set(board.flatMap((t) => t.standings.flatMap((s) => (t.measure === 'teamgear' ? rowsOf(s.ref) : rowsOf(s.ref).slice(0, 1)))))];
  const [encRows, check, names] = rowIds.length
    ? await Promise.all([
        db.select({ id: submissions.id, encounter: submissions.encounter, playerId: submissions.playerId, creditPlayerId: submissions.creditPlayerId }).from(submissions).where(inArray(submissions.id, rowIds)),
        loadGearCheck().catch(() => undefined),
        itemNames().catch(() => new Map<number, string>()),
      ])
    : [[], undefined, new Map<number, string>()];
  const whoOf = new Map(encRows.map((r) => [r.id, r.creditPlayerId ?? r.playerId]));
  const encOf = new Map(encRows.map((r) => [r.id, r.encounter]));
  // Each tile's kits at the prices of its opening, as its runs were judged (lib/frozenPrices).
  const tileCheck = check && rowIds.length ? await gearCheckForTiles(check, board.map((t) => t.tileId)).catch(() => check) : check;
  const unpriced = { price: () => undefined, name: (id: number) => names.get(id) };
  const kit = (tileId: number, id: number | undefined) => {
    const look = tileCheck ? tileCheck.forTile?.(tileId) ?? tileCheck : unpriced;
    const frozen = !('frozen' in look) || look.frozen !== false;
    const k = id != null ? kitOf(encOf.get(id) ?? null, look, frozen) : null;
    return k ? { ...k, priced: !!check, ...(check ? { frozen } : {}) } : null;
  };
  return board.map((t) => ({
    tileId: t.tileId,
    measure: t.measure,
    rule: t.rule,
    standings: t.standings.map((s) => {
      const parts = (s.ref as RunRef | undefined)?.parts;
      return {
        teamId: s.teamId,
        team: team.get(s.teamId) ?? '',
        value: s.value,
        by: s.playerId != null ? rsn.get(s.playerId) ?? null : null,
        at: s.at,
        words: resultWords(t.measure, s.value, formatGp, t.rule, t.unit),
        sentence: t.measure === 'score' && t.rule && parts ? scoreSentence(t.rule, s.value, parts) : null,
        kit: kit(t.tileId, rowsOf(s.ref)[0]),
        ...(t.measure === 'teamgear'
          ? { kits: rowsOf(s.ref).flatMap((id) => {
              const k = kit(t.tileId, id);
              const who = whoOf.get(id);
              return k ? [{ by: who != null ? rsn.get(who) ?? null : null, kit: k }] : [];
            }) }
          : {}),
      };
    }),
    out: t.out.map((o) => ({ teamId: o.teamId, team: team.get(o.teamId) ?? '', by: o.playerId != null ? rsn.get(o.playerId) ?? null : null, at: o.at, why: o.why })),
  }));
}
