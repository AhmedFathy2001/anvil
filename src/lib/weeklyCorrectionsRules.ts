// Staff corrections to a weekly, pure (lib/weeklyCorrections does the reads and writes).
//
// Nothing a player or the plugin reported is overwritten. A correction is a row with its reason, and
// the standings read only the rows still in force (not undone):
//   gain        a skill or boss week's gain, +/- XP or KC, on top of current - baseline
//   kc          a Boss Rush entrant's kill count, +/-
//   deaths      a Boss Rush entrant's deaths that have no screenshot row (older plugins), +/-
//   death_shot  one counted death taken out (by its rush_death_shots id)
//   raid_kill   one raid kill taken out (by "target|atMs" from rush_raids): its kill, its time and
//               its Clan Synergy go with it
//
// A removal is keyed to the row the plugin made, never a counter the plugin pushes, so a later push
// cannot bring it back: a new death is a new row, and the removed one stays removed.

export const CORRECTION_KINDS = ['gain', 'kc', 'deaths', 'death_shot', 'raid_kill'] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];
export const isCorrectionKind = (v: unknown): v is CorrectionKind => typeof v === 'string' && (CORRECTION_KINDS as readonly string[]).includes(v);

/** The most one correction may move a number: a typo guard, not a policy. */
export const MAX_CORRECTION = 1_000_000_000;
export const REASON_MAX = 200;

export interface CorrectionLike {
  kind: string;
  ref: string | null;
  delta: number;
  undoneAt: string | null;
}

/** What one entrant's corrections in force come to. */
export interface EntrantCorrections {
  gain: number;
  kc: number;
  deaths: number;
  removedDeathShots: Set<number>;
  removedRaids: Set<string>;
  /** Anything in force at all: the board says "adjusted by staff". */
  any: boolean;
}

export const NO_CORRECTIONS: EntrantCorrections = { gain: 0, kc: 0, deaths: 0, removedDeathShots: new Set(), removedRaids: new Set(), any: false };

export function summarize(rows: readonly CorrectionLike[]): EntrantCorrections {
  const out: EntrantCorrections = { gain: 0, kc: 0, deaths: 0, removedDeathShots: new Set(), removedRaids: new Set(), any: false };
  for (const r of rows) {
    if (r.undoneAt) continue;
    out.any = true;
    if (r.kind === 'gain') out.gain += r.delta;
    else if (r.kind === 'kc') out.kc += r.delta;
    else if (r.kind === 'deaths') out.deaths += r.delta;
    else if (r.kind === 'death_shot' && r.ref != null && /^\d+$/.test(r.ref)) out.removedDeathShots.add(Number(r.ref));
    else if (r.kind === 'raid_kill' && r.ref) out.removedRaids.add(r.ref);
  }
  return out;
}

/** The key a raid kill is removed by: its target and when, as rush_raids holds them. */
export const raidKey = (target: string, atMs: number) => `${target.toLowerCase()}|${Math.round(atMs)}`;

/** A raid list with the removed kills left out (they then score no kill, no time and no synergy). */
export function keptRaids(raids: readonly [string, number][], removed: ReadonlySet<string>): [string, number][] {
  if (removed.size === 0) return [...raids];
  return raids.filter(([t, at]) => !removed.has(raidKey(t, at)));
}

/** A skill or boss week's gain with staff corrections: never below nothing. */
export function correctedGain(raw: number, adjust: number): number {
  return Math.max(0, raw + adjust);
}

/**
 * A Boss Rush entrant's kill count and deaths with corrections. `removedRaidKills`: raid kills taken
 * out that were in the raw count. Deaths: the raw counter less the screenshot rows taken out (each was
 * one of its increments), plus or minus the untimed adjustment.
 */
export function correctedRush(raw: { kc: number; deaths: number }, c: Pick<EntrantCorrections, 'kc' | 'deaths'>, removedDeathRows: number, removedRaidKills: number): { kc: number; deaths: number } {
  return {
    kc: Math.max(0, raw.kc - removedRaidKills + c.kc),
    deaths: Math.max(0, raw.deaths - removedDeathRows + c.deaths),
  };
}

export type CorrectionInput =
  | { ok: true; kind: CorrectionKind; ref: string | null; delta: number; reason: string }
  | { ok: false; error: string };

/**
 * A correction as staff entered it, checked. `weeklyType` is the competition's: gains belong to skill
 * and boss weeks (and efficiency), the rest to a Boss Rush.
 */
export function parseCorrection(body: Record<string, unknown>, weekly: { type: string; rush: boolean }): CorrectionInput {
  const kind = body.kind;
  if (!isCorrectionKind(kind)) return { ok: false, error: 'Unknown correction.' };
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, REASON_MAX) : '';
  if (!reason) return { ok: false, error: 'Say why: the reason goes in the audit log.' };
  const isGain = kind === 'gain';
  if (isGain && weekly.type === 'hunt') return { ok: false, error: 'An item hunt is corrected through its drops.' };
  // Efficiency weeks are kept in thousandths of an hour; a hand correction there is not offered yet.
  if (isGain && weekly.type !== 'skill' && weekly.type !== 'boss') return { ok: false, error: 'Only a skill or boss week takes a gain correction.' };
  if (!isGain && !weekly.rush) return { ok: false, error: 'That correction is for a Boss Rush.' };
  if (kind === 'death_shot') {
    const id = typeof body.ref === 'number' ? body.ref : typeof body.ref === 'string' ? Number(body.ref) : NaN;
    if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'Which death?' };
    return { ok: true, kind, ref: String(id), delta: 0, reason };
  }
  if (kind === 'raid_kill') {
    const ref = typeof body.ref === 'string' ? body.ref.trim().toLowerCase() : '';
    if (!/^.+\|\d+$/.test(ref) || ref.length > 200) return { ok: false, error: 'Which kill?' };
    return { ok: true, kind, ref, delta: 0, reason };
  }
  const delta = typeof body.delta === 'number' ? Math.round(body.delta) : NaN;
  if (!Number.isFinite(delta) || delta === 0) return { ok: false, error: 'Enter the amount to add, or below 0 to take off.' };
  if (Math.abs(delta) > MAX_CORRECTION) return { ok: false, error: 'That is more than any week could move.' };
  return { ok: true, kind, ref: null, delta, reason };
}

/** The line a correction reads as in the panel and the audit log. */
export function correctionLine(c: { kind: string; delta: number; ref: string | null }, unit: string): string {
  const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('en-US')}`;
  switch (c.kind) {
    case 'gain':
      return `${signed(c.delta)} ${unit}`;
    case 'kc':
      return `${signed(c.delta)} kills`;
    case 'deaths':
      return `${signed(c.delta)} deaths`;
    case 'death_shot':
      return 'A death taken out';
    case 'raid_kill': {
      const target = (c.ref ?? '').split('|')[0];
      return `A ${target || 'raid'} kill taken out`;
    }
    default:
      return 'Correction';
  }
}

/** The warning when a finished competition has already paid out: corrections no longer move the coffer. */
export const PAID_OUT_WARNING = 'This competition has already paid out. Corrections change the standings, not what was paid. Adjust the ledger on the coffer page if a prize has to change.';
