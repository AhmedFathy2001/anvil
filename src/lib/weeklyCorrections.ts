// Staff corrections to a weekly: the database half (rules in lib/weeklyCorrectionsRules).
//
// Every correction is a weekly_corrections row with its reason, written to the clan audit log, and
// undoable. Two things are also kept on the rows they touch, so the many places that read standings
// need no extra join:
//   - a gain correction adds into weekly_participants.gain_adjust (read through ADJUSTED_CURRENT);
//   - a removed death sets rush_death_shots.removed_at (every death list leaves it out).
// A Boss Rush's kill count, untimed deaths and removed raid kills are read from the rows by
// lib/itemHuntDb rushCounts, the one place a rush is scored.

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, rushDeathShots, users, weeklyCompetitions, weeklyCorrections, weeklyParticipants } from '@/db/schema';
import { deathCause } from '@/lib/deathSource';
import { isRush, parseHunt } from '@/lib/itemHunt';
import { oneRaidEach } from '@/lib/bossRushRules';
import {
  PAID_OUT_WARNING,
  correctionLine,
  parseCorrection,
  raidKey,
  summarize,
  type CorrectionKind,
  type EntrantCorrections,
} from '@/lib/weeklyCorrectionsRules';

type Competition = typeof weeklyCompetitions.$inferSelect;
type Row = typeof weeklyCorrections.$inferSelect;

export { ADJUSTED_CURRENT, ADJUSTED_GAIN } from '@/lib/weeklyGain';

/** A competition's corrections in force, summed per seat. Undone rows are left out. */
export async function correctionsBySeat(competitionId: number): Promise<Map<number, EntrantCorrections>> {
  // clan-scope: global -- one competition the caller already resolved for its clan.
  const rows = await db
    .select({ participantId: weeklyCorrections.participantId, kind: weeklyCorrections.kind, ref: weeklyCorrections.ref, delta: weeklyCorrections.delta, undoneAt: weeklyCorrections.undoneAt })
    .from(weeklyCorrections)
    .where(and(eq(weeklyCorrections.competitionId, competitionId), isNull(weeklyCorrections.undoneAt)));
  const by = new Map<number, typeof rows>();
  for (const r of rows) by.set(r.participantId, [...(by.get(r.participantId) ?? []), r]);
  return new Map([...by].map(([id, list]) => [id, summarize(list)]));
}

async function audit(comp: Competition, clanMemberId: number | null, eventType: string, actorUserId: number, value: Record<string, unknown>, notes: string) {
  await db.insert(clanAuditLog).values({
    clanId: comp.clanId,
    clanMemberId,
    eventType,
    actorUserId: actorUserId > 0 ? actorUserId : null,
    newValue: JSON.stringify({ competitionId: comp.id, ...value }),
    notes,
  });
}

const unitOf = (comp: Competition) => (comp.type === 'skill' ? 'XP' : 'kills');

