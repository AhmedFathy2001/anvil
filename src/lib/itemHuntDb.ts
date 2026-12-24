// Item hunt: the database half (rules in lib/itemHunt).
//
// THE DATA SOURCE is the plugin's moment reports (POST /api/plugin/moments): the same 'drop', 'pet'
// and 'clog' observations the highlight feed classifies. They arrive for every plugin user with a
// seat in the clan, event or no event; the route hands them here before the feed's own floors
// decide what to keep, so a hunt sees every report, not only the ones worth a feed line. Nothing new
// is asked of the plugin: a hunt's item ids ride on the config's existing `luckItemIds`, which is
// what makes the plugin report an item whatever it sells for (the head-to-head drop races do the
// same, lib/h2h).
//
// Everything that counts is a hunt_drops row: a plugin report, or a manual proof staff approved.
//
// TRUST. A plugin report is the client's word and no hiscores read can confirm a drop, so a report
// alone never ends a hunt and never pays a prize: both wait for staff (recordHuntReports,
// decideHuntDrop, huntPrizeBoard).

import { countsWorld } from '@/lib/competitionGame';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanRoster, huntDrops, rushDeathShots, rushKillShots, rushLoot, users, weeklyCompetitions, weeklyParticipants, type HuntDropRow } from '@/db/schema';
import { parseStamp } from '@/lib/dbTime';
import { dropCounts } from '@/lib/h2hRules';
import {
  type BountyClaim,
  type DropSighting,
  type HuntConfig,
  type HuntDrop,
  type HuntEntrant,
  type HuntRates,
  type HuntRowProgress,
  huntReportItemIdsOf,
  huntBountyClaims,
  unconfirmedBountyDrops,
  huntPets,
  huntRsnKey,
  defaultHuntTitle,
  huntRowProgress,
  type HuntReport,
  type HuntRow,
  BURST_WINDOW_MS,
  bossKeyForSource,
  countedDrops,
  dropFlag,
  dropWeight,
  awaitingConfirmation,
  huntEndsAt,
  huntSettingsFromInput,
  huntEndingWords,
  serverDropKey,
  unconfirmedPrizeDrops,
  huntStat,
  MAX_ITEM_POINTS,
  MAX_ROW_GP,
  isRush,
  rushBossKeys,
  rushTargets,
  rushLootTarget,
  isSameDrop,
  manualSourceAllowed,
  matchHuntReport,
  mergeSighting,
  parseHunt,
  rankHunt,
  serializeHunt,
  dropScored,
  itemStillScores,
} from '@/lib/itemHunt';
import { huntRates } from '@/lib/huntRates';
import { EXPIRED_PROOF_URL } from '@/lib/eventMediaRetentionRules';
import { rushTargetDropIds } from '@/lib/bossRush';
import { MAX_RUSH_ADJUST, MAX_HAUL_GP, RUSH_SAME_DEATH_MS, gpShort, isAnyBoss, rushHaulGp, isGroupTarget, isRaidRepeat, oneRaidEach, raidOfTarget, rushFromInput, rushSynergy, rushTakesRaidMode, togetherRuns, rushHiscoresCheck, rushKillProofAt, type RushEvent, type RushHeldRow, type RushRules } from '@/lib/bossRushRules';
import { bossKeyForName } from '@/lib/pluginStats';
import { killTargetKeys } from '@/lib/pluginFacts/match';
import { claimTileFacts, type FactOwner } from '@/lib/pluginFacts/factIdStore';
import type { KillRule, ValueRule } from '@/lib/pluginFacts/rules';
import { pricesAsOf } from '@/lib/priceSnapshots';
import { getItemPrices } from '@/lib/itemPrices';
import { frozenPrices } from '@/lib/frozenPrices';
import { log } from '@/lib/logger';
import { deathCause } from '@/lib/deathSource';
import { newProofKey } from '@/lib/proofAfter';
import { rateLimitByKey } from '@/lib/rate-limit';
import { clogItemIdByName } from '@/lib/moments';
import { computeLeaderboard, countsTowardLeaderboard, getEffectiveParticipants, type LeaderboardEntry } from '@/lib/weekly';
import { weeklyStatus } from '@/lib/weeklyStage';
import { correctionsBySeat } from '@/lib/weeklyCorrections';
import { NO_CORRECTIONS, correctedRush, keptRaids, raidKey } from '@/lib/weeklyCorrectionsRules';

type Competition = typeof weeklyCompetitions.$inferSelect;
type CompetitionLike = Pick<Competition, 'id' | 'type' | 'startDate' | 'endDate'> & { hunt?: string | null };

const windowOf = (comp: { startDate: string; endDate: string }) => ({ startMs: parseStamp(comp.startDate), endMs: parseStamp(comp.endDate) });

type EntrantSource = { rsn: string; baselineValue: number | null; currentValue: number | null; huntBaseline?: Record<string, number> | null; huntCurrent?: Record<string, number> | null };

/**
 * What rankHunt needs of each entrant: the hunt's one stat gained, and on a v2 hunt their Due over
 * the rows' drop rates (lib/itemHunt huntRowProgress). Every board ranks through this, so the page,
 * the panel, the results post and the prize settle all put the driest in the same order.
 */
function huntEntrants(config: HuntConfig, participants: EntrantSource[], rates: HuntRates, tracked = true, rush: RushCounts | null = null): HuntEntrant[] {
  return participants.map((p) => {
    const statGain = tracked && p.baselineValue != null && p.currentValue != null ? Math.max(0, p.currentValue - p.baselineValue) : null;
    if (isRush(config)) {
      // Kills the plugin reported. "Every kill counts": the hiscores gain at the targets the hiscores
      // keep (the way Boss of the Week reads it), plus the plugin's at the ones they do not.
      const mine = rush?.get(huntRsnKey(p.rsn));
      // Plugin only after a switch from every kill: the kills the hiscores had counted by then stay.
      const raw =
        config.rush.kcSource === 'any' ? (statGain ?? 0) + (mine?.offHiscores ?? 0) : (mine?.kc ?? 0) + carriedKills(config.rush.carry, huntRsnKey(p.rsn));
      // Staff corrections (lib/weeklyCorrections): raid kills taken out and the kill count moved by hand.
      const kc = Math.max(0, raw - (mine?.removedRaidKills ?? 0) + (mine?.kcAdjust ?? 0));
      // Clan Synergy rides a kill that counts: no more kills done together than kills scored.
      const synergyAt = (mine?.synergyAt ?? []).slice(0, kc);
      const synergy = synergyAt.reduce((n, [, pts]) => n + pts, 0);
      const counted = mine ? { ...mine, synergy, synergyAt } : mine;
      return { rsn: p.rsn, statGain, ...(mine?.corrected ? { corrected: true } : {}), rush: { kc, deaths: mine?.deaths ?? 0, synergy, adjust: mine?.adjust ?? 0, held: mine?.held ?? 0, events: rushTimeline(config.rush, kc, counted), loot: mine?.loot ?? [], ...(mine?.prices ? { prices: mine.prices } : {}) } };
    }
    return { rsn: p.rsn, statGain, ...(config.v === 2 ? { due: huntRowProgress(config, p.huntBaseline, p.huntCurrent, rates).due } : {}) };
  });
}

