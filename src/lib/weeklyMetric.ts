// Reading one competition metric out of a hiscores snapshot.
//
// PURE — no `@/db`, deliberately, the same split `lib/clanVisibility` is to `lib/clanAccess` and
// `lib/errorFingerprint` is to `lib/errorEvents`. `lib/weekly` re-exports all three names, so no
// call site moved.
//
// It had to come out to be testable. The rule below is a convention of the OSRS hiscores that is
// invisible in the types (`xp` is just a number) and wrong in a way nothing would notice until a
// competition sat at zero — exactly the kind of thing that should be pinned by a test rather than
// by everybody downstream remembering to floor it.

import { computeEhpEhb } from '@/lib/efficiency';
import { EFFICIENCY_SCALE, metricKeys } from '@/lib/constants';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { log } from '@/lib/logger';
import { huntStat, parseHunt } from '@/lib/itemHunt';
import { parseRunCount } from '@/lib/runCount';

/** What a weekly competition ranks by. 'efficiency' pairs with metric 'ehp' | 'ehb'. */
export type CompetitionType = 'skill' | 'boss' | 'efficiency';

export type FetchResult =
  | { kind: 'value'; value: number; snapshot: HiscoresSnapshot }
  | { kind: 'unranked' }            // 404 from hiscores OR validator rejected the RSN string outright
  | { kind: 'transient' };          // network / timeout / parse error — try again later

/**
 * Extract a single competition metric out of an already-fetched hiscores snapshot. Split from the
 * fetch so the unified stat sweep — which fetches each member's snapshot ONCE for both bingo tiles
 * and every weekly metric — can reuse it without a second network call.
 *
 * TWO DIFFERENT KINDS OF ABSENCE, and telling them apart is the whole job:
 *
 *   the key is MISSING   our parser does not know this skill or boss at all. Nothing can be
 *                        concluded, so no value and no baseline is written — the competition waits
 *                        rather than freezing at a number we invented.
 *   the value is -1      the player IS on the hiscores and is unranked for this one thing. That is
 *                        a real answer meaning "none", and it floors to 0.
 *
 * Reading -1 as a value is the failure this guards. It is the hiscores' own convention for unranked
 * and it is just a number, so it passes every type check and lands in the database as if it were an
 * XP total — where it becomes a frozen baseline of -1 and quietly adds one to every gain measured
 * against it.
 */
export function readMetricFromSnapshot(
  snapshot: HiscoresSnapshot,
  type: CompetitionType,
  metric: string,
): FetchResult {
  // Efficiency comps read a DERIVED value: the whole snapshot condensed to hours by our own engine
  // (lib/efficiency.ts), not a single field. Stored in milli-hours so the integer columns and the
  // atomic-MAX update keep working — see EFFICIENCY_SCALE.
  if (type === 'efficiency') {
    if (!snapshot.skills || !snapshot.bosses) return { kind: 'transient' };
    const { ehp, ehb } = computeEhpEhb(snapshot);
    const hours = metric === 'ehb' ? ehb : ehp;
    if (!Number.isFinite(hours)) return { kind: 'transient' };
    return { kind: 'value', value: Math.round(hours * EFFICIENCY_SCALE), snapshot };
  }

  // Several keys are their sum — a raid across its modes, several bosses, or several skills — and
  // unreadable if any one of them is.
  const keys = metricKeys(metric);
  if (keys.length > 1) {
    let total = 0;
    for (const key of keys) {
      const part = readMetricFromSnapshot(snapshot, type, key);
      if (part.kind !== 'value') return part;
      total += part.value;
    }
    return { kind: 'value', value: total, snapshot };
  }

  if (type === 'skill') {
    const skill = snapshot.skills?.[metric];
    // Unknown to the parser. Same reasoning as the boss branch below, and it is not hypothetical for
    // skills either: Sailing was a metric an admin could pick before anything downstream had heard
    // of it. Warn, because "the competition is stuck" and "we cannot read this metric" are the same
    // incident and only one of them is visible from outside.
    if (!skill || typeof skill.xp !== 'number') {
      log.warn('weekly.metric-unknown', { type, metric });
      return { kind: 'transient' };
    }
    // Unranked in this skill. A real "no XP", not a failed read — the same floor
    // `lib/statTracking.effectiveValue` applies, so the two engines agree about what -1 means.
    if (skill.xp < 0) return { kind: 'value', value: 0, snapshot };
    return { kind: 'value', value: skill.xp, snapshot };
  }

  const boss = snapshot.bosses?.[metric];
  // A missing key means our parser doesn't know this boss AT ALL (hiscores lists every
  // activity for a ranked player, unranked ones with score -1) — writing 0 here is what
  // froze whole competitions at baseline 0 when Maggot King predated the parser's boss
  // list. Treat it as a failed read so no value (and no baseline) is ever written.
  if (!boss) {
    log.warn('weekly.metric-unknown', { type, metric });
    return { kind: 'transient' };
  }
  // boss.score < 0 means the player is on hiscores but unranked for this boss — that's
  // a real "0 KC" value, not a fetch failure.
  if (boss.score < 0) return { kind: 'value', value: 0, snapshot };
  return { kind: 'value', value: boss.score, snapshot };
}

/**
 * A metric's value with the plugin's live overlay folded in: max(hiscores, live) per hiscores key, then
 * summed — so a raid across its modes (or several bosses, or several skills) takes each one's
 * freshest count, not the larger of two sums.
 */
