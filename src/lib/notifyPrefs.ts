/**
 * What a person's plugin posts to Discord — the switches and floors that used to be RuneLite config
 * items (AnvilConfig: notifyRareDrops, rareDropMinValue, …). They live on the login now, edited on
 * /settings, and reach the plugin already resolved as `me` on /api/plugin/config: the person's choice
 * AND the clan's channel switch, the enforced floors applied. The plugin only reads booleans.
 *
 * Pure: no database. The store is lib/notifyPrefsStore.
 */

import {
  hookKindsOn,
  NO_CLAN_KINDS,
  NO_PERSONAL_KINDS,
  noShotList,
  normalizePersonalKinds,
  pluginWatches,
  watchesFor,
  type ClanKinds,
  type PersonalKinds,
  type Watch,
} from '@/lib/notifyKinds';
import { CLIP_DEFAULTS, normalizeClipPrefs, type ClipPrefs } from '@/lib/clipRules';

export type DropMode = 'or' | 'and';
export const isDropMode = (v: unknown): v is DropMode => v === 'or' || v === 'and';

export const CA_TIERS = ['EASY', 'MEDIUM', 'HARD', 'ELITE', 'MASTER', 'GRANDMASTER'] as const;
export const QUEST_TIERS = ['ALL', 'INTERMEDIATE', 'EXPERIENCED', 'MASTER', 'GRANDMASTER'] as const;
export type CaTier = (typeof CA_TIERS)[number] | 'OFF';
export type QuestTier = (typeof QUEST_TIERS)[number] | 'OFF';
/** Achievement-diary tiers, easiest first. A diary post at or above the tier in force goes out. */
export const DIARY_TIERS = ['EASY', 'MEDIUM', 'HARD', 'ELITE'] as const;
export type DiaryTier = (typeof DIARY_TIERS)[number];
/** Anvil's own tiers, for a person who chose none in a clan that set none. */
export const PLATFORM_TIER_DEFAULTS: { ca: CaTier; quests: QuestTier; diaryTier: DiaryTier } = { ca: 'MASTER', quests: 'MASTER', diaryTier: 'EASY' };
const tierOf = <T extends string>(v: unknown, all: readonly T[]): T | null =>
  typeof v === 'string' && (all as readonly string[]).includes(v.trim().toUpperCase()) ? (v.trim().toUpperCase() as T) : null;
/** A clan's stored default tier (settings text) → the tier, or null for "none set". */
export const storedCaTier = (v: unknown): CaTier | null => tierOf(v, [...CA_TIERS, 'OFF'] as const);
export const storedQuestTier = (v: unknown): QuestTier | null => tierOf(v, [...QUEST_TIERS, 'OFF'] as const);
export const storedDiaryTier = (v: unknown): DiaryTier | null => tierOf(v, DIARY_TIERS);

export interface NotifyPrefs {
  /** Rare drops to the clan drops channel. */
  drops: boolean;
  /**
   * Post drops worth at least this; 0 = off, else never below 1m. NULL = inherit: the clan's default,
   * else Anvil's (see dropGates). Inherit is stored as absent, never as a copied number, so a later
   * change to the clan default reaches everyone still following it.
   */
  dropMin: number | null;
  /** Also post drops rarer than 1 in N; 0 = off, else never looser than 1/1000. NULL = inherit. */
  rarity: number | null;
  /** How the two combine: 'or' (either one) or 'and' (both). NULL = inherit the clan's, else 'or'. */
  dropMode: DropMode | null;
  /**
   * RULE 2: also post drops worth at least this, whatever their rarity (the 15m shard on a 1-in-128
   * 'both' rule). 0 = off; NULL = inherit the clan's, else off.
   */
  dropBig: number | null;
  /** Items this person always posts, by name, on top of the clan's list. Their own webhooks only. */
  alwaysItems: string[];
  /** Post a loot key whose contents total at least this; 0 = off. */
  keyMin: number;
  pets: boolean;
  deaths: boolean;
  /** `{name}` is the RSN. */
  deathMsg: string;
  pvp: boolean;
  clog: boolean;
  levels: boolean;
  diaries: boolean;
  /** Diary completions at or above this tier; null = the clan's default, else every tier. */
  diaryTier: DiaryTier | null;
  /** Combat tasks at or above this tier (and tier clears); OFF posts none. Null = the clan's default, else Anvil's. */
  ca: CaTier | null;
  /** Quests at or above this difficulty; OFF posts none. Null = the clan's default, else Anvil's. */
  quests: QuestTier | null;
  /** Screenshot privacy: chat kinds blanked out of every screenshot the plugin takes (proofs and posts). */
  hide: ShotHide;
  /** Outline a tracked tile drop on the floor while it lies there, so a proof screenshot points it out. */
  markDrops: boolean;
  /** The newer kinds, per-kind screenshots, chat patterns (lib/notifyKinds). Absent fields inherit. */
  announce: PersonalKinds;
  /** OBS clips (lib/clipRules): the switch, which moments make one, and whether the clan's channel gets them. */
  clips: ClipPrefs;
}