/** The kills a switch to plugin only carried for this name: an own, numeric entry or nothing. */
function carriedKills(carry: Record<string, number> | undefined, key: string): number {
  if (!carry || !Object.hasOwn(carry, key)) return 0;
  const n = carry[key];
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

/** A hiscores gain seen this soon after a plugin kill is that kill (the sweep reads about every 15 minutes). */
const RUSH_GAIN_MATCH_MS = 30 * 60_000;

/**
 * When each of an entrant's kills, deaths and synergy happened, for scoring in order (lib/bossRushRules
 * rushTotal). Kills: the hiscores gains as they were seen ("every kill"), or the plugin's kills at group
 * * targets; an "every kill" gain with no time takes the plugin's kill time, and what still has none counts from the
 * start. Deaths: each counted one's own time. Drops are added by rankHunt, which has them.
 */
function rushTimeline(rules: RushRules, kc: number, mine: RushCounts extends Map<string, infer V> ? V | undefined : never): RushEvent[] {
  const out: RushEvent[] = [];
  const timed = rules.kcSource === 'any' ? (mine?.gains ?? []) : (mine?.killTimes ?? []).map((at): [number, number] => [at, 1]);
  let known = 0;
  for (const [at, by] of timed) {
    if (known >= kc) break;
    const n = Math.min(by, kc - known);
    known += n;
    out.push({ at, pts: n * rules.kcPoints, kind: 'kill' });
  }
  // "Every kill" kills seen without a time (an older gain): the plugin's own kill times stand in,
  // oldest first, so a raid finished after a death is not scored before it.
  if (rules.kcSource === 'any') {
    for (const at of mine?.killTimes ?? []) {
      if (known >= kc) break;
      if (timed.some(([t]) => Math.abs(t - at) <= RUSH_GAIN_MATCH_MS)) continue;
      known++;
      out.push({ at, pts: rules.kcPoints, kind: 'kill' });
    }
  }
  if (kc > known) out.push({ at: 0, pts: (kc - known) * rules.kcPoints, kind: 'kill' });
  const deaths = mine?.deathTimes ?? [];
  for (const at of deaths) out.push({ at, pts: -rules.deathPoints, kind: 'death' });
  const untimed = Math.max(0, (mine?.deaths ?? 0) - deaths.length);
  if (untimed > 0) out.push({ at: 0, pts: -untimed * rules.deathPoints, kind: 'death' });
  for (const [at, pts] of mine?.synergyAt ?? []) out.push({ at, pts, kind: 'synergy' });
  return out;
}

/** A rush's plugin-reported kills (all, and at targets the hiscores do not keep), deaths and Clan Synergy per entrant, by normalised name. */
type RushCounts = Map<
  string,
  {
    kc: number;
    offHiscores: number;
    deaths: number;
    synergy: number;
    adjust: number;
    /** "Plugin only": kills held back because the hiscores do not show them yet, and where. */
    held: number;
    heldRows: RushHeldRow[];
    /** When things happened, for scoring in order: hiscores gains [at, by], plugin kills at group targets, counted deaths, synergy [at, pts]. */
    gains: [number, number][];
    killTimes: number[];
    deathTimes: number[];
    synergyAt: [number, number][];
    /** Staff corrections in force: raid kills taken out of the raw count, and the kill count moved by hand. */
    removedRaidKills: number;
    kcAdjust: number;
    corrected: boolean;
    /** Loot value: each counted drop [at ms, gp], priced (lib/bossRushRules rushHaulGp). */
    loot: [number, number][];
    /** Loot value 'uniques': the listed items' prices as the rush began. */
    prices?: ReadonlyMap<number, number>;
  }
>;

/** The prices a rush's loot is judged on: the day's snapshot nearest before it began, else today's. */
async function rushPrices(competitionId: number): Promise<(id: number) => number | undefined> {
  // clan-scope: global -- one competition's start by its id; the caller settled the owning clan.
  const [comp] = await db.select({ start: weeklyCompetitions.startDate }).from(weeklyCompetitions).where(eq(weeklyCompetitions.id, competitionId)).limit(1);
  const startMs = parseStamp(comp?.start ?? null);
  const [snapshot, current] = await Promise.all([startMs != null ? pricesAsOf(startMs).catch(() => null) : null, getItemPrices().catch(() => new Map<number, number>())]);
  return frozenPrices(snapshot?.prices ?? null, current).price;
}

/**
 * A rush's loot per seat, priced: each drop staff did not take out, as [at ms, gp]. Under 'uniques'
 * the drops are the rows (rankHunt prices them with `prices`), so only the prices come back.
 */
async function rushLootBySeat(config: HuntConfig, competitionId: number, fixes: Awaited<ReturnType<typeof correctionsBySeat>>): Promise<{ bySeat: Map<number, [number, number][]>; prices?: Map<number, number> }> {
  const bySeat = new Map<number, [number, number][]>();
  if (!isRush(config) || !config.rush.loot.on) return { bySeat };
  const price = await rushPrices(competitionId);
  if (config.rush.loot.mode === 'uniques') {
    const prices = new Map<number, number>();
    for (const it of config.items) {
      const p = price(it.id);
      if (p != null && p > 0) prices.set(it.id, p);
    }
    return { bySeat, prices };
  }
  // clan-scope: global -- one competition's own loot rows by its id. Only drops that score: not taken
  // out, not waiting for staff.
  const rows = await db
    .select({ participantId: rushLoot.participantId, source: rushLoot.source, gp: rushLoot.gp, items: rushLoot.items, at: rushLoot.occurredAt, raidAt: rushLoot.raidAt })
    .from(rushLoot)
    .where(and(eq(rushLoot.competitionId, competitionId), isNull(rushLoot.removedAt), eq(rushLoot.status, 'counted')))
    .orderBy(asc(rushLoot.id));
  // A boss: never more drops than kills that score there ("plugin only": the ones the hiscores vouch
  // for, rushHiscoresCheck). A raid chest: only on the completion it came with (raid_at), and only
  // while that completion counts (not taken out by staff, vouched for by the hiscores), two drops
  // each at most (a chest claimed in parts). Oldest first.
  // clan-scope: global -- the same competition's seats by its id.
  const seats = await db
    .select({ id: weeklyParticipants.id, seen: weeklyParticipants.rushSeen, raids: weeklyParticipants.rushRaids, base: weeklyParticipants.baselineParts, cur: weeklyParticipants.hiscoresParts })
    .from(weeklyParticipants)
    .where(eq(weeklyParticipants.competitionId, competitionId));
  const allowed = new Map<number, { boss: (source: string) => number; raids: ReadonlySet<string> }>();
  for (const x of seats) {
    const seen = x.seen ?? {};
    const held = config.rush.kcSource === 'plugin' ? rushHiscoresCheck(seen, bossKeyForName, x.base, x.cur).rows : [];
    const vouched = (target: string, n: number) => {
      const h = held.find((h) => h.target === target);
      return h ? Math.min(n, h.hiscores) : n;
    };
    // Raid completions staff took out (lib/weeklyCorrections) leave with their chests.
    const kept = oneRaidEach(keptRaids(x.raids ?? [], fixes.get(x.id)?.removedRaids ?? new Set<string>()));
    const raidKeys = new Set<string>();
    for (const t of new Set(kept.map(([t]) => t))) {
      const mine = kept.filter(([k]) => k === t);
      for (const [k, at] of mine.slice(0, vouched(t, mine.length))) raidKeys.add(raidKey(k, at));
    }
    allowed.set(x.id, { boss: (source) => vouched(source, Object.hasOwn(seen, source) ? (seen[source] ?? 0) : 0), raids: raidKeys });
  }
  const used = new Map<string, number>();
  for (const r of rows) {
    const a = allowed.get(r.participantId);
    if (!a) continue;
    const raid = raidOfTarget(r.source) != null;
    if (raid && (r.raidAt == null || !a.raids.has(raidKey(r.source, r.raidAt)))) continue;
    const key = raid ? `${r.participantId}|${raidKey(r.source, r.raidAt ?? 0)}` : `${r.participantId}|${r.source}`;
    if ((used.get(key) ?? 0) >= (raid ? 2 : a.boss(r.source))) continue;
    used.set(key, (used.get(key) ?? 0) + 1);
    const gp = rushHaulGp(config.rush.loot, { gp: Number(r.gp), items: r.items }, price);
    const at = parseStamp(r.at);
    if (gp > 0 && at != null) bySeat.set(r.participantId, [...(bySeat.get(r.participantId) ?? []), [at, gp]]);
  }
  return { bySeat };
}

/**
 * Read off the seats themselves, whatever list a caller ranks over: the prize settle and the
 * results post hand in their own narrower lists, which do not carry these columns.
 */
async function rushCounts(config: HuntConfig, competitionId: number): Promise<RushCounts | null> {
  if (!isRush(config)) return null;
  // clan-scope: global -- one competition's seats by its id; the caller settled the owning clan.
  const rows = await db
    .select({ id: weeklyParticipants.id, rsn: weeklyParticipants.rsnNormalized, kc: weeklyParticipants.rushKc, baseParts: weeklyParticipants.baselineParts, hiscoresParts: weeklyParticipants.hiscoresParts, byTarget: weeklyParticipants.rushSeen, deaths: weeklyParticipants.rushDeaths, raids: weeklyParticipants.rushRaids, adjust: weeklyParticipants.rushAdjust, optedOut: weeklyParticipants.optedOut, gains: weeklyParticipants.valueLog })
    .from(weeklyParticipants)
    .where(eq(weeklyParticipants.competitionId, competitionId));
  // clan-scope: global -- the same competition's own counted deaths, for when each happened.
  const shots = await db
    .select({ participantId: rushDeathShots.participantId, at: rushDeathShots.occurredAt, removedAt: rushDeathShots.removedAt })
    .from(rushDeathShots)
    .where(eq(rushDeathShots.competitionId, competitionId));
  const deathsAt = new Map<number, number[]>();
  // Deaths staff took out: each was one of the counter's increments, so it comes off the count too.
  const removedDeaths = new Map<number, number>();
  for (const s of shots) {
    if (s.removedAt) {
      removedDeaths.set(s.participantId, (removedDeaths.get(s.participantId) ?? 0) + 1);
      continue;
    }
    const ms = Date.parse(s.at);
    if (Number.isFinite(ms)) deathsAt.set(s.participantId, [...(deathsAt.get(s.participantId) ?? []), ms]);
  }
  // Staff corrections (lib/weeklyCorrections): raid kills taken out leave the raid list itself, so their
  // time and their Clan Synergy go with them.
  const fixes = await correctionsBySeat(competitionId);
  const loot = await rushLootBySeat(config, competitionId, fixes);
  const removedRaidCount = new Map<number, number>();
  for (const r of rows) {
    const c = fixes.get(r.id);
    if (!c || c.removedRaids.size === 0) continue;
    const before = oneRaidEach(r.raids ?? []).length;
    r.raids = keptRaids(r.raids ?? [], c.removedRaids);
    removedRaidCount.set(r.id, before - oneRaidEach(r.raids).length);
  }
  const s = config.rush.synergy;
  const synergyAt = new Map<string, [number, number][]>();
  if (s.on && s.points > 0) {
    for (const run of togetherRuns(new Map(rows.filter((r) => !r.optedOut).map((r) => [huntRsnKey(r.rsn), r.raids ?? []])))) {
      const each = s.mode === 'flat' ? s.points : Math.min(s.max, (run.who.length - 1) * s.points);
      for (const who of run.who) synergyAt.set(who, [...(synergyAt.get(who) ?? []), [run.at, each]]);
    }
  }
  // Grouped over every seat in it, whichever list the caller ranks: a clanmate left off a prize
  // list still raided with the winner.
  const synergy = rushSynergy(config.rush, new Map(rows.filter((r) => !r.optedOut).map((r) => [huntRsnKey(r.rsn), r.raids ?? []])));
  const off = new Set(rushTargets(config).filter((t) => bossKeyForName(t) == null).map((t) => t.toLowerCase()));
  const offOf = (by: Record<string, number> | null) => Object.entries(by ?? {}).reduce((n, [t, v]) => n + (off.has(t.toLowerCase()) && typeof v === 'number' ? v : 0), 0);
  // "Plugin only": each target's kills checked against its hiscores gain (lib/bossRushRules rushHiscoresCheck).
  const checked = (r: (typeof rows)[number]) =>
    config.rush.kcSource === 'plugin' ? rushHiscoresCheck(r.byTarget, bossKeyForName, r.baseParts, r.hiscoresParts) : { scored: r.kc, held: 0, rows: [] };
  return new Map(
    rows.map((r) => [
      huntRsnKey(r.rsn),
      {
        kc: Math.min(r.kc, checked(r).scored),
        held: checked(r).held,
        heldRows: checked(r).rows,
        offHiscores: offOf(r.byTarget),
        deaths: correctedRush({ kc: 0, deaths: r.deaths }, fixes.get(r.id) ?? NO_CORRECTIONS, removedDeaths.get(r.id) ?? 0, 0).deaths,
        synergy: synergy.get(huntRsnKey(r.rsn)) ?? 0,
        adjust: r.adjust,
        gains: (r.gains ?? []).filter((g) => Array.isArray(g) && Number.isFinite(g[0]) && Number.isFinite(g[1])),
        killTimes: oneRaidEach(r.raids ?? []).map((x) => x[1]),
        deathTimes: deathsAt.get(r.id) ?? [],
        synergyAt: synergyAt.get(huntRsnKey(r.rsn)) ?? [],
        removedRaidKills: removedRaidCount.get(r.id) ?? 0,
        kcAdjust: fixes.get(r.id)?.kc ?? 0,
        loot: loot.bySeat.get(r.id) ?? [],
        ...(loot.prices ? { prices: loot.prices } : {}),
        corrected: (fixes.get(r.id)?.any ?? false) || (removedDeaths.get(r.id) ?? 0) > 0,
      },
    ]),
  );
}

function toHuntDrop(r: HuntDropRow): HuntDrop {
  return {
    id: r.id,
    rsnKey: r.rsnNormalized,
    itemId: r.itemId,
    itemName: r.itemName,
    quantity: r.quantity,
    source: r.source,
    kc: r.kc,
    xp: r.xp,
    statSkill: r.statSkill,
    statBasis: r.statBasis,
    occurredAt: r.occurredAt,
    origin: r.origin === 'manual' ? 'manual' : 'plugin',
    status: r.status,
    confirmed: r.status === 'counted' && r.decidedAt != null,
    flagReason: r.flagReason,
    approvedBy: r.decidedByName,
    screenshotUrl: r.screenshotUrl,
    note: r.note,
  };
}

/** Every drop row of one hunt, oldest first. The caller has settled which clan the hunt belongs to. */
export async function huntDropRows(competitionId: number): Promise<HuntDropRow[]> {
  // clan-scope: global -- one competition's rows by its id; the caller settled the owning clan.
  return db.select().from(huntDrops).where(eq(huntDrops.competitionId, competitionId)).orderBy(asc(huntDrops.occurredAt), asc(huntDrops.id));
}

/**
 * Each drop that counts goes to the clan's Discord once (lib/huntDropPosts), after the reply and never
 * in its way: a failed post is logged and the drop counts all the same. Imported here, since that
 * module reads the standings from this one.
 */
function postHuntDrops(ids: number[], what: 'post' | 'retract' = 'post'): void {
  if (ids.length === 0) return;
  void import('@/lib/huntDropPosts')
    .then((m) => m.afterHuntDrops(ids, what))
    .catch((err) => log.warn('hunt.post-failed', { ids }, err));
}

/**
 * One drop's standing as it stood once that drop was in: the drops up to it count, later ones don't,
 * so the post and the edit that adds its screenshot say the same thing.
 */
export async function huntDropStanding(
  comp: CompetitionLike,
  dropId: number,
): Promise<{ config: HuntConfig; drop: HuntDrop; row: HuntRow | null; bounty: BountyClaim | null; scored: boolean } | null> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return null;
  const [participants, all, rush] = await Promise.all([getEffectiveParticipants(comp.id), huntDropRows(comp.id), rushCounts(config, comp.id)]);
  const drops = all.map(toHuntDrop);
  const drop = drops.find((d) => d.id === dropId);
  if (!drop) return null;
  const at = parseStamp(drop.occurredAt) ?? 0;
  const upTo = drops.filter((d) => d.id === dropId || (parseStamp(d.occurredAt) ?? 0) <= at);
  const rates = config.v === 2 ? huntRates(config) : {};
  const rows = rankHunt(config, huntEntrants(config, participants, rates, huntStat(config) != null, rush), upTo, windowOf(comp));
  // The bounty place this drop claimed, if any: decided over the same drops, so it is the place it took.
  const bounty = huntBountyClaims(config, upTo, windowOf(comp)).find((c) => c.dropId === dropId) ?? null;
  const scored = dropScored(config, drop, countedDrops(upTo, windowOf(comp)));
  return { config, drop, row: rows.find((r) => huntRsnKey(r.rsn) === drop.rsnKey) ?? null, bounty, scored };
}

