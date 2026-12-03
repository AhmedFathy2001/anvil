/**
 * The tile editor's eight types (components/tile-editor): how the 18 stored kinds are grouped for
 * people, the sub-choice inside each type that picks the stored kind, which sections a type shows,
 * how its tile can be won, where it counts from, and the raid and wave picks of "Raids and waves".
 *
 * Presentation only: the stored tileType values never change. Pure: no database, no React.
 */
import { competeError, type CompeteMeasure } from '@/lib/competeRules';
import { normalizeGearRules, ROOMS, type GearRules } from '@/lib/gearRules';
import { isRunId, type RaidId, type TileConditions } from '@/lib/tileConditions';
import { newPick } from '@/lib/raidQuery';
import { newRunPick } from '@/lib/runKinds';
import type { RunId } from '@/lib/tileCreatorConfig';
import type { Derived, EditorFields, TileKind } from '@/lib/tileEditorFields';

export type TileTypeId = 'raids' | 'kills' | 'items' | 'clog' | 'skills' | 'achievements' | 'combo' | 'screenshot';

export interface TileTypeOption {
  id: TileTypeId;
  label: string;
  hint: string;
  /** "What counts": the one line under the section heading. */
  what: string;
  /** The sub-choices, each a stored kind. One entry: no sub-choice row. */
  subs: { kind: TileKind; label: string }[];
}

export const TILE_TYPES: TileTypeOption[] = [
  {
    id: 'raids',
    label: 'Raids and waves',
    hint: 'CoX, ToB, ToA, TFA, and how deep you get at Doom, the Colosseum, Inferno and Fight Caves.',
    what: 'Pick one or more. Each gets its own card with only the settings that make sense for it.',
    subs: [
      { kind: 'raid', label: 'Clears' },
      { kind: 'deathless', label: 'Deathless raid' },
      { kind: 'timed', label: 'Timed clear' },
    ],
  },
  {
    id: 'kills',
    label: 'Kills',
    hint: 'Boss or monster kills, a timed kill, or PvP kills.',
    what: 'The monsters, how many, and how kills shared with teammates count.',
    subs: [
      { kind: 'kills', label: 'Kills' },
      { kind: 'timed', label: 'Timed kill' },
      { kind: 'pvp', label: 'PvP kills' },
    ],
  },
  {
    id: 'items',
    label: 'Items',
    hint: 'Drops, an item set, items gained, or total loot value.',
    what: 'Which items, and whether any one of them or all of them are needed.',
    subs: [
      { kind: 'drop', label: 'Any of these drops' },
      { kind: 'collection', label: 'All of these' },
      { kind: 'gain', label: 'Gained in the inventory' },
      { kind: 'value', label: 'Loot worth' },
    ],
  },
  {
    id: 'clog',
    label: 'Collection log',
    hint: 'New slots, or finishing a page.',
    what: 'A page or a set of slots.',
    subs: [{ kind: 'clog', label: 'Collection log' }],
  },
  {
    id: 'skills',
    label: 'Skills',
    hint: 'XP in a skill, or agility laps.',
    what: 'The skill and the XP, or the course and the laps.',
    subs: [
      { kind: 'skill', label: 'Skill XP' },
      { kind: 'lap', label: 'Agility laps' },
    ],
  },
  {
    id: 'achievements',
    label: 'Achievements',
    hint: 'Diaries, combat tasks, LMS placements.',
    what: 'Which ones, and how many.',
    subs: [
      { kind: 'diary', label: 'Diary' },
      { kind: 'ca', label: 'Combat tasks' },
      { kind: 'lms', label: 'LMS' },
    ],
  },
  {
    id: 'combo',
    label: 'Combo',
    hint: 'A mix of other tiles under one rule.',
    what: 'The parts, and how many of them are needed.',
    subs: [{ kind: 'combo', label: 'Combo' }],
  },
  {
    id: 'screenshot',
    label: 'Screenshot only',
    hint: 'Anything the plugin can’t see. Staff check each one.',
    what: 'What players have to show, in the name and description.',
    subs: [{ kind: 'standard', label: 'Screenshot only' }],
  },
];

export function tileType(id: TileTypeId): TileTypeOption {
  return TILE_TYPES.find((t) => t.id === id)!;
}

/** Raid and wave content, by name: a timed clear of one of these is a "Raids and waves" tile. */
const RAID_WAVE_WORDS = ['chambers of xeric', 'theatre of blood', 'tombs of amascut', 'fractured archive', 'inferno', 'fight caves', 'colosseum', 'doom of mokhaiotl'];

export function isRaidOrWaveActivity(activity: string | null | undefined): boolean {
  const a = (activity ?? '').toLowerCase();
  return RAID_WAVE_WORDS.some((w) => a.includes(w));
}

/**
 * The type a stored kind is shown under. Only a timed clear could be either: a raid or wave activity
 * is "Raids and waves", anything else (a boss, a trial) is a timed kill under "Kills".
 */