/**
 * Chat rows left out of this person's screenshots, by kind. Game messages, broadcasts and the plugin's
 * own lines have no sender, so they're always kept.
 */
export interface ShotHide {
  /** Private messages: the split-PM box and "From/To Name:" chatbox rows. */
  pm: boolean;
  public: boolean;
  /** Clan chat lines from other people. */
  clanOthers: boolean;
  /** Your own clan chat lines. */
  clanSelf: boolean;
  /** The chat channel (friends chat). */
  channel: boolean;
  /** The group ironman channel. */
  group: boolean;
}

export const SHOT_HIDE_DEFAULTS: ShotHide = { pm: true, public: false, clanOthers: false, clanSelf: false, channel: false, group: false };
const SHOT_HIDE_KEYS = Object.keys(SHOT_HIDE_DEFAULTS) as (keyof ShotHide)[];

/** Anvil's own default drop thresholds, under every clan default and every personal choice. */
/** ALL of them in one place: change a platform default here and every fallback follows. */
export const PLATFORM_DROP_DEFAULTS: { value: number; rarity: number; mode: DropMode } = { value: 1_000_000, rarity: 1_000, mode: 'or' };
export const PLATFORM_DROP_VALUE = PLATFORM_DROP_DEFAULTS.value;
export const PLATFORM_DROP_RARITY = PLATFORM_DROP_DEFAULTS.rarity;
/** The loosest a member's own number may be on a shared channel (0 = off is always allowed). */
export const DROP_MINIMUMS = { value: 1_000_000, rarity: 1_000 } as const;
/** The thresholds Anvil shipped before clans could set a default; a stored value equal to these was never chosen. */
export const OLD_DROP_VALUE = 5_000_000;
export const OLD_DROP_RARITY = 10_000;

export const NOTIFY_DEFAULTS: NotifyPrefs = {
  drops: true,
  dropMin: null,
  rarity: null,
  dropMode: null,
  dropBig: null,
  alwaysItems: [],
  keyMin: 1_000_000,
  pets: true,
  deaths: true,
  deathMsg: '{name} just died!',
  pvp: false,
  clog: true,
  levels: true,
  diaries: true,
  diaryTier: null,
  ca: null,
  quests: null,
  hide: SHOT_HIDE_DEFAULTS,
  markDrops: true,
  announce: NO_PERSONAL_KINDS,
  clips: CLIP_DEFAULTS,
};

const MAX_GP = 2_147_483_647;
const DEATH_MSG_MAX = 200;

const gp = (v: unknown, fallback: number) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(MAX_GP, Math.max(0, Math.round(n))) : fallback;
};
/** Absent / null / blank = inherit (null); anything else a clamped number. */
const gpOrInherit = (v: unknown): number | null => (v == null || v === '' ? null : gp(v, 0));
const bool = (v: unknown, fallback: boolean) => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : fallback);

