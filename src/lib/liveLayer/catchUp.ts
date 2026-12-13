/**
 * "Catch me up": the stream so far in a few lines, for someone who just arrived. PURE.
 *
 * Built from the stats engine's counts (kills, loot, deaths: lib/liveLayer/stats) and the stream's
 * moments, only as far as the delayed playhead (the caller passes counts made up to it), so a line can
 * never tell what the picture hasn't shown. Repeats fold into one line ("12 Vorkath kills, best 1:36"),
 * rare and valuable drops keep their own, at most CATCH_UP_MAX lines, ranked by what matters most.
 *
 * Each line jumps to its moment: inside the ring the page holds it seeks the picture; older, it opens the
 * stored recording when the streamer keeps a public replay; otherwise it is not kept and says so.
 * Other players are never named: a line is about the streamer only.
 */

import { clock, type LiveStats, type StatsPart } from './stats';
import { formatGp } from '@/lib/itemPrices';

export const CATCH_UP_MAX = 5;
/** Shown on join once the stream is at least this old. */
export const CATCH_UP_MIN_AGE_MS = 15 * 60_000;
/** A drop worth this much gets its own line even when not rare. */
export const CATCH_UP_DROP_MIN_GP = 1_000_000;

export type JumpWhere = 'buffer' | 'recording' | 'none';

export interface CatchUpLine {
  key: string;
  /** The line's main words: "12 Vorkath kills". */
  title: string;
  /** The detail: "best 1:36, PB 1:31". */
  detail: string;
  /** The moment it jumps to (game time). */
  ms: number;
  kind: 'kills' | 'drop' | 'death' | 'level';
  weight: number;
}

export interface CatchUpInput {
  part: StatsPart;
  stats: LiveStats;
  /** Level-ups from the moments, if any: [ms, words]. */
  levels?: readonly { ms: number; label: string }[];
}

/** The summary lines, best first, at most CATCH_UP_MAX. */
export function catchUpLines(input: CatchUpInput, max = CATCH_UP_MAX): CatchUpLine[] {
  const out: CatchUpLine[] = [];
  const { part, stats } = input;
  // Kills, one line per NPC.
  const byNpc = new Map<number, typeof part.kills>();
  for (const k of part.kills) byNpc.set(k.npcId, [...(byNpc.get(k.npcId) ?? []), k]);
  for (const [npcId, kills] of byNpc) {
    const best = kills.reduce((b, k) => (k.ms < b.ms ? k : b), kills[0]);
    const name = kills[0].name ?? 'NPC';
    const pb = stats.focus?.npcId === npcId ? stats.focus.pbMs : null;
    const detail = [best.ms >= 1000 ? `best ${clock(best.ms)}` : null, pb != null ? (best.ms < pb ? 'a new personal best' : `${clock(best.ms - pb)} short of the PB`) : null].filter(Boolean).join(', ');
    out.push({ key: `k${npcId}`, title: kills.length === 1 ? `1 ${name} kill` : `${kills.length} ${name} kills`, detail, ms: best.endMs, kind: 'kills', weight: 50 + Math.min(40, kills.length) });
  }
  // Drops: rare ones and big ones, each its own line.
  for (const l of part.loot) {
    if (!l.rare && !((l.value ?? 0) >= CATCH_UP_DROP_MIN_GP)) continue;
    out.push({ key: `d${l.ms}`, title: l.label, detail: l.value != null ? formatGp(l.value) : 'Rare drop', ms: l.ms, kind: 'drop', weight: l.rare ? 100 : 80 + Math.min(19, (l.value ?? 0) / 10_000_000) });
  }
  // Deaths, folded.
  if (part.deaths.length) {
    const n = part.deaths.length;
    out.push({ key: 'deaths', title: n === 1 ? 'One death' : `${n} deaths`, detail: n === 1 ? 'then back to it' : 'and back each time', ms: part.deaths[n - 1], kind: 'death', weight: 60 });
  }
  for (const lv of input.levels ?? []) out.push({ key: `l${lv.ms}`, title: lv.label, detail: 'Level up', ms: lv.ms, kind: 'level', weight: 40 });
  return out.sort((a, b) => b.weight - a.weight || b.ms - a.ms).slice(0, max);
}

/** Where a jump to `ms` plays: the ring the page holds, the stored recording, or nowhere. */
export function jumpWhere(ms: number, held: { firstMs: number | null; headMs: number | null }, recording: boolean): JumpWhere {
  if (held.firstMs != null && held.headMs != null && ms >= held.firstMs && ms <= held.headMs) return 'buffer';
  return recording ? 'recording' : 'none';
}

/** Whether the card shows on join: an old enough stream, not dismissed for this stream. */
export function showCatchUpOnJoin(p: { streamStartMs: number; headMs: number | null; dismissed: boolean; lines: number }): boolean {
  return !p.dismissed && p.lines > 0 && p.headMs != null && p.headMs - p.streamStartMs >= CATCH_UP_MIN_AGE_MS;
}

/** "22 min ago", "1 h 5 min ago", "just now". */
export function agoWords(ms: number, nowMs: number): string {
  const m = Math.max(0, Math.round((nowMs - ms) / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

/** "You joined 1 h 48 min in". */
export function joinedWords(streamStartMs: number, headMs: number): string {
  const m = Math.max(0, Math.round((headMs - streamStartMs) / 60_000));
  return m < 60 ? `You joined ${m} min in` : `You joined ${Math.floor(m / 60)} h ${m % 60} min in`;
}

export const catchUpDismissKey = (streamKey: string): string => `anvil-live-catchup:${streamKey}`;