export interface HuntStandings {
  config: HuntConfig;
  rows: HuntRow[];
  /** Counted drops, oldest first. */
  drops: HuntDrop[];
  /** Waiting for staff: members' manual proofs ('pending') and plugin reports held for a look ('review'). */
  pending: HuntDropRow[];
  /** An "after N drops" hunt with enough drops reported: the ones staff still have to confirm before it ends. */
  awaiting: HuntDrop[];
  /** Every row, for the staff page. */
  all: HuntDropRow[];
  participants: Awaited<ReturnType<typeof getEffectiveParticipants>>;
  /** v2: each row's drop rate per stat key (lib/huntRates); empty on v1. */
  rates: HuntRates;
  /** v2: each entrant's progress per row and Due, by rsn. Empty on v1. */
  progress: Map<string, { rows: HuntRowProgress[]; due: number | null }>;
}

/** The hunt's standings, ranked by its rule. Null when the competition is not a readable hunt. */
export async function huntStandings(comp: CompetitionLike): Promise<HuntStandings | null> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return null;
  const [participants, all, rush] = await Promise.all([getEffectiveParticipants(comp.id), huntDropRows(comp.id), rushCounts(config, comp.id)]);
  const tracked = huntStat(config) != null;
  const drops = all.map(toHuntDrop);
  const rates = config.v === 2 ? huntRates(config) : {};
  const rows = rankHunt(config, huntEntrants(config, participants, rates, tracked, rush), drops, windowOf(comp));
  const progress = new Map(config.v === 2 ? participants.map((p) => [p.rsn, huntRowProgress(config, p.huntBaseline, p.huntCurrent, rates)] as const) : []);
  return {
    config,
    rows,
    drops: countedDrops(drops, windowOf(comp)),
    pending: all.filter((d) => d.status === 'pending' || d.status === 'review'),
    awaiting: awaitingConfirmation(config, drops, windowOf(comp)),
    all,
    participants,
    rates,
    progress,
  };
}

/**
 * A competition's board, best first, whatever kind it is.
 *
 * Skill, boss and efficiency rank by the gain (lib/weekly computeLeaderboard). A hunt ranks by its
 * rule, and `gained` is then the count of drops, so every card, post and prize that reads a board
 * names the right people in the right order without knowing what a hunt is.
 */
export async function competitionBoard(
  comp: CompetitionLike,
  participants: EntrantSource[],
): Promise<LeaderboardEntry[]> {
  const config = comp.type === 'hunt' ? parseHunt(comp.hunt) : null;
  if (comp.type !== 'hunt') return computeLeaderboard(participants);
  if (!config) return participants.map((p) => ({ rsn: p.rsn, baselineValue: 0, currentValue: 0, gained: 0 }));
  const rush = await rushCounts(config, comp.id);
  const rows = rankHunt(config, huntEntrants(config, participants, config.v === 2 ? huntRates(config) : {}, true, rush), (await huntDropRows(comp.id)).map(toHuntDrop), windowOf(comp));
  return rows.map((r) => ({ rsn: r.rsn, baselineValue: 0, currentValue: r.count, gained: r.count }));
}

// ── Plugin reports ────────────────────────────────────────────────────────────────────────────

/**
 * Every roster row in this clan that is this character: its own, and any whose account carries the
 * Jagex account hash the plugin sent. A rename leaves the old row (where a running rush's entry is)
 * beside a new, hash-less one under the new name until the roster merges them, which can take a day,
 * and the plugin reports as the new one. Matching the hash means a mid-event rename never loses a
 * drop, a death or a kill (it did: 2026-11-28, a fang and a death). Only rows the same person owns.
 */
async function sameCharacterMemberIds(clanMemberId: number, accountHash: string | null | undefined): Promise<number[]> {
  if (!accountHash) return [clanMemberId];
  // clan-scope: this clan -- the caller's own roster row, then rows in its clan on that hash.
  const [me] = await db.select({ clanId: clanRoster.clanId, playerId: clanRoster.playerId }).from(clanRoster).where(eq(clanRoster.id, clanMemberId)).limit(1);
  // Only the reporter's OWN rows: the hash is the client's word, and someone else's hash must never
  // land a death (or a drop) on their entry.
  if (!me || me.playerId == null) return [clanMemberId];
  const rows = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, me.clanId), eq(clanRoster.playerId, me.playerId), eq(clanRoster.accountHash, accountHash)));
  return [clanMemberId, ...rows.map((r) => r.id).filter((id) => id !== clanMemberId)];
}

/** Of a character's rows' seats, the one for each competition: their own row's first, else the other's. */
function seatPerCompetition<T extends { competitionId: number; clanMemberId: number | null }>(seats: T[], ids: number[]): T[] {
  const best = new Map<number, T>();
  for (const s of seats) {
    const cur = best.get(s.competitionId);
    if (!cur || ids.indexOf(s.clanMemberId ?? -1) < ids.indexOf(cur.clanMemberId ?? -1)) best.set(s.competitionId, s);
  }
  return [...best.values()];
}

/** The running hunts in a clan, with their rules. */
async function activeHunts(clanId: number, nowMs: number): Promise<{ comp: Competition; config: HuntConfig }[]> {
  // Running by its dates, not by the stored status: the lifecycle cron flips 'upcoming' to 'active'
  // up to 15 minutes late (and not at all where it is not scheduled), and a hunt's first drops,
  // kills and deaths must count from its start. A finished one never does.
  const rows = await db
    .select()
    .from(weeklyCompetitions)
    .where(and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.type, 'hunt'), ne(weeklyCompetitions.status, 'completed')));
  return rows.flatMap((comp) => {
    const config = parseHunt(comp.hunt);
    return config && weeklyStatus(comp, nowMs) === 'active' ? [{ comp, config }] : [];
  });
}

/**
 * Item ids the plugin should report whatever they sell for: the targets of the clan's running item
 * hunts. Added to the config's `luckItemIds` (api/plugin/config), the list the plugin already reads.
 * Pets need no entry: the plugin reports every pet.
 */
export async function huntReportItemIds(clanId: number, nowMs: number = Date.now()): Promise<number[]> {
  const hunts = await activeHunts(clanId, nowMs);
  return [...new Set(hunts.flatMap((h) => huntReportItemIdsOf(h.config)))];
}

/** One running hunt's target, for the plugin's drop popup (lib/pluginFacts/rules huntDropRules). */
export interface HuntTarget {
  competitionId: number;
  hunt: string;
  itemId: number;
  name: string;
  /** Where it has to come from; empty for a pet or an any-source item. */
  sources: string[];
}

/**
 * The targets of the clan's running hunts this character is entered in, so their plugin can show the
 * drop popup and line the moment one lands. Only a popup: the drop report still decides what counts.
 */
export async function huntTargetsFor(clanId: number, rsn: string | null | undefined, nowMs: number = Date.now()): Promise<HuntTarget[]> {
  if (!rsn) return [];
  const me = huntRsnKey(rsn);
  const out: HuntTarget[] = [];
  for (const { comp, config } of await activeHunts(clanId, nowMs)) {
    const entered = (await getEffectiveParticipants(comp.id)).some((p) => huntRsnKey(p.rsn) === me);
    if (!entered) continue;
    const hunt = (comp.title || defaultHuntTitle(config)).slice(0, 60);
    // Items that can no longer score for them (a once-only row they have, a first-only row taken)
    // get no popup: the drop is still reported and filed, it just is not news.
    const counted = countedDrops((await huntDropRows(comp.id)).map(toHuntDrop), windowOf(comp));
    const scores = (id: number) => itemStillScores(config, me, id, counted.map((d) => ({ ...d, rsnKey: huntRsnKey(d.rsnKey.replace(/[_-]/g, ' ')) })));
    const rows =
      config.target === 'pets' && config.v !== 2
        ? huntPets(config).map((p) => ({ id: p.id, name: p.name, sources: [] as string[] }))
        : config.items.map((it) => ({ id: it.id, name: it.name, sources: it.pet ? [] : it.sources }));
    for (const r of rows) if (scores(r.id)) out.push({ competitionId: comp.id, hunt, itemId: r.id, name: r.name, sources: r.sources });
  }
  return out;
}

function sightingOf(row: HuntDropRow): DropSighting {
  // The stored key is "<kind>|..." as serverDropKey built it, so the kind reads back off it.
  const kind = row.dedupKey.split('|')[0] || 'drop';
  return { kind, itemId: row.itemId, itemName: row.itemName, source: row.source, kc: row.kc, quantity: row.quantity, atMs: parseStamp(row.occurredAt) ?? 0, dedupKey: row.dedupKey };
}

/** A plugin drop's screenshot key, by the item it is for: the moments reply hands these to the plugin. */
export interface HuntProofKey {
  itemId: number;
  key: string;
}

export interface HuntReportsResult {
  /** New rows filed. */
  stored: number;
  /** One key per new row: where its screenshot goes (POST /api/plugin/facts/proof). */
  proofs: HuntProofKey[];
  /** Boss Rush deaths that cost points: where each one's screenshot goes. */
  deathProofs: string[];
}

/** What one character may add to a hunt through the plugin: far above real play, well below a loop. */
const HUNT_DROP_LIMIT = { limit: 30, windowMs: 10 * 60_000 };

/**
 * File a member's plugin reports against the clan's running hunts.
 *
 * A report is the client's word, so this is deliberately narrow about what one can do:
 *
 *   - it counts only for a character entered in the hunt (and not opted out), for a target from an
 *     accepted source, inside the hunt's window;
 *   - the row's key is built here (lib/itemHunt serverDropKey), and the same drop reported twice
 *     (two loot events, the collection-log line, the pet line) is one row (isSameDrop);
 *   - a report that looks wrong (lib/itemHunt dropFlag) is held for staff with the reason and does
 *     not count until they confirm it;
 *   - by default a report never ends a hunt or pays a prize: an "after N drops" ending waits for
 *     staff to confirm the drops it rests on (decideHuntDrop), and prizes wait for the winners'
 *     drops to be confirmed (lib/weeklyPrizeSettle). A clan can choose "count plugin drops
 *     automatically" instead; a held report still waits for staff even then;
 *   - inserts are rate limited per character.
 */
