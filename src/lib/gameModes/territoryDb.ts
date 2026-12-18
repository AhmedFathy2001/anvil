// Territory war (rules.territory): the tick, the points, and everything the board route reads and
// writes. The rules themselves are pure (lib/gameModes/territory); this file only loads and stores.
//
//   - Before the start: homes. 'random' deals them as soon as there are teams (re-dealt when the
//     teams change); 'captains' lets each captain pick one; 'host' lets staff assign them.
//   - At the start: unpicked homes are dealt, and every home becomes its team's first hold.
//   - While it runs: each tick (every minute, or on the hour) hands every region to the best result
//     among the teams allowed to attack it, closes the old hold and opens the new one, and logs and
//     posts the capture.
//   - Points: worked out from the hold history (pure territoryPoints), never stored.
//
// clan-scope: every read and write is keyed by an event id the caller (the cron, or a route that
// scoped the event with eventForRequest / readableEventForRequest) already holds.

import { getSetting, setSetting } from '@/lib/settings';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { eventParticipants, events, settings, teams, territoryHolds, territoryHomes, tiles } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { competeStandings, type CompeteTile, type CompeteWindow } from '@/lib/competeSettle';
import { getStatStandings } from '@/lib/statStandings';
import { resultWords } from '@/lib/competeRules';
import { formatGp } from '@/lib/itemPrices';
import { log } from '@/lib/logger';
import type { TerritoryRules } from '@/lib/gameModes/rules';
import { logGameMode, postGameMode, suggestionTallies, type GameModeLogEntry } from '@/lib/gameModes/common';
import {
  type Holdings, type RegionWindow, areasHeld, dealHomes, flipDue, heldByTeam, poolNeed, regionOrder, regionPools, regionTilesAt, regionWindows, regionsToOpen, resolveCaptures, rotationMs,
  rotationSlot, seedOf, slotDay, territoryPoints,
} from '@/lib/gameModes/territory';
import { AREAS, REGION_KEYS, type RegionKey, isRegionKey, regionName } from '@/lib/gameModes/territoryMap';
import { planPoolFill, swapRow, territoryContentRows } from '@/lib/gameModes/territoryStarter';
import type { TileCsvRow } from '@/lib/csvTiles';
import { mergeEventRulesPatch, validateEventRules } from '@/lib/eventRules';
import { tilesFrozenByStart } from '@/lib/practiceRules';

type EventRow = typeof events.$inferSelect;

/** A stored timestamp in either format (SQL "YYYY-MM-DD HH:MM:SS" UTC, or ISO). */
export function tsMs(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? t : null;
}

/** When the event stops counting: a force-end wins over the planned end. */
export function eventEndMs(event: Pick<EventRow, 'endDate' | 'forceEndedAt'>): number | null {
  return tsMs(event.forceEndedAt) ?? tsMs(event.endDate);
}

const iso = (msVal: number) => new Date(msVal).toISOString();

/** The last hour a 'hourly' board was evaluated, per event, in this process (lib/gameModes/territory flipDue). */
const lastEval = new Map<number, number>();

export async function eventTeams(eventId: number) {
  return db.select({ id: teams.id, name: teams.name, color: teams.color, captainUserId: teams.captainUserId }).from(teams).where(eq(teams.eventId, eventId)).orderBy(teams.id);
}

export async function loadHomes(eventId: number) {
  return db.select().from(territoryHomes).where(eq(territoryHomes.eventId, eventId));
}

export async function loadHolds(eventId: number) {
  return db.select().from(territoryHolds).where(eq(territoryHolds.eventId, eventId));
}

/** Region → holder now (the open holds). */
export function holdingsOf(holds: readonly { regionKey: string; teamId: number; toAt: string | null }[]): Holdings {
  const out: Holdings = Object.fromEntries(REGION_KEYS.map((k) => [k, null]));
  for (const h of holds) if (h.toAt == null && isRegionKey(h.regionKey)) out[h.regionKey] = h.teamId;
  return out;
}

