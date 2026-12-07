import { comboWeightOf, type PartState } from '@/lib/combo';
import { statLabel, statUnit } from '@/lib/tileKinds';

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// How a combo's PARTS read wherever the combo shows (lib/combo, lib/comboProgress): the tile dialog's
// per-part bars, the board cell's segmented bar and hover list, and the plugin panel's part rows.
// Each part reads like it would as its own tile: "45,210 of 100,000 Thieving XP, 45%", "12 of 25
// kills, 48%", "Done". Pure.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The part fields its unit reads (a full tile row is fine). */
export interface PartUnitLike {
  tileType?: string | null;
  trackedStat?: string | null;
  statType?: string | null;
  statGoal?: number | null;
  statBasis?: string | null;
  requiredAmount?: number | null;
  itemRequirements?: string | null;
}

const UNITS: Record<string, [string, string]> = {
  kill: ['kill', 'kills'],
  pvp: ['kill', 'kills'],
  lap: ['lap', 'laps'],
  raid: ['clear', 'clears'],
  deathless: ['run', 'runs'],
  timed: ['run', 'runs'],
  lms: ['game', 'games'],
  diary: ['diary', 'diaries'],
  ca: ['task', 'tasks'],
  clog: ['new slot', 'new slots'],
  valuetotal: ['gp', 'gp'],
  gain: ['item', 'items'],
};

/**
 * What a part's count is in: "Thieving XP", "Zulrah KC", "kills", "laps", or '' when the number says
 * enough on its own (an item set's pieces). `short` drops the stat's name ("XP", "KC") for the plugin's
 * narrow rows, where the part's name is already beside it.
 */
export function partUnit(p: PartUnitLike, short = false): string {
  if (p.trackedStat && p.statGoal) {
    const kc = p.statType === 'boss' || p.statType === 'kc';
    const word = statUnit(p.trackedStat, p.statType);
    if (short) return word || 'level';
    return `${statLabel(p.trackedStat, kc ? 'boss' : p.statType)}${word ? ` ${word}` : ''}`;
  }
  if (p.itemRequirements && p.itemRequirements !== '[]') return '';
  const u = UNITS[p.tileType ?? ''];
  if (!u) return '';
  return (p.requiredAmount ?? 1) === 1 ? u[0] : u[1];
}

const num = (n: number) => Math.max(0, Math.floor(n)).toLocaleString('en-US');

/** 0..100, floored so a part never reads as done before it is. */
export function partPercent(state: PartState): number {
  if (state.done) return 100;
  if (state.current == null || state.required == null || state.required <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((state.current * 100) / state.required)));
}

/** True when the part has a count to show (a timed clear or a manual part is just done or not). */
export function partHasCount(state: PartState): boolean {
  return !state.done && state.current != null && state.required != null && state.required > 0;
}

/** "45,210 of 100,000 Thieving XP, 45%", "Done", or "Not done yet" for a part with no count. */
export function partFigures(state: PartState, unit = ''): string {
  if (state.done) return 'Done';
  if (!partHasCount(state)) return 'Not done yet';
  const req = state.required!;
  return `${num(Math.min(state.current!, req))} of ${num(req)}${unit ? ` ${unit}` : ''}, ${partPercent(state)}%`;
}

/**
 * A mix part's weight and what it has added so far: "Worth 50%, 22% so far". Both floored, like the
 * combo's own percent.
 */
export function mixPartShare(part: { comboWeight?: number | null; weight?: number | null }, state: PartState): string {
  const w = part.weight != null && part.weight > 0 ? part.weight : comboWeightOf(part);
  const worth = Math.round(w * 100);
  const earned = Math.min(worth, Math.floor(w * partPercent(state) + 1e-7));
  return `Worth ${worth}%, ${earned}% so far`;
}

/** The view fields the cell helpers read (lib/comboProgress ComboView). */
export interface ComboViewLike {
  rule: { mode: string };
  done: number;
  needed: number;
  share: number | null;
  summary: string;
  parts: { id: number; label: string; state: PartState; weight: number; unit?: string }[];
}

/** One segment of a combo cell's bar: the part's fill, and its width (a mix part's weight, else 1). */
export interface ComboSegment {
  id: number;
  label: string;
  pct: number;
  done: boolean;
  grow: number;
}

export function comboSegments(view: ComboViewLike): ComboSegment[] {
  const mix = view.rule.mode === 'mix';
  return view.parts.map((p) => ({
    id: p.id,
    label: p.label,
    pct: partPercent(p.state),
    done: p.state.done,
    grow: mix ? Math.max(0.05, p.weight) : 1,
  }));
}

/**
 * The cell's short line under its name: "1 of 2 parts", "1 of 3 parts, needs 2", or a mix's "45% done".
 * Parts done of every part, so the count matches the segments above it.
 */
export function comboCellLine(view: ComboViewLike): string {
  if (view.rule.mode === 'mix') return `${view.summary} done`;
  const total = view.parts.length;
  const done = view.parts.filter((p) => p.state.done).length;
  const base = `${done} of ${total} part${total === 1 ? '' : 's'}`;
  return view.needed < total ? `${base}, needs ${view.needed}` : base;
}

/** The hover list: each part's name and figures. */
export function comboPartLines(view: ComboViewLike): { label: string; text: string; done: boolean }[] {
  return view.parts.map((p) => ({ label: p.label, text: partFigures(p.state, p.unit ?? ''), done: p.state.done }));
}