export function effectiveMetricValue(
  snapshot: HiscoresSnapshot,
  type: CompetitionType,
  metric: string,
  liveMap: Record<string, number>,
): FetchResult {
  const keys = type === 'efficiency' ? [metric] : metricKeys(metric);
  let total = 0;
  for (const key of keys) {
    const part = readMetricFromSnapshot(snapshot, type, key);
    if (part.kind !== 'value') return part;
    total += Math.max(part.value, liveMap[key] ?? 0);
  }
  return { kind: 'value', value: total, snapshot };
}

/**
 * Each key's own count behind effectiveMetricValue, for a metric over SEVERAL bosses or skills (a
 * pet hunt whose pet drops at two bosses): what the sum is made of, so a page can show the split.
 * Null for a single key, for efficiency, and when the snapshot cannot be read.
 */
export function effectiveMetricParts(
  snapshot: HiscoresSnapshot,
  type: CompetitionType,
  metric: string,
  liveMap: Record<string, number>,
): Record<string, number> | null {
  if (type === 'efficiency') return null;
  const keys = metricKeys(metric);
  if (keys.length < 2) return null;
  const parts: Record<string, number> = {};
  for (const key of keys) {
    const part = readMetricFromSnapshot(snapshot, type, key);
    if (part.kind !== 'value') return null;
    parts[key] = Math.max(part.value, liveMap[key] ?? 0);
  }
  return parts;
}

/**
 * An item hunt's row stats off one read (lib/itemHunt rowStatKeys: "boss:generalGraardor",
 * "skill:fishing"), each max(hiscores, live) like the values above. A key the read cannot answer
 * is left out rather than written as 0, so it starts from the first read that has it.
 */
export function huntRowParts(snapshot: HiscoresSnapshot, keys: string[], liveMap: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of keys) {
    const [type, metric] = k.split(':');
    if ((type !== 'boss' && type !== 'skill') || !metric) continue;
    const part = readMetricFromSnapshot(snapshot, type, metric);
    if (part.kind === 'value') out[k] = Math.max(part.value, liveMap[metric] ?? 0);
  }
  return out;
}

/**
 * Fold a fresh read into a hunt entrant's row stats. The start of a key is its first reading and
 * never moves after; the current only goes up (a lower reading is a stale hiscores page or another
 * account on the name, the guard applyWeeklyValue keeps for the hunt's own value).
 */
export function mergeHuntRowStats(
  baseline: Record<string, number> | null | undefined,
  current: Record<string, number> | null | undefined,
  read: Record<string, number>,
): { baseline: Record<string, number>; current: Record<string, number>; changed: boolean } {
  const b = { ...(baseline ?? {}) };
  const c = { ...(current ?? {}) };
  let changed = false;
  for (const [k, v] of Object.entries(read)) {
    if (typeof b[k] !== 'number') {
      b[k] = v;
      changed = true;
    }
    if (typeof c[k] !== 'number' || v > c[k]) {
      c[k] = Math.max(v, b[k]);
      changed = true;
    }
  }
  return { baseline: b, current: c, changed };
}

/**
 * The split of a gain, one line per key, when it adds up to the gain the standings show (it always
 * does for rows captured with parts; a hand-corrected baseline drops them). Null otherwise.
 */
export function gainParts(
  baseline: Record<string, number> | null | undefined,
  current: Record<string, number> | null | undefined,
  gained: number,
): { key: string; from: number; now: number; gained: number }[] | null {
  if (!baseline || !current) return null;
  const keys = Object.keys(baseline);
  if (keys.length < 2 || !keys.every((k) => typeof current[k] === 'number')) return null;
  const rows = keys.map((key) => ({ key, from: baseline[key], now: Math.max(current[key], baseline[key]), gained: Math.max(0, current[key] - baseline[key]) }));
  return rows.reduce((n, r) => n + r.gained, 0) === gained ? rows : null;
}

/**
 * The live overlay alone for a metric, or null when it doesn't hold every key — a raid's live value is
 * only whole once each mode has been pushed; until then the sweep credits it.
 */
export function liveMetricValue(type: CompetitionType, metric: string, live: Record<string, number>): number | null {
  const keys = type === 'efficiency' ? [metric] : metricKeys(metric);
  let total = 0;
  for (const key of keys) {
    const v = live[key];
    if (typeof v !== 'number') return null;
    total += v;
  }
  return total;
}

/**
 * The hiscores stat a competition's participants carry a baseline and a current value for.
 *
 * Skill, boss and efficiency competitions rank by it, so it is simply their own type and metric. An
 * item hunt ranks by drops (lib/itemHunt) and keeps a stat only to show beside them: kills at the
 * source since the hunt started, or XP in the linked skill. A hunt with neither has no stat at all
 * (null), and nothing is read, baselined or pushed for it.
 */
export function competitionStat(comp: { type: string; metric: string; hunt?: string | null; runCount?: string | null }): { type: CompetitionType; metric: string } | null {
  if (comp.type === 'hunt') return huntStat(parseHunt(comp.hunt));
  // A run boss counted by its waves is scored from the plugin's run reports (lib/weeklyRunCredit), not read.
  if (parseRunCount(comp.runCount, comp.type, comp.metric)) return null;
  if (comp.type === 'skill' || comp.type === 'boss' || comp.type === 'efficiency') return { type: comp.type, metric: comp.metric };
  return null;
}
