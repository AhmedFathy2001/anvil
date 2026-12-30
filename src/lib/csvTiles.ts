// Single documented CSV format for importing/configuring tiles, shared by the event
// create form and the Tiles tab. One source of truth so the format stays reliable for
// open-source users. Header names are matched case-insensitively; column order is free;
// unknown columns are ignored. Row order maps onto tiles by position (row 1 → tile #1).
//
// Columns:
//   label               tile name (required for a meaningful tile; blank → auto "Tile N")
//   description         free-text shown on the tile
//   type                "standard" | "drop" | "kills" | "kill" | "lap" | "pvp" | "gain" | "timed" | "deathless" | "lms" | "value" | "valuetotal" | "diary" | "ca"  (skill tiles use trackedStat/statType instead)
//                       "kills" = N kills of the monsters in targetNpcs (and/or trackedStat), amount in
//                       requiredAmount (or statGoal): saved as a hiscores boss tile when every monster is
//                       on the hiscores, else as a plugin kill tile (lib/killSource). The explicit
//                       shapes still import as they always did — "kill" (plugin) and "standard" +
//                       statType=boss (hiscores); "boss"/"boss kc" and "kill count" are accepted as
//                       those. Exports write the explicit shapes, so a sheet round-trips 1:1.
//   points              integer reward weight (Point Hunt scoring)
//   skillRating         balance audit only — execution difficulty from 0 (routine) to 5 (elite)
//   expectedEffortHours balance audit only — person-hours including setup and failed attempts;
//                       overrides a rough automatic estimate and models bespoke objectives
//   raidMode            balance audit only — exact raid key (e.g. "tombsOfAmascutExpertMode")
//   raidUniqueDenominator balance audit only — personal chance of any unique, expressed as 1-in-N
//   raidCompletionMinutes balance audit only — expected minutes per completion, including wipes
//   raidLevel           optional authoring context (e.g. ToA invocation); the supplied unique
//                       denominator remains authoritative
//   category            grouping tag(s) for the plugin/board filters, comma-separated for
//                       several (e.g. "Inferno, PvM" — quote the cell)
//   optional            true/false — doesn't count toward the total
//   requiredAmount      integer — drop tiles (item count), kill tiles (kill count), lap tiles (laps),
//                       lms tiles (qualifying games), timed Barracuda Trials rank tiles (runs needed),
//                       value tiles (gp threshold one haul must meet; "valuetotal" sums hauls toward it)
//   trackedStat         skill/boss key for a stat-tracked tile (e.g. "mining", "zulrah")
//   statType            "skill" | "boss"
//   statGoal            integer XP/KC goal
//   statBasis           'gain' (default) | 'milestone' — a lifetime total reached during the event
//   targetNpcs          kill tiles — NPC name(s) to count, pipe-separated (e.g. "Cow|Cow calf");
//                       lap tiles — agility course name(s) EXACTLY as the game's lap-counter line
//                       spells them (see AGILITY_COURSES in lib/constants), pipe-separated
//                       (e.g. "Ardougne Rooftop|Prifddinas Agility Course"); Hallowed Sepulchre
//                       targets go here too — "Hallowed Sepulchre" (any floor), "Hallowed
//                       Sepulchre Floor 1".."Floor 5", or "Grand Hallowed Coffin" (full runs);
//                       diary tiles — "<Area> <Tier>" selectors, "Any" wildcards (e.g. "Any Elite|Wilderness Hard");
//                       ca tiles — Combat Achievement task names or "Any <Tier>" wildcards,
//                       pipe-separated ONLY (task names contain commas: "Nylocas, On the Rocks");
//                       pvp tiles — "any" (any player), "team:other" (any rival team member) or "rsn:<name>" bounties
//   timedActivity       timed tiles — activity to time (e.g. "Inferno"), or a Barracuda Trials
//                       course + rank ("Gwenith Glide — Marlin": no time cap, requiredAmount = runs)
//   timeThresholdSeconds timed tiles — completion-time cap in seconds (e.g. 1800 for 30:00);
//                       lms tiles — placement cap instead (1 = win, 3 = top-3)
//   revealAt            scheduled reveal time (Showdown boards — events whose rules use the
//                       'scheduled' reveal policy; see lib/eventRules). ISO or any parseable
//                       date-time, e.g. "2026-08-01 19:00" (stored as UTC ISO). Blank = the
//                       tile stays hidden until a time is set. Ignored on classic events.
//   coopCredit          kill tiles — "per-kill" counts a kill several members were in ONCE
//                       (blank/"per-member" = every member who was there credits it, as before)
//   coopMinMembers      kill tiles — only count a kill with at least this many of your team in it
//                       (e.g. 3 for "raids done with 2+ teammates"); blank = no requirement
//   perKillCap          drop tiles — most credits ONE kill can give (blank = uncapped). "1" counts
//                       rolls rather than items: a kill dropping two tracked items credits once
//   groupMode           collection tiles — how the @Set groups combine: blank/"any" (default) =
//                       satisfy ONE set; "all" = satisfy EVERY set. "all" with "@Set/1" groups is
//                       "one of many from each source" (a unique from each DT2 boss)
//   setsRequired        collection tiles (any-set mode) — how many sets the tile needs; blank = 1.
//                       Sets are counted, so "2" is two different sets OR the same set twice
//   countMode           drop pools — blank/"total" = every drop counts, repeats included;
//                       "distinct" = only DIFFERENT items count ("3 different uniques");
//                       type=clog rows: blank/"slots" = new slots, "complete" = finish the pages/items
//   items               drop tiles — tracked item(s), "Name:count" semicolon-separated;
//                       append "@Set" for set collections ("Dharok's helm:1@Dharok"), and
//                       "@Set/N" when only N of that set are needed ("Eye of the duke:1@Duke/1")
//                       (e.g. "Blood moon helm:1; Blue moon helm:1"). Count is optional (def 1).
//                       Each entry can be a NAME (resolved to an item ID on import — covers
//                       untradeables/pets too), a raw ID ("12651:1"), or "Name#id" to pin an
//                       exact id with a readable label ("Pet zilyana#12651:1"). With a
//                       requiredAmount set it's a simple drop pool (any item counts toward the
//                       total); without one it's a collection (each item needs its own count).
export const TILE_CSV_COLUMNS = [
  'label',
  'description',
  'type',
  'points',
  'skillRating',
  'expectedEffortHours',
  'raidMode',
  'raidUniqueDenominator',
  'raidCompletionMinutes',
  'raidLevel',
  'category',
  'optional',
  'requiredAmount',
  'trackedStat',
  'statType',
  'statGoal',
  'statBasis',
  'targetNpcs',
  'timedActivity',
  'timeThresholdSeconds',
  'revealAt',
  'items',
  'groupMode',
  'perKillCap',
  'coopCredit',
  'coopMinMembers',
  // MISSIONS. A month of daily drops is authored in a spreadsheet or not at all, so the mission
  // flag and what each one pays are columns like everything else. `missionPrizes` and
  // `missionPoints` are pipe-separated BY PLACE — "50m|10m" is 50m to first and 10m to second —
  // because a place is a position in a list, and a list is what a pipe already means here.
  'mission',
  'missionPrizes',
  'missionPoints',
  'missionMaxClaims',
  'missionExpiryHours',
  // Appended, not slotted in beside groupMode: the spreadsheet's dropdowns are pinned to column
  // letters (lib/tileSpreadsheet), and older sheets keep importing by header either way.
  'setsRequired',
  'countMode',
  // A raid or run tile's raids, or any tile's play rules (lib/conditionsCell): "tob trio under 15:30
  // or tob 5 man under 13:45", "doom delve 8 under 7:00", or the stored JSON.
  'conditions',
  // Point Hunt region unlocks (lib/regionUnlocks): the region a tile belongs to, by name
  // ("Kourend", "Anywhere"); blank = worked out from what the tile tracks.
  'region',
] as const;