export async function recordHuntReports(
  /** `accountHash`: the Jagex account hash the plugin sent (X-Account-Hash), to find a renamed character's entry. */
  member: { clanMemberId: number; rsn: string; accountHash?: string | null },
  clanId: number,
  reports: HuntReport[],
  now: Date = new Date(),
  /** The game mode the drops came from (lib/worldModes key); null = the main game. */
  modeKey: string | null = null,
): Promise<HuntReportsResult> {
  const none = { stored: 0, proofs: [], deathProofs: [] };
  if (reports.length === 0) return none;
  // Only the hunts that count this world: the main game, or the mode a hunt is set to (lib/competitionGame).
  const hunts = (await activeHunts(clanId, now.getTime())).filter((h) => countsWorld(h.comp.countsOn, modeKey));
  if (hunts.length === 0) return none;
  // clan-scope: this clan -- the member's own seat in this clan's running hunts (through any of its
  // rows here on the same account hash: a renamed character's entry is on its old row until the roster merges them).
  const ids = await sameCharacterMemberIds(member.clanMemberId, member.accountHash);
  const seatRows = await db
    .select()
    .from(weeklyParticipants)
    .where(
      and(
        inArray(weeklyParticipants.competitionId, hunts.map((h) => h.comp.id)),
        inArray(weeklyParticipants.clanMemberId, ids),
        eq(weeklyParticipants.optedOut, false),
        // A Hardcore Worlds character that died mid-hunt keeps what it found and finds nothing more.
        isNull(weeklyParticipants.stoppedAt),
      ),
    );
  const seats = seatPerCompetition(seatRows, ids);
  let stored = 0;
  const proofs: HuntProofKey[] = [];
  const deathProofs: string[] = [];
  const counted: number[] = [];
  for (const { comp, config } of hunts) {
    const seat = seats.find((s) => s.competitionId === comp.id);
    if (!seat) continue;
    const window = windowOf(comp);
    const stat = huntStat(config);
    for (const report of reports) {
      if (report.kind === 'death') {
        if (isRush(config)) {
          const key = await recordRushDeath(config, { id: seat.id, competitionId: comp.id, clanMemberId: member.clanMemberId }, report, window);
          if (key) deathProofs.push(key);
        }
        continue;
      }
      // A rush over normal ToB does not take an Entry Mode chest's drops (lib/bossRushRules).
      if (isRush(config) && !rushTakesRaidMode(rushTargets(config), report.place?.raid, report.place?.raidMode)) continue;
      // A log line or a pet line names the item only; the log's own id lets it meet the loot report.
      const withId = report.itemId == null && report.itemName ? { ...report, itemId: clogItemIdByName(report.itemName) } : report;
      const hit = matchHuntReport(config, withId);
      const atMs = parseStamp(report.occurredAt);
      if (!hit || atMs == null || !dropCounts(atMs, window.startMs, window.endMs)) continue;
      const dedupKey = serverDropKey({ kind: report.kind, itemId: hit.itemId, itemName: hit.itemId == null ? null : hit.itemName, source: hit.source }, atMs);
      const sighting: DropSighting = { kind: report.kind, itemId: hit.itemId, itemName: hit.itemName, source: hit.source, kc: report.kc ?? null, quantity: hit.quantity, atMs, dedupKey };

      // This character's plugin rows in this hunt: a handful, read whole and compared in code.
      // clan-scope: global -- this character's own rows in one competition the caller resolved.
      const mine = await db
        .select()
        .from(huntDrops)
        .where(and(eq(huntDrops.competitionId, comp.id), eq(huntDrops.rsnNormalized, seat.rsnNormalized), eq(huntDrops.origin, 'plugin')));
      const same = mine.find((row) => isSameDrop(sightingOf(row), sighting));
      if (same) {
        // A second sighting only fills in what the first lacked. It never revives a turned-down row.
        // A kill count the site filled in itself gives way to the plugin's own, once a sighting has it.
        const stored = same.statBasis === 'reported' ? sightingOf(same) : { ...sightingOf(same), kc: null };
        const patch = mergeSighting(stored, sighting);
        if (patch) {
          await db
            .update(huntDrops)
            .set({ ...patch, itemName: patch.itemName ?? same.itemName, ...(patch.kc != null ? { statBasis: 'reported' } : {}) })
            .where(eq(huntDrops.id, same.id));
        }
        continue;
      }

      const cap = await rateLimitByKey('hunt-drops', String(member.clanMemberId), HUNT_DROP_LIMIT);
      if (!cap.ok) {
        log.warn('hunt.rate-limited', { competitionId: comp.id, clanMemberId: member.clanMemberId });
        postHuntDrops(counted);
        return { stored, proofs, deathProofs };
      }

      // Kill-count checks need one boss to compare against: the hunt shows kills for exactly one
      // hiscores key, and this drop came from that boss.
      const singleBoss = stat?.type === 'boss' && !stat.metric.includes(',') && !!hit.source && bossKeyForSource(hit.source) === stat.metric;
      const recentSameItem = mine.filter(
        (row) => row.status !== 'rejected' && row.itemId === hit.itemId && Math.abs((parseStamp(row.occurredAt) ?? 0) - atMs) <= BURST_WINDOW_MS,
      ).length;
      const flagReason = dropFlag({ reportedKc: report.kc ?? null, singleBoss, baseline: seat.baselineValue, current: seat.currentValue, recentSameItem });

      // The number the drop landed at. The plugin's own kill count when the report carries one;
      // otherwise the site's reading for this character right now (the live plugin push, else the
      // last hiscores read), marked as such.
      const kc = report.kc ?? (stat?.type === 'boss' ? seat.currentValue : null);
      const xp = stat?.type === 'skill' ? seat.currentValue : null;
      // The screenshot the plugin takes of it comes up under this key (lib/huntDropPosts). Held reports
      // get one too, for the staff who look at them; an older plugin never uses it, and nothing waits.
      const proofKey = newProofKey();
      const inserted = await db
        .insert(huntDrops)
        .values({
          competitionId: comp.id,
          clanMemberId: member.clanMemberId,
          rsn: seat.rsn,
          rsnNormalized: seat.rsnNormalized,
          itemId: hit.itemId,
          itemName: hit.itemName,
          quantity: hit.quantity,
          source: hit.source,
          kc,
          xp: kc == null ? xp : null,
          statSkill: kc == null && xp != null ? stat?.metric ?? null : null,
          statBasis: report.kc != null ? 'reported' : kc != null || xp != null ? 'site' : null,
          siteKc: stat?.type === 'boss' ? seat.currentValue : null,
          siteXp: stat?.type === 'skill' ? seat.currentValue : null,
          occurredAt: new Date(atMs).toISOString(),
          origin: 'plugin',
          status: flagReason ? 'review' : 'counted',
          flagReason,
          dedupKey,
          proofKey,
        })
        .onConflictDoNothing()
        .returning({ id: huntDrops.id });
      if (inserted.length > 0) {
        stored++;
        if (hit.itemId != null) proofs.push({ itemId: hit.itemId, key: proofKey });
        if (!flagReason) counted.push(inserted[0].id);
        // Only a clan that chose "count plugin drops automatically" lets a report end its hunt, and
        // a held report is not counted, so it cannot be the one that does.
        if (config.confirm === 'auto' && !flagReason) await closeIfDue(comp, config);
      }
    }
  }
  postHuntDrops(counted);
  return { stored, proofs, deathProofs };
}

/** Each target's names as a kill fact or a death names it (lib/pluginFacts/match killTargetKeys), lower case. */
function targetNames(config: HuntConfig): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of rushTargets(config)) for (const k of killTargetKeys(t)) if (!out.has(k)) out.set(k, t);
  return out;
}

/**
 * A death at one of a rush's targets, as the plugin named its killer or saw it close by (lib/deathSource has already
 * settled a guessed one to a boss or nothing), or inside a target raid (the plugin's raid tag, else
 * the raid's own monsters, lib/raidNpcs; Entry Mode Tombs is its own). Counted on the seat in one
 * statement, and only when the seat's last death is more than RUSH_SAME_DEATH_MS before it: one
 * death sent twice counts once. A death with no killer named, elsewhere, costs nothing.
 */
async function recordRushDeath(
  config: HuntConfig,
  seat: { id: number; competitionId: number; clanMemberId: number | null },
  report: HuntReport,
  window: { startMs: number | null; endMs: number | null },
): Promise<string | null> {
  if (!isRush(config) || !config.rush.deaths) return null;
  const seatId = seat.id;
  const atMs = parseStamp(report.occurredAt);
  const names = targetNames(config);
  const bossKeys = rushBossKeys(config);
  const isTarget = (name: string) => {
    const boss = bossKeyForSource(name);
    return killTargetKeys(name).some((k) => names.has(k)) || (boss != null && bossKeys.includes(boss));
  };
  const source = report.source?.trim() ?? '';
  // Killed by a target, or with one close by (a minion, a mechanic, nothing named: Blood reavers in
  // Nex's prison count, the ones in the corridor do not), or inside a target raid.
  const atTarget =
    (!!source && isTarget(source)) ||
    (report.near ?? []).some(isTarget) ||
    (!!report.raid && rushTargets(config).some((t) => raidOfTarget(t) === report.raid));
  if (atMs == null || !dropCounts(atMs, window.startMs, window.endMs) || !atTarget) return null;
  const at = new Date(atMs).toISOString();
  const before = new Date(atMs - RUSH_SAME_DEATH_MS).toISOString();
  // clan-scope: global -- the member's own seat, found through this clan's running hunts.
  const counted = await db
    .update(weeklyParticipants)
    .set({ rushDeaths: sql`${weeklyParticipants.rushDeaths} + 1`, rushDeathAt: at })
    .where(and(eq(weeklyParticipants.id, seatId), or(isNull(weeklyParticipants.rushDeathAt), lt(weeklyParticipants.rushDeathAt, before))))
    .returning({ id: weeklyParticipants.id });
  if (counted.length === 0) return null;
  // The death's own row: the plugin sends its screenshot under this key (lib/huntDropPosts huntProofUpload).
  const proofKey = newProofKey();
  await db.insert(rushDeathShots).values({
    competitionId: seat.competitionId,
    participantId: seatId,
    clanMemberId: seat.clanMemberId,
    occurredAt: at,
    source: report.source?.trim() || null,
    sourceKind: report.sourceKind ?? null,
    proofKey,
  });
  return proofKey;
}

/** One kill fact as POST /api/plugin/facts parsed it: names to kills, and its id when it has one. */
export interface RushKillFact {
  id?: string;
  n: Record<string, number>;
}

/** No one kill report adds more than this at one name: far past a real one, well short of a loop. */
const MAX_KILLS_PER_FACT = 20;
/** Kill reports one character may add to one rush: far above real play (a fast slayer task), well below a loop. */
const RUSH_KILL_LIMIT = { limit: 240, windowMs: 10 * 60_000 };

/**
 * Kills the plugin reported, credited to the clan's running rushes this character is entered in.
 *
 * The same kill facts a bingo kill tile counts by (the kill-count line, or the loot each kill
 * drops), so any target counts: a boss, a raid mode (Entry Mode included), a monster the hiscores
 * do not keep. The rush's targets ride the plugin's rule table (api/plugin/rules), so it reports
 * them with or without a board.
 *
 * Each fact counts once per rush: its id is taken in the same transaction as the credit (the fact
 * id store the board credits use, keyed by the rush), so a resent fact adds nothing. Kills at a
 * group target are noted with the time for Clan Synergy (lib/bossRushRules rushSynergy).
 */
export async function creditRushKills(
  member: { clanMemberId: number; accountHash?: string | null },
  owner: FactOwner | null,
  clanId: number,
  facts: RushKillFact[],
  now: Date = new Date(),
  /** The game mode the kills came from (lib/worldModes key); null = the main game. */
  modeKey: string | null = null,
): Promise<{ credited: number; factIndexes: number[]; shots: string[]; pops?: [string, string, string][] }> {
  const done = { credited: 0, factIndexes: [] as number[], shots: [] as string[], pops: [] as [string, string, string][] };
  // Only facts with an id: the id is what makes a resent fact count once (every current plugin sends one).
  if (owner == null || !facts.some((f) => f.id)) return done;
  // Only the rushes that count this world: the main game, or the mode a rush is set to (lib/competitionGame).
  const rushes = (await activeHunts(clanId, now.getTime())).filter((h) => isRush(h.config) && countsWorld(h.comp.countsOn, modeKey));
  if (rushes.length === 0) return done;
  // clan-scope: this clan -- the member's own seats in this clan's running rushes (any row on its account hash).
  const ids = await sameCharacterMemberIds(member.clanMemberId, member.accountHash);
  const seats = seatPerCompetition(
    await db
      .select({ id: weeklyParticipants.id, competitionId: weeklyParticipants.competitionId, clanMemberId: weeklyParticipants.clanMemberId })
      .from(weeklyParticipants)
      .where(
        and(
          inArray(weeklyParticipants.competitionId, rushes.map((h) => h.comp.id)),
          inArray(weeklyParticipants.clanMemberId, ids),
          eq(weeklyParticipants.optedOut, false),
          isNull(weeklyParticipants.stoppedAt),
        ),
      ),
    ids,
  );
  const hit = new Set<number>();
  for (const { comp, config } of rushes) {
    const seat = seats.find((s) => s.competitionId === comp.id);
    if (!seat) continue;
    const names = targetNames(config);
    for (const [index, fact] of facts.entries()) {
      if (!fact.id) continue;
      // Kills at each target in this fact.
      const byTarget = new Map<string, number>();
      for (const [name, amount] of Object.entries(fact.n)) {
        const target = names.get(name.trim().toLowerCase());
        const n = Math.min(MAX_KILLS_PER_FACT, Math.max(0, Math.floor(Number(amount) || 0)));
        if (target && n > 0) byTarget.set(target, Math.max(byTarget.get(target) ?? 0, n));
      }
      if (byTarget.size === 0) continue;
      hit.add(index);
      const cap = await rateLimitByKey('rush-kills', String(seat.id), RUSH_KILL_LIMIT);
      if (!cap.ok) {
        log.warn('rush.rate-limited', { competitionId: comp.id, seatId: seat.id });
        break;
      }
      const factId = fact.id;
      const credited = await db.transaction(async (tx) => {
        if (!(await claimTileFacts(tx, owner, [factId], -comp.id))) return null;
        // A raid's chest loot after its completion line is the same run (lib/bossRushRules
        // isRaidRepeat): read under the row lock, so two reports racing still count it once.
        // clan-scope: global -- the member's own seat, found through this clan's running rushes.
        const [prior] = await tx.select({ raids: weeklyParticipants.rushRaids }).from(weeklyParticipants).where(eq(weeklyParticipants.id, seat.id)).for('update');
        for (const t of [...byTarget.keys()]) if (isRaidRepeat(prior?.raids ?? [], t, now.getTime())) byTarget.delete(t);
        if (byTarget.size === 0) return null;
        const total = [...byTarget.values()].reduce((a, b) => a + b, 0);
        const group = [...byTarget.keys()].filter((t) => isGroupTarget(t, bossKeyForName(t))).map((t) => [t, now.getTime()] as [string, number]);
        // Each target's own count, added in the statement itself: two reports racing both land.
        const counts = [...byTarget.entries()].map(
          ([t, n]) => sql`jsonb_build_object(${t}::text, coalesce((${weeklyParticipants.rushSeen} ->> ${t}::text)::int, 0) + ${n})`,
        );
        // clan-scope: global -- the member's own seat, found through this clan's running rushes.
        const [after] = await tx
          .update(weeklyParticipants)
          .set({
            rushKc: sql`${weeklyParticipants.rushKc} + ${total}`,
            rushSeen: sql`coalesce(${weeklyParticipants.rushSeen}, '{}'::jsonb) || ${sql.join(counts, sql` || `)}`,
            ...(group.length ? { rushRaids: sql`coalesce(${weeklyParticipants.rushRaids}, '[]'::jsonb) || ${JSON.stringify(group)}::jsonb` } : {}),
          })
          .where(eq(weeklyParticipants.id, seat.id))
          .returning({ seen: weeklyParticipants.rushSeen });
        return after?.seen ?? {};
      });
      if (credited) {
        done.credited += [...byTarget.values()].reduce((a, b) => a + b, 0);
        // The in-game popup: what this report added, with each target's count in the rush so far.
        const got = [...byTarget.values()].reduce((a, b) => a + b, 0);
        done.pops.push([comp.title?.trim() || 'Boss Rush', got === 1 ? '+1 kill' : `+${got} kills`, [...byTarget].map(([t]) => `${t} (${credited[t] ?? byTarget.get(t)})`).join(', ').slice(0, 60)]);
        // Kills the hiscores cannot vouch for: the 1st at a target and every RUSH_KILL_PROOF_EVERY-th
        // after ask the plugin for a screenshot, filed under a key it uploads to.
        for (const [t, n] of byTarget) {
          if (bossKeyForName(t) != null) continue;
          const now2 = credited[t] ?? n;
          const proofAt = rushKillProofAt(now2 - n, now2);
          if (proofAt == null) continue;
          const proofKey = newProofKey();
          await db.insert(rushKillShots).values({ competitionId: comp.id, participantId: seat.id, clanMemberId: member.clanMemberId, target: t, killNumber: proofAt, occurredAt: now.toISOString(), proofKey });
          done.shots.push(proofKey);
        }
      }
    }
  }
  done.factIndexes = [...hit];
  return done;
}