/** Make a correction. The seat, death or raid kill must be this competition's own. */
export async function addCorrection(
  comp: Competition,
  participantId: number,
  body: Record<string, unknown>,
  by: { userId: number },
): Promise<{ ok: true; id: number } | { ok: false; error: string; status?: number }> {
  const rush = comp.type === 'hunt' && isRush(parseHunt(comp.hunt));
  const input = parseCorrection(body, { type: comp.type, rush });
  if (!input.ok) return input;
  // clan-scope: global -- a seat of this competition, which the caller resolved for its clan.
  const [seat] = await db
    .select({ id: weeklyParticipants.id, rsn: weeklyParticipants.rsn, clanMemberId: weeklyParticipants.clanMemberId, raids: weeklyParticipants.rushRaids })
    .from(weeklyParticipants)
    .where(and(eq(weeklyParticipants.id, participantId), eq(weeklyParticipants.competitionId, comp.id)));
  if (!seat) return { ok: false, error: 'That player is not in this competition.', status: 404 };

  const id = await db.transaction(async (tx) => {
    if (input.kind === 'death_shot') {
      // clan-scope: global -- the seat's own death row in this competition.
      const [shot] = await tx
        .update(rushDeathShots)
        .set({ removedAt: new Date().toISOString() })
        .where(and(eq(rushDeathShots.id, Number(input.ref)), eq(rushDeathShots.participantId, seat.id), eq(rushDeathShots.competitionId, comp.id), isNull(rushDeathShots.removedAt)))
        .returning({ id: rushDeathShots.id });
      if (!shot) return null;
    }
    if (input.kind === 'raid_kill') {
      const known = oneRaidEach(seat.raids ?? []).some(([t, at]) => raidKey(t, at) === input.ref);
      if (!known) return null;
      // clan-scope: global -- the same seat's own rows.
      const [dupe] = await tx
        .select({ id: weeklyCorrections.id })
        .from(weeklyCorrections)
        .where(and(eq(weeklyCorrections.participantId, seat.id), eq(weeklyCorrections.kind, 'raid_kill'), eq(weeklyCorrections.ref, input.ref!), isNull(weeklyCorrections.undoneAt)));
      if (dupe) return null;
    }
    if (input.kind === 'gain') {
      // clan-scope: global -- the seat resolved above.
      await tx.update(weeklyParticipants).set({ gainAdjust: sql`${weeklyParticipants.gainAdjust} + ${input.delta}` }).where(eq(weeklyParticipants.id, seat.id));
    }
    const [row] = await tx
      .insert(weeklyCorrections)
      .values({ competitionId: comp.id, participantId: seat.id, kind: input.kind, ref: input.ref, delta: input.delta, reason: input.reason, createdByUserId: by.userId > 0 ? by.userId : null })
      .returning({ id: weeklyCorrections.id });
    return row.id;
  });
  if (id == null) return { ok: false, error: input.kind === 'death_shot' ? 'That death is already out, or is not theirs.' : 'That kill is already out, or is not theirs.' };
  await audit(comp, seat.clanMemberId, 'weekly_corrected', by.userId, { rsn: seat.rsn, kind: input.kind, ref: input.ref, delta: input.delta, line: correctionLine(input, unitOf(comp)) }, input.reason);
  return { ok: true, id };
}

/** Undo a correction: its effect goes, the row stays (marked undone, by whom). */
export async function undoCorrection(comp: Competition, correctionId: number, by: { userId: number }): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
  const done = await db.transaction(async (tx) => {
    // clan-scope: global -- a correction of this competition, which the caller resolved for its clan.
    const [row] = await tx
      .update(weeklyCorrections)
      .set({ undoneAt: new Date().toISOString(), undoneByUserId: by.userId > 0 ? by.userId : null })
      .where(and(eq(weeklyCorrections.id, correctionId), eq(weeklyCorrections.competitionId, comp.id), isNull(weeklyCorrections.undoneAt)))
      .returning();
    if (!row) return null;
    if (row.kind === 'gain') {
      // clan-scope: global -- the correction's own seat.
      await tx.update(weeklyParticipants).set({ gainAdjust: sql`${weeklyParticipants.gainAdjust} - ${row.delta}` }).where(eq(weeklyParticipants.id, row.participantId));
    }
    if (row.kind === 'death_shot' && row.ref) {
      // clan-scope: global -- the correction's own death row.
      await tx.update(rushDeathShots).set({ removedAt: null }).where(and(eq(rushDeathShots.id, Number(row.ref)), eq(rushDeathShots.competitionId, comp.id)));
    }
    return row;
  });
  if (!done) return { ok: false, error: 'That correction is already undone.', status: 404 };
  // clan-scope: global -- the correction's own seat.
  const [seat] = await db.select({ rsn: weeklyParticipants.rsn, clanMemberId: weeklyParticipants.clanMemberId }).from(weeklyParticipants).where(eq(weeklyParticipants.id, done.participantId));
  await audit(comp, seat?.clanMemberId ?? null, 'weekly_correction_undone', by.userId, { rsn: seat?.rsn ?? null, kind: done.kind, correctionId: done.id, line: correctionLine(done, unitOf(comp)) }, `Undid: ${done.reason}`);
  return { ok: true };
}

export interface CorrectionsPanelData {
  kind: 'gain' | 'rush' | 'hunt' | 'none';
  unit: string;
  paidOutWarning: string | null;
  entrants: {
    id: number;
    rsn: string;
    deaths: { id: number; at: string; cause: string | null; url: string | null; removed: boolean }[];
    raids: { key: string; target: string; at: number; removed: boolean }[];
    corrections: { id: number; line: string; reason: string; by: string | null; at: string; undoneAt: string | null }[];
  }[];
}