import { parseComboRule, type ComboRule } from '@/lib/combo';
import { TILE_REGIONS, isTileRegion, tileRegionName } from '@/lib/regionUnlocks';
import { parseCapBy } from '@/lib/tileCaps';
import { parseConditions, type TileConditions } from '@/lib/tileConditions';
import { conditionsCell, readConditionsCell } from '@/lib/conditionsCell';
import type { Tile } from '@/lib/types';
import { missionClaimCap, parseTileMissionRules, type MissionRules } from '@/lib/eventRules';
import { parseGpInput } from '@/lib/adminEventsFormat';
import { SKILLS, SKILL_LABELS, BOSSES, OLD_BOSS_LABELS, canonicalAgilityCourse } from '@/lib/constants';
import { HISCORES_ACTIVITIES } from '@/lib/hiscoresActivities';
import { applyKillTypeAlias } from '@/lib/killSource';
import {
  RAID_EFFORT_MODES,
  isRaidEffortMode,
  parseTileEffortConfig,
  type RaidEffortMode,
  type TileEffortConfig,
} from '@/lib/tileEffortConfig';

export interface TileCsvItem {
  /** Item name to resolve on import. Empty when the entry pinned a raw id with no label. */
  name: string;
  count: number;
  /** Explicit item id ("12651:1" or "Name#12651:1") — bypasses name resolution when set. */
  id?: number;
  /** Set name ("Name:count@Set") — items sharing a set form one group. */
  group?: string;
  /** How many of the set satisfy it ("@Set/2"); absent = all of them. */
  groupRequire?: number;
}

export interface TileCsvRow {
  label?: string;
  description?: string | null;
  tileType?: string;
  requiredAmount?: number | null;
  points?: number | null;
  /** The tile's own tier (a band key). On the object row only: a sheet has no column for it. */
  tier?: string | null;
  effortConfig?: TileEffortConfig | null;
  category?: string | null;
  optional?: boolean;
  trackedStat?: string | null;
  statType?: string | null;
  statGoal?: number | null;
  statBasis?: string | null;
  targetNpcs?: string[] | null;
  timedActivity?: string | null;
  timeThresholdSeconds?: number | null;
  /** Scheduled reveal time (ISO UTC) for Showdown boards; null = stays hidden. */
  revealAt?: string | null;
  items?: TileCsvItem[] | null;
  groupMode?: string | null;
  setsRequired?: number | null;
  countMode?: string | null;
  perKillCap?: number | null;
  coopCredit?: string | null;
  coopMinMembers?: number | null;
  /** Hidden until announced mid-event (tiles.mission). */
  mission?: boolean;
  /** The placement ladder assembled from the mission* columns; null on a normal tile. */
  missionRules?: MissionRules | null;
  /** Kill/counter tiles: per-member cap counters (lib/tileCaps) — set by the tile creator; no column (yet). */
  capBy?: string[] | null;
  /**
   * COMBO rows (lib/combo), tileType 'combo' — set by the tile creator; no spreadsheet column (yet). The
   * rule, and each part as its own row (any kind; parts can't be combos or carry parts).
   */
  comboRule?: ComboRule | null;
  parts?: TileCsvRow[] | null;
  /** A combo PART's weight in a 'mix' combo (null/absent = 1). */
  comboWeight?: number | null;
  /** Raid / kill / drop / log conditions (lib/tileConditions) — set by the tile creator; no column (yet). */
  conditions?: TileConditions | null;
  /**
   * A race tile's EASIER OPTIONS (lib/raceEase), first level first — no spreadsheet column: each is
   * its own row (any kind but a combo). Only a tile race keeps them on import.
   */
  easier?: TileCsvRow[] | null;
  /** Point Hunt region set by hand (lib/regionUnlocks); null = auto. */
  region?: string | null;
  /** Competitive measure (lib/competeRules), e.g. 'most' or 'fastest'; no spreadsheet column (yet). */
  compete?: string | null;
}

