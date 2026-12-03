"use client";

import { itemIconUrl } from '@/lib/tileIcons';
import { useUnsavedChanges, UnsavedIndicator } from "@/components/UnsavedChanges";
import { stableKey } from "@/lib/unsavedChanges";
import { useState, useRef, useEffect, useCallback, useMemo, useContext } from "react";
import LapCounterTip from "@/components/LapCounterTip";
import TileBeforeYouStart from "@/components/TileBeforeYouStart";
import { SKILLS, SKILL_LABELS, SKILL_ALIASES, BOSSES, DIARY_AREAS, DIARY_TIERS, CA_TIERS, RAID_MODE_VARIANTS, AGILITY_COURSES, SEPULCHRE_TARGETS, COUNTER_TARGETS, lapUnitNoun, canonicalAgilityCourse } from "@/lib/constants";
import { HISCORES_ACTIVITIES } from "@/lib/hiscoresActivities";
import Select from '@/components/Select';
import Input from '@/components/Input';
import Combobox from '@/components/Combobox';
import ChipsInput from '@/components/ChipsInput';
import Textarea from '@/components/Textarea';
import { splitCategories, tileTierKey, tierColor, DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { statKeys } from '@/lib/tileKinds';
import { retitleForAmount } from '@/lib/tileAmountText';
import {
  chooseKillSource,
  hiscoresKeyForMonster,
  hiscoresKeyLabel,
  isActivityOnlyKey,
  killLineNameForKey,
  killSourceOf,
  MIXED_SOURCE_NOTE,
  type KillPick,
} from '@/lib/killSource';
import { collectionDisplayTotal, howItCounts } from '@/lib/collectionSets';
import { ROLL_TABLES } from '@/lib/rollTables';
import { PET_GROUPS } from '@/lib/petGroups';
import { MAX_TRACKED_ITEMS } from '@/lib/tileItemLimits';
import Checkbox from '@/components/Checkbox';
import { parseTrialRankTile, trialRankLevel } from '@/lib/barracudaTrials';
import { TIMED_ACTIVITY_SUGGESTIONS } from '@/lib/timedActivities';
import type { ComboPartConfig, TileConfig, TileMissionRules } from '@/lib/types';
import { parseTileMissionRules, type MissionReward } from '@/lib/eventRules';
import MissionRewardEditor from '@/components/MissionRewardEditor';
import TaskFinder from '@/components/TaskFinder';
import { AuthoringApiContext } from '@/components/AuthoringApi';
import NumberInput from '@/components/NumberInput';
import { clanFetch } from '@/lib/clanFetch';
import ComboPartsField, { blankPart, draftsFromParts, partPayload, type ComboPartDraft } from '@/components/ComboPartsField';
import ClogTileFields from '@/components/ClogTileFields';
import SmartTip from '@/components/SmartTip';
import { itemPoolTitle, listNames } from '@/lib/tileNames';
import { clogTileTitle } from '@/lib/clogTileWords';
import { MAX_COMBO_PARTS, MIN_COMBO_PARTS, parseComboRule, type ComboList, type ComboRule } from '@/lib/combo';
import { listKillKey, listRule, readListTile } from '@/lib/listTile';
import { GOTR_ENERGY_CAPS, GOTR_SEARCHES, isGotrEnergyCapped } from '@/lib/tileCaps';
import { RAID_EFFORT_MODES, parseTileEffortConfig } from '@/lib/tileEffortConfig';
import { conditionsSentence, parseConditions, type TileConditions } from '@/lib/tileConditions';
import CompeteFields from '@/components/tile-creator/CompeteFields';
import StreakField from '@/components/tile-creator/StreakField';
import { competeError, isCompeteMeasure, parsePlaces, type CompeteMeasure } from '@/lib/competeRules';
import { factorsFor, normalizeScoreRule, type ScoreRule } from '@/lib/competeScore';
import { contentFor, fitRule } from '@/lib/competeEditor';
import { normalizeGearRules, type GearRules } from '@/lib/gearRules';
import { invocationRuleError, normalizeInvocationRule, type InvocationRule } from '@/lib/toaInvocations';
import InvocationFields from '@/components/tile-creator/InvocationFields';
import { conditionsFromSelection, normalizeConditions } from '@/lib/raidQuery';
import { RaidCardGrid, StartCountField, TileRules, ToaLevelField } from '@/components/tile-creator/ConditionFields';
import RunFields from '@/components/tile-creator/RunFields';
import { isRunConditions, newRunPick, runTileSentence } from '@/lib/runKinds';

interface Props {
  /** Board editing: the tile row being edited. Omit when `onSave` takes over the write. */
  tileId?: number;
  /** Board editing: the event that owns the tile. Omit when `onSave` takes over the write. */
  eventId?: number;
  /**
   * Detached editing (the task library): handle the write yourself instead of PUTting to the
   * board's tiles endpoint. Receives the same payload the board API would get and returns the
   * saved TileConfig, or null if the save failed (the component then shows its error state).
   */
  onSave?: (payload: Record<string, unknown>) => Promise<TileConfig | null>;
  initial: TileConfig;
  onSaved: (updated: TileConfig) => void;
  eventStarted?: boolean;
  /** A challenge event (lib/eventModes 'challenge'): a fight tile is competitive, never first-to-finish. */
  challenge?: boolean;
  /** Current user is an admin — gates the live-event override that unlocks frozen fields. */
  isAdmin?: boolean;
  /**
   * A race tile's easier option (lib/raceEase): nobody has played it until it goes live, so on a
   * running race an admin's editor opens with the live-event lock already lifted.
   */
  unlockedLive?: boolean;
  pointsMode?: boolean;
  /** Admin-configured difficulty bands — drives the tier picker on the points field. */
  tierBands?: TierBand[];
  /** Categories already used elsewhere on this board, offered as typeahead in the tag input. */
  categorySuggestions?: string[];
  /**
   * Does this event actually have multi-person teams? False on an individual ladder / one-team-each
   * board, where "Team Total vs Solo", shared-kill credit and minimum-teammate gates describe a
   * thing that doesn't exist — every team is one player. Those controls are hidden rather than
   * cleared, so a board that later gains real teams keeps whatever was configured.
   */
  teamPlay?: boolean;
  /**
   * Can a tile on THIS board be a mission?
   *
   * False on a ladder, where the whole board is already a rotating pool of announced objectives —
   * flagging one of them "mission" would be a mission inside a mission. Also false until the host
   * turns missions on for the event, so the flag isn't offered on boards that have no announce
   * policy to drop it with.
   */
  missionsAllowed?: boolean;
  /** Whether missions are switched ON for this event, as opposed to merely possible on this shape. */
  missionsEnabled?: boolean;
  /**
   * Gp the clan coffer can actually cover right now. Passed only so the prize editor can say when a
   * mission is promising more than the pot holds — the board still drops either way.
   */
  cofferAvailable?: number | null;
  /** The tile creator already asked "what's the task?" — don't ask again above the editor. */
  hideTaskFinder?: boolean;
  /**
   * Editing one PART of a combo (lib/combo, components/ComboPartsField): only what the part tracks —
   * no points, tags, missions or advanced options (those are the combo's), and no nested combo.
   */
  asPart?: boolean;
  /** A combo saved itself after one of its parts was finished — same shape as onSaved, but the editor stays open. */
  onAutoSaved?: Props['onSaved'];
  /** Part editor only: lets the combo editor commit this part when another is opened. */
  saveRef?: { current: (() => void) | null };
}

// A tile is exactly ONE kind. The kind decides which fields are meaningful — the form
// shows only those, and switching kind clears the others so the data model can never
// hold a nonsensical combo (e.g. a 10M-XP goal on a drop tile).
// 'kills' is ONE authoring kind over two stored shapes — a hiscores boss-stat tile or a plugin kill
// tile — and the shape is picked from the monsters chosen (lib/killSource), not by the admin.
type TileKind = 'standard' | 'skill' | 'kills' | 'drop' | 'collection' | 'lap' | 'pvp' | 'timed' | 'lms' | 'value' | 'diary' | 'ca' | 'gain' | 'deathless' | 'raid' | 'run' | 'clog' | 'combo';

const KINDS: { key: TileKind; label: string; blurb: string }[] = [
  { key: 'standard', label: 'Standard', blurb: 'Manual tile — a captain marks it done. No auto-tracking.' },
  { key: 'skill', label: 'Skill XP', blurb: 'Auto-completes when a skill reaches an XP goal (hiscores-polled).' },
  { key: 'kills', label: 'Kills', blurb: 'N kills of any boss or monster. Counted from the hiscores when every monster you pick is on them; otherwise by the plugin as you play (chickens, cows, slayer mobs).' },
  { key: 'drop', label: 'Drop (any of these items)', blurb: 'N drops from a list of items — repeats count, or switch to "different items only".' },
  { key: 'collection', label: 'Item set (all of these)', blurb: 'Every item, each with its OWN count (a full Moons set) — or name sets on the items for "complete N Barrows sets".' },
  { key: 'lap', label: 'Agility laps', blurb: 'N laps of an agility course, or N Hallowed Sepulchre floors / full runs. Counted live off the in-game counter, so only laps run DURING the event count — a maxed Agility cape earns nothing on its own.' },
  { key: 'pvp', label: 'PvP kill', blurb: 'Kill rival team members — or a named bounty — in the Wilderness or on PvP worlds. Plugin credits your kill and bakes a death screenshot. Safe minigames (LMS, Soul Wars, PvP Arena) never count.' },
  { key: 'gain', label: 'Item gain', blurb: 'Catch/cook/gather N of an item — counted from inventory gains (karambwans fished, implings jarred, food cooked). Plugin-detected, baked screenshot.' },
  { key: 'timed', label: 'Timed clear', blurb: 'Clear an activity under a time cap (Inferno, raids, Colosseum). Plugin times it and bakes the result.' },
  { key: 'deathless', label: 'Deathless raid', blurb: 'Complete a raid with ZERO party deaths, N times. Plugin counts deaths in the instance and credits off the completion message.' },
  { key: 'raid', label: 'Raid with conditions', blurb: 'N clears of the raids you pick, each with its own bar (time, party size, scale, challenge time, ToA level), plus nobody dies / teammates / count at the start. The plugin reports each clear; the site checks it.' },
  { key: 'run', label: 'Reach a wave or delve', blurb: 'Get to a delve level at Doom of Mokhaiotl, or a wave at the Fortis Colosseum, Inferno or Fight Caves, in one go, with an optional time limit and the gear rules. The plugin reports each attempt when it ends; the site checks it.' },
  { key: 'lms', label: 'LMS placement', blurb: 'Place top-N in Last Man Standing (1 = win), M times. Plugin-detected at game end, baked screenshot.' },
  { key: 'value', label: 'Loot value', blurb: 'Loot worth X gp — one big haul, or hauls summing to a target. Loot keys, PvP kills, any drop. Plugin prices the haul and bakes proof.' },
  { key: 'diary', label: 'Diary', blurb: 'Complete achievement-diary tiers during the event — a specific diary or any diary of a tier. Plugin-detected off the completion message.' },
  { key: 'clog', label: 'Collection log', blurb: 'New collection log slots during the event — from any page, chosen pages or hand-picked items — or finish whole pages / own every chosen item. Credited off the in-game "New item added to your collection log" message.' },
  { key: 'ca', label: 'Combat task', blurb: 'Complete Combat Achievement tasks during the event — specific tasks or any task of a tier. Players who already own a task can re-trigger it via the in-game "Repeat completion" setting. Plugin-detected off the completion message.' },
  { key: 'combo', label: 'Combo (mix of tiles)', blurb: 'Several tiles of any kind in one cell — done when any one, all, at least N of them, or any mix adding up to 100% is done ("a Vorkath unique OR 200 Vorkath KC"). Each part is tracked its own way.' },
];

// Accepts "5m", "500k", "2.5m" or plain gp figures (commas ok) for the loot-value threshold.
function parseGp(raw: string): number | null {
  const v = raw.trim().toLowerCase().replace(/,/g, '');
  const m = v.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/);
  if (!m) return null;
  const mult = m[2] === 'b' ? 1_000_000_000 : m[2] === 'm' ? 1_000_000 : m[2] === 'k' ? 1_000 : 1;
  const n = Math.round(parseFloat(m[1]) * mult);
  return Number.isFinite(n) && n >= 1 && n <= 2_147_483_647 ? n : null;
}

// Everything a lap tile can target: the agility courses, then the Hallowed Sepulchre. The
// Sepulchre isn't a lap course — it announces floor completions in its own chat line — but it's
// the same counting mechanism and the same tile kind, so it shares the picker. Prefixed rather
// than optgrouped because Select renders a flat list.
const LAP_TARGET_OPTIONS = [
  ...AGILITY_COURSES.map((c) => ({ value: c.name, label: `${c.label} — lvl ${c.level}` })),
  ...SEPULCHRE_TARGETS.map((t) => ({ value: t.name, label: `Sepulchre: ${t.label} — lvl ${t.level}` })),
];

function lapTargetLabel(name: string): string {
  const course = AGILITY_COURSES.find((c) => c.name === name);
  if (course) return course.label;
  const sep = SEPULCHRE_TARGETS.find((t) => t.name === name);
  return sep ? `Sepulchre: ${sep.label}` : name;
}

// Diary selectors are "<Area> <Tier>" strings with "Any" as a wildcard on either side.
const DIARY_ANY = 'Any';

// Everything a KC-style tile can track: the boss map plus the non-boss hiscores counters (clue
// tiers, GOTR rifts, Bounty Hunter, LMS, Soul Wars, Colosseum glory, collection-log slots). One list
// so the picker, the chips and the CSV importer can't drift apart on what's selectable.
const TRACKABLE_KC_OPTIONS = [
  ...BOSSES.map((b) => ({ value: b.key, label: b.label, keywords: b.aliases })),
  ...HISCORES_ACTIVITIES.map((a) => ({ value: a.key, label: a.label, keywords: a.aliases })),
];

const TRACKABLE_KC_LABELS = new Map(TRACKABLE_KC_OPTIONS.map((o) => [o.value, o.label]));

/** Display label for a tracked key, falling back to the raw key so nothing renders blank. */
function trackedKeyLabel(key: string): string {
  return TRACKABLE_KC_LABELS.get(key) ?? key;
}

// Timed-activity hints live in lib/timedActivities (shared with the head-to-head best-run picker).
// Sailing level shown beside each Barracuda Trials entry in the timed activity picker.
const trialSuggestionHint = (activity: string): string | null => {
  const level = trialRankLevel(activity);
  return level ? `Sailing ${level}` : null;
};

// Autocomplete hints for the source filter. The plugin matches entries EXACTLY
// (case-insensitive) against the name RuneLite reports — a misspelled source silently never
// matches. Raid/chest loot uses the chest's event name (not the room boss), direct kills the
// NPC name, clue caskets "Clue Scroll (Tier)". The field still accepts any free-text name.
//
// Boss names come from the boss-KC picker's BOSSES constant (like the timed list), fixed up
// where the hiscores label differs from the name loot is actually reported under.
const SOURCE_LABEL_FIXES: Record<string, string | null> = {
  'CoX: CM': null,          // the chest reports the plain raid name regardless of mode
  'ToB: HM': null,
  'ToA: Expert': null,
  'The Fractured Archive': 'Fractured Archive', // RuneLite's chest event name, no article
  'Sol Heredit': null,      // colosseum loot is the chest → "Fortis Colosseum"
  'Lunar Chests': 'Lunar Chest',          // RuneLite's event name is singular
  'Nightmare': 'The Nightmare',           // NPC name carries the article
  'Mimic': 'The Mimic',
  'Thermy': 'Thermonuclear Smoke Devil',  // display shorthand
  'The Gauntlet': 'Crystalline Hunllef',  // loot is attributed to the Hunllef, not a chest
  'Corrupted Gauntlet': 'Corrupted Hunllef',
  'Grotesque Guardians': 'Dusk',          // Dusk drops the loot
  'Wintertodt': null,       // covered by the crate/cart event names below
  'Tempoross': null,        // covered by the pool/casket event names below
};
const SOURCE_SUGGESTIONS = [
  ...new Set([
    // Raids & bosses (chest-style event loot)
    'Chambers of Xeric',
    'Theatre of Blood',
    'Tombs of Amascut',
    'Fractured Archive',
    'Fortis Colosseum',
    'Doom of Mokhaiotl',
    'Lunar Chest',
    'Barrows',
    'Unsired',
    // Clue caskets
    'Clue Scroll (Beginner)',
    'Clue Scroll (Easy)',
    'Clue Scroll (Medium)',
    'Clue Scroll (Hard)',
    'Clue Scroll (Elite)',
    'Clue Scroll (Master)',
    // Wilderness keys & chests
    'Loot Chest',
    "Larran's big chest",
    "Larran's small chest",
    "Rogues' Chest",
    // Skilling rewards
    'Reward pool (Tempoross)',
    'Casket (Tempoross)',
    'Supply crate (Wintertodt)',
    'Reward cart (Wintertodt)',
    'Guardians of the Rift',
    'Hallowed Sack',
    'Fishing Trawler',
    'Herbiboar',
    'Drift Net',
    'Seed pack',
    'Bird nest',
    // Other chests
    'Brimstone Chest',
    'Grubby Chest',
    'Crystal Chest',
    'Elven Crystal Chest',
    // Impling jars (opened)
    'Dragon impling jar',
    'Lucky impling jar',
    // Direct kills — every boss, by the name its loot is reported under.
    ...BOSSES
      .map((b) => (b.label in SOURCE_LABEL_FIXES ? SOURCE_LABEL_FIXES[b.label] : b.label))
      .filter((s): s is string => !!s),
  ]),
];

// Source hints for loot-value tiles — "PvP" (player-kill loot) first; "Loot Chest" (opened
// loot keys) is already in the shared list.
const VALUE_SOURCE_SUGGESTIONS = ['PvP', ...SOURCE_SUGGESTIONS];

// Party size is only knowable inside raid instances, so the drop-tile party gate only
// shows once the source restriction names a raid.
const RAID_SOURCES = ['chambers of xeric', 'theatre of blood', 'tombs of amascut'];
function sourcesIncludeRaid(sourceText: string): boolean {
  return sourceText
    .toLowerCase()
    .split(',')
    .some((s) => RAID_SOURCES.some((raid) => s.trim().includes(raid)));
}
// Same gate for the timed kind: the party-size field only shows when the activity is a raid.
function activityIsRaid(activity: string): boolean {
  const a = activity.toLowerCase();
  return RAID_SOURCES.some((raid) => a.includes(raid));
}
// Only ToA has a raid level (the invocation total), so only a ToA activity offers the floor.
function activityIsToa(activity: string): boolean {
  return activity.toLowerCase().includes('tombs of amascut');
}

const RAID_LEVEL_HELP =
  'The raid level the run must END at — what the game counts the raid as. A failed time-limit invocation (Walk/Jog/Run/Sprint for it) lowers the level once the party reaches the chest room, so a 500 that misses its timer ends below 500 and does not count. Blank = any level.';
function RaidLevelField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="block text-xs text-text-muted mb-1">
        Minimum raid level <span className="text-text-muted/60">(optional — blank = any)</span>
        <FlagHint text={RAID_LEVEL_HELP} />
      </label>
      <Input
        type="number"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="any"
        min="1"
        max="600"
        className="w-24 px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
      />
      <p className="text-[10px] text-text-muted mt-0.5">
        e.g. 500. Judged on the level at the chest — a failed timer invocation drops it there.
      </p>
    </div>
  );
}

const DEATHLESS_TEAM_OPTIONS = [
  { value: 'any', label: 'Anyone can be in the raid' },
  { value: 'all', label: 'Every player is on the team' },
  { value: 'min', label: 'At least N teammates' },
];

// Deathless tiles only make sense for group PvM with a completion message the plugin can
// correlate — the raids. Free text still accepted for future content. Base and per-mode
// entries come from RAID_MODE_VARIANTS so the exact game strings live in one place
// (the old hand-written list carried "Chambers of Xeric: Challenge Mode" — the game string
// has no colon, so CM tiles authored from it never credited).
const DEATHLESS_ACTIVITY_SUGGESTIONS = RAID_MODE_VARIANTS.flatMap((r) => [r.base, ...r.modes]);

// The same base + per-mode strings, offered as one-click adds on kill tiles (the KC chat
// line is matched exactly there, so "both normal and CM" means adding both strings).
const RAID_KC_NAMES = DEATHLESS_ACTIVITY_SUGGESTIONS;

// COUNTER_TARGETS bucketed by their `group`, preserving the order they're declared in.
const COUNTER_GROUPS: [string, typeof COUNTER_TARGETS][] = (() => {
  const byGroup = new Map<string, typeof COUNTER_TARGETS>();
  for (const t of COUNTER_TARGETS) {
    if (!byGroup.has(t.group)) byGroup.set(t.group, []);
    byGroup.get(t.group)!.push(t);
  }
  return [...byGroup.entries()];
})();

function deriveKind(initial: TileConfig): TileKind {
  if (initial.tileType === 'combo') return 'combo';
  if (initial.tileType === 'drop') {
    return initial.itemRequirements && initial.itemRequirements.length > 0 ? 'collection' : 'drop';
  }
  if (initial.tileType === 'kill') return 'kills';
  if (initial.tileType === 'lap') return 'lap';
  if (initial.tileType === 'pvp') return 'pvp';
  if (initial.tileType === 'gain') return 'gain';
  if (initial.tileType === 'timed') return 'timed';
  if (initial.tileType === 'deathless') return 'deathless';
  // A run (lib/runKinds) is stored as a raid tile whose picks are all runs.
  if (initial.tileType === 'raid') return isRunConditions(parseConditions(initial.conditions)) ? 'run' : 'raid';
  if (initial.tileType === 'lms') return 'lms';
  if (initial.tileType === 'value' || initial.tileType === 'valuetotal') return 'value';
  if (initial.tileType === 'diary') return 'diary';
  if (initial.tileType === 'ca') return 'ca';
  if (initial.tileType === 'clog') return 'clog';
  if (initial.statType === 'skill') return 'skill';
  if (initial.statType === 'boss') return 'kills';
  return 'standard';
}

/** A saved part row (the tiles PUT returns a combo's parts as raw rows) → the editor's part config. */
function rowToPartConfig(row: Record<string, unknown>): ComboPartConfig {
  const json = (v: unknown) => {
    if (typeof v !== 'string' || !v) return null;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  };
  return {
    ...(row as Partial<TileConfig>),
    id: row.id as number,
    label: String(row.label ?? ''),
    trackedItemIds: json(row.trackedItemIds),
    itemRequirements: json(row.itemRequirements),
    sourceNpcs: json(row.sourceNpcs),
    targetNpcs: json(row.targetNpcs),
    capBy: json(row.capBy),
    effortConfig: parseTileEffortConfig(row.effortConfig as string | null),
    optional: !!row.optional,
    lottery: !!row.lottery,
    autoTrackDisabled: !!row.autoTrackDisabled,
    partyTeamOnly: !!row.partyTeamOnly,
    mission: false,
    missionRules: null,
    comboRule: null,
    parts: null,
    comboWeight: (row.comboWeight as number | null) ?? null,
  } as ComboPartConfig;
}

/**
 * "Count each one separately" for a Kills / Skill XP tile (lib/listTile): the switch, how many of the
 * entries must finish, and each entry's own goal where it differs from the shared one.
 */