export async function boardTiles(eventId: number) {
  // The tracking columns too, so the board can draw each region's challenge icon (lib/tileIcons).
  return db
    .select({
      id: tiles.id, label: tiles.label, position: tiles.position, icon: tiles.icon, compete: tiles.compete,
      tileType: tiles.tileType, trackedStat: tiles.trackedStat, statType: tiles.statType, trackedItemIds: tiles.trackedItemIds,
      itemRequirements: tiles.itemRequirements, timedActivity: tiles.timedActivity, targetNpcs: tiles.targetNpcs,
      sourceNpcs: tiles.sourceNpcs, conditions: tiles.conditions,
    })
    .from(tiles)
    .where(eventBoardTiles(eventId));
}

/** Deal random homes before the start: every team gets one, re-dealt whenever the teams change. */
async function dealRandomHomes(event: EventRow, teamIds: number[]): Promise<void> {
  const homes = await loadHomes(event.id);
  const have = new Set(homes.map((h) => h.teamId));
  if (teamIds.length === 0 || (teamIds.every((t) => have.has(t)) && homes.every((h) => teamIds.includes(h.teamId)))) return;
  // Staff or a captain placed one by hand (a mode switched after picks): keep those, re-deal the rest.
  const fixed = new Map(homes.filter((h) => h.pickedByUserId != null).map((h) => [h.teamId, h.regionKey]));
  const dealt = dealHomes(teamIds, fixed, seedOf(event.id, ...teamIds));
  const at = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.delete(territoryHomes).where(and(eq(territoryHomes.eventId, event.id), isNull(territoryHomes.pickedByUserId)));
    const rows = [...dealt].filter(([team]) => !fixed.has(team)).map(([teamId, regionKey]) => ({ eventId: event.id, teamId, regionKey, pickedByUserId: null, pickedAt: at }));
    if (rows.length) await tx.insert(territoryHomes).values(rows).onConflictDoNothing();
  });
}

/** The start: unpicked homes dealt, and each home opened as its team's first hold. Once. */
async function openHomes(event: EventRow, rules: TerritoryRules, startMs: number, teamRows: { id: number; name: string }[]): Promise<void> {
  const already = await db.select({ id: territoryHolds.id }).from(territoryHolds).where(eq(territoryHolds.eventId, event.id)).limit(1);
  if (already.length) return;
  const teamIds = teamRows.map((t) => t.id);
  const homes = await loadHomes(event.id);
  const fixed = new Map(homes.filter((h) => teamIds.includes(h.teamId)).map((h) => [h.teamId, h.regionKey]));
  // Captains' pick nobody made: the team's most-backed home suggestion still free, before the dice.
  if (rules.homes === 'captains') {
    for (const team of teamIds) {
      if (fixed.has(team)) continue;
      const taken = new Set(fixed.values());
      const top = (await suggestionTallies(team, 'home', null)).find((t) => isRegionKey(t.subject) && !taken.has(t.subject));
      if (top) fixed.set(team, top.subject);
    }
  }
  const dealt = dealHomes(teamIds, fixed, seedOf(event.id, ...teamIds));
  const picked = new Set(homes.map((h) => h.teamId));
  const at = iso(startMs);
  const opened = await db.transaction(async (tx) => {
    // Serialise with any other tick on this event, then check nothing was opened meanwhile.
    await tx.execute(sql`select pg_advisory_xact_lock(7340, ${event.id})`);
    const any = await tx.select({ id: territoryHolds.id }).from(territoryHolds).where(eq(territoryHolds.eventId, event.id)).limit(1);
    if (any.length) return false;
    const newHomes = [...dealt].filter(([team]) => !picked.has(team)).map(([teamId, regionKey]) => ({ eventId: event.id, teamId, regionKey, pickedByUserId: null, pickedAt: new Date().toISOString() }));
    if (newHomes.length) await tx.insert(territoryHomes).values(newHomes).onConflictDoNothing();
    const rows = [...dealt].map(([teamId, regionKey]) => ({ eventId: event.id, regionKey, teamId, fromAt: at, toAt: null }));
    if (rows.length) await tx.insert(territoryHolds).values(rows);
    return rows.length > 0;
  });
  if (!opened) return;
  const name = new Map(teamRows.map((t) => [t.id, t.name]));
  await logGameMode(event.id, [...dealt].map(([teamId, region]) => ({ kind: 'home', teamId, subject: region, text: `${name.get(teamId) ?? 'A team'} start in ${regionName(region)}.` })), at);
}