// Parse an `items` cell — "Name:count; Name2:count2". Count is optional (defaults to 1) and is
// taken from the LAST colon so item names containing a colon still mostly work. Each entry's
// item part can be a name ("Blood moon helm"), a raw id ("12651"), or "Name#id" ("Pet zilyana#12651").
function parseItemsCell(v: string): TileCsvItem[] {
  return v
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((rawEntry): TileCsvItem | null => {
      // Split a trailing "@Set" off first ("Name:count@Set"), then ":count" (both optional).
      let entry = rawEntry;
      let group: string | undefined;
      let groupRequire: number | undefined;
      const at = entry.lastIndexOf('@');
      if (at > 0) {
        let g = entry.slice(at + 1).trim();
        // "@Set/2" — the set needs any 2 of its items (omitted = all of them). Split before the
        // length check so a long set name isn't measured with its count attached.
        const slash = g.lastIndexOf('/');
        if (slash > 0 && /^\d+$/.test(g.slice(slash + 1).trim())) {
          const n = parseInt(g.slice(slash + 1).trim(), 10);
          if (n >= 1) {
            groupRequire = n;
            g = g.slice(0, slash).trim();
          }
        }
        // Only treat it as a set name when it isn't part of the item name (no digits-only ids follow '@').
        if (g && g.length <= 30 && !g.includes(':')) {
          group = g;
          entry = entry.slice(0, at).trim();
        } else {
          groupRequire = undefined;
        }
      }
      let itemPart = entry;
      let count = 1;
      const ci = entry.lastIndexOf(':');
      if (ci > 0 && /^\d+$/.test(entry.slice(ci + 1).trim())) {
        const n = parseInt(entry.slice(ci + 1).trim(), 10);
        if (n >= 1) {
          count = n;
          itemPart = entry.slice(0, ci).trim();
        }
      }
      // "Name#id" — explicit id with a label.
      const hashed = itemPart.match(/^(.*)#(\d+)$/);
      if (hashed) {
        return { name: hashed[1].trim(), count, id: parseInt(hashed[2], 10), group, groupRequire };
      }
      // Bare numeric — a raw id, no label.
      if (/^\d+$/.test(itemPart)) {
        return { name: '', count, id: parseInt(itemPart, 10), group, groupRequire };
      }
      // Plain name.
      return itemPart ? { name: itemPart, count, group, groupRequire } : null;
    })
    .filter((it): it is TileCsvItem => it != null && (it.name.length > 0 || it.id != null));
}

// Minimal RFC-4180-ish CSV parser: handles quoted fields, embedded commas/newlines, and "" escapes.
function parseCsvGrid(text: string): string[][] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

function toBool(v: string): boolean {
  const s = v.trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'y';
}

function toIntOrNull(v: string): number | null {
  const s = v.trim();
  if (s === '') return null;
  const n = parseInt(s.replace(/[, ]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
}

// Forgiving number: accepts thousands separators/underscores and k/m/b suffixes so a human can
// type "10m", "1.5k", "2,000,000" or "2b" instead of a bare integer. Used for the big-number
// columns (XP goals, item/kill counts).
function toNumberLoose(v: string): number | null {
  const s = v.trim().toLowerCase().replace(/[,_ ]/g, '');
  if (s === '') return null;
  const m = s.match(/^(\d*\.?\d+)([kmb])?$/);
  if (m) {
    const mult = m[2] === 'b' ? 1e9 : m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
    const n = Math.round(parseFloat(m[1]) * mult);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Same human-friendly syntax as toNumberLoose, but preserves decimals for rates and durations. */
function toDecimalLoose(v: string): number | null {
  const s = v.trim().toLowerCase().replace(/[,_ ]/g, '');
  if (s === '') return null;
  const m = s.match(/^(\d*\.?\d+)([kmb])?$/);
  if (!m) return null;
  const mult = m[2] === 'b' ? 1e9 : m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
  const n = parseFloat(m[1]) * mult;
  return Number.isFinite(n) ? n : null;
}

// Forgiving duration → seconds. Accepts "mm:ss" / "hh:mm:ss", bare seconds ("1800"), or a
// unit suffix ("30m", "30 min", "90s", "1h"). So the tricky "timeThresholdSeconds" column stops
// forcing people to pre-convert minutes to seconds in their head.
function toSecondsLoose(v: string): number | null {
  const s = v.trim().toLowerCase().replace(/[,_]/g, '');
  if (s === '') return null;
  if (s.includes(':')) {
    const parts = s.split(':').map((p) => parseInt(p.trim(), 10));
    if (parts.some((n) => !Number.isFinite(n))) return null;
    return parts.reduce((acc, p) => acc * 60 + p, 0);
  }
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|m|min|mins|s|sec|secs)?$/);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = m[2] ?? '';
  if (unit.startsWith('h')) return Math.round(val * 3600);
  if (unit === 'm' || unit.startsWith('min')) return Math.round(val * 60);
  return Math.round(val); // 's'/'sec'/none → seconds
}

// Forgiving date-time → ISO UTC. Accepts ISO or anything Date.parse understands ("2026-08-01
// 19:00" is treated as the uploader's local time, same as typing it in the tile editor).
// Unparseable → null (the importer surfaces nothing; the tile just stays unscheduled).
function toIsoOrNull(v: string): string | null {
  const s = v.trim();
  if (s === '') return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// Resolve a tracked-stat cell to its stored key + inferred type, accepting either the bare key
// ("mining", "zulrah") or the human label ("Mining", "Zulrah"). Returns null when it matches
// nothing, in which case the raw value is kept for back-compat.
function normalizeTrackedStat(raw: string): { key: string; type: 'skill' | 'boss' } | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  for (const k of SKILLS) {
    if (k.toLowerCase() === s || (SKILL_LABELS[k] || '').toLowerCase() === s) return { key: k, type: 'skill' };
  }
  for (const b of BOSSES) {
    if (b.key.toLowerCase() === s || b.label.toLowerCase() === s) return { key: b.key, type: 'boss' };
  }
  for (const [name, key] of Object.entries(OLD_BOSS_LABELS)) if (name.toLowerCase() === s) return { key, type: 'boss' };
  // Non-boss hiscores counters (clue tiers, GOTR, Bounty Hunter, …) count as 'boss' type: they're
  // score counters, read the same way, and share the tile's KC semantics. Aliases are accepted here
  // because a spreadsheet row is hand-typed — "gotr" should work as well as "riftsClosed".
  for (const a of HISCORES_ACTIVITIES) {
    if (a.key.toLowerCase() === s || a.label.toLowerCase() === s) return { key: a.key, type: 'boss' };
    if (a.aliases?.some((alias) => alias.toLowerCase() === s)) return { key: a.key, type: 'boss' };
  }
  return null;
}

/** Accept the stored raid key or the label shown in the tile editor. */
function normalizeRaidEffortMode(raw: string): RaidEffortMode | null {
  const value = raw.trim();
  if (isRaidEffortMode(value)) return value;
  const normalized = value.toLowerCase();
  return RAID_EFFORT_MODES.find((mode) => mode.label.toLowerCase() === normalized)?.key ?? null;
}

export interface ParsedTileCsv {
  rows: TileCsvRow[];
  /** Per-row label, auto-filled as "Tile N" when blank. Length === rows.length. */
  labels: string[];
  error?: string;
}

/** Parse a tile CSV (with a header row) into typed rows + labels. */
export function parseTileCsv(text: string): ParsedTileCsv {
  return parseTileGrid(parseCsvGrid(text));
}

/**
 * Parse a raw cell grid (header row + data rows) into typed rows + labels. The grid comes from
 * either CSV text (parseTileCsv) or the Tiles sheet of an uploaded .xlsx workbook (server-side
 * parseTileWorkbook), so both upload paths behave identically.
 */
export function parseTileGrid(grid: string[][]): ParsedTileCsv {
  if (grid.length < 2) {
    return { rows: [], labels: [], error: 'The sheet needs a header row and at least one data row.' };
  }
  const header = grid[0].map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name.toLowerCase());
  const col = {
    label: idx('label'),
    description: idx('description'),
    type: idx('type'),
    points: idx('points'),
    skillRating: idx('skillrating'),
    expectedEffortHours: idx('expectedefforthours'),
    raidMode: idx('raidmode'),
    raidUniqueDenominator: idx('raiduniquedenominator'),
    raidCompletionMinutes: idx('raidcompletionminutes'),
    raidLevel: idx('raidlevel'),
    category: idx('category'),
    optional: idx('optional'),
    requiredAmount: idx('requiredamount'),
    trackedStat: idx('trackedstat'),
    statType: idx('stattype'),
    statGoal: idx('statgoal'),
    statBasis: idx('statbasis'),
    targetNpcs: idx('targetnpcs'),
    timedActivity: idx('timedactivity'),
    timeThresholdSeconds: idx('timethresholdseconds'),
    revealAt: idx('revealat'),
    items: idx('items'),
    groupMode: idx('groupmode'),
    perKillCap: idx('perkillcap'),
    coopCredit: idx('coopcredit'),
    coopMinMembers: idx('coopminmembers'),
    mission: idx('mission'),
    missionPrizes: idx('missionprizes'),
    missionPoints: idx('missionpoints'),
    missionMaxClaims: idx('missionmaxclaims'),
    missionExpiryHours: idx('missionexpiryhours'),
    setsRequired: idx('setsrequired'),
    countMode: idx('countmode'),
    conditions: idx('conditions'),
    region: idx('region'),
  };
  if (col.label === -1 && col.description === -1 && col.points === -1) {
    return {
      rows: [],
      labels: [],
      error: 'No recognized columns found. Expected a header like: ' + TILE_CSV_COLUMNS.join(', '),
    };
  }
  const get = (cells: string[], i: number) => (i >= 0 && i < cells.length ? cells[i] : '');
  const rows: TileCsvRow[] = [];
  const labels: string[] = [];
  const cellErrors: string[] = [];
  grid.slice(1).forEach((cells, i) => {
    const row: TileCsvRow = {};
    if (col.label >= 0) row.label = get(cells, col.label).trim();
    if (col.description >= 0) row.description = get(cells, col.description).trim() || null;
    if (col.type >= 0) row.tileType = get(cells, col.type).trim().toLowerCase() || undefined;
    if (col.points >= 0) row.points = toIntOrNull(get(cells, col.points));
    const skillRaw = get(cells, col.skillRating).trim();
    const expectedHoursRaw = get(cells, col.expectedEffortHours).trim();
    const raidModeRaw = get(cells, col.raidMode).trim();
    const uniqueRaw = get(cells, col.raidUniqueDenominator).trim();
    const completionRaw = get(cells, col.raidCompletionMinutes).trim();
    const raidLevelRaw = get(cells, col.raidLevel).trim();
    const skillRating = col.skillRating >= 0 ? toDecimalLoose(skillRaw) : null;
    const expectedHours = col.expectedEffortHours >= 0 ? toDecimalLoose(expectedHoursRaw) : null;
    const raidMode = col.raidMode >= 0 ? normalizeRaidEffortMode(raidModeRaw) : null;
    const uniqueDenominator = col.raidUniqueDenominator >= 0 ? toDecimalLoose(uniqueRaw) : null;
    const completionMinutes = col.raidCompletionMinutes >= 0 ? toDecimalLoose(completionRaw) : null;
    const raidLevel = col.raidLevel >= 0 ? toDecimalLoose(raidLevelRaw) : null;
    const hasRaidFields = !!(raidModeRaw || uniqueRaw || completionRaw || raidLevelRaw);
    if (skillRaw || expectedHoursRaw || hasRaidFields) {
      row.effortConfig = {
        ...(skillRaw ? { skillRating: skillRating ?? Number.NaN } : {}),
        ...(expectedHoursRaw ? { expectedHours: expectedHours ?? Number.NaN } : {}),
        ...(hasRaidFields ? {
          raid: {
            // Preserve an invalid/missing authored key for the import route's strict validation.
            mode: (raidMode ?? raidModeRaw) as RaidEffortMode,
            ...(uniqueRaw ? { uniqueDenominator: uniqueDenominator ?? Number.NaN } : {}),
            ...(completionRaw ? { completionMinutes: completionMinutes ?? Number.NaN } : {}),
            ...(raidLevelRaw ? { raidLevel: raidLevel ?? Number.NaN } : {}),
          },
        } : {}),
      };
    } else if (
      col.skillRating >= 0 || col.expectedEffortHours >= 0 || col.raidMode >= 0 || col.raidUniqueDenominator >= 0 ||
      col.raidCompletionMinutes >= 0 || col.raidLevel >= 0
    ) {
      // Explicit blank calibration columns clear a previous per-tile override on re-import.
      row.effortConfig = null;
    }
    if (col.category >= 0) row.category = get(cells, col.category).trim() || null;
    if (col.optional >= 0) row.optional = toBool(get(cells, col.optional));
    if (col.requiredAmount >= 0) row.requiredAmount = toNumberLoose(get(cells, col.requiredAmount));
    if (col.statType >= 0) row.statType = get(cells, col.statType).trim() || null;
    if (col.trackedStat >= 0) {
      const rawStat = get(cells, col.trackedStat).trim();
      const resolved = rawStat ? normalizeTrackedStat(rawStat) : null;
      // Accept "Mining"/"Zulrah" labels, not just bare keys; infer skill-vs-boss when the
      // statType column was left blank.
      row.trackedStat = resolved ? resolved.key : rawStat || null;
      if (resolved && !row.statType) row.statType = resolved.type;
    }
    // "boss" / "kill count" and friends → the stored shape they mean. After statType is read, so an
    // alias's implied statType isn't overwritten by a blank cell. "kills" stays for resolveKillsRow,
    // which needs to know whether the target tile's source is frozen.
    if (row.tileType !== undefined) applyKillTypeAlias(row);
    if (col.statGoal >= 0) row.statGoal = toNumberLoose(get(cells, col.statGoal));
    // Anything but the explicit opt-in is a gain tile, so a stray value can't silently re-interpret
    // a board's scoring on import.
    if (col.statBasis >= 0) {
      row.statBasis = get(cells, col.statBasis).trim().toLowerCase() === 'milestone' ? 'milestone' : 'gain';
    }
    if (col.targetNpcs >= 0) {
      // Comma or pipe separated within the cell (comma works when the cell is quoted). CA rows
      // split on pipes ONLY — task names legitimately contain commas ("Nylocas, On the Rocks").
      const sep = row.tileType === 'ca' ? '|' : /[|,]/;
      let names = get(cells, col.targetNpcs).split(sep).map((s) => s.trim()).filter(Boolean);
      // Lap tiles match the game's counter name verbatim, so snap near-misses ("Ardougne Rooftop
      // Course", "gnome stronghold") onto the real string rather than importing a dead tile.
      if (row.tileType === 'lap') names = names.map(canonicalAgilityCourse);
      row.targetNpcs = names.length > 0 ? names : null;
    }
    if (col.timedActivity >= 0) row.timedActivity = get(cells, col.timedActivity).trim() || null;
    if (col.timeThresholdSeconds >= 0) row.timeThresholdSeconds = toSecondsLoose(get(cells, col.timeThresholdSeconds));
    if (col.revealAt >= 0) row.revealAt = toIsoOrNull(get(cells, col.revealAt));
    if (col.items >= 0) {
      const parsedItems = parseItemsCell(get(cells, col.items));
      row.items = parsedItems.length > 0 ? parsedItems : null;
    }
    if (col.groupMode >= 0) {
      // Only 'all' means anything; everything else (including blank) is the default any-one-set.
      row.groupMode = get(cells, col.groupMode).trim().toLowerCase() === 'all' ? 'all' : null;
    }
    if (col.setsRequired >= 0) {
      const n = toNumberLoose(get(cells, col.setsRequired));
      row.setsRequired = n != null && n >= 2 ? Math.floor(n) : null;
    }
    if (col.region >= 0) {
      // A name or a key ("Kourend", "kourend", "Anywhere"); blank or unknown = auto.
      const v = get(cells, col.region).trim().toLowerCase();
      const hit = TILE_REGIONS.find((r) => r === v || tileRegionName(r).toLowerCase() === v);
      row.region = hit ?? null;
    }
    if (col.countMode >= 0) {
      const mode = get(cells, col.countMode).trim().toLowerCase();
      // 'complete' / 'slots' belong to collection-log rows (lib/clogTiles); everything else is a pool.
      row.countMode = mode === 'distinct' ? 'distinct' : mode === 'complete' || mode === 'slots' ? mode : null;
    }
    if (col.perKillCap >= 0) {
      const cap = toNumberLoose(get(cells, col.perKillCap));
      row.perKillCap = cap != null && cap >= 1 ? cap : null;
    }
    if (col.coopCredit >= 0) {
      // Only 'per-kill' means anything; blank/anything else is the historical per-member counting.
      row.coopCredit = get(cells, col.coopCredit).trim().toLowerCase() === 'per-kill' ? 'per-kill' : null;
    }
    if (col.coopMinMembers >= 0) {
      const min = toNumberLoose(get(cells, col.coopMinMembers));
      row.coopMinMembers = min != null && min >= 2 ? min : null;
    }
    if (col.mission >= 0) row.mission = toBool(get(cells, col.mission));
    // The ladder is assembled from three cells that are all lists by place, so a row saying
    // "50m|10m" with no points column still means what it looks like: money for the top two,
    // ordinary tile points for everybody.
    const prizeCell = col.missionPrizes >= 0 ? get(cells, col.missionPrizes) : '';
    const pointsCell = col.missionPoints >= 0 ? get(cells, col.missionPoints) : '';
    const maxClaims = col.missionMaxClaims >= 0 ? toNumberLoose(get(cells, col.missionMaxClaims)) : null;
    const expiry = col.missionExpiryHours >= 0 ? toNumberLoose(get(cells, col.missionExpiryHours)) : null;
    if (prizeCell.trim() || pointsCell.trim() || maxClaims != null || expiry != null) {
      // A prize column on a row nobody flagged is a mission the author forgot to tick, not a normal
      // tile that pays gp — there is no such thing.
      if (prizeCell.trim() || pointsCell.trim()) row.mission = true;
      row.missionRules = missionRulesFromCells({ prizeCell, pointsCell, maxClaims, expiry });
    }
    if (col.conditions >= 0) {
      // A sheet with the column says what every row's conditions are: blank clears them, as a
      // download writes every tile's (so a re-upload changes nothing). No column leaves them be.
      const read = readConditionsCell(get(cells, col.conditions));
      if (!read.ok) {
        cellErrors.push(`Row ${i + 1} conditions: ${read.error}`);
      } else {
        row.conditions = read.conditions;
        // Raids named and no kind given: it is a raid tile, and "5 cox cm" says the clears.
        if (read.conditions?.raids?.length && (!row.tileType || row.tileType === 'standard')) row.tileType = 'raid';
        if (row.tileType === 'raid' && row.requiredAmount == null) row.requiredAmount = read.clears ?? 1;
      }
    }
    rows.push(row);
    labels.push(row.label && row.label.length > 0 ? row.label : `Tile ${i + 1}`);
  });
  if (cellErrors.length) return { rows: [], labels: [], error: cellErrors.join('\n') };
  return { rows, labels };
}


// ---------------------------------------------------------------------------
// Missions in a spreadsheet
// ---------------------------------------------------------------------------

/**
 * Build a mission's rules from the by-place cells.
 *
 * "50m|10m" + "0|200" reads as: first takes 50m and no points, second takes 10m and 200 points,
 * everyone after them scores the tile normally. A blank entry in either list means "the default" —
 * no money, or the tile's own value — so a sparse row stays legible instead of needing zeroes.
 *
 * `unfundedPoints` is deliberately not a column. It is left null, which means the tile's own value:
 * a place whose prize the coffer cannot cover falls back to scoring normally, which is what a clan
 * running out of gp mid-month actually wants and what they would have typed anyway.
 */
function missionRulesFromCells(args: {
  prizeCell: string;
  pointsCell: string;
  maxClaims: number | null;
  expiry: number | null;
}): MissionRules | null {
  const gp = splitByPlace(args.prizeCell).map((v) => (v ? (parseGpInput(v) ?? 0) : 0));
  const pts = splitByPlace(args.pointsCell).map((v) => (v === '' ? null : toIntOrNull(v)));
  const count = Math.max(gp.length, pts.length);
  const places = Array.from({ length: count }, (_, i) => ({
    points: pts[i] ?? null,
    gp: gp[i] ?? 0,
    unfundedPoints: null,
  }));
  const maxClaims = args.maxClaims != null && args.maxClaims >= 1 ? Math.floor(args.maxClaims) : null;
  const reward = places.length > 0 || maxClaims != null ? { places, restPoints: null, maxClaims } : null;
  const expiryHours = args.expiry != null && args.expiry >= 1 ? Math.floor(args.expiry) : null;
  if (!reward && expiryHours == null) return null;
  // Multipliers are stamped by the schedule when a mission drops, never authored in a sheet.
  return { lockout: false, firstBonus: 0, decay: null, expiryHours, reward, multiplier: 1, prizeMultiplier: 1, showLocked: false };
}

/** Split a by-place cell on pipes, keeping empty slots so position still means the place. */
function splitByPlace(cell: string): string[] {
  const trimmed = cell.trim();
  if (!trimmed) return [];
  return trimmed.split('|').map((s) => s.trim());
}

function missionPrizesCell(t: Tile): string {
  const places = parseTileMissionRules(t.rules).reward?.places ?? [];
  if (!places.some((p) => p.gp > 0)) return '';
  return places.map((p) => (p.gp > 0 ? String(p.gp) : '')).join('|');
}

function missionPointsCell(t: Tile): string {
  const places = parseTileMissionRules(t.rules).reward?.places ?? [];
  if (!places.some((p) => p.points != null)) return '';
  return places.map((p) => (p.points == null ? '' : String(p.points))).join('|');
}

function missionMaxClaimsCell(t: Tile): string {
  const cap = missionClaimCap(parseTileMissionRules(t.rules));
  return cap == null ? '' : String(cap);
}

function missionExpiryCell(t: Tile): string {
  const hours = parseTileMissionRules(t.rules).expiryHours;
  return hours == null ? '' : String(hours);
}

// ---------------------------------------------------------------------------
// Serialization (tiles → CSV cell values)
// ---------------------------------------------------------------------------

/** A JSON string-array column ("[\"Cow\",\"Cow calf\"]") → pipe-joined "Cow|Cow calf". */
function jsonNamesToPipes(v: string | null | undefined): string {
  if (!v) return '';
  try {
    const arr = JSON.parse(v) as string[];
    return Array.isArray(arr) ? arr.join('|') : '';
  } catch {
    return '';
  }
}

/** Parse a tile's collection config, or null when it isn't a collection tile. */
function parsedItemRequirements(t: Tile): { itemId: number; name: string; requiredAmount: number; group?: string | null; groupRequire?: number | null }[] | null {
  if (!t.itemRequirements) return null;
  try {
    const reqs = JSON.parse(t.itemRequirements) as { itemId: number; name: string; requiredAmount: number; group?: string | null; groupRequire?: number | null }[];
    return Array.isArray(reqs) && reqs.length ? reqs : null;
  } catch {
    return null;
  }
}

/**
 * Build the `items` cell for a tile. Lossless round-trip: collection items emit
 * "Name#id:count" (the id pins it even if the name is an untradeable the importer can't
 * resolve); simple-drop pools emit bare ids.
 */
function tileItemsCell(t: Tile): string {
  const reqs = parsedItemRequirements(t);
  if (reqs) {
    return reqs
      .map((r) => {
        const labelled = r.name && !/^Item #\d+$/.test(r.name) ? `${r.name}#${r.itemId}` : `${r.itemId}`;
        const set = r.group?.trim()
          ? `@${r.group.trim()}${r.groupRequire && r.groupRequire > 0 ? `/${r.groupRequire}` : ''}`
          : '';
        return `${labelled}:${r.requiredAmount}${set}`;
      })
      .join('; ');
  }
  if (t.trackedItemIds) {
    try {
      const ids = JSON.parse(t.trackedItemIds) as number[];
      if (Array.isArray(ids) && ids.length) return ids.map(String).join('; ');
    } catch {
      /* ignore malformed JSON */
    }
  }
  return '';
}

/**
 * Serialize a tile to raw cell values in TILE_CSV_COLUMNS order (NOT CSV-escaped — callers
 * emitting CSV must quote cells with commas/quotes/newlines themselves; the .xlsx generator
 * uses the raw values directly). Shared by the client "Download template CSV" and the
 * server-side spreadsheet generator so a round-trip preserves kill/timed/collection config.
 */
/**
 * A tile as a canonical TileCsvRow — the object form of {@link tileToCsvCells}, keyed by column.
 * This is the shape the task library stores and the importer consumes, so anything that captures a
 * tile for reuse (library harvest, seed-pack export, the library's own editor) goes through here
 * rather than hand-rolling the mapping and drifting from the CSV contract.
 */
/**
 * A board tile as a TileCsvRow — the typed shape the importer, the task library and the board library
 * all consume (`tileType`, an `items` array, numbers as numbers).
 *
 * Built by writing the tile's spreadsheet cells and reading them back through the same parser an
 * uploaded sheet goes through, so the two can never disagree. It used to copy the raw CELLS into the
 * object instead — `type: "drop"`, `items: "Rune boots#4131:1"`, `points: "15"` — which the importer
 * doesn't read: a tile added to the library from a board, or shared to the board library, came back
 * as a Standard tile that tracks nothing.
 */
export function tileToCsvRow(t: Tile): TileCsvRow {
  const parsed = parseTileGrid([[...TILE_CSV_COLUMNS], tileToCsvCells(t)]).rows[0] ?? {};
  const row = { ...parsed } as Record<string, unknown>;
  // Defaults and blanks dropped, so a stored row stays readable (and diffable) as a seed pack.
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined || v === '' || v === false || (k === 'statBasis' && v === 'gain')) delete row[k];
  }
  const effort = parseTileEffortConfig(t.effortConfig);
  if (effort) row.effortConfig = effort;
  if (t.tier) row.tier = t.tier;
  // Capped counters and combos (lib/tileCaps, lib/combo) have no spreadsheet column; the object row
  // carries them so the library and the importer round-trip them whole — a combo with its parts.
  const caps = parseCapBy(t.capBy);
  if (caps.length > 0) row.capBy = caps;
  // Conditions (lib/tileConditions) have no column either; a raid tile is nothing without them.
  const conditions = parseConditions(t.conditions);
  if (conditions) row.conditions = conditions;
  if (t.tileType === 'combo') {
    const rule = parseComboRule(t.comboRule);
    const pieces = rule.pieces === true;
    row.comboRule = rule;
    if (t.parts?.length) {
      row.parts = t.parts.map((p) => {
        const part = tileToCsvRow(p) as Record<string, unknown>;
        // Read only when the combo scores each piece.
        if (pieces) part.points = p.points ?? 0;
        else delete part.points;
        if (p.comboWeight != null) part.comboWeight = p.comboWeight;
        return part;
      });
    }
  }
  // A race tile's easier options (lib/raceEase) ride the object row the same way.
  if (t.easier?.length) {
    row.easier = t.easier.map((o) => {
      const option = tileToCsvRow(o) as Record<string, unknown>;
      delete option.points;
      delete option.easier;
      return option;
    });
  }
  return row as TileCsvRow;
}