/** One value fact as POST /api/plugin/facts parsed it: a priced drop, its items when the plugin sent them. */
export interface RushLootFact {
  id?: string;
  src: string | null;
  kind: string;
  gp: number;
  items?: [number, number][];
}

/** A raid chest counts this long after the seat's last counted completion of that raid (a claim from outside comes later). */
const RAID_LOOT_MS = 3 * 60 * 60_000;

/**
 * The target a drop scores at for this seat, or null: a target it has a counted kill at, or for a
 * raid chest the mode of that raid it last completed in the rush, within RAID_LOOT_MS. An Entry Mode
 * chest in a rush without Entry Mode never counts: its completion credited nothing.
 */
function rushLootFrom(config: HuntConfig, source: string | null, seen: Record<string, number> | null, raids: [string, number][], nowMs: number): { target: string; raidAt: number | null } | null {
  const target = rushLootTarget(config, source);
  if (!target) return null;
  const raid = raidOfTarget(target);
  if (raid) {
    const family = raid.replace(/-entry$/, '');
    const last = [...raids].reverse().find(([t, at]) => (raidOfTarget(t) ?? '').replace(/-entry$/, '') === family && nowMs - at <= RAID_LOOT_MS && rushTargets(config).includes(t));
    return last ? { target: last[0], raidAt: last[1] } : null;
  }
  return seen && Object.hasOwn(seen, target) && (seen[target] ?? 0) > 0 ? { target, raidAt: null } : null;
}

/**
 * A drop checked before it is kept. With its items: anything the target cannot drop (lib/bossRush
 * rushTargetDropIds) is left out, and a drop left with nothing is not kept at all. Without them (an
 * older plugin), or at a target the data has no table for, it cannot be checked item by item: said so.
 * An item with no price makes it unchecked too. Worth `reviewGp` or more (our price or the client's
 * total, whichever is more): a screenshot is asked for. With staff confirming drops, a big drop or an
 * unchecked one waits for them.
 */
function checkRushHaul(
  config: HuntConfig,
  rules: RushRules,
  target: string,
  fact: RushLootFact,
  price: (id: number) => number | undefined,
): { items: [number, number][] | null; status: 'counted' | 'review'; reason: string | null; proof: boolean; worth: number } | null {
  const table = rushTargetDropIds(target);
  const sent = fact.items?.length ? fact.items : null;
  const items = sent && table ? sent.filter(([id]) => table.has(id)) : sent;
  if (sent && items && items.length === 0) return null;
  const reasons: string[] = [];
  const off = sent && items ? sent.length - items.length : 0;
  if (off > 0) reasons.push(`${off} ${off === 1 ? 'item' : 'items'} ${target} does not drop left out`);
  // Every kept item priced, or it cannot be judged on our numbers: unchecked, like a drop with no items.
  const unpriced = (items ?? []).filter(([id]) => !((price(id) ?? 0) > 0)).length;
  const checked = !!items && !!table && unpriced === 0;
  if (!items) reasons.push('older plugin: only its own total');
  else if (!table) reasons.push(`no drop table for ${target}: items not checked`);
  else if (unpriced > 0) reasons.push(`${unpriced} ${unpriced === 1 ? 'item has' : 'items have'} no price`);
  const worth = rushHaulGp({ ...rules.loot, on: true, mode: 'all' }, { gp: fact.gp, items }, price);
  // Big on our price or on the client's own total, whichever is more.
  const big = Math.max(worth, Math.min(MAX_HAUL_GP, fact.gp)) >= rules.loot.reviewGp;
  // With staff confirming drops: a big one waits, and so does any drop we could not check.
  const hold = config.confirm === 'staff' && (big || !checked);
  if (big) reasons.push(`worth ${gpShort(worth)}`);
  return { items, status: hold ? 'review' : 'counted', reason: hold || off > 0 || !checked ? reasons.join('; ') : null, proof: big || hold, worth };
}

/** Drops one character may add to one rush: a kill a second for ten minutes, well below a loop. */
const RUSH_LOOT_LIMIT = { limit: 600, windowMs: 10 * 60_000 };

/**
 * Loot the plugin priced, credited to the clan's running rushes this character is entered in that
 * score whole drops ('all', 'floor'; 'uniques' scores the drop list instead). Only at a target (rushLootTarget), never a player kill or a bank. Stored as it came:
 * the score prices it when read (rushLootBySeat), so a change of loot rule rescores everyone.
 * Each fact counts once per rush, by its id, like the kills.
 */
export async function creditRushLoot(
  member: { clanMemberId: number; accountHash?: string | null },
  owner: FactOwner | null,
  clanId: number,
  facts: RushLootFact[],
  now: Date = new Date(),
  modeKey: string | null = null,
): Promise<{ factIndexes: number[]; lines: string[]; shots: string[] }> {
  const done = { factIndexes: [] as number[], lines: [] as string[], shots: [] as string[] };
  if (owner == null || !facts.some((f) => f.id)) return done;
  const rushes = (await activeHunts(clanId, now.getTime())).filter((h) => isRush(h.config) && h.config.rush.loot.on && h.config.rush.loot.mode !== 'uniques' && countsWorld(h.comp.countsOn, modeKey));
  if (rushes.length === 0) return done;
  // clan-scope: this clan -- the member's own seats in this clan's running rushes (any row on its account hash).
  const ids = await sameCharacterMemberIds(member.clanMemberId, member.accountHash);
  const seats = seatPerCompetition(
    await db
      .select({ id: weeklyParticipants.id, competitionId: weeklyParticipants.competitionId, clanMemberId: weeklyParticipants.clanMemberId })
      .from(weeklyParticipants)
      .where(and(inArray(weeklyParticipants.competitionId, rushes.map((h) => h.comp.id)), inArray(weeklyParticipants.clanMemberId, ids), eq(weeklyParticipants.optedOut, false), isNull(weeklyParticipants.stoppedAt))),
    ids,
  );
  const hit = new Set<number>();
  for (const { comp, config } of rushes) {
    const seat = seats.find((s) => s.competitionId === comp.id);
    if (!seat) continue;
    // What this seat has counted so far: loot scores only where it has a kill, and a raid chest (whose
    // loot names the raid, never its mode) only after a counted completion of that raid, filed under it.
    // clan-scope: global -- the member's own seat, found through this clan's running rushes.
    const [mine] = await db.select({ seen: weeklyParticipants.rushSeen, raids: weeklyParticipants.rushRaids }).from(weeklyParticipants).where(eq(weeklyParticipants.id, seat.id));
    const price = await rushPrices(comp.id);
    for (const [index, fact] of facts.entries()) {
      if (!fact.id || fact.kind === 'pvp' || fact.kind === 'bank' || !(fact.gp > 0)) continue;
      const from = rushLootFrom(config, fact.src, mine?.seen ?? null, mine?.raids ?? [], now.getTime());
      if (!from) continue;
      const { target, raidAt } = from;
      hit.add(index);
      if (!isRush(config)) continue;
      const check = checkRushHaul(config, config.rush, target, fact, price);
      if (!check) continue;
      const cap = await rateLimitByKey('rush-loot', String(seat.id), RUSH_LOOT_LIMIT);
      if (!cap.ok) {
        log.warn('rush.loot-rate-limited', { competitionId: comp.id, seatId: seat.id });
        break;
      }
      const factId = fact.id;
      const proofKey = newProofKey();
      const stored = await db.transaction(async (tx) => {
        if (!(await claimTileFacts(tx, owner, [factId], -comp.id))) return false;
        await tx.insert(rushLoot).values({
          competitionId: comp.id,
          participantId: seat.id,
          clanMemberId: member.clanMemberId,
          source: target,
          gp: Math.min(MAX_HAUL_GP, Math.round(fact.gp)),
          items: check.items,
          occurredAt: now.toISOString(),
          status: check.status,
          flagReason: check.reason,
          raidAt,
          proofKey: check.proof ? proofKey : null,
        });
        return true;
      });
      if (!stored) continue;
      if (check.proof) done.shots.push(proofKey);
      const what = check.status === 'review' ? `${gpShort(check.worth)} loot waiting for staff` : `+${gpShort(check.worth)} loot`;
      done.lines.push(`${comp.title?.trim() || 'Boss Rush'}: ${what}, ${target}`.slice(0, 120));
    }
  }
  done.factIndexes = [...hit];
  return done;
}

/**
 * The loot rules a character's plugin is handed for the rushes they are in that score loot: one
 * running total that never fills, at every name of every target, so each priced drop there comes
 * back as a value fact, board or no board. `q`: no chat line, no screenshot (a plugin that knows it);
 * `it`: send the drop's items with it.
 */
