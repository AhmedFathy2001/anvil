/**
 * The tile editor's eight types (components/tile-editor): how the 18 stored kinds are grouped for
 * people, the sub-choice inside each type that picks the stored kind, which sections a type shows,
 * how its tile can be won, where it counts from, and the raid and wave picks of "Raids and waves".
 *
 * Presentation only: the stored tileType values never change. Pure: no database, no React.
 */
import { competeError, type CompeteMeasure } from '@/lib/competeRules';
import { normalizeGearRules, ROOMS, type GearRules } from '@/lib/gearRules';
import { isRunId, type RaidId, type RaidPick, type TileConditions } from '@/lib/tileConditions';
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

/** One "How it's won" choice: pass or fail ('none'), first to finish ('first'), or a contest. */
export type WinChoice = CompeteMeasure | 'none' | 'first';

/** The "How it's won" options in the order shown. */
export const WIN_CHOICES: { value: WinChoice; label: string }[] = [
  { value: 'none', label: 'Just do it' },
  { value: 'first', label: 'First to finish' },
  { value: 'fastest', label: 'Fastest' },
  { value: 'cheapest', label: 'Cheapest gear' },
  { value: 'teamgear', label: 'Cheapest team gear' },
  { value: 'supplies', label: 'Fewest supplies' },
  { value: 'most', label: 'Most' },
  { value: 'longest', label: 'Longest survived' },
];

export type CompeteKind = Derived['competeKind'];

/**
 * The contest kind a tile is (lib/competeRules competeError): the fights, items, and XP or hiscores
 * KC; null when it can't compete. A kills tile frozen on the hiscores (a live board) can't change.
 */
export function competeKindOf(d: Pick<Derived, 'competeKind'>, frozenOnHiscores = false): CompeteKind {
  return frozenOnHiscores && d.competeKind === 'stat' ? null : d.competeKind;
}

/**
 * The options a tile's "How it's won" row offers. Just do it and First to finish on every pass or
 * fail tile; then only the measures the server takes for its kind (competeError). A challenge event
 * has contests only; a mission has its own "first claim locks it", so no First to finish.
 */
export function winChoicesFor(kind: CompeteKind, opts: { challenge?: boolean; mission?: boolean; noFirst?: boolean; noContest?: boolean } = {}): { value: WinChoice; label: string }[] {
  return WIN_CHOICES.filter((c) => {
    if (c.value === 'none') return !opts.challenge;
    if (c.value === 'first') return !opts.challenge && !opts.mission && !opts.noFirst;
    return !opts.noContest && !!kind && !competeError(kind, c.value);
  });
}

/** Limits (gear, supplies, spells, team) apply to a tile judged on a fight. */
export function limitsApply(kind: CompeteKind): kind is 'raid' | 'timed' | 'kill' {
  return kind === 'raid' || kind === 'timed' || kind === 'kill';
}

// ─── Limits ─────────────────────────────────────────────────────────────────────────────────

/**
 * A combat task tile takes Limits too (never a contest): judged on the fight the task was completed
 * in (lib/pluginFacts/match), so one player's gear, any content.
 */
export function taskLimitsApply(kind: TileKind): boolean {
  return kind === 'ca';
}

/** The Limits hint on a combat task tile, in plain words. */
export const TASK_LIMITS_HINT = 'Judged on the fight the task was completed in. A task done over several kills only checks the last fight.';

/** A combat task's fight for the Limits cards: no raid of its own, one player's gear (no team gear). */
export const TASK_CONTENT = { raid: null, group: false, challenge: false } as const;

export type LimitGroupId = 'gear' | 'food' | 'spells' | 'team';

export const LIMIT_GROUPS: { id: LimitGroupId; label: string; keys: (keyof GearRules)[] }[] = [
  { id: 'gear', label: 'Gear', keys: ['maxGp', 'maxTeamGp', 'untradeable', 'banned'] },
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
export function countsFrom(f: Pick<EditorFields, 'kind' | 'autoTrackDisabled' | 'killPreferPlugin'> & Partial<Pick<EditorFields, 'compete'>>, d: Pick<Derived, 'listActive' | 'killSource' | 'pluginReasons' | 'killChoice'>): CountsFrom {
  if (f.autoTrackDisabled && f.kind !== 'standard') return { label: 'By hand', reason: 'Auto-tracking is off: a captain or staff member marks it done.', source: 'hand' };
  if (f.kind === 'standard') return { label: 'Screenshot', reason: 'A captain or staff member confirms each one.', source: 'screenshot' };
  if (f.kind === 'combo' || d.listActive) return { label: 'Each part', reason: 'Each part counts its own way.', source: 'parts' };
  const most = f.compete === 'most' ? ' Most ranks the gain, and the end of the event settles it.' : '';
  if (f.kind === 'skill') return { label: 'Hiscores', reason: `XP is on the hiscores, so they count it.${most}`, source: 'hiscores' };
  if (f.kind === 'kills') {
    if (d.killSource === 'hiscores') return { label: 'Hiscores', reason: most ? `Kill counts are on the hiscores.${most}` : 'No rules or contest, so the hiscores count it. Switch one on and it moves to the plugin by itself.', source: 'hiscores' };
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
 * How a tile of only this pick reads: a raid tile, or a run tile. Raids and runs may share one tile
 * (stored as a raid tile either way); a tile of runs only reads as a run tile.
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

/**
 * "+ Another setup": a second (third…) pick of a raid already on the tile, each with its own party,
 * level and time ("solo under 19:00 or 4-man under 17:00"), the shape the spreadsheet's conditions
 * cell writes. A copy of that raid's last pick, placed right after it, so only what differs changes.
 */
export function anotherSetup(conditions: TileConditions, id: RaidId): TileConditions {
  const picks = conditions.raids ?? [];
  let at = -1;
  picks.forEach((p, i) => {
    if (p.raid === id) at = i;
  });
  const copy: RaidPick = at >= 0 ? structuredClone(picks[at]) : isRunId(id) ? newRunPick(id as RunId) : newPick(id);
  const raids = at >= 0 ? [...picks.slice(0, at + 1), copy, ...picks.slice(at + 1)] : [...picks, copy];
  return { ...conditions, raids };
}

/** Drop one pick (one setup), leaving the raid's other setups; the raid's room rules go with its last. */
export function dropPickAt(conditions: TileConditions, gear: GearRules, index: number): { conditions: TileConditions; gear: GearRules } {
  const picks = conditions.raids ?? [];
  const gone = picks[index];
  if (!gone) return { conditions, gear };
  const raids = picks.filter((_, i) => i !== index);
  const last = !raids.some((p) => p.raid === gone.raid);
  return { conditions: { ...conditions, raids }, gear: last ? withoutRaidRooms(gear, gone.raid) : gear };
}