export function tileToCsvCells(t: Tile): string[] {
  // Collection tiles must NOT emit their stored requiredAmount: it's the derived completion
  // total (recomputed from the items on import), and "items + requiredAmount" is the documented
  // pool syntax — emitting it would silently flip the collection into a pool on re-upload.
  const isCollection = parsedItemRequirements(t) != null;
  const effort = parseTileEffortConfig(t.effortConfig);
  return [
    t.label ?? '',
    t.description ?? '',
    t.tileType ?? 'standard',
    String(t.points ?? 1),
    effort?.skillRating != null ? String(effort.skillRating) : '',
    effort?.expectedHours != null ? String(effort.expectedHours) : '',
    effort?.raid?.mode ?? '',
    effort?.raid?.uniqueDenominator != null ? String(effort.raid.uniqueDenominator) : '',
    effort?.raid?.completionMinutes != null ? String(effort.raid.completionMinutes) : '',
    effort?.raid?.raidLevel != null ? String(effort.raid.raidLevel) : '',
    t.category ?? '',
    t.optional ? 'true' : 'false',
    !isCollection && t.requiredAmount != null ? String(t.requiredAmount) : '',
    t.trackedStat ?? '',
    t.statType ?? '',
    t.statGoal != null ? String(t.statGoal) : '',
    // Only emitted when it's not the default, so an ordinary board's sheet is unchanged.
    t.statBasis === 'milestone' ? 'milestone' : '',
    jsonNamesToPipes(t.targetNpcs),
    t.timedActivity ?? '',
    t.timeThresholdSeconds != null ? String(t.timeThresholdSeconds) : '',
    t.revealAt ?? '',
    tileItemsCell(t),
    // Only emitted when it's not the default, so an ordinary collection's sheet stays as it was.
    t.groupMode === 'all' ? 'all' : '',
    t.perKillCap != null ? String(t.perKillCap) : '',
    t.coopCredit === 'per-kill' ? 'per-kill' : '',
    t.coopMinMembers != null ? String(t.coopMinMembers) : '',
    t.mission ? 'true' : '',
    missionPrizesCell(t),
    missionPointsCell(t),
    missionMaxClaimsCell(t),
    missionExpiryCell(t),
    t.setsRequired != null && t.setsRequired > 1 ? String(t.setsRequired) : '',
    t.countMode === 'distinct' || t.countMode === 'complete' ? t.countMode : '',
    conditionsCell(parseConditions(t.conditions)),
    t.region && isTileRegion(t.region) ? tileRegionName(t.region) : '',
  ];
}

