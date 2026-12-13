/**
 * The stream's stats before the ring a viewer holds (server only): the same counts the browser makes
 * (lib/liveLayer/stats), over the stream's stored batches, a page of HISTORY_PAGE_MS game time at a time.
 *
 * THE DELAY RULE, here too. A page never reads a tick past the stream's delayed edge (liveGate), nor
 * past `before`: the browser asks with the first tick of its own ring, which is behind its picture and
 * its video. Pages wholly before the cut never change, so they are kept in memory and one build serves
 * every viewer; the last, partial page is built per minute.
 *
 * What the ring no longer keeps (lib/liveStreamRules LIVE_RING_MAX_BYTES, the oldest batches of a very
 * long stream) is not counted: the totals say "since" the first page held.
 */

import { and, asc, eq, gte, lte } from 'drizzle-orm';

import { db } from '@/db';
import { memberPersonalBests, replayStreamBatches } from '@/db/schema';
import { parseReplay } from '@/lib/clipReplay';
import { liveGate } from '@/lib/liveStreamRules';
import type { StreamRow } from '@/lib/liveStream';
import { serverLootOptions } from '@/lib/studio/itemFacts';
import { serverNpcInfo } from '@/lib/studio/npcNames';

import { computeStatsPart, type StatsPart, type TrackedPb } from './stats';

export const HISTORY_PAGE_MS = 10 * 60_000;
/** Ticks before a page read too, so a kill that began in the page before has its start. */
export const HISTORY_LEAD_MS = 3 * 60_000;
/** The partial page is built at most once a minute per stream (`before` floored to this). */
export const HISTORY_TAIL_STEP_MS = 60_000;
const BATCHES_MAX = 400;
const KEEP = 400;

/** Where a page's counting stops: the delayed edge, the newest tick held, and what the viewer asked. */
export function historyCut(s: { lastMs: number; delayMs: number }, before: number | null, now: number): number {
  const gate = Math.min(s.lastMs, liveGate(now, s.delayMs));
  return before != null && Number.isFinite(before) ? Math.min(gate, before) : gate;
}

/** How many pages there are up to `cut` (the last may be partial). */
export function pagesUpTo(firstMs: number, cut: number): number {
  return cut < firstMs ? 0 : Math.floor((cut - firstMs) / HISTORY_PAGE_MS) + 1;
}

/** The span of page `n`: [from, to] (to inclusive, never past `cut`), and whether it is whole. */
export function pageSpan(firstMs: number, n: number, cut: number): { from: number; to: number; whole: boolean } | null {
  const from = firstMs + n * HISTORY_PAGE_MS;
  if (n < 0 || from > cut) return null;
  const end = from + HISTORY_PAGE_MS - 1;
  return { from, to: Math.min(end, cut), whole: end <= cut };
}

const cache = new Map<string, StatsPart>();
/** The streamer's own overlay's newest partial page, per stream (opts.own). */
const ownTail = new Map<number, { k: string; part: StatsPart }>();
function keep(k: string, v: StatsPart): void {
  cache.delete(k);
  cache.set(k, v);
  while (cache.size > KEEP) cache.delete(cache.keys().next().value!);
}

/** The stored ticks in [from, to] (epoch ms), oldest first, one per time. */
async function framesBetween(streamId: number, from: number, to: number): Promise<unknown[][]> {
  const rows = await db
    .select({ data: replayStreamBatches.data })
    .from(replayStreamBatches)
    .where(and(eq(replayStreamBatches.streamId, streamId), gte(replayStreamBatches.toMs, from), lte(replayStreamBatches.fromMs, to)))
    .orderBy(asc(replayStreamBatches.seq))
    .limit(BATCHES_MAX);
  const out: unknown[][] = [];
  let last = -Infinity;
  for (const r of rows) {
    const rep = parseReplay(r.data);
    for (const f of rep?.frames ?? []) {
      const ms = (f as unknown[])[0];
      if (typeof ms !== 'number' || ms < from || ms > to || ms <= last) continue;
      out.push(f as unknown[]);
      last = ms;
    }
  }
  return out;
}

/** The streamer's own overlay (opts.own): its partial page is rebuilt this often, not once a minute. */
export const OWN_TAIL_STEP_MS = 5_000;

/**
 * One page's counts (null: no such page yet). Kept once whole.
 *
 * `opts.own`: for the streamer's own OBS overlay only (lib/streamTools streamStats with delayed false),
 * which is part of their own video: the cut is the newest tick held, not the delayed edge. Never for
 * anything a viewer reads.
 */
export async function historyPage(s: Pick<StreamRow, 'id' | 'firstMs' | 'lastMs' | 'delayMs'>, n: number, before: number | null, now = Date.now(), opts: { own?: boolean } = {}): Promise<StatsPart | null> {
  const rawCut = opts.own ? s.lastMs : historyCut(s, before, now);
  const span = pageSpan(s.firstMs, n, rawCut);
  if (!span) return null;
  // The partial page counts to a whole minute, so it is built once a minute however many ask.
  const step = opts.own ? OWN_TAIL_STEP_MS : HISTORY_TAIL_STEP_MS;
  const to = span.whole ? span.to : Math.max(span.from, Math.floor(span.to / step) * step);
  const k = `${s.id}:${n}:${span.whole ? 'w' : to}`;
  const hit = cache.get(k) ?? (opts.own && !span.whole && ownTail.get(s.id)?.k === k ? ownTail.get(s.id)!.part : undefined);
  if (hit) return hit;
  const frames = await framesBetween(s.id, span.from - HISTORY_LEAD_MS, to);
  const [npc, loot] = await Promise.all([serverNpcInfo().catch(() => () => null), serverLootOptions()]);
  const part = computeStatsPart(frames, { fromMs: span.from, toMs: to, npcName: (id) => npc(id)?.name ?? null, item: loot.item, rareName: loot.rareName });
  part.fromMs = span.from;
  part.toMs = to;
  // The overlay's partial page moves every few seconds: kept one per stream, apart, so it never pushes whole pages out.
  if (span.whole || !opts.own) keep(k, part);
  else {
    ownTail.delete(s.id);
    ownTail.set(s.id, { k, part });
    while (ownTail.size > KEEP) ownTail.delete(ownTail.keys().next().value!);
  }
  return part;
}

/** The streamer's tracked personal bests for this character (member_personal_bests), solo or sizeless. */
export async function streamerPbs(accountId: number): Promise<TrackedPb[]> {
  const rows = await db
    .select({ activity: memberPersonalBests.activity, centis: memberPersonalBests.centis, team: memberPersonalBests.teamSize })
    .from(memberPersonalBests)
    .where(eq(memberPersonalBests.accountId, accountId))
    .limit(500);
  const best = new Map<string, number>();
  for (const r of rows) {
    if (r.team > 1 || r.centis <= 0) continue;
    const ms = r.centis * 10;
    const a = r.activity.trim().toLowerCase();
    if (!best.has(a) || ms < best.get(a)!) best.set(a, ms);
  }
  return [...best].map(([activity, ms]) => ({ activity, ms }));
}

/** Tests: forget the kept pages. */
export function forgetHistoryCache(): void {
  cache.clear();
  ownTail.clear();
}
