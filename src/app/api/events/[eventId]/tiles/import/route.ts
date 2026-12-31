import { isTierKey } from '@/lib/tileFilter';
import { RAID_TILE_TYPE, conditionsKindError, validateConditions } from '@/lib/tileConditionsCheck';
import { isTileRegion } from '@/lib/regionUnlocks';
import { NO_CONTESTS_ERROR, eventAxes, isPointHunt, supportsContests } from '@/lib/eventAxes';
import { STAFF_HIDE_ERROR, staffHideBlocksEventId } from '@/lib/raceHideAheadDb';
import { NextResponse } from 'next/server';
import { PRACTICE_MAX_TILES, tilesFrozenByStart } from '@/lib/practiceRules';
import { withLabFlag } from '@/lib/lab';
import { parseJsonArray } from '@/lib/tileKinds';
import { clogTileError } from '@/lib/clogTiles';
import { eventForRequest } from '@/lib/eventScope';
import { planTileImport } from '@/lib/tileImportPlan';
import { db } from '@/db';
import { tiles, events } from '@/db/schema';
import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { MAX_EASE_OPTIONS } from '@/lib/raceEase';
import { verifyEventTreasurer, verifyTileEditorForEvent } from '@/lib/auth';
import { KEPT_OFF_ERROR, tileWorkKeptOff } from '@/lib/boardOwner';
import { parsePlacePrize } from '@/lib/challengePrizes';
import { tilesWithCofferMoney } from '@/lib/coffer';
import { logTileAudit, snapshotTile } from '@/lib/tile-audit';
import { getItemMapping, itemsByName, type MappingItem } from '@/lib/osrsItems';
import { parseTileWorkbook } from '@/lib/tileSpreadsheet';
import { assertEventEditable } from '@/lib/eventLock';
import { MISSION_GP_TREASURER_ERROR, missionGpTerms, serializeTileMissionRules, type MissionRules } from '@/lib/eventRules';
import { collectionDisplayTotal } from '@/lib/collectionSets';
import { isRaidEffortMode, parseTileEffortConfig, type TileEffortConfig } from '@/lib/tileEffortConfig';
import { track } from '@/lib/analytics';
import { applyKillTypeAlias, killSourceOf, resolveKillsRow } from '@/lib/killSource';
import { competeError, isCompeteMeasure } from '@/lib/competeRules';
import { capEligible, serializeCapBy, validateCapBy } from '@/lib/tileCaps';
import { COMBO_TILE_TYPE, MAX_COMBO_PARTS, MIN_COMBO_PARTS, parseComboRule, serializeComboRule, validateComboRule, validateComboWeight } from '@/lib/combo';

// Bulk tile import — maps CSV/JSON rows onto an event's tiles by position (row order).
// Built for Point Hunt boards where configuring hundreds of tiles one at a time is
// impractical. Row index i targets the tile at position i (0-based):
//   • rows that line up with existing tiles UPDATE them, and
//   • on Leagues/Tile-race boards (arbitrary-length task lists), extra rows beyond the
//     current tile count CREATE new tiles (up to MAX_TILES), pre-start only.
// A classic bingo grid is a fixed N×N shape, so extra rows there are ignored, not created.
// Label/type/requiredAmount are only applied/created before the event starts (mirrors the
// single-tile PUT); description/points/category/optional/stat fields are always applied.
//
// The round trip is 1:1: rows that exactly match a tile's current config are skipped
// (no write, no updatedAt stamp) and reported as `unchanged`, so downloading the
// spreadsheet and uploading it straight back is a verifiable no-op.
//
// JSON body: { rows: Array<{
//   label?, description?, tileType?, requiredAmount?, points?, category?,
//   optional?, trackedStat?, statType?, statGoal?, statBasis?,
//   targetNpcs?, timedActivity?, timeThresholdSeconds?, items?
// }> }
// or multipart/form-data with `file` = the downloaded .xlsx workbook (only its Tiles
// sheet is read), which parses into the same rows.

interface ImportRow {
  label?: string;
  description?: string | null;
  tileType?: string;
  requiredAmount?: number | null;
  points?: number | null;
  /** Balance-only execution and raid assumptions; does not affect completion tracking. */
  effortConfig?: TileEffortConfig | null;
  /** The tile's own tier (lib/tileFilter); null = from its points. */
  tier?: string | null;
  category?: string | null;
  optional?: boolean;
  trackedStat?: string | null;
  statType?: string | null;
  statGoal?: number | null;
  statBasis?: string | null;
  targetNpcs?: string[] | null;
  timedActivity?: string | null;
  timeThresholdSeconds?: number | null;
  /** Scheduled reveal time (ISO UTC) for Showdown boards — always applied, like the PUT route. */
  revealAt?: string | null;
  items?: { name?: string; count: number; id?: number; group?: string | null; groupRequire?: number | null }[] | null;
  /** Collection tiles: 'any' (default) | 'all' — how the @Set groups combine. See lib/collectionSets. */
  groupMode?: string | null;
  /** Collection tiles: how many sets (any-set mode); blank = 1. */
  setsRequired?: number | null;
  /** Drop pools: 'distinct' = different items only; blank = every drop counts. */
  countMode?: string | null;
  /** Drop tiles: most credits one kill can give (1 = count rolls, not items). */
  perKillCap?: number | null;
  /** Kill tiles: 'per-kill' collapses a kill several members were in; min gates on how many. */
  coopCredit?: string | null;
  coopMinMembers?: number | null;
  /** Hidden until announced mid-event, with its own placement ladder (lib/eventRules MissionRules). */
  mission?: boolean;
  missionRules?: MissionRules | null;
  /** Kill/counter tiles: per-member cap counters (lib/tileCaps); null clears. */
  capBy?: unknown;
  /** COMBO rows (tileType 'combo', lib/combo): the rule and the parts — each its own row, any kind. */
  comboRule?: unknown;
  parts?: unknown;
  /** A combo PART's weight in a 'mix' combo (lib/combo). */
  comboWeight?: unknown;
  /** A race tile's EASIER OPTIONS (lib/raceEase), first level first: each its own row, any kind but a combo. */
  easier?: unknown;
  /** Tile conditions (lib/tileConditions): a raid tile's raids, or a start count / ToA level. */
  conditions?: unknown;
  /** Competitive measure (lib/competeRules): the best result wins the tile. Pre-start only; null clears. */
  compete?: string | null;
  /** Point Hunt region (lib/regionUnlocks) set by hand; null = auto. Editable any time, like the drawer's tag. */
  region?: string | null;
}

// Drop fields derived from a row's resolved `items` list — built before the transaction so the
// same values feed both kind validation and the insert/update.
interface DerivedItemFields {
  tileType: 'drop';
  requiredAmount: number;
  trackedItemIds: number[] | null;
  itemRequirements:
    | { itemId: number; name: string; requiredAmount: number; group?: string | null; groupRequire?: number | null }[]
    | null;
  /** 'all' when the row's sets are AND-ed; null for the default any-one-set reading. */
  groupMode?: string | null;
  /** Sets needed in any-set mode; null = 1. */
  setsRequired?: number | null;
  /** Pools only: 'distinct' or null. */
  countMode?: string | null;
}