/** Everything the staff panel shows, by entrant (sorted by name). */
export async function correctionsPanel(comp: Competition): Promise<CorrectionsPanelData> {
  const rush = comp.type === 'hunt' && isRush(parseHunt(comp.hunt));
  const kind: CorrectionsPanelData['kind'] = comp.type === 'hunt' ? (rush ? 'rush' : 'hunt') : comp.type === 'skill' || comp.type === 'boss' ? 'gain' : 'none';
  // clan-scope: global -- one competition the caller already resolved for its clan.
  const seats = await db
    .select({ id: weeklyParticipants.id, rsn: weeklyParticipants.rsn, raids: weeklyParticipants.rushRaids, optedOut: weeklyParticipants.optedOut })
    .from(weeklyParticipants)
    .where(eq(weeklyParticipants.competitionId, comp.id))
    .orderBy(asc(weeklyParticipants.rsnNormalized));
  const ids = seats.filter((s) => !s.optedOut).map((s) => s.id);
  const [rows, shots] = await Promise.all([
    ids.length
      ? db
          .select({ row: weeklyCorrections, by: users.displayName })
          .from(weeklyCorrections)
          .leftJoin(users, eq(users.id, weeklyCorrections.createdByUserId))
          .where(and(eq(weeklyCorrections.competitionId, comp.id), inArray(weeklyCorrections.participantId, ids)))
          .orderBy(asc(weeklyCorrections.id))
      : Promise.resolve([] as { row: Row; by: string | null }[]),
    rush && ids.length
      ? db
          .select({ id: rushDeathShots.id, participantId: rushDeathShots.participantId, at: rushDeathShots.occurredAt, source: rushDeathShots.source, sourceKind: rushDeathShots.sourceKind, url: rushDeathShots.screenshotUrl, removedAt: rushDeathShots.removedAt })
          .from(rushDeathShots)
          .where(and(eq(rushDeathShots.competitionId, comp.id), inArray(rushDeathShots.participantId, ids)))
          .orderBy(asc(rushDeathShots.occurredAt))
      : Promise.resolve([]),
  ]);
  const unit = unitOf(comp);
  const removedRaids = new Map<number, Set<string>>();
  for (const { row } of rows) {
    if (row.kind === 'raid_kill' && row.ref && !row.undoneAt) removedRaids.set(row.participantId, new Set([...(removedRaids.get(row.participantId) ?? []), row.ref]));
  }
  return {
    kind,
    unit,
    paidOutWarning: comp.prizesSettledAt ? PAID_OUT_WARNING : null,
    entrants: seats
      .filter((s) => !s.optedOut)
      .map((s) => ({
        id: s.id,
        rsn: s.rsn,
        deaths: shots
          .filter((d) => d.participantId === s.id)
          .map((d) => ({ id: d.id, at: d.at, cause: deathCause(d.source, d.sourceKind), url: d.url, removed: d.removedAt != null })),
        raids: rush
          ? oneRaidEach(s.raids ?? []).map(([t, at]) => ({ key: raidKey(t, at), target: t, at, removed: removedRaids.get(s.id)?.has(raidKey(t, at)) ?? false }))
          : [],
        corrections: rows
          .filter(({ row }) => row.participantId === s.id)
          .map(({ row, by }) => ({ id: row.id, line: correctionLine(row, unit), reason: row.reason, by, at: row.createdAt, undoneAt: row.undoneAt })),
      })),
  };
}

/** Seats of a competition that staff corrected (anything in force): boards mark them "adjusted by staff". */
export async function adjustedSeats(competitionId: number): Promise<Set<number>> {
  // clan-scope: global -- one competition the caller already resolved for its clan.
  const rows = await db
    .selectDistinct({ id: weeklyCorrections.participantId })
    .from(weeklyCorrections)
    .where(and(eq(weeklyCorrections.competitionId, competitionId), isNull(weeklyCorrections.undoneAt)));
  return new Set(rows.map((r) => r.id));
}

export type { CorrectionKind };