// ─── Rotation (rules.rotateHours, lib/gameModes/territory) ─────────────────────────────────

type BoardTile = Awaited<ReturnType<typeof boardTiles>>[number];

/** Settings key: a stat tile's gains when its live window opened ({ from, g: participant → gain }). */
const windowKey = (eventId: number, tileId: number) => `territory_win:${eventId}:${tileId}`;

/**
 * What each player had gained on these hiscores tiles when their windows opened. Captured the first
 * time a window is seen (the tick, every minute) and kept, so only what is done in the window counts;
 * a tile that comes round again is captured again. A window that opens at the start needs none.
 */
async function windowGains(event: EventRow, windows: readonly { tileId: number; fromMs: number }[]): Promise<Map<number, Record<string, number>>> {
  const out = new Map<number, Record<string, number>>();
  const missing: { tileId: number; fromMs: number }[] = [];
  for (const w of windows) {
    const raw = await getSetting(event.clanId, windowKey(event.id, w.tileId));
    try {
      const v = raw ? (JSON.parse(raw) as { from?: number; g?: Record<string, number> }) : null;
      if (v && v.from === w.fromMs && v.g && typeof v.g === 'object') {
        out.set(w.tileId, v.g);
        continue;
      }
    } catch {
      // A broken record is captured again below.
    }
    missing.push(w);
  }
  if (missing.length) {
    const gains = await getStatStandings(event.id, missing.map((w) => w.tileId));
    for (const w of missing) {
      const g = Object.fromEntries((gains.find((x) => x.tileId === w.tileId)?.players ?? []).map((p) => [String(p.playerId), p.gained]));
      out.set(w.tileId, g);
      await setSetting(event.clanId, windowKey(event.id, w.tileId), JSON.stringify({ from: w.fromMs, g }));
    }
  }
  return out;
}

/**
 * Each region's live tile now and the standings that decide it. With rotation on, a region's
 * results are only those of its live tile's window (lib/competeSettle CompeteWindow). With rotation
 * off, or before the start, the standings are the whole war's, exactly as before.
 */
export async function territoryStandings(
  event: EventRow,
  rules: TerritoryRules,
  tileRows: readonly BoardTile[],
  nowMs: number,
): Promise<{ standings: CompeteTile[]; byRegion: Record<RegionKey, number | null>; windows: Partial<Record<RegionKey, RegionWindow>> }> {
  const startMs = tsMs(event.startDate);
  const slot = rotationSlot(rules, startMs, nowMs);
  const byRegion = regionTilesAt(rules, tileRows, slot);
  const windows = startMs != null ? regionWindows(rules, tileRows, startMs, nowMs) : {};
  const rotating = startMs != null && rotationMs(rules) > 0 && nowMs >= startMs;
  if (!rotating) return { standings: await competeStandings(event.id), byRegion, windows };
  const pools = regionPools(rules, tileRows);
  const live = Object.values(windows).filter((w): w is RegionWindow => !!w && !!pools[w.region] && new Set(pools[w.region]).size > 1);
  const byId = new Map(tileRows.map((t) => [t.id, t]));
  const statLive = live.filter((w) => w.fromMs > startMs && byId.get(w.tileId)?.trackedStat && byId.get(w.tileId)?.statType && byId.get(w.tileId)?.compete === 'most');
  const gains = await windowGains(event, statLive.map((w) => ({ tileId: w.tileId, fromMs: w.fromMs })));
  const map = new Map<number, CompeteWindow>(live.map((w) => [w.tileId, { fromMs: w.fromMs, toMs: w.toMs, gainAtStart: gains.get(w.tileId) ?? null }]));
  return { standings: await competeStandings(event.id, map), byRegion, windows };
}

