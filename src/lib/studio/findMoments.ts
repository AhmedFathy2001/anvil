/**
 * "Find moments": clip-worthy stretches across a whole recorded session, proposed from its moments
 * feed (lib/replaySessionRules sessionMoments): each moment padded with a lead-in and a lead-out,
 * moments close together joined into one stretch (never past the cut limit), named after the
 * moment that matters most in it and ranked (deaths, then rare or valuable loot, kills, level-ups and
 * hits; the caller leaves out loot under its threshold, lib/studio/loot lootShown). The
 * session player lists them to tick, nudge, then open as one video or cut as separate clips. Pure.
 */
import type { ReplayEventKind } from './events';
import { CUT_MAX_MS } from './sessionPlayer';

export interface SessionMomentLike {
  /** ms from the session's start. */
  at: number;
  kind: ReplayEventKind;
  label: string;
  amount: number | null;
  /** Loot that is a pet, raid unique, collection log item or clue scroll. */
  rare?: boolean;
}

export interface Proposal {
  /** Stable while the list stays the same: the first moment's time and kind. */
  key: string;
  inMs: number;
  outMs: number;
  /** The kind of the moment that names it. */
  kind: ReplayEventKind;
  /** Short words: "Tekton went down", "Hit 75". */
  label: string;
  /** How many moments it holds. */
  count: number;
  /** Higher plays first in the list. */
  score: number;
}

export interface FindOptions {
  /** Lead-in before the first moment and lead-out after the last, ms. */
  beforeMs?: number;
  afterMs?: number;
  /** Stretches closer than this are joined (when the joined one stays within maxMs). */
  joinMs?: number;
  /** Longest proposal (the cut limit). */
  maxMs?: number;
  /** Most hit-only stretches proposed (the biggest kept): a raid lands hundreds. */
  maxHits?: number;
  /** A hit below this never makes a proposal of its own. */
  minHit?: number;
}

export const FIND_BEFORE_MS = 8_000;
export const FIND_AFTER_MS = 4_000;
export const FIND_JOIN_MS = 4_000;
export const FIND_MAX_HITS = 10;
export const FIND_MIN_HIT = 50;
/** The kinds the finder reads (xp drops and chat are too many to clip). */
export const FIND_KINDS: readonly ReplayEventKind[] = ['death', 'kill', 'level', 'drop', 'hit'];

/**
 * What a moment weighs: deaths first, then rare loot, then loot by its value (above a kill from
 * 100k up, a 10m drop near a death), kills, level-ups and hits by size.
 */
export function momentWeight(m: Pick<SessionMomentLike, 'kind' | 'amount' | 'rare'>): number {
  switch (m.kind) {
    case 'death':
      return 100;
    case 'kill':
      // A fold of a crowd ("14 Nylocas killed", its amount the count) weighs like a fair hit, not a boss.
      return m.amount != null ? 25 : 80;
    case 'level':
      return 50 + Math.min(20, Math.max(0, (m.amount ?? 0) - 79));
    case 'drop':
      if (m.rare) return 95;
      // Loot's amount is its value in gp: 100k weighs 82, 1m 88, 10m and more 94.
      if (m.amount != null && m.amount > 0) return Math.min(94, Math.max(40, 82 + 6 * Math.log10(m.amount / 100_000)));
      return 40;
    case 'hit':
      // Bigger is better, all below a drop: 10 to 29 over 0 to 200 damage.
      return 10 + 19 * Math.min(1, Math.max(0, m.amount ?? 0) / 200);
    default:
      return 0;
  }
}

/** A moment's words for a proposal: kills, deaths, level-ups and drops as read; a hit by its size. */
export function momentTitle(m: Pick<SessionMomentLike, 'kind' | 'label' | 'amount'>): string {
  if (m.kind === 'hit' && m.amount != null) {
    // "Zezima hit 75 on Tekton (3 hits)" reads "Zezima hit 75 on Tekton"; words naming no one ("3 hits, biggest 75 on an NPC") read "Hit 75".
    const words = m.label.replace(/ \(\d+ hits\)$/, '');
    return / \d+ on (?!an? (?:NPC|player)$)/.test(words) ? words : `Hit ${m.amount}`;
  }
  return m.label;
}

/** The hits worth a proposal of their own: at least minHit, the biggest maxHits of them. */
function keptHits(list: readonly SessionMomentLike[], minHit: number, maxHits: number): Set<SessionMomentLike> {
  const hits = list.filter((m) => m.kind === 'hit' && (m.amount ?? 0) >= minHit);
  hits.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0) || a.at - b.at);
  return new Set(hits.slice(0, Math.max(0, maxHits)));
}