/** Anything (a stored row, a PATCH body, nothing) → a complete, clamped NotifyPrefs. */
export function normalizeNotifyPrefs(raw: unknown): NotifyPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = NOTIFY_DEFAULTS;
  const msg = typeof o.deathMsg === 'string' ? o.deathMsg.trim().slice(0, DEATH_MSG_MAX) : '';
  return {
    drops: bool(o.drops, d.drops),
    dropMin: gpOrInherit(o.dropMin),
    rarity: gpOrInherit(o.rarity),
    dropMode: isDropMode(o.dropMode) ? o.dropMode : null,
    dropBig: gpOrInherit(o.dropBig),
    alwaysItems: normalizeItemNames(o.alwaysItems),
    keyMin: gp(o.keyMin, d.keyMin),
    pets: bool(o.pets, d.pets),
    deaths: bool(o.deaths, d.deaths),
    deathMsg: msg || d.deathMsg,
    pvp: bool(o.pvp, d.pvp),
    clog: bool(o.clog, d.clog),
    levels: bool(o.levels, d.levels),
    diaries: bool(o.diaries, d.diaries),
    diaryTier: storedDiaryTier(o.diaryTier),
    // Absent / null / junk = inherit the clan's default (lib/notifyPrefs tierGates).
    ca: storedCaTier(o.ca),
    quests: storedQuestTier(o.quests),
    hide: normalizeShotHide(o.hide),
    markDrops: bool(o.markDrops, d.markDrops),
    announce: normalizePersonalKinds(o.announce),
    clips: normalizeClipPrefs(o.clips),
  };
}

/** A person's own always-post list: trimmed names, case-insensitively unique, at most 50. */
export const MAX_ALWAYS_ITEMS = 50;
export function normalizeItemNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const name = v.replace(/\s+/g, ' ').trim().slice(0, 60);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= MAX_ALWAYS_ITEMS) break;
  }
  return out;
}

/** Anything → a complete ShotHide; each missing or junk key keeps its default. */
export function normalizeShotHide(raw: unknown): ShotHide {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(SHOT_HIDE_KEYS.map((k) => [k, bool(o[k], SHOT_HIDE_DEFAULTS[k])])) as unknown as ShotHide;
}

/** A stored users.notify_prefs value (JSON text, or NULL for never set) → NotifyPrefs. */
export function parseNotifyPrefs(raw: string | null | undefined): NotifyPrefs {
  if (!raw) return normalizeNotifyPrefs(null);
  try {
    return normalizeNotifyPrefs(JSON.parse(raw));
  } catch {
    return normalizeNotifyPrefs(null);
  }
}

/**
 * The RuneLite config the plugin carried before this move, as its raw stored strings (the plugin
 * uploads them once). Keys are the old AnvilConfig keyNames; anything missing keeps the default.
 */
export function prefsFromRuneLite(raw: Record<string, unknown>): NotifyPrefs {
  let rarity = raw.rareDropMinRarity;
  // The plugin's own one-time bump (migrateConfigDefaults v1): an install still on the 1/5000 shipped
  // default before it ran moves to 1/10000. A deliberate 1/5000 after it ran stays.
  if (String(rarity) === '5000' && !(Number(raw.configDefaultsVersion) >= 1)) rarity = 10_000;
  return normalizeNotifyPrefs({
    drops: raw.notifyRareDrops,
    // A value equal to the old platform default was never chosen: it inherits.
    dropMin: String(raw.rareDropMinValue) === String(OLD_DROP_VALUE) ? null : raw.rareDropMinValue,
    rarity: String(rarity) === String(OLD_DROP_RARITY) ? null : rarity,
    keyMin: raw.lootKeyMinValue,
    pets: raw.notifyPets,
    deaths: raw.notifyDeaths,
    deathMsg: raw.deathMessage,
    pvp: raw.notifyPvpKills,
    clog: raw.notifyClogSlots,
    levels: raw.notifyLevelUps,
    diaries: raw.notifyDiaries,
    // The old default (Master) was never chosen: it inherits.
    ca: raw.caMinTaskTier === PLATFORM_TIER_DEFAULTS.ca ? null : raw.caMinTaskTier,
    quests: raw.questAnnounce === PLATFORM_TIER_DEFAULTS.quests ? null : raw.questAnnounce,
  });
}

/**
 * What a clan says about drop posts. `value` / `rarity` are the DEFAULT for its members (anyone who has
 * not set their own). `hardFloor` is the older clan control, kept: a 1-in-N the clan's channels never
 * go looser than, whatever a member chose. All null = nothing set.
 */
