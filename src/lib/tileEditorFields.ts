/**
 * The tile editor's form (components/TileTrackingConfig), the pure part: every field a tile save
 * reads, how a stored tile loads into them, the payload a save sends, and what switching a tile's
 * kind keeps. Moved out of the component unchanged so the load and save mapping of every kind can be
 * tested without React: a stored tile opened and saved untouched sends the same payload.
 *
 * Pure: no database, no React.
 */
import { canonicalAgilityCourse, SKILL_LABELS } from '@/lib/constants';
import { blankPart, draftsFromParts, partPayload, type ComboPartDraft } from '@/lib/comboParts';
import type { ComboList, ComboRule } from '@/lib/combo';
import { competeError, isCompeteMeasure, parsePlaces, type CompeteMeasure } from '@/lib/competeRules';
import { type PlacePrize, prizeSlots, settledPlaces } from '@/lib/challengePrizes';
import { normalizeScoreRule, factorsFor, type ScoreRule } from '@/lib/competeScore';
import { contentFor, fitRule } from '@/lib/competeEditor';
import { normalizeGearRules, type GearRules } from '@/lib/gearRules';
import { normalizeInvocationRule, type InvocationRule } from '@/lib/toaInvocations';
import { conditionsFromSelection, normalizeConditions } from '@/lib/raidQuery';
import { isRunConditions, newRunPick } from '@/lib/runKinds';
import { parseConditions, type TileConditions } from '@/lib/tileConditions';
import { parseTileEffortConfig } from '@/lib/tileEffortConfig';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { listKillKey, listRule, readListTile, type ListTile } from '@/lib/listTile';
import {
  chooseKillSource,
  hiscoresKeyForMonster,
  hiscoresKeyLabel,
  killLineNameForKey,
  killSourceOf,
  type KillPick,
  type KillSource,
  type KillSourceChoice,
} from '@/lib/killSource';
import { statKeys } from '@/lib/tileKinds';
import type { MissionReward } from '@/lib/eventRules';
import type { TileConfig, TileMissionRules } from '@/lib/types';

// A tile is exactly ONE kind. The kind decides which fields are meaningful — the form
// shows only those, and switching kind clears the others so the data model can never
// hold a nonsensical combo (e.g. a 10M-XP goal on a drop tile).
// 'kills' is ONE authoring kind over two stored shapes — a hiscores boss-stat tile or a plugin kill
// tile — and the shape is picked from the monsters chosen (lib/killSource), not by the admin.
export type TileKind = 'standard' | 'skill' | 'kills' | 'drop' | 'collection' | 'lap' | 'pvp' | 'timed' | 'lms' | 'value' | 'diary' | 'ca' | 'gain' | 'deathless' | 'raid' | 'run' | 'clog' | 'combo';

export const TILE_KINDS: TileKind[] = ['standard', 'skill', 'kills', 'drop', 'collection', 'lap', 'pvp', 'gain', 'timed', 'deathless', 'raid', 'run', 'lms', 'value', 'diary', 'clog', 'ca', 'combo'];

export function deriveKind(initial: TileConfig): TileKind {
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

// ─── Small parsers ──────────────────────────────────────────────────────────────────────────

// Accepts "5m", "500k", "2.5m" or plain gp figures (commas ok) for the loot-value threshold.
export function parseGp(raw: string): number | null {
  const v = raw.trim().toLowerCase().replace(/,/g, '');
  const m = v.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/);
  if (!m) return null;
  const mult = m[2] === 'b' ? 1_000_000_000 : m[2] === 'm' ? 1_000_000 : m[2] === 'k' ? 1_000 : 1;
  const n = Math.round(parseFloat(m[1]) * mult);
  return Number.isFinite(n) && n >= 1 && n <= 2_147_483_647 ? n : null;
}