/** Settings key: the last rotation slot the feed announced. */
const rotationKey = (eventId: number) => `territory_rot_slot:${eventId}`;

/** Claim a rotation's feed line: true for the one caller that moves the marker forward. */
async function claimRotation(event: EventRow, slot: number): Promise<boolean> {
  const claimed = await db
    .insert(settings)
    .values({ clanId: event.clanId, key: rotationKey(event.id), value: String(slot) })
    .onConflictDoUpdate({
      target: [settings.clanId, settings.key],
      set: { value: String(slot) },
      setWhere: sql`coalesce(nullif(${settings.value}, ''), '0')::int < ${slot}`,
    })
    .returning({ key: settings.key });
  return claimed.length > 0;
}

/**
 * The rotation's work, each tick: 'open' closes the holds on the regions whose tile changed (at the
 * switch itself), and the feed gets one line per rotation. Idempotent.
 */
async function rotate(event: EventRow, rules: TerritoryRules, startMs: number, nowMs: number): Promise<void> {
  if (!rotationMs(rules)) return;
  const slot = rotationSlot(rules, startMs, nowMs);
  if (slot < 1) return;
  const tileRows = await boardTiles(event.id);
  const pools = regionPools(rules, tileRows);
  if (!Object.values(pools).some((p) => p && new Set(p).size > 1)) return;
  const holds = await loadHolds(event.id);
  const opens = regionsToOpen(rules, tileRows, startMs, nowMs, holds.filter((h) => h.toAt == null).map((h) => ({ regionKey: h.regionKey, fromMs: tsMs(h.fromAt) ?? startMs })));
  for (const o of opens) {
    await db
      .update(territoryHolds)
      .set({ toAt: iso(o.atMs) })
      .where(and(eq(territoryHolds.eventId, event.id), eq(territoryHolds.regionKey, o.region), isNull(territoryHolds.toAt), sql`${territoryHolds.fromAt} < ${iso(o.atMs)}`));
  }
  const at = iso(startMs + slot * rotationMs(rules));
  if (!(await claimRotation(event, slot))) return;
  const text = rules.onRotate === 'open'
    ? `New tiles on day ${slotDay(rules, slot)}. Every region on a new tile opened up: the best result on it takes it.`
    : `New tiles on day ${slotDay(rules, slot)}. Holders keep their regions until a team beats them on the new tile.`;
  await logGameMode(event.id, [{ kind: 'rotate', text }], at);
}

/** One result in words, with who set it: "Vex, 4:12". */
export function standingWords(tile: CompeteTile, value: number): string {
  return resultWords(tile.measure, value, formatGp, tile.rule, tile.unit);
}