export interface ClanDropSettings {
  value: number | null;
  rarity: number | null;
  /** How its members' two thresholds combine by default; null = either ('or'). */
  mode: DropMode | null;
  /** Rule 2's default: worth at least this posts whatever its rarity. Null/0 = off. */
  big?: number | null;
  hardFloor: number | null;
  /** The clan's default tiers for its members' combat-task, quest and diary posts; absent/null = Anvil's. */
  ca?: CaTier | null;
  quests?: QuestTier | null;
  diaryTier?: DiaryTier | null;
}

/** Loosest first, OFF last: a higher rank posts less. */
const CA_RANK: readonly CaTier[] = [...CA_TIERS, 'OFF'];
const QUEST_RANK: readonly QuestTier[] = [...QUEST_TIERS, 'OFF'];
/** The stricter of a person's own tier and their clan's: a clan's tier is a floor its members can only tighten. */
export const stricterTier = <T extends string>(rank: readonly T[], own: T, floor: T | null | undefined): T =>
  floor != null && rank.indexOf(floor) > rank.indexOf(own) ? floor : own;

/**
 * The tiers in force for one character: the person's own choice, else its clan's default, else
 * Anvil's. A tier the clan set is also a floor: a member's own choice may be stricter (or Off), never
 * looser. A clan that set none leaves its members free, as before.
 */
export function tierGates(p: Pick<NotifyPrefs, 'ca' | 'quests' | 'diaryTier'>, clan: ClanDropSettings = NO_CLAN_DROPS): { ca: CaTier; quests: QuestTier; diaryTier: DiaryTier } {
  return {
    ca: stricterTier(CA_RANK, p.ca ?? clan.ca ?? PLATFORM_TIER_DEFAULTS.ca, clan.ca),
    quests: stricterTier(QUEST_RANK, p.quests ?? clan.quests ?? PLATFORM_TIER_DEFAULTS.quests, clan.quests),
    diaryTier: stricterTier(DIARY_TIERS, p.diaryTier ?? clan.diaryTier ?? PLATFORM_TIER_DEFAULTS.diaryTier, clan.diaryTier),
  };
}

/** Does a diary completion of this tier ("Hard") post under the tier in force? An unknown tier posts. */
export function diaryTierPasses(tier: unknown, min: DiaryTier): boolean {
  const at = DIARY_TIERS.indexOf(String(tier ?? '').trim().toUpperCase() as DiaryTier);
  return at < 0 || at >= DIARY_TIERS.indexOf(min);
}
export const NO_CLAN_DROPS: ClanDropSettings = { value: null, rarity: null, mode: null, hardFloor: null };

export type DropSource = 'custom' | 'clan' | 'platform';

export interface DropGates {
  /** Value gate in gp; 0 = off. */
  value: number;
  /** Rarity gate as 1-in-N; 0 = off. */
  rarity: number;
  /** 'or': a drop posts on value OR rarity. 'and': it needs both (a threshold that is off isn't required). */
  mode: DropMode;
  /** Rule 2: worth at least this posts whatever its rarity; 0 = off. */
  big: number;
  valueSource: DropSource;
  raritySource: DropSource;
  modeSource: DropSource;
}

/**
 * The gates in force for ONE character: the person's own number if they set one, else the default of
 * the clan that character is in, else Anvil's. A character with no clan passes NO_CLAN_DROPS. Own
 * numbers stay clamped (value at least 1m, rarity at least 1/1000; 0 = off) so a shared channel can't be
 * spammed, and the clan's hard floor still lifts the rarity gate (off stays off).
 */