export async function rushValueRules(clanId: number, clanMemberId: number | null, nowMs: number = Date.now(), accountHash: string | null = null): Promise<ValueRule[]> {
  if (clanMemberId == null) return [];
  const rushes = (await activeHunts(clanId, nowMs)).filter((h) => isRush(h.config) && h.config.rush.loot.on && h.config.rush.loot.mode !== 'uniques');
  if (rushes.length === 0) return [];
  // clan-scope: this clan -- the member's own seats in this clan's running rushes.
  const seats = await db
    .select({ competitionId: weeklyParticipants.competitionId })
    .from(weeklyParticipants)
    .where(and(inArray(weeklyParticipants.competitionId, rushes.map((h) => h.comp.id)), inArray(weeklyParticipants.clanMemberId, await sameCharacterMemberIds(clanMemberId, accountHash)), eq(weeklyParticipants.optedOut, false)));
  const entered = new Set(seats.map((s) => s.competitionId));
  const out: ValueRule[] = [];
  for (const { comp, config } of rushes) {
    if (!entered.has(comp.id)) continue;
    const src = new Set<string>();
    for (const t of rushTargets(config)) {
      for (const k of killTargetKeys(t)) src.add(k);
      // A raid's chest names the raid, never its mode.
      const raid = RUSH_RAID_BASE[raidOfTarget(t) ?? ''];
      if (raid) src.add(raid);
    }
    out.push({ t: -comp.id, label: comp.title?.trim() || 'Boss Rush', min: 0, have: 0, of: RUSH_VALUE_NEVER_FULL, src: [...src], q: true, it: true });
  }
  return out;
}

/** A total no drop list reaches: the rule keeps every drop coming. */
const RUSH_VALUE_NEVER_FULL = 1_000_000_000_000_000;
/** The name a raid's chest loot comes under, by raid. */
const RUSH_RAID_BASE: Record<string, string> = { cox: 'chambers of xeric', tob: 'theatre of blood', 'tob-entry': 'theatre of blood', toa: 'tombs of amascut', 'toa-entry': 'tombs of amascut' };

/** The kill rules a character's plugin is handed for the rushes they are in (api/plugin/rules): every name of every target, counted quietly. */
export async function rushKillRules(clanId: number, clanMemberId: number | null, nowMs: number = Date.now(), accountHash: string | null = null): Promise<Record<string, KillRule[]>> {
  const out: Record<string, KillRule[]> = {};
  if (clanMemberId == null) return out;
  const rushes = (await activeHunts(clanId, nowMs)).filter((h) => isRush(h.config));
  if (rushes.length === 0) return out;
  // clan-scope: this clan -- the member's own seats in this clan's running rushes.
  const seats = await db
    .select({ competitionId: weeklyParticipants.competitionId })
    .from(weeklyParticipants)
    .where(and(inArray(weeklyParticipants.competitionId, rushes.map((h) => h.comp.id)), inArray(weeklyParticipants.clanMemberId, await sameCharacterMemberIds(clanMemberId, accountHash)), eq(weeklyParticipants.optedOut, false)));
  const entered = new Set(seats.map((s) => s.competitionId));
  for (const { comp, config } of rushes) {
    if (!entered.has(comp.id)) continue;
    for (const target of rushTargets(config)) {
      const rule: KillRule = { t: -comp.id, label: target, have: 0, of: 1_000_000, unit: 'kill', quiet: true };
      for (const key of killTargetKeys(target)) (out[key] ??= []).push(rule);
    }
  }
  return out;
}

/** Is this character entered in a running rush here? The plugin then reports kills without a board. */
export async function inRunningRush(clanId: number, clanMemberId: number | null, nowMs: number = Date.now(), accountHash: string | null = null): Promise<boolean> {
  return Object.keys(await rushKillRules(clanId, clanMemberId, nowMs, accountHash)).length > 0;
}

/**
 * An "after N drops" (or "when a player has all of them") hunt that has reached its ending: pull the end back to the deciding drop and
 * finish it (lib/weeklyFinish: results post, prizes, exactly once). Does nothing while the hunt is
 * still running, which with staff confirming includes "enough reported, not yet confirmed".
 */
async function closeIfDue(comp: Competition, config: HuntConfig): Promise<boolean> {
  const drops = (await huntDropRows(comp.id)).map(toHuntDrop);
  const at = huntEndsAt(config, drops, windowOf(comp));
  if (!at) return false;
  return endHuntAt(comp, config, Date.parse(at));
}

/** Move the end to `atMs` (never later than it already is) and finish. Shared by every early ending. */
async function endHuntAt(comp: Competition, config: HuntConfig, atMs: number): Promise<boolean> {
  const endMs = parseStamp(comp.endDate);
  if (endMs == null || endMs > atMs) {
    // plannedEnd: a repeating hunt starts its next run from the end this one was meant to have.
    await db
      .update(weeklyCompetitions)
      .set({ endDate: new Date(atMs).toISOString(), hunt: serializeHunt({ ...config, plannedEnd: config.plannedEnd ?? comp.endDate }) })
      .where(and(eq(weeklyCompetitions.id, comp.id), eq(weeklyCompetitions.type, 'hunt'), ne(weeklyCompetitions.status, 'completed')));
  }
  // Imported here: lib/weeklyFinish reads the board from this module.
  const { finishCompetition } = await import('@/lib/weeklyFinish');
  const finished = await finishCompetition(comp.id);
  if (finished) log.info('hunt.ended-early', { competitionId: comp.id, at: new Date(atMs).toISOString() });
  return finished;
}

/**
 * "End now and post results": staff end a hunt by hand, whatever its ending is set to. The results
 * post and the prize settle are the same ones every other ending uses, and only one caller gets to
 * run them, so a double click posts once. Returns whether this call was the one that ended it.
 */
export async function endHuntNow(comp: Competition, by: { userId: number }): Promise<{ ok: true; ended: boolean } | { ok: false; error: string }> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return { ok: false, error: 'This competition is not an item hunt.' };
  if (comp.status === 'completed') return { ok: true, ended: false };
  const startMs = parseStamp(comp.startDate);
  if (startMs != null && startMs > Date.now()) return { ok: false, error: 'It has not started yet. Delete it or change its dates instead.' };
  const ended = await endHuntAt(comp, config, Date.now());
  if (ended) await audit(comp, null, 'hunt_ended_by_staff', by.userId, { endedAt: new Date().toISOString(), plannedEnd: comp.endDate });
  return { ok: true, ended };
}

/**
 * What each seat had counted under "every kill" beyond the plugin's own kills, at this moment: the
 * hiscores gain at the targets they keep plus the plugin's at the ones they do not, less every kill
 * the plugin reported. The plugin's kills keep counting after the switch, so only the rest carries.
 */
async function rushCarry(config: HuntConfig, competitionId: number): Promise<Record<string, number>> {
  if (!isRush(config)) return {};
  // clan-scope: global -- one competition's seats by its id; the caller settled the owning clan.
  const rows = await db
    .select({ rsn: weeklyParticipants.rsnNormalized, base: weeklyParticipants.baselineValue, cur: weeklyParticipants.currentValue, kc: weeklyParticipants.rushKc, byTarget: weeklyParticipants.rushSeen, baseParts: weeklyParticipants.baselineParts, hiscoresParts: weeklyParticipants.hiscoresParts })
    .from(weeklyParticipants)
    .where(eq(weeklyParticipants.competitionId, competitionId));
  const tracked = huntStat(config) != null;
  const off = new Set(rushTargets(config).filter((t) => bossKeyForName(t) == null).map((t) => t.toLowerCase()));
  const out: [string, number][] = [];
  for (const r of rows) {
    const gain = tracked && r.base != null && r.cur != null ? Math.max(0, r.cur - r.base) : 0;
    const offHiscores = Object.entries(r.byTarget ?? {}).reduce((n, [t, v]) => n + (off.has(t.toLowerCase()) && typeof v === 'number' ? v : 0), 0);
    // Less what plugin only will score of the plugin's own: a kill reported twice (a raid's chest) is held there, so it is not taken off here.
    const plugin = Math.min(r.kc ?? 0, rushHiscoresCheck(r.byTarget, bossKeyForName, r.baseParts, r.hiscoresParts).scored);
    const extra = gain + offHiscores - plugin;
    if (extra > 0) out.push([huntRsnKey(r.rsn), extra]);
  }
  return Object.fromEntries(out);
}

/**
 * Change "How it ends" or "Who confirms drops". Audit-logged with the before and after. Switching
 * to automatic confirms nothing after the fact: held reports stay held and the drops already in the
 * standings stay as unconfirmed as they were. It only changes what the next ending needs.
 */
export async function updateHuntSettings(
  comp: Competition,
  input: Record<string, unknown>,
  by: { userId: number },
): Promise<{ ok: true; config: HuntConfig } | { ok: false; error: string }> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return { ok: false, error: 'This competition is not an item hunt.' };
  if (comp.status === 'completed') return { ok: false, error: 'This hunt has finished.' };
  const next: HuntConfig = { ...config, ...huntSettingsFromInput({ ends: input.ends ?? config.ends, confirm: input.confirm ?? config.confirm }) };
  if (isRush(config)) {
    // A rush runs to its date. Its scoring and each drop's points are the host's to change while it
    // runs: every score is worked out from them when read, so a change rescores everyone at once.
    next.ends = { kind: 'date' };
    // Its targets are set once it has started: the starting lines were read for them.
    if (input.rush !== undefined) {
      next.rush = { ...rushFromInput(input.rush), targets: config.rush.targets };
      if (next.rush.loot.on && next.rush.loot.mode === 'uniques' && config.rush.targets.some(isAnyBoss)) {
        return { ok: false, error: 'Unique drops only needs the bosses picked: with Any boss, count all loot or the stacks above a value.' };
      }
      // Every kill -> plugin only while it runs: keep what has counted so far (rushCarry). Back to
      // every kill: the hiscores count it all again, so nothing is carried. Never taken from the post.
      if (next.rush.kcSource === 'plugin') {
        if (config.rush.kcSource === 'any') Object.assign(next.rush, { carry: await rushCarry(config, comp.id), carriedAt: new Date().toISOString() });
        else if (config.rush.carry) Object.assign(next.rush, { carry: config.rush.carry, ...(config.rush.carriedAt ? { carriedAt: config.rush.carriedAt } : {}) });
      }
    }
    if (input.repeat !== undefined) {
      if (input.repeat === 'first') next.repeat = 'first';
      else delete next.repeat;
    }
    const pts = input.points && typeof input.points === 'object' ? (input.points as Record<string, unknown>) : null;
    if (pts) {
      next.items = config.items.map((it) => {
        const v = pts[String(it.id)];
        return typeof v === 'number' && Number.isFinite(v) ? { ...it, points: Math.min(MAX_ITEM_POINTS, Math.max(0, Math.round(v))) } : it;
      });
    }
    // Loot 'uniques': a row's own gp (a pet, an untradeable); null puts it back on its price.
    const gps = input.gp && typeof input.gp === 'object' ? (input.gp as Record<string, unknown>) : null;
    if (gps) {
      next.items = next.items.map((it) => {
        if (!Object.hasOwn(gps, String(it.id))) return it;
        const v = gps[String(it.id)];
        const row = { ...it };
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) row.gp = Math.min(MAX_ROW_GP, Math.round(v));
        else delete row.gp;
        return row;
      });
    }
    // Who scores each row: once per player (a kit claimed once), or only the first player at all.
    for (const flag of ['once', 'first'] as const) {
      const map = input[flag] && typeof input[flag] === 'object' ? (input[flag] as Record<string, unknown>) : null;
      if (!map) continue;
      next.items = next.items.map((it) => {
        const v = map[String(it.id)];
        if (typeof v !== 'boolean') return it;
        const row = { ...it };
        if (v) row[flag] = true;
        else delete row[flag];
        return row;
      });
    }
    // One or the other: "first player only" already means once.
    next.items = next.items.map((it) => {
      if (!it.first || !it.once) return it;
      const row = { ...it };
      delete row.once;
      return row;
    });
  }
  if (serializeHunt(next) === serializeHunt(config)) return { ok: true, config };
  await db.update(weeklyCompetitions).set({ hunt: serializeHunt(next) }).where(eq(weeklyCompetitions.id, comp.id));
  await db.insert(clanAuditLog).values({
    clanId: comp.clanId,
    eventType: 'hunt_settings_changed',
    actorUserId: by.userId > 0 ? by.userId : null,
    oldValue: JSON.stringify({ competitionId: comp.id, ends: huntEndingWords(config.ends), confirm: config.confirm, ...(isRush(config) ? { rush: config.rush, points: rushPoints(config) } : {}) }),
    newValue: JSON.stringify({ competitionId: comp.id, ends: huntEndingWords(next.ends), confirm: next.confirm, ...(isRush(next) ? { rush: next.rush, points: rushPoints(next) } : {}) }),
    notes: `Item hunt "${comp.title}"`,
  });
  // The new ending may already be met (N lowered to what has landed): end it now if so.
  await closeIfDue({ ...comp, hunt: serializeHunt(next) }, next);
  return { ok: true, config: next };
}