function ListOptions({
  on, onToggle, need, onNeed, locked, noun, entries, goals, onGoal, onRemove, shared, unit,
}: {
  on: boolean;
  onToggle: (on: boolean) => void;
  need: string;
  onNeed: (v: string) => void;
  locked: boolean;
  noun: 'monster' | 'skill';
  entries: { key: string; name: string }[];
  goals: Record<string, string>;
  onGoal: (key: string, v: string) => void;
  onRemove?: (key: string) => void;
  shared: string;
  unit: string;
}) {
  return (
    <div className="space-y-2 rounded-md border border-card-border/70 bg-brown-dark/40 p-2.5">
      <Checkbox
        checked={on}
        onChange={onToggle}
        disabled={locked}
        label={`Count each ${noun} separately`}
        className="text-xs font-medium"
      />
      <p className="text-[11px] text-text-muted">
        {on
          ? `Each ${noun} has its own ${unit} goal, and the tile is done when all of them (or as many as you say) reach it.`
          : noun === 'monster'
            ? 'Off: kills of any listed monster add up to one total.'
            : `Off: the tile tracks one skill. On: several skills, each to its own goal.`}
      </p>
      {on && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
            <span>Done when at least</span>
            <Input
              type="number"
              value={need}
              onChange={(e) => onNeed(e.target.value)}
              disabled={locked}
              placeholder="all"
              min="1"
              max={String(Math.max(1, entries.length))}
              aria-label={`How many ${noun}s must reach their goal`}
              className="w-16 px-2 py-1 bg-brown-dark border border-card-border rounded text-xs text-foreground disabled:opacity-50"
            />
            <span>
              of the {entries.length} {noun}s reach {entries.length === 1 ? 'its' : 'their'} goal (blank = all of them)
            </span>
          </div>
          {entries.length > 0 && (
            <ul className="space-y-1">
              {entries.map((e) => (
                <li key={e.key} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate text-foreground">{e.name}</span>
                  <Input
                    type="number"
                    value={goals[e.key] ?? ''}
                    onChange={(ev) => onGoal(e.key, ev.target.value)}
                    placeholder={shared || 'goal'}
                    min="1"
                    aria-label={`${e.name}: its own ${unit} goal`}
                    className="w-28 px-2 py-1 bg-brown-dark border border-card-border rounded text-xs text-foreground"
                  />
                  {onRemove && (
                    <button type="button" onClick={() => onRemove(e.key)} className="text-[11px] text-red-300 hover:underline" aria-label={`Remove ${e.name}`}>
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-text-muted">Leave a goal blank to use the one below for that {noun}.</p>
        </>
      )}
    </div>
  );
}

/** The monsters a stored kills tile already counts, as editor picks. Plugin names stay verbatim. */
function initialKillPicks(initial: TileConfig): KillPick[] {
  const source = killSourceOf(initial);
  if (source === 'hiscores') {
    return statKeys(initial.trackedStat).map((key) => ({ name: killLineNameForKey(key) ?? hiscoresKeyLabel(key), key }));
  }
  if (source === 'plugin') {
    return (initial.targetNpcs || []).map((name) => ({ name, key: hiscoresKeyForMonster(name) }));
  }
  return [];
}

const samePick = (a: KillPick, b: KillPick) =>
  (a.key && b.key ? a.key === b.key : false) || a.name.toLowerCase() === b.name.toLowerCase();

// mm:ss <-> seconds helpers for the timed-tile threshold input.
function secondsToClock(total: number | null | undefined): string {
  if (total == null || total < 0) return '';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
function clockToSeconds(value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  // Accept "mm:ss", "h:mm:ss", or a bare seconds count.
  if (/^\d+$/.test(v)) return parseInt(v, 10);
  const parts = v.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map((p) => parseInt(p, 10));
  if (parts.length === 2) return nums[0] * 60 + nums[1];
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

// Parse a number token like "35", "1,000", "500k", "1.5m" into an integer (null if not a number).
function parseAmountToken(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = String(raw).trim().match(/^([\d,]*\.?\d+)\s*([kmb])?$/i);
  if (!m) return null;
  let n = parseFloat(m[1].replace(/,/g, ''));
  if (!isFinite(n)) return null;
  const suf = m[2]?.toLowerCase();
  if (suf === 'k') n *= 1e3;
  else if (suf === 'm') n *= 1e6;
  else if (suf === 'b') n *= 1e9;
  return Math.round(n);
}

// Count-like numbers in a title/description — skips obvious non-counts (times, part numbers, levels)
// so the "amount doesn't match" hint doesn't fire on "part: 2" or "clear below 25 minutes".
function extractCountLikeNumbers(text: string): number[] {
  if (!text) return [];
  const out: number[] = [];
  const re = /([\d,]*\.?\d+)\s*([kmb])?\b\s*([a-z]+)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const val = parseAmountToken(m[1] + (m[2] ?? ''));
    if (val == null) continue;
    const before = text.slice(Math.max(0, m.index - 8), m.index).toLowerCase();
    const after = (m[3] ?? '').toLowerCase();
    if (/part|lvl|level/.test(before)) continue;
    if (
      /^(min|mins|minute|minutes|hour|hours|hr|hrs|sec|secs|second|seconds|part|parts|tier|lvl|level|day|days|week|weeks|am|pm|st|nd|rd|th)$/.test(after)
    ) {
      continue;
    }
    out.push(val);
  }
  return out;
}

// Hover hint next to a flag's label. Native title tooltip so it
// works on every surface the tile editor is embedded in without a popover dependency.
function FlagHint({ text }: { text: string }) {
  return (
    <span
      title={text}
      aria-label={text}
      className="ml-1 cursor-help text-gold/70 border border-gold/40 rounded-full px-[5px] text-[9px] leading-[14px] inline-block align-middle"
    >
      i
    </span>
  );
}

const PER_KILL_CAP_HELP =
  'Caps how much ONE kill can credit this tile. A DT2 boss that drops a vestige and an ingot on the same kill rolled its unique table once, so with this on the tile counts 1, not 2. Off is the historical behaviour: every tracked item, and every item in a stack, counts.';
const ROLL_TABLE_HELP =
  "These bosses hand out their vestige on a fixed rotation — two other uniques, then the vestige. Filling the item list with a boss's whole unique table and counting once per kill makes the tile count ROLLS, so \u201cget 3 unique rolls from Vardorvis\u201d is a target a team can make progress on rather than a coin-flip on a vestige.";

const COOP_CREDIT_HELP =
  'What a kill several of your members were in is worth. Every client sees the kill, so by default a 2-man Yama gives the team 2 KC and a 20-man raid gives it 20 — for one kill. On, the site correlates the reports of that one kill and credits it ONCE. Members killing the same boss separately still count separately.';
const COOP_MIN_HELP =
  'Only count a kill when at least this many of YOUR team were in it — "complete 5 raids with 3+ teammates". Counted from the members who reported the kill plus any teammates their client could name, never from the raid party size: 20 people in a CoX party is not 20 teammates. Leave blank for no requirement.';

const GROUP_MODE_ANY_HELP =
  'Any one set — the sets are alternatives. Satisfying ONE of them (plus any always-required items) finishes the tile, and pieces from different sets never mix. "Collect any one Barrows set."';
const GROUP_MODE_ALL_HELP =
  'Every set — all of the sets must be satisfied. Combined with "needs 1" per set this is one item from each source: a unique from each DT2 boss, a pet from each GWD boss.';
const SETS_REQUIRED_HELP =
  'How many sets the tile needs. Sets are counted, so 2 is two different sets (Ahrim\u2019s + Dharok\u2019s) OR the same set twice (two full Ahrim\u2019s). Each set still needs its own pieces — pieces never mix between sets.';
const GROUP_REQUIRE_HELP =
  'How many DIFFERENT items from that set count as satisfying it. The default is all of them (a full set); 1 means any single item from it; 3 of 6 means "any three of these".';

// Gain vs Milestone — what a stat tile's goal is measured against. Only the hiscores-backed kinds
// (skill XP, boss KC and the non-boss counters that ride on the same snapshot) can offer this, since
// a lifetime total is exactly what the hiscores hold.
function StatBasisField({
  value,
  onChange,
  unit,
}: {
  value: string;
  onChange: (basis: string) => void;
  /** The kind's countable noun — "XP", "kills". */
  unit: string;
}) {
  const gainHelp = `Gained — ${unit} earned while the event runs. Everyone starts from zero at the whistle, whatever they had before.`;
  const milestoneHelp = `Milestone — a LIFETIME total reached during the event. Someone who was already at or above the goal when it started can never complete this tile; a teammate who wasn't still can. This is how "get your first Quiver" is expressed.`;
  return (
    <div>
      <label className="block text-xs text-text-muted mb-1">
        Goal counts
        <FlagHint text={`${gainHelp} ${milestoneHelp}`} />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          title={gainHelp}
          onClick={() => onChange('gain')}
          className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
            value !== 'milestone' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
          }`}
        >
          Gained during the event
        </button>
        <button
          type="button"
          title={milestoneHelp}
          onClick={() => onChange('milestone')}
          className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
            value === 'milestone' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
          }`}
        >
          🏆 Lifetime milestone
        </button>
      </div>
      <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
        {value === 'milestone' ? (
          <>
            Completes when a member <strong className="text-foreground/80">crosses the goal during the event</strong> —
            so a goal of 1 means their first ever. Anyone already at or above it is locked out of this tile, and
            it&rsquo;s always settled per member (a team&rsquo;s lifetime totals don&rsquo;t add up to anything).
          </>
        ) : (
          <>Counts {unit} earned while the event runs; whatever a member had beforehand doesn&rsquo;t count.</>
        )}
      </p>
    </div>
  );
}

// Team Total vs Solo — one control, rendered by every kind that stores a tracking mode, so the
// wording of what the flag DOES is written once. `unit` is the kind's countable noun ("kills",
// "task completions") and `goal` names what a member has to reach on their own.
function TrackingModeField({
  value,
  onChange,
  unit,
  goal,
  teamPlay = true,
}: {
  value: string;
  onChange: (mode: string) => void;
  unit: string;
  goal: string;
  /** False on individual boards — whose progress counts isn't a question when a team is one person. */
  teamPlay?: boolean;
}) {
  if (!teamPlay) return null;
  const teamHelp = `Team Total — every member's ${unit} add up toward the ${goal}. Three members with 4, 3 and 3 finish a tile that needs 10.`;
  const soloHelp = `Solo — one member has to reach the ${goal} on their own. Three members with 4, 3 and 3 are still at 4 of 10; each member's count is tracked separately and the first to get there completes the tile for the team.`;
  return (
    <div>
      <label className="block text-xs text-text-muted mb-1">
        Tracking Mode
        <FlagHint text={`Whose progress completes this tile. ${teamHelp} ${soloHelp}`} />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          title={teamHelp}
          onClick={() => onChange('team')}
          className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
            value === 'team' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
          }`}
        >
          Team Total
        </button>
        <button
          type="button"
          title={soloHelp}
          onClick={() => onChange('individual')}
          className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
            value === 'individual' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
          }`}
        >
          Solo (Any Member)
        </button>
      </div>
      <p className="text-[10px] text-text-muted mt-0.5">
        Team Total sums every member&rsquo;s {unit}; Solo completes when any one member reaches the {goal} alone.
      </p>
    </div>
  );
}

// Every field that says what a tile tracks. A suggestion from the task finder starts from these
// cleared, so picking "Zulrah kills" on a tile that was a drop doesn't leave its items behind.
const KIND_FIELDS_CLEARED: Partial<TileConfig> = {
  tileType: 'standard',
  capBy: null,
  comboRule: null,
  parts: null,
  comboWeight: null,
  requiredAmount: null,
  trackedStat: null,
  statType: null,
  statGoal: null,
  statBasis: 'gain',
  trackedItemIds: null,
  itemRequirements: null,
  groupMode: null,
  setsRequired: null,
  countMode: null,
  perKillCap: null,
  sourceNpcs: null,
  targetNpcs: null,
  timedActivity: null,
  timeThresholdSeconds: null,
  partySize: null,
  minRaidLevel: null,
  partyTeamOnly: null,
  pvpMinLootValue: null,
  conditions: null,
};

/**
 * The tile editor, with "What's the task?" on top while the tile can still change kind.
 *
 * Picking a suggestion rebuilds the editor below from the tile plus the suggestion's fields — every
 * field there starts from `initial`, so a remount is the honest way to hand it new ones. Nothing is
 * written until the admin saves. A label someone already wrote is kept; a placeholder or a label the
 * previous pick put there is replaced.
 */
export default function TileTrackingConfig(props: Props) {
  // The task finder suggests from a clan's own library; the Anvil library editor has no clan.
  const outsideClan = useContext(AuthoringApiContext) !== '/api/admin';
  const [applied, setApplied] = useState<{ n: number; title: string; config: Partial<TileConfig> } | null>(null);
  const ownLabel = props.initial.label.trim() && !/^Tile [0-9]+$/.test(props.initial.label) ? props.initial.label : null;
  const initial: TileConfig = applied
    ? {
        ...props.initial,
        ...KIND_FIELDS_CLEARED,
        ...applied.config,
        label: ownLabel ?? applied.config.label ?? props.initial.label,
        // Points only matter on a points board; a classic grid keeps every tile at its own value.
        points: props.pointsMode ? applied.config.points ?? props.initial.points : props.initial.points,
        category: applied.config.category ?? props.initial.category,
      }
    : props.initial;
  return (
    <>
      {!props.eventStarted && !outsideClan && !props.hideTaskFinder && (
        <TaskFinder
          picked={applied?.title ?? null}
          onPick={(s) => setApplied((a) => ({ n: (a?.n ?? 0) + 1, title: s.title, config: s.config }))}
        />
      )}
      <TileTrackingEditor key={applied?.n ?? 0} {...props} initial={initial} />
    </>
  );
}

function TileTrackingEditor({
  tileId,
  eventId,
  onSave,
  initial: given,
  onSaved,
  eventStarted,
  challenge = false,
  isAdmin,
  pointsMode,
  tierBands,
  categorySuggestions,
  teamPlay = true,
  missionsAllowed = true,
  missionsEnabled = true,
  cofferAvailable = null,
  asPart = false,
  onAutoSaved,
  saveRef,
  unlockedLive = false,
}: Props) {
  // Difficulty bands, ascending — the tier picker sets points to a band's floor, and the
  // current points value maps back to whichever band it falls in.
  const bands = (tierBands && tierBands.length > 0 ? [...tierBands] : [...DEFAULT_TIER_BANDS])
    .sort((a, b) => a.min - b.min);
  // Admin live-event override: after start, label/kind/required-amount are frozen. An admin can opt
  // into unlocking them to fix a misconfigured tile mid-event; the save is flagged as an override in
  // the tile history. `locked` is the effective "is this field frozen right now" flag the inputs use.
  const canOverride = !!eventStarted && !!isAdmin;
  const [liveOverride, setLiveOverride] = useState(unlockedLive);
  const locked = !!eventStarted && !(canOverride && liveOverride);
  // One sentence for every frozen field: why it is locked and what unlocks it (the checkbox at the top).
  const lockNote = canOverride
    ? 'Locked because the event has started. Tick “Override live-event lock (admin)” above to change it.'
    : 'Locked because the event has started. Only an admin can unlock it.';
  // Lookups go to the clan's /api/admin, or /api/library in the Anvil library editor (no clan there).
  const lookupApi = useContext(AuthoringApiContext);
  // A LIST tile (lib/listTile): several bosses or skills counted separately, stored as a combo. It
  // opens as the Kills / Skill XP tile it is, seeded from an ordinary tile holding every entry.
  const [listInit] = useState(() => (asPart ? null : readListTile(given)));
  const initial = listInit ? listInit.seed : given;
  const [eachOn, setEachOn] = useState(!!listInit);
  /** How many entries must finish; blank = all of them. */
  const [eachNeed, setEachNeed] = useState<string>(listInit && listInit.need > 0 ? String(listInit.need) : '');
  /** An entry's own goal where it differs from the shared one, by entry key. */
  const [eachGoals, setEachGoals] = useState<Record<string, string>>(() =>
    Object.fromEntries((listInit?.entries ?? []).filter((e) => e.goal !== listInit!.shared).map((e) => [e.key, String(e.goal)])),
  );
  const [eachSkills, setEachSkills] = useState<string[]>(() => (listInit?.list === 'skill' ? listInit.entries.map((e) => e.key) : []));
  /** The saved part behind each entry: its id (so a re-save keeps its progress) and its engine. */
  const listMeta = useRef(new Map((listInit?.entries ?? []).map((e) => [e.key, e])));
  const [kind, setKind] = useState<TileKind>(() => deriveKind(initial));
  const [label, setLabel] = useState<string>(initial.label);
  const [description, setDescription] = useState<string>(initial.description || "");
  const [requiredAmount, setRequiredAmount] = useState<string>(initial.requiredAmount?.toString() || "");
  // Collection-log tiles (lib/clogTiles): mode, the pages items were picked from, and the items.
  const [clogMode, setClogMode] = useState<'slots' | 'complete'>(initial.tileType === 'clog' && initial.countMode === 'complete' ? 'complete' : 'slots');
  const [clogPages, setClogPages] = useState<string[]>(initial.tileType === 'clog' ? initial.targetNpcs || [] : []);
  const [clogItemIds, setClogItemIds] = useState<number[]>(initial.tileType === 'clog' ? initial.trackedItemIds || [] : []);
  const [trackedStat, setTrackedStat] = useState<string>(initial.trackedStat || "");
  const [statGoal, setStatGoal] = useState<string>(initial.statGoal?.toString() || "");
  // Whether that goal is an in-event GAIN (every stat tile before milestones existed) or a LIFETIME
  // threshold crossed during the event. See lib/statTracking.milestoneState.
  const [statBasis, setStatBasis] = useState<string>(initial.statBasis === 'milestone' ? 'milestone' : 'gain');
  // "solo" was the old wire value for the "Solo (Any Member)" mode; the backend only ever honoured
  // "individual", so normalize on load (the 0027 data migration flips stored rows too).
  const [trackingMode, setTrackingMode] = useState<string>(
    initial.trackingMode === "solo" ? "individual" : initial.trackingMode || "team",
  );
  const [optional, setOptional] = useState<boolean>(initial.optional || false);
  const [lottery, setLottery] = useState<boolean>(initial.lottery || false);
  // Admin kill-switch: when on, the site won't auto-credit this tile — it's completed manually.
  const [autoTrackDisabled, setAutoTrackDisabled] = useState<boolean>(initial.autoTrackDisabled || false);
  // Kill/counter caps (lib/tileCaps): "100 searches paid for with energy earned during the event".
  const [capBy, setCapBy] = useState<string[]>(initial.capBy ?? []);
  // COMBO tiles (lib/combo): the rule and the parts, each an ordinary tile config.
  const [comboRule, setComboRule] = useState<ComboRule>(initial.comboRule ?? { mode: 'any' });
  const [comboParts, setComboParts] = useState<ComboPartDraft[]>(() => draftsFromParts(initial.parts));
  const [points, setPoints] = useState<string>(initial.points != null ? initial.points.toString() : "1");
  // The tile's own picture (an item's), when the host wants one other than what the tile works out.
  const [iconUrl, setIconUrl] = useState<string | null>(initial.icon ?? null);
  const [iconQuery, setIconQuery] = useState('');
  const [iconHits, setIconHits] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    const q = iconQuery.trim();
    if (q.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await clanFetch(`${lookupApi}/items-search?q=${encodeURIComponent(q)}`);
        const hits = res.ok ? ((await res.json()) as { id: number; name: string }[]) : [];
        if (!cancelled) setIconHits(hits.slice(0, 8));
      } catch {
        /* no results: the field just stays as it is */
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [iconQuery, lookupApi]);
  const [category, setCategory] = useState<string>(initial.category || "");
  // Balance-only calibration. These values never alter plugin matching or completion; they only
  // tell the effort audit what kind of raid/skill burden the author intended.
  const initialEffort = parseTileEffortConfig(initial.effortConfig);
  const [effortSkillRating, setEffortSkillRating] = useState<string>(
    initialEffort?.skillRating != null ? String(initialEffort.skillRating) : '',
  );
  const [effortExpectedHours, setEffortExpectedHours] = useState<string>(
    initialEffort?.expectedHours != null ? String(initialEffort.expectedHours) : '',
  );
  const [effortRaidMode, setEffortRaidMode] = useState<string>(initialEffort?.raid?.mode ?? '');
  const [effortLockPoints, setEffortLockPoints] = useState<boolean>(!!initialEffort?.lockPoints);
  const [effortUniqueDenominator, setEffortUniqueDenominator] = useState<string>(
    initialEffort?.raid?.uniqueDenominator != null ? String(initialEffort.raid.uniqueDenominator) : '',
  );
  const [effortCompletionMinutes, setEffortCompletionMinutes] = useState<string>(
    initialEffort?.raid?.completionMinutes != null ? String(initialEffort.raid.completionMinutes) : '',
  );
  const [effortRaidLevel, setEffortRaidLevel] = useState<string>(
    initialEffort?.raid?.raidLevel != null ? String(initialEffort.raid.raidLevel) : '',
  );
  // Mission config — a mission is hidden until announced mid-event and carries its own scoring.
  const initMissionDecay = initial.missionRules?.decay ?? null;
  const [mission, setMission] = useState<boolean>(!!initial.mission);
  const [missionLockout, setMissionLockout] = useState<boolean>(!!initial.missionRules?.lockout);
  const [missionFirstBonus, setMissionFirstBonus] = useState<string>(
    initial.missionRules?.firstBonus ? String(initial.missionRules.firstBonus) : "",
  );
  const [missionDecayMode, setMissionDecayMode] = useState<'off' | 'decay' | 'grow'>(
    initMissionDecay ? (initMissionDecay.targetPct > 100 ? 'grow' : 'decay') : 'off',
  );
  const [missionDecayTargetPct, setMissionDecayTargetPct] = useState<string>(
    initMissionDecay ? String(initMissionDecay.targetPct) : "",
  );
  const [missionDecayHours, setMissionDecayHours] = useState<string>(
    initMissionDecay ? String(initMissionDecay.hours) : "6",
  );
  const [missionExpiryHours, setMissionExpiryHours] = useState<string>(
    initial.missionRules?.expiryHours != null ? String(initial.missionRules.expiryHours) : "",
  );
  // Before its drop: hidden entirely (default) or shown as "Locked" with its name only.
  const [missionShowLocked, setMissionShowLocked] = useState<boolean>(!!initial.missionRules?.showLocked);
  // The placement ladder — points and/or coffer gp per finishing position. Null = flat scoring.
  const [missionReward, setMissionReward] = useState<MissionReward | null>(initial.missionRules?.reward ?? null);
  // Assemble the per-mission scoring the save sends (null when this tile isn't a mission).
  const buildMissionRules = (): TileMissionRules | null => {
    if (!mission) return null;
    let decay: TileMissionRules['decay'] = null;
    if (missionDecayMode !== 'off') {
      const fallback = missionDecayMode === 'grow' ? 200 : 50;
      const targetPct = missionDecayTargetPct ? Math.max(0, parseInt(missionDecayTargetPct, 10) || fallback) : fallback;
      decay = { targetPct, hours: Math.max(1, parseInt(missionDecayHours, 10) || 6) };
    }
    return {
      lockout: missionLockout,
      reward: missionReward,
      firstBonus: missionFirstBonus ? Math.max(0, parseInt(missionFirstBonus, 10) || 0) : 0,
      decay,
      expiryHours: missionExpiryHours ? Math.max(1, parseInt(missionExpiryHours, 10) || 6) : null,
      showLocked: missionShowLocked,
    };
  };
  // Comma-separated source NPC names (drop kinds only) — e.g. "Tekton". Empty = any source.
  const [sourceNpcsText, setSourceNpcsText] = useState<string>((initial.sourceNpcs || []).join(", "));
  // Kill-tile target NPC names — a multi-pick set (any listed name counts). Variants like
  // "The Nightmare" + "Phosani's Nightmare" can all be added so any of them count. The same
  // column carries diary and CA selectors when the tile is one of those kinds, so scope each
  // state to its own kind here.
  // Kills: the monsters chosen, each with its hiscores key when it has one. Which engine counts the
  // tile follows from these (chooseKillSource) — unless the event has started, when the tile's
  // source is frozen as it was saved and never converted.
  const [killPicks, setKillPicks] = useState<KillPick[]>(() => initialKillPicks(initial));
  const frozenKillSource = eventStarted ? killSourceOf(initial) : null;
  const [killAmount, setKillAmount] = useState<string>(() => {
    const source = killSourceOf(initial);
    const n = source === 'hiscores' ? initial.statGoal : source === 'plugin' ? initial.requiredAmount : null;
    return n != null ? String(n) : '';
  });
  // Agility courses — the same targetNpcs column again, holding verbatim lap-counter names.
  const [lapCourses, setLapCourses] = useState<string[]>(
    initial.tileType === 'lap' ? initial.targetNpcs || [] : [],
  );
  // Diary selectors — "<Area> <Tier>" strings, "Any" wildcard on either side.
  const [diarySelectors, setDiarySelectors] = useState<string[]>(
    initial.tileType === 'diary' ? initial.targetNpcs || [] : [],
  );
  // PvP-kill selectors ride the targetNpcs column too — 'any' (any player at all), 'team:other'
  // (any rival team member), or 'rsn:<name>' bounty entries. Split back into mode + RSN text.
  const [pvpTargetMode, setPvpTargetMode] = useState<'anyone' | 'other-team' | 'rsn'>(() => {
    if (initial.tileType !== 'pvp') return 'other-team';
    const t = initial.targetNpcs || [];
    if (t.includes('any')) return 'anyone';
    // A bare name (older lab boards) is a named player too, never "rival team".
    if (t.some((s) => s !== 'team:other')) return 'rsn';
    return 'other-team';
  });
  const [pvpRsnsText, setPvpRsnsText] = useState<string>(
    initial.tileType === 'pvp'
      ? (initial.targetNpcs || []).filter((s) => s !== 'any' && s !== 'team:other').map((s) => (s.startsWith('rsn:') ? s.slice(4) : s)).join(', ')
      : '',
  );
  // The course currently highlighted in the lap picker's dropdown (Add commits it to lapCourses).
  const [lapCoursePick, setLapCoursePick] = useState<string>(AGILITY_COURSES[0].name);
  const [diaryArea, setDiaryArea] = useState<string>(DIARY_ANY);
  const [diaryTier, setDiaryTier] = useState<string>('Elite');
  // CA selectors — exact task names ("Whack-a-Mole") or "Any <Tier>" wildcards.
  const [caSelectors, setCaSelectors] = useState<string[]>(
    initial.tileType === 'ca' ? initial.targetNpcs || [] : [],
  );
  const [caTier, setCaTier] = useState<string>('Master');
  const [caSearch, setCaSearch] = useState('');
  // The full task list, fetched once the CA kind is first shown (small: ~640 rows).
  const [caTasks, setCaTasks] = useState<{ name: string; monster: string | null; tier: string; type: string | null }[] | null>(null);
  const [showCaDropdown, setShowCaDropdown] = useState(false);
  const caSearchRef = useRef<HTMLDivElement>(null);
  const [npcSearch, setNpcSearch] = useState("");
  const [npcResults, setNpcResults] = useState<string[]>([]);
  const [npcSearching, setNpcSearching] = useState(false);
  const [showNpcDropdown, setShowNpcDropdown] = useState(false);
  const npcSearchRef = useRef<HTMLDivElement>(null);
  const npcSearchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Timed-tile activity + threshold. (timeThresholdSeconds doubles as the LMS placement cap,
  // so only seed the clock field when this tile really is the timed kind.)
  const [timedActivity, setTimedActivity] = useState<string>(initial.timedActivity || "");
  const [timeThresholdClock, setTimeThresholdClock] = useState<string>(
    secondsToClock(initial.tileType === 'timed' ? initial.timeThresholdSeconds : null),
  );
  // LMS placement cap (1 = must win; 3 = top-3). Rides the timeThresholdSeconds column.
  const [lmsPlacementCap, setLmsPlacementCap] = useState<string>(
    initial.tileType === 'lms' && initial.timeThresholdSeconds ? String(initial.timeThresholdSeconds) : '1',
  );
  // Deathless party size (blank = any size). Also rides the timeThresholdSeconds column.
  const [deathlessPartySize, setDeathlessPartySize] = useState<string>(
    initial.tileType === 'deathless' && initial.timeThresholdSeconds ? String(initial.timeThresholdSeconds) : '',
  );
  // Drop-tile raid party size (blank = any) — "solo Cursed phalanx". Rides timeThresholdSeconds.
  const [dropPartySize, setDropPartySize] = useState<string>(
    initial.tileType === 'drop' && initial.timeThresholdSeconds ? String(initial.timeThresholdSeconds) : '',
  );
  // Timed raid party size (blank = any). Has its own column — timeThresholdSeconds already
  // holds the time cap on timed tiles, so there's nothing left to overload.
  const [timedPartySize, setTimedPartySize] = useState<string>(
    initial.tileType === 'timed' && initial.partySize ? String(initial.partySize) : '',
  );
  // Loot-value threshold in gp (rides the requiredAmount column for the value kind).
  const [valueGpText, setValueGpText] = useState<string>(
    (initial.tileType === 'value' || initial.tileType === 'valuetotal') && initial.requiredAmount
      ? String(initial.requiredAmount)
      : '',
  );
  // PvP min-loot floor in gp — a kill only counts if its loot is worth at least this. Empty = 0
  // (no minimum, every kill counts). Accepts 5m / 500k shorthand via parseGp, like the value field.
  const [pvpMinLootText, setPvpMinLootText] = useState<string>(
    initial.tileType === 'pvp' && initial.pvpMinLootValue ? String(initial.pvpMinLootValue) : '',
  );
  // 'single' = one haul must meet the threshold; 'total' = hauls sum toward it.
  const [valueMode, setValueMode] = useState<'single' | 'total'>(
    initial.tileType === 'valuetotal' ? 'total' : 'single',
  );
  // How this collection's sets combine, and how many items each set needs (keyed by the lowercased
  // set name — the same key lib/collectionSets groups on). 'all' + require 1 is "one from each source".
  const [groupMode, setGroupMode] = useState<'any' | 'all'>(initial.groupMode === 'all' ? 'all' : 'any');
  // 'any' mode: how many sets the tile needs — counted, so 2 is "two different sets, or one twice".
  const [setsRequired, setSetsRequired] = useState<number>(initial.setsRequired && initial.setsRequired > 1 ? initial.setsRequired : 1);
  // Drop pools: every drop counts ('total') or only DIFFERENT items ('distinct').
  const [countMode, setCountMode] = useState<'total' | 'distinct'>(initial.countMode === 'distinct' ? 'distinct' : 'total');
  // "Count once per kill": a kill credits the tile once however many tracked items it dropped. What
  // turns an item tile into a ROLL tile — see the roll-table fill below.
  const [oncePerKill, setOncePerKill] = useState<boolean>((initial.perKillCap ?? 0) === 1);
  // Shared kills on a KILL tile: collapse a kill several members were in, and/or require a minimum
  // number of them in it. Separate knobs — one is "how much is a shared kill worth", the other is
  // "does it count at all" (see lib/coopRuns).
  const [coopPerKill, setCoopPerKill] = useState<boolean>(initial.coopCredit === 'per-kill');
  const [coopMinMembers, setCoopMinMembers] = useState<string>(
    initial.coopMinMembers ? String(initial.coopMinMembers) : '',
  );
  // Raid / kill / drop conditions (lib/tileConditions): a raid tile's picks and rules, a kill tile's
  // start count, a ToA drop's raid level. Each kind saves only its own part of it.
  const [conditions, setConditions] = useState<TileConditions>(
    () => parseConditions(initial.conditions) ?? (initial.tileType === 'raid' ? conditionsFromSelection(undefined) : { v: 1 }),
  );
  // Competitive measure (lib/competeRules) and gear rules (lib/gearRules): kill, timed and raid tiles.
  // A challenge event's fight tile starts competitive: Fastest until the host picks otherwise.
  const [compete, setCompete] = useState<CompeteMeasure | null>(isCompeteMeasure(initial.compete) ? initial.compete : challenge ? 'fastest' : null);
  const [gearRules, setGearRules] = useState<GearRules>(() => parseConditions(initial.conditions)?.gear ?? {});
  // ToA invocation rules (lib/toaInvocations): raid, kill, drop and timed tiles from ToA.
  const [toaInvos, setToaInvos] = useState<InvocationRule>(() => parseConditions(initial.conditions)?.toaInvos ?? {});
  // A 'score' tile's weights (lib/competeScore), saved only while the measure is 'score'.
  const [scoring, setScoring] = useState<ScoreRule>(() => normalizeScoreRule(initial.scoring) ?? {});
  const [places, setPlaces] = useState<string>(() => (initial.places ?? []).join(', '));
  // ToA raid-level floor (timed + deathless): blank = any level.
  const [minRaidLevel, setMinRaidLevel] = useState<string>(initial.minRaidLevel ? String(initial.minRaidLevel) : '');
  // Deathless: who may be in the raid. 'all' rides partyTeamOnly, 'min' rides coopMinMembers.
  const [deathlessTeam, setDeathlessTeam] = useState<string>(
    initial.partyTeamOnly ? 'all' : initial.tileType === 'deathless' && initial.coopMinMembers ? 'min' : 'any',
  );
  // Kills: count with the plugin even though every monster is on the hiscores — the only way a raid
  // KC tile can count a shared raid once or require teammates (lib/killSource).
  const [killPreferPlugin, setKillPreferPlugin] = useState<boolean>(
    () => killSourceOf(initial) === 'plugin' && initialKillPicks(initial).every((p) => !!p.key),
  );
  const [groupRequires, setGroupRequires] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const r of initial.itemRequirements ?? []) {
      const g = r.group?.trim().toLowerCase();
      if (g && r.groupRequire != null && r.groupRequire >= 1) out[g] = Math.max(out[g] ?? 0, r.groupRequire);
    }
    return out;
  });
  const [trackedItems, setTrackedItems] = useState<{ id: number; name: string; perItemAmount: number; group?: string }[]>(
    initial.itemRequirements?.length
      ? initial.itemRequirements.map((r) => ({ id: r.itemId, name: r.name, perItemAmount: r.requiredAmount, group: r.group ?? undefined }))
      : (initial.trackedItemIds || []).map((id) => ({ id, name: `Item #${id}`, perItemAmount: 1 })),
  );
  const [itemSearch, setItemSearch] = useState("");
  const [itemResults, setItemResults] = useState<{ id: number; name: string }[]>([]);
  const [itemSearching, setItemSearching] = useState(false);
  const [showItemDropdown, setShowItemDropdown] = useState(false);
  // Drop tiles search the loot-only slice of the item list by default — searching "sword" over
  // every item in the game buries the ones anything actually drops. Off = the full catalogue,
  // for the rare drop the wiki's tables don't cover.
  const [dropsOnly, setDropsOnly] = useState(true);
  const [filteredToNothing, setFilteredToNothing] = useState(false);
  const itemSearchRef = useRef<HTMLDivElement>(null);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Live NPC hits for the source fields — the curated SOURCE_SUGGESTIONS only cover event/chest
  // loot; direct-kill sources are any NPC, so search the wiki monster list as the admin types
  // (same dataset as the kill-tile picker) and merge the hits into the suggestions.
  const [sourceNpcHits, setSourceNpcHits] = useState<string[]>([]);
  const sourceNpcTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const segment = (sourceNpcsText.split(',').pop() ?? '').trim();
    if (segment.length < 2) {
      setSourceNpcHits([]);
      return;
    }
    if (sourceNpcTimeout.current) clearTimeout(sourceNpcTimeout.current);
    sourceNpcTimeout.current = setTimeout(async () => {
      try {
        const res = await clanFetch(`${lookupApi}/npc-search?q=${encodeURIComponent(segment)}`);
        if (res.ok) {
          const results = (await res.json()) as { name: string }[];
          setSourceNpcHits(results.map((r) => r.name).slice(0, 10));
        }
      } catch { /* ignore */ }
    }, 300);
    return () => {
      if (sourceNpcTimeout.current) clearTimeout(sourceNpcTimeout.current);
    };
  }, [sourceNpcsText, lookupApi]);
  const sourceSuggestions = useMemo(
    () => [...new Set([...SOURCE_SUGGESTIONS, ...sourceNpcHits])],
    [sourceNpcHits],
  );
  const valueSourceSuggestions = useMemo(
    () => [...new Set([...VALUE_SOURCE_SUGGESTIONS, ...sourceNpcHits])],
    [sourceNpcHits],
  );
  // Concurrency stamp from the freshly-fetched tile; refreshed after each save so
  // consecutive saves in one sitting keep passing the PUT's baseUpdatedAt check.
  const [baseStamp, setBaseStamp] = useState<string | null>(initial.updatedAt ?? null);

  const killChoice = useMemo(
    // A start count, a streak, gear rules or a contest are judged on plugin facts only (the hiscores
    // show a total), so any of them puts the tile on the plugin.
    () => chooseKillSource(killPicks, frozenKillSource, killPreferPlugin || !!conditions.startCount || !!conditions.streak || !!conditions.gear || !!compete),
    [killPicks, frozenKillSource, killPreferPlugin, conditions.startCount, conditions.streak, conditions.gear, compete],
  );
  // The list in force: which kind it is and its entries' keys, in order. Fewer than two is no list.
  const listKind: ComboList | null = eachOn && !asPart ? (kind === 'kills' ? 'kills' : kind === 'skill' ? 'skill' : null) : null;
  const listKeys = listKind === 'kills' ? killPicks.map(listKillKey) : listKind === 'skill' ? eachSkills : [];
  const listActive = listKeys.length >= 2;
  const listShared = parseInt(listKind === 'kills' ? killAmount : statGoal, 10);
  const listGoal = (key: string) => parseInt(eachGoals[key] ?? '', 10) || listShared;
  /** One part per entry: an ordinary kill-count / XP tile for that boss or skill alone. */
  function listParts(): Record<string, unknown>[] {
    const mode = statBasis === 'milestone' ? 'individual' : trackingMode;
    return listKeys.map((key, i) => {
      const goal = listGoal(key);
      const meta = listMeta.current.get(key);
      const id = meta?.id != null ? { id: meta.id } : {};
      if (listKind === 'skill') {
        return { ...id, label: `${goal.toLocaleString('en-US')} ${SKILL_LABELS[key] || key} XP`, tileType: 'standard', statType: 'skill', trackedStat: key, statGoal: goal, statBasis, trackingMode: mode, requiredAmount: null, targetNpcs: null };
      }
      const pick = killPicks[i];
      // Once the event runs, a saved entry keeps the engine it was saved on.
      const c = chooseKillSource([pick], eventStarted ? (meta?.source ?? frozenKillSource) : null, killPreferPlugin);
      const label = `${goal.toLocaleString('en-US')} ${pick.name}`;
      return c.ok && c.source === 'hiscores'
        ? { ...id, label, tileType: 'standard', statType: 'boss', trackedStat: c.trackedStat, statGoal: goal, statBasis, trackingMode: mode, requiredAmount: null, targetNpcs: null }
        : { ...id, label, tileType: 'kill', statType: null, trackedStat: null, statGoal: null, requiredAmount: goal, targetNpcs: c.ok && c.source === 'plugin' ? c.targetNpcs : [pick.name], trackingMode, coopCredit: coopPerKill ? 'per-kill' : null, coopMinMembers: coopMinMembers.trim() ? parseInt(coopMinMembers, 10) : null };
    });
  }
  // Every pick is on the hiscores and countable off a KC line: the host may choose either engine.
  const killEngineChoosable = !frozenKillSource && killPicks.length > 0
    && killPicks.every((p) => !!p.key && !!killLineNameForKey(p.key));
  // The engine this kills tile will be saved for. While the selection is unsaveable (empty, or a
  // pick that can't fit) fall back to the frozen source, else to what the picks lean towards.
  const killSource: 'hiscores' | 'plugin' = killChoice.ok
    ? killChoice.source
    : frozenKillSource ?? (killPicks.some((p) => !p.key) ? 'plugin' : 'hiscores');
  const isStat = kind === 'skill' || (kind === 'kills' && killSource === 'hiscores');
  const isDrop = kind === 'drop' || kind === 'collection';
  // Does the named source drop these items, and is each one the variant that actually drops (the
  // chest gives an uncharged Tumeken's shadow — the charged one never drops)? Looked up in the wiki
  // drop tables server-side; the answer is kept with the query it answers, so a stale one never
  // shows against new inputs.
  const dropCheckKey = (isDrop || kind === 'gain') && trackedItems.length > 0
    ? `items=${trackedItems.map((i) => i.id).join(',')}&sources=${encodeURIComponent(sourceNpcsText)}`
    : null;
  const [dropCheck, setDropCheck] = useState<{
    key: string;
    missing: number[];
    variants: Record<number, { id: number; name: string }>;
    versions: Record<number, number[]>;
  } | null>(null);
  useEffect(() => {
    if (!dropCheckKey) return;
    const timer = setTimeout(async () => {
      try {
        const res = await clanFetch(`${lookupApi}/drop-check?${dropCheckKey}`);
        if (res.ok) {
          const body = (await res.json()) as { missing: number[]; variants?: Record<number, { id: number; name: string }>; versions?: Record<number, number[]> };
          setDropCheck({ key: dropCheckKey, missing: body.missing, variants: body.variants ?? {}, versions: body.versions ?? {} });
        }
      } catch { /* advisory only */ }
    }, 400);
    return () => clearTimeout(timer);
  }, [dropCheckKey, lookupApi]);
  const freshDropCheck = dropCheck && dropCheck.key === dropCheckKey ? dropCheck : null;
  // An item that's the wrong variant is reported once, as that — not again as "the source doesn't
  // drop it", which is the same problem with a less useful answer.
  const wrongVariants = freshDropCheck
    ? trackedItems.flatMap((i) => {
        const drop = freshDropCheck.variants[i.id];
        // A plain drop tile counts every version of its items: only a per-item collection is exact.
        const counts = kind === 'drop' && (freshDropCheck.versions[i.id] ?? []).includes(drop?.id ?? -1);
        return drop && !counts && !trackedItems.some((t) => t.id === drop.id) ? [{ item: i, drop }] : [];
      })
    : [];
  // "Any version counts": the item has other ids the plugin is told to count too (drop and gain tiles;
  // a per-item collection counts the exact item).
  const anyVersion = (id: number) => (kind === 'drop' || kind === 'gain') && (freshDropCheck?.versions[id]?.length ?? 0) > 0;
  const versionNote = (id: number) =>
    anyVersion(id) ? (
      <span className="text-text-muted/80 ml-1" title="Charged, uncharged and older copies of this item count too">· any version counts</span>
    ) : null;
  const undroppable = freshDropCheck
    ? trackedItems.filter((i) => freshDropCheck.missing.includes(i.id) && !freshDropCheck.variants[i.id])
    : [];
  const isCollection = kind === 'collection';
  // The tile's requirements in the shape lib/collectionSets reads, and the sets they form — so the
  // editor's set controls and its auto-computed total use the same rule the board completes on.
  const collectionRequirements = trackedItems.map((i) => {
    const g = i.group?.trim() || null;
    const key = g?.toLowerCase();
    const require = key ? groupRequires[key] : undefined;
    return {
      itemId: i.id,
      name: i.name,
      requiredAmount: i.perItemAmount,
      group: g,
      groupRequire: g && require && require >= 1 ? require : null,
    };
  });
  const collectionGroups = (() => {
    const out: { key: string; name: string; size: number }[] = [];
    const seen = new Map<string, number>();
    for (const i of trackedItems) {
      const g = i.group?.trim();
      if (!g) continue;
      const key = g.toLowerCase();
      const at = seen.get(key);
      if (at == null) {
        seen.set(key, out.length);
        out.push({ key, name: g, size: 1 });
      } else {
        out[at].size++;
      }
    }
    return out;
  })();
  const isKill = kind === 'kills' && killSource === 'plugin';
  const isLap = kind === 'lap';
  // "lap" on a course, "floor"/"run" in the Sepulchre — drives every noun in this block.
  const lapNoun = lapUnitNoun(lapCourses);
  const isPvp = kind === 'pvp';
  const isGain = kind === 'gain';
  const isTimed = kind === 'timed';
  const isDeathless = kind === 'deathless';
  // A run tile is stored and judged as a raid tile (lib/runKinds); only what it shows differs.
  const isRun = kind === 'run';
  const isRaid = kind === 'raid' || isRun;
  // Where ToA invocation rules may go: a raid tile with ToA among its raids, a ToA timed tile, a
  // plugin kill tile, a drop tile (the server checks the same kinds, lib/tileConditionsCheck).
  const invosApply =
    (isRaid && !isRun && !!conditions.raids?.some((p) => p.raid === 'toa')) || (isTimed && activityIsToa(timedActivity)) || (isKill && !listActive) || kind === 'drop';
  const isLms = kind === 'lms';
  const isValue = kind === 'value';
  const isDiary = kind === 'diary';
  const isCa = kind === 'ca';
  const isCombo = kind === 'combo';
  const isClog = kind === 'clog';
  // A name for an unnamed tile (lib/tileNames): "Tbow or Scythe", "Dharok's set", "5 new Barrows log slots".
  const suggestedName = (() => {
    if (kind === 'clog') {
      if (clogPages.length === 0 && clogItemIds.length === 0) return null;
      return clogTileTitle({ mode: clogMode, pages: clogPages, itemIds: clogItemIds, required: Math.max(1, parseInt(requiredAmount, 10) || 1) });
    }
    // An item set with named sets reads by its sets: "Bow or Staff set", "Helm, Top & Weapon (one each)".
    if (kind === 'collection' && collectionGroups.length >= 2) {
      const names = collectionGroups.map((g) => g.name);
      if (groupMode === 'any') return `${listNames(names)} set`;
      const oneEach = collectionGroups.every((g) => (groupRequires[g.key] ?? g.size) === 1);
      return `${listNames(names, 'and')}${oneEach ? ' (one each)' : ''}`;
    }
    if ((kind === 'drop' || kind === 'collection' || kind === 'gain') && trackedItems.length > 0) {
      return itemPoolTitle({
        items: trackedItems,
        need: kind === 'collection' ? 'each' : 'any',
        amount: kind === 'collection' ? 1 : parseInt(requiredAmount, 10) || 1,
        distinct: countMode === 'distinct',
      });
    }
    return null;
  })();

  // Load the CA task list the first time the CA kind is shown; filter locally as the admin types.
  useEffect(() => {
    if (!isCa || caTasks !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await clanFetch(`${lookupApi}/ca-tasks`);
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setCaTasks(data.tasks ?? []);
        }
      } catch { /* ignore — the wildcard picker still works without the list */ }
    })();
    return () => { cancelled = true; };
  }, [isCa, caTasks, lookupApi]);

  const caResults = useMemo(() => {
    const q = caSearch.trim().toLowerCase();
    if (!caTasks || q.length < 2) return [];
    const chosen = new Set(caSelectors.map((s) => s.toLowerCase()));
    return caTasks
      .filter((t) => !chosen.has(t.name.toLowerCase()) &&
        (t.name.toLowerCase().includes(q) || (t.monster ?? '').toLowerCase().includes(q)))
      .slice(0, 12);
  }, [caTasks, caSearch, caSelectors]);

  // Resolve names for pre-existing tracked item IDs (simple-mode tiles store only IDs).
  useEffect(() => {
    if (initial.itemRequirements?.length) return;
    if (!initial.trackedItemIds?.length) return;
    Promise.all(
      initial.trackedItemIds.map(async (id) => {
        try {
          const res = await clanFetch(`${lookupApi}/items-search?q=${id}`);
          if (res.ok) {
            const results = await res.json();
            const match = results.find((r: { id: number }) => r.id === id);
            if (match) return { ...match, perItemAmount: 1 };
          }
        } catch { /* ignore */ }
        return { id, name: `Item #${id}`, perItemAmount: 1 };
      }),
      // Names only, onto whatever the list holds by now: replacing the list here undid any item
      // added or removed while the lookups were still out.
    ).then((named) => {
      const nameOf = new Map(named.map((n: { id: number; name: string }) => [n.id, n.name]));
      setTrackedItems((prev) => prev.map((i) => (nameOf.has(i.id) && i.name === `Item #${i.id}` ? { ...i, name: nameOf.get(i.id)! } : i)));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Only drop/collection tiles restrict the list to loot — a gain tile is about items you make
  // or buy, so filtering those to drops would hide everything the tile is for. The caller can
  // override the flag to re-run a search the instant the toggle flips, before state settles.
  const searchItems = useCallback(async (query: string, loot = isDrop && dropsOnly) => {
    if (query.length < 2) {
      setItemResults([]);
      setFilteredToNothing(false);
      return;
    }
    setItemSearching(true);
    const filter = loot ? '&dropsOnly=1' : '';
    try {
      const res = await clanFetch(`${lookupApi}/items-search?q=${encodeURIComponent(query)}${filter}`);
      if (res.ok) {
        const results = await res.json();
        const existingIds = new Set(trackedItems.map((i) => i.id));
        const fresh = results.filter((r: { id: number }) => !existingIds.has(r.id));
        setItemResults(fresh);
        // Nothing matched *while filtered* — say so, rather than leaving an empty dropdown that
        // reads as "no such item".
        setFilteredToNothing(loot && fresh.length === 0);
      }
    } catch { /* ignore */ }
    setItemSearching(false);
  }, [trackedItems, isDrop, dropsOnly, lookupApi]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (itemSearchRef.current && !itemSearchRef.current.contains(e.target as Node)) {
        setShowItemDropdown(false);
      }
      if (npcSearchRef.current && !npcSearchRef.current.contains(e.target as Node)) {
        setShowNpcDropdown(false);
      }
      if (caSearchRef.current && !caSearchRef.current.contains(e.target as Node)) {
        setShowCaDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // NPC name search (kill tiles) — backed by the OSRS Wiki monster list. Excludes names
  // already added so the dropdown only offers new ones.
  const searchNpcs = useCallback(async (query: string) => {
    if (query.trim().length < 2) {
      setNpcResults([]);
      return;
    }
    setNpcSearching(true);
    try {
      const res = await clanFetch(`${lookupApi}/npc-search?q=${encodeURIComponent(query)}`);
      if (res.ok) {
        const results = (await res.json()) as { name: string }[];
        setNpcResults(
          results
            .map((r) => r.name)
            .filter((n) => !killPicks.some((p) => samePick(p, { name: n, key: hiscoresKeyForMonster(n) })))
            // A tile frozen on the hiscores can only take monsters the hiscores count.
            .filter((n) => frozenKillSource !== 'hiscores' || !!hiscoresKeyForMonster(n)),
        );
      }
    } catch { /* ignore */ }
    setNpcSearching(false);
  }, [killPicks, lookupApi, frozenKillSource]);

  // Hiscores bosses and counters matching the search box, offered above the wiki's monster hits so a
  // boss resolves to its hiscores entry rather than whatever the wiki calls the NPC.
  const hiscoresHits = useMemo(() => {
    const q = npcSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    return TRACKABLE_KC_OPTIONS.filter(
      (o) =>
        (o.label.toLowerCase().includes(q) || o.value.toLowerCase() === q || (o.keywords ?? []).some((k) => k.includes(q))) &&
        !killPicks.some((p) => p.key === o.value) &&
        // The plugin counts kills; a clue tier can't ride on a plugin-counted tile.
        !(frozenKillSource === 'plugin' && isActivityOnlyKey(o.value)),
    ).slice(0, 8);
  }, [npcSearch, killPicks, frozenKillSource]);

  // In-game counters (Hunter Rumours, Herbiboar, chests…) and raid mode names matching the search box.
  // Neither is in the wiki monster search nor (mostly) on the hiscores, so without this they were
  // only reachable through the collapsed quick-add lists below — typing "herbi" found nothing.
  const counterHits = useMemo(() => {
    const q = npcSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    const counters = frozenKillSource === 'hiscores'
      ? []
      : COUNTER_TARGETS.map((t) => ({ name: t.name, note: t.note }));
    const raids = RAID_KC_NAMES
      .filter((n) => frozenKillSource !== 'hiscores' || !!hiscoresKeyForMonster(n))
      .map((n) => ({ name: n, note: 'Raid — counts off the in-game completion line' }));
    return [...counters, ...raids]
      .filter((t) => t.name.toLowerCase().includes(q))
      .filter((t) => !killPicks.some((p) => samePick(p, { name: t.name, key: hiscoresKeyForMonster(t.name) })))
      // A raid the hiscores carry already shows under "On the hiscores" — don't list it twice.
      .filter((t) => !hiscoresHits.some((h) => h.value === hiscoresKeyForMonster(t.name)))
      .slice(0, 8);
  }, [npcSearch, killPicks, frozenKillSource, hiscoresHits]);

  /** Add a typed / wiki / quick-add name; a name the hiscores know is tagged with its key. */
  function addNpc(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const pick = { name: trimmed, key: hiscoresKeyForMonster(trimmed) };
    setKillPicks((prev) => (prev.some((p) => samePick(p, pick)) ? prev : [...prev, pick]));
  }
  /** Add a hiscores entry picked from the list, under the name the plugin's kill-count line uses. */
  function addKillKey(key: string) {
    const pick = { name: killLineNameForKey(key) ?? hiscoresKeyLabel(key), key };
    setKillPicks((prev) => (prev.some((p) => samePick(p, pick)) ? prev : [...prev, pick]));
  }
  function addAllNpcResults() {
    if (npcResults.length === 0) return;
    setKillPicks((prev) => {
      const merged = [...prev];
      for (const n of npcResults) {
        const pick = { name: n, key: hiscoresKeyForMonster(n) };
        if (!merged.some((p) => samePick(p, pick))) merged.push(pick);
      }
      return merged;
    });
    setNpcResults([]);
    setNpcSearch("");
    setShowNpcDropdown(false);
  }
  function removeKillPick(index: number) {
    setKillPicks((prev) => prev.filter((_, i) => i !== index));
  }
  const killPicked = (name: string) => killPicks.some((p) => samePick(p, { name, key: hiscoresKeyForMonster(name) }));

  // Switching kind wipes the other kinds' fields so a save can't smuggle stale data.
  function changeKind(next: TileKind) {
    setKind(next);
    setError(null);
    if (next === 'raid' || next === 'run') {
      // Raids and runs never share a tile: switching between them starts the picks over.
      const runs = isRunConditions(conditions);
      if (next === 'run' && !runs) setConditions((c) => ({ v: 1, ...(c.startCount ? { startCount: c.startCount } : {}), raids: [newRunPick()] }));
      else if (next === 'raid' && (runs || !conditions.raids?.length)) setConditions((c) => ({ ...c, ...conditionsFromSelection(undefined) }));
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
      if (!requiredAmount.trim()) setRequiredAmount('5');
    }
    // A new combo starts with two empty parts to fill in.
    if (next === 'combo' && comboParts.length === 0) setComboParts([blankPart(initial, 1), blankPart(initial, 2)]);
    // Fields not relevant to the destination kind are always cleared; each branch then
    // keeps only what it needs.
    if (next === 'skill') {
      setTrackedStat("");
      setStatGoal("");
      setTrackingMode("team");
      setRequiredAmount("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'drop' || next === 'collection') {
      setTrackedStat("");
      setStatGoal("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'kills') {
      // Keeps killPicks + killAmount — the kills kind's whole config.
      setTrackedStat("");
      setStatGoal("");
      setRequiredAmount("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'lap') {
      // Keeps lapCourses + requiredAmount — the lap kind's whole config.
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'pvp') {
      // Keeps pvpTargetMode/pvpRsnsText + requiredAmount — the pvp kind's whole config.
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'gain') {
      // Keeps trackedItems + requiredAmount — the gain kind's whole config.
      setTrackedStat("");
      setStatGoal("");
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'deathless') {
      // Keeps timedActivity (the raid), requiredAmount (runs) + party size.
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimeThresholdClock("");
      setLmsPlacementCap('1');
    } else if (next === 'diary') {
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'clog') {
      // Keeps requiredAmount; the clog fields are its own state and only reach a clog payload.
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'ca') {
      // Keeps caSelectors + requiredAmount — the CA kind's whole config.
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    } else if (next === 'timed') {
      setTrackedStat("");
      setStatGoal("");
      setRequiredAmount("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setLmsPlacementCap('1');
    } else if (next === 'lms') {
      setTrackedStat("");
      setStatGoal("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
      setValueGpText("");
    } else if (next === 'value') {
      setTrackedStat("");
      setStatGoal("");
      setRequiredAmount("");
      setTrackedItems([]);
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
      setLmsPlacementCap('1');
    } else {
      // standard
      setTrackedStat("");
      setStatGoal("");
      setRequiredAmount("");
      setTrackedItems([]);
      setSourceNpcsText("");
      setKillPicks([]);
      setDiarySelectors([]);
      setCaSelectors([]);
      setLapCourses([]);
      setTimedActivity("");
      setTimeThresholdClock("");
    }
  }

  function validate(): string | null {
    if (listKind) {
      const what = listKind === 'kills' ? 'monsters' : 'skills';
      if (listKeys.length < 2) return `Add at least two ${what} to count each one separately, or switch that off.`;
      if (listKeys.length > MAX_COMBO_PARTS) return `A tile can count up to ${MAX_COMBO_PARTS} ${what} separately.`;
      if (new Set(listKeys).size !== listKeys.length) return `Each of the ${what} can only be listed once.`;
      if (listKeys.some((k) => !(listGoal(k) >= 1))) return listKind === 'kills' ? 'Set how many kills each one needs (at least 1).' : 'Set an XP goal of at least 1 for each skill.';
      if (eachNeed.trim()) {
        const n = parseInt(eachNeed, 10);
        if (!Number.isInteger(n) || n < 1 || n > listKeys.length) return `"At least" must be between 1 and ${listKeys.length}, or blank for all of them.`;
      }
      if (listKind === 'kills') {
        for (const [i, pick] of killPicks.entries()) {
          const c = chooseKillSource([pick], eventStarted ? (listMeta.current.get(listKeys[i])?.source ?? frozenKillSource) : null, killPreferPlugin);
          if (!c.ok) return c.error;
        }
      }
      return null;
    }
    if (invosApply) {
      const invErr = invocationRuleError(toaInvos);
      if (invErr) return invErr;
    }
    if (kind === 'run') {
      if (!isRunConditions(conditions)) return 'Pick a run.';
      const amt = parseInt(requiredAmount || '1', 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set how many runs are needed (at least 1).';
    }
    if (kind === 'raid') {
      if (!conditions.raids?.length) return 'Pick at least one raid.';
      if (conditions.raids.some((p) => p.raid !== 'toa' && !(p.modes ?? []).length)) return 'Pick at least one mode for each raid.';
      const amt = parseInt(requiredAmount || '1', 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set how many clears are needed (at least 1).';
    }
    if (kind === 'combo') {
      if (comboParts.length < MIN_COMBO_PARTS || comboParts.length > MAX_COMBO_PARTS) {
        return `A combo needs ${MIN_COMBO_PARTS}–${MAX_COMBO_PARTS} parts.`;
      }
      if (comboRule.mode === 'nOf' && ((comboRule.n ?? 0) < 1 || (comboRule.n ?? 0) > comboParts.length)) {
        return `Pick how many of the ${comboParts.length} parts are needed.`;
      }
      if (comboParts.some((p) => p.comboWeight != null && (p.comboWeight <= 0 || p.comboWeight > 1))) {
        return 'A part’s weight must be more than 0 and at most 1.';
      }
    }
    if (kind === 'skill') {
      if (!trackedStat) return 'Pick a skill to track.';
      const goal = parseInt(statGoal, 10);
      if (!Number.isInteger(goal) || goal < 1) return 'Set an XP goal of at least 1.';
    }
    if (kind === 'drop') {
      const amt = parseInt(requiredAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set a required amount of at least 1.';
    }
    if ((kind === 'drop' || kind === 'collection' || kind === 'gain') && trackedItems.length > MAX_TRACKED_ITEMS) {
      return `A tile can track up to ${MAX_TRACKED_ITEMS} items — this one has ${trackedItems.length}.`;
    }
    if ((kind === 'drop' || kind === 'collection') && sourcesIncludeRaid(sourceNpcsText) && dropPartySize.trim()) {
      const size = parseInt(dropPartySize, 10);
      if (!Number.isInteger(size) || size < 1 || size > 100) return 'Party size must be between 1 and 100 (or blank for any).';
    }
    if (kind === 'collection') {
      if (trackedItems.length === 0) return 'Add at least one item to the collection.';
      if (trackedItems.some((i) => i.perItemAmount < 1)) return 'Each collection item needs a count of at least 1.';
    }
    if (kind === 'kills') {
      if (!killChoice.ok) return killChoice.error;
      const amt = parseInt(killAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set how many kills the tile needs (at least 1).';
    }
    if (kind === 'lap') {
      if (lapCourses.length === 0) return 'Add at least one agility course (or Sepulchre floor) to count.';
      const amt = parseInt(requiredAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return `Set a required ${lapNoun} count of at least 1.`;
    }
    if (kind === 'pvp') {
      if (pvpTargetMode === 'rsn' && !pvpRsnsText.split(',').some((s) => s.trim())) {
        return 'Name at least one player (RSN) whose death counts, or switch to rival-team kills.';
      }
      const amt = parseInt(requiredAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set a required kill count of at least 1.';
    }
    if (kind === 'diary') {
      if (diarySelectors.length === 0) return 'Add at least one diary (or "Any") to count completions for.';
      const amt = parseInt(requiredAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set a required completion count of at least 1.';
    }
    if (kind === 'clog') {
      const amt = requiredAmount.trim() ? parseInt(requiredAmount, 10) : null;
      if (clogMode === 'complete') {
        if (clogItemIds.length === 0) return 'Add a collection log page (or tick at least one item) to complete.';
        if (amt != null && (!Number.isInteger(amt) || amt < 1 || amt > Math.max(1, clogPages.length))) return `Pages needed must be between 1 and ${Math.max(1, clogPages.length)} (blank = all).`;
      } else {
        if (amt == null || !Number.isInteger(amt) || amt < 1) return 'Set how many new slots are needed (at least 1).';
        if (clogPages.length > 0 && clogItemIds.length === 0) return 'Every item is unticked — tick at least one, or remove the page to count any page.';
        if (clogItemIds.length > 0 && amt > clogItemIds.length) return `Only ${clogItemIds.length} items are chosen — ask for at most ${clogItemIds.length} new slots.`;
      }
    }
    if (kind === 'ca') {
      if (caSelectors.length === 0) return 'Add at least one combat task (or an "Any <tier>" wildcard) to count completions for.';
      const amt = parseInt(requiredAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set a required completion count of at least 1.';
    }
    if (kind === 'gain') {
      if (trackedItems.length === 0) return 'Add at least one item to count gains for.';
      const amt = parseInt(requiredAmount, 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set how many must be gained (at least 1).';
    }
    if (kind === 'timed' && parseTrialRankTile(timedActivity)) {
      // Barracuda Trials rank tile: the rank is the gate, so no time cap — just how many runs.
      const runs = parseInt(requiredAmount || '1', 10);
      if (!Number.isInteger(runs) || runs < 1 || runs > 10000) return 'Set how many runs at this rank are needed (at least 1).';
    } else if (kind === 'timed') {
      if (!timedActivity.trim()) return 'Name the activity to time (e.g. Inferno).';
      const secs = clockToSeconds(timeThresholdClock);
      if (secs == null || secs < 1) return 'Set a time cap as mm:ss (e.g. 30:00) or seconds.';
      if (secs > 86400) return 'Time cap cannot exceed 24 hours.';
      if (timedPartySize.trim()) {
        const size = parseInt(timedPartySize, 10);
        if (!Number.isInteger(size) || size < 1 || size > 100) return 'Party size must be between 1 and 100 (or blank for any).';
      }
    }
    if ((kind === 'timed' || kind === 'deathless') && activityIsToa(timedActivity) && minRaidLevel.trim()) {
      const level = parseInt(minRaidLevel, 10);
      if (!Number.isInteger(level) || level < 1 || level > 600) return 'Raid level must be between 1 and 600 (or blank for any).';
    }
    if (kind === 'deathless' && deathlessTeam === 'min') {
      const n = parseInt(coopMinMembers, 10);
      if (!Number.isInteger(n) || n < 2 || n > 50) return 'Set how many teammates must be in the raid (2–50).';
    }
    if (kind === 'deathless') {
      if (!timedActivity.trim()) return 'Pick the raid this tile is for (e.g. Theatre of Blood).';
      const amt = parseInt(requiredAmount || '1', 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set how many deathless runs are needed (at least 1).';
      if (deathlessPartySize.trim()) {
        const size = parseInt(deathlessPartySize, 10);
        if (!Number.isInteger(size) || size < 1 || size > 100) return 'Party size must be between 1 and 100 (or blank for any).';
      }
    }
    if (kind === 'lms') {
      const cap = parseInt(lmsPlacementCap, 10);
      if (!Number.isInteger(cap) || cap < 1 || cap > 24) return 'Set a placement cap between 1 (win) and 24.';
      const amt = parseInt(requiredAmount || '1', 10);
      if (!Number.isInteger(amt) || amt < 1) return 'Set how many qualifying games are needed (at least 1).';
    }
    if (kind === 'value') {
      if (parseGp(valueGpText) == null) return 'Set a haul value like 5m, 500k, or 5000000.';
    }
    if (effortSkillRating && (!Number.isInteger(Number(effortSkillRating)) || Number(effortSkillRating) < 0 || Number(effortSkillRating) > 5)) {
      return 'Effort skill rating must be an integer from 0 to 5.';
    }
    if (effortExpectedHours && (!Number.isFinite(Number(effortExpectedHours)) || Number(effortExpectedHours) <= 0 || Number(effortExpectedHours) > 100000)) {
      return 'Expected effort must be greater than 0 and at most 100,000 hours.';
    }
    if ((effortUniqueDenominator || effortCompletionMinutes || effortRaidLevel) && !effortRaidMode) {
      return 'Choose a raid mode for the raid effort assumptions.';
    }
    if (effortUniqueDenominator && (!Number.isFinite(Number(effortUniqueDenominator)) || Number(effortUniqueDenominator) <= 1)) {
      return 'Personal unique rate must be a denominator greater than 1.';
    }
    if (effortCompletionMinutes && (!Number.isFinite(Number(effortCompletionMinutes)) || Number(effortCompletionMinutes) <= 0)) {
      return 'Expected completion minutes must be greater than 0.';
    }
    if (effortRaidLevel && (!Number.isInteger(Number(effortRaidLevel)) || Number(effortRaidLevel) < 0 || Number(effortRaidLevel) > 1000)) {
      return 'Raid level must be an integer from 0 to 1,000.';
    }
    return null;
  }

  // The payload a save would send, built from the live form. Also the unsaved-changes snapshot: the tile is
  // dirty while this differs from the one taken once the editor settled (see below).
  function buildPayload(): Record<string, unknown> {
    // Build a payload that sets exactly this kind's fields and explicitly NULLs the rest,
    // so the row is always internally consistent.
    const payload: Record<string, unknown> = {
      tileId,
      baseUpdatedAt: baseStamp,
      // Signals the server to unlock label/kind/required-amount on a live board (admin-only,
      // recorded as a live override). Ignored before start and for non-admins.
      liveOverride: canOverride && liveOverride,
      label: label || undefined,
      description: description || null,
      optional,
      lottery,
      autoTrackDisabled,
      points: points ? Math.max(0, parseInt(points, 10) || 0) : 1,
      effortConfig: {
        ...(effortSkillRating ? { skillRating: Number(effortSkillRating) } : {}),
        ...(effortExpectedHours ? { expectedHours: Number(effortExpectedHours) } : {}),
        ...(effortLockPoints ? { lockPoints: true } : {}),
        ...(effortRaidMode ? {
          raid: {
            mode: effortRaidMode,
            ...(effortUniqueDenominator ? { uniqueDenominator: Number(effortUniqueDenominator) } : {}),
            ...(effortCompletionMinutes ? { completionMinutes: Number(effortCompletionMinutes) } : {}),
            ...(effortRaidLevel ? { raidLevel: Number(effortRaidLevel) } : {}),
          },
        } : {}),
      },
      category: category.trim() || null,
      ...(asPart ? {} : { icon: iconUrl }),
      // A counter's cap rides only a plugin kills tile (lib/tileCaps); cleared on every other kind.
      capBy: isKill && capBy.length > 0 ? capBy : null,
      // A combo's rule and parts (lib/combo) — the parts saved with it, each its own tile row.
      comboRule: isCombo ? comboRule : null,
      ...(isCombo ? { parts: comboParts.map((p) => partPayload(p, comboRule.mode)) } : {}),
      // Mission flag + per-mission scoring (assembled below; null-rules on a normal tile).
      mission,
      missionRules: buildMissionRules(),
      // defaults — overridden per kind below
      tileType: isCombo ? 'combo' : isDrop ? 'drop' : isKill ? 'kill' : isLap ? 'lap' : isPvp ? 'pvp' : isGain ? 'gain' : isTimed ? 'timed' : isDeathless ? 'deathless' : isRaid ? 'raid' : isLms ? 'lms' : isValue ? (valueMode === 'total' ? 'valuetotal' : 'value') : isDiary ? 'diary' : isCa ? 'ca' : isClog ? 'clog' : 'standard',
      trackedStat: null,
      statType: null,
      statGoal: null,
      statBasis: 'gain',
      trackingMode: 'team',
      requiredAmount: null,
      trackedItemIds: null,
      itemRequirements: null,
      // Cleared by default so switching a collection to another kind doesn't leave a stale
      // set mode behind; the collection branch sets it.
      groupMode: null,
      setsRequired: null,
      countMode: null,
      // Same: only drop-shaped tiles carry a per-kill cap, only kill tiles carry shared-kill rules.
      perKillCap: null,
      coopCredit: null,
      coopMinMembers: null,
      sourceNpcs: null,
      targetNpcs: null,
      timedActivity: null,
      timeThresholdSeconds: null,
      partySize: null,
      minRaidLevel: null,
      partyTeamOnly: null,
      // Cleared by default so switching away from PvP drops any stale floor; the pvp branch sets it.
      pvpMinLootValue: null,
      // Set below for the kinds that carry conditions; every other kind saves none.
      conditions: null,
    };

    if (listActive && listKind) {
      // A list tile saves as a combo of one part per entry (lib/listTile); the editor reads it back as this kind.
      payload.tileType = 'combo';
      payload.comboRule = listRule(listKind, parseInt(eachNeed, 10) || 0, listKeys.length);
      payload.parts = listParts();
      payload.capBy = null;
    } else if (isStat) {
      // A skill tile, or a kills tile whose monsters are all on the hiscores (statType 'boss').
      const killsOnHiscores = kind === 'kills' && killChoice.ok && killChoice.source === 'hiscores';
      payload.statType = kind === 'skill' ? 'skill' : 'boss';
      payload.trackedStat = killsOnHiscores ? killChoice.trackedStat : trackedStat;
      payload.statGoal = parseInt(killsOnHiscores ? killAmount : statGoal, 10);
      payload.statBasis = statBasis;
      // A milestone is settled per member — a team's lifetime totals summed together are
      // meaningless — so persist the mode the server will actually use rather than leaving a
      // 'team' behind that the editor no longer shows.
      payload.trackingMode = statBasis === 'milestone' ? 'individual' : trackingMode;
    } else if (kind === 'collection') {
      payload.perKillCap = oncePerKill ? 1 : null;
      payload.itemRequirements = trackedItems.map((i) => {
        const g = i.group?.trim() || null;
        const key = g?.toLowerCase();
        const require = key ? groupRequires[key] : undefined;
        return {
          itemId: i.id,
          name: i.name,
          requiredAmount: i.perItemAmount,
          group: g,
          // Written on every row of the set (the reader takes the strictest); null = the whole set.
          groupRequire: g && require && require >= 1 ? require : null,
        };
      });
      payload.groupMode = groupMode;
      // Only 'any' mode counts sets, and only once there are sets to count.
      payload.setsRequired = groupMode === 'any' && collectionGroups.length > 0 && setsRequired > 1 ? setsRequired : null;
    } else if (kind === 'drop') {
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : null;
      payload.trackedItemIds = trackedItems.length > 0 ? trackedItems.map((i) => i.id) : null;
      payload.countMode = countMode === 'distinct' && trackedItems.length > 1 ? 'distinct' : null;
      payload.perKillCap = oncePerKill ? 1 : null;
    } else if (isKill && killChoice.ok && killChoice.source === 'plugin') {
      payload.requiredAmount = killAmount ? parseInt(killAmount, 10) : null;
      payload.targetNpcs = killChoice.targetNpcs;
      payload.trackingMode = trackingMode;
      payload.coopCredit = coopPerKill ? 'per-kill' : null;
      payload.coopMinMembers = coopMinMembers.trim() ? parseInt(coopMinMembers, 10) : null;
    } else if (kind === 'lap') {
      // Course names ride the targetNpcs column (the lap tileType reinterprets it), matched
      // verbatim against the game's lap-counter line — so canonicalise anything hand-typed.
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : null;
      payload.targetNpcs = lapCourses.map(canonicalAgilityCourse);
      payload.trackingMode = trackingMode;
    } else if (kind === 'pvp') {
      // PvP selectors ride the targetNpcs column — 'any' (any player), 'team:other', or
      // 'rsn:<name>' entries.
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : null;
      payload.targetNpcs =
        pvpTargetMode === 'rsn'
          ? pvpRsnsText.split(',').map((s) => s.trim()).filter(Boolean).map((n) => `rsn:${n}`)
          : pvpTargetMode === 'anyone'
            ? ['any']
            : ['team:other'];
      payload.trackingMode = trackingMode;
      // Optional min-loot floor (gp) — parseGp accepts 5m/500k shorthand; blank/invalid = 0 (none).
      payload.pvpMinLootValue = pvpMinLootText.trim() ? parseGp(pvpMinLootText) : null;
    } else if (kind === 'diary') {
      // Diary selectors ride in the targetNpcs column — the diary tileType reinterprets it.
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : null;
      payload.targetNpcs = diarySelectors;
      payload.trackingMode = trackingMode;
    } else if (kind === 'clog') {
      // Collection log (lib/clogTiles): the chosen items ARE the pool; pages are kept as labels.
      payload.countMode = clogMode;
      payload.targetNpcs = clogPages.length > 0 ? clogPages : null;
      payload.trackedItemIds = clogItemIds.length > 0 ? clogItemIds : null;
      payload.requiredAmount = requiredAmount.trim() ? parseInt(requiredAmount, 10) : null;
      payload.trackingMode = trackingMode;
    } else if (kind === 'ca') {
      // CA selectors (task names / "Any <Tier>") likewise ride in targetNpcs.
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : null;
      payload.targetNpcs = caSelectors;
      payload.trackingMode = trackingMode;
    } else if (kind === 'gain') {
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : null;
      payload.trackedItemIds = trackedItems.length > 0 ? trackedItems.map((i) => i.id) : null;
      payload.trackingMode = trackingMode;
    } else if (kind === 'timed' && parseTrialRankTile(timedActivity)) {
      // Barracuda Trials rank tile: gated on the exact rank (no cap); requiredAmount = runs needed.
      payload.timedActivity = timedActivity.trim();
      payload.timeThresholdSeconds = null;
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : 1;
      payload.trackingMode = trackingMode;
      payload.partySize = null;
      payload.minRaidLevel = null;
    } else if (kind === 'timed') {
      payload.timedActivity = timedActivity.trim();
      payload.timeThresholdSeconds = clockToSeconds(timeThresholdClock);
      // Party gate only makes sense where the plugin can see a party — the raids.
      payload.partySize = activityIsRaid(timedActivity) && timedPartySize.trim()
        ? parseInt(timedPartySize, 10)
        : null;
      payload.minRaidLevel = activityIsToa(timedActivity) && minRaidLevel.trim() ? parseInt(minRaidLevel, 10) : null;
    } else if (kind === 'deathless') {
      // The raid rides the timedActivity column; requiredAmount = deathless runs needed;
      // an exact party size (optional) rides timeThresholdSeconds, like the LMS cap.
      payload.timedActivity = timedActivity.trim();
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : 1;
      payload.timeThresholdSeconds = deathlessPartySize.trim() ? parseInt(deathlessPartySize, 10) : null;
      payload.minRaidLevel = activityIsToa(timedActivity) && minRaidLevel.trim() ? parseInt(minRaidLevel, 10) : null;
      // Who may be in the run, and what a run several teammates finished together is worth — the
      // same shared-kill rules as a kill tile (lib/coopRuns), judged on deathless runs.
      payload.partyTeamOnly = teamPlay && deathlessTeam === 'all';
      payload.coopMinMembers = teamPlay && deathlessTeam === 'min' && coopMinMembers.trim() ? parseInt(coopMinMembers, 10) : null;
      payload.coopCredit = teamPlay && coopPerKill ? 'per-kill' : null;
    } else if (kind === 'lms') {
      // The placement cap rides the timeThresholdSeconds column; requiredAmount = games.
      payload.timeThresholdSeconds = parseInt(lmsPlacementCap, 10);
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : 1;
    } else if (kind === 'value') {
      // The gp threshold rides the requiredAmount column; sources ride sourceNpcs.
      payload.requiredAmount = parseGp(valueGpText);
    }

    if (isRaid) {
      payload.requiredAmount = requiredAmount ? parseInt(requiredAmount, 10) : 1;
      payload.conditions = normalizeConditions(conditions);
    } else if (kind === 'kills' && !listActive && (conditions.startCount || conditions.streak)) {
      payload.conditions = { v: 1, ...(conditions.startCount ? { startCount: conditions.startCount } : {}), ...(conditions.streak ? { streak: conditions.streak } : {}) };
    } else if (kind === 'drop' && conditions.toaLevel) {
      payload.conditions = normalizeConditions({ v: 1, toaLevel: conditions.toaLevel });
    }
    // A kill, timed or raid tile may compete and set gear rules; every other kind clears them.
    const fights = isRaid || isTimed || (isKill && !listActive);
    // Only the factors that fit the tile's content are kept (a raid's deaths go on an Inferno).
    const fightKind = isRaid ? 'raid' : isTimed ? 'timed' : 'kill';
    // A measure this kind can't take (a challenge's default Fastest on a kill tile) falls back to Most.
    payload.compete = fights && compete ? (competeError(fightKind, compete) ? (competeError(fightKind, 'most') ? null : 'most') : compete) : null;
    payload.places = fights && compete ? parsePlaces(places) : null;
    payload.scoring = fights && compete === 'score' ? normalizeScoreRule(fitRule(scoring, factorsFor(contentFor(fightKind, conditions, timedActivity)))) : null;
    const gear = fights ? normalizeGearRules(gearRules) : null;
    // The gear rules come from their own fields, never left over in the raid draft.
    const rest = payload.conditions as TileConditions | null | undefined;
    if (rest) delete rest.gear;
    if (gear) payload.conditions = { ...(rest ?? { v: 1 }), gear };
    // ToA invocation rules, likewise from their own fields; any other kind clears them.
    const invos = invosApply ? normalizeInvocationRule(toaInvos) : null;
    const withInvos = payload.conditions as TileConditions | null | undefined;
    if (withInvos) delete withInvos.toaInvos;
    if (invos) payload.conditions = { ...(withInvos ?? { v: 1 }), toaInvos: invos };

    if (isDrop || isValue) {
      const npcs = sourceNpcsText.split(',').map((s) => s.trim()).filter(Boolean);
      payload.sourceNpcs = npcs.length > 0 ? npcs : null;
    }
    if (isDrop) {
      // Optional raid party-size gate ("solo Cursed phalanx") — rides timeThresholdSeconds.
      // Only persisted while a raid source backs it; without one the plugin could never
      // know the party size and the tile would silently stop counting.
      payload.timeThresholdSeconds = sourcesIncludeRaid(sourceNpcsText) && dropPartySize.trim()
        ? parseInt(dropPartySize, 10)
        : null;
    }
    return payload;
  }

  // Unsaved-changes guard, per tile (the editor is keyed per tile, so every tile opened starts fresh).
  // Several fields hydrate asynchronously after open (tracked-item names, CA tasks, kill-count lookups), so the
  // baseline is NOT the first render: it follows the form until the first user interaction, then freezes.
  // Dirty = the save payload now differs from that baseline; changing a value back is clean again.
  const touched = useRef(false);
  const [baseline, setBaseline] = useState<string | null>(null);
  let payloadKey: string | null = null;
  try {
    const { baseUpdatedAt: _stamp, ...rest } = buildPayload();
    void _stamp;
    payloadKey = stableKey(rest);
  } catch {
    payloadKey = null; // a half-typed value the payload can't express yet: not comparable, never flagged
  }
  useEffect(() => {
    if (!touched.current && payloadKey !== null) setBaseline(payloadKey);
  }, [payloadKey]);
  const tileDirty = !asPart && baseline !== null && payloadKey !== null && payloadKey !== baseline;
  useUnsavedChanges(tileDirty);
  const markTouched = () => {
    touched.current = true;
  };
  // After a successful save the saved form is the baseline; anything the server hands back re-settles it.
  function markTileSaved() {
    touched.current = false;
    setBaseline(payloadKey);
  }

  // Finishing a part saves the whole combo (parts are only written with it) — quietly, editor left open.
  const autoSave = useRef(false);
  useEffect(() => {
    if (!autoSave.current) return;
    autoSave.current = false;
    void handleSave(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comboParts]);

  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = () => void handleSave();
    return () => {
      saveRef.current = null;
    };
  });

  async function handleSave(quiet = false) {
    const err = validate();
    if (err) {
      if (!quiet) setError(err);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const payload = buildPayload();

      // Detached mode: the caller owns the write (library tasks have no event or tile row).
      if (onSave) {
        const saved = await onSave(payload);
        if (saved) {
          setBaseStamp(saved.updatedAt ?? null);
          markTileSaved();
          onSaved(saved);
        } else {
          setError('Could not save — try again.');
        }
        return; // the finally below clears `saving`
      }

      const res = await clanFetch(`/api/events/${eventId}/tiles`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const updated = await res.json();
        setBaseStamp(updated.updatedAt ?? null);
        markTileSaved();
        (quiet ? onAutoSaved : onSaved)?.({
          icon: updated.icon ?? null,
          label: updated.label,
          description: updated.description,
          tileType: updated.tileType,
          requiredAmount: updated.requiredAmount,
          trackedStat: updated.trackedStat,
          statType: updated.statType,
          statGoal: updated.statGoal,
          statBasis: updated.statBasis,
          trackingMode: updated.trackingMode,
          optional: !!updated.optional,
          lottery: !!updated.lottery,
          autoTrackDisabled: !!updated.autoTrackDisabled,
          trackedItemIds: updated.trackedItemIds ? JSON.parse(updated.trackedItemIds) : null,
          itemRequirements: updated.itemRequirements ? JSON.parse(updated.itemRequirements) : null,
          points: updated.points ?? 1,
          effortConfig: parseTileEffortConfig(updated.effortConfig),
          category: updated.category ?? null,
          sourceNpcs: updated.sourceNpcs ? JSON.parse(updated.sourceNpcs) : null,
          targetNpcs: updated.targetNpcs ? JSON.parse(updated.targetNpcs) : null,
          timedActivity: updated.timedActivity ?? null,
          timeThresholdSeconds: updated.timeThresholdSeconds ?? null,
          partySize: updated.partySize ?? null,
          minRaidLevel: updated.minRaidLevel ?? null,
          partyTeamOnly: !!updated.partyTeamOnly,
          conditions: parseConditions(updated.conditions),
          compete: updated.compete ?? null,
          places: parsePlaces(updated.places),
          scoring: updated.scoring ? JSON.parse(updated.scoring) : null,
          mission: !!updated.mission,
          missionRules: updated.rules ? parseTileMissionRules(updated.rules) : null,
          capBy: updated.capBy ? JSON.parse(updated.capBy) : null,
          comboRule: updated.comboRule ? parseComboRule(updated.comboRule) : null,
          parts: Array.isArray(updated.parts) ? updated.parts.map(rowToPartConfig) : null,
          updatedAt: updated.updatedAt ?? null,
        });
        if (Array.isArray(updated.parts)) {
          // A list tile's new parts now have ids: the next save must update them, not replace them.
          const again = readListTile({ tileType: 'combo', comboRule: updated.comboRule ? parseComboRule(updated.comboRule) : null, parts: updated.parts.map(rowToPartConfig) } as TileConfig);
          if (again) listMeta.current = new Map(again.entries.map((e) => [e.key, e]));
          const rows = draftsFromParts(updated.parts.map(rowToPartConfig));
          setComboParts((prev) => rows.map((r, i) => (prev[i] ? { ...r, key: prev[i].key } : r)));
        }
      } else {
        const data = await res.json().catch(() => ({}));
        setError(
          res.status === 409
            ? data.error || 'Someone else saved this tile while you were editing — reopen it to load their version.'
            : data.error || 'Could not save tile.',
        );
      }
    } finally {
      setSaving(false);
    }
  }

  // Light heads-up: a count in the title that doesn't line up with the tile's target amount. Scoped
  // to the field each kind actually uses (statGoal for skill/boss, gp for value, requiredAmount for
  // the count kinds), and only when the target isn't mentioned in the title OR description.
  const amountTarget = useMemo(() => {
    let target: number | null = null;
    if (kind === 'skill') target = parseAmountToken(statGoal);
    else if (kind === 'kills') target = parseAmountToken(killAmount);
    else if (kind === 'value') target = parseAmountToken(valueGpText);
    else if (['drop', 'lap', 'pvp', 'gain', 'deathless', 'lms'].includes(kind)) target = parseAmountToken(requiredAmount);
    return target != null && target > 0 ? target : null;
  }, [kind, requiredAmount, statGoal, killAmount, valueGpText]);

  // Editing the amount re-writes the number in the title and description when they carried the old
  // one (they were generated from it). Text that never mentioned it was written by hand: it is left
  // alone and the hint below says so. The last real amount is kept across an empty box mid-typing.
  const lastAmount = useRef<number | null>(amountTarget);
  const [leftAsWritten, setLeftAsWritten] = useState(false);
  useEffect(() => {
    const prev = lastAmount.current;
    if (amountTarget == null) return;
    lastAmount.current = amountTarget;
    if (prev == null || prev === amountTarget || locked) return;
    const nextLabel = retitleForAmount(label, prev, amountTarget);
    const nextDesc = retitleForAmount(description, prev, amountTarget);
    if (nextLabel != null) setLabel(nextLabel);
    if (nextDesc != null) setDescription(nextDesc);
    setLeftAsWritten(nextLabel == null && nextDesc == null);
    // Only the amount triggers this; label/description are read as they stand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountTarget]);

  const amountWarning = useMemo(() => {
    const target = amountTarget;
    if (target == null) return null;
    const labelNums = extractCountLikeNumbers(label);
    if (labelNums.length === 0) return null;
    const allNums = [...labelNums, ...extractCountLikeNumbers(description)];
    if (allNums.includes(target)) return null;
    const titleNum = labelNums.find((n) => n !== target) ?? labelNums[0];
    return { titleNum, target };
  }, [amountTarget, label, description]);

  return (
    <div
      className="space-y-3"
      onInputCapture={markTouched}
      onChangeCapture={markTouched}
      onKeyDownCapture={markTouched}
      onPointerDownCapture={markTouched}
    >
      {/* Admin live-event override — unlocks the normally-frozen fields on a running board. Only
          rendered to admins after the event has started. */}
      {canOverride && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <Checkbox
            checked={liveOverride}
            onChange={setLiveOverride}
            tone="amber"
            className="text-amber-200"
            label="🔓 Override live-event lock (admin)"
            description={
              <span className="text-amber-200/80">
                Unlock this tile’s label, kind and required amount to fix a misconfigured tile on the
                running board. The change is recorded as a{' '}
                <span className="font-semibold">live override</span> in the tile history. If you lower a
                required amount, press <span className="font-semibold">Recheck all tiles</span> on the
                event&rsquo;s home page afterwards — teams already at the new target complete retroactively.
              </span>
            }
          />
        </div>
      )}

      {/* Tile kind — the single source of truth for what this tile is */}
      <div>
        <label className="block text-xs text-text-muted mb-1">{eventStarted || lookupApi !== "/api/admin" ? "Tile kind" : "Kind — set for you when you pick a task above"}</label>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {KINDS.filter((k) => !(asPart && k.key === 'combo')).map((k) => (
            <button
              key={k.key}
              type="button"
              onClick={() => changeKind(k.key)}
              disabled={locked}
              // Hover any kind (not just the selected one) to read what it does + how it's tracked.
              title={k.blurb}
              // Centred text on a floor height set to the TWO-line case. Three of these labels wrap
              // ("Item set (X each)", "Agility laps & floors", "LMS placement"), and a grid row
              // stretches to its tallest item — so with a one-line floor those rows came out 4px
              // taller than the rest and the block read as ragged. Sizing every button for two lines
              // is what makes the grid uniform.
              className={`flex min-h-[2.75rem] items-center justify-center rounded border px-2 py-1.5 text-center text-xs leading-tight transition-colors disabled:opacity-50 ${
                kind === k.key
                  ? 'bg-gold/20 border-gold text-gold'
                  : 'border-card-border text-text-muted hover:border-gold/50'
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-text-muted mt-1 leading-relaxed">
          {KINDS.find((k) => k.key === kind)?.blurb}
          {locked && ` · ${lockNote}`}
        </p>
      </div>

      {/* Label */}
      <div>
        <label className="block text-xs text-text-muted mb-1">Label</label>
        <Input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          disabled={locked}
          placeholder={suggestedName ?? undefined}
          className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
        />
        {!label.trim() && suggestedName && !locked && (
          <SmartTip text={`Suggested: ${suggestedName}`} action="Use it" onAction={() => setLabel(suggestedName)} />
        )}
        {locked && <p className="text-[10px] text-text-muted mt-0.5">{lockNote}</p>}
      </div>

      {/* Description */}
      <div>
        <label className="block text-xs text-text-muted mb-1">Description</label>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={2}
          className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground resize-y"
          placeholder="Tile description..."
        />
      </div>

      {/* Light mismatch hint — a number in the title that doesn't match the target amount. */}
      {amountWarning && (
        <div className="flex items-start gap-2 rounded-lg border border-yellow-500/25 bg-yellow-500/5 px-3 py-2 text-xs text-yellow-200/90">
          <span aria-hidden>⚠️</span>
          <span>
            The title mentions <strong>{amountWarning.titleNum.toLocaleString()}</strong>, but this tile&apos;s amount is set
            to <strong>{amountWarning.target.toLocaleString()}</strong>. Double-check they should match.
            {leftAsWritten && ' Your own wording was left as you wrote it.'}
          </span>
        </div>
      )}

      {/* Point value (points events only) — picked by difficulty tier, with the raw number
          alongside for fine-tuning. Choosing a tier sets the band's floor; typing a number
          snaps the tier picker to whichever band it falls in. */}
      {pointsMode && !asPart && (
        <div>
          <label className="block text-xs text-text-muted mb-1">
            Difficulty &amp; Points <span className="text-text-muted/60">(score awarded on completion)</span>
          </label>
          <div className="flex gap-2">
            <Select
              className="flex-1"
              ariaLabel="Difficulty tier"
              value={tileTierKey(parseInt(points, 10) || 0, bands) ?? ''}
              onChange={(key) => {
                const band = bands.find((b) => b.key === key);
                if (band) setPoints(String(Math.max(1, band.min)));
              }}
              options={bands.map((b, i) => ({
                value: b.key,
                label: `${b.label} · ${b.min}${i < bands.length - 1 ? `–${bands[i + 1].min - 1}` : '+'} pts`,
                dot: tierColor(i, bands.length),
              }))}
            />
            <Input
              type="number"
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              min="0"
              placeholder="e.g. 10"
              className="w-24 shrink-0"
              aria-label="Point value"
            />
          </div>
          <p className="text-[10px] text-text-muted mt-0.5">
            Tiers are your bands from Rules &amp; scoring — picking one sets its base points. The exact
            number still decides standings (sum of completed tiles) and can be fine-tuned freely.
          </p>
        </div>
      )}

      {/* Category — a tile can carry several tags (stored comma-separated), so it shows up
          under every matching filter on the board and in the plugin (e.g. Inferno + PvM). */}
      {!asPart && (
      <div>
        <label className="block text-xs text-text-muted mb-1">
          Categories <span className="text-text-muted/60">(tags — Enter or comma adds; a tile can have several, e.g. Inferno + PvM)</span>
        </label>
        <ChipsInput
          value={splitCategories(category)}
          onChange={(tags) => setCategory(tags.join(', '))}
          placeholder="e.g. GWD"
          ariaLabel="Category tags"
          suggestions={categorySuggestions}
        />
      </div>
      )}

      {/* ---- COMBO (lib/combo): the rule and the parts ---- */}
      {isCombo && (
        <ComboPartsField
          rule={comboRule}
          onRule={setComboRule}
          parts={comboParts}
          onParts={setComboParts}
          onPartDone={onSave ? undefined : () => { autoSave.current = true; }}
          base={initial}
          locked={locked}
          eventStarted={eventStarted}
          isAdmin={isAdmin}
          teamPlay={teamPlay}
          solo={trackingMode === 'individual'}
        />
      )}

      {/* ---- SKILL XP (hiscores) ---- */}
      {kind === 'skill' && (
        <div className="space-y-3 rounded-lg border border-gold/20 bg-gold/5 p-3">
          {!eachOn && (
            <div>
              <label className="block text-xs text-text-muted mb-1">Skill</label>
              <Select
                value={trackedStat}
                onChange={setTrackedStat}
                placeholder="Select a skill..."
                ariaLabel="Skill"
                options={SKILLS.map((key) => ({ value: key, label: SKILL_LABELS[key] || key, keywords: SKILL_ALIASES[key] }))}
              />
            </div>
          )}
          {eachOn && (
            <div>
              <label className="block text-xs text-text-muted mb-1">Skills</label>
              <Select
                value=""
                onChange={(key) => key && setEachSkills((prev) => (prev.includes(key) ? prev : [...prev, key]))}
                placeholder="Add a skill..."
                ariaLabel="Add a skill"
                disabled={locked}
                options={SKILLS.filter((key) => !eachSkills.includes(key)).map((key) => ({ value: key, label: SKILL_LABELS[key] || key, keywords: SKILL_ALIASES[key] }))}
              />
            </div>
          )}
          {!asPart && (
            <ListOptions
              on={eachOn}
              onToggle={(on) => {
                setEachOn(on);
                // Carry the one picked skill into the list (and the first back out of it).
                if (on && trackedStat && !eachSkills.includes(trackedStat)) setEachSkills((prev) => [trackedStat, ...prev]);
                if (!on && !trackedStat && eachSkills[0]) setTrackedStat(eachSkills[0]);
              }}
              need={eachNeed}
              onNeed={setEachNeed}
              locked={locked}
              noun="skill"
              entries={eachSkills.map((key) => ({ key, name: SKILL_LABELS[key] || key }))}
              goals={eachGoals}
              onGoal={(key, v) => setEachGoals((g) => ({ ...g, [key]: v }))}
              onRemove={locked ? undefined : (key) => setEachSkills((prev) => prev.filter((k) => k !== key))}
              shared={statGoal}
              unit="XP"
            />
          )}

          <div>
            <label className="block text-xs text-text-muted mb-1">{eachOn ? 'Goal (XP) for each' : 'Goal (XP)'}</label>
            <Input
              type="number"
              value={statGoal}
              onChange={(e) => setStatGoal(e.target.value)}
              placeholder="e.g. 1000000"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              min="1"
            />
          </div>

          <StatBasisField value={statBasis} onChange={setStatBasis} unit="XP" />

          {/* A milestone is per member by definition, so the Team/Solo question doesn't apply. */}
          {statBasis !== 'milestone' && (
            <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="gains" goal="goal" teamPlay={teamPlay} />
          )}
        </div>
      )}

      {/* ---- DROP KINDS (drop / collection) ---- */}
      {isDrop && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          {/* What members will read — the exact sentence the board and the RuneLite sidebar show. */}
          {(() => {
            const rule = trackedItems.length > 0
              ? howItCounts({
                  tileType: 'drop',
                  requiredAmount: kind === 'drop' ? (parseInt(requiredAmount, 10) || 1) : null,
                  poolSize: trackedItems.length,
                  countMode,
                  itemRequirements: isCollection ? collectionRequirements : null,
                  groupMode,
                  setsRequired: groupMode === 'any' ? setsRequired : null,
                })
              : null;
            return rule ? (
              <div className="rounded-md border border-gold/30 bg-gold/10 px-2.5 py-2">
                <p className="text-[10px] uppercase tracking-wide text-text-muted mb-0.5">Members will read</p>
                <p className="text-xs font-medium text-gold">{rule}</p>
              </div>
            ) : null;
          })()}
          {/* Which item first, then how many — the item is the task; the amount qualifies it. */}
          <div>
            <label className="block text-xs text-text-muted mb-1">
              {isCollection ? 'Set Items (count per item)' : 'Tracked Items'}
              <span className="text-text-muted/60 ml-1">(RuneLite plugin auto-detects these drops)</span>
              {trackedItems.length > 1 && (
                <span className={`ml-1 ${trackedItems.length > MAX_TRACKED_ITEMS ? 'text-accent-red' : 'text-text-muted/60'}`}>
                  · {trackedItems.length}/{MAX_TRACKED_ITEMS}
                </span>
              )}
            </label>

            {trackedItems.length > 0 && (
              <div className="space-y-1.5 mb-2 max-h-80 overflow-y-auto pr-1">
                {trackedItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 px-2 py-1.5 text-xs rounded bg-accent-green/15 border border-accent-green/30 text-accent-green-light"
                  >
                    <span className="flex-1 min-w-0 truncate">
                      {item.name}
                      <span className="text-text-muted/60 ml-1">#{item.id}</span>
                      {versionNote(item.id)}
                    </span>
                    {isCollection && (
                      <>
                        <Input
                          type="text"
                          value={item.group ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTrackedItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, group: val } : i)));
                          }}
                          maxLength={30}
                          placeholder="set"
                          className="w-24 px-1.5 py-0.5 bg-brown-dark border border-card-border rounded text-xs text-foreground"
                          title='Set name for "any full set" tiles — items sharing a set complete together; one whole set finishes the tile. Blank = always required.'
                        />
                        <NumberInput
                          value={item.perItemAmount}
                          onChange={(val) => {
                            setTrackedItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, perItemAmount: val } : i)));
                          }}
                          min={1}
                          fallback={1}
                          className="w-14 px-1.5 py-0.5 bg-brown-dark border border-card-border rounded text-xs text-foreground text-center"
                          aria-label="Required amount for this item"
                        />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setTrackedItems((prev) => prev.filter((i) => i.id !== item.id))}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
            )}

            {wrongVariants.length > 0 && (
              <div role="alert" className="mb-2 space-y-1 rounded border border-amber-400/30 bg-amber-400/5 px-2 py-1.5 text-[11px] text-amber-300">
                {wrongVariants.map(({ item, drop }) => (
                  <div key={item.id} className="flex items-center gap-2 flex-wrap">
                    <span className="flex-1 min-w-0">
                      {item.name} never drops — it drops as <span className="font-medium">{drop.name}</span>, and the
                      plugin only credits the exact item.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setTrackedItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, id: drop.id, name: drop.name } : i)))
                      }
                      className="flex-shrink-0 px-2 py-0.5 rounded border border-amber-400/40 hover:bg-amber-400/10 transition-colors"
                    >
                      Use {drop.name}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {isCollection && trackedItems.length > 1 && (
              <div className="flex items-center gap-2 mb-2">
                <button
                  type="button"
                  onClick={() =>
                    setTrackedItems((prev) => prev.map((i) => ({ ...i, group: i.name.split(' ')[0] })))
                  }
                  className="text-[10px] px-2 py-1 rounded border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
                  title="Fill each item's set from the first word of its name (Dharok's, Ahrim's, Blood, …)"
                >
                  Auto-set by name prefix
                </button>
                <span className="text-[10px] text-text-muted leading-tight">
                  Items sharing a set form one group. Blank = item always required.
                </span>
              </div>
            )}

            {/* How the sets combine + how much of each is needed. Only shown once sets exist —
                on a flat collection there is nothing to combine. */}
            {isCollection && collectionGroups.length > 0 && (
              <div className="mb-2 rounded-lg border border-card-border/60 p-2.5 space-y-2">
                <div>
                  <label className="block text-xs text-text-muted mb-1">
                    Sets required
                    <FlagHint text={`How this tile's ${collectionGroups.length} sets combine. ${GROUP_MODE_ANY_HELP} ${GROUP_MODE_ALL_HELP}`} />
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      title={GROUP_MODE_ANY_HELP}
                      onClick={() => setGroupMode('any')}
                      className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
                        groupMode === 'any' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                      }`}
                    >
                      Any one set
                    </button>
                    <button
                      type="button"
                      title={GROUP_MODE_ALL_HELP}
                      onClick={() => setGroupMode('all')}
                      className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
                        groupMode === 'all' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                      }`}
                    >
                      Every set
                    </button>
                  </div>
                  <p className="text-[10px] text-text-muted mt-0.5">
                    {groupMode === 'all'
                      ? 'Every set must be satisfied — with "needs 1" below, that\u2019s one item from each source.'
                      : 'Sets are alternatives: satisfying one finishes the tile, and pieces don\u2019t mix.'}
                  </p>
                  {groupMode === 'any' && collectionGroups.length >= 2 && setsRequired <= 1 && (
                    <SmartTip
                      text="One set finishes the tile. Want one item from each set (a helm, a top, legs and a weapon)?"
                      action="Every set, needs 1"
                      disabled={locked}
                      onAction={() => {
                        setGroupMode('all');
                        setGroupRequires(Object.fromEntries(collectionGroups.map((g) => [g.key, 1])));
                      }}
                    />
                  )}
                  {groupMode === 'all' && collectionGroups.some((g) => g.size > 1 && (groupRequires[g.key] ?? g.size) === g.size) && (
                    <SmartTip
                      text="Every item in each set is needed. Want just one from each?"
                      action="Needs 1 each"
                      disabled={locked}
                      onAction={() => setGroupRequires(Object.fromEntries(collectionGroups.map((g) => [g.key, 1])))}
                    />
                  )}
                </div>
                {groupMode === 'any' && (
                  <div>
                    <label className="block text-xs text-text-muted mb-1">
                      How many sets
                      <FlagHint text={SETS_REQUIRED_HELP} />
                    </label>
                    <div className="flex items-center gap-2 text-xs">
                      <NumberInput
                        value={setsRequired}
                        onChange={(val) => setSetsRequired(Math.min(Math.max(1, val), 50))}
                        min={1}
                        max={50}
                        fallback={1}
                        className="w-14 px-1.5 py-0.5 bg-brown-dark border border-card-border rounded text-xs text-foreground text-center"
                        aria-label="How many sets the tile needs"
                      />
                      <span className="text-text-muted">
                        {setsRequired > 1 ? 'different sets or the same set again — both count' : 'set finishes the tile'}
                      </span>
                    </div>
                  </div>
                )}
                <div>
                  <label className="block text-xs text-text-muted mb-1">
                    Items needed per set
                    <FlagHint text={GROUP_REQUIRE_HELP} />
                  </label>
                  <div className="space-y-1">
                    {collectionGroups.map((g) => (
                      <div key={g.key} className="flex items-center gap-2 text-xs">
                        <span className="flex-1 min-w-0 truncate text-foreground/80">{g.name}</span>
                        <NumberInput
                          value={groupRequires[g.key] ?? g.size}
                          onChange={(val) =>
                            setGroupRequires((prev) => ({ ...prev, [g.key]: Math.min(Math.max(1, val), g.size) }))
                          }
                          min={1}
                          max={g.size}
                          fallback={g.size}
                          className="w-14 px-1.5 py-0.5 bg-brown-dark border border-card-border rounded text-xs text-foreground text-center"
                          aria-label={`Items needed from the ${g.name} set`}
                        />
                        <span className="text-text-muted/60 w-14">of {g.size}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div ref={itemSearchRef} className="relative">
              <Input
                type="text"
                value={itemSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setItemSearch(val);
                  setShowItemDropdown(true);
                  if (searchTimeout.current) clearTimeout(searchTimeout.current);
                  searchTimeout.current = setTimeout(() => searchItems(val), 300);
                }}
                onFocus={() => itemResults.length > 0 && setShowItemDropdown(true)}
                placeholder="Search by name or item ID (e.g. Pet zilyana, 12651)..."
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              />
              {itemSearching && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">...</span>}
              {showItemDropdown && itemResults.length > 0 && (
                <div className="absolute z-50 w-full mt-1 max-h-48 overflow-y-auto bg-brown-dark border border-card-border rounded shadow-lg">
                  {itemResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTrackedItems((prev) => [...prev, { ...item, perItemAmount: 1 }]);
                        setItemSearch("");
                        setItemResults([]);
                        setShowItemDropdown(false);
                      }}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-gold/10 transition-colors flex justify-between items-center"
                    >
                      <span className="text-foreground">{item.name}</span>
                      <span className="text-text-muted/60 text-xs">#{item.id}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              {/* The handler does more than set the flag — it re-runs the search with the new value —
                  so it takes the boolean Checkbox hands back rather than an event. */}
              <Checkbox
                checked={dropsOnly}
                onChange={(next) => {
                  setDropsOnly(next);
                  if (itemSearch.trim().length >= 2) {
                    setShowItemDropdown(true);
                    searchItems(itemSearch, next);
                  }
                }}
                className="w-fit"
                label={
                  <>
                    Only search items that drop
                    <FlagHint text="Search only items something in the game actually drops — monster drop tables, raid and clue chests, and collection log unlocks. Uncheck to search every item in the game, including shop stock and skilling resources." />
                  </>
                }
              />
              {dropsOnly && filteredToNothing && !itemSearching && (
                <span className="text-[10px] text-text-muted/70">
                  Nothing dropped matches —{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setDropsOnly(false);
                      searchItems(itemSearch, false);
                    }}
                    className="text-gold hover:underline"
                  >
                    search all items
                  </button>
                </span>
              )}
            </div>
            {/* One click adds a whole family of pets — merged into what's there, so "boss pets" plus a
                hand-picked skilling pet or two is two steps, not fifty searches. */}
            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
              <span className="text-[10px] text-text-muted">Add pets:</span>
              {PET_GROUPS.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  title={`${g.blurb} Adds ${g.items.length} pets to the list (ones already on it are skipped).`}
                  onClick={() =>
                    setTrackedItems((prev) => {
                      const have = new Set(prev.map((i) => i.id));
                      return [...prev, ...g.items.filter((i) => !have.has(i.id)).map((i) => ({ ...i, perItemAmount: 1 }))];
                    })
                  }
                  className="text-[10px] px-2 py-1 rounded border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
                >
                  {g.label} <span className="text-text-muted/60">{g.items.length}</span>
                </button>
              ))}
              {trackedItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => setTrackedItems([])}
                  className="text-[10px] px-2 py-1 text-text-muted hover:text-accent-red transition-colors"
                >
                  Clear all
                </button>
              )}
            </div>
            {trackedItems.length === 0 && (
              <p className="text-[10px] text-text-muted mt-1">
                {isCollection
                  ? 'Add each item in the set — every one needs its own count to complete the tile.'
                  : 'Add the item (or any of several) that counts. With none, the plugin has nothing to watch for and a captain has to tick the tile by hand.'}
              </p>
            )}
          </div>

          {kind === 'drop' && (
            <div>
              <label className="block text-xs text-text-muted mb-1">
                Required Amount <span className="text-text-muted/60">({countMode === 'distinct' ? 'different items' : 'any tracked item counts'})</span>
              </label>
              <Input
                type="number"
                value={requiredAmount}
                onChange={(e) => setRequiredAmount(e.target.value)}
                disabled={locked}
                placeholder="e.g. 10"
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
                min="1"
              />
              <p className="text-[10px] text-text-muted mt-0.5">
                Total drops needed across all tracked items combined. E.g. &ldquo;10 uniques from any GWD boss&rdquo;.
              </p>
              {trackedItems.length > 1 && (
                <div className="flex gap-2 mt-2">
                  {([
                    ['total', 'Repeats count', 'Every drop counts — 3× the same item finishes a "get 3" tile.'],
                    ['distinct', 'Different items only', 'Only DIFFERENT items count — the same item twice counts once. "Get 3 different uniques."'],
                  ] as const).map(([value, label, help]) => (
                    <button
                      key={value}
                      type="button"
                      title={help}
                      onClick={() => setCountMode(value)}
                      className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
                        countMode === value ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {trackedItems.length > 1 && countMode === 'total' && (parseInt(requiredAmount, 10) || 0) > 1 && (
                <SmartTip
                  text={`Repeats count: ${parseInt(requiredAmount, 10)}× the same item finishes it. Want each item to count once?`}
                  action="Different items only"
                  disabled={locked}
                  onAction={() => setCountMode('distinct')}
                />
              )}
              {trackedItems.length > 1 && countMode === 'distinct' && (parseInt(requiredAmount, 10) || 0) > trackedItems.length && (
                <SmartTip text={`Only ${trackedItems.length} different items are listed, so ${parseInt(requiredAmount, 10)} different ones can never happen.`} />
              )}
            </div>
          )}

          {isCollection && trackedItems.length > 0 && (
            <div>
              <label className="block text-xs text-text-muted mb-1">
                Total Required <span className="text-text-muted/60">(auto-computed)</span>
              </label>
              <div className="px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground/60">
                {(() => {
                  // Same arithmetic the server stores (lib/collectionSets): the shortest path to
                  // completion under this tile's mode.
                  const total = collectionDisplayTotal(collectionRequirements, groupMode, groupMode === 'any' ? setsRequired : null);
                  const setCount = new Set(
                    trackedItems.map((i) => i.group?.trim().toLowerCase()).filter(Boolean),
                  ).size;
                  if (setCount === 0) return total;
                  return `${total} (${groupMode === 'all' ? `all ${setCount} sets` : setsRequired > 1 ? `${setsRequired} sets` : `smallest of ${setCount} sets`})`;
                })()}
              </div>
            </div>
          )}

          {kind === 'drop' && (
            <details className="rounded-lg border border-card-border/60 p-2.5 group" open={!!conditions.toaLevel}>
              <summary className="cursor-pointer select-none list-none text-xs text-text-muted hover:text-foreground flex items-center gap-1 min-h-9">
                <span className="transition-transform group-open:rotate-90">▸</span>
                ToA drops: only from a raid ending at a level
              </summary>
              <div className="mt-2">
                <ToaLevelField
                  bar={conditions.toaLevel ?? null}
                  onChange={(b) => setConditions((c) => ({ ...c, toaLevel: b }))}
                  allowAny
                  label="ToA raid level the drop came from"
                />
                <p className="text-[10px] text-text-muted mt-1">The level the raid ends at, after any missed-timer penalty. Any = every ToA counts.</p>
              </div>
            </details>
          )}

          {isDrop && (
            <div className="rounded-lg border border-card-border/60 p-2.5 space-y-2">
              <Checkbox
                checked={oncePerKill}
                onChange={setOncePerKill}
                label={
                  <>
                    Count once per kill
                    <FlagHint text={PER_KILL_CAP_HELP} />
                  </>
                }
                description="One kill credits this tile once, however many tracked items it dropped. Off = every drop counts, so a kill that hands you two tracked items counts twice."
              />

              {/* Roll tiles. A boss whose vestige is on a fixed rotation makes "get N unique ROLLS"
                  a target a team can actually chase, which a 1/500 vestige isn't — and it's just this
                  item list plus the cap above, so no new tile kind is needed.

                  Collapsed: these are one-click presets for four specific bosses, and shown open on
                  every drop tile they read as settings that belong to the tile you're editing. */}
              <details className="group">
                <summary className="cursor-pointer select-none list-none text-[10px] text-text-muted hover:text-foreground flex items-center gap-1">
                  <span className="transition-transform group-open:rotate-90">▸</span>
                  Fill from a boss&rsquo;s unique table (DT2 vestige rolls)
                  <FlagHint text={ROLL_TABLE_HELP} />
                </summary>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {ROLL_TABLES.map((t) => (
                    <button
                      key={t.boss}
                      type="button"
                      title={`Fill the tracked items with ${t.boss}'s unique table (${t.rollItems.length} items, ${t.vestigeName} among them) and count once per kill — one roll, one credit.`}
                      onClick={() => {
                        setTrackedItems(t.rollItems.map((i) => ({ ...i, perItemAmount: 1 })));
                        setSourceNpcsText(t.boss);
                        setOncePerKill(true);
                      }}
                      className="text-[10px] px-2 py-1 rounded border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
                    >
                      {t.boss}
                    </button>
                  ))}
                </div>
              </details>
            </div>
          )}

          {/* Source restriction — count the drop only from these sources (NPC, raid, or chest). */}
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Restrict to source(s) <span className="text-text-muted/60">(optional)</span>
            </label>
            <Combobox
              value={sourceNpcsText}
              onChange={setSourceNpcsText}
              suggestions={sourceSuggestions}
              multi
              placeholder="e.g. Zulrah, Chambers of Xeric, Barrows"
              ariaLabel="Source restriction"
            />
            {undroppable.length > 0 && (
              <p role="alert" className="text-[11px] text-amber-300 mt-1 rounded border border-amber-400/30 bg-amber-400/5 px-2 py-1">
                {sourceNpcsText.split(',').map((s) => s.trim()).filter(Boolean).join(' / ')} doesn&rsquo;t drop{' '}
                {undroppable.map((i) => i.name).join(', ')} according to the wiki&rsquo;s drop table, so this tile could
                never complete. Check the source, or the exact item (a charged or noted version is a different item).
              </p>
            )}
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              Comma-separated. The drop only counts when it comes from one of these (case-insensitive). Leave blank to
              accept any source.
              <br />
              • <span className="text-foreground/70">Direct kills</span> → the NPC name (e.g. Zulrah, Vorkath, Nex).
              <br />
              • <span className="text-foreground/70">Raids &amp; chest loot</span> → the raid/chest name, not the room
              boss — Chambers of Xeric, Theatre of Blood, Tombs of Amascut, Barrows, Lunar Chest (Moons). The game
              reports the chest as the source, so an &ldquo;onyx from CoX&rdquo; tile uses{' '}
              <span className="text-foreground/70">Chambers of Xeric</span>.
              <br />
              • <span className="text-foreground/70">Loot keys</span> → <span className="text-foreground/70">Loot Chest</span> —
              a specific item pulled from an opened PK loot key (use a Loot value tile for &ldquo;any key worth X&rdquo;).
            </p>
          </div>

          {/* Raid party-size gate — only appears once a raid is named as a source, since party
              size is only knowable inside a raid instance. Rides timeThresholdSeconds on the wire
              (drop tiles carry no time cap). "solo Cursed phalanx" = 1. */}
          {sourcesIncludeRaid(sourceNpcsText) && (
            <div>
              <label className="block text-xs text-text-muted mb-1">
                Party size <span className="text-text-muted/60">(optional — blank = any size)</span>
              </label>
              <Input
                type="number"
                value={dropPartySize}
                onChange={(e) => setDropPartySize(e.target.value)}
                placeholder="any"
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                min="1"
                max="100"
              />
              <p className="text-[10px] text-text-muted mt-0.5">
                Require exactly this many players in the raid — <span className="text-foreground/70">1 = solo</span>{' '}
                (e.g. a solo Cursed phalanx from ToA — invocation is Jagex&rsquo;s guarantee, so the tile only
                gates party size). The plugin reads the raid&rsquo;s party size from the game, so a split team
                still counts correctly. Blank = any size.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ---- GAIN KIND (catch/cook/gather — counted from inventory gains) ---- */}
      {isGain && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Required Amount</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="e.g. 100"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
            <p className="text-[10px] text-text-muted mt-0.5">
              Total gains needed across all tracked items combined — e.g. &ldquo;catch 100 raw karambwan&rdquo;.
            </p>
          </div>
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Tracked Items
              <span className="text-text-muted/60 ml-1">(the plugin counts these appearing in the inventory)</span>
            </label>
            {trackedItems.length > 0 && (
              <div className="space-y-1.5 mb-2">
                {trackedItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 px-2 py-1.5 text-xs rounded bg-accent-green/15 border border-accent-green/30 text-accent-green-light"
                  >
                    <span className="flex-1 min-w-0 truncate">
                      {item.name}
                      <span className="text-text-muted/60 ml-1">#{item.id}</span>
                      {versionNote(item.id)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTrackedItems((prev) => prev.filter((i) => i.id !== item.id))}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div ref={itemSearchRef} className="relative">
              <Input
                type="text"
                value={itemSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setItemSearch(val);
                  setShowItemDropdown(true);
                  if (searchTimeout.current) clearTimeout(searchTimeout.current);
                  searchTimeout.current = setTimeout(() => searchItems(val), 300);
                }}
                onFocus={() => itemResults.length > 0 && setShowItemDropdown(true)}
                placeholder="Search by name or item ID (e.g. Raw karambwan)..."
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              />
              {itemSearching && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">...</span>}
              {showItemDropdown && itemResults.length > 0 && (
                <div className="absolute z-50 w-full mt-1 max-h-48 overflow-y-auto bg-brown-dark border border-card-border rounded shadow-lg">
                  {itemResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setTrackedItems((prev) => [...prev, { ...item, perItemAmount: 1 }]);
                        setItemSearch("");
                        setItemResults([]);
                        setShowItemDropdown(false);
                      }}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-gold/10 transition-colors flex justify-between items-center"
                    >
                      <span className="text-foreground">{item.name}</span>
                      <span className="text-text-muted/60 text-xs">#{item.id}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[10px] text-text-muted mt-1 leading-relaxed">
              Counts items appearing in the inventory — fishing catches, cooked food, jarred implings. Gains
              while the bank, GE, deposit box, or a trade is open don&rsquo;t count, and the plugin bakes the
              running total onto a screenshot like kill tiles.
            </p>
          </div>

          {/* Gain tiles have always SAVED a tracking mode; the control was just never rendered, so a
              tile that inherited 'individual' (e.g. switched over from a Solo kill tile) got a mode the
              admin couldn't see or change. It's shown here now that the mode is enforced. */}
          <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="gathered items" goal="amount" teamPlay={teamPlay} />
        </div>
      )}

      {/* ---- KILLS (one kind; the counting engine follows from the monsters — lib/killSource) ---- */}
      {kind === 'kills' && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Monster(s) <span className="text-text-muted/60">(kills of any listed one count)</span>
            </label>

            {/* Picked monsters. A hiscores entry shows its hiscores name; the plugin matches `name`. */}
            {killPicks.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {killPicks.map((p, i) => (
                  <span
                    key={`${p.key ?? ''}|${p.name}`}
                    title={p.key ? `On the hiscores · the plugin matches “${p.name}”` : 'Not on the hiscores — only the plugin can count it'}
                    className="inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded bg-accent-green/15 border border-accent-green/30 text-accent-green-light"
                  >
                    {p.key ? trackedKeyLabel(p.key) : p.name}
                    {!p.key && <span className="text-[9px] uppercase tracking-wider text-text-muted">plugin</span>}
                    <button
                      type="button"
                      onClick={() => removeKillPick(i)}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                      aria-label={`Remove ${p.name}`}
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* One search: hiscores bosses/counters first, then the wiki's monster list. Enter adds
                the typed text verbatim — the plugin's reported name is the source of truth. */}
            <div ref={npcSearchRef} className="relative">
              <Input
                type="text"
                value={npcSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setNpcSearch(val);
                  setShowNpcDropdown(true);
                  if (npcSearchTimeout.current) clearTimeout(npcSearchTimeout.current);
                  npcSearchTimeout.current = setTimeout(() => searchNpcs(val), 300);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && npcSearch.trim()) {
                    e.preventDefault();
                    addNpc(npcSearch);
                    setNpcSearch('');
                    setNpcResults([]);
                    setShowNpcDropdown(false);
                  }
                }}
                onFocus={() => (npcResults.length > 0 || hiscoresHits.length > 0 || counterHits.length > 0) && setShowNpcDropdown(true)}
                placeholder="Search bosses and monsters (e.g. Zulrah, Nightmare, Chicken)..."
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              />
              {npcSearching && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">...</span>}
              {showNpcDropdown && (hiscoresHits.length > 0 || counterHits.length > 0 || npcResults.length > 0) && (
                <div className="absolute z-50 w-full mt-1 max-h-60 overflow-y-auto bg-brown-dark border border-card-border rounded shadow-lg">
                  {hiscoresHits.length > 0 && (
                    <p className="px-3 pt-2 pb-1 text-[9px] uppercase tracking-wider text-text-muted/70">On the hiscores</p>
                  )}
                  {hiscoresHits.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => {
                        addKillKey(o.value);
                        setNpcSearch('');
                        setNpcResults([]);
                        setShowNpcDropdown(false);
                      }}
                      className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-gold/10 transition-colors"
                    >
                      {o.label}
                    </button>
                  ))}
                  {counterHits.length > 0 && (
                    <p className={`px-3 pt-2 pb-1 text-[9px] uppercase tracking-wider text-text-muted/70 ${hiscoresHits.length > 0 ? 'border-t border-card-border' : ''}`}>
                      In-game counters
                    </p>
                  )}
                  {counterHits.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      onClick={() => {
                        addNpc(t.name);
                        setNpcSearch('');
                        setNpcResults([]);
                        setShowNpcDropdown(false);
                      }}
                      className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-gold/10 transition-colors"
                    >
                      {t.name}
                      <span className="block text-[10px] text-text-muted">{t.note}</span>
                    </button>
                  ))}
                  {npcResults.length > 0 && (
                    <>
                      <p className="px-3 pt-2 pb-1 text-[9px] uppercase tracking-wider text-text-muted/70 border-t border-card-border">Monsters</p>
                      <button
                        type="button"
                        onClick={addAllNpcResults}
                        className="w-full text-left px-3 py-2 text-xs font-semibold text-gold border-b border-card-border hover:bg-gold/10 transition-colors"
                      >
                        + Add all {npcResults.length} match{npcResults.length !== 1 ? 'es' : ''}
                      </button>
                    </>
                  )}
                  {npcResults.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        addNpc(name);
                        setNpcSearch('');
                        setNpcResults([]);
                        setShowNpcDropdown(false);
                      }}
                      className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-gold/10 transition-colors"
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              A kill of <span className="text-foreground/70">any</span> listed monster counts. Add every variant you
              want — e.g. <span className="text-foreground/70">The Nightmare</span> +{' '}
              <span className="text-foreground/70">Phosani&rsquo;s Nightmare</span>, or{' '}
              <span className="text-foreground/70">Chambers of Xeric</span> + <span className="text-foreground/70">CoX: CM</span>.
              Monsters off the hiscores (chickens, cows, slayer mobs) work too.
            </p>

            {/* Raid quick-adds — the exact in-game mode strings (CoX CM has NO colon). The hiscores
                carry most modes, so these usually keep a tile on the hiscores; entry modes aren't
                there and make it a plugin tile. Collapsed: most kills tiles aren't raids. */}
            <details className="group mt-2">
              <summary className="cursor-pointer select-none list-none text-[10px] text-text-muted hover:text-foreground flex items-center gap-1">
                <span className="transition-transform group-open:rotate-90">▸</span>
                Add a raid (exact in-game mode names)
              </summary>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              {RAID_KC_NAMES.filter((n) => !killPicked(n) && (frozenKillSource !== 'hiscores' || !!hiscoresKeyForMonster(n))).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => addNpc(n)}
                  className="text-[10px] px-2 py-0.5 rounded border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
                  title="Add this raid mode — completions count off the in-game count line"
                >
                  + {n}
                </button>
              ))}
              </div>
            </details>

            {/* Counter quick-adds — activities that keep an in-game count but aren't on the
                hiscores, so only the plugin can count them. None of them appear in the monster search
                above, which is the whole point: without these chips you'd have to already know the
                exact string. Hidden on a tile frozen on the hiscores, which can't take them. */}
            {frozenKillSource !== 'hiscores' && (
            <details className="group mt-1.5">
              <summary className="cursor-pointer select-none list-none text-[10px] text-text-muted hover:text-foreground flex items-center gap-1">
                <span className="transition-transform group-open:rotate-90">▸</span>
                Add a counter (tracked in-game, not on the hiscores)
              </summary>
              <div className="mt-1.5 space-y-1.5">
                {COUNTER_GROUPS.map(([group, entries]) => {
                  const unused = entries.filter((e) => !killPicked(e.name));
                  if (unused.length === 0) return null;
                  return (
                    <div key={group}>
                      <p className="text-[9px] uppercase tracking-wider text-text-muted/70 mb-0.5">{group}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {unused.map((e) => (
                          <button
                            key={e.name}
                            type="button"
                            onClick={() => addNpc(e.name)}
                            className="text-[10px] px-2 py-0.5 rounded border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
                            title={e.confirmed === false
                              ? `${e.note} — beta: a new in-game signal, so each credit is flagged for staff to spot-check`
                              : e.note}
                          >
                            + {e.name}
                            {e.confirmed === false && (
                              <span className="ml-1 px-1 rounded bg-yellow-500/15 text-yellow-300 text-[9px] uppercase tracking-wide">beta</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
            )}
          </div>

          {/* Per-member CAP (lib/tileCaps): GOTR searches only count up to the energy each member
              attuned this event (a search costs one elemental + one catalytic). Any other cap a tile
              already carries (set through the importer) is shown, and kept. */}
          {killPicks.length === 1 && killPicks[0].name.toLowerCase() === GOTR_SEARCHES.toLowerCase() && (
            <Checkbox
              checked={isGotrEnergyCapped(capBy)}
              onChange={(on) => setCapBy(on ? [...GOTR_ENERGY_CAPS] : [])}
              disabled={locked}
              label="Only searches paid for with energy earned during the event"
              description="Each member's searches count up to the elemental and catalytic energy they attuned this event — banked energy from before the event buys nothing."
            />
          )}
          {capBy.length > 0 && !isGotrEnergyCapped(capBy) && (
            <p className="text-[11px] text-text-muted">
              Capped per member by: <span className="text-foreground/80">{capBy.join(', ')}</span>
            </p>
          )}

          {/* Which engine counts it — chosen for the admin, said in one line. */}
          {killPicks.length > 0 && (
            <p className="text-[11px] leading-relaxed text-text-muted" data-testid="kill-source-note">
              {frozenKillSource
                ? <>
                    <span className="text-foreground/80">
                      {frozenKillSource === 'hiscores' ? 'Counted from the hiscores.' : 'Counted by the plugin as you play.'}
                    </span>{' '}
                    Fixed once the event started, so it keeps scoring the way it has been.
                  </>
                : killChoice.ok && killChoice.source === 'hiscores'
                  ? 'Counted from the hiscores — no plugin needed, and kills during the event count even if the plugin was off.'
                  : killChoice.ok && killChoice.mixed
                    ? MIXED_SOURCE_NOTE
                    : 'Counted by the plugin as you play — these aren’t on the hiscores.'}
            </p>
          )}

          {(killPicks.length >= 2 || eachOn) && !asPart && (
            <ListOptions
              on={eachOn}
              onToggle={setEachOn}
              need={eachNeed}
              onNeed={setEachNeed}
              locked={locked}
              noun="monster"
              entries={killPicks.map((p) => ({ key: listKillKey(p), name: p.name }))}
              goals={eachGoals}
              onGoal={(key, v) => setEachGoals((g) => ({ ...g, [key]: v }))}
              shared={killAmount}
              unit="kills"
            />
          )}
          <div>
            <label className="block text-xs text-text-muted mb-1">{eachOn ? 'Kills needed for each' : 'Kills needed'}</label>
            <Input
              type="number"
              value={killAmount}
              onChange={(e) => setKillAmount(e.target.value)}
              // A plugin tile's count is frozen at start like every count kind's; a hiscores goal
              // never was (it's a stat goal), and that stays as it was.
              disabled={locked && killSource === 'plugin'}
              placeholder="e.g. 50"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>

          {killSource === 'hiscores' && (
            <>
              <StatBasisField value={statBasis} onChange={setStatBasis} unit="kills" />
              {/* A milestone is per member by definition, so the Team/Solo question doesn't apply. */}
              {statBasis !== 'milestone' && (
                <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="gains" goal="goal" teamPlay={teamPlay} />
              )}
            </>
          )}

          {killSource === 'plugin' && (
            <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="kills" goal="kill count" teamPlay={teamPlay} />
          )}

          {/* All on the hiscores, but the hiscores can't see who raided TOGETHER — so offer the
              plugin when the host wants shared kills counted once or teammates required. */}
          {teamPlay && killEngineChoosable && (
            <Checkbox
              checked={killPreferPlugin}
              onChange={setKillPreferPlugin}
              label="Count with the plugin instead of the hiscores"
              description="Needed for shared kills: 3 teammates in one raid can then count as 1 or 3, and you can require teammates in it. Only kills made during the event while running the plugin count."
            />
          )}

          {/* Shared kills. Tracking Mode answers WHOSE kills count; these answer what a kill several
              members were in is worth, and whether it counts at all. Meaningless on an individual
              board — there are no teammates to share a kill with. */}
          {teamPlay && killSource === 'plugin' && (
          <details
            open={coopPerKill || !!coopMinMembers}
            className="group rounded-lg border border-card-border/60"
          >
            {/* Collapsed by default: the defaults are right for almost every kill tile, and shown
                open they read as decisions the author has to make. Opens itself when either is
                actually set, so a configured tile never hides its own rules. */}
            <summary className="cursor-pointer select-none list-none px-2.5 py-2 flex items-center gap-1.5 text-[11px] text-text-muted hover:text-foreground">
              <span className="transition-transform group-open:rotate-90">▸</span>
              Shared kills
              <span className="text-text-muted/70">
                {coopPerKill || coopMinMembers
                  ? '— customised'
                  : '— every member in the kill credits it'}
              </span>
            </summary>
            <div className="px-2.5 pb-2.5 space-y-2">
            <Checkbox
              checked={coopPerKill}
              onChange={setCoopPerKill}
              label={
                <>
                  Count a shared kill once
                  <FlagHint text={COOP_CREDIT_HELP} />
                </>
              }
              description="Members who were in the same kill credit it once between them. Off = every member who was there credits it, so a 20-man raid counts 20."
            />
            <div>
              <label className="block text-xs text-text-muted mb-1">
                Minimum teammates per kill
                <FlagHint text={COOP_MIN_HELP} />
              </label>
              <Input
                type="number"
                value={coopMinMembers}
                onChange={(e) => setCoopMinMembers(e.target.value)}
                placeholder="any"
                min="2"
                max="50"
                className="w-24 px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              />
              <p className="text-[10px] text-text-muted mt-0.5">
                Blank = a solo kill counts. Set 3 for &ldquo;only kills you did with 2+ teammates&rdquo;.
              </p>
            </div>
            </div>
          </details>
          )}
        </div>
      )}

      {/* ---- AGILITY LAP KIND ---- */}
      {isLap && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Courses that count <span className="text-text-muted/60">(any listed one counts)</span>
            </label>

            {lapCourses.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {lapCourses.map((course) => (
                  <span
                    key={course}
                    className="inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded bg-accent-green/15 border border-accent-green/30 text-accent-green-light"
                  >
                    {lapTargetLabel(course)}
                    <button
                      type="button"
                      onClick={() => setLapCourses((prev) => prev.filter((c) => c !== course))}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                      aria-label={`Remove ${course}`}
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <Select
                value={lapCoursePick}
                onChange={setLapCoursePick}
                ariaLabel="Agility course"
                className="flex-1"
                options={LAP_TARGET_OPTIONS}
              />
              <button
                type="button"
                onClick={() =>
                  setLapCourses((prev) => (prev.includes(lapCoursePick) ? prev : [...prev, lapCoursePick]))
                }
                className="shrink-0 px-3 py-1.5 text-xs font-semibold rounded border border-gold/40 bg-gold/15 text-gold hover:bg-gold/25 transition-colors"
              >
                + Add
              </button>
            </div>
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              Counted live off the in-game counter (&ldquo;Your Ardougne Rooftop lap count is: 1,234&rdquo;), so only
              laps run <span className="text-foreground/70">during the event, with the plugin open</span> count — laps
              banked beforehand are worth nothing. Listing several courses lets a team pick whichever they can reach.
              {' '}Brimhaven Agility Arena counts tickets rather than laps, so it isn&rsquo;t selectable.
            </p>
            {lapNoun === 'lap' && (
              <div className="mt-1.5">
                <LapCounterTip compact />
              </div>
            )}
            {lapNoun !== 'lap' && (
              <p className="text-[10px] text-amber-300/80 mt-1 leading-relaxed">
                The Sepulchre announces <span className="text-foreground/70">each floor</span> as it&rsquo;s cleared,
                so a full 1&rarr;5 run ticks an &ldquo;Any floor&rdquo; tile five times — set the target accordingly
                (20 floors &asymp; 4 full runs). Pick a numbered floor instead for &ldquo;clear floor 5 ten times&rdquo;,
                or <span className="text-foreground/70">Grand Hallowed Coffin</span> to count only complete runs.
                Listing &ldquo;Any floor&rdquo; alongside a numbered floor is safe: one clear still counts once.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">
              Required {lapNoun === 'lap' ? 'Laps' : lapNoun === 'floor' ? 'Floors' : 'Runs'}
            </label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="e.g. 100"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>

          <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit={`${lapNoun}s`} goal={`${lapNoun} count`} teamPlay={teamPlay} />
        </div>
      )}

      {/* ---- PVP KILL KIND ---- */}
      {isPvp && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Who counts as a target?</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPvpTargetMode('anyone')}
                className={`px-3 py-1.5 text-xs rounded border transition-colors ${
                  pvpTargetMode === 'anyone' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                }`}
              >
                Anyone
              </button>
              <button
                type="button"
                onClick={() => setPvpTargetMode('other-team')}
                className={`px-3 py-1.5 text-xs rounded border transition-colors ${
                  pvpTargetMode === 'other-team' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                }`}
              >
                Rival team
              </button>
              <button
                type="button"
                onClick={() => setPvpTargetMode('rsn')}
                className={`px-3 py-1.5 text-xs rounded border transition-colors ${
                  pvpTargetMode === 'rsn' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                }`}
              >
                Specific player(s)
              </button>
            </div>
            {pvpTargetMode === 'anyone' && (
              <p className="text-[10px] text-text-muted mt-2">
                <span className="text-foreground/70">Any</span> player kill counts — no team or bounty list. The
                victim doesn&rsquo;t need to be in the event. (Still dangerous-PvP only; safe minigames never count.)
              </p>
            )}
            {pvpTargetMode === 'rsn' && (
              <div className="mt-2">
                <Input
                  type="text"
                  value={pvpRsnsText}
                  onChange={(e) => setPvpRsnsText(e.target.value)}
                  placeholder="e.g. Zezima, B0aty"
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
                <p className="text-[10px] text-text-muted mt-0.5">
                  Comma-separated RSNs — killing <span className="text-foreground/70">any</span> listed player counts
                  (case-insensitive). A bounty target doesn&rsquo;t have to be signed up for the event.
                </p>
              </div>
            )}
            <p className="text-[10px] text-text-muted mt-1.5 leading-relaxed">
              Kills only count in <span className="text-foreground/70">dangerous PvP</span> — the Wilderness or PvP
              worlds. Safe minigames (LMS, Soul Wars, Castle Wars, PvP Arena) never count. Exactly one player credits
              per kill: whoever the game awards it to (the one who gets the loot / loot key). Rival-team kills need
              the victim signed up on another team in this event.
            </p>
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">Required Kills</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="e.g. 5"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">Minimum loot value (optional)</label>
            <Input
              type="text"
              value={pvpMinLootText}
              onChange={(e) => setPvpMinLootText(e.target.value)}
              placeholder="e.g. 10k — leave blank for none"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
            />
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              Only credit a kill worth at least this much loot (accepts <span className="text-foreground/70">10k</span>,{' '}
              <span className="text-foreground/70">5m</span>). Blank = every kill counts. A value here means
              the plugin waits to price the loot, so <span className="text-foreground/70">loot-key kills won&rsquo;t
              count</span> for this tile.
            </p>
          </div>

          <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="PvP kills" goal="kill count" teamPlay={teamPlay} />
        </div>
      )}

      {/* ---- DIARY KIND ---- */}
      {isDiary && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Diaries that count <span className="text-text-muted/60">(any listed one counts)</span>
            </label>

            {diarySelectors.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {diarySelectors.map((sel) => (
                  <span
                    key={sel}
                    className="inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded bg-accent-green/15 border border-accent-green/30 text-accent-green-light"
                  >
                    {sel}
                    <button
                      type="button"
                      onClick={() => setDiarySelectors((prev) => prev.filter((s) => s !== sel))}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                      aria-label={`Remove ${sel}`}
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <Select
                value={diaryArea}
                onChange={setDiaryArea}
                ariaLabel="Diary area"
                className="flex-1"
                options={[
                  { value: DIARY_ANY, label: 'Any area' },
                  ...DIARY_AREAS.map((a) => ({ value: a, label: a })),
                ]}
              />
              <Select
                value={diaryTier}
                onChange={setDiaryTier}
                ariaLabel="Diary tier"
                className="w-32"
                options={[
                  { value: DIARY_ANY, label: 'Any tier' },
                  ...DIARY_TIERS.map((t) => ({ value: t, label: t })),
                ]}
              />
              <button
                type="button"
                onClick={() => {
                  const sel = `${diaryArea} ${diaryTier}`;
                  setDiarySelectors((prev) => (prev.includes(sel) ? prev : [...prev, sel]));
                }}
                className="shrink-0 px-3 py-1.5 text-xs font-semibold rounded border border-gold/40 bg-gold/15 text-gold hover:bg-gold/25 transition-colors"
              >
                + Add
              </button>
            </div>
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              A completion counts when the in-game &ldquo;completed all of the &lt;tier&gt; tasks&rdquo; message matches{' '}
              <span className="text-foreground/70">any</span> selector. &ldquo;Any Elite&rdquo; = any area&rsquo;s elite
              diary; &ldquo;Wilderness Any&rdquo; = any Wilderness tier. The message only fires at the moment a tier is
              finished — diaries completed before the event can&rsquo;t re-trigger it.
            </p>
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">Required Completions</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="e.g. 1"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>

          <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="diary completions" goal="count" teamPlay={teamPlay} />
        </div>
      )}

      {/* ---- COLLECTION LOG KIND ---- */}
      {isClog && (
        <div className="space-y-3">
          <ClogTileFields
            lookupApi={lookupApi}
            mode={clogMode}
            onMode={setClogMode}
            pages={clogPages}
            onPages={setClogPages}
            itemIds={clogItemIds}
            onItemIds={setClogItemIds}
            amount={requiredAmount}
            onAmount={setRequiredAmount}
            locked={locked}
          />
          <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit={clogMode === 'complete' ? 'finished pages' : 'new slots'} goal="count" teamPlay={teamPlay} />
        </div>
      )}

      {/* ---- COMBAT ACHIEVEMENT KIND ---- */}
      {isCa && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Combat tasks that count <span className="text-text-muted/60">(any listed one counts)</span>
            </label>

            {caSelectors.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {caSelectors.map((sel) => (
                  <span
                    key={sel}
                    className="inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded bg-accent-green/15 border border-accent-green/30 text-accent-green-light"
                  >
                    {sel}
                    <button
                      type="button"
                      onClick={() => setCaSelectors((prev) => prev.filter((s) => s !== sel))}
                      className="text-red-400 hover:text-red-300 flex-shrink-0"
                      aria-label={`Remove ${sel}`}
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Task search over the bundled wiki dataset. Enter adds the typed text verbatim
                (override for tasks newer than the bundle). */}
            <div ref={caSearchRef} className="relative">
              <Input
                type="text"
                value={caSearch}
                onChange={(e) => {
                  setCaSearch(e.target.value);
                  setShowCaDropdown(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && caSearch.trim()) {
                    e.preventDefault();
                    const typed = caSearch.trim();
                    setCaSelectors((prev) =>
                      prev.some((s) => s.toLowerCase() === typed.toLowerCase()) ? prev : [...prev, typed],
                    );
                    setCaSearch('');
                    setShowCaDropdown(false);
                  }
                }}
                onFocus={() => caResults.length > 0 && setShowCaDropdown(true)}
                placeholder="Search tasks by name or monster (e.g. Whack-a-Mole, Zulrah)..."
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              />
              {isCa && caTasks === null && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">...</span>}
              {showCaDropdown && caResults.length > 0 && (
                <div className="absolute z-50 w-full mt-1 max-h-48 overflow-y-auto bg-brown-dark border border-card-border rounded shadow-lg">
                  {caResults.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      onClick={() => {
                        setCaSelectors((prev) =>
                          prev.some((s) => s.toLowerCase() === t.name.toLowerCase()) ? prev : [...prev, t.name],
                        );
                        setCaSearch('');
                        setShowCaDropdown(false);
                      }}
                      className="w-full flex items-baseline justify-between gap-2 text-left px-3 py-2 text-sm text-foreground hover:bg-gold/10 transition-colors"
                    >
                      <span className="truncate">{t.name}</span>
                      <span className="shrink-0 text-[10px] text-text-muted">
                        {t.tier}{t.monster ? ` · ${t.monster}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Tier wildcard — "Any Master" counts every task of that tier. */}
            <div className="flex gap-2 mt-2">
              <Select
                value={caTier}
                onChange={setCaTier}
                ariaLabel="Combat Achievement tier"
                className="flex-1"
                options={CA_TIERS.map((t) => ({ value: t, label: `Any ${t} task` }))}
              />
              <button
                type="button"
                onClick={() => {
                  const sel = `Any ${caTier}`;
                  setCaSelectors((prev) => (prev.includes(sel) ? prev : [...prev, sel]));
                }}
                className="shrink-0 px-3 py-1.5 text-xs font-semibold rounded border border-gold/40 bg-gold/15 text-gold hover:bg-gold/25 transition-colors"
              >
                + Add
              </button>
            </div>
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              A completion counts when the in-game &ldquo;you&rsquo;ve completed a &lt;tier&gt; combat task&rdquo;
              message matches <span className="text-foreground/70">any</span> selector — an exact task name or
              &ldquo;Any &lt;tier&gt;&rdquo;. Players who already own a task can re-trigger the message by enabling{' '}
              <span className="text-foreground/70">Settings &rarr; Combat Achievements &rarr; Repeat completion</span>{' '}
              and meeting the task&rsquo;s conditions again during the event.
            </p>
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">Required Completions</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="e.g. 1"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>

          <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="task completions" goal="count" teamPlay={teamPlay} />
        </div>
      )}

      {/* ---- TIMED KIND ---- */}
      {isTimed && (
        <div className="space-y-3 rounded-lg border border-gold/20 bg-gold/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Activity</label>
            <Combobox
              value={timedActivity}
              onChange={setTimedActivity}
              suggestions={TIMED_ACTIVITY_SUGGESTIONS}
              suggestionHint={trialSuggestionHint}
              placeholder="e.g. Inferno"
              maxLength={60}
              ariaLabel="Timed activity"
            />
            <p className="text-[10px] text-text-muted mt-0.5">
              The activity the plugin times (region/boss it recognises). Raids, Inferno, Colosseum, or a boss.
              For raids, the base name (e.g. <span className="text-foreground/70">Chambers of Xeric</span>) counts a
              clear of <span className="text-foreground/70">any mode</span> — normal and CM/Hard/Expert alike. Pick a
              mode-specific entry (e.g. <span className="text-foreground/70">Chambers of Xeric Challenge Mode</span>)
              to count only that mode.
            </p>
          </div>

          {parseTrialRankTile(timedActivity) ? (
            <>
              <div>
                <label className="block text-xs text-text-muted mb-1">Runs needed</label>
                <Input
                  type="number"
                  value={requiredAmount}
                  onChange={(e) => setRequiredAmount(e.target.value)}
                  disabled={locked}
                  placeholder="1"
                  className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
                  min="1"
                />
                <p className="text-[10px] text-text-muted mt-0.5">
                  A Barracuda Trials rank tile: each run that earns exactly this rank on this course counts once
                  (no time cap — a different rank never counts). Sailing {trialRankLevel(timedActivity)} to enter
                  the course.
                </p>
              </div>
              <TrackingModeField value={trackingMode} onChange={setTrackingMode} unit="runs" goal="run count" teamPlay={teamPlay} />
            </>
          ) : (
          <>
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Time Cap <span className="text-text-muted/60">(complete if cleared at or under)</span>
            </label>
            <Input
              type="text"
              value={timeThresholdClock}
              onChange={(e) => setTimeThresholdClock(e.target.value)}
              placeholder="mm:ss — e.g. 30:00"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
            />
            <p className="text-[10px] text-text-muted mt-0.5">
              Enter as <span className="text-foreground/70">mm:ss</span> (e.g. 30:00) or seconds. Pass/fail — the tile
              completes when a submitted clear time is at or under this cap.
            </p>
          </div>

          {/* Party gate — only raids expose a party the plugin can count. */}
          {activityIsRaid(timedActivity) && (
            <div>
              <label className="block text-xs text-text-muted mb-1">
                Party size <span className="text-text-muted/60">(optional — blank = any size)</span>
              </label>
              <Input
                type="number"
                value={timedPartySize}
                onChange={(e) => setTimedPartySize(e.target.value)}
                placeholder="any"
                className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                min="1"
                max="100"
              />
              <p className="text-[10px] text-text-muted mt-0.5">
                Require exactly this many players in the raid (e.g. 5 for a 5-man ToB speedrun). The plugin
                reads the raid&rsquo;s party size from the game, so a split team still counts correctly.
              </p>
            </div>
          )}
          {activityIsToa(timedActivity) && (
            <RaidLevelField value={minRaidLevel} onChange={setMinRaidLevel} />
          )}
          </>
          )}
        </div>
      )}

      {/* A start count needs the plugin; a live tile frozen on the hiscores can't take one. */}
      {kind === 'kills' && !listActive && frozenKillSource !== 'hiscores' && (
        <StartCountField
          value={conditions.startCount}
          onChange={(sc) => setConditions((c) => ({ ...c, startCount: sc }))}
        />
      )}
      {kind === 'kills' && !listActive && frozenKillSource !== 'hiscores' && (
        <StreakField
          value={conditions.streak}
          onChange={(st) => setConditions((c) => ({ ...c, streak: st }))}
          solo={trackingMode === 'individual'}
          onSolo={() => setTrackingMode('individual')}
          competitive={!!compete}
        />
      )}

      {/* A kill tile shows it on the hiscores too: picking a measure or a limit moves it to the plugin. */}
      {(isRaid || isTimed || (kind === 'kills' && !listActive && frozenKillSource !== 'hiscores')) && (
        <CompeteFields
          required={challenge}
          places={places}
          onPlaces={setPlaces}
          tileType={isRaid ? 'raid' : isTimed ? 'timed' : 'kill'}
          compete={compete}
          onCompete={setCompete}
          scoring={scoring}
          onScoring={setScoring}
          content={contentFor(isRaid ? 'raid' : isTimed ? 'timed' : 'kill', conditions, timedActivity)}
          gear={gearRules}
          onGear={setGearRules}
          onRaidPick={isRaid && !isRun ? (p) => setConditions((c) => ({ ...c, raids: [p] })) : undefined}
          onRaidQuery={isRaid && !isRun ? (q) => setConditions((c) => ({ ...c, ...q, v: 1 })) : undefined}
          run={isRun}
          disabled={locked}
        />
      )}

      {invosApply && (
        <details className="rounded-lg border border-card-border/60 p-2.5 group" open={!!(toaInvos.need?.length || toaInvos.avoid?.length)}>
          <summary className="cursor-pointer select-none list-none text-xs text-text-muted hover:text-foreground flex items-center gap-1 min-h-9">
            <span className="transition-transform group-open:rotate-90">▸</span>
            ToA invocations: ones the raid must have on, or must not
          </summary>
          <div className="mt-2 space-y-2">
            {!isRaid && !isTimed && (
              <p className="text-xs text-text-muted">For {kind === 'drop' ? 'drops' : 'kills'} from inside Tombs of Amascut. One from anywhere else has no invocations to read, so it is refused as not confirmed unless the box below counts those.</p>
            )}
            <InvocationFields rule={toaInvos} onChange={setToaInvos} disabled={locked} />
          </div>
        </details>
      )}

      {/* ---- RUN KIND (delve levels / waves reached: stored as a raid tile, never shown as one) ---- */}
      {isRun && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Runs needed</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="1"
              className="w-28 px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>
          <RunFields conditions={conditions} onChange={setConditions} disabled={locked} />
          {isRunConditions(conditions) && (
            <p className="text-xs text-foreground/85 leading-relaxed">
              <span className="text-text-muted">Reads as: </span>
              {runTileSentence(conditions, parseInt(requiredAmount || '1', 10) || 1)}
            </p>
          )}
        </div>
      )}

      {/* ---- RAID KIND (raids with per-raid bars and tile-wide rules) ---- */}
      {isRaid && !isRun && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Clears needed</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="1"
              className="w-28 px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>
          <RaidCardGrid conditions={conditions} onChange={setConditions} />
          <TileRules conditions={conditions} onChange={setConditions} teamPlay={teamPlay} />
          {(conditions.raids?.length ?? 0) > 0 && (
            <p className="text-xs text-foreground/85 leading-relaxed">
              <span className="text-text-muted">Reads as: </span>
              Clear {parseInt(requiredAmount || '1', 10) || 1} of: {conditionsSentence(conditions)}
            </p>
          )}
        </div>
      )}

      {/* ---- DEATHLESS KIND (raid with zero party deaths) ---- */}
      {isDeathless && (
        <div className="space-y-3 rounded-lg border border-accent-green/20 bg-accent-green/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Raid</label>
            <Combobox
              value={timedActivity}
              onChange={setTimedActivity}
              suggestions={DEATHLESS_ACTIVITY_SUGGESTIONS}
              placeholder="e.g. Theatre of Blood"
              ariaLabel="Deathless raid activity"
            />
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              The plugin counts every player death inside the raid instance and credits a run only when the
              completion message arrives with zero deaths. Note: if the runner disconnects mid-raid, deaths
              during the disconnect are missed — the baked screenshot is the audit trail. The base raid name
              counts <span className="text-foreground/70">any mode</span> (normal and CM/Hard/Expert — Entry
              never counts against a base tile); a mode-specific entry counts only that mode.
            </p>
          </div>
          <div>
            <label className="block text-xs text-text-muted mb-1">Deathless runs needed</label>
            <Input
              type="number"
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              disabled={locked}
              placeholder="1"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground disabled:opacity-50"
              min="1"
            />
          </div>
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Party size <span className="text-text-muted/60">(optional — blank = any size)</span>
            </label>
            <Input
              type="number"
              value={deathlessPartySize}
              onChange={(e) => setDeathlessPartySize(e.target.value)}
              placeholder="any"
              className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
              min="1"
              max="100"
            />
            <p className="text-[10px] text-text-muted mt-0.5">
              Require exactly this many players in the raid (e.g. 5 for a 5-man ToB). The plugin reads
              the raid&rsquo;s party size from the game, so a split team still counts correctly.
            </p>
          </div>
          {teamPlay && (
            <div>
              <label className="block text-xs text-text-muted mb-1">Who can be in the raid</label>
              <Select
                value={deathlessTeam}
                onChange={setDeathlessTeam}
                ariaLabel="Who can be in the raid"
                options={DEATHLESS_TEAM_OPTIONS}
              />
              {deathlessTeam === 'min' && (
                <Input
                  type="number"
                  value={coopMinMembers}
                  onChange={(e) => setCoopMinMembers(e.target.value)}
                  placeholder="e.g. 3"
                  min="2"
                  max="50"
                  className="mt-1.5 w-24 px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
                />
              )}
              <p className="text-[10px] text-text-muted mt-0.5">
                {deathlessTeam === 'all'
                  ? 'Anyone in the raid who isn’t on this team voids the run. Pair it with a party size for “a 3-man with only our team”.'
                  : deathlessTeam === 'min'
                    ? 'Outsiders are fine as long as this many of the raid are on the team (you included).'
                    : 'The party can be anyone — teammates, clanmates, or strangers.'}
              </p>
            </div>
          )}
          {activityIsToa(timedActivity) && (
            <RaidLevelField value={minRaidLevel} onChange={setMinRaidLevel} />
          )}
          {teamPlay && (
            <Checkbox
              checked={coopPerKill}
              onChange={setCoopPerKill}
              label={
                <>
                  Count a shared run once
                  <FlagHint text={COOP_CREDIT_HELP} />
                </>
              }
              description="Teammates who finished the same raid together credit it once between them. Off = each teammate in it adds a run, so a 3-man counts 3."
            />
          )}
        </div>
      )}

      {/* ---- LMS KIND ---- */}
      {isLms && (
        <div className="space-y-3 rounded-lg border border-rose-500/20 bg-rose-500/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">
              Placement Cap <span className="text-text-muted/60">(1 = must win; 3 = top-3 counts)</span>
            </label>
            <Input
              type="number"
              min={1}
              max={24}
              value={lmsPlacementCap}
              onChange={(e) => setLmsPlacementCap(e.target.value)}
              placeholder="1"
            />
            <p className="text-[10px] text-text-muted mt-0.5">
              The plugin watches Last Man Standing and submits a baked screenshot whenever the player
              finishes at or above this placement (survivors left when they fall; winning is 1st).
            </p>
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">
              Games Required <span className="text-text-muted/60">(qualifying games to complete the tile)</span>
            </label>
            <Input
              type="number"
              min={1}
              value={requiredAmount}
              onChange={(e) => setRequiredAmount(e.target.value)}
              placeholder="1"
            />
          </div>
        </div>
      )}

      {/* ---- VALUE KIND ---- */}
      {isValue && (
        <div className="space-y-3 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
          <div>
            <label className="block text-xs text-text-muted mb-1">Mode</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setValueMode('single')}
                className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
                  valueMode === 'single' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                }`}
              >
                Single haul
              </button>
              <button
                type="button"
                onClick={() => setValueMode('total')}
                className={`flex-1 px-3 py-1.5 text-xs rounded border transition-colors ${
                  valueMode === 'total' ? 'bg-gold/20 border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/50'
                }`}
              >
                Collect total
              </button>
            </div>
            <p className="text-[10px] text-text-muted mt-0.5">
              Single haul: one drop/key/kill worth the full amount. Collect total: every haul&rsquo;s
              value adds up until the team reaches it.
            </p>
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">
              {valueMode === 'total' ? 'Target Value' : 'Haul Value'}{' '}
              <span className="text-text-muted/60">
                {valueMode === 'total' ? '(hauls sum to at least this)' : '(one drop/haul worth at least this)'}
              </span>
            </label>
            <Input
              type="text"
              value={valueGpText}
              onChange={(e) => setValueGpText(e.target.value)}
              placeholder="e.g. 5m"
              aria-label="Haul value threshold"
            />
            <p className="text-[10px] text-text-muted mt-0.5">
              The plugin prices every loot haul (drops, loot keys, PvP kills) and submits it with a
              baked screenshot. Accepts 5m / 500k / raw gp.
            </p>
          </div>

          <div>
            <label className="block text-xs text-text-muted mb-1">
              Restrict to source(s) <span className="text-text-muted/60">(optional)</span>
            </label>
            <Combobox
              value={sourceNpcsText}
              onChange={setSourceNpcsText}
              suggestions={valueSourceSuggestions}
              multi
              placeholder="e.g. PvP, Loot Chest, Vorkath"
              ariaLabel="Value source restriction"
            />
            <p className="text-[10px] text-text-muted mt-0.5 leading-relaxed">
              Comma-separated. <span className="text-foreground/70">PvP</span> = loot from killing another
              player, <span className="text-foreground/70">Loot Chest</span> = opened loot keys; otherwise an
              NPC/chest name. Leave blank to accept a qualifying haul from anywhere.
            </p>
          </div>
        </div>
      )}

      {/* Scoring calibration travels with reusable tasks, CSV/XLSX exports, and concrete tiles.
          It affects only the balance audit; tracking and completion remain independent. */}
      {!asPart && (
      <details
        open={!!effortSkillRating || !!effortExpectedHours || !!effortRaidMode || effortLockPoints}
        className="group rounded-lg border border-sky-500/20 bg-sky-500/5"
      >
          <summary className="cursor-pointer select-none list-none px-3 py-2 flex items-center gap-2 text-xs font-medium text-text-muted hover:text-foreground">
            <span className="transition-transform group-open:rotate-90">▸</span>
            Effort calibration
            <span className="text-[10px] text-text-muted/70 font-normal">balance audit only</span>
          </summary>
          <div className="px-3 pb-3 space-y-3">
            <Checkbox
              checked={effortLockPoints}
              onChange={setEffortLockPoints}
              label="Keep my points"
              description="Bulk point suggestions skip this tile. Use it for joke or deliberately priced tiles."
            />

            <div>
              <label className="block text-xs text-text-muted mb-1">Execution skill premium</label>
              <Select
                value={effortSkillRating}
                onChange={setEffortSkillRating}
                ariaLabel="Execution skill premium"
                options={[
                  { value: '', label: 'Automatic from accessibility floor' },
                  { value: '0', label: '0 — routine (+0%)' },
                  { value: '1', label: '1 — some attention (+5%)' },
                  { value: '2', label: '2 — moderate (+10%)' },
                  { value: '3', label: '3 — advanced (+15%)' },
                  { value: '4', label: '4 — expert (+20%)' },
                  { value: '5', label: '5 — elite (+25%)' },
                ]}
              />
              <p className="text-[10px] text-text-muted mt-0.5">
                Applied after expected time and failed attempts, so mechanical difficulty is not counted twice.
              </p>
            </div>

            <div>
              <label className="block text-xs text-text-muted mb-1">
                Expected person-hours <span className="text-text-muted/60">(optional override)</span>
              </label>
              <Input
                type="number"
                min="0.01"
                max="100000"
                step="0.05"
                value={effortExpectedHours}
                onChange={(e) => setEffortExpectedHours(e.target.value)}
                placeholder="use automatic model"
                aria-label="Expected person-hours for balance"
              />
              <p className="text-[10px] text-text-muted mt-0.5">
                End-to-end average including setup and failed attempts. Use this for bespoke CAs,
                PvP, or anything the automatic hours played, hours bossed and drop model cannot measure well.
              </p>
            </div>

            {isDrop && (sourcesIncludeRaid(sourceNpcsText) || !!effortRaidMode) && (
              <div className="space-y-3 border-l border-sky-500/20 pl-3">
                <div>
                  <label className="block text-xs text-text-muted mb-1">Raid mode used for balancing</label>
                  <Select
                    value={effortRaidMode}
                    onChange={setEffortRaidMode}
                    placeholder="Use source/clan default"
                    ariaLabel="Raid effort mode"
                    options={[
                      { value: '', label: 'Use source/clan default' },
                      ...RAID_EFFORT_MODES.map((mode) => ({ value: mode.key, label: mode.label })),
                    ]}
                  />
                  <p className="text-[10px] text-text-muted mt-0.5">
                    This selects the reward table for the estimate only. RuneLite still matches the source names above.
                  </p>
                </div>

                {effortRaidMode && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs text-text-muted mb-1">Personal unique rate</label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-text-muted shrink-0">1 in</span>
                        <Input
                          type="number"
                          min="1.01"
                          step="0.01"
                          value={effortUniqueDenominator}
                          onChange={(e) => setEffortUniqueDenominator(e.target.value)}
                          placeholder="clan default"
                          aria-label="Personal raid unique denominator"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-text-muted mb-1">Minutes / completion</label>
                      <Input
                        type="number"
                        min="0.1"
                        step="0.1"
                        value={effortCompletionMinutes}
                        onChange={(e) => setEffortCompletionMinutes(e.target.value)}
                        placeholder="rate default"
                        aria-label="Expected minutes per completed raid"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-text-muted mb-1">Raid level</label>
                      <Input
                        type="number"
                        min="0"
                        max="1000"
                        value={effortRaidLevel}
                        onChange={(e) => setEffortRaidLevel(e.target.value)}
                        placeholder="e.g. 400"
                        aria-label="Raid level or invocation"
                      />
                    </div>
                  </div>
                )}
                <p className="text-[10px] text-text-muted leading-relaxed">
                  Unique rate is the player&rsquo;s chance of any purple after invocation/points and team allocation.
                  Completion minutes should include the average cost of wipes. Raid level is recorded as context;
                  the supplied rate remains authoritative until a formula-backed calculator is added.
                </p>
              </div>
            )}
          </div>
      </details>
      )}

      {/* Everything below is per-tile fine print: it applies to a minority of tiles, and shown open
          on every tile it triples the length of the form for no one's benefit. Opens by default when
          any of it is actually in use, so an existing tile never hides its own configuration. */}
      {/* The tile's picture: automatic from what it tracks, or an item the host picks (a combo otherwise
          shows its first part's, and a tile with nothing to show gets its name's first letter). */}
      {!asPart && (
        <div className="space-y-2 rounded-lg border border-card-border/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-foreground">Tile picture</span>
            {iconUrl ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- a 24px item sprite from our own asset cache */}
                <img src={iconUrl} alt="" className="h-6 w-6 object-contain" />
                <button type="button" onClick={() => setIconUrl(null)} className="text-[11px] text-gold hover:underline">
                  Use the automatic one
                </button>
              </>
            ) : (
              <span className="text-[11px] text-text-muted">Automatic, from what the tile tracks</span>
            )}
          </div>
          <Input
            type="search"
            value={iconQuery}
            onChange={(e) => setIconQuery(e.target.value)}
            placeholder="Search an item to use its picture…"
            aria-label="Search an item for the tile picture"
            className="w-full px-3 py-2 bg-brown-dark border border-card-border rounded text-sm text-foreground"
          />
          {iconQuery.trim().length >= 2 && iconHits.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {iconHits.map((hit) => (
                <button
                  key={hit.id}
                  type="button"
                  onClick={() => {
                    setIconUrl(itemIconUrl(hit.id));
                    setIconQuery('');
                    setIconHits([]);
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-card-border px-2 py-1 text-xs text-foreground hover:border-gold/50"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- an item sprite from our own asset cache */}
                  <img src={itemIconUrl(hit.id)} alt="" className="h-5 w-5 object-contain" />
                  {hit.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!asPart && (
      <details open={optional || lottery || mission || autoTrackDisabled} className="group rounded-lg border border-card-border/60">
        <summary className="cursor-pointer select-none list-none px-3 py-2 flex items-center gap-2 text-xs font-medium text-text-muted hover:text-foreground">
          <span className="transition-transform group-open:rotate-90">▸</span>
          Advanced
          <span className="text-[10px] text-text-muted/70 font-normal">
            optional tile · lottery · mission · manual completion
          </span>
        </summary>
        <div className="px-3 pb-3 space-y-3">

      {/* Optional toggle */}
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => setOptional(!optional)}
          className={`relative mt-px w-10 h-5 shrink-0 rounded-full transition-colors ${optional ? 'bg-gold' : 'bg-card-border'}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${optional ? 'translate-x-5' : ''}`}
          />
        </button>
        <span className="text-xs text-text-muted">Optional tile (doesn&apos;t count towards total)</span>
      </div>

      {/* Lottery toggle — hand-marked jackpot tile for the recap's Lottery Winner award */}
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => setLottery(!lottery)}
          aria-pressed={lottery}
          className={`relative mt-px w-10 h-5 shrink-0 rounded-full transition-colors ${lottery ? 'bg-gold' : 'bg-card-border'}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${lottery ? 'translate-x-5' : ''}`}
          />
        </button>
        <span className="text-xs text-text-muted">
          🎰 Lottery tile
          <span className="block text-[11px] text-text-muted/70">
            Pure-luck jackpot — whoever lands it wins the Lottery Winner award in the recap. Doesn&apos;t change scoring.
          </span>
        </span>
      </div>

      {/* ---- MISSION — a hidden tile announced mid-event with its own scoring ----
           Hidden entirely where a mission is meaningless (a ladder) or not enabled for the event.
           An already-flagged tile keeps its panel so its config is never silently stranded. */}
      {(missionsAllowed || mission) && (
      <>
      <div className="rounded-lg border border-gold/25 bg-gold/5 p-3 space-y-3">
        {/* Switched off for the event, not unavailable to it. The control used to VANISH in this
            case, which is indistinguishable from the board not supporting missions at all — and a
            host who has not saved the Missions panel yet has no way to tell those apart, or to guess
            that the answer is on another tab. */}
        {!missionsEnabled && !mission && (
          <p className="text-[11px] text-text-muted">
            Missions are off for this event. Turn them on under <strong>Overview → Missions</strong>,
            then a tile can be one.
          </p>
        )}
        <div className="flex items-start gap-2">
          <button
            type="button"
            disabled={!missionsEnabled && !mission}
            onClick={() => setMission(!mission)}
            aria-pressed={mission}
            className={`relative mt-px w-10 h-5 rounded-full transition-colors flex-shrink-0 disabled:opacity-40 ${mission ? 'bg-gold' : 'bg-card-border'}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${mission ? 'translate-x-5' : ''}`} />
          </button>
          <span className="text-xs text-foreground font-medium">⚡ Mission (hidden until announced mid-event)</span>
        </div>
        {mission && (
          <div className="space-y-3 border-l border-gold/25 pl-3 ml-[0.6rem]">
            <p className="text-[10px] text-text-muted leading-relaxed">
              This tile stays hidden until you announce it — manually, or on the cadence set in the event&apos;s
              Mission settings — then drops live with the scoring below.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMissionLockout(!missionLockout)}
                aria-pressed={missionLockout}
                className={`relative w-10 h-5 rounded-full transition-colors flex-shrink-0 ${missionLockout ? 'bg-gold' : 'bg-card-border'}`}
              >
                <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${missionLockout ? 'translate-x-5' : ''}`} />
              </button>
              <span className="text-xs text-text-muted">
                First {teamPlay ? 'team' : 'player'} to clear locks it (others can&apos;t score it)
              </span>
            </div>
            {!pointsMode && (
              <p className="text-[10px] text-amber-300/80">
                Bonus &amp; decay only change points — switch the event to points scoring to use them. Lockout &amp; expiry still work.
              </p>
            )}
            <MissionRewardEditor
              value={missionReward}
              onChange={setMissionReward}
              pointsMode={!!pointsMode}
              teamPlay={!!teamPlay}
              cofferAvailable={cofferAvailable ?? null}
            />
            {missionReward == null && (
              <div>
                <label className="block text-xs text-text-muted mb-1">
                  First-clear bonus{' '}
                  <span className="text-text-muted/60">(extra points for the first {teamPlay ? 'team' : 'player'})</span>
                </label>
                <Input
                  type="number"
                  value={missionFirstBonus}
                  onChange={(e) => setMissionFirstBonus(e.target.value)}
                  min="0"
                  placeholder="e.g. 500"
                  disabled={!pointsMode}
                  className="w-32"
                  aria-label="First-clear bonus"
                />
              </div>
            )}
            <div>
              <label className="block text-xs text-text-muted mb-1">Value over time</label>
              <div className="flex gap-1.5 mb-1.5">
                {(['off', 'decay', 'grow'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMissionDecayMode(m)}
                    disabled={!pointsMode}
                    className={`px-2.5 py-1 rounded-md text-xs transition-colors disabled:opacity-40 ${missionDecayMode === m ? 'bg-gold text-brown-dark' : 'bg-card-border/40 text-text-muted'}`}
                  >
                    {m === 'off' ? 'Flat' : m === 'decay' ? 'Decays' : 'Grows'}
                  </button>
                ))}
              </div>
              {missionDecayMode !== 'off' && (
                <div className="flex items-center gap-2 text-xs text-text-muted">
                  <span>{missionDecayMode === 'grow' ? 'up to' : 'down to'}</span>
                  <Input
                    type="number"
                    value={missionDecayTargetPct}
                    onChange={(e) => setMissionDecayTargetPct(e.target.value)}
                    min="0"
                    placeholder={missionDecayMode === 'grow' ? '200' : '50'}
                    disabled={!pointsMode}
                    className="w-20"
                    aria-label="Value target percent"
                  />
                  <span>% over</span>
                  <Input
                    type="number"
                    value={missionDecayHours}
                    onChange={(e) => setMissionDecayHours(e.target.value)}
                    min="1"
                    placeholder="6"
                    disabled={!pointsMode}
                    className="w-16"
                    aria-label="Value ramp hours"
                  />
                  <span>h</span>
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs text-text-muted mb-1">
                Auto-expire <span className="text-text-muted/60">(closes if unclaimed; blank = stays open)</span>
              </label>
              <div className="flex items-center gap-2 text-xs text-text-muted">
                <span>after</span>
                <Input
                  type="number"
                  value={missionExpiryHours}
                  onChange={(e) => setMissionExpiryHours(e.target.value)}
                  min="1"
                  placeholder="none"
                  className="w-20"
                  aria-label="Auto-expire hours"
                />
                <span>hours</span>
              </div>
            </div>
            <div className="sm:col-span-2">
              <Checkbox
                checked={missionShowLocked}
                onChange={setMissionShowLocked}
                label="Show it as Locked before it drops"
                description="Off: hidden until its drop — no tile, name, icon or rules anywhere. On: players see its name as a Locked mission, nothing else, until it drops."
              />
            </div>
          </div>
        )}
      </div>

      </>
      )}

      {/* Auto-tracking kill-switch — only meaningful for kinds the site would otherwise
          auto-credit. 'standard' tiles are already manual, so hiding it there avoids noise. */}
      {kind !== 'standard' && (
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoTrackDisabled(!autoTrackDisabled)}
              aria-pressed={autoTrackDisabled}
              className={`relative w-10 h-5 rounded-full transition-colors flex-shrink-0 ${autoTrackDisabled ? 'bg-amber-500' : 'bg-card-border'}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${autoTrackDisabled ? 'translate-x-5' : ''}`}
              />
            </button>
            <span className="text-xs text-foreground">Disable auto-tracking (complete manually)</span>
          </div>
          <p className="text-[10px] text-text-muted mt-1.5 leading-relaxed">
            {autoTrackDisabled
              ? 'Off the auto-credit path: hiscores polling and plugin submissions are ignored for completing this tile — a captain or admin marks it done manually. Submissions still arrive as evidence. Use when a tile’s tracking is broken.'
              : 'Normally auto-credited. Turn this on if the tile’s tracking is broken so it can be completed manually instead. Editable any time, even after the event starts.'}
          </p>
        </div>
      )}
        </div>
      </details>
      )}

      {/* What players will need for this tile, as saved (lib/tileRequirements) — the same list the
          member viewer shows. A part's needs are listed under its combo. */}
      {!asPart && <TileBeforeYouStart tile={initial} compact label="What players will need (saved settings)" />}

      {error && <p className="text-xs text-red-400">{error}</p>}

      <button
        type="button"
        onClick={() => handleSave()}
        disabled={saving}
        className="w-full py-2 text-sm font-semibold rounded bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
      >
        {saving ? "Saving..." : asPart ? "Done with this part" : "Save tile"}
      </button>
      <UnsavedIndicator dirty={tileDirty && !saving} className="justify-center w-full" />
    </div>
  );
}
