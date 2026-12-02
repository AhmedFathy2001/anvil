/**
 * Runs: depth-and-time content, shown to people as its own "Runs" family, never as raids. A run goes
 * as deep as it can; a tile asks for a depth reached in one run, optionally within a time at that
 * depth, under the usual gear rules. Delve runs (Doom of Mokhaiotl) and wave runs (Fortis
 * Colosseum, Inferno, Fight Caves).
 *
 * Plumbing: a run is stored and judged as a raid tile (tileType 'raid', conditions.raids holding one
 * pick of the run's id, its `depth`) and the plugin reports it as one `raid` fact when the run ends
 * (`dl` deepest cleared, `sp` added-up seconds after each step), so the facts, keys and judging
 * (lib/tileConditions) are shared. Only the words differ.
 *
 * Pure: no database.
 */
import { RUN_DEPTH, clockWords, isRunId, runKindLabel, type RaidPick, type RunId, type TileConditions } from '@/lib/tileConditions';
import { RAID_OPTIONS, RUN_IDS } from '@/lib/tileCreatorConfig';

export interface RunKind {
  /** The raid id it is stored and judged under. */
  id: RunId;
  /** "Delve run" / "Wave run". */
  label: string;
  /** Where it is done: "Doom of Mokhaiotl". */
  place: string;
  /** The key the plugin's fact comes back under (lower case). */
  key: string;
  /** The depth unit: "delve" / "wave". */
  depth: 'delve' | 'wave';
  depthMin: number;
  depthMax: number;
  /** The depth a new tile starts at. */
  depthStart: number;
}

export const RUN_KINDS: RunKind[] = RUN_IDS.map((id) => {
  const opt = RAID_OPTIONS.find((r) => r.id === id)!;
  const d = RUN_DEPTH[id];
  return { id, label: runKindLabel(id), place: opt.label, key: opt.modes[0].name.toLowerCase(), depth: d.word, depthMin: d.min, depthMax: d.max, depthStart: d.start };
});

export function runKind(id: RunId): RunKind {
  return RUN_KINDS.find((k) => k.id === id)!;
}

/** True when a raid tile's picks are all runs: it is shown as a run tile. */
export function isRunConditions(c: TileConditions | null | undefined): boolean {
  const picks = c?.raids ?? [];
  return picks.length > 0 && picks.every((p) => isRunId(p.raid));
}

/** A fresh run pick: one run reaching the kind's starting depth. */
export function newRunPick(id: RunId = 'doom'): RaidPick {
  return { raid: id, modes: ['normal'], depth: RUN_DEPTH[id].start };
}

/** What a run's time is, said once under its clock. */
export function runTimeNote(id: RunId): string {
  const w = RUN_DEPTH[id].word;
  return `The game’s own ${w} times added up to when that ${w} was cleared; ${w === 'delve' ? 'the walk and loot choices between delves' : 'the breaks between waves'} don’t count. Only the run up to that ${w} is judged: going deeper never hurts. Read from the chat, so a screenshot of the ${w} lines proves it.`;
}

/** One sentence for a run tile: "3 Doom of Mokhaiotl delve runs to delve 16, delve 16 in 20:00 or less." */
export function runTileSentence(c: TileConditions, amount: number): string {
  const p = c.raids?.[0];
  if (!p || !isRunId(p.raid)) return '';
  const k = runKind(p.raid);
  const n = Math.max(1, amount);
  const head = `${n > 1 ? `${n} ` : ''}${k.place} ${k.depth} run${n > 1 ? 's' : ''}${p.depth != null ? ` to ${k.depth} ${p.depth}` : ''}`;
  const time = p.under != null ? `, ${p.depth != null ? `${k.depth} ${p.depth} ` : ''}in ${clockWords(p.under)} or less` : '';
  return `${head}${time}.`;
}