export function typeOfKind(kind: TileKind, timedActivity?: string | null): TileTypeId {
  switch (kind) {
    case 'raid':
    case 'run':
    case 'deathless':
      return 'raids';
    case 'timed':
      return isRaidOrWaveActivity(timedActivity) ? 'raids' : 'kills';
    case 'kills':
    case 'pvp':
      return 'kills';
    case 'drop':
    case 'collection':
    case 'gain':
    case 'value':
      return 'items';
    case 'clog':
      return 'clog';
    case 'skill':
    case 'lap':
      return 'skills';
    case 'diary':
    case 'ca':
    case 'lms':
      return 'achievements';
    case 'combo':
      return 'combo';
    default:
      return 'screenshot';
  }
}

/** The sub-choice a kind is under: a run is one of the "Clears" (raids and waves on one picker). */
export function subKindOf(kind: TileKind): TileKind {
  return kind === 'run' ? 'raid' : kind;
}

/** The kind a freshly picked type starts as: its first sub-choice. */
export function firstKindOf(type: TileTypeId): TileKind {
  return tileType(type).subs[0].kind;
}

// ─── How it's won ───────────────────────────────────────────────────────────────────────────

/** The "How it's won" options in the order shown. `null` is "Just do it": pass or fail. */
export const WIN_CHOICES: { measure: CompeteMeasure | null; label: string }[] = [
  { measure: null, label: 'Just do it' },
  { measure: 'fastest', label: 'Fastest' },
  { measure: 'cheapest', label: 'Cheapest gear' },
  { measure: 'supplies', label: 'Fewest supplies' },
  { measure: 'most', label: 'Most' },
  { measure: 'longest', label: 'Longest survived' },
];

/**
 * The contest kind a tile is, or null when it can't compete (lib/competeRules): raid and wave tiles,
 * timed clears and plugin-countable kills. Items, skills, the log, achievements and screenshots can't.
 */
export function competeKindOf(f: Pick<EditorFields, 'kind'>, d: Pick<Derived, 'listActive'>, frozenOnHiscores = false): 'raid' | 'timed' | 'kill' | null {
  if (f.kind === 'raid' || f.kind === 'run') return 'raid';
  if (f.kind === 'timed') return 'timed';
  if (f.kind === 'kills' && !d.listActive && !frozenOnHiscores) return 'kill';
  return null;
}

/**
 * The options a tile's "How it's won" row offers: only measures the server takes for its kind
 * (competeError), and no "Just do it" on a challenge event, where every fight tile is a contest.
 * Empty when the tile can't compete: the section is hidden.
 */
export function winChoicesFor(kind: 'raid' | 'timed' | 'kill' | null, challenge = false): { measure: CompeteMeasure | null; label: string }[] {
  if (!kind) return [];
  return WIN_CHOICES.filter((c) => (c.measure == null ? !challenge : !competeError(kind, c.measure)));
}

/** Limits (gear, supplies, spells, team) apply to a tile judged on a fight: the ones that can compete. */
export function limitsApply(kind: 'raid' | 'timed' | 'kill' | null): boolean {
  return kind != null;
}

// ─── Limits ─────────────────────────────────────────────────────────────────────────────────

export type LimitGroupId = 'gear' | 'food' | 'spells' | 'team';

export const LIMIT_GROUPS: { id: LimitGroupId; label: string; keys: (keyof GearRules)[] }[] = [
  { id: 'gear', label: 'Gear', keys: ['maxGp', 'maxTeamGp', 'untradeable'] },
  { id: 'food', label: 'Food and potions', keys: ['noFood', 'noPotions', 'noHealing', 'maxFood', 'maxPotionDoses', 'maxHealing', 'noRaidSupplies'] },
  { id: 'spells', label: 'Spells and specials', keys: ['noSpells', 'spellsUnsure', 'noSpec'] },
  { id: 'team', label: 'Team', keys: ['team', 'minExtraScale'] },
];

/** One group's rules out of the tile's, for its card's summary. */
export function limitGroupRules(gear: GearRules, group: LimitGroupId): GearRules {
  const out: GearRules = {};
  for (const k of LIMIT_GROUPS.find((g) => g.id === group)!.keys) {
    if (gear[k] != null) (out as Record<string, unknown>)[k] = gear[k];
  }
  return out;
}

/** Is any rule of the group on? (an unsure flag alone is not a rule.) */
export function limitGroupOn(gear: GearRules, group: LimitGroupId): boolean {
  const r = limitGroupRules(gear, group);
  delete r.spellsUnsure;
  return !!normalizeGearRules(r);
}

/** The tile's rules with one group switched off. */
export function clearLimitGroup(gear: GearRules, group: LimitGroupId): GearRules {
  const out: GearRules = { ...gear };
  for (const k of LIMIT_GROUPS.find((g) => g.id === group)!.keys) delete out[k];
  return out;
}

// ─── Counts from ────────────────────────────────────────────────────────────────────────────