const MAX_TILES = 1000;

// Every tile kind the board supports. Anything else in a `type` cell is a typo — reject it
// loudly rather than storing a junk type the trackers would never match.
const VALID_TILE_TYPES = new Set(['combo', 'standard', 'drop', 'kill', 'kills', 'lap', 'pvp', 'gain', 'timed', 'deathless', 'raid', 'diary', 'ca', 'lms', 'value', 'valuetotal', 'clog']);

// Structural subset of a tile row that the kind cross-validation reads. A full tile row is
// assignable to this; new (to-be-created) tiles use the blank template below.
interface TileBase {
  tileType: string;
  trackedStat: string | null;
  statType: string | null;
  statGoal: number | null;
  requiredAmount: number | null;
  targetNpcs: string | null;
  trackedItemIds: string | null;
  itemRequirements: string | null;
  timedActivity: string | null;
  timeThresholdSeconds: number | null;
}

const BLANK_TILE: TileBase = {
  tileType: 'standard',
  trackedStat: null,
  statType: null,
  statGoal: null,
  requiredAmount: null,
  targetNpcs: null,
  trackedItemIds: null,
  itemRequirements: null,
  timedActivity: null,
  timeThresholdSeconds: null,
};

function parseLen(v: unknown): number {
  if (typeof v !== 'string' || !v) return 0;
  try {
    const arr = JSON.parse(v);
    return Array.isArray(arr) ? arr.length : 0;
  } catch {
    return 0;
  }
}

// Validate a row's standalone numeric/array fields. Returns an error string or null.
function validateRowFields(i: number, row: ImportRow): string | null {
  if (row.capBy !== undefined) {
    const caps = validateCapBy(row.capBy);
    if (!caps.ok) return `Row ${i + 1}: ${caps.error}`;
  }
  if (row.tileType !== undefined && row.tileType !== '' && !VALID_TILE_TYPES.has(String(row.tileType).toLowerCase())) {
    return `Row ${i + 1}: unknown type "${row.tileType}" — use one of ${[...VALID_TILE_TYPES].join(', ')}`;
  }
  if (
    row.revealAt !== undefined && row.revealAt !== null &&
    (typeof row.revealAt !== 'string' || Number.isNaN(Date.parse(row.revealAt)))
  ) {
    return `Row ${i + 1}: revealAt must be a parseable date-time (e.g. "2026-08-01 19:00") or blank`;
  }
  if (
    row.requiredAmount !== undefined && row.requiredAmount !== null &&
    (!Number.isInteger(row.requiredAmount) || row.requiredAmount < 1)
  ) {
    return `Row ${i + 1}: requiredAmount must be an integer >= 1`;
  }
  // A requiredAmount alongside @Set-grouped items is contradictory: a requiredAmount forces the
  // simple drop-pool path in deriveItemFields, which discards the @Set groups — the tile silently
  // stops being an "any one full set" collection and just tracks any-one-of-N. Reject it so the
  // author disambiguates instead of being surprised in-game (a "Any Moons set" tile that reads 3/1).
  if (
    row.requiredAmount != null &&
    Array.isArray(row.items) &&
    row.items.some((it) => it != null && typeof it.group === 'string' && it.group.trim() !== '')
  ) {
    return `Row ${i + 1}: items use @Set groups but a requiredAmount is also set — a requiredAmount makes it a simple drop pool and drops the sets. Remove the requiredAmount for a set collection, or remove the @Set groups for a pool.`;
  }
  if (
    row.points !== undefined && row.points !== null &&
    (!Number.isInteger(row.points) || row.points < 0)
  ) {
    return `Row ${i + 1}: points must be a non-negative integer`;
  }
  if (row.effortConfig != null) {
    if (typeof row.effortConfig !== 'object' || Array.isArray(row.effortConfig)) {
      return `Row ${i + 1}: effortConfig must be an object or null`;
    }
    const skill = row.effortConfig.skillRating;
    if (skill != null && (!Number.isInteger(skill) || skill < 0 || skill > 5)) {
      return `Row ${i + 1}: skillRating must be an integer from 0 to 5`;
    }
    const expectedHours = row.effortConfig.expectedHours;
    if (expectedHours != null &&
        (!Number.isFinite(expectedHours) || expectedHours <= 0 || expectedHours > 100_000)) {
      return `Row ${i + 1}: expectedEffortHours must be greater than 0 and at most 100,000`;
    }
    const raid = row.effortConfig.raid;
    if (raid != null) {
      if (!isRaidEffortMode(raid.mode)) return `Row ${i + 1}: raidMode is not supported`;
      if (raid.uniqueDenominator != null &&
          (!Number.isFinite(raid.uniqueDenominator) || raid.uniqueDenominator <= 1 || raid.uniqueDenominator > 1_000_000)) {
        return `Row ${i + 1}: raidUniqueDenominator must be greater than 1 and at most 1,000,000`;
      }
      if (raid.completionMinutes != null &&
          (!Number.isFinite(raid.completionMinutes) || raid.completionMinutes <= 0 || raid.completionMinutes > 1_440)) {
        return `Row ${i + 1}: raidCompletionMinutes must be greater than 0 and at most 1,440`;
      }
      if (raid.raidLevel != null &&
          (!Number.isInteger(raid.raidLevel) || raid.raidLevel < 0 || raid.raidLevel > 1_000)) {
        return `Row ${i + 1}: raidLevel must be an integer from 0 to 1,000`;
      }
    }
  }
  if (
    row.statGoal !== undefined && row.statGoal !== null &&
    (!Number.isInteger(row.statGoal) || row.statGoal < 0)
  ) {
    return `Row ${i + 1}: statGoal must be a non-negative integer`;
  }
  if (
    row.timeThresholdSeconds !== undefined && row.timeThresholdSeconds !== null &&
    (!Number.isInteger(row.timeThresholdSeconds) || row.timeThresholdSeconds < 1 || row.timeThresholdSeconds > 86400)
  ) {
    return `Row ${i + 1}: timeThresholdSeconds must be an integer between 1 and 86400`;
  }
  if (
    row.targetNpcs !== undefined && row.targetNpcs !== null &&
    (!Array.isArray(row.targetNpcs) || row.targetNpcs.length > 25 ||
      // 60-char cap matches the single-tile PUT — CA task names run up to 44 chars.
      !row.targetNpcs.every((n) => typeof n === 'string' && n.trim().length > 0 && n.length <= 60))
  ) {
    return `Row ${i + 1}: targetNpcs must be up to 25 NPC names (≤60 chars each)`;
  }
  return null;
}

