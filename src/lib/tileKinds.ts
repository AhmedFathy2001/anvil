import { activityFor } from '@/lib/hiscoresActivities';
import { isLevelStat, levelKeySkill } from '@/lib/statLevels';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { AGILITY_COURSES, BOSSES, SEPULCHRE_TARGETS, SKILL_LABELS, lapUnitNoun } from './constants';
import { conditionsSentence, parseConditions, isRunId } from '@/lib/tileConditions';

// Structural subset of a tile row that the kind/target helpers need — board clients keep
// their own narrowed Tile interfaces, so we type against the shape, not the shared Tile.
export interface TileKindLike {
  tileType?: string | null;
  trackedStat?: string | null;
  statType?: string | null;
  itemRequirements?: string | null;
  // Lap tiles only: the courses / Sepulchre floors, which decide the tile's countable noun.
  targetNpcs?: string | string[] | null;
  /** JSON tile conditions (lib/tileConditions): a raid tile whose picks are all runs is a run tile. */
  conditions?: string | null;
}

// The stored tile types, so a catalog of kinds can be read off tileKindLabel instead of retyped
// (lib/featureRegistry). A tile with no type is 'Standard'; a tracked-stat tile is 'Kills' or 'XP'.
export const TILE_TYPES = ['drop', 'kill', 'lap', 'pvp', 'gain', 'timed', 'deathless', 'raid', 'lms', 'value', 'valuetotal', 'diary', 'ca', 'clog'] as const;

// Human label for a tile's tracking kind — mirrors the kind picker in TileTrackingConfig.
// Collection is a drop tile that carries per-item requirements (deriveKind does the same).
export function tileKindLabel(tile: TileKindLike): string {
  switch (tile.tileType) {
    case 'drop':
      return tile.itemRequirements ? 'Collection' : 'Drop';
    // One "Kills" kind in authoring, whichever engine counts it (lib/killSource): the plugin here,
    // the hiscores on a boss stat tile below.
    case 'kill':
      return 'Kills';
    case 'lap':
      return lapUnitNoun(parseJsonArray<string>(tile.targetNpcs)) === 'lap'
        ? 'Agility laps' : 'Hallowed Sepulchre';
    case 'pvp':
      return 'PvP kill';
    case 'gain':
      return 'Item gain';
    case 'timed':
      return 'Timed clear';
    case 'deathless':
      return 'Deathless raid';
    case 'raid':
      return isRunTile(tile) ? 'Runs' : 'Raid';
    case 'lms':
      return 'LMS placement';
    case 'value':
      return 'Loot value';
    case 'valuetotal':
      return 'Loot value (total)';
    case 'diary':
      return 'Diary';
    case 'ca':
      return 'Combat task';
    case 'clog':
      return 'Collection log';
    default:
      return tile.trackedStat ? (tile.statType === 'boss' ? 'Kills' : 'XP') : 'Standard';
  }
}

// The countable unit for a tile — so a submission/aggregate reads with the right noun: a 500-kill
// tile is "500 kills", not "500 drops". Value tiles are handled by formatTileAmount (gp, not a count).
export function tileCountNoun(tile: TileKindLike): string {
  switch (tile.tileType) {
    case 'kill':
    case 'pvp':
      return 'kill';
    // Agility tiles count laps on a course but FLOORS (or full runs) in the Sepulchre, so the
    // noun comes off the targets rather than the kind. targetNpcs may arrive parsed or raw.
    case 'lap':
      return lapUnitNoun(parseJsonArray<string>(tile.targetNpcs));
    case 'diary':
    case 'ca':
      return 'completion';
    case 'gain':
      return 'item';
    // Deathless raids and timed clears (a Barracuda Trials rank tile counts runs toward its goal).
    case 'deathless':
    case 'timed':
      return 'run';
    // A raid tile (lib/tileConditions) counts clears that met its bars.
    case 'raid':
      return isRunTile(tile) ? 'run' : 'clear';
    case 'lms':
      return 'game';
    // Collection-log tiles credit one new slot per row (lib/clogTiles).
    case 'clog':
      return 'slot';
    default:
      return 'drop';
  }
}