/**
 * The proposals for a session `durationMs` long from its `moments` (any order), only of `kinds`,
 * ranked best first. Each covers its moments from `beforeMs` before the first to `afterMs` after
 * the last, inside the session; one that would pass `maxMs` is ended where it reaches it.
 */
export function findMoments(moments: readonly SessionMomentLike[], durationMs: number, kinds: ReadonlySet<ReplayEventKind> = new Set(FIND_KINDS), opts: FindOptions = {}): Proposal[] {
  const before = opts.beforeMs ?? FIND_BEFORE_MS;
  const after = opts.afterMs ?? FIND_AFTER_MS;
  const join = opts.joinMs ?? FIND_JOIN_MS;
  const max = Math.max(1_000, Math.min(CUT_MAX_MS, opts.maxMs ?? CUT_MAX_MS));
  const dur = Math.max(0, durationMs);
  const wanted = moments.filter((m) => kinds.has(m.kind) && FIND_KINDS.includes(m.kind) && Number.isFinite(m.at) && m.at >= 0 && m.at <= dur);
  const hits = keptHits(wanted, opts.minHit ?? FIND_MIN_HIT, opts.maxHits ?? FIND_MAX_HITS);
  const picked = wanted.filter((m) => m.kind !== 'hit' || hits.has(m)).sort((a, b) => a.at - b.at);

  type Run = { inMs: number; outMs: number; list: SessionMomentLike[] };
  const runs: Run[] = [];
  for (const m of picked) {
    const inMs = Math.max(0, m.at - before);
    const outMs = Math.min(dur, m.at + after);
    const cur = runs[runs.length - 1];
    if (cur && inMs - cur.outMs < join && Math.max(outMs, cur.outMs) - cur.inMs <= max) {
      cur.outMs = Math.max(cur.outMs, outMs);
      cur.list.push(m);
    } else runs.push({ inMs, outMs: Math.min(outMs, inMs + max), list: [m] });
  }

  const out: Proposal[] = runs
    .filter((r) => r.outMs > r.inMs)
    .map((r) => {
      let lead = r.list[0];
      for (const m of r.list) if (momentWeight(m) > momentWeight(lead)) lead = m;
      const weights = r.list.map(momentWeight).sort((a, b) => b - a);
      // The best moment counts in full, the rest a little: a fight with a kill and three big hits beats a lone kill.
      const score = weights[0] + weights.slice(1).reduce((t, w) => t + w * 0.1, 0);
      return { key: `${r.list[0].at}:${r.list[0].kind}`, inMs: r.inMs, outMs: r.outMs, kind: lead.kind, label: momentTitle(lead), count: r.list.length, score };
    });
  out.sort((a, b) => b.score - a.score || a.inMs - b.inMs);
  return out;
}

/** A proposal's in or out moved by `deltaMs`, kept inside the session, at least a second long and within the cut limit. */
export function nudge(p: Pick<Proposal, 'inMs' | 'outMs'>, edge: 'in' | 'out', deltaMs: number, durationMs: number): { inMs: number; outMs: number } {
  const dur = Math.max(0, durationMs);
  let { inMs, outMs } = p;
  if (edge === 'in') inMs = Math.max(0, Math.max(outMs - CUT_MAX_MS, Math.min(outMs - 1_000, inMs + deltaMs)));
  else outMs = Math.min(dur, Math.min(inMs + CUT_MAX_MS, Math.max(inMs + 1_000, outMs + deltaMs)));
  return { inMs: Math.round(inMs), outMs: Math.round(outMs) };
}

/** Picked proposals in session order (how they play one after another). */
export const inSessionOrder = <T extends Pick<Proposal, 'inMs'>>(list: readonly T[]): T[] => [...list].sort((a, b) => a.inMs - b.inMs);

export interface CutGroup<T> {
  /** The stretch cut from the session for these parts. */
  inMs: number;
  outMs: number;
  parts: T[];
}

/**
 * Picked stretches as the cuts to make for one video: in session order, neighbours that fit in one
 * cut together (first in to last out within `maxMs`) share it and play as separate clips of it. A
 * sequence draws from a few replays at most (MAX_SOURCES), so the Olm's five phases are one cut, not five.
 */
export function cutGroups<T extends { inMs: number; outMs: number }>(list: readonly T[], maxMs = CUT_MAX_MS): CutGroup<T>[] {
  const out: CutGroup<T>[] = [];
  for (const p of inSessionOrder(list)) {
    const g = out[out.length - 1];
    if (g && Math.max(g.outMs, p.outMs) - g.inMs <= maxMs) {
      g.outMs = Math.max(g.outMs, p.outMs);
      g.parts.push(p);
    } else out.push({ inMs: p.inMs, outMs: p.outMs, parts: [p] });
  }
  return out;
}