export interface CountsFrom {
  /** The rail's value. */
  label: string;
  /** One line: why. */
  reason: string;
  source: 'hiscores' | 'plugin' | 'screenshot' | 'parts' | 'hand';
}

/** "a, b and c". */
const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export const PLUGIN_AUTO = 'Plugin or screenshot (set automatically)';

/**
 * Where a tile counts from, in the editor's words. Only a kills tile has a choice: it reads the
 * hiscores until any play rule or contest is on (lib/killSource chooseKillSource), then the plugin.
 */
export function countsFrom(f: Pick<EditorFields, 'kind' | 'autoTrackDisabled' | 'killPreferPlugin'>, d: Pick<Derived, 'listActive' | 'killSource' | 'pluginReasons' | 'killChoice'>): CountsFrom {
  if (f.autoTrackDisabled && f.kind !== 'standard') return { label: 'By hand', reason: 'Auto-tracking is off: a captain or staff member marks it done.', source: 'hand' };
  if (f.kind === 'standard') return { label: 'Screenshot', reason: 'A captain or staff member confirms each one.', source: 'screenshot' };
  if (f.kind === 'combo' || d.listActive) return { label: 'Each part', reason: 'Each part counts its own way.', source: 'parts' };
  if (f.kind === 'skill') return { label: 'Hiscores', reason: 'XP is on the hiscores, so they count it.', source: 'hiscores' };
  if (f.kind === 'kills') {
    if (d.killSource === 'hiscores') return { label: 'Hiscores', reason: 'No rules or contest, so the hiscores count it. Switch one on and it moves to the plugin by itself.', source: 'hiscores' };
    if (d.pluginReasons.length) return { label: PLUGIN_AUTO, reason: `Because of ${andList(d.pluginReasons)}: the hiscores only show a total.`, source: 'plugin' };
    if (f.killPreferPlugin) return { label: 'Plugin or screenshot', reason: 'Set to count with the plugin.', source: 'plugin' };
    return { label: 'Plugin or screenshot', reason: 'Not every monster here is on the hiscores.', source: 'plugin' };
  }
  return { label: 'Plugin or screenshot', reason: 'Counted from the plugin, or a screenshot staff approve. Never from the hiscores.', source: 'plugin' };
}

// ─── Raids and waves ────────────────────────────────────────────────────────────────────────

export interface RaidWavePick {
  id: RaidId;
  label: string;
  /** A wave or delve run (stored as a run tile), not a raid. */
  run: boolean;
  unit?: 'wave' | 'delve';
}

export const RAID_WAVE_PICKS: RaidWavePick[] = [
  { id: 'cox', label: 'CoX', run: false },
  { id: 'tob', label: 'ToB', run: false },
  { id: 'toa', label: 'ToA', run: false },
  { id: 'tfa', label: 'TFA', run: false },
  { id: 'doom', label: 'Doom of Mokhaiotl', run: true, unit: 'delve' },
  { id: 'colo', label: 'Fortis Colosseum', run: true, unit: 'wave' },
  { id: 'inferno', label: 'Inferno', run: true, unit: 'wave' },
  { id: 'caves', label: 'Fight Caves', run: true, unit: 'wave' },
];

/**
 * The stored kind a pick needs. A tile holds raids or wave and delve runs, never both (the server's
 * rule, lib/tileConditionsCheck): picking from the other group switches the tile over, clean.
 */
export function kindForPick(id: RaidId): 'raid' | 'run' {
  return isRunId(id) ? 'run' : 'raid';
}

/** Room rules belong to their raid: dropping the raid drops its rooms (and CoX's "unsure" flag). */
export function withoutRaidRooms(gear: GearRules, raid: RaidId): GearRules {
  if (raid !== 'cox' && raid !== 'tfa') return gear;
  const mine = new Set(ROOMS.filter((r) => r.raid === raid).map((r) => r.key));
  const need = (gear.rooms?.need ?? []).filter((k) => !mine.has(k));
  const avoid = (gear.rooms?.avoid ?? []).filter((k) => !mine.has(k));
  const out: GearRules = { ...gear, rooms: need.length || avoid.length ? { need, avoid } : null };
  if (!out.rooms) delete out.rooms;
  if (raid === 'cox') delete out.unsure;
  return out;
}

/**
 * Add or drop one pick on a tile of the same group. Adding gives the pick its defaults (a raid's
 * modes, a run's starting depth); dropping a raid drops its room rules too.
 */
export function togglePick(conditions: TileConditions, gear: GearRules, id: RaidId): { conditions: TileConditions; gear: GearRules } {
  const picks = conditions.raids ?? [];
  if (picks.some((p) => p.raid === id)) {
    return { conditions: { ...conditions, raids: picks.filter((p) => p.raid !== id) }, gear: withoutRaidRooms(gear, id) };
  }
  const added = isRunId(id) ? newRunPick(id as RunId) : newPick(id);
  return { conditions: { ...conditions, raids: [...picks, added] }, gear };
}