// ── Writing the template CSV ─────────────────────────────────────────────────────────────────────

/** One CSV field, quoted when it holds a comma, a quote or a line break. */
export function csvField(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Worked examples for an empty board's template, keyed by column NAME so they cannot drift out of
 * step with TILE_CSV_COLUMNS (they once were positional and slid into the wrong columns when the
 * effort columns were added): skill and boss by name, "10m" numbers, "30:00" times, items by name.
 */
const TEMPLATE_EXAMPLES: Record<string, string>[] = [
  { label: '10M Mining XP', type: 'standard', points: '10', category: 'Skilling', statType: 'skill', trackedStat: 'Mining', statGoal: '10m' },
  { label: '50 Zulrah KC', type: 'standard', points: '8', category: 'Zulrah', statType: 'boss', trackedStat: 'Zulrah', statGoal: '50' },
  { label: 'Any Bandos unique', type: 'drop', points: '15', category: 'GWD', requiredAmount: '1', items: 'Bandos chestplate; Bandos tassets; Bandos boots' },
  { label: 'Kill 100 cows', type: 'kill', points: '3', category: 'Skilling', requiredAmount: '100', targetNpcs: 'Cow, Cow calf' },
  { label: 'Sub-30 Inferno', type: 'timed', points: '50', category: 'Inferno', timedActivity: 'Inferno', timeThresholdSeconds: '30:00' },
  { label: 'Fast ToB', type: 'raid', points: '30', category: 'Raids', requiredAmount: '1', conditions: 'tob trio under 15:30 or tob 5 man under 13:45' },
];

/** The example rows as cells, in TILE_CSV_COLUMNS order. */
export function templateExampleCells(): string[][] {
  return TEMPLATE_EXAMPLES.map((ex) => TILE_CSV_COLUMNS.map((c) => ex[c] ?? ''));
}

/**
 * The text of the template CSV: the header, then the board's tiles (so a round trip edits in place),
 * or the worked examples when the board is empty. `hasExamples` tells the caller to say so.
 */
export function tilesToCsvText(tiles: Tile[]): { text: string; hasExamples: boolean } {
  const rows = tiles.length > 0 ? tiles.map((t) => tileToCsvCells(t)) : templateExampleCells();
  const lines = [TILE_CSV_COLUMNS.join(','), ...rows.map((cells) => cells.map(csvField).join(','))];
  return { text: lines.join('\n'), hasExamples: tiles.length === 0 };
}