/**
 * Staff add points to an entrant, or take some off (a correction, a test), with the reason. Kept on
 * the seat, shown beside the score ("+10 by staff") and written to the audit log.
 */
export async function adjustRushPoints(
  comp: Competition,
  input: { participantId: number; points: number; note: string | null },
  by: { userId: number },
): Promise<{ ok: true; adjust: number } | { ok: false; error: string }> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !isRush(config)) return { ok: false, error: 'This competition is not a Boss Rush.' };
  if (comp.status === 'completed') return { ok: false, error: 'This rush has finished.' };
  const points = Math.round(input.points);
  if (!Number.isFinite(points) || points === 0 || Math.abs(points) > MAX_RUSH_ADJUST) return { ok: false, error: 'Enter the points to add (or take off, below 0).' };
  // clan-scope: global -- a seat of this competition, which the caller resolved for its clan.
  const [seat] = await db
    .update(weeklyParticipants)
    .set({ rushAdjust: sql`${weeklyParticipants.rushAdjust} + ${points}` })
    .where(and(eq(weeklyParticipants.id, input.participantId), eq(weeklyParticipants.competitionId, comp.id)))
    .returning({ rsn: weeklyParticipants.rsn, clanMemberId: weeklyParticipants.clanMemberId, adjust: weeklyParticipants.rushAdjust });
  if (!seat) return { ok: false, error: 'That player is not in this rush.' };
  await audit(comp, seat.clanMemberId, 'rush_points_adjusted', by.userId, { rsn: seat.rsn, points, total: seat.adjust }, input.note?.trim().slice(0, 200) || undefined);
  return { ok: true, adjust: seat.adjust };
}

/** A rush's drop points by item id, for the audit log. */
const rushPoints = (config: HuntConfig) => Object.fromEntries(config.items.map((it) => [it.id, it.first ? `${it.points ?? 0} (first player only)` : it.once ? `${it.points ?? 0} (once)` : it.points ?? 0]));

/**
 * A hunt ranked over exactly the entrants handed in, for the prize settle (lib/weeklyPrizeSettle).
 *
 * The coffer pays a narrower list than the public board shows (no event seats, guests only when
 * the clan includes them), so "who is in a paying place" and "is their drop confirmed" have to be
 * asked of that list and no other. `holds` are the unconfirmed drops behind the first `prizePlaces`
 * of THESE rows: empty means the paying places rest only on drops staff have confirmed.
 */
export async function huntPrizeBoard(
  comp: Competition,
  entrants: EntrantSource[],
  prizePlaces: number,
): Promise<{ rows: HuntRow[]; holds: HuntDrop[]; bounties: BountyClaim[] } | null> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return null;
  const [drops, rush] = await Promise.all([huntDropRows(comp.id).then((r) => r.map(toHuntDrop)), rushCounts(config, comp.id)]);
  const rows = rankHunt(config, huntEntrants(config, entrants, config.v === 2 ? huntRates(config) : {}, true, rush), drops, windowOf(comp));
  // Bounties over the same list: only these entrants' drops claim one, and the drops behind a claim
  // wait for staff exactly as a paying place's do.
  const bounties = huntBountyClaims(config, drops, windowOf(comp), new Set(entrants.map((e) => huntRsnKey(e.rsn))));
  const holds = [...unconfirmedPrizeDrops(config, rows, prizePlaces), ...unconfirmedBountyDrops(config, bounties, drops)];
  return { rows, holds: holds.filter((d, i) => holds.findIndex((x) => x.id === d.id) === i), bounties };
}

/** Every bounty claimed so far on a hunt, over its whole board (the page, the posts). */
export async function huntBounties(comp: CompetitionLike): Promise<{ config: HuntConfig; claims: BountyClaim[] } | null> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return null;
  return { config, claims: huntBountyClaims(config, (await huntDropRows(comp.id)).map(toHuntDrop), windowOf(comp)) };
}

// ── Manual proofs ─────────────────────────────────────────────────────────────────────────────

export interface ManualDropInput {
  /** weekly_participants.id of the character the drop belongs to. */
  participantId: number;
  /** A target item's id; null on a pet hunt where the pet is given by name. */
  itemId: number | null;
  itemName: string;
  source: string | null;
  quantity: number;
  occurredAt: string;
  kc: number | null;
  xp: number | null;
  xpSkill: string | null;
  screenshotUrl: string;
  note: string | null;
}

export type ManualDropResult = { ok: true; id: number } | { ok: false; error: string };

/**
 * A drop that did not come from the plugin: a member's "I got it" (waits for staff) or a staff
 * "Add a drop" (counts at once). Both need a screenshot and the kill count or XP at the drop, and
 * both name a source the hunt accepts.
 */
export async function addManualDrop(
  comp: Competition,
  input: ManualDropInput,
  by: { userId: number; staff: boolean },
): Promise<ManualDropResult> {
  const config = parseHunt(comp.hunt);
  if (comp.type !== 'hunt' || !config) return { ok: false, error: 'This competition is not an item hunt.' };
  if (!/^https?:\/\/\S+$/i.test(input.screenshotUrl ?? '')) return { ok: false, error: 'Add a screenshot of the drop.' };
  if (input.kc == null && input.xp == null) return { ok: false, error: 'Enter the kill count or the XP you had when you got it.' };
  const atMs = parseStamp(input.occurredAt);
  const window = windowOf(comp);
  if (atMs == null) return { ok: false, error: 'Pick when the drop happened.' };
  if (atMs > Date.now() + 60_000) return { ok: false, error: 'That time is in the future.' };
  if (!dropCounts(atMs, window.startMs, window.endMs)) return { ok: false, error: 'That time is outside the hunt. Only drops between its start and end count.' };

  let itemId: number | null = null;
  let itemName = input.itemName.trim().slice(0, 80);
  if (config.target === 'items') {
    const item = config.items.find((it) => it.id === input.itemId);
    if (!item) return { ok: false, error: 'Pick one of the items this hunt is for.' };
    itemId = item.id;
    itemName = item.name;
    if (item.sources.length > 0 && !input.source) return { ok: false, error: `Say where it came from: ${item.sources.join(' or ')}.` };
    if (!manualSourceAllowed(config, item.id, input.source)) return { ok: false, error: `${item.name} only counts from ${item.sources.join(' or ')} in this hunt.` };
  } else {
    const hit = matchHuntReport(config, { kind: 'pet', itemId: input.itemId, itemName: itemName || null, occurredAt: input.occurredAt, dedupKey: '' });
    if (!hit || hit.itemId == null) return { ok: false, error: 'Pick the pet. It has to be one this hunt is for.' };
    itemId = hit.itemId;
    itemName = hit.itemName;
  }

  // clan-scope: global -- one participant row by id, checked against the competition the caller resolved.
  const [seat] = await db
    .select()
    .from(weeklyParticipants)
    .where(and(eq(weeklyParticipants.id, input.participantId), eq(weeklyParticipants.competitionId, comp.id)));
  if (!seat) return { ok: false, error: 'That character is not entered in this hunt.' };

  // The site's own reading for this character now, kept beside the stated number for the reviewer.
  const stat = huntStat(config);
  const siteKc = stat?.type === 'boss' ? seat.currentValue : null;
  const siteXp = stat?.type === 'skill' ? seat.currentValue : null;

  let decidedByName: string | null = null;
  if (by.staff) decidedByName = await staffName(by.userId);
  const nowIso = new Date().toISOString();
  const [row] = await db
    .insert(huntDrops)
    .values({
      competitionId: comp.id,
      clanMemberId: seat.clanMemberId,
      rsn: seat.rsn,
      rsnNormalized: seat.rsnNormalized,
      itemId,
      itemName,
      quantity: Math.max(1, Math.min(1_000_000, Math.floor(input.quantity || 1))),
      source: input.source?.trim().slice(0, 80) || null,
      kc: input.kc,
      xp: input.kc == null ? input.xp : null,
      statSkill: input.kc == null && input.xp != null ? input.xpSkill ?? config.xpSkill ?? null : null,
      statBasis: 'stated',
      siteKc,
      siteXp,
      occurredAt: new Date(atMs).toISOString(),
      origin: 'manual',
      status: by.staff ? 'counted' : 'pending',
      dedupKey: `manual|${by.userId}|${Date.now()}|${Math.random().toString(36).slice(2, 8)}`,
      screenshotUrl: input.screenshotUrl.slice(0, 1000),
      note: input.note?.trim().slice(0, 500) || null,
      requestedByUserId: by.userId > 0 ? by.userId : null,
      decidedByUserId: by.staff && by.userId > 0 ? by.userId : null,
      decidedByName,
      decidedAt: by.staff ? nowIso : null,
    })
    .returning({ id: huntDrops.id });
  if (by.staff) {
    await audit(comp, seat.clanMemberId, 'hunt_drop_added', by.userId, { dropId: row.id, rsn: seat.rsn, item: itemName, source: input.source, kc: input.kc, xp: input.xp, at: input.occurredAt });
    postHuntDrops([row.id]);
    await closeIfDue(comp, config);
  }
  return { ok: true, id: row.id };
}

async function staffName(userId: number): Promise<string> {
  if (userId <= 0) return 'staff';
  const [u] = await db.select({ name: users.displayName }).from(users).where(eq(users.id, userId));
  return u?.name?.trim() || 'staff';
}

async function audit(comp: Competition, clanMemberId: number | null, eventType: string, actorUserId: number, value: Record<string, unknown>, notes?: string) {
  await db.insert(clanAuditLog).values({
    clanId: comp.clanId,
    clanMemberId,
    eventType,
    actorUserId: actorUserId > 0 ? actorUserId : null,
    newValue: JSON.stringify({ competitionId: comp.id, ...value }),
    notes: notes ?? `Item hunt "${comp.title}"`,
  });
}

/**
 * Staff decide a drop.
 *
 *   confirm  a member's proof or a held plugin report starts counting; a plugin drop already in the
 *            standings is marked as looked at. On an "after N drops" hunt, confirming the last
 *            drop the result rests on is what ends the hunt, at the deciding drop's time.
 *   reject   it leaves the standings (or never enters them). The hunt carries on.
 *
 * Both are written to the clan's audit log.
 */
export async function decideHuntDrop(
  comp: Competition,
  dropId: number,
  decision: 'confirm' | 'reject',
  by: { userId: number },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const config = parseHunt(comp.hunt);
  const all = await huntDropRows(comp.id);
  const row = all.find((r) => r.id === dropId);
  if (!row || !config) return { ok: false, error: 'That drop is not on this hunt.' };
  if (row.status === 'rejected') return { ok: false, error: 'That drop has already been turned down.' };
  if (decision === 'confirm' && row.status === 'counted' && row.decidedAt) return { ok: false, error: 'That drop is already confirmed.' };
  const name = await staffName(by.userId);
  await db
    .update(huntDrops)
    .set({
      status: decision === 'confirm' ? 'counted' : 'rejected',
      decidedByUserId: by.userId > 0 ? by.userId : null,
      decidedByName: name,
      decidedAt: new Date().toISOString(),
    })
    .where(eq(huntDrops.id, row.id));
  await audit(
    comp,
    row.clanMemberId,
    decision === 'confirm' ? 'hunt_drop_confirmed' : 'hunt_drop_rejected',
    by.userId,
    { dropId: row.id, rsn: row.rsn, item: row.itemName, source: row.source, kc: row.kc, xp: row.xp, origin: row.origin, was: row.status, flag: row.flagReason, at: row.occurredAt },
  );
  // A drop that starts counting now goes to Discord (a plugin drop already counted went when it came);
  // one turned down after it went out is taken down.
  postHuntDrops([row.id], decision === 'confirm' ? 'post' : 'retract');
  // Either answer can be the last one an "after N drops" ending was waiting for.
  await closeIfDue(comp, config);
  return { ok: true };
}