export function dropGates(p: Pick<NotifyPrefs, 'dropMin' | 'rarity'> & { dropMode?: DropMode | null; dropBig?: number | null }, clan: ClanDropSettings = NO_CLAN_DROPS): DropGates {
  const clanValue = clan.value != null && clan.value > 0 ? clan.value : null;
  const clanRarity = clan.rarity != null && clan.rarity > 0 ? clan.rarity : null;
  const valueSource: DropSource = p.dropMin != null ? 'custom' : clanValue != null ? 'clan' : 'platform';
  const raritySource: DropSource = p.rarity != null ? 'custom' : clanRarity != null ? 'clan' : 'platform';
  const modeSource: DropSource = p.dropMode != null ? 'custom' : clan.mode != null ? 'clan' : 'platform';
  const value = p.dropMin ?? clanValue ?? PLATFORM_DROP_DEFAULTS.value;
  const rarity = p.rarity ?? clanRarity ?? PLATFORM_DROP_DEFAULTS.rarity;
  const hard = clan.hardFloor != null && clan.hardFloor > 0 ? clan.hardFloor : 0;
  // A clan's own default is the clan's call, however loose. A member's own number may go as loose as
  // their clan's default or DROP_MINIMUMS, whichever is looser — never past both.
  const minValue = Math.min(DROP_MINIMUMS.value, clanValue ?? Infinity);
  const minRarity = Math.min(DROP_MINIMUMS.rarity, clanRarity ?? Infinity);
  return {
    value: value <= 0 ? 0 : Math.max(minValue, value),
    rarity: rarity <= 0 ? 0 : Math.max(minRarity, rarity, hard),
    mode: p.dropMode ?? clan.mode ?? PLATFORM_DROP_DEFAULTS.mode,
    // As loose as the clan's own rule 2 or Anvil's value minimum, whichever is looser: never 1 gp.
    big: (() => {
      const clanBig = clan.big != null && clan.big > 0 ? clan.big : null;
      const big = p.dropBig ?? clanBig ?? 0;
      return big <= 0 ? 0 : p.dropBig != null ? Math.max(Math.min(DROP_MINIMUMS.value, clanBig ?? Infinity), big) : big;
    })(),
    valueSource,
    raritySource,
    modeSource,
  };
}

/**
 * One of a person's own webhooks: its explicit filters, null = follow the person's gates. A webhook
 * is the person's own channel, so its numbers may be looser than the shared floors (value at least 1,
 * rarity at least 1).
 */
export interface HookDropFilter {
  id: number;
  minValue: number | null;
  minRarity: number | null;
  mode: DropMode | null;
}

export function hookGates(base: DropGates, h: Pick<HookDropFilter, 'minValue' | 'minRarity' | 'mode'>): DropGates {
  return {
    value: h.minValue != null ? Math.max(1, h.minValue) : base.value,
    rarity: h.minRarity != null ? Math.max(1, h.minRarity) : base.rarity,
    mode: h.mode ?? base.mode,
    big: base.big,
    valueSource: base.valueSource,
    raritySource: base.raritySource,
    modeSource: base.modeSource,
  };
}

/** The loosest of several gates: off (0) is ignored unless nothing else is set. */
const loosest = (xs: number[]) => {
  const on = xs.filter((x) => x > 0);
  return on.length ? Math.min(...on) : 0;
};

/** A drop gate with a mode's own threshold folded in: off stays off, else the looser of the two. */
export const modeGate = (main: number, mode: number | null | undefined) =>
  main <= 0 || !mode || mode <= 0 ? main : Math.min(main, mode);

/** The clan's channel switches as /api/plugin/config sends them (lib/pluginConfigEnrolled notifyFlags). */
export type NotifyChannelFlags = Partial<
  Record<'rareDrops' | 'deaths' | 'combatAchievements' | 'pvpKills' | 'pets' | 'levels' | 'quests' | 'diaries' | 'collectionLog', boolean>
>;

