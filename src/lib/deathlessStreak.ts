/**
 * Deathless streaks: a kill tile with `conditions.streak` (lib/tileConditions) asks for N kills of its
 * boss IN A ROW by one player, with no death of theirs between them ("10 Zulrah kills in a row").
 *
 * How it is kept. The kills are the tile's ordinary plugin kill credits (submissions). When the plugin
 * reports one of the player's own deaths (POST /api/plugin/moments) that breaks the streak, every kill
 * of theirs on the tile filed before that death is set aside: its `goal` becomes `streak:<death ms>`.
 * A row with a goal never counts toward the tile (lib/countProgress isPrimaryCredit), so the tile's
 * count, its completion, the board's bar and the plugin's x/N are all the CURRENT streak with no
 * change anywhere else, and the set-aside rows keep the old streaks for "best streak".
 *
 * Which deaths break it: a death to the tile's boss, or with the boss close by when it happened (the
 * plugin's look around: venom, a mechanic, a minion). With `anyDeath` every death does. A finished
 * tile is never broken.
 *
 * What it can't see: deaths are seen only while the plugin runs. A death with the plugin off, or one
 * whose report never arrived, doesn't break anything. Pure and client-safe: the board reads it too.
 * Which deaths break one: lib/deathlessStreakDeaths.
 */
export interface StreakRule {
  /** Every death breaks the streak, not only one at the tile's boss. */
  anyDeath?: boolean;
}

/** The goal prefix of a kill set aside by a death (lib/tileCaps reads only 'cap:'). */
export const STREAK_BROKEN = 'streak:';

export function streakGoal(deathMs: number): string {
  return `${STREAK_BROKEN}${Math.floor(deathMs)}`;
}

export function isStreakBroken(goal: string | null | undefined): boolean {
  return !!goal && goal.startsWith(STREAK_BROKEN);
}

/** A stored or posted streak rule, cleaned; null when it isn't one. */
export function normalizeStreak(raw: unknown): StreakRule | null {
  if (raw === true) return {};
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return r.anyDeath === true ? { anyDeath: true } : {};
}

/** A kill row as the streak reads it. */
export interface StreakRow {
  id?: number;
  playerId?: number | null;
  creditPlayerId?: number | null;
  amount: number;
  goal?: string | null;
  /** Filed at, ms. */
  at?: number;
}

const who = (r: StreakRow) => r.creditPlayerId ?? r.playerId ?? 0;

/**
 * The rows a death at `deathMs` sets aside for this player: their kills still in the streak, filed
 * at or before it. A kill filed after the death report's time is the new streak's.
 */
export function rowsToBreak(rows: readonly StreakRow[], playerId: number, deathMs: number): number[] {
  return rows.filter((r) => r.id != null && r.goal == null && who(r) === playerId && (r.at ?? Infinity) <= deathMs).map((r) => r.id!);
}

export interface StreakLine {
  playerId: number;
  /** Kills since the last death that broke it. */
  current: number;
  /** The longest run, this one included. */
  best: number;
}

/** Each player's current and best streak on one tile, best first. */
export function streakLines(rows: readonly StreakRow[]): StreakLine[] {
  const by = new Map<number, { current: number; runs: Map<string, number> }>();
  for (const r of rows) {
    if (r.goal != null && !isStreakBroken(r.goal)) continue;
    const p = who(r);
    const e = by.get(p) ?? { current: 0, runs: new Map<string, number>() };
    if (r.goal == null) e.current += r.amount;
    else e.runs.set(r.goal, (e.runs.get(r.goal) ?? 0) + r.amount);
    by.set(p, e);
  }
  return [...by.entries()]
    .map(([playerId, e]) => ({ playerId, current: e.current, best: Math.max(e.current, ...e.runs.values()) }))
    .sort((a, b) => b.best - a.best || b.current - a.current);
}

/** The rule in words, for the editor and the tile ("in a row, no death at the boss"). */
export function streakWords(rule: StreakRule): string {
  // Deaths and leaving are seen only while the plugin runs: best effort.
  return rule.anyDeath ? 'in a row without dying anywhere or leaving the boss (best effort)' : 'in a row without dying at the boss or leaving it (best effort)';
}