/** The viewer's own entries in a hunt (their characters' participant rows), for "I got it". */
export async function myHuntSeats(competitionId: number, playerId: number): Promise<{ id: number; rsn: string }[]> {
  // clan-scope: global -- the viewer's own seats, joined to one competition the caller resolved.
  return db
    .select({ id: weeklyParticipants.id, rsn: weeklyParticipants.rsn })
    .from(weeklyParticipants)
    .innerJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
    .where(and(eq(weeklyParticipants.competitionId, competitionId), eq(clanRoster.playerId, playerId), isNull(clanRoster.leftAt), countsTowardLeaderboard()));
}

export { dropWeight };

/**
 * A rush's counted deaths with their screenshots, by entrant (as standings name them), newest first.
 * `memberIds` limits it to those characters' seats (a player's own); omitted, every seat (staff).
 */
export async function rushDeathShotsOf(competitionId: number, memberIds?: number[]): Promise<Map<string, { at: string; source: string | null; url: string | null }[]>> {
  if (memberIds && memberIds.length === 0) return new Map();
  // clan-scope: global -- one competition the caller already resolved for its clan.
  const rows = await db
    .select({ rsn: weeklyParticipants.rsn, at: rushDeathShots.occurredAt, source: rushDeathShots.source, sourceKind: rushDeathShots.sourceKind, url: rushDeathShots.screenshotUrl })
    .from(rushDeathShots)
    .innerJoin(weeklyParticipants, eq(weeklyParticipants.id, rushDeathShots.participantId))
    .where(and(eq(rushDeathShots.competitionId, competitionId), isNull(rushDeathShots.removedAt), memberIds ? inArray(weeklyParticipants.clanMemberId, memberIds) : undefined))
    .orderBy(desc(rushDeathShots.occurredAt));
  const out = new Map<string, { at: string; source: string | null; url: string | null }[]>();
  // `source` reads as the cause: "Zebak", "poison (Lizardman shaman)" (lib/deathSource deathCause).
  for (const r of rows) out.set(r.rsn, [...(out.get(r.rsn) ?? []), { at: r.at, source: deathCause(r.source, r.sourceKind), url: r.url }]);
  return out;
}

/**
 * A rush's feed facts beyond its drops: each death it took points for, and each kill clanmates
 * finished together (lib/bossRushRules togetherRuns), by entrant name. Opted-out entrants left out.
 * Deaths newest first. `limit` caps both: the feed shows the latest 40, a finished rush's recap
 * reads every one.
 */
export async function rushFeedFacts(competitionId: number, limit = 40): Promise<{ deaths: { rsn: string; source: string | null; at: string }[]; together: { target: string; at: string; who: string[] }[] }> {
  // clan-scope: global -- one competition the caller already resolved for its clan.
  const seats = await db
    .select({ id: weeklyParticipants.id, rsn: weeklyParticipants.rsn, raids: weeklyParticipants.rushRaids, optedOut: weeklyParticipants.optedOut })
    .from(weeklyParticipants)
    .where(eq(weeklyParticipants.competitionId, competitionId));
  const live = seats.filter((s) => !s.optedOut);
  const rsnOf = new Map(live.map((s) => [s.id, s.rsn]));
  // clan-scope: global -- the same competition's own rows.
  const shots = await db
    .select({ participantId: rushDeathShots.participantId, source: rushDeathShots.source, sourceKind: rushDeathShots.sourceKind, at: rushDeathShots.occurredAt })
    .from(rushDeathShots)
    .where(and(eq(rushDeathShots.competitionId, competitionId), isNull(rushDeathShots.removedAt)))
    .orderBy(desc(rushDeathShots.occurredAt))
    .limit(limit);
  const deaths = shots.flatMap((d) => (rsnOf.has(d.participantId) ? [{ rsn: rsnOf.get(d.participantId)!, source: deathCause(d.source, d.sourceKind), at: d.at }] : []));
  // Raid kills staff took out (lib/weeklyCorrections) were not done together either.
  const fixes = await correctionsBySeat(competitionId);
  const runs = togetherRuns(new Map(live.map((s) => [s.rsn, keptRaids(s.raids ?? [], fixes.get(s.id)?.removedRaids ?? new Set())])));
  const together = runs.slice(-limit).map((r) => ({ target: r.target, at: new Date(r.at).toISOString(), who: r.who }));
  return { deaths, together };
}

/**
 * Staff: who has "plugin only" kills held back because the hiscores do not show them yet, target by
 * target. Empty for a rush on "every kill" (its kills are the hiscores'). Held kills score once the
 * hiscores catch up; what is still ahead when the rush ends never does.
 */
export async function rushHeldKills(comp: Competition): Promise<{ rsn: string; rows: RushHeldRow[] }[]> {
  const config = parseHunt(comp.hunt);
  if (!isRush(config) || config.rush.kcSource !== 'plugin') return [];
  const counts = await rushCounts(config, comp.id);
  // clan-scope: global -- one competition's seats, for their display names.
  const seats = await db.select({ rsn: weeklyParticipants.rsn, key: weeklyParticipants.rsnNormalized }).from(weeklyParticipants).where(eq(weeklyParticipants.competitionId, comp.id));
  return seats.flatMap((s) => {
    const c = counts?.get(huntRsnKey(s.key));
    return c && c.held > 0 ? [{ rsn: s.rsn, rows: c.heldRows }] : [];
  });
}

/** Staff: a rush's kill proofs (targets the hiscores do not keep), by entrant, newest first. */
export async function rushKillProofsOf(competitionId: number): Promise<Map<string, { target: string; n: number; at: string; url: string | null }[]>> {
  // clan-scope: global -- one competition the caller already resolved for its clan.
  const rows = await db
    .select({ rsn: weeklyParticipants.rsn, target: rushKillShots.target, n: rushKillShots.killNumber, at: rushKillShots.occurredAt, url: rushKillShots.screenshotUrl })
    .from(rushKillShots)
    .innerJoin(weeklyParticipants, eq(weeklyParticipants.id, rushKillShots.participantId))
    .where(eq(rushKillShots.competitionId, competitionId))
    .orderBy(desc(rushKillShots.occurredAt));
  const out = new Map<string, { target: string; n: number; at: string; url: string | null }[]>();
  for (const r of rows) out.set(r.rsn, [...(out.get(r.rsn) ?? []), { target: r.target, n: r.n, at: r.at, url: r.url }]);
  return out;
}

/** One loot drop as staff see it on the rush's settings page. */
export interface RushLootRow {
  id: number;
  participantId: number;
  rsn: string;
  source: string;
  /** What it is worth at the rush's prices (the client's own total for an older plugin). */
  worth: number;
  items: number;
  status: 'counted' | 'review';
  flagReason: string | null;
  at: string;
  removedAt: string | null;
  screenshotUrl: string | null;
  decided: boolean;
}

/** A rush's loot drops, newest first, for staff: what waits for them first. */
export async function rushLootRowsOf(competitionId: number, config: HuntConfig): Promise<RushLootRow[]> {
  if (!isRush(config)) return [];
  const price = await rushPrices(competitionId);
  // clan-scope: global -- one competition's own loot rows; the page resolved the clan.
  const rows = await db
    .select({ l: rushLoot, rsn: weeklyParticipants.rsn })
    .from(rushLoot)
    .innerJoin(weeklyParticipants, eq(weeklyParticipants.id, rushLoot.participantId))
    .where(eq(rushLoot.competitionId, competitionId))
    // What waits for staff first, so the cap never hides it; then what scores; what was taken out last.
    .orderBy(sql`case when ${rushLoot.removedAt} is null and ${rushLoot.status} = 'review' then 0 when ${rushLoot.removedAt} is null then 1 else 2 end`, desc(rushLoot.id))
    .limit(500);
  const out = rows.map(({ l, rsn }): RushLootRow => ({
    id: l.id,
    participantId: l.participantId,
    rsn,
    source: l.source,
    worth: rushHaulGp({ ...config.rush.loot, on: true, mode: 'all' }, { gp: Number(l.gp), items: l.items }, price),
    items: l.items?.length ?? 0,
    status: l.status === 'review' ? 'review' : 'counted',
    flagReason: l.flagReason,
    at: l.occurredAt,
    removedAt: l.removedAt,
    screenshotUrl: l.screenshotUrl && l.screenshotUrl !== EXPIRED_PROOF_URL ? l.screenshotUrl : null,
    decided: l.decidedAt != null,
  }));
  return out;
}

/**
 * Staff decide one loot drop: `approve` a held one (it scores), `remove` one (it stops scoring),
 * `restore` a removed one. Every score is worked out again from the rows when read. Audit-logged.
 */
export async function decideRushLoot(
  comp: Competition,
  lootId: number,
  decision: 'approve' | 'remove' | 'restore',
  by: { userId: number },
  note?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isRush(parseHunt(comp.hunt))) return { ok: false, error: 'This is not a Boss Rush.' };
  // Its results are posted: the loot behind them stays as it was.
  if (comp.status === 'completed') return { ok: false, error: 'This rush has finished.' };
  // clan-scope: global -- one row of this competition, by id; the route resolved the clan.
  const [row] = await db.select().from(rushLoot).where(and(eq(rushLoot.id, lootId), eq(rushLoot.competitionId, comp.id))).limit(1);
  if (!row) return { ok: false, error: 'That drop is not on this rush.' };
  const at = new Date().toISOString();
  const decided = { decidedBy: by.userId > 0 ? by.userId : null, decidedAt: at };
  if (decision === 'approve') {
    if (row.removedAt) return { ok: false, error: 'Put that drop back first.' };
    if (row.status !== 'review') return { ok: false, error: 'That drop already counts.' };
    await db.update(rushLoot).set({ status: 'counted', ...decided }).where(eq(rushLoot.id, row.id));
  } else if (decision === 'remove') {
    if (row.removedAt) return { ok: false, error: 'That drop is already taken out.' };
    await db.update(rushLoot).set({ removedAt: at, ...decided }).where(eq(rushLoot.id, row.id));
  } else {
    if (!row.removedAt) return { ok: false, error: 'That drop was not taken out.' };
    await db.update(rushLoot).set({ removedAt: null, ...decided }).where(eq(rushLoot.id, row.id));
  }
  await audit(comp, row.clanMemberId, `rush_loot_${decision === 'approve' ? 'approved' : decision === 'remove' ? 'removed' : 'restored'}`, by.userId, {
    lootId: row.id,
    source: row.source,
    gp: Number(row.gp),
    was: row.removedAt ? 'removed' : row.status,
    at: row.occurredAt,
  }, note?.trim() ? note.trim().slice(0, 300) : undefined);
  return { ok: true };
}

/**
 * Staff take out every loot drop of one entrant in a rush at once (`remove`), or put back every one
 * taken out (`restore`). One audit entry lists the drops it touched.
 */
export async function decideRushLootSeat(
  comp: Competition,
  participantId: number,
  decision: 'remove' | 'restore',
  by: { userId: number },
  note?: string,
): Promise<{ ok: true; changed: number } | { ok: false; error: string }> {
  if (!isRush(parseHunt(comp.hunt))) return { ok: false, error: 'This is not a Boss Rush.' };
  // Its results are posted: the loot behind them stays as it was.
  if (comp.status === 'completed') return { ok: false, error: 'This rush has finished.' };
  const at = new Date().toISOString();
  // clan-scope: global -- one seat's rows in this competition; the route resolved the clan.
  const changed = await db
    .update(rushLoot)
    .set({ removedAt: decision === 'remove' ? at : null, decidedBy: by.userId > 0 ? by.userId : null, decidedAt: at })
    .where(and(eq(rushLoot.competitionId, comp.id), eq(rushLoot.participantId, participantId), decision === 'remove' ? isNull(rushLoot.removedAt) : isNotNull(rushLoot.removedAt)))
    .returning({ id: rushLoot.id, clanMemberId: rushLoot.clanMemberId, gp: rushLoot.gp });
  if (changed.length === 0) return { ok: false, error: decision === 'remove' ? 'Nothing of theirs left to take out.' : 'Nothing of theirs was taken out.' };
  await audit(comp, changed[0].clanMemberId, decision === 'remove' ? 'rush_loot_removed_all' : 'rush_loot_restored_all', by.userId, {
    participantId,
    lootIds: changed.map((r) => r.id),
    gp: changed.reduce((n, r) => n + Number(r.gp), 0),
  }, note?.trim() ? note.trim().slice(0, 300) : undefined);
  return { ok: true, changed: changed.length };
}