/** What the plugin reads (PluginConfigResponse.Me). */
export interface PluginMe {
  drops: boolean;
  /** The screenshot gate: the loosest value floor in force here (the site judges the post itself). */
  dropMin: number;
  keyMin: number;
  /** The loosest rarity floor in force here — /api/plugin/rules builds its rare table from it. */
  floor: number;
  pets: boolean;
  deaths: boolean;
  deathMsg: string;
  pvp: boolean;
  clog: boolean;
  levels: boolean;
  /** The clan's level channel is on (LevelRules.resolve's clan half). */
  levelsClan: boolean;
  diaries: boolean;
  /** CombatAchievementTier names that post; empty = none (tier clears too). */
  ca: string[];
  /** Quest difficulties that post; "*" = every quest, listed or not. */
  quests: string[];
  /** Screenshot privacy (every screenshot, not gated by any clan switch). */
  hide: ShotHide;
  /** Mark tracked tile drops on the floor (the plugin's marker; older plugins ignore it, absent = on). */
  markDrops: boolean;
  /** Game lines that post (lib/notifyKinds watchesFor). */
  watch: Watch[];
  /** Post kinds whose announcement goes without a screenshot. Tile proofs are never affected. */
  noShot: string[];
  /** Private hook kinds that are on, with their floor (GE gp). */
  on: Record<string, number>;
  /** OBS video: Clips and "Record video with OBS" both on. The plugin connects to OBS only when it is on (all plugins read it so). */
  clips: boolean;
  /** The Clips switch: the plugin keeps scene replays and its clip hotkey works. Plugins from before replays ignore it. */
  replays: boolean;
  /** Each client clips its own window through OBS Source Record (multi-client players). */
  clipsPerWindow: boolean;
  /** Record session and Record raids (clips.session / clips.raids): the plugin's session recording follows them. */
  recordSession: boolean;
  recordRaids: boolean;
  /** Also go live when I record (clips.liveWithRec): a recording the plugin starts starts a stream too. Older plugins ignore it. */
  liveRec: boolean;
}

export function pluginMe(
  prefs: NotifyPrefs,
  flags: NotifyChannelFlags | null | undefined,
  clan: ClanDropSettings,
  mode: { dropMinValue: number | null; dropRarityFloor: number | null } | null | undefined,
  hooks: HookDropFilter[] = [],
  clanKinds: ClanKinds = NO_CLAN_KINDS,
): PluginMe {
  const gates = dropGates(prefs, clan);
  // The screenshot gate is the loosest of the person's gates and their drop webhooks' own filters; the
  // site then judges each destination (lib/notifyDrops judgeDropFor).
  const each = [gates, ...hooks.map((h) => hookGates(gates, h))];
  const f = flags ?? {};
  const tiers = tierGates(prefs, clan);
  const caFrom = CA_TIERS.indexOf(tiers.ca as (typeof CA_TIERS)[number]);
  const questFrom = QUEST_TIERS.indexOf(tiers.quests as (typeof QUEST_TIERS)[number]);
  return {
    // A personal drop webhook needs no clan channel (like pets): the plugin still sends, and the site
    // judges each destination, so a clan with no drop channel gets nothing and the hook gets its own.
    drops: prefs.drops && (!!f.rareDrops || hooks.length > 0),
    dropMin: modeGate(loosest(each.map((g) => g.value)), mode?.dropMinValue),
    keyMin: prefs.keyMin,
    floor: modeGate(loosest(each.map((g) => g.rarity)), mode?.dropRarityFloor),
    // The server decides a pet's destinations live (a personal webhook needs no clan channel), so
    // only the person's own switch gates it — the plugin's old petAnnouncementEnabled.
    pets: prefs.pets,
    deaths: prefs.deaths && !!f.deaths,
    deathMsg: prefs.deathMsg,
    pvp: prefs.pvp && !!f.pvpKills,
    clog: prefs.clog && !!f.collectionLog,
    levels: prefs.levels,
    levelsClan: !!f.levels,
    diaries: prefs.diaries && !!f.diaries,
    ca: f.combatAchievements && caFrom >= 0 ? CA_TIERS.slice(caFrom) : [],
    // "ALL" is rank 0: every quest, including one the difficulty list doesn't know.
    quests: !f.quests || questFrom < 0 ? [] : questFrom === 0 ? ['*'] : QUEST_TIERS.slice(questFrom),
    hide: { ...prefs.hide },
    markDrops: prefs.markDrops,
    watch: pluginWatches(watchesFor(prefs.announce, clanKinds)),
    noShot: noShotList(prefs.announce, clanKinds),
    on: hookKindsOn(prefs.announce),
    clips: prefs.clips.on && prefs.clips.obs,
    replays: prefs.clips.on,
    clipsPerWindow: prefs.clips.on && prefs.clips.obs && prefs.clips.perWindow,
    recordSession: prefs.clips.on && prefs.clips.session,
    recordRaids: prefs.clips.on && prefs.clips.raids,
    liveRec: prefs.clips.on && prefs.clips.liveWithRec,
  };
}