async function participantNames(ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: eventParticipants.id, name: eventParticipants.name }).from(eventParticipants).where(inArray(eventParticipants.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Hand regions to their best eligible results. Returns how many changed hands. */
async function evaluateCaptures(event: EventRow, rules: TerritoryRules, nowMs: number, teamRows: { id: number; name: string }[]): Promise<number> {
  const [tileRows, holds] = await Promise.all([boardTiles(event.id), loadHolds(event.id)]);
  const { standings, byRegion } = await territoryStandings(event, rules, tileRows, nowMs);
  const tileOf = new Map(standings.map((t) => [t.tileId, t]));
  const ranked: Record<string, number[]> = {};
  for (const key of REGION_KEYS) {
    const id = byRegion[key];
    ranked[key] = id != null ? (tileOf.get(id)?.standings ?? []).map((s) => s.teamId) : [];
  }
  const holdings = holdingsOf(holds);
  const captures = resolveCaptures(holdings, ranked, rules.attack, new Set(teamRows.map((t) => t.id)));
  if (!captures.length) return 0;
  const name = new Map(teamRows.map((t) => [t.id, t.name]));
  const at = iso(nowMs);
  const players = await participantNames(
    captures.flatMap((c) => {
      const id = byRegion[c.region];
      const s = id != null ? tileOf.get(id)?.standings.find((x) => x.teamId === c.to) : null;
      return s?.playerId != null ? [s.playerId] : [];
    }),
  );
  const before = heldByTeam(holdings);
  let changed = 0;
  const entries: GameModeLogEntry[] = [];
  for (const c of captures) {
    const ok = await db.transaction(async (tx) => {
      if (c.from != null) {
        const closed = await tx
          .update(territoryHolds)
          .set({ toAt: at })
          .where(and(eq(territoryHolds.eventId, event.id), eq(territoryHolds.regionKey, c.region), eq(territoryHolds.teamId, c.from), isNull(territoryHolds.toAt)))
          .returning({ id: territoryHolds.id });
        if (!closed.length) return false;
      } else {
        const open = await tx.select({ id: territoryHolds.id }).from(territoryHolds).where(and(eq(territoryHolds.eventId, event.id), eq(territoryHolds.regionKey, c.region), isNull(territoryHolds.toAt))).limit(1);
        if (open.length) return false;
      }
      await tx.insert(territoryHolds).values({ eventId: event.id, regionKey: c.region, teamId: c.to, fromAt: at, toAt: null });
      return true;
    });
    if (!ok) continue;
    changed++;
    const tileId = byRegion[c.region];
    const tile = tileId != null ? tileOf.get(tileId) : undefined;
    const s = tile?.standings.find((x) => x.teamId === c.to);
    const who = s?.playerId != null ? players.get(s.playerId) : null;
    const result = tile && s ? `${who ? `${who}, ` : ''}${standingWords(tile, s.value)}` : null;
    const to = name.get(c.to) ?? 'A team';
    const title = c.from != null ? `${to} took ${regionName(c.region)} from ${name.get(c.from) ?? 'another team'}` : `${to} took ${regionName(c.region)}`;
    const text = result ? `${title}: ${result}.` : `${title}.`;
    entries.push({ kind: 'capture', teamId: c.to, otherTeamId: c.from, tileId: tileId ?? null, subject: c.region, text });
    postGameMode(event, 'territory', { title, description: result ? `${result}. ${regionName(c.region)} now earns for ${to}.` : undefined, teamId: c.to, tileId: tileId ?? null });
    // The new holdings, to spot an area made whole.
    before.get(c.from ?? -1)?.delete(c.region);
    if (!before.has(c.to)) before.set(c.to, new Set());
    const mine = before.get(c.to)!;
    const hadAreas = new Set(areasHeld(mine));
    mine.add(c.region);
    for (const key of areasHeld(mine)) {
      if (hadAreas.has(key)) continue;
      const area = AREAS.find((a) => a.key === key)!;
      entries.push({ kind: 'area', teamId: c.to, subject: key, text: `${to} hold all of ${area.name}: +${rules.areaBonus} an hour.` });
    }
  }
  await logGameMode(event.id, entries, at);
  return changed;
}

/** The minute's work (lib/gameModes/engine). Idempotent: a repeated tick finds nothing to do. */
export async function territoryTick(event: EventRow, rules: TerritoryRules, nowMs: number): Promise<void> {
  const startMs = tsMs(event.startDate);
  const endMs = eventEndMs(event);
  const teamRows = await eventTeams(event.id);
  if (startMs == null || nowMs < startMs) {
    if (rules.homes === 'random') await dealRandomHomes(event, teamRows.map((t) => t.id));
    return;
  }
  if (endMs != null && nowMs >= endMs) return;
  await openHomes(event, rules, startMs, teamRows);
  await rotate(event, rules, startMs, nowMs);
  // 'hourly': the last evaluation is kept in the clan's settings (lib/settings) as well as in memory,
  // so a restart neither skips an hour nor flips twice in one.
  const evalKey = `territory_last_eval:${event.id}`;
  let last = lastEval.get(event.id) ?? null;
  if (last == null && rules.flip === 'hourly') {
    const stored = Number(await getSetting(event.clanId, evalKey));
    last = Number.isFinite(stored) && stored > 0 ? stored : null;
  }
  if (!flipDue(rules.flip, nowMs, last)) return;
  lastEval.set(event.id, nowMs);
  if (rules.flip === 'hourly') await setSetting(event.clanId, evalKey, String(nowMs));
  const n = await evaluateCaptures(event, rules, nowMs, teamRows);
  if (n) log.info('territory.captures', { eventId: event.id, n });
}

/** Each team's territory points (lib/gameModes/engine modeBonusFor). */
export async function territoryBonus(eventId: number, rules: TerritoryRules, nowMs: number): Promise<Record<number, number>> {
  // clan-scope: this clan -- the event being scored, by its id.
  const [event] = await db.select({ startDate: events.startDate, endDate: events.endDate, forceEndedAt: events.forceEndedAt }).from(events).where(eq(events.id, eventId)).limit(1);
  const startMs = tsMs(event?.startDate);
  if (!event || startMs == null) return {};
  const holds = await loadHolds(eventId);
  const pts = territoryPoints(
    holds.map((h) => ({ region: h.regionKey, teamId: h.teamId, fromMs: tsMs(h.fromAt) ?? startMs, toMs: tsMs(h.toAt) })),
    { startMs, endMs: eventEndMs(event) },
    nowMs,
    rules,
  );
  return Object.fromEntries([...pts].map(([team, s]) => [team, s.points]));
}

// ─── Actions (the board route) ─────────────────────────────────────────────────────────────

/** A captain's (or staff's) home pick before the start. An error string, or null. */
export async function setHome(event: EventRow, teamId: number, region: RegionKey | null, byUserId: number | null, nowMs: number): Promise<string | null> {
  const startMs = tsMs(event.startDate);
  if (startMs != null && nowMs >= startMs) return 'Homes are locked once the war starts.';
  if (region == null) {
    await db.delete(territoryHomes).where(and(eq(territoryHomes.eventId, event.id), eq(territoryHomes.teamId, teamId)));
    return null;
  }
  const taken = await db.select({ teamId: territoryHomes.teamId }).from(territoryHomes).where(and(eq(territoryHomes.eventId, event.id), eq(territoryHomes.regionKey, region))).limit(1);
  if (taken.length && taken[0].teamId !== teamId) return `${regionName(region)} is already another team's home.`;
  await db.transaction(async (tx) => {
    await tx.delete(territoryHomes).where(and(eq(territoryHomes.eventId, event.id), eq(territoryHomes.teamId, teamId)));
    await tx.insert(territoryHomes).values({ eventId: event.id, teamId, regionKey: region, pickedByUserId: byUserId, pickedAt: iso(nowMs) });
  });
  return null;
}

/** Staff set (or clear) a region's holder by hand while the war runs. Logged. */
export async function staffSetHolder(event: EventRow, region: RegionKey, teamId: number | null, nowMs: number, staffName: string): Promise<string | null> {
  const startMs = tsMs(event.startDate);
  if (startMs == null || nowMs < startMs) return 'Holders can be set once the war starts. Before then, set homes.';
  const at = iso(nowMs);
  const teamRows = await eventTeams(event.id);
  if (teamId != null && !teamRows.some((t) => t.id === teamId)) return 'That team is not in this event.';
  const prev = await db.transaction(async (tx) => {
    const open = await tx.update(territoryHolds).set({ toAt: at }).where(and(eq(territoryHolds.eventId, event.id), eq(territoryHolds.regionKey, region), isNull(territoryHolds.toAt))).returning({ teamId: territoryHolds.teamId });
    if (teamId != null) await tx.insert(territoryHolds).values({ eventId: event.id, regionKey: region, teamId, fromAt: at, toAt: null });
    return open[0]?.teamId ?? null;
  });
  const name = new Map(teamRows.map((t) => [t.id, t.name]));
  const text = teamId != null
    ? `${staffName} gave ${regionName(region)} to ${name.get(teamId) ?? 'a team'}${prev != null && prev !== teamId ? ` (was ${name.get(prev) ?? 'another team'})` : ''}.`
    : `${staffName} cleared ${regionName(region)}${prev != null ? ` (was ${name.get(prev) ?? 'another team'})` : ''}.`;
  await logGameMode(event.id, [{ kind: 'capture', teamId, otherTeamId: prev, subject: region, text }], at);
  log.info('territory.staff-set', { eventId: event.id, region, teamId, prev });
  return null;
}

// ─── Pools (Edit tiles, the create form) ───────────────────────────────────────────────────
//
// Every region's pool of tiles for a rotating war: filled by the generator (lib/gameModes/territoryStarter
// planPoolFill), then edited by hand. Tiles are frozen once the war starts (lib/practiceRules), so
// pools are too: a pool edit mid-war would swap the live tile under the teams.

type TileRow = TileCsvRow;

function tileFields(row: TileRow) {
  return {
    label: String(row.label ?? '').slice(0, 200),
    description: row.description ?? null,
    tileType: row.tileType || 'standard',
    trackedStat: row.trackedStat ?? null,
    statType: row.statType ?? null,
    statGoal: null,
    timedActivity: row.timedActivity ?? null,
    compete: row.compete ?? null,
    conditions: null,
    icon: null,
    points: 0,
    category: row.category ?? 'Territory',
    updatedAt: new Date().toISOString(),
  };
}

async function savePools(event: EventRow, rules: TerritoryRules, pools: Record<string, number[]>): Promise<string | null> {
  const territory: TerritoryRules = {
    ...rules,
    pools,
    // The single-tile map follows each pool's first tile, so anything reading it alone agrees.
    regions: { ...rules.regions, ...Object.fromEntries(Object.entries(pools).filter(([, p]) => p.length).map(([k, p]) => [k, p[0]])) },
  };
  const checked = validateEventRules(mergeEventRulesPatch(event.rules, { territory }));
  if ('error' in checked) return checked.error;
  await db.update(events).set({ rules: checked.rules }).where(eq(events.id, event.id));
  return null;
}

async function poolContext(event: EventRow, rules: TerritoryRules) {
  const tileRows = await boardTiles(event.id);
  const cells = tileRows;
  const order = regionOrder(rules, cells);
  const labelOf = new Map(cells.map((t) => [t.id, t.label]));
  return { cells, order, labelOf };
}

function frozen(event: EventRow): string | null {
  return tilesFrozenByStart(event) ? 'Tiles are locked once the war starts, so the pools are too.' : null;
}

async function insertRows(eventId: number, rows: TileRow[]): Promise<number[]> {
  if (!rows.length) return [];
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${tiles.position}), -1)` }).from(tiles).where(eq(tiles.eventId, eventId));
  const created = await db
    .insert(tiles)
    .values(rows.map((r, i) => ({ eventId, position: Number(max) + 1 + i, ...tileFields(r) })))
    .returning({ id: tiles.id, position: tiles.position });
  return created.sort((a, b) => a.position - b.position).map((c) => c.id);
}

async function syncBoardSize(eventId: number): Promise<void> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(tiles).where(and(eq(tiles.eventId, eventId), isNull(tiles.parentTileId)));
  await db.update(events).set({ boardSize: Number(n) }).where(eq(events.id, eventId));
}

/**
 * Fill the map. 'fill': every region short of the war's need gets tiles from its own list (what it
 * has is kept). 'over': every region's pool is dealt again from its list, the old tiles reused in
 * place and any left over removed. A list that runs out leaves the pool short: its tiles repeat.
 */
export async function fillTerritoryPools(event: EventRow, rules: TerritoryRules, mode: 'fill' | 'over'): Promise<string | null> {
  const locked = frozen(event);
  if (locked) return locked;
  const need = poolNeed(rules, tsMs(event.startDate), eventEndMs(event));
  const { order, labelOf } = await poolContext(event, rules);
  const pools: Record<string, number[]> = {};
  const drop: number[] = [];
  for (const key of REGION_KEYS) {
    const have = order[key];
    if (mode === 'fill') {
      const plan = planPoolFill(key, have.map((id) => labelOf.get(id) ?? ''), need);
      pools[key] = [...have, ...(await insertRows(event.id, plan.add))];
      continue;
    }
    const rows = planPoolFill(key, [], need).add;
    const reuse = have.slice(0, rows.length);
    for (const [i, id] of reuse.entries()) await db.update(tiles).set(tileFields(rows[i])).where(and(eq(tiles.id, id), eq(tiles.eventId, event.id)));
    pools[key] = [...reuse, ...(await insertRows(event.id, rows.slice(reuse.length)))];
    drop.push(...have.slice(rows.length));
  }
  if (drop.length) await db.delete(tiles).where(and(eq(tiles.eventId, event.id), inArray(tiles.id, drop)));
  await syncBoardSize(event.id);
  return savePools(event, rules, pools);
}

/** Swap: one tile of a region's pool becomes the next entry of its list the pool doesn't have. */
export async function swapTerritoryTile(event: EventRow, rules: TerritoryRules, region: RegionKey, tileId: number): Promise<string | null> {
  const locked = frozen(event);
  if (locked) return locked;
  const { order, labelOf } = await poolContext(event, rules);
  const pool = order[region];
  if (!pool.includes(tileId)) return `That tile is not in ${regionName(region)}'s pool.`;
  const row = swapRow(region, labelOf.get(tileId) ?? '', pool.map((id) => labelOf.get(id) ?? ''));
  if (!row) return `Every tile on ${regionName(region)}'s list is already in its pool.`;
  await db.update(tiles).set(tileFields(row)).where(and(eq(tiles.id, tileId), eq(tiles.eventId, event.id)));
  return savePools(event, rules, { ...poolsOf(order), [region]: pool });
}