// Resolve a row's `items` into the concrete drop fields. With a `requiredAmount` it's a simple
// drop pool (any tracked item counts toward the total); without one it's a collection (each
// item needs its own count, and the total is their sum). Name entries are guaranteed resolvable
// by the caller (missing names already errored); id entries are used verbatim with a backfilled
// label. Returns null when the row carries no items.
function deriveItemFields(
  row: ImportRow,
  byName: Map<string, MappingItem>,
  byId: Map<number, MappingItem>,
): DerivedItemFields | null {
  if (!Array.isArray(row.items) || row.items.length === 0) return null;
  const reqs = row.items.map((it) => {
    const requiredAmount = Math.max(1, Math.floor(it.count) || 1);
    const group = it.group?.trim() ? it.group.trim().slice(0, 30) : null;
    // "@Set/2" — how many of that set count as satisfying it. Only meaningful on a grouped item.
    const groupRequire = group && it.groupRequire != null && it.groupRequire >= 1
      ? Math.floor(it.groupRequire)
      : null;
    if (it.id != null) {
      const label = it.name && it.name.trim() ? it.name.trim() : byId.get(it.id)?.name ?? `Item #${it.id}`;
      return { itemId: it.id, name: label, requiredAmount, group, groupRequire };
    }
    const hit = byName.get((it.name ?? '').trim().toLowerCase())!;
    return { itemId: hit.id, name: hit.name, requiredAmount, group, groupRequire };
  });
  const simpleAmount =
    row.requiredAmount != null && Number.isInteger(row.requiredAmount) && row.requiredAmount >= 1
      ? row.requiredAmount
      : null;
  if (simpleAmount != null) {
    return {
      tileType: 'drop',
      requiredAmount: simpleAmount,
      trackedItemIds: reqs.map((r) => r.itemId),
      itemRequirements: null,
      groupMode: null,
      setsRequired: null,
      countMode: row.countMode === 'distinct' ? 'distinct' : null,
    };
  }
  // Collections: the display total is the shortest path to completion under the row's group mode
  // (lib/collectionSets) — every ungrouped item, plus one set's cheapest items ('any') or every
  // set's ('all').
  return {
    tileType: 'drop',
    requiredAmount: collectionDisplayTotal(reqs, row.groupMode, row.groupMode === 'all' ? null : row.setsRequired),
    // The set's item ids as the flat pool too, as the single-tile PUT does. Everything that asks
    // "which items does this tile track" (plugin config, search, balance, moments) reads this
    // column, so a collection without it is invisible to the plugin and never auto-credits.
    trackedItemIds: reqs.map((r) => r.itemId),
    itemRequirements: reqs,
    groupMode: row.groupMode === 'all' ? 'all' : null,
    // Counting sets only means something when they're alternatives ('any'); 'all' needs each once.
    setsRequired: row.groupMode !== 'all' && row.setsRequired != null && row.setsRequired > 1 ? Math.min(50, Math.floor(row.setsRequired)) : null,
    countMode: null,
  };
}

// Cross-validate the resulting tile kind — a tile is exactly one kind. `base` is the current
// DB state of the target tile (blank for a to-be-created tile). `derived` (when present) is the
// drop config the row's `items` resolve to and overrides the kind/amount. Returns an error or null.
function validateRowKind(
  i: number,
  row: ImportRow,
  base: TileBase,
  eventStarted: boolean,
  derived: DerivedItemFields | null,
): string | null {
  const effTileType = derived
    ? 'drop'
    : !eventStarted && row.tileType !== undefined
      ? row.tileType || 'standard'
      : base.tileType;
  const effTrackedStat = row.trackedStat !== undefined ? row.trackedStat || null : base.trackedStat;
  // A cap limits a counted kill tile (lib/tileCaps).
  if (row.capBy != null && row.capBy !== '' && !(Array.isArray(row.capBy) && row.capBy.length === 0) && !capEligible({ tileType: effTileType, trackedStat: effTrackedStat })) {
    return `Row ${i + 1}: only kill / counter tiles can be capped by other counters.`;
  }
  const effStatType = row.statType !== undefined ? row.statType || null : base.statType;
  const effStatGoal = row.statGoal !== undefined ? row.statGoal ?? null : base.statGoal;
  const effRequiredAmount = derived
    ? derived.requiredAmount
    : !eventStarted && row.requiredAmount !== undefined
      ? row.requiredAmount ?? null
      : base.requiredAmount;
  const effTargetNpcsLen = row.targetNpcs !== undefined ? (row.targetNpcs?.length ?? 0) : parseLen(base.targetNpcs);
  const effActivity = row.timedActivity !== undefined ? !!row.timedActivity : !!base.timedActivity;
  const effThreshold =
    row.timeThresholdSeconds !== undefined ? row.timeThresholdSeconds != null : base.timeThresholdSeconds != null;
  const effTimed = effActivity || effThreshold;
  const hasStat = !!effTrackedStat || !!effStatType || effStatGoal != null;
  const dropItemFields = derived
    ? (derived.trackedItemIds?.length ?? 0) > 0 || (derived.itemRequirements?.length ?? 0) > 0
    : parseLen(base.trackedItemIds) > 0 || parseLen(base.itemRequirements) > 0;
  const isDrop = effTileType === 'drop';
  const isKill = effTileType === 'kill';
  // Lap tiles carry agility course names in the targetNpcs column (canonicalised on parse).
  const isLap = effTileType === 'lap';
  // PvP tiles carry 'team:other' / 'rsn:<name>' selectors in the targetNpcs column.
  const isPvp = effTileType === 'pvp';
  const isTimed = effTileType === 'timed';
  // Diary tiles carry their "<Area> <Tier>" selectors in the targetNpcs column; CA tiles
  // likewise carry task names / "Any <Tier>" selectors there.
  const isDiary = effTileType === 'diary';
  const isCa = effTileType === 'ca';
  // LMS reuses timeThresholdSeconds (placement cap) + requiredAmount (games); loot-value
  // tiles reuse requiredAmount (gp threshold) — mirrors the single-tile PUT validation.
  const isLms = effTileType === 'lms';
  const isValue = effTileType === 'value' || effTileType === 'valuetotal';
  // Item-gain tiles reuse trackedItemIds (item pool) + requiredAmount (target count);
  // deathless tiles reuse timedActivity (the raid) + requiredAmount (runs needed).
  const isGain = effTileType === 'gain';
  const isDeathless = effTileType === 'deathless';
  // Collection-log tiles: pages in targetNpcs, the chosen items from the row's items (lib/clogTiles).
  const isClog = effTileType === 'clog' || (!!derived && row.tileType === 'clog');
  // Raid tiles (lib/tileConditions): the raids ride `conditions`; requiredAmount = clears needed.
  const isRaid = effTileType === RAID_TILE_TYPE;
  if (row.conditions !== undefined || isRaid) {
    const checked = row.conditions !== undefined ? validateConditions(row.conditions) : { ok: true as const, value: null };
    if (!checked.ok) return `Row ${i + 1}: ${checked.error}`;
    const kindError = conditionsKindError(effTileType, checked.value, hasStat);
    if (kindError) return `Row ${i + 1}: ${kindError}`;
    if (isRaid && (dropItemFields || effTargetNpcsLen > 0 || effTimed)) return `Row ${i + 1}: a raid tile’s raids are its conditions; clear the other tracking fields.`;
    if (isRaid && effRequiredAmount == null) return `Row ${i + 1}: set how many clears the raid tile needs.`;
  }

  if (hasStat && (isClog || isDrop || isKill || isLap || isPvp || isTimed || isDiary || isCa || isLms || isValue || isGain || isDeathless || dropItemFields || effTargetNpcsLen > 0 || effTimed || effRequiredAmount != null)) {
    return `Row ${i + 1}: a stat-tracked tile cannot also be a drop, kill, lap, PvP, gain, timed, deathless, diary, CA, LMS, or value tile.`;
  }
  if (hasStat && effStatType !== 'skill' && effStatType !== 'boss') {
    return `Row ${i + 1}: stat tiles need statType 'skill' or 'boss'.`;
  }
  // A competitive measure (lib/competeRules), checked as the single-tile PUT does: an XP or hiscores KC
  // tile ranks on its gains ('most' alone); every other measure needs a kind the plugin times or counts.
  if (row.compete != null && row.compete !== '') {
    if (!isCompeteMeasure(row.compete)) return `Row ${i + 1}: compete must be one of most, fastest, cheapest, teamgear, score, supplies, food, longest.`;
    if (row.compete === 'score') return `Row ${i + 1}: a scored contest needs its weights: set it up in the tile editor.`;
    const err = hasStat ? (row.compete === 'most' ? null : 'a hiscores tile can only be won by Most.') : competeError(effTileType, row.compete);
    if (err) return `Row ${i + 1}: ${err}`;
  }
  if (isClog) {
    const pages = row.targetNpcs !== undefined ? (row.targetNpcs ?? []) : parseJsonArray<string>(base.targetNpcs);
    const ids = derived
      ? (derived.trackedItemIds ?? derived.itemRequirements?.map((r) => r.itemId) ?? [])
      : parseJsonArray<number>(base.trackedItemIds);
    const err = clogTileError(row.countMode === 'complete' ? 'complete' : 'slots', pages, ids, row.requiredAmount ?? null);
    return err ? `Row ${i + 1}: ${err}` : null;
  }
  if (dropItemFields && !isDrop && !isGain) {
    return `Row ${i + 1}: only drop or gain tiles can carry items.`;
  }
  if (effTargetNpcsLen > 0 && !isKill && !isLap && !isDiary && !isCa && !isPvp) {
    return `Row ${i + 1}: only kill tiles can target NPCs (or lap/diary/CA/PvP tiles, their selectors).`;
  }
  if (effActivity && !isTimed && !isDeathless) {
    return `Row ${i + 1}: only timed or deathless tiles can carry an activity.`;
  }
  if (effThreshold && !isTimed && !isLms && !isDeathless && !isDrop) {
    return `Row ${i + 1}: only timed (time cap), LMS (placement cap), deathless (party size), or drop (raid party size) tiles can carry a threshold.`;
  }
  if (effRequiredAmount != null && !isDrop && !isKill && !isLap && !isPvp && !isGain && !isDiary && !isCa && !isLms && !isValue && !isDeathless && !isRaid && !isTimed) {
    return `Row ${i + 1}: only drop, kill, lap, PvP, gain, diary, CA, LMS, value, deathless, raid, or timed (trial runs) tiles can have a required amount.`;
  }
  return null;
}