// Human-readable amount for a tile: value tiles are gp; everything else a pluralised count noun.
// "500 kills", "3 drops", "50,000,000 gp". Use everywhere a raw submission amount would otherwise
// render as a bare "x500" (which reads as drops regardless of the tile's real kind).
export function formatTileAmount(tile: TileKindLike, amount: number): string {
  if (tile.tileType === 'value' || tile.tileType === 'valuetotal') {
    return `${amount.toLocaleString()} gp`;
  }
  const noun = tileCountNoun(tile);
  return `${amount.toLocaleString()} ${noun}${amount === 1 ? '' : 's'}`;
}

// A member's amount on a tile, stat-aware: XP / KC for hiscores tiles, else the usual count/gp.
export function formatContributionAmount(c: {
  tileType?: string | null;
  statType?: string | null;
  amount: number;
}): string {
  if (c.statType === 'skill') return `${c.amount.toLocaleString()} XP`;
  if (c.statType === 'boss') return `${c.amount.toLocaleString()} KC`;
  return formatTileAmount({ tileType: c.tileType }, c.amount);
}

// A stat tile's trackedStat can hold SEVERAL hiscores keys, comma-separated ("chambersOfXeric,
// chambersOfXericChallengeMode" — CoX + CM count together). Single-key tiles are the common
// case and pass through unchanged. Gains for a composite tile are the SUM across its keys.
export function statKeys(trackedStat: string | null | undefined): string[] {
  return (trackedStat ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Human labels for a (possibly composite) trackedStat — "CoX + CoX: CM" instead of raw keys.
export function statLabel(trackedStat: string | null | undefined, statType?: string | null): string {
  return statKeys(trackedStat)
    .map((key) =>
      statType === 'boss'
        ? BOSSES.find((b) => b.key === key)?.label ?? activityFor(key)?.label ?? key
        : levelKeySkill(key)
          ? levelKeySkill(key) === 'overall' ? 'Total level' : `${SKILL_LABELS[levelKeySkill(key)!] ?? levelKeySkill(key)} level`
          : SKILL_LABELS[key] ?? key,
    )
    .join(' + ');
}

/** The unit a stat tile's numbers are in: KC for a boss, nothing for a level goal ("1,500 Total level"), XP else. */
export function statUnit(trackedStat: string | null | undefined, statType?: string | null): string {
  if (statType === 'boss' || statType === 'kc') return 'KC';
  return isLevelStat(trackedStat) ? '' : 'XP';
}

// ─── The admin-side reading of a kind ────────────────────────────────────────────────────────
// tileKindLabel above answers "what kind is this" for members. Authoring needs three more things
// about the same kind — the badge it wears, the sentence describing what it credits, and the key
// the kind filter narrows by — and every authoring surface needs the same answers. They lived
// inside TilesClient, which meant a second view of the same board would have had to duplicate
// them (and drift). They belong next to the kind derivation they're derived from.

/** The one canonical kind of a tile, as the authoring surfaces group them. */
export type TileKindKey =
  | 'standard' | 'skill' | 'boss' | 'drop' | 'collection' | 'kill' | 'lap' | 'pvp'
  | 'gain' | 'timed' | 'deathless' | 'raid' | 'run' | 'lms' | 'value' | 'diary' | 'ca' | 'clog' | 'combo';

/** Shape the kind badge/summary helpers read — a superset of TileKindLike. */
export interface TileSummaryLike extends TileKindLike {
  requiredAmount?: number | null;
  statGoal?: number | null;
  trackingMode?: string | null;
  timedActivity?: string | null;
  timeThresholdSeconds?: number | null;
  countMode?: string | null;
  /** JSON tile conditions (lib/tileConditions), on a raid tile its raids. */
  conditions?: string | null;
  /** A combo's parts, where the loader attached them. */
  parts?: readonly unknown[] | null;
}

/** Derive the single canonical kind from the stored columns (mirrors TileTrackingConfig). */
export function tileKindKey(tile: TileKindLike): TileKindKey {
  // 'kills' is the authoring alias a library/CSV row may still carry before it's saved as one of the
  // two stored shapes (lib/killSource); it reads as Kills either way.
  // A combo (lib/combo) is its own kind: it counts through its parts, each tracked its own way.
  if (tile.tileType === 'combo') return 'combo';
  if (tile.tileType === 'kill' || tile.tileType === 'kills') return 'kill';
  if (tile.tileType === 'lap') return 'lap';
  if (tile.tileType === 'pvp') return 'pvp';
  if (tile.tileType === 'gain') return 'gain';
  if (tile.tileType === 'timed') return 'timed';
  if (tile.tileType === 'deathless') return 'deathless';
  if (tile.tileType === 'raid') return isRunTile(tile) ? 'run' : 'raid';
  if (tile.tileType === 'lms') return 'lms';
  if (tile.tileType === 'value' || tile.tileType === 'valuetotal') return 'value';
  if (tile.tileType === 'diary') return 'diary';
  if (tile.tileType === 'ca') return 'ca';
  if (tile.tileType === 'clog') return 'clog';
  if (tile.tileType === 'drop') {
    const isCollection =
      !!tile.itemRequirements && tile.itemRequirements !== '[]' && tile.itemRequirements !== 'null';
    return isCollection ? 'collection' : 'drop';
  }
  if (tile.statType === 'skill') return 'skill';
  if (tile.statType === 'boss') return 'boss';
  return 'standard';
}

// `blurb` is the hover explanation shown on each tile's kind badge — a one-liner on what the kind
// tracks and how it credits. Mirrors the pickers' blurbs in TileTrackingConfig.
export const TILE_KIND_BADGES: Record<TileKindKey, { label: string; cls: string; blurb: string }> = {
  standard: { label: 'Standard', cls: 'bg-gold/15 text-gold', blurb: 'Manual tile — a captain marks it done. No auto-tracking.' },
  skill: { label: 'Skill XP', cls: 'bg-blue-500/20 text-blue-300', blurb: 'Auto-completes when a skill reaches an XP goal (hiscores-polled).' },
  // 'boss' and 'kill' are the two stored shapes of ONE authoring kind, "Kills" (lib/killSource picks
  // the shape from the monsters chosen) — same label and colour, the blurb says which engine counts.
  boss: { label: 'Kills', cls: 'bg-red-500/20 text-red-300', blurb: 'N kills of one or more bosses — counted from the hiscores (plus the live plugin push).' },
  drop: { label: 'Drop', cls: 'bg-accent-green/20 text-accent-green-light', blurb: 'N drops of an item (or any of a pool) — plugin-detected, baked screenshot.' },
  collection: { label: 'Item set', cls: 'bg-accent-green/20 text-accent-green-light', blurb: 'Multiple items, each with its own required count — 1× each for a full set.' },
  kill: { label: 'Kills', cls: 'bg-red-500/20 text-red-300', blurb: 'N kills of any monster — even ones off the hiscores (chickens, cows). Counted by the plugin as you play.' },
  lap: { label: 'Agility laps', cls: 'bg-lime-500/20 text-lime-300', blurb: 'N laps of an agility course, or N Hallowed Sepulchre floors / full runs — counted live off the in-game counter. Only laps run during the event count.' },
  pvp: { label: 'PvP kill', cls: 'bg-red-500/20 text-red-200', blurb: 'Kill players — anyone, rival teams, or a named bounty — in the Wild / PvP worlds. Safe minigames never count.' },
  gain: { label: 'Item gain', cls: 'bg-teal-500/20 text-teal-300', blurb: 'Catch/cook/gather N of an item — counted from inventory gains. Plugin-detected.' },
  timed: { label: 'Timed clear', cls: 'bg-cyan-500/20 text-cyan-300', blurb: 'Clear an activity under a time cap (Inferno, raids, Colosseum). Plugin times it.' },
  deathless: { label: 'Deathless raid', cls: 'bg-fuchsia-500/20 text-fuchsia-300', blurb: 'Complete a raid with ZERO party deaths, N times. Plugin counts deaths in the instance.' },
  raid: { label: 'Raid', cls: 'bg-fuchsia-500/20 text-fuchsia-200', blurb: 'Clear one of several raids N times, each with its own bar (time, party, mode, ToA level), plus nobody dies or teammates inside. The plugin reports each clear; the site judges it.' },
  run: { label: 'Runs', cls: 'bg-violet-500/20 text-violet-200', blurb: 'Get to a delve level at Doom of Mokhaiotl, or a wave at the Fortis Colosseum, Inferno or Fight Caves, in one go, with an optional time limit. The plugin reports each attempt; the site judges it.' },
  lms: { label: 'LMS placement', cls: 'bg-rose-500/20 text-rose-300', blurb: 'Place top-N in Last Man Standing (1 = win), M times. Plugin-detected at game end.' },
  value: { label: 'Loot value', cls: 'bg-amber-500/20 text-amber-200', blurb: 'Loot worth X gp — one haul or hauls summing to a target. Plugin prices the haul.' },
  diary: { label: 'Diary', cls: 'bg-amber-500/20 text-amber-300', blurb: 'Complete achievement-diary tiers during the event. Plugin-detected off the completion message.' },
  clog: { label: 'Collection log', cls: 'bg-indigo-500/20 text-indigo-300', blurb: 'New collection-log slots during the event (any page or chosen pages), or finish whole log pages. Credited off the in-game “New item added to your collection log” message.' },
  ca: { label: 'Combat task', cls: 'bg-orange-500/20 text-orange-300', blurb: 'Complete Combat Achievement tasks during the event. Plugin-detected off the completion message.' },
  combo: { label: 'Combo', cls: 'bg-gold/15 text-gold', blurb: 'Made of parts, each an ordinary tile tracked its own way. Done when the parts meet the combo’s rule.' },
};

/**
 * How a PLAYER gets this tile, in one sentence — shown on the tile itself.
 *
 * The badges above are written for whoever builds the board ("hiscores-polled", "baked
 * screenshot"); a player opening a tile needs to know whether to do anything besides play. The
 * three answers are the three ways credit lands: the plugin sees it, the hiscores move, or a person
 * looks at a screenshot.
 */
export function howTileCounts(kind: TileKindKey, manualOnly: boolean): { auto: boolean; text: string } {
  if (kind === 'combo') {
    return { auto: true, text: 'Counts through its parts below: each part is tracked its own way (XP, kills, drops), and the tile is done when the parts meet its rule.' };
  }
  if (manualOnly || kind === 'standard') {
    return { auto: false, text: 'Needs a screenshot: upload one below, and your team’s captain or the clan staff confirm it.' };
  }
  if (kind === 'skill') {
    return { auto: true, text: 'Counts by itself as your XP goes up during the event. Nothing to upload.' };
  }
  // The two engines behind the one "Kills" kind, said plainly so a player knows whether the plugin matters.
  if (kind === 'boss') {
    return { auto: true, text: 'Counted from the hiscores as your kill count goes up during the event. Nothing to upload.' };
  }
  if (kind === 'clog') {
    return {
      auto: true,
      text: 'Counts by itself off the game’s “New item added to your collection log” message — keep that chat setting on and the Anvil plugin running. Only upload a screenshot if it missed one.',
    };
  }
  if (kind === 'kill') {
    return {
      auto: true,
      text: 'Counted by the plugin as you play — keep the Anvil plugin running in RuneLite. Only upload a screenshot if it missed one.',
    };
  }
  return {
    auto: true,
    text: 'Counts by itself while the Anvil plugin is running in RuneLite. Only upload a screenshot if it missed one.',
  };
}

/** The badge one tile wears on any authoring surface. */
export const tileKindBadge = (tile: TileKindLike) => TILE_KIND_BADGES[tileKindKey(tile)];

/**
 * A board's "type" dropdown: All types, then only the kinds this board actually has, in picker
 * order. A kind with no tiles would just be a way to empty the board.
 */
export function tileKindOptions(tiles: TileKindLike[]): { value: string; label: string }[] {
  const present = new Set(tiles.map(tileKindFilterKey));
  return [
    { value: 'all', label: 'All types' },
    ...TILE_KIND_FILTERS.filter((f) => f.key !== 'all' && present.has(f.key)).map((f) => ({
      value: f.key,
      label: TILE_KIND_BADGES[f.key as TileKindKey].label,
    })),
  ];
}

/**
 * The key a tile files under in the kind FILTERS: its kind, except that both stored shapes of
 * "Kills" (hiscores 'boss', plugin 'kill') are one option — two "Kills" entries would be a riddle.
 */
export function tileKindFilterKey(tile: TileKindLike): TileKindKey {
  const k = tileKindKey(tile);
  return k === 'boss' ? 'kill' : k;
}

/** The kind filter's options, in picker order. */
export const TILE_KIND_FILTERS: { key: 'all' | TileKindKey; label: string }[] = [
  { key: 'all', label: 'All' },
  // The badge's own label: the filter used to call the same kind "Kill" / "Laps" / "Gain" while the
  // badge on the tile said "Kill count" / "Agility laps" / "Item gain".
  ...(['standard', 'skill', 'kill', 'drop', 'collection', 'lap', 'pvp', 'gain', 'timed', 'deathless', 'raid', 'run', 'lms', 'value', 'diary', 'ca', 'clog', 'combo'] as const).map(
    (key) => ({ key, label: TILE_KIND_BADGES[key].label }),
  ),
];

/**
 * One-line summary of a tile's current configuration, shown under its label while authoring.
 * `noun` is what the board calls its entries (lib/tileAuthoring) — it only reaches the fallback,
 * which is the one line that talks about the thing itself rather than what it tracks.
 */
export function tileConfigSummary(tile: TileSummaryLike, noun = 'tile'): string {
  switch (tileKindKey(tile)) {
    case 'combo': {
      const parts = tile.parts?.length ?? 0;
      return parts > 0 ? `Combo of ${parts} parts` : 'Combo';
    }
    case 'collection': {
      const count = parseJsonArray<unknown>(tile.itemRequirements).length;
      return `Item set · ${count} item${count !== 1 ? 's' : ''}`;
    }
    case 'drop':
      return tile.requiredAmount ? `Required: ${tile.requiredAmount}` : 'Item drop';
    case 'skill': {
      const goal = tile.statGoal ? ` · goal ${tile.statGoal.toLocaleString()}` : '';
      return `${statLabel(tile.trackedStat, tile.statType)}${goal} · ${tile.trackingMode}`;
    }
    // Both shapes of "Kills" read the same, with the engine named last.
    case 'boss': {
      const goal = tile.statGoal ? ` · ${tile.statGoal.toLocaleString()}` : '';
      return `Kills${goal} · ${statLabel(tile.trackedStat, tile.statType)} · hiscores · ${tile.trackingMode}`;
    }
    case 'kill': {
      const npcs = parseJsonArray<string>(tile.targetNpcs);
      const what = npcs.length === 1 ? ` · ${npcs[0]}` : npcs.length > 1 ? ` · ${npcs.length} monsters` : '';
      return `Kills${tile.requiredAmount ? ` · ${tile.requiredAmount.toLocaleString()}` : ''}${what} · plugin`;
    }
    case 'lap': {
      const courses = parseJsonArray<string>(tile.targetNpcs);
      const noun = lapUnitNoun(courses);
      const label = (n: string) =>
        AGILITY_COURSES.find((c) => c.name === n)?.label
        ?? SEPULCHRE_TARGETS.find((t) => t.name === n)?.label
        ?? n;
      const where = courses.length === 1 ? label(courses[0]) : `${courses.length} ${noun === 'lap' ? 'courses' : 'targets'}`;
      const head = noun === 'lap' ? 'Laps' : noun === 'floor' ? 'Sepulchre' : 'Runs';
      return `${head} · ${where}${tile.requiredAmount ? ` ×${tile.requiredAmount}` : ''}`;
    }
    case 'pvp': {
      const sels = parseJsonArray<string>(tile.targetNpcs);
      const bounties = sels.filter((s) => s.startsWith('rsn:')).map((s) => s.slice(4));
      const who = bounties.length > 0 ? bounties.join(', ') : 'rival team';
      return `PvP kill · ${who}${tile.requiredAmount && tile.requiredAmount > 1 ? ` ×${tile.requiredAmount}` : ''}`;
    }
    case 'gain':
      return tile.requiredAmount ? `Item gain · ${tile.requiredAmount}` : 'Item gain';
    case 'deathless': {
      const party = tile.timeThresholdSeconds ? ` · ${tile.timeThresholdSeconds}-man` : '';
      return `Deathless · ${tile.timedActivity || 'raid'}${party}${tile.requiredAmount && tile.requiredAmount > 1 ? ` ×${tile.requiredAmount}` : ''}`;
    }
    case 'raid': {
      const c = parseConditions(tile.conditions);
      const n = tile.requiredAmount ?? 1;
      return `Raid${n > 1 ? ` ×${n}` : ''}${c ? ` · ${conditionsSentence(c)}` : ''}`;
    }
    case 'run': {
      const c = parseConditions(tile.conditions);
      const n = tile.requiredAmount ?? 1;
      return `Runs${n > 1 ? ` ×${n}` : ''}${c ? `, ${conditionsSentence(c)}` : ''}`;
    }
    case 'timed':
      if (parseTrialRankTile(tile.timedActivity)) {
        return `${tile.timedActivity}${tile.requiredAmount && tile.requiredAmount > 1 ? ` ×${tile.requiredAmount}` : ''}`;
      }
      return tile.timeThresholdSeconds ? `Timed · under ${tile.timeThresholdSeconds}s` : 'Timed clear';
    case 'lms': {
      const cap = tile.timeThresholdSeconds ?? 1;
      const games = tile.requiredAmount && tile.requiredAmount > 1 ? ` ×${tile.requiredAmount}` : '';
      return cap <= 1 ? `LMS · win${games}` : `LMS · top ${cap}${games}`;
    }
    case 'value':
      if (!tile.requiredAmount) return 'Loot value';
      return tile.tileType === 'valuetotal'
        ? `Loot value · ${tile.requiredAmount.toLocaleString()} gp total`
        : `Loot value · ≥${tile.requiredAmount.toLocaleString()} gp haul`;
    case 'diary': {
      const sels = parseJsonArray<string>(tile.targetNpcs);
      const what = sels.length === 1 ? sels[0] : `${sels.length} selectors`;
      return `Diary · ${what}${tile.requiredAmount && tile.requiredAmount > 1 ? ` ×${tile.requiredAmount}` : ''}`;
    }
    case 'ca': {
      const sels = parseJsonArray<string>(tile.targetNpcs);
      const what = sels.length === 1 ? sels[0] : `${sels.length} selectors`;
      return `Combat task · ${what}${tile.requiredAmount && tile.requiredAmount > 1 ? ` ×${tile.requiredAmount}` : ''}`;
    }
    case 'clog': {
      const pages = parseJsonArray<string>(tile.targetNpcs);
      const where = pages.length === 0 ? 'any page' : pages.length === 1 ? pages[0] : `${pages.length} pages`;
      return tile.countMode === 'complete'
        ? `Collection log · complete ${where}`
        : `Collection log · ${tile.requiredAmount ?? 1} new slot${(tile.requiredAmount ?? 1) === 1 ? '' : 's'} · ${where}`;
    }
    default:
      return `Manual ${noun} — no auto-tracking`;
  }
}

// Safe JSON.parse for the tiles table's JSON-array text columns (targetNpcs, sourceNpcs, …).
// Some client stores keep these already parsed — pass arrays through untouched.
export function parseJsonArray<T>(raw: string | T[] | null | undefined): T[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** A raid tile whose picks are all runs (lib/runKinds): shown as a run tile, never as a raid. */
export function isRunTile(tile: { tileType?: string | null; conditions?: string | null }): boolean {
  if (tile.tileType !== 'raid') return false;
  const picks = parseConditions(tile.conditions)?.raids ?? [];
  return picks.length > 0 && picks.every((p) => isRunId(p.raid));
}