// mm:ss <-> seconds helpers for the timed-tile threshold input.
export function secondsToClock(total: number | null | undefined): string {
  if (total == null || total < 0) return '';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
export function clockToSeconds(value: string): number | null {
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

// Party size is only knowable inside raid instances, so the drop-tile party gate only
// shows once the source restriction names a raid.
const RAID_SOURCES = ['chambers of xeric', 'theatre of blood', 'tombs of amascut'];
export function sourcesIncludeRaid(sourceText: string): boolean {
  return sourceText
    .toLowerCase()
    .split(',')
    .some((s) => RAID_SOURCES.some((raid) => s.trim().includes(raid)));
}
// Same gate for the timed kind: the party-size field only shows when the activity is a raid.
export function activityIsRaid(activity: string): boolean {
  const a = activity.toLowerCase();
  return RAID_SOURCES.some((raid) => a.includes(raid));
}
// Only ToA has a raid level (the invocation total), so only a ToA activity offers the floor.
export function activityIsToa(activity: string): boolean {
  return activity.toLowerCase().includes('tombs of amascut');
}

/** The monsters a stored kills tile already counts, as editor picks. Plugin names stay verbatim. */
export function initialKillPicks(initial: TileConfig): KillPick[] {
  const source = killSourceOf(initial);
  if (source === 'hiscores') {
    return statKeys(initial.trackedStat).map((key) => ({ name: killLineNameForKey(key) ?? hiscoresKeyLabel(key), key }));
  }
  if (source === 'plugin') {
    return (initial.targetNpcs || []).map((name) => ({ name, key: hiscoresKeyForMonster(name) }));
  }
  return [];
}

// Every field that says what a tile tracks. A suggestion from the task finder starts from these
// cleared, so picking "Zulrah kills" on a tile that was a drop doesn't leave its items behind.
export const KIND_FIELDS_CLEARED: Partial<TileConfig> = {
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

// ─── The form ───────────────────────────────────────────────────────────────────────────────

export interface TrackedItemDraft {
  id: number;
  name: string;
  perItemAmount: number;
  group?: string;
}

/** Every field of the editor a save reads. Text boxes hold what was typed; the payload parses it. */
export interface EditorFields {
  kind: TileKind;
  label: string;
  description: string;
  requiredAmount: string;
  clogMode: 'slots' | 'complete';
  clogPages: string[];
  clogItemIds: number[];
  trackedStat: string;
  statGoal: string;
  statBasis: string;
  trackingMode: string;
  optional: boolean;
  lottery: boolean;
  autoTrackDisabled: boolean;
  capBy: string[];
  comboRule: ComboRule;
  comboParts: ComboPartDraft[];
  points: string;
  /** The tile's own tier, '' = from its points. */
  tier: string;
  iconUrl: string | null;
  category: string;
  effortSkillRating: string;
  effortExpectedHours: string;
  effortRaidMode: string;
  effortLockPoints: boolean;
  effortUniqueDenominator: string;
  effortCompletionMinutes: string;
  effortRaidLevel: string;
  mission: boolean;
  missionLockout: boolean;
  missionFirstBonus: string;
  missionDecayMode: 'off' | 'decay' | 'grow';
  missionDecayTargetPct: string;
  missionDecayHours: string;
  missionExpiryHours: string;
  missionShowLocked: boolean;
  missionReward: MissionReward | null;
  sourceNpcsText: string;
  killPicks: KillPick[];
  killAmount: string;
  lapCourses: string[];
  diarySelectors: string[];
  pvpTargetMode: 'anyone' | 'other-team' | 'rsn';
  pvpRsnsText: string;
  caSelectors: string[];
  timedActivity: string;
  timeThresholdClock: string;
  lmsPlacementCap: string;
  deathlessPartySize: string;
  dropPartySize: string;
  timedPartySize: string;
  valueGpText: string;
  pvpMinLootText: string;
  valueMode: 'single' | 'total';
  groupMode: 'any' | 'all';
  setsRequired: number;
  countMode: 'total' | 'distinct';
  oncePerKill: boolean;
  coopPerKill: boolean;
  coopMinMembers: string;
  conditions: TileConditions;
  compete: CompeteMeasure | null;
  /** First to finish (lib/firstToFinish): only the first team to finish it scores it. Never with a contest. */
  firstOnly: boolean;
  gearRules: GearRules;
  toaInvos: InvocationRule;
  scoring: ScoreRule;
  places: string;
  /** Coin prizes by place from the clan coffer (lib/challengePrizes). */
  placePrize: PlacePrize | null;
  minRaidLevel: string;
  deathlessTeam: string;
  killPreferPlugin: boolean;
  groupRequires: Record<string, number>;
  trackedItems: TrackedItemDraft[];
  /** A list tile (lib/listTile): count each monster or skill separately. */
  eachOn: boolean;
  eachNeed: string;
  eachGoals: Record<string, string>;
  eachSkills: string[];
}

export interface LoadOptions {
  /** Editing one part of a combo: never read as a list tile. */
  asPart?: boolean;
  /** A challenge event: a fight tile starts competitive (Fastest). */
  challenge?: boolean;
}

/**
 * A stored tile as the editor's fields, plus the list tile it was read as (a combo of one boss or
 * skill per part opens as the Kills / Skill XP tile it is) and the tile the fields were seeded from.
 */
export function fieldsFromTile(given: TileConfig, opts: LoadOptions = {}): { fields: EditorFields; listInit: ListTile | null; initial: TileConfig } {
  const listInit = opts.asPart ? null : readListTile(given);
  const initial = listInit ? listInit.seed : given;
  const effort = parseTileEffortConfig(initial.effortConfig);
  const decay = initial.missionRules?.decay ?? null;
  const killSource = killSourceOf(initial);
  const killN = killSource === 'hiscores' ? initial.statGoal : killSource === 'plugin' ? initial.requiredAmount : null;
  const parsed = parseConditions(initial.conditions);
  const groupRequires: Record<string, number> = {};
  for (const r of initial.itemRequirements ?? []) {
    const g = r.group?.trim().toLowerCase();
    if (g && r.groupRequire != null && r.groupRequire >= 1) groupRequires[g] = Math.max(groupRequires[g] ?? 0, r.groupRequire);
  }
  const t = initial.tileType;
  const fields: EditorFields = {
    kind: deriveKind(initial),
    label: initial.label,
    description: initial.description || '',
    requiredAmount: initial.requiredAmount?.toString() || '',
    clogMode: t === 'clog' && initial.countMode === 'complete' ? 'complete' : 'slots',
    clogPages: t === 'clog' ? initial.targetNpcs || [] : [],
    clogItemIds: t === 'clog' ? initial.trackedItemIds || [] : [],
    trackedStat: initial.trackedStat || '',
    statGoal: initial.statGoal?.toString() || '',
    statBasis: initial.statBasis === 'milestone' ? 'milestone' : 'gain',
    // "solo" was the old wire value for the "Solo (Any Member)" mode; the backend only ever honoured
    // "individual", so normalize on load (the 0027 data migration flips stored rows too).
    trackingMode: initial.trackingMode === 'solo' ? 'individual' : initial.trackingMode || 'team',
    optional: initial.optional || false,
    lottery: initial.lottery || false,
    autoTrackDisabled: initial.autoTrackDisabled || false,
    capBy: initial.capBy ?? [],
    comboRule: initial.comboRule ?? { mode: 'any' },
    comboParts: draftsFromParts(initial.parts),
    points: initial.points != null ? initial.points.toString() : '1',
    tier: initial.tier ?? '',
    iconUrl: initial.icon ?? null,
    category: initial.category || '',
    effortSkillRating: effort?.skillRating != null ? String(effort.skillRating) : '',
    effortExpectedHours: effort?.expectedHours != null ? String(effort.expectedHours) : '',
    effortRaidMode: effort?.raid?.mode ?? '',
    effortLockPoints: !!effort?.lockPoints,
    effortUniqueDenominator: effort?.raid?.uniqueDenominator != null ? String(effort.raid.uniqueDenominator) : '',
    effortCompletionMinutes: effort?.raid?.completionMinutes != null ? String(effort.raid.completionMinutes) : '',
    effortRaidLevel: effort?.raid?.raidLevel != null ? String(effort.raid.raidLevel) : '',
    mission: !!initial.mission,
    missionLockout: !!initial.missionRules?.lockout,
    missionFirstBonus: initial.missionRules?.firstBonus ? String(initial.missionRules.firstBonus) : '',
    missionDecayMode: decay ? (decay.targetPct > 100 ? 'grow' : 'decay') : 'off',
    missionDecayTargetPct: decay ? String(decay.targetPct) : '',
    missionDecayHours: decay ? String(decay.hours) : '6',
    missionExpiryHours: initial.missionRules?.expiryHours != null ? String(initial.missionRules.expiryHours) : '',
    missionShowLocked: !!initial.missionRules?.showLocked,
    missionReward: initial.missionRules?.reward ?? null,
    sourceNpcsText: (initial.sourceNpcs || []).join(', '),
    killPicks: initialKillPicks(initial),
    killAmount: killN != null ? String(killN) : '',
    lapCourses: t === 'lap' ? initial.targetNpcs || [] : [],
    diarySelectors: t === 'diary' ? initial.targetNpcs || [] : [],
    pvpTargetMode: (() => {
      if (t !== 'pvp') return 'other-team';
      const sel = initial.targetNpcs || [];
      if (sel.includes('any')) return 'anyone';
      // A bare name (older lab boards) is a named player too, never "rival team".
      if (sel.some((s) => s !== 'team:other')) return 'rsn';
      return 'other-team';
    })(),
    pvpRsnsText:
      t === 'pvp'
        ? (initial.targetNpcs || []).filter((s) => s !== 'any' && s !== 'team:other').map((s) => (s.startsWith('rsn:') ? s.slice(4) : s)).join(', ')
        : '',
    caSelectors: t === 'ca' ? initial.targetNpcs || [] : [],
    timedActivity: initial.timedActivity || '',
    // timeThresholdSeconds doubles as the LMS placement cap, so only seed the clock on a timed tile.
    timeThresholdClock: secondsToClock(t === 'timed' ? initial.timeThresholdSeconds : null),
    lmsPlacementCap: t === 'lms' && initial.timeThresholdSeconds ? String(initial.timeThresholdSeconds) : '1',
    deathlessPartySize: t === 'deathless' && initial.timeThresholdSeconds ? String(initial.timeThresholdSeconds) : '',
    dropPartySize: t === 'drop' && initial.timeThresholdSeconds ? String(initial.timeThresholdSeconds) : '',
    timedPartySize: t === 'timed' && initial.partySize ? String(initial.partySize) : '',
    valueGpText: (t === 'value' || t === 'valuetotal') && initial.requiredAmount ? String(initial.requiredAmount) : '',
    pvpMinLootText: t === 'pvp' && initial.pvpMinLootValue ? String(initial.pvpMinLootValue) : '',
    valueMode: t === 'valuetotal' ? 'total' : 'single',
    groupMode: initial.groupMode === 'all' ? 'all' : 'any',
    setsRequired: initial.setsRequired && initial.setsRequired > 1 ? initial.setsRequired : 1,
    countMode: initial.countMode === 'distinct' ? 'distinct' : 'total',
    oncePerKill: (initial.perKillCap ?? 0) === 1,
    coopPerKill: initial.coopCredit === 'per-kill',
    coopMinMembers: initial.coopMinMembers ? String(initial.coopMinMembers) : '',
    conditions: parsed ?? (t === 'raid' ? conditionsFromSelection(undefined) : { v: 1 }),
    compete: isCompeteMeasure(initial.compete) ? initial.compete : opts.challenge ? 'fastest' : null,
    firstOnly: !!initial.firstOnly && !isCompeteMeasure(initial.compete),
    gearRules: parsed?.gear ?? {},
    toaInvos: parsed?.toaInvos ?? {},
    scoring: normalizeScoreRule(initial.scoring) ?? {},
    places: (initial.places ?? []).join(', '),
    placePrize: initial.placePrize ?? null,
    minRaidLevel: initial.minRaidLevel ? String(initial.minRaidLevel) : '',
    deathlessTeam: initial.partyTeamOnly ? 'all' : t === 'deathless' && initial.coopMinMembers ? 'min' : 'any',
    // Kills: count with the plugin even though every monster is on the hiscores — the only way a raid
    // KC tile can count a shared raid once or require teammates (lib/killSource).
    killPreferPlugin: killSource === 'plugin' && initialKillPicks(initial).every((p) => !!p.key),
    groupRequires,
    trackedItems: initial.itemRequirements?.length
      ? initial.itemRequirements.map((r) => ({ id: r.itemId, name: r.name, perItemAmount: r.requiredAmount, group: r.group ?? undefined }))
      : (initial.trackedItemIds || []).map((id) => ({ id, name: `Item #${id}`, perItemAmount: 1 })),
    eachOn: !!listInit,
    eachNeed: listInit && listInit.need > 0 ? String(listInit.need) : '',
    eachGoals: Object.fromEntries((listInit?.entries ?? []).filter((e) => e.goal !== listInit!.shared).map((e) => [e.key, String(e.goal)])),
    eachSkills: listInit?.list === 'skill' ? listInit.entries.map((e) => e.key) : [],
  };
  return { fields, listInit, initial };
}

// ─── What the fields add up to ──────────────────────────────────────────────────────────────

export interface FieldsContext {
  asPart?: boolean;
  /** The event has started: a kills tile keeps the engine it was saved on. */
  eventStarted?: boolean;
  /** The engine a live kills tile is frozen on (null before the start). */
  frozenKillSource?: KillSource | null;
}

/** Each listed entry's saved part (its id, its engine), by entry key. */
export type ListMeta = Map<string, ListTile['entries'][number]>;

export interface Derived {
  killChoice: KillSourceChoice;
  killSource: KillSource;
  listKind: ComboList | null;
  listKeys: string[];
  listActive: boolean;
  isStat: boolean;
  isDrop: boolean;
  isKill: boolean;
  isRaid: boolean;
  isRun: boolean;
  isCombo: boolean;
  /** A kill, timed or raid tile: it may compete and carry gear rules. */
  fights: boolean;
  /** It may carry gear rules (Limits): a fight, or a combat task (judged on the fight it was done in). */
  limits: boolean;
  /** The competitive kind the API names it: kill, timed or raid. */
  fightKind: 'raid' | 'timed' | 'kill';
  /**
   * The kind lib/competeRules competeError checks a contest against, or null when the tile can't
   * compete: the fights (raid, timed, kill) take every measure; items ('drop', 'gain') and XP or
   * hiscores KC ('stat') take Most alone.
   */
  competeKind: 'raid' | 'timed' | 'kill' | 'drop' | 'gain' | 'stat' | 'valuetotal' | null;
  invosApply: boolean;
  collectionGroups: { key: string; name: string; size: number }[];
  /** Why a kills tile is on the plugin when its monsters are all on the hiscores. */
  pluginReasons: string[];
}

/** The rules on a kills tile that only plugin facts can judge, in words. */
export function killPluginReasons(f: Pick<EditorFields, 'conditions' | 'gearRules' | 'compete' | 'toaInvos'>): string[] {
  const out: string[] = [];
  // Most ranks the kill count gained, which the hiscores can do (lib/competeMore); any other contest
  // is judged on each fight, which only the plugin sees.
  if (f.compete && f.compete !== 'most') out.push('a contest');
  if (f.conditions.streak) out.push('kills in a row');
  if (f.conditions.startCount) out.push('a count at the start');
  if (normalizeGearRules(f.gearRules)) out.push('limits');
  if (normalizeInvocationRule(f.toaInvos)) out.push('ToA invocations');
  return out;
}

export function deriveFields(f: EditorFields, ctx: FieldsContext = {}): Derived {
  const frozen = ctx.frozenKillSource ?? null;
  const pluginReasons = killPluginReasons(f);
  // A start count, a streak, gear rules, invocations or a contest are judged on plugin facts only (the
  // hiscores show a total), so any of them puts the tile on the plugin.
  const killChoice = chooseKillSource(f.killPicks, frozen, f.killPreferPlugin || pluginReasons.length > 0 || !!f.conditions.gear);
  const kind = f.kind;
  const listKind: ComboList | null = f.eachOn && !ctx.asPart ? (kind === 'kills' ? 'kills' : kind === 'skill' ? 'skill' : null) : null;
  const listKeys = listKind === 'kills' ? f.killPicks.map(listKillKey) : listKind === 'skill' ? f.eachSkills : [];
  const listActive = listKeys.length >= 2;
  const killSource: KillSource = killChoice.ok
    ? killChoice.source
    : frozen ?? (f.killPicks.some((p) => !p.key) ? 'plugin' : 'hiscores');
  const isStat = kind === 'skill' || (kind === 'kills' && killSource === 'hiscores');
  const isDrop = kind === 'drop' || kind === 'collection';
  const isKill = kind === 'kills' && killSource === 'plugin';
  const isRun = kind === 'run';
  const isRaid = kind === 'raid' || isRun;
  const isTimed = kind === 'timed';
  const invosApply =
    (isRaid && !isRun && !!f.conditions.raids?.some((p) => p.raid === 'toa')) || (isTimed && activityIsToa(f.timedActivity)) || (isKill && !listActive) || kind === 'drop';
  const collectionGroups: Derived['collectionGroups'] = [];
  const seen = new Map<string, number>();
  for (const i of f.trackedItems) {
    const g = i.group?.trim();
    if (!g) continue;
    const key = g.toLowerCase();
    const at = seen.get(key);
    if (at == null) {
      seen.set(key, collectionGroups.length);
      collectionGroups.push({ key, name: g, size: 1 });
    } else {
      collectionGroups[at].size++;
    }
  }
  const fights = isRaid || isTimed || (isKill && !listActive);
  const competeKind: Derived['competeKind'] = fights
    ? isRaid ? 'raid' : isTimed ? 'timed' : 'kill'
    : listActive || ctx.asPart
      ? null
      : (kind === 'kills' && killSource === 'hiscores') || kind === 'skill'
        ? 'stat'
        : isDrop
          ? 'drop'
          : kind === 'gain'
            ? 'gain'
            : kind === 'value' && f.valueMode === 'total'
              ? 'valuetotal'
              : null;
  return {
    competeKind,
    killChoice,
    killSource,
    listKind,
    listKeys,
    listActive,
    isStat,
    isDrop,
    isKill,
    isRaid,
    isRun,
    isCombo: kind === 'combo',
    fights,
    limits: fights || kind === 'ca',
    fightKind: isRaid ? 'raid' : isTimed ? 'timed' : 'kill',
    invosApply,
    collectionGroups,
    pluginReasons,
  };
}

// ─── The save ───────────────────────────────────────────────────────────────────────────────

export interface PayloadContext extends FieldsContext {
  tileId?: number;
  baseUpdatedAt?: string | null;
  /** The admin's live-event override is on (only sent where it can apply). */
  liveOverride?: boolean;
  teamPlay?: boolean;
  /** The saved part behind each list entry (its id keeps its progress on a re-save). */
  listMeta?: ListMeta;
  /** Coffer gp for coin prizes; null or absent: the fields aren't shown, and the prize isn't sent. */
  prizeCoffer?: number | null;
  /** A points board, and a challenge event: which places pay (lib/challengePrizes settledPlaces). */
  pointsBoard?: boolean;
  challenge?: boolean;
}

export function missionRulesOf(f: EditorFields): TileMissionRules | null {
  if (!f.mission) return null;
  let decay: TileMissionRules['decay'] = null;
  if (f.missionDecayMode !== 'off') {
    const fallback = f.missionDecayMode === 'grow' ? 200 : 50;
    const targetPct = f.missionDecayTargetPct ? Math.max(0, parseInt(f.missionDecayTargetPct, 10) || fallback) : fallback;
    decay = { targetPct, hours: Math.max(1, parseInt(f.missionDecayHours, 10) || 6) };
  }
  return {
    lockout: f.missionLockout,
    reward: f.missionReward,
    firstBonus: f.missionFirstBonus ? Math.max(0, parseInt(f.missionFirstBonus, 10) || 0) : 0,
    decay,
    expiryHours: f.missionExpiryHours ? Math.max(1, parseInt(f.missionExpiryHours, 10) || 6) : null,
    showLocked: f.missionShowLocked,
  };
}

/**
 * The payload a save sends: exactly this kind's fields, every other kind's explicitly null, so the row
 * is always internally consistent.
 */
export function buildTilePayload(f: EditorFields, ctx: PayloadContext = {}): Record<string, unknown> {
  const d = deriveFields(f, ctx);
  const { kind } = f;
  const { isStat, isDrop, isKill, isRaid, isCombo, listActive, listKind, listKeys, killChoice } = d;
  const isLap = kind === 'lap';
  const isPvp = kind === 'pvp';
  const isGain = kind === 'gain';
  const isTimed = kind === 'timed';
  const isDeathless = kind === 'deathless';
  const isLms = kind === 'lms';
  const isValue = kind === 'value';
  const isDiary = kind === 'diary';
  const isCa = kind === 'ca';
  const isClog = kind === 'clog';
  const teamPlay = ctx.teamPlay ?? true;
  const payload: Record<string, unknown> = {
    tileId: ctx.tileId,
    baseUpdatedAt: ctx.baseUpdatedAt ?? null,
    // Signals the server to unlock label/kind/required-amount on a live board (admin-only,
    // recorded as a live override). Ignored before start and for non-admins.
    liveOverride: !!ctx.liveOverride,
    label: f.label || undefined,
    description: f.description || null,
    optional: f.optional,
    lottery: f.lottery,
    autoTrackDisabled: f.autoTrackDisabled,
    points: f.points ? Math.max(0, parseInt(f.points, 10) || 0) : 1,
    ...(ctx.asPart ? {} : { tier: f.tier || null }),
    effortConfig: {
      ...(f.effortSkillRating ? { skillRating: Number(f.effortSkillRating) } : {}),
      ...(f.effortExpectedHours ? { expectedHours: Number(f.effortExpectedHours) } : {}),
      ...(f.effortLockPoints ? { lockPoints: true } : {}),
      ...(f.effortRaidMode
        ? {
            raid: {
              mode: f.effortRaidMode,
              ...(f.effortUniqueDenominator ? { uniqueDenominator: Number(f.effortUniqueDenominator) } : {}),
              ...(f.effortCompletionMinutes ? { completionMinutes: Number(f.effortCompletionMinutes) } : {}),
              ...(f.effortRaidLevel ? { raidLevel: Number(f.effortRaidLevel) } : {}),
            },
          }
        : {}),
    },
    category: f.category.trim() || null,
    ...(ctx.asPart ? {} : { icon: f.iconUrl }),
    // A counter's cap rides only a plugin kills tile (lib/tileCaps); cleared on every other kind.
    capBy: isKill && f.capBy.length > 0 ? f.capBy : null,
    // A combo's rule and parts (lib/combo) — the parts saved with it, each its own tile row.
    comboRule: isCombo ? f.comboRule : null,
    ...(isCombo ? { parts: f.comboParts.map((p) => partPayload(p, f.comboRule.mode, f.comboRule.pieces === true)) } : {}),
    // Mission flag + per-mission scoring (null-rules on a normal tile).
    mission: f.mission,
    missionRules: missionRulesOf(f),
    // defaults — overridden per kind below
    tileType: isCombo ? 'combo' : isDrop ? 'drop' : isKill ? 'kill' : isLap ? 'lap' : isPvp ? 'pvp' : isGain ? 'gain' : isTimed ? 'timed' : isDeathless ? 'deathless' : isRaid ? 'raid' : isLms ? 'lms' : isValue ? (f.valueMode === 'total' ? 'valuetotal' : 'value') : isDiary ? 'diary' : isCa ? 'ca' : isClog ? 'clog' : 'standard',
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

  const listShared = parseInt(listKind === 'kills' ? f.killAmount : f.statGoal, 10);
  const listGoal = (key: string) => parseInt(f.eachGoals[key] ?? '', 10) || listShared;

  if (listActive && listKind) {
    // A list tile saves as a combo of one part per entry (lib/listTile); the editor reads it back as this kind.
    const mode = f.statBasis === 'milestone' ? 'individual' : f.trackingMode;
    payload.tileType = 'combo';
    payload.comboRule = listRule(listKind, parseInt(f.eachNeed, 10) || 0, listKeys.length);
    payload.parts = listKeys.map((key, i) => {
      const goal = listGoal(key);
      const meta = ctx.listMeta?.get(key);
      const id = meta?.id != null ? { id: meta.id } : {};
      if (listKind === 'skill') {
        return { ...id, label: `${goal.toLocaleString('en-US')} ${SKILL_LABELS[key] || key} XP`, tileType: 'standard', statType: 'skill', trackedStat: key, statGoal: goal, statBasis: f.statBasis, trackingMode: mode, requiredAmount: null, targetNpcs: null };
      }
      const pick = f.killPicks[i];
      // Once the event runs, a saved entry keeps the engine it was saved on.
      const c = chooseKillSource([pick], ctx.eventStarted ? (meta?.source ?? ctx.frozenKillSource ?? null) : null, f.killPreferPlugin);
      const label = `${goal.toLocaleString('en-US')} ${pick.name}`;
      return c.ok && c.source === 'hiscores'
        ? { ...id, label, tileType: 'standard', statType: 'boss', trackedStat: c.trackedStat, statGoal: goal, statBasis: f.statBasis, trackingMode: mode, requiredAmount: null, targetNpcs: null }
        : { ...id, label, tileType: 'kill', statType: null, trackedStat: null, statGoal: null, requiredAmount: goal, targetNpcs: c.ok && c.source === 'plugin' ? c.targetNpcs : [pick.name], trackingMode: f.trackingMode, coopCredit: f.coopPerKill ? 'per-kill' : null, coopMinMembers: f.coopMinMembers.trim() ? parseInt(f.coopMinMembers, 10) : null };
    });
    payload.capBy = null;
  } else if (isStat) {
    // A skill tile, or a kills tile whose monsters are all on the hiscores (statType 'boss').
    const killsOnHiscores = kind === 'kills' && killChoice.ok && killChoice.source === 'hiscores';
    payload.statType = kind === 'skill' ? 'skill' : 'boss';
    payload.trackedStat = killsOnHiscores && killChoice.ok && killChoice.source === 'hiscores' ? killChoice.trackedStat : f.trackedStat;
    payload.statGoal = parseInt(killsOnHiscores ? f.killAmount : f.statGoal, 10);
    payload.statBasis = f.statBasis;
    // A milestone is settled per member — a team's lifetime totals summed together are
    // meaningless — so persist the mode the server will actually use.
    payload.trackingMode = f.statBasis === 'milestone' ? 'individual' : f.trackingMode;
  } else if (kind === 'collection') {
    payload.perKillCap = f.oncePerKill ? 1 : null;
    payload.itemRequirements = f.trackedItems.map((i) => {
      const g = i.group?.trim() || null;
      const key = g?.toLowerCase();
      const require = key ? f.groupRequires[key] : undefined;
      return {
        itemId: i.id,
        name: i.name,
        requiredAmount: i.perItemAmount,
        group: g,
        // Written on every row of the set (the reader takes the strictest); null = the whole set.
        groupRequire: g && require && require >= 1 ? require : null,
      };
    });
    payload.groupMode = f.groupMode;
    // Only 'any' mode counts sets, and only once there are sets to count.
    payload.setsRequired = f.groupMode === 'any' && d.collectionGroups.length > 0 && f.setsRequired > 1 ? f.setsRequired : null;
  } else if (kind === 'drop') {
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : null;
    payload.trackedItemIds = f.trackedItems.length > 0 ? f.trackedItems.map((i) => i.id) : null;
    payload.countMode = f.countMode === 'distinct' && f.trackedItems.length > 1 ? 'distinct' : null;
    payload.perKillCap = f.oncePerKill ? 1 : null;
  } else if (isKill && killChoice.ok && killChoice.source === 'plugin') {
    payload.requiredAmount = f.killAmount ? parseInt(f.killAmount, 10) : null;
    payload.targetNpcs = killChoice.targetNpcs;
    payload.trackingMode = f.trackingMode;
    payload.coopCredit = f.coopPerKill ? 'per-kill' : null;
    payload.coopMinMembers = f.coopMinMembers.trim() ? parseInt(f.coopMinMembers, 10) : null;
  } else if (kind === 'lap') {
    // Course names ride the targetNpcs column (the lap tileType reinterprets it), matched
    // verbatim against the game's lap-counter line — so canonicalise anything hand-typed.
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : null;
    payload.targetNpcs = f.lapCourses.map(canonicalAgilityCourse);
    payload.trackingMode = f.trackingMode;
  } else if (kind === 'pvp') {
    // PvP selectors ride the targetNpcs column — 'any', 'team:other', or 'rsn:<name>' entries.
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : null;
    payload.targetNpcs =
      f.pvpTargetMode === 'rsn'
        ? f.pvpRsnsText.split(',').map((s) => s.trim()).filter(Boolean).map((n) => `rsn:${n}`)
        : f.pvpTargetMode === 'anyone'
          ? ['any']
          : ['team:other'];
    payload.trackingMode = f.trackingMode;
    // Optional min-loot floor (gp) — parseGp accepts 5m/500k shorthand; blank/invalid = 0 (none).
    payload.pvpMinLootValue = f.pvpMinLootText.trim() ? parseGp(f.pvpMinLootText) : null;
  } else if (kind === 'diary') {
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : null;
    payload.targetNpcs = f.diarySelectors;
    payload.trackingMode = f.trackingMode;
  } else if (kind === 'clog') {
    // Collection log (lib/clogTiles): the chosen items ARE the pool; pages are kept as labels.
    payload.countMode = f.clogMode;
    payload.targetNpcs = f.clogPages.length > 0 ? f.clogPages : null;
    payload.trackedItemIds = f.clogItemIds.length > 0 ? f.clogItemIds : null;
    payload.requiredAmount = f.requiredAmount.trim() ? parseInt(f.requiredAmount, 10) : null;
    payload.trackingMode = f.trackingMode;
  } else if (kind === 'ca') {
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : null;
    payload.targetNpcs = f.caSelectors;
    payload.trackingMode = f.trackingMode;
  } else if (kind === 'gain') {
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : null;
    payload.trackedItemIds = f.trackedItems.length > 0 ? f.trackedItems.map((i) => i.id) : null;
    payload.trackingMode = f.trackingMode;
  } else if (kind === 'timed' && parseTrialRankTile(f.timedActivity)) {
    // Barracuda Trials rank tile: gated on the exact rank (no cap); requiredAmount = runs needed.
    payload.timedActivity = f.timedActivity.trim();
    payload.timeThresholdSeconds = null;
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : 1;
    payload.trackingMode = f.trackingMode;
    payload.partySize = null;
    payload.minRaidLevel = null;
  } else if (kind === 'timed') {
    payload.timedActivity = f.timedActivity.trim();
    payload.timeThresholdSeconds = clockToSeconds(f.timeThresholdClock);
    // Party gate only makes sense where the plugin can see a party — the raids.
    payload.partySize = activityIsRaid(f.timedActivity) && f.timedPartySize.trim() ? parseInt(f.timedPartySize, 10) : null;
    payload.minRaidLevel = activityIsToa(f.timedActivity) && f.minRaidLevel.trim() ? parseInt(f.minRaidLevel, 10) : null;
  } else if (kind === 'deathless') {
    // The raid rides the timedActivity column; requiredAmount = deathless runs needed;
    // an exact party size (optional) rides timeThresholdSeconds, like the LMS cap.
    payload.timedActivity = f.timedActivity.trim();
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : 1;
    payload.timeThresholdSeconds = f.deathlessPartySize.trim() ? parseInt(f.deathlessPartySize, 10) : null;
    payload.minRaidLevel = activityIsToa(f.timedActivity) && f.minRaidLevel.trim() ? parseInt(f.minRaidLevel, 10) : null;
    // Who may be in the run, and what a run several teammates finished together is worth — the
    // same shared-kill rules as a kill tile (lib/coopRuns), judged on deathless runs.
    payload.partyTeamOnly = teamPlay && f.deathlessTeam === 'all';
    payload.coopMinMembers = teamPlay && f.deathlessTeam === 'min' && f.coopMinMembers.trim() ? parseInt(f.coopMinMembers, 10) : null;
    payload.coopCredit = teamPlay && f.coopPerKill ? 'per-kill' : null;
  } else if (kind === 'lms') {
    // The placement cap rides the timeThresholdSeconds column; requiredAmount = games.
    payload.timeThresholdSeconds = parseInt(f.lmsPlacementCap, 10);
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : 1;
  } else if (kind === 'value') {
    // The gp threshold rides the requiredAmount column; sources ride sourceNpcs.
    payload.requiredAmount = parseGp(f.valueGpText);
  }

  if (isRaid) {
    payload.requiredAmount = f.requiredAmount ? parseInt(f.requiredAmount, 10) : 1;
    payload.conditions = normalizeConditions(f.conditions);
  } else if (kind === 'kills' && !listActive && (f.conditions.startCount || f.conditions.streak)) {
    payload.conditions = { v: 1, ...(f.conditions.startCount ? { startCount: f.conditions.startCount } : {}), ...(f.conditions.streak ? { streak: f.conditions.streak } : {}) };
  } else if (kind === 'drop' && f.conditions.toaLevel) {
    payload.conditions = normalizeConditions({ v: 1, toaLevel: f.conditions.toaLevel });
  }
  // A kill, timed or raid tile may compete and set gear rules; items, XP and hiscores KC may compete on
  // Most alone (lib/competeMore); every other kind clears them.
  const { fights, fightKind, competeKind } = d;
  const compete = f.compete;
  // A measure this kind can't take (a challenge's default Fastest on a kill tile) falls back to Most.
  payload.compete = competeKind && compete ? (competeError(competeKind, compete) ? (competeError(competeKind, 'most') ? null : 'most') : compete) : null;
  payload.places = payload.compete ? parsePlaces(f.places) : null;
  // Sent only where the fields are shown, so an editor without them never touches the prize.
  if (ctx.prizeCoffer != null && !ctx.asPart) {
    payload.placePrize = payload.compete && f.placePrize
      ? { gp: f.placePrize.gp.slice(0, prizeSlots(settledPlaces(parsePlaces(f.places), { pointsBoard: !!ctx.pointsBoard, challenge: !!ctx.challenge }))), hold: f.placePrize.hold }
      : null;
  }
  // First to finish (lib/firstToFinish): pass or fail tiles only; a mission has its own lockout, and a
  // combo's part is its combo's.
  if (!ctx.asPart) payload.firstOnly = !payload.compete && !f.mission && f.firstOnly;
  payload.scoring = fights && compete === 'score' ? normalizeScoreRule(fitRule(f.scoring, factorsFor(contentFor(fightKind, f.conditions, f.timedActivity)))) : null;
  // A combat task takes limits too (never a contest): judged on the fight the task was completed in.
  const gear = d.limits ? normalizeGearRules(f.gearRules) : null;
  // The gear rules come from their own fields, never left over in the raid draft.
  const rest = payload.conditions as TileConditions | null | undefined;
  if (rest) delete rest.gear;
  if (gear) payload.conditions = { ...(rest ?? { v: 1 }), gear };
  // ToA invocation rules, likewise from their own fields; any other kind clears them.
  const invos = d.invosApply ? normalizeInvocationRule(f.toaInvos) : null;
  const withInvos = payload.conditions as TileConditions | null | undefined;
  if (withInvos) delete withInvos.toaInvos;
  if (invos) payload.conditions = { ...(withInvos ?? { v: 1 }), toaInvos: invos };

  if (isDrop || isValue) {
    const npcs = f.sourceNpcsText.split(',').map((s) => s.trim()).filter(Boolean);
    payload.sourceNpcs = npcs.length > 0 ? npcs : null;
  }
  if (isDrop) {
    // Optional raid party-size gate ("solo Cursed phalanx") — rides timeThresholdSeconds.
    // Only persisted while a raid source backs it; without one the plugin could never
    // know the party size and the tile would silently stop counting.
    payload.timeThresholdSeconds = sourcesIncludeRaid(f.sourceNpcsText) && f.dropPartySize.trim() ? parseInt(f.dropPartySize, 10) : null;
  }
  return payload;
}

// ─── Switching kind ─────────────────────────────────────────────────────────────────────────

/** What a tile is called, scored and filed under: kept when its kind changes. Everything else goes. */
const KEPT_ON_SWITCH = [
  'label', 'description', 'optional', 'lottery', 'autoTrackDisabled', 'points', 'tier', 'iconUrl', 'category',
  'effortSkillRating', 'effortExpectedHours', 'effortRaidMode', 'effortLockPoints', 'effortUniqueDenominator', 'effortCompletionMinutes', 'effortRaidLevel',
  'mission', 'missionLockout', 'missionFirstBonus', 'missionDecayMode', 'missionDecayTargetPct', 'missionDecayHours', 'missionExpiryHours', 'missionShowLocked', 'missionReward',
] as const satisfies readonly (keyof EditorFields)[];

/** Blank fields: what a fresh tile of no kind opens with. */
export function blankFields(base: TileConfig, opts: LoadOptions = {}): EditorFields {
  return fieldsFromTile({ ...base, ...KIND_FIELDS_CLEARED, compete: null, scoring: null, places: null, placePrize: null, coopCredit: null, coopMinMembers: null, parts: null } as TileConfig, { ...opts, asPart: true }).fields;
}

/**
 * Switch to another kind, clean: every field of the old kind is cleared (its picks, amounts, rules,
 * limits, contest) and the new kind starts from its own defaults. Only the tile's name, points,
 * tags, picture, mission and balance settings carry over. The caller keeps the old fields for undo.
 */
export function switchKindFields(f: EditorFields, next: TileKind, base: TileConfig, opts: LoadOptions = {}): EditorFields {
  if (next === f.kind) return f;
  const out: EditorFields = { ...blankFields(base, opts), kind: next };
  for (const k of KEPT_ON_SWITCH) (out as unknown as Record<string, unknown>)[k] = f[k];
  if (next === 'raid') {
    // Nothing picked: the host picks the raids (a default of CoX and ToB read as a choice made for them).
    out.conditions = { v: 1, raids: [] };
    out.requiredAmount = '5';
  } else if (next === 'run') {
    out.conditions = { v: 1, raids: [newRunPick()] };
    out.requiredAmount = '1';
  } else if (next === 'combo') {
    out.comboParts = [blankPart(base, 1), blankPart(base, 2)];
  } else if (next === 'lms') {
    out.lmsPlacementCap = '1';
  }
  return out;
}

/**
 * Does a timed clear need a time to beat? Pass or fail does (it completes on a clear under the cap). A
 * contest ranks every clear (fastest, fewest supplies, cheapest gear, most), so the cap is optional:
 * the plugin's rules leave a contest's clear uncapped when none is set (lib/pluginFacts/rules).
 * A Barracuda Trials rank tile is gated on its rank, never a time.
 */
export function timedCapNeeded(f: Pick<EditorFields, 'kind' | 'compete' | 'timedActivity'>): boolean {
  return f.kind === 'timed' && !isCompeteMeasure(f.compete) && !parseTrialRankTile(f.timedActivity);
}