// Map a row to the tile columns it sets. `allowPreStart` gates the fields that are locked once
// the event starts (label/tileType/requiredAmount and the item config). `derived` (when present)
// is the drop config from the row's `items` and overrides type/amount/items. Used for updates+inserts.
function tileFieldsFromRow(row: ImportRow, allowPreStart: boolean, derived: DerivedItemFields | null): Record<string, unknown> {
  // Concurrency stamp — imports count as edits, so open editors detect the change on save.
  const s: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (row.description !== undefined) s.description = row.description || null;
  if (row.points !== undefined && row.points !== null) s.points = row.points;
  if (row.effortConfig !== undefined) {
    const effort = parseTileEffortConfig(row.effortConfig);
    s.effortConfig = effort ? JSON.stringify(effort) : null;
  }
  if (row.tier !== undefined) s.tier = isTierKey(row.tier) ? row.tier : null;
  if (row.category !== undefined) s.category = row.category ? String(row.category).slice(0, 120) : null;
  if (row.optional !== undefined) s.optional = row.optional ? 1 : 0;
  if (row.trackedStat !== undefined) s.trackedStat = row.trackedStat || null;
  if (row.statType !== undefined) s.statType = row.statType || null;
  if (row.statGoal !== undefined) s.statGoal = row.statGoal ?? null;
  // Anything but the explicit opt-in is a gain tile — a stray value must never silently re-interpret
  // a board's scoring on import. A milestone tile is also settled per member by definition, so it
  // carries the tracking mode the server will actually use rather than a 'team' that never applies.
  if (row.statBasis !== undefined) {
    const milestone = row.statBasis === 'milestone';
    s.statBasis = milestone ? 'milestone' : 'gain';
    if (milestone) s.trackingMode = 'individual';
  }
  if (row.targetNpcs !== undefined) {
    s.targetNpcs = row.targetNpcs && row.targetNpcs.length > 0
      ? JSON.stringify(row.targetNpcs.map((n) => n.trim()))
      : null;
  }
  if (row.perKillCap !== undefined) {
    s.perKillCap = row.perKillCap != null && row.perKillCap >= 1 ? Math.min(10, Math.floor(row.perKillCap)) : null;
  }
  if (row.coopCredit !== undefined) s.coopCredit = row.coopCredit === 'per-kill' ? 'per-kill' : null;
  if (row.coopMinMembers !== undefined) {
    s.coopMinMembers = row.coopMinMembers != null && row.coopMinMembers >= 2 ? Math.min(50, Math.floor(row.coopMinMembers)) : null;
  }
  if (row.timedActivity !== undefined) s.timedActivity = row.timedActivity ? String(row.timedActivity).slice(0, 60) : null;
  if (row.timeThresholdSeconds !== undefined) s.timeThresholdSeconds = row.timeThresholdSeconds ?? null;
  // Scheduled reveal time — always editable (like the PUT route), so a Showdown host can re-time
  // upcoming reveals by re-uploading the sheet mid-event. Normalised to UTC ISO.
  if (row.revealAt !== undefined) {
    s.revealAt = row.revealAt ? new Date(row.revealAt).toISOString() : null;
  }
  // Mission flag and its ladder — always editable, for the same reason the reveal time is: a month
  // of daily missions is re-uploaded, not clicked through, and a prize that cannot be corrected
  // mid-month by the sheet that set it is a prize the host has to fix twenty times by hand.
  // Unflagging drops the rules with it, exactly as the single-tile route does.
  if (row.region !== undefined) s.region = isTileRegion(row.region) ? row.region : null;
  if (row.mission !== undefined) s.mission = row.mission ? 1 : 0;
  if (row.mission === false) s.rules = null;
  else if (row.missionRules !== undefined) s.rules = serializeTileMissionRules(row.missionRules);
  if (allowPreStart) {
    if (row.label !== undefined && row.label) s.label = String(row.label).slice(0, 200);
    if (row.tileType !== undefined) s.tileType = row.tileType || 'standard';
    // A collection-log row without items (pages only, or any page) still carries its mode.
    if (row.tileType === 'clog' && !derived) s.countMode = row.countMode === 'complete' ? 'complete' : 'slots';
    if (row.requiredAmount !== undefined) s.requiredAmount = row.requiredAmount ?? null;
    // Conditions are the tile's rules too (checked in validateRowKind). "Counted once per raid" is
    // the shared-run rule (lib/coopRuns), so a raid tile's coopCredit follows it.
    if (row.conditions !== undefined) {
      const checked = validateConditions(row.conditions);
      const c = checked.ok ? checked.value : null;
      s.conditions = c ? JSON.stringify(c) : null;
      if (row.tileType === RAID_TILE_TYPE) s.coopCredit = c?.shared === 'together' ? 'per-kill' : null;
    }
    // A row that leaves it a hiscores stat tile can't keep play rules or a competitive measure from
    // before (the hiscores only show a total): clear them rather than let the sweep credit it.
    if (row.trackedStat || row.statGoal != null) {
      if (row.conditions === undefined) s.conditions = null;
      s.compete = null;
    }
    // A row that names its measure sets it (a stat tile's 'most' ranks on its gains, lib/competeMore).
    if (row.compete !== undefined) s.compete = isCompeteMeasure(row.compete) ? row.compete : null;
    // The alternative is part of the tile's rules, frozen with them once the event runs.
    if (row.capBy !== undefined) {
      const caps = validateCapBy(row.capBy);
      s.capBy = caps.ok ? serializeCapBy(caps.value) : null;
    }
    // Combo rule (lib/combo) — only on a combo row; any other kind clears it.
    if (row.tileType !== undefined) {
      const rule = row.tileType === COMBO_TILE_TYPE && row.comboRule != null ? validateComboRule(row.comboRule) : null;
      s.comboRule = rule && rule.ok ? serializeComboRule(rule.value) : null;
    }
    // Item config (resolved from the row's `items`) wins over the raw type/requiredAmount above.
    // A `type=gain` row keeps its kind: the items become the flat tracked pool (no per-item
    // requirements) and the row's own requiredAmount is the gain target.
    if (derived) {
      if (row.tileType === 'clog') {
        // The chosen items are the pool; the row's own amount is the new slots (or pages) needed.
        s.tileType = 'clog';
        s.requiredAmount = row.requiredAmount ?? null;
        const ids = derived.trackedItemIds ?? derived.itemRequirements?.map((r) => r.itemId) ?? null;
        s.trackedItemIds = ids && ids.length > 0 ? JSON.stringify(ids) : null;
        s.itemRequirements = null;
        s.countMode = row.countMode === 'complete' ? 'complete' : 'slots';
      } else if (row.tileType === 'gain') {
        s.tileType = 'gain';
        s.requiredAmount = row.requiredAmount ?? derived.requiredAmount;
        // Flat pool either way — a per-item breakdown (row without requiredAmount) still
        // flattens to its item ids for gain tiles.
        const gainIds = derived.trackedItemIds ?? derived.itemRequirements?.map((r) => r.itemId) ?? null;
        s.trackedItemIds = gainIds && gainIds.length > 0 ? JSON.stringify(gainIds) : null;
        s.itemRequirements = null;
      } else {
        s.tileType = 'drop';
        s.requiredAmount = derived.requiredAmount;
        s.trackedItemIds = derived.trackedItemIds ? JSON.stringify(derived.trackedItemIds) : null;
        s.itemRequirements = derived.itemRequirements ? JSON.stringify(derived.itemRequirements) : null;
        // Null unless the row asked for AND-ed sets, so re-importing a sheet without the column
        // returns a tile to the default reading instead of silently keeping an old 'all'.
        s.groupMode = derived.groupMode ?? null;
        s.setsRequired = derived.setsRequired ?? null;
        s.countMode = derived.countMode ?? null;
      }
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// No-op detection — a row that exactly matches its tile's stored config is skipped (no write,
// no updatedAt stamp), so re-uploading an unchanged sheet is a verifiable 1:1 no-op.
// ---------------------------------------------------------------------------

// Normalize a JSON-text column (targetNpcs, trackedItemIds) for comparison.
function normalizeJsonCell(v: unknown): string {
  if (v == null || v === '') return '';
  try {
    return JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v);
  } catch {
    return String(v);
  }
}

// itemRequirements rows can differ in key order / optional-group shape depending on which
// editor wrote them, so compare a normalized [itemId, name, requiredAmount, group] projection.
function normalizeItemReqsCell(v: unknown): string {
  if (v == null || v === '') return '';
  let arr: unknown;
  try {
    arr = typeof v === 'string' ? JSON.parse(v) : v;
  } catch {
    return String(v);
  }
  if (!Array.isArray(arr)) return '';
  return JSON.stringify(
    arr.map((r) => {
      const req = r as { itemId?: number; name?: string; requiredAmount?: number; group?: string | null };
      return [req.itemId ?? null, req.name ?? '', req.requiredAmount ?? 1, req.group ?? null];
    }),
  );
}

// True when applying `updateSet` to the tile would change nothing (updatedAt excluded).
function isNoopUpdate(updateSet: Record<string, unknown>, tile: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(updateSet)) {
    if (k === 'updatedAt') continue;
    const cur = tile[k];
    if (k === 'optional') {
      if ((v ? 1 : 0) !== (cur ? 1 : 0)) return false;
    } else if (k === 'targetNpcs' || k === 'trackedItemIds' || k === 'effortConfig' || k === 'capBy' || k === 'comboRule') {
      if (normalizeJsonCell(v) !== normalizeJsonCell(cur)) return false;
    } else if (k === 'itemRequirements') {
      if (normalizeItemReqsCell(v) !== normalizeItemReqsCell(cur)) return false;
    } else if ((v === '' ? null : v ?? null) !== (cur === '' ? null : cur ?? null)) {
      return false;
    }
  }
  return true;
}

const PRIZE_COLUMNS = { id: tiles.id, parentTileId: tiles.parentTileId, places: tiles.places };
/** Board tiles with a prize on them or on one of their parts. `money` is the tiles the coffer has entries for. */
function prizeTiles(list: { id: number; parentTileId: number | null; places: unknown }[], money: ReadonlySet<number>): Set<number> {
  return new Set(list.flatMap((t) => (parsePlacePrize(t.places) || money.has(t.id) ? [t.parentTileId ?? t.id] : [])));
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // An import both adds tiles and rewrites existing ones, so a co-host needs both rights.
  const editor = (await verifyTileEditorForEvent(eId, 'edit')) && (await verifyTileEditorForEvent(eId, 'create'));
  if (!editor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (await staffHideBlocksEventId(eId)) return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });

  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;

  const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }
  // A PRACTICE board (lib/practice) is authored while it runs — adding tiles to it and testing them
  // is the point — so its tiles take a whole import whenever, as before a real start. Never more
  // than its own cap.
  const eventStarted = tilesFrozenByStart(await withLabFlag(event));
  const isClassicGrid = (event.format ?? 'bingo') === 'bingo' && (event.scoringMode ?? 'tiles') === 'tiles';

  // Rows arrive either as a JSON body (client-parsed CSV / programmatic use) or as a
  // multipart upload of the downloaded .xlsx workbook, parsed server-side into the same rows
  // so both paths behave identically.
  let rows: unknown;
  let appendMode = false;
  let replaceMode = false;
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('multipart/form-data')) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: 'Invalid file upload' }, { status: 400 });
    }
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Missing spreadsheet file' }, { status: 400 });
    }
    const parsed = await parseTileWorkbook(Buffer.from(await file.arrayBuffer()));
    if (parsed.error) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    rows = parsed.rows;
    appendMode = form.get('append') === 'true';
  } else {
    let body: { rows?: unknown; append?: unknown; replace?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    rows = body.rows;
    // Append mode: every row becomes a NEW tile after the last existing one, instead of the default
    // position-mapped update. Used by the "generate from collection log" bulk-authoring flow, which
    // wants to add a page's items without disturbing tiles already on the board.
    // Replace mode, for a Point Hunt's generator: the rows take the place of the list that is there.
    replaceMode = body.replace === true;
    appendMode = body.append === true || replaceMode;
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ error: 'rows must be a non-empty array' }, { status: 400 });
  }
  // Normalize type case up front ("Drop" → "drop") so validation and writes agree.
  for (const r of rows) {
    if (r && typeof r === 'object' && typeof (r as ImportRow).tileType === 'string') {
      (r as ImportRow).tileType = (r as ImportRow).tileType!.trim().toLowerCase();
      // Legacy/alternative kills names ("boss", "kill count") → their stored shape; "kills" is
      // resolved per row below, once we know whether its target tile's source is frozen.
      applyKillTypeAlias(r as ImportRow);
      // The task-library seed once wrote XP tasks as type "stat"; clans copied those rows into their
      // own library, and every draw that included one failed here as an unknown type. An XP tile is a
      // standard tile with a statType.
      if ((r as ImportRow).tileType === 'stat') (r as ImportRow).tileType = 'standard';
    }
  }

  // Board tiles only: a combo's parts (lib/combo) aren't positions a row could map onto.
  let eventTiles = (await db.select().from(tiles).where(and(eq(tiles.eventId, eId), isNull(tiles.parentTileId)))).sort(
    (a, b) => a.position - b.position,
  );
  // Everything but missions and tiles with prize money on them goes: coffer money moves only through the
  // tile's own delete. Nothing is touched until every row has passed, and then in the same save.
  let replaced: typeof eventTiles = [];
  if (replaceMode) {
    if (!(await verifyTileEditorForEvent(eId, 'delete'))) return NextResponse.json({ error: 'You can add tiles here, but not remove the ones already on the list.' }, { status: 403 });
    if (await tileWorkKeptOff(eId)) return NextResponse.json({ error: KEPT_OFF_ERROR }, { status: 403 });
    if (eventStarted || event.practice || !isPointHunt(eventAxes(event))) {
      return NextResponse.json({ error: 'Only a Point Hunt that has not started can have its whole list replaced.' }, { status: 400 });
    }
    // clan-scope: ok, the event was proved above; these are only this event's tiles.
    const all = await db.select(PRIZE_COLUMNS).from(tiles).where(eq(tiles.eventId, eId));
    const withMoney = prizeTiles(all, await tilesWithCofferMoney(all.map((t) => t.id)));
    replaced = eventTiles.filter((t) => !t.mission && !withMoney.has(t.id));
    const going = new Set(replaced.map((t) => t.id));
    eventTiles = eventTiles.filter((t) => !going.has(t.id)).map((t, position) => ({ ...t, position }));
  }
  const existingCount = eventTiles.length;
  // Extra/appended rows become new tiles only on dynamic (Leagues/race) boards, pre-start, up to the cap.
  const canGrow = !isClassicGrid && !eventStarted;
  // A list whose tiles were all deleted can be filled again; a grid with none has nowhere to put them.
  if (existingCount === 0 && !canGrow) {
    return NextResponse.json({ error: 'Event has no tiles to import into' }, { status: 400 });
  }
  // Append fills blank placeholders before it grows anything — see lib/tileImportPlan.
  const plan = planTileImport({
    rowCount: rows.length,
    tiles: eventTiles,
    append: appendMode,
    canGrow,
    started: eventStarted,
    maxTiles: event.practice ? PRACTICE_MAX_TILES : MAX_TILES,
  });
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400 });
  const { targets, updates, creates, ignored } = plan;
  const createRowOffset = updates;
  const processed = updates + creates;

  // COMBO rows (lib/combo): the combo itself tracks nothing; each part is its own row of any kind,
  // validated, resolved and written exactly like a board row. Combos only land pre-start (their parts
  // are frozen once the event runs), and a part can't be a combo or carry parts of its own.
  const comboParts = new Map<number, ImportRow[]>();
  for (let i = 0; i < processed; i++) {
    const row = rows[i] as ImportRow;
    if (!row || typeof row !== 'object' || row.tileType !== COMBO_TILE_TYPE) {
      if (row && typeof row === 'object' && row.parts != null) {
        return NextResponse.json({ error: `Row ${i + 1}: only a combo row can have parts.` }, { status: 400 });
      }
      continue;
    }
    if (eventStarted) {
      return NextResponse.json({ error: `Row ${i + 1}: combos can only be imported before the event starts.` }, { status: 400 });
    }
    const parts = row.parts;
    if (!Array.isArray(parts) || parts.length < MIN_COMBO_PARTS || parts.length > MAX_COMBO_PARTS) {
      return NextResponse.json({ error: `Row ${i + 1}: a combo needs ${MIN_COMBO_PARTS}–${MAX_COMBO_PARTS} parts.` }, { status: 400 });
    }
    const rule = validateComboRule(row.comboRule ?? { mode: 'any' }, parts.length);
    if (!rule.ok) return NextResponse.json({ error: `Row ${i + 1}: ${rule.error}` }, { status: 400 });
    row.comboRule = rule.value;
    const partRows: ImportRow[] = [];
    for (const [k, raw] of parts.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return NextResponse.json({ error: `Row ${i + 1}, part ${k + 1} is not an object` }, { status: 400 });
      }
      const part = { ...(raw as ImportRow) };
      if (typeof part.tileType === 'string') {
        part.tileType = part.tileType.trim().toLowerCase();
        applyKillTypeAlias(part);
        if (part.tileType === 'stat') part.tileType = 'standard';
      }
      if (part.tileType === COMBO_TILE_TYPE || part.parts != null) {
        return NextResponse.json({ error: `Row ${i + 1}, part ${k + 1}: a part can't be a combo.` }, { status: 400 });
      }
      delete part.mission;
      delete part.missionRules;
      if (part.tileType === 'kills') {
        const resolved = resolveKillsRow(part, null);
        if (!resolved.ok) return NextResponse.json({ error: `Row ${i + 1}, part ${k + 1}: ${resolved.error}` }, { status: 400 });
        partRows.push(resolved.row as ImportRow);
      } else {
        partRows.push(part);
      }
    }
    comboParts.set(i, partRows);
  }
  // EASIER OPTIONS (lib/raceEase): a row's `easier` list rides the same way as a combo's parts, each
  // its own row, validated and resolved like a board row. They only mean something on a tile race and
  // only land before it starts; anywhere else the list is left out and the tile imports without it
  // (a race board from the library opened as a bingo is still a board).
  const easeRows = new Map<number, ImportRow[]>();
  for (let i = 0; i < processed; i++) {
    const row = rows[i] as ImportRow;
    if (!row || typeof row !== 'object' || row.easier == null) continue;
    const list = row.easier;
    if (!Array.isArray(list) || list.length > MAX_EASE_OPTIONS) {
      return NextResponse.json({ error: `Row ${i + 1}: a tile takes at most ${MAX_EASE_OPTIONS} easier options.` }, { status: 400 });
    }
    if (event.format !== 'tilerace' || eventStarted || row.mission === true) continue;
    const out: ImportRow[] = [];
    for (const [k, raw] of list.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return NextResponse.json({ error: `Row ${i + 1}, easier option ${k + 1} is not an object` }, { status: 400 });
      }
      const option = { ...(raw as ImportRow) };
      if (typeof option.tileType === 'string') {
        option.tileType = option.tileType.trim().toLowerCase();
        applyKillTypeAlias(option);
        if (option.tileType === 'stat') option.tileType = 'standard';
      }
      if (option.tileType === COMBO_TILE_TYPE || option.parts != null || option.easier != null) {
        return NextResponse.json({ error: `Row ${i + 1}, easier option ${k + 1}: an easier option can't be a combo or carry options of its own.` }, { status: 400 });
      }
      delete option.mission;
      delete option.missionRules;
      if (option.tileType === 'kills') {
        const resolved = resolveKillsRow(option, null);
        if (!resolved.ok) return NextResponse.json({ error: `Row ${i + 1}, easier option ${k + 1}: ${resolved.error}` }, { status: 400 });
        out.push(resolved.row as ImportRow);
      } else {
        out.push(option);
      }
    }
    easeRows.set(i, out);
  }
  // Both kinds of child row resolve their items with the board's.
  const allPartRows = [...comboParts.values(), ...easeRows.values()].flat();

  // Item config is only applied pre-start (it sets the tile kind). Load the merged item mapping
  // once if any row carries items, index it by name + id, then fail loudly on any name that
  // doesn't resolve so nothing partial lands. (id-pinned entries skip name resolution.)
  let byName = new Map<string, MappingItem>();
  const byId = new Map<number, MappingItem>();
  const hasAnyItems =
    !eventStarted &&
    [...rows.slice(0, processed), ...allPartRows].some((r) => r && typeof r === 'object' && Array.isArray((r as ImportRow).items) && (r as ImportRow).items!.length > 0);
  if (hasAnyItems) {
    let mapping: MappingItem[];
    try {
      mapping = await getItemMapping();
    } catch {
      return NextResponse.json(
        { error: 'Could not reach the OSRS item database to resolve item names. Try again shortly.' },
        { status: 502 },
      );
    }
    // Labels and in-game names both resolve ("Decorative armour (gold platebody)" is one slot;
    // plain "Decorative armour" still lands on the lowest id, as it always did).
    byName = itemsByName(mapping);
    for (const it of mapping) if (!byId.has(it.id)) byId.set(it.id, it);
    // Collect name entries (those without an explicit id) that don't resolve.
    const missing = new Set<string>();
    for (const row of [...(rows.slice(0, processed) as ImportRow[]), ...allPartRows]) {
      if (!row || typeof row !== 'object' || !Array.isArray(row.items)) continue;
      for (const it of row.items) {
        if (it && it.id == null) {
          const name = (it.name ?? '').trim();
          if (name && !byName.has(name.toLowerCase())) missing.add(name);
        }
      }
    }
    if (missing.size > 0) {
      return NextResponse.json(
        { error: `Unknown item name(s): ${[...missing].join(', ')}. Match the in-game spelling exactly, or pin an id with "Name#id".` },
        { status: 400 },
      );
    }
  }

  // "kills" rows → a hiscores boss tile or a plugin kill tile (lib/killSource). An existing tile on a
  // started event keeps the source it has: the row must fit it, and never converts it.
  for (let i = 0; i < processed; i++) {
    const row = rows[i] as ImportRow;
    if (!row || typeof row !== 'object' || row.tileType !== 'kills') continue;
    const frozen = eventStarted && i < updates ? killSourceOf(targets[i]) : null;
    const resolved = resolveKillsRow(row, frozen);
    if (!resolved.ok) return NextResponse.json({ error: `Row ${i + 1}: ${resolved.error}` }, { status: 400 });
    (rows as unknown[])[i] = resolved.row;
  }

  // Drop fields each processed row's `items` resolve to (null when no items / event started).
  const derivedList: (DerivedItemFields | null)[] = [];
  for (let i = 0; i < processed; i++) {
    const row = rows[i] as ImportRow;
    derivedList.push(!eventStarted && row && typeof row === 'object' ? deriveItemFields(row, byName, byId) : null);
  }

  // Validate every processed row up front so the whole import is all-or-nothing.
  for (let i = 0; i < processed; i++) {
    const row = rows[i] as ImportRow;
    if (row == null || typeof row !== 'object') {
      return NextResponse.json({ error: `Row ${i + 1} is not an object` }, { status: 400 });
    }
    const fieldErr = validateRowFields(i, row);
    if (fieldErr) {
      return NextResponse.json({ error: fieldErr }, { status: 400 });
    }
    // Items can only live on a drop or gain tile — an explicit conflicting type is an error, not a coerce.
    if (derivedList[i] && row.tileType && row.tileType !== 'drop' && row.tileType !== 'gain') {
      return NextResponse.json(
        { error: `Row ${i + 1}: items can only be set on drop or gain tiles (got type "${row.tileType}").` },
        { status: 400 },
      );
    }
    // Existing tiles validate against their DB state (and the event's real started flag);
    // new tiles validate against a blank template and are always pre-start.
    const isExisting = i < updates;
    const kindErr = validateRowKind(
      i,
      row,
      isExisting ? targets[i] : BLANK_TILE,
      isExisting ? eventStarted : false,
      derivedList[i],
    );
    if (kindErr) {
      return NextResponse.json({ error: kindErr }, { status: 400 });
    }
  }

  // A contest settles at the end, which stalls some boards (lib/eventAxes supportsContests).
  if (!supportsContests(eventAxes(event))) {
    for (let i = 0; i < processed; i++) {
      const row = rows[i] as ImportRow;
      const isContest = isCompeteMeasure(row.compete) && !row.mission && !(i < updates && (isCompeteMeasure(targets[i].compete) || targets[i].mission));
      if (isContest) return NextResponse.json({ error: `Row ${i + 1}: ${NO_CONTESTS_ERROR}` }, { status: 400 });
    }
  }

  // What a mission pays out of the coffer is a treasurer's to set, in a sheet as in the editor.
  for (let i = 0; i < processed; i++) {
    const before = i < updates ? targets[i] : { mission: 0, rules: null };
    const after = { ...before, ...tileFieldsFromRow(rows[i] as ImportRow, i < updates ? !eventStarted : true, derivedList[i]) };
    if (missionGpTerms(before) === missionGpTerms(after)) continue;
    if (!(await verifyEventTreasurer(eId))) return NextResponse.json({ error: `Row ${i + 1}: ${MISSION_GP_TREASURER_ERROR}` }, { status: 403 });
    break;
  }

  // Each combo's parts: validated like a new board row, their items resolved the same way.
  const partDerived = new Map<number, (DerivedItemFields | null)[]>();
  for (const [i, partRows] of comboParts) {
    const derived: (DerivedItemFields | null)[] = [];
    for (const [k, part] of partRows.entries()) {
      const d = deriveItemFields(part, byName, byId);
      const w = validateComboWeight(part.comboWeight);
      const err = (w.ok ? null : `Row ${i + 1}: ${w.error}`) ?? validateRowFields(i, part) ?? validateRowKind(i, part, BLANK_TILE, false, d);
      if (err) return NextResponse.json({ error: `${err} (part ${k + 1})` }, { status: 400 });
      derived.push(d);
    }
    partDerived.set(i, derived);
  }
  const easeDerived = new Map<number, (DerivedItemFields | null)[]>();
  for (const [i, list] of easeRows) {
    const derived: (DerivedItemFields | null)[] = [];
    for (const [k, option] of list.entries()) {
      const d = deriveItemFields(option, byName, byId);
      const err = validateRowFields(i, option) ?? validateRowKind(i, option, BLANK_TILE, false, d);
      if (err) return NextResponse.json({ error: `${err} (easier option ${k + 1})` }, { status: 400 });
      derived.push(d);
    }
    easeDerived.set(i, derived);
  }
  /** A row that names its easier options replaces the ones its tile had (an empty list clears them). */
  const writeEasier = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], rowIndex: number, parent: { id: number; position: number }) => {
    const list = easeRows.get(rowIndex);
    if (!list) return;
    await tx.delete(tiles).where(and(eq(tiles.parentTileId, parent.id), isNotNull(tiles.easeLevel)));
    for (const [k, option] of list.entries()) {
      const fields = tileFieldsFromRow(option, true, easeDerived.get(rowIndex)![k]);
      const label = typeof fields.label === 'string' && fields.label ? fields.label : `Easier option ${k + 1}`;
      await tx.insert(tiles).values({ eventId: eId, position: parent.position, label, ...fields, points: 0, parentTileId: parent.id, easeLevel: k + 1 });
    }
  };
  const writeParts = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], rowIndex: number, parent: { id: number; position: number }) => {
    await writeEasier(tx, rowIndex, parent);
    const partRows = comboParts.get(rowIndex);
    if (!partRows) return;
    // Only a combo that scores each piece reads its parts' points (lib/combo ComboRule.pieces).
    const pieces = parseComboRule((rows[rowIndex] as ImportRow).comboRule).pieces === true;
    await tx.delete(tiles).where(and(eq(tiles.parentTileId, parent.id), isNull(tiles.easeLevel)));
    for (const [k, part] of partRows.entries()) {
      const fields = tileFieldsFromRow(part, true, partDerived.get(rowIndex)![k]);
      const label = typeof fields.label === 'string' && fields.label ? fields.label : `Part ${k + 1}`;
      const weight = validateComboWeight(part.comboWeight);
      await tx.insert(tiles).values({ eventId: eId, position: parent.position, label, ...fields, points: pieces && typeof fields.points === 'number' ? fields.points : 0, parentTileId: parent.id, comboWeight: weight.ok ? weight.value : null });
    }
  };

  const maxPos = existingCount > 0 ? eventTiles[existingCount - 1].position : -1;

  let applied = 0;
  let unchanged = 0;
  const saved = await db.transaction(async (tx) => {
    if (replaceMode) {
      // The list can have moved on while the rows were checked. Locked, nothing more can happen to these
      // tiles: a prize needs the lock too. One that got a prize since, or a list that changed, stops it all.
      // clan-scope: ok, the event was proved above; these are only this event's tiles.
      const now = await tx.select({ ...PRIZE_COLUMNS, mission: tiles.mission }).from(tiles).where(eq(tiles.eventId, eId)).for('update');
      const money = prizeTiles(now, await tilesWithCofferMoney(now.map((t) => t.id), tx));
      const going = now.filter((t) => t.parentTileId == null && !t.mission && !money.has(t.id));
      const planned = new Set(replaced.map((t) => t.id));
      if (going.length !== planned.size || going.some((t) => !planned.has(t.id))) return false;
    }
    if (replaced.length > 0) {
      await tx.delete(tiles).where(inArray(tiles.id, replaced.map((t) => t.id)));
      // The ones that stay close up, their parts with them.
      for (const t of eventTiles) await tx.update(tiles).set({ position: t.position }).where(or(eq(tiles.id, t.id), eq(tiles.parentTileId, t.id)));
    }
    for (let i = 0; i < updates; i++) {
      const updateSet = tileFieldsFromRow(rows[i] as ImportRow, !eventStarted, derivedList[i]);
      if (!comboParts.has(i) && !easeRows.has(i) && isNoopUpdate(updateSet, targets[i] as unknown as Record<string, unknown>)) {
        unchanged++;
        continue;
      }
      await tx.update(tiles).set(updateSet).where(eq(tiles.id, targets[i].id));
      // A row that turns a combo into another kind takes its parts with it (pre-start only).
      if (!eventStarted && updateSet.tileType !== undefined && updateSet.tileType !== COMBO_TILE_TYPE) {
        await tx.delete(tiles).where(and(eq(tiles.parentTileId, targets[i].id), isNull(tiles.easeLevel)));
      }
      await writeParts(tx, i, targets[i]);
      applied++;
    }
    for (let j = 0; j < creates; j++) {
      const row = rows[createRowOffset + j] as ImportRow;
      const position = maxPos + 1 + j;
      const fields = tileFieldsFromRow(row, true, derivedList[createRowOffset + j]);
      const label = typeof fields.label === 'string' && fields.label ? fields.label : `Tile ${position + 1}`;
      const [created] = await tx.insert(tiles).values({ eventId: eId, position, label, ...fields }).returning({ id: tiles.id, position: tiles.position });
      await writeParts(tx, createRowOffset + j, created);
    }
    if (creates > 0) {
      // Keep boardSize == tile count so the Leagues/race display helpers stay accurate.
      await tx.update(events).set({ boardSize: existingCount + creates }).where(eq(events.id, eId));
    }
    return true;
  });
  if (!saved) return NextResponse.json({ error: 'Somebody changed this list while you were replacing it, so nothing was saved. Close this, look at the list, then try again.' }, { status: 409 });

  // History: a single summary entry per import (per-tile diffs would flood the timeline on a
  // big sheet). Records who imported and how many tiles were changed / created.
  for (const t of replaced) logTileAudit({ eventId: eId, action: 'deleted', tileId: t.id, tileLabel: t.label, oldValue: snapshotTile(t), actorUserId: editor.userId });
  if (applied > 0 || creates > 0) {
    logTileAudit({
      eventId: eId,
      action: 'imported',
      newValue: { applied, created: creates, unchanged, ignored, total: existingCount + creates },
      actorUserId: editor.userId,
    });
  }

  track('tiles.imported', {
    clanId: event.clanId,
    userId: editor.userId,
    props: { applied, created: creates, xlsx: contentType.includes('multipart/form-data') },
  });

  return NextResponse.json({
    applied,
    unchanged,
    created: creates,
    ignored,
    total: existingCount + creates,
    replaced: replaced.length,
    kept: replaceMode ? eventTiles.filter((t) => !t.mission).length : 0,
  });
}