/** "Pick your own" from the region's list: one entry it doesn't have yet joins the end of its pool as a new tile. */
export async function addTerritoryListTile(event: EventRow, rules: TerritoryRules, region: RegionKey, label: string): Promise<string | null> {
  const locked = frozen(event);
  if (locked) return locked;
  const { order, labelOf } = await poolContext(event, rules);
  const pool = order[region];
  const row = territoryContentRows(region).find((r) => r.label === label);
  if (!row) return `That is not on ${regionName(region)}'s list.`;
  if (pool.some((id) => labelOf.get(id) === label)) return `${regionName(region)} already has that tile.`;
  const [id] = await insertRows(event.id, [row]);
  await syncBoardSize(event.id);
  return savePools(event, rules, { ...poolsOf(order), [region]: [...pool, id] });
}

function poolsOf(order: Record<RegionKey, number[]>): Record<string, number[]> {
  return Object.fromEntries(Object.entries(order).filter(([, p]) => p.length));
}

/**
 * Set a region's pool by hand: reorder it, take a tile out (the tile goes with it), or add one of
 * the board's tiles that decides no region yet ("Pick your own").
 */
export async function setTerritoryPool(event: EventRow, rules: TerritoryRules, region: RegionKey, tileIds: number[], canDelete = true): Promise<string | null> {
  const locked = frozen(event);
  if (locked) return locked;
  if (!tileIds.length) return 'A region needs at least one tile.';
  if (new Set(tileIds).size !== tileIds.length) return 'A tile can sit in a pool only once.';
  const { cells, order } = await poolContext(event, rules);
  const onBoard = new Set(cells.map((t) => t.id));
  const elsewhere = new Set(REGION_KEYS.filter((k) => k !== region).flatMap((k) => order[k]));
  for (const id of tileIds) {
    if (!onBoard.has(id)) return 'That tile is not on this board.';
    if (elsewhere.has(id)) return 'That tile already decides another region.';
  }
  const removed = order[region].filter((id) => !tileIds.includes(id));
  if (removed.length && !canDelete) return 'You can reorder this pool, but removing tiles needs permission to delete tiles.';
  if (removed.length) {
    await db.delete(tiles).where(and(eq(tiles.eventId, event.id), inArray(tiles.id, removed)));
    await syncBoardSize(event.id);
  }
  return savePools(event, rules, { ...poolsOf(order), [region]: tileIds });
}
