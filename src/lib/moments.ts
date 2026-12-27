import npcDrops from '@/data/npcDrops.json';
import { isCombat } from '@/lib/combatLevel';
import { clogPageForBoss } from '@/lib/clogKillcounts';
import skillPets from '@/data/skillPets.json';
import combatAchievements from '@/data/combatAchievements.json';
import { BOSSES, metricKeys } from '@/lib/constants';
import { clogPageItems, clogPageNames } from '@/lib/clogDataset';
import { deathCause, shownKiller } from '@/lib/deathSource';
import { FALLEN_MODE, fallenSentence, isFallenDeath } from '@/lib/hardcoreFall';
import { milestoneSentence } from '@/lib/milestoneMoments';
import type { MomentPlace } from '@/lib/momentPlace';
import { DEFAULT_LEVEL_RULES, levelPostMatches, type LevelPost, type LevelRules } from '@/lib/levelRules';

/**
 * What counts as a moment, and which week or board it belongs to.
 *
 * THE PLUGIN DOESN'T DECIDE ANY OF THIS. It reports what it saw — an item, a source, a killer, a
 * price — and everything below runs here, for the same reason the notify route picks the Discord
 * channel and the clog route owns the item catalogue: a clan changing what it considers notable
 * shouldn't have to wait on a plugin release, and 200 clients each holding their own copy of the
 * drop tables would drift apart within a month.
 *
 * NOTHING HERE SCORES. Every input is client-reported and no hiscores read can confirm a drop, so
 * standings stay on the sweep's numbers. This decides what the clan gets to look at.
 *
 * Deliberately importable without a database — the datasets are files — so the rules can be tested
 * directly (tests/moments.test.ts).
 */

/**
 * What we store. 'loot' is a haul that was notable for its price rather than its rarity.
 *
 * 'clog', 'diary' and 'quest' are ACHIEVEMENTS only the clan keeps (see {@link ACHIEVEMENT_KINDS}):
 * a new collection-log slot, a completed achievement diary tier, a finished quest. No board or week
 * claims them; they ride the same columns — `itemName` is the item / diary area / quest, `tier` the
 * diary tier, `sourceKind` 'cape' on the quest that finished the quest cape.
 */
export type MomentKind = 'pet' | 'unique' | 'death' | 'loot' | 'ca' | 'level' | 'clog' | 'diary' | 'quest' | 'milestone';

/**
 * A player's own milestones, kept for their clan whether or not anything is running: combat tasks
 * (at the clan's tier), level milestones (the clan's level rules), new log slots, diaries and quests.
 * Kept 30 days when no board or week holds them (momentsStore sweepClanAchievements).
 */
export const ACHIEVEMENT_KINDS = ['ca', 'level', 'clog', 'diary', 'quest'] as const;

export function isAchievementKind(kind: string): boolean {
  return (ACHIEVEMENT_KINDS as readonly string[]).includes(kind);
}

/** The achievement kinds no board or competition week claims: the clan scope is their only home. */
// 'milestone': Slayer, clues, speedruns, kill counts, BA gambles, clan patterns (lib/milestoneMoments).
const CLAN_ONLY_KINDS = new Set<string>(['clog', 'diary', 'quest', 'milestone']);

/**
 * Once-per-account achievements that are filed TWICE over: one copy in the clan feed and one on every
 * live board the player is drafted onto (never on a competition week). Each scope dedupes on its own.
 * The clan feed lists only the clan copy; a board's feed lists its own.
 */
export const BOARD_COPY_KINDS: ReadonlySet<string> = new Set(['clog', 'diary', 'quest']);

/** Achievement diary tiers, as the completion line names them. */
export const DIARY_TIERS = ['Easy', 'Medium', 'Hard', 'Elite'] as const;

/** A diary tier in its display case, or null for anything else. */
export function diaryTier(v: string | null | undefined): string | null {
  if (!v) return null;
  return DIARY_TIERS.find((t) => t.toLowerCase() === v.trim().toLowerCase()) ?? null;
}

/**
 * The key one achievement is stored under, whatever the client called it, or null for a kind keyed
 * by the client. Each happens once per account, so the thing itself is the key: a log slot reported
 * by two chat lines, a combat task retried in another ten-second bucket, or an older client's
 * differently-shaped key all collapse onto one row. Levels keep the client's key, which is already
 * the skill and the number.
 */
export function achievementDedupKey(
  kind: string,
  o: { itemName?: string | null; taskName?: string | null; tier?: string | null },
): string | null {
  const name = o.itemName?.trim().toLowerCase();
  if (kind === 'clog') return name ? `clog|${name}` : null;
  if (kind === 'quest') return name ? `quest|${name}` : null;
  if (kind === 'diary') {
    const tier = diaryTier(o.tier);
    return name && tier ? `diary|${name}|${tier.toLowerCase()}` : null;
  }
  if (kind === 'ca') {
    const task = o.taskName?.trim().toLowerCase();
    return task ? `ca|${task}` : null;
  }
  return null;
}

/** What the plugin says it saw. Everything except `occurredAt`/`dedupKey` is best-effort. */
export interface Observation {
  kind: 'pet' | 'drop' | 'death' | 'ca' | 'level' | 'clog' | 'diary' | 'quest';
  itemId?: number | null;
  itemName?: string | null;
  quantity?: number | null;
  valueGp?: number | null;
  /** The NPC/chest it came from, or what killed them. */
  source?: string | null;
  sourceKind?: string | null;
  /** 'death' only: the raid it happened in, read off the plugin's killer name (lib/raidNpcs). */
  raid?: string | null;
  /** Where it happened (lib/momentPlace): stored on the row for analytics. */
  place?: MomentPlace | null;
  /** 'death' only: monsters nearby when it happened (lib/itemHunt HuntReport.near). */
  near?: string[] | null;
  kc?: number | null;
  /** 'ca' only: the task as the completion line named it ("Vault of Death"). */
  taskName?: string | null;
  /**
   * 'ca' only: the tier the completion line named — always one of the six, never absent.
   *
   * Every combat task has a tier and the line always says it, so the plugin drops a line whose tier
   * word it can't resolve and the ingest route rejects a `ca` observation without a rankable one.
   * Optional here only because the other kinds have no tier to carry — except 'diary', where it is
   * the diary tier (Easy…Elite).
   *
   * Read as a FALLBACK: our own dataset is asked first, and this answers for a task added to the
   * game since it was built — the one thing the client knows and we don't.
   */
  tier?: string | null;
  //
  // 'level' rides in columns that already exist rather than adding its own: `itemName` carries the
  // skill (null when the news is the total), `quantity` the number reached, and `sourceKind` says
  // which of the three it is — 'skill' for a 99, 'total' for a milestone, 'max' for the last one.
  occurredAt: string;
  /** Client-side idempotency key — a pet fires three chat lines and a kill fires two loot events. */
  dedupKey: string;
}

export interface WeeklyScope {
  id: number;
  type: 'skill' | 'boss' | 'efficiency';
  metric: string;
}

/**
 * What the player was on when a pet or drop landed in a competition: their XP in a skill week, their
 * kill count in a boss week. Only a competition over ONE skill or boss can say: with several, the
 * site does not know which the drop belongs to. `reading` is the site's live reading of the member,
 * keyed like the competition's metric. Pure.
 */
export function weeklyReading(weekly: WeeklyScope | undefined, reading: Record<string, number>): { xp: number | null; kc: number | null } | null {
  if (!weekly || weekly.type === 'efficiency') return null;
  const keys = weekly.metric.split(',').map((k) => k.trim()).filter(Boolean);
  if (keys.length !== 1) return null;
  const value = reading[keys[0]];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return weekly.type === 'skill' ? { xp: Math.round(value), kc: null } : { xp: null, kc: Math.round(value) };
}

export interface EventScope {
  id: number;
  /** Scheduled/actual event start. Used to reject a client backlog captured before the whistle. */
  startedAt?: string;
  /** The team this member plays for on that event, stamped onto every moment it scopes. */
  teamId: number | null;
  /** Sources the board names — tile source/target NPCs and timed activities. */
  sources: string[];
  /** Item ids any tile tracks. A tracked item that credited nothing is still the story of the kill. */
  itemIds: number[];
  /** Hauls worth at least this much are kept whatever they came from. */
  minLootGp: number;
  /**
   * Items that count toward luck (lib/luckWorth via clogLuckBoard): kept whatever the board wants or
   * they sell for, so event luck sees every one — an untradeable vestige clears no price floor.
   */
  luckItemIds?: number[];
}

/**
 * The clan itself, as a scope — what is worth keeping when nothing is running.
 *
 * Every other scope answers "is this about the thing we're doing?", so between a competition ending
 * and the next board starting, nothing was kept at all: a Twisted bow on a quiet Tuesday was thrown
 * away because there was no week for it to belong to. This scope has no subject to be about, so it
 * can only ask whether the moment stands on its own — which makes its floors the ones that decide
 * whether the clan feed is worth reading, and the reason every one of them is clan-editable.
 */
export interface ClanScope {
  /** Hauls worth at least this much are kept. Higher than a board's: this one is always on. */
  minLootGp: number;
  /** The lowest combat-task tier worth keeping. A tier we can't rank ("none") turns them off. */
  minCaTier: string;
  /**
   * Keep deaths too. On by default; the clan feed shows them under their own Deaths chip and never
   * in All, because a clan-wide stream of everyone dying all week would drown the highlights.
   */
  deaths: boolean;
  /**
   * How rare (1 in N) a drop has to be to count on rarity alone: the clan's own "Post drops rarer
   * than 1 in…" setting, the one its Discord rare-drops channel uses, so the feed and the channel
   * agree. Never looser than {@link CLAN_MIN_RARITY_DENOMINATOR}.
   */
  minRarity: number;
  /**
   * Which level-ups the clan announces (lib/levelRules, the clan's `level_rules` setting): the same
   * 99s / total milestones / max its levels channel posts are the ones its feed keeps. Absent = the
   * shipped defaults.
   */
  levelRules?: LevelRules;
}


export interface PlannedMoment {
  kind: MomentKind;
  weeklyCompetitionId: number | null;
  eventId: number | null;
  /** Their side, when the moment belongs to a team event. Null for weekly/solo moments. */
  teamId: number | null;
  itemId: number | null;
  itemName: string | null;
  quantity: number;
  valueGp: number | null;
  source: string | null;
  sourceKind: string | null;
  kc: number | null;
  rarityDenominator: number | null;
  /** 'ca' only: which tier of combat task it was. */
  tier: string | null;
  /** Where it happened (lib/momentPlace), or null. */
  place: MomentPlace | null;
  occurredAt: string;
  /** The client's key, suffixed with the scope — one observation can legitimately land on two boards. */
  dedupKey: string;
}

/**
 * Rarer than this isn't a unique, it's a Tuesday. Same floor the luck boards use, on purpose: a
 * clan that has learned what "1 in 100" means there shouldn't find a different meaning here.
 */
export const MIN_RARITY_DENOMINATOR = 100;

/** Default price floor for a bingo haul that nothing else makes interesting. */
export const DEFAULT_MIN_LOOT_GP = 1_000_000;

/** Collapse a name to something two spellings of it agree on ("Vet'ion" / "vetion"). */
function norm(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Raid rooms, for attributing a DEATH.
 *
 * A drop from a raid arrives under the raid's name (the chest is the source), but nobody dies to
 * "Chambers of Xeric" — they die to Olm, or to Verzik, or to a Nylocas. Without this a raid week's
 * death feed would be permanently empty, which is the opposite of the truth.
 *
 * Only rooms that can actually kill you are listed; the boss's own label and aliases come from
 * BOSSES, so nothing is repeated here.
 */
const RAID_ROOMS: Record<string, string[]> = {
  chambersOfXeric: [
    'Great Olm', 'Tekton', 'Vasa Nistirio', 'Vespula', 'Muttadile', 'Ice demon',
    'Skeletal Mystic', 'Lizardman shaman', 'Guardian', 'Vanguard', 'Abyssal portal',
  ],
  theatreOfBlood: [
    'The Maiden of Sugadinti', 'Pestilent Bloat', 'Nylocas Vasilias', 'Sotetseg', 'Xarpus',
    'Verzik Vitur',
  ],
  tombsOfAmascut: [
    'Akkha', 'Ba-Ba', 'Kephri', 'Zebak', 'Tumeken\'s Warden', 'Elidinis\' Warden', 'Obelisk',
  ],
  gauntlet: ['Crystalline Hunllef'],
  corruptedGauntlet: ['Corrupted Hunllef'],
  barrows: [
    'Ahrim the Blighted', 'Dharok the Wretched', 'Guthan the Infested', 'Karil the Tainted',
    'Torag the Corrupted', 'Verac the Defiled',
  ],
};

// The harder modes share their rooms with the base version — the boss that killed you is the same
// creature whether or not the raid was invocation-boosted.
RAID_ROOMS.chambersOfXericChallengeMode = RAID_ROOMS.chambersOfXeric;
RAID_ROOMS.theatreOfBloodHardMode = RAID_ROOMS.theatreOfBlood;
RAID_ROOMS.tombsOfAmascutExpertMode = RAID_ROOMS.tombsOfAmascut;

const bossNameCache = new Map<string, Set<string>>();

/**
 * Every name a boss legitimately answers to: its label, the nicknames BOSSES already carries, and
 * its raid rooms. Built once per metric.
 */
export function bossSourceNames(metric: string): Set<string> {
  const cached = bossNameCache.get(metric);
  if (cached) return cached;
  const boss = BOSSES.find((b) => b.key === metric);
  const names = new Set<string>();
  if (boss) {
    names.add(norm(boss.label));
    // "raids" is an alias on every raid so the tile pickers can find them by typing it — as a SOURCE
    // name it would make every raid match every other, so short generic aliases are dropped.
    for (const alias of boss.aliases ?? []) {
      if (alias.length >= 4 && alias !== 'raids') names.add(norm(alias));
    }
  }
  for (const room of RAID_ROOMS[metric] ?? []) names.add(norm(room));
  bossNameCache.set(metric, names);
  return names;
}

/** Does a client-reported source name refer to this competition's boss? */
export function matchesBoss(source: string | null | undefined, metric: string): boolean {
  if (!source) return false;
  return bossSourceNames(metric).has(norm(source));
}

const pageCache = new Map<string, string | null>();

/**
 * The collection-log page for a boss — which is the game's own list of what counts as a unique
 * from it, maintained by Jagex rather than by us.
 */
export function bossClogPage(metric: string): string | null {
  if (pageCache.has(metric)) return pageCache.get(metric)!;
  // The shared boss → page map (lib/clogKillcounts), not a name match: the game files TzKal-Zuk under
  // "The Inferno", Sol Heredit under "Fortis Colosseum", a raid's modes under one page.
  const found = clogPageForBoss(metric, clogPageNames());
  pageCache.set(metric, found);
  return found;
}

const uniqueCache = new Map<string, Set<number>>();

/** Item ids the game itself files under this boss. Empty for a boss with no log page. */
export function bossUniqueIds(metric: string): Set<number> {
  const cached = uniqueCache.get(metric);
  if (cached) return cached;
  const page = bossClogPage(metric);
  const ids = new Set(page ? clogPageItems(page).map((i) => i.id) : []);
  uniqueCache.set(metric, ids);
  return ids;
}

const drops = npcDrops as unknown as Record<string, { i: number; d: number; q?: number }[]>;

/**
 * A log item this boss drops more often than this (1-in-N) is filler, not a story — Phantom Muspah
 * logs Ancient essence (1/1.67) and Charged ice (every kill) beside its 1/100 shard.
 */
const COMMON_LOG_DENOMINATOR = 50;
const notableCache = new Map<string, Set<number>>();

/**
 * The boss's log items minus the ones it hands out on most kills.
 *
 * The log page is Jagex's list of what the boss can give you, which is not the same as what is worth
 * a post: it files the essence and ice every Muspah kill drops right next to the Venator shard. Used
 * where "on the page" means "announce it" — the raced boss's always-notify ids, and a week's unique
 * moments — so a BOTW stops posting every pile of essence. An item with no known rate from this
 * boss's own tables (a pet, a raid-chest unique) stays: the dataset cannot call it common.
 */
/**
 * Untradeable collection-log items rarer than 1-in-500 anywhere in the drop dataset — the uniques the
 * plugin's value and rarity gates both miss. An untradeable has no GE price, so it only clears the
 * value floor if its alch value happens to; and a 1/600 Noxious point is more common than the
 * plugin's tightest rarity setting (1/1000). So Araxxor's halberd pieces never posted at all.
 *
 * Pets are left out: they have their own path, and a second "Notable drop" for the same pet would
 * be a double post. Items with no known rate are left out too — rarity is the only filter here, and
 * "unknown" would let in every untradeable in the log. Built once; the inputs are shipped files.
 */
const UNTRADEABLE_UNIQUE_DENOMINATOR = 500;
let untradeableUniqueCache: Set<number> | null = null;

export function untradeableUniqueIds(tradeableIds: Set<number>): Set<number> {
  if (untradeableUniqueCache) return untradeableUniqueCache;
  const rarest = new Map<number, number>();
  for (const table of Object.values(drops)) {
    for (const row of table) {
      if (Number.isFinite(row.d)) rarest.set(row.i, Math.max(rarest.get(row.i) ?? 0, row.d));
    }
  }
  const petPage = clogPageNames().find((p) => norm(p) === norm('All Pets'));
  const pets = new Set(petPage ? clogPageItems(petPage).map((i) => i.id) : []);
  const ids = new Set<number>();
  for (const page of clogPageNames()) {
    for (const item of clogPageItems(page)) {
      if (tradeableIds.has(item.id) || pets.has(item.id)) continue;
      if ((rarest.get(item.id) ?? 0) >= UNTRADEABLE_UNIQUE_DENOMINATOR) ids.add(item.id);
    }
  }
  untradeableUniqueCache = ids;
  return ids;
}

export function bossNotableIds(metric: string): Set<number> {
  const cached = notableCache.get(metric);
  if (cached) return cached;
  const names = bossSourceNames(metric);
  const rarest = new Map<number, number>();
  for (const [source, table] of Object.entries(drops)) {
    if (!names.has(norm(source))) continue;
    for (const row of table) {
      if (!Number.isFinite(row.d)) continue;
      rarest.set(row.i, Math.max(rarest.get(row.i) ?? 0, row.d));
    }
  }
  const ids = new Set(
    [...bossUniqueIds(metric)].filter((id) => {
      const d = rarest.get(id);
      return d == null || d >= COMMON_LOG_DENOMINATOR;
    }),
  );
  notableCache.set(metric, ids);
  return ids;
}
const dropIndexCache = new Map<string, Map<number, { denominator: number; stack: number }>>();

export interface DropInfo {
  /** 1-in-N for this roll. */
  denominator: number;
  /** How many of the item the roll gives. A drop table lists each stack size as its own row. */
  stack: number;
}

/** What the wiki dataset says about an item from a source. Null when we can't place it. */
export function dropInfo(source: string | null | undefined, itemId: number | null | undefined): DropInfo | null {
  if (!source || itemId == null) return null;
  let index = dropIndexCache.get(source);
  if (!index) {
    // The dataset is keyed by the NPC's own name, which is what the client reports — but a client
    // that reports a different casing shouldn't lose its rate, so fall back to a normalized scan.
    const table = drops[source] ?? drops[Object.keys(drops).find((k) => norm(k) === norm(source)) ?? ''];
    index = new Map(
      (table ?? [])
        .filter((d) => Number.isFinite(d.d))
        // Several rows can list the same item at different stack sizes; the RAREST is the one worth
        // pricing a moment against, and it's also the one whose stack size is the big one.
        .sort((a, b) => a.d - b.d)
        .map((d) => [d.i, { denominator: d.d, stack: d.q && d.q > 0 ? d.q : 1 }] as const),
    );
    dropIndexCache.set(source, index);
  }
  return index.get(itemId) ?? null;
}

/** 1-in-N for an item from a source, for display. Null when we can't price it. */
export function dropRate(source: string | null | undefined, itemId: number | null | undefined): number | null {
  return dropInfo(source, itemId)?.denominator ?? null;
}

/**
 * Rare enough, and actually an ITEM rather than a lucky stack size.
 *
 * A drop table lists every stack size as its own roll, so "500 death runes from Zulrah" is a
 * 1-in-1,594 line in the dataset and sails past any rarity floor — it is a rare AMOUNT of a common
 * drop, which is not a moment. The stack check is what tells the two apart.
 */
function isRareSingle(info: DropInfo | null): boolean {
  return !!info && info.denominator >= MIN_RARITY_DENOMINATOR && info.stack <= 1;
}

const petCache = new Map<string, Set<string>>();

/** The pets a skill can produce. Boss pets are absent by design — they match via the boss's log page. */
export function petsForSkill(skill: string): Set<string> {
  const cached = petCache.get(skill);
  if (cached) return cached;
  const names = ((skillPets as { skills?: Record<string, string[]> }).skills?.[skill] ?? []).map(norm);
  const set = new Set(names);
  petCache.set(skill, set);
  return set;
}

/**
 * COMBAT TASKS.
 *
 * A completion line names the tier and the task and nothing else — "you've completed a Grandmaster
 * combat task: Vault of Death" — so which boss it belongs to is ours to answer, out of the same
 * dataset the CA tile picker uses. That's what lets a task land on the week that's racing its boss
 * without the plugin knowing anything about the week.
 */
const CA_TIER_ORDER = ['Easy', 'Medium', 'Hard', 'Elite', 'Master', 'Grandmaster'];

/**
 * Two floors, because "notable" depends on what the clan is doing.
 *
 * ON TOPIC — a task for the boss being raced, or for something the board names. An Easy task is
 * "kill one of these", which everyone racing that boss clears in their first minute, so the floor
 * starts where a task means you did something deliberate.
 *
 * OFF TOPIC — anything else that happened during a bingo. Only the two tiers that are an
 * achievement on their own terms, or the feed becomes a log of everyone's Tuesday.
 */
export const MIN_ON_TOPIC_CA_TIER = 'Hard';
export const MIN_OFF_TOPIC_CA_TIER = 'Master';

/**
 * How rare a drop has to be to reach the CLAN feed on rarity alone.
 *
 * The board's bar is 1-in-100, and rightly: on a board the near-misses are half the story, and the
 * page around them says which board they happened on. A clan feed has no such frame — a line
 * arrives with nothing to explain why it is there — so a 1-in-101 roll of bolt tips is not it.
 */
export const CLAN_MIN_RARITY_DENOMINATOR = 500;

/**
 * What a clan gets before anyone touches the settings. Declared here rather than beside
 * {@link ClanScope} because it reads the tier floor above, which does not exist yet up there.
 */
export const DEFAULT_CLAN_SCOPE: ClanScope = {
  // Five times a board's floor. On a board a 1m haul is context for the week; on a feed that never
  // stops the number has to mean "everyone would want to see this".
  minLootGp: 5_000_000,
  // Master and Grandmaster are an achievement on their own terms, which is exactly the test here.
  minCaTier: MIN_OFF_TOPIC_CA_TIER,
  deaths: true,
  // The Discord rare-drops default (pluginConfig DEFAULT_DROP_RARITY_FLOOR).
  minRarity: 10_000,
};

export interface CaTask {
  name: string;
  /** What the task is about, as the wiki files it. Null for the handful with no single monster. */
  monster: string | null;
  tier: string;
}

const caTasks = (combatAchievements as { tasks?: CaTask[] }).tasks ?? [];
const caByName = new Map(caTasks.map((t) => [norm(t.name), t]));

/** What our dataset knows about a task the client named. Null for one it has never heard of. */
export function caTask(name: string | null | undefined): CaTask | null {
  if (!name) return null;
  return caByName.get(norm(name)) ?? null;
}

/** Rank of a tier, or -1 for a name we don't recognise. */
export function caTierRank(tier: string | null | undefined): number {
  if (!tier) return -1;
  const wanted = tier.toLowerCase();
  return CA_TIER_ORDER.findIndex((t) => t.toLowerCase() === wanted);
}

/**
 * Is this tier at least that one?
 *
 * The FLOOR is the half that can genuinely be nonsense: it is free text an admin types, so a floor
 * we can't rank is never cleared. That is what lets a clan switch combat tasks off by naming a tier
 * that doesn't exist ("none"), and what makes a typo keep nothing rather than everything.
 *
 * The tier being ranked is the observation's, which by the time it reaches here is one of the six
 * (see Observation.tier) — the guard on it is the last line of a defence that already held twice.
 */
function caTierAtLeast(tier: string | null | undefined, floor: string): boolean {
  const rank = caTierRank(tier);
  const floorRank = caTierRank(floor);
  return rank >= 0 && floorRank >= 0 && rank >= floorRank;
}

/**
 * The tier and monster to judge (and display) a reported task by: ours when we know the task, the
 * client's tier as a fallback so a task added to the game after this dataset was built still counts
 * for the two tiers that never need context.
 *
 * The tier is therefore always known — one side or the other has it. The monster is the half that
 * can be null, either because our dataset has never heard of the task or because it is one of the
 * handful the wiki files under no single monster; a task with no monster can never read as on-topic
 * for a week or a board, so it falls to the stricter floor, which is the right way to be unsure.
 */
export function caFacts(obs: Observation): { tier: string | null; monster: string | null } {
  const known = caTask(obs.taskName);
  return { tier: known?.tier ?? obs.tier ?? null, monster: known?.monster ?? null };
}

/** Every pet name we have an owning skill for — the guard the dataset test checks against clog.json. */
export function mappedPetNames(): string[] {
  const all = new Set<string>();
  for (const names of Object.values((skillPets as { skills?: Record<string, string[]> }).skills ?? {})) {
    for (const n of names) all.add(n);
  }
  return [...all];
}

/**
 * The row columns one observation is stored under, before any scope is chosen: what classifyObservation
 * puts on every copy, and what an OBS clip's caption (lib/clipRules) reads through momentSentence.
 */
export function momentFields(obs: Observation) {
  // A combat task has no item and no loot source, so it borrows the two columns that mean "what
  // happened" and "what it was about": the task's name, and the monster our dataset files it under.
  const ca = obs.kind === 'ca' ? caFacts(obs) : null;
  return {
    // A log slot arrives by name (the chat line); the log's own id gives the feed its icon.
    // A pet arrives by name too (its collection-log line); the log's own id gives it its picture.
    itemId: obs.itemId ?? (obs.kind === 'clog' || obs.kind === 'pet' ? clogItemIdByName(obs.itemName) : null),
    itemName: obs.kind === 'ca' ? obs.taskName ?? null : obs.itemName ?? null,
    quantity: Math.max(1, obs.quantity ?? 1),
    valueGp: obs.valueGp ?? null,
    source: (obs.kind === 'ca' ? ca?.monster : obs.source) ?? null,
    sourceKind: obs.kind === 'ca' ? 'ca' : obs.sourceKind ?? null,
    kc: obs.kc ?? null,
    tier: obs.kind === 'diary' ? diaryTier(obs.tier) : obs.kind === 'death' ? (obs.tier === FALLEN_MODE ? FALLEN_MODE : null) : ca?.tier ?? null,
    place: obs.place ?? null,
    occurredAt: obs.occurredAt,
  };
}

/**
 * A drop as the clan feed would judge it with nothing running (the clan backstop of
 * classifyObservation): 'unique' when rare enough, 'loot' when over the clan's value floor, else null.
 * Null for anything that isn't a drop.
 */
export function clanDropKind(obs: Observation, clan: ClanScope): 'unique' | 'loot' | null {
  if (obs.kind !== 'drop') return null;
  const kind = clanKindFor(obs, clan, dropInfo(obs.source, obs.itemId));
  return kind === 'unique' || kind === 'loot' ? kind : null;
}

/**
 * Decide where one observation belongs — nowhere, one board, or several.
 *
 * A moment can legitimately land twice: a pet during a Runecrafting week that is also mid-bingo is
 * the story of both, and making them compete would delete one of them. Each row carries the scope
 * in its dedup key so re-sending the same observation still collapses onto the same rows.
 */
export function classifyObservation(
  obs: Observation,
  scopes: {
    weeklies: WeeklyScope[];
    event: EventScope | null;
    /** Every live board the player is on (the first is `event`). Only log slots, diaries and quests use the rest. */
    boards?: EventScope[];
    clan?: ClanScope | null;
  },
): PlannedMoment[] {
  const planned: PlannedMoment[] = [];
  const base = momentFields(obs);
  const info = dropInfo(obs.source, obs.itemId);
  // Displayed rarity is for the item itself, so a lucky stack size never claims to be a 1-in-1,594
  // drop on a feed line that names the item.
  const rate = info && info.stack <= 1 ? info.denominator : null;

  for (const weekly of scopes.weeklies) {
    const kind = weeklyKindFor(obs, weekly);
    if (!kind) continue;
    planned.push({
      ...base,
      kind,
      weeklyCompetitionId: weekly.id,
      eventId: null,
      teamId: null,
      rarityDenominator: rate ? Math.round(rate) : null,
      dedupKey: `${obs.dedupKey}:w${weekly.id}`,
    });
  }

  if (scopes.event) {
    const kind = eventKindFor(obs, scopes.event, info);
    if (kind) {
      planned.push({
        ...base,
        kind,
        weeklyCompetitionId: null,
        eventId: scopes.event.id,
        teamId: scopes.event.teamId,
        rarityDenominator: rate ? Math.round(rate) : null,
        dedupKey: `${obs.dedupKey}:e${scopes.event.id}`,
      });
    }
  }

  // The clan scope is a BACKSTOP, not a fourth copy: it only catches what nothing else wanted. A
  // drop that already belongs to the week being raced does not need a second row saying it also
  // happened — the clan feed reads across every scope, so one row is enough to appear in all of
  // them. What this adds is the moment that would otherwise have been thrown away for happening on
  // a quiet Tuesday.
  // A log slot, diary or quest is the exception: every live board the player is on gets its own copy
  // (so each board's feed tells it) AND the clan keeps one, whatever the boards did.
  if (BOARD_COPY_KINDS.has(obs.kind)) {
    const kind = clanKindFor(obs, scopes.clan ?? ({} as ClanScope), null);
    if (kind) {
      const boards = scopes.boards ?? (scopes.event ? [scopes.event] : []);
      for (const board of new Map(boards.map((b) => [b.id, b])).values()) {
        planned.push({
          ...base,
          kind,
          weeklyCompetitionId: null,
          eventId: board.id,
          teamId: board.teamId,
          rarityDenominator: null,
          dedupKey: `${obs.dedupKey}:e${board.id}`,
        });
      }
    }
  }

  if ((planned.length === 0 || BOARD_COPY_KINDS.has(obs.kind)) && scopes.clan) {
    const kind = clanKindFor(obs, scopes.clan, info);
    if (kind) {
      planned.push({
        ...base,
        kind,
        weeklyCompetitionId: null,
        eventId: null,
        teamId: null,
        rarityDenominator: rate ? Math.round(rate) : null,
        dedupKey: `${obs.dedupKey}:clan`,
      });
    }
  }

  return planned;
}

/**
 * What this observation is to the clan, with nothing running.
 *
 * No subject to be about, so every test is "does this stand on its own?" — which makes this the
 * strictest of the three, and rightly: a week's feed is read because a week is happening, while
 * this one has to earn attention on an ordinary day.
 */
function clanKindFor(obs: Observation, clan: ClanScope, info: DropInfo | null): MomentKind | null {
  // A pet is always the news, whatever else was or wasn't going on. There is no floor to set here
  // and no clan that would want one.
  if (obs.kind === 'pet') return 'pet';

  if (obs.kind === 'death') return clan.deaths ? 'death' : null;

  if (obs.kind === 'ca') {
    // No board and no week to be on-topic for, so the tier is the whole test. A floor we can't rank
    // ("none", or a typo) keeps nothing — see caTierAtLeast.
    return caTierAtLeast(caFacts(obs).tier, clan.minCaTier) ? 'ca' : null;
  }

  // The level-ups the clan's own levels channel would announce, and nothing smaller.
  if (obs.kind === 'level') return clanWantsLevel(obs, clan) ? 'level' : null;
  // Each happens once per account, ever, so every one is news to the clan.
  if (obs.kind === 'clog') return obs.itemName ? 'clog' : null;
  if (obs.kind === 'diary') return obs.itemName && diaryTier(obs.tier) ? 'diary' : null;
  if (obs.kind === 'quest') return obs.itemName ? 'quest' : null;

  // Two ways for a drop to matter with no board to measure it against: the drop table says it is
  // genuinely rare, or it is simply worth a lot of money. Rarity first, so a rare untradeable
  // (a jar, a pet-adjacent unique) isn't judged on a price it doesn't have.
  if (clanRareDrop(info, obs.quantity ?? 1, clan.minRarity, obs.valueGp)) return 'unique';
  return (obs.valueGp ?? 0) >= clan.minLootGp ? 'loot' : null;
}

/**
 * Rare enough for the clan feed, and an ITEM rather than a pile.
 *
 * Two tightenings over the board's test. The bar is {@link CLAN_MIN_RARITY_DENOMINATOR} rather than
 * 1-in-100, and the QUANTITY has to be one — the dataset prices an item by its rarest line, which
 * for something like Onyx bolts (e) is a single-bolt roll, so a stack of 39 inherits a rarity that
 * was never about the stack. On a board that reads as a near-miss worth keeping; on a feed with no
 * frame it reads as us not knowing what a drop is.
 */
function clanRareDrop(info: DropInfo | null, quantity: number, minRarity: number, valueGp: number | null | undefined): boolean {
  // A drop with a price answers to the clan's rarity setting (or its value floor, tested after this),
  // like its Discord channel: a 1-in-600 seed worth 50k isn't clan news. One with no price (an
  // untradeable: a jar, a unique cosmetic) has nothing else to be judged by, so rarity alone at the
  // feed's own bar.
  const priced = (valueGp ?? 0) > 0;
  const floor = priced ? Math.max(CLAN_MIN_RARITY_DENOMINATOR, Number.isFinite(minRarity) ? minRarity : 0) : CLAN_MIN_RARITY_DENOMINATOR;
  return !!info && info.stack <= 1 && quantity <= 1 && info.denominator >= floor;
}

/**
 * Would this stored row clear the clan's own bar?
 *
 * The clan feed reads across every scope, and the other scopes keep far more than it should show: a
 * board keeps every death, and every drop from a boss it names, because on the board's own page that
 * IS the story — "the tile wanted a hilt and you got a chestplate" only reads that way next to the
 * tile. Dumped into one clan-wide list the same rows are a log of everyone's Tuesday.
 *
 * So the bar is applied when the feed is READ, not when the row is written: the row still belongs to
 * the board that wanted it, the board's own page still shows it, and the floors stay editable
 * without rewriting history. The drop test is the same one {@link clanKindFor} uses, so a drop kept
 * on a quiet week and a drop shown from a board are held to one standard.
 */
export function isClanWorthy(
  row: {
    kind: string;
    tier?: string | null;
    itemId?: number | null;
    itemName?: string | null;
    source?: string | null;
    sourceKind?: string | null;
    quantity?: number | null;
    valueGp?: number | null;
  },
  clan: ClanScope,
): boolean {
  if (row.kind === 'pet') return true;
  if (row.kind === 'death') return clan.deaths;
  if (row.kind === 'ca') return caTierAtLeast(row.tier, clan.minCaTier);
  // A board keeps every level its players report; the clan shows the ones its rules announce.
  if (row.kind === 'level') return clanWantsLevel(row, clan);
  if (CLAN_ONLY_KINDS.has(row.kind)) return true;
  if (clanRareDrop(dropInfo(row.source, row.itemId), row.quantity ?? 1, clan.minRarity, row.valueGp)) return true;
  return (row.valueGp ?? 0) >= clan.minLootGp;
}

/**
 * The panel Feed's bar for one row (lib/pluginUi/feedUi). Stricter than {@link isClanWorthy} on one
 * point: a drop whose price we KNOW must clear the gp floor, rare or not — a 1-in-x Dragonfruit tree
 * seed is still a 200k line, and a feed that a thousand players read can't carry it. The rarity pass
 * is kept only for drops with no price (untradeables). Pets always; other kinds are the caller's.
 */
export function panelFeedWorthy(
  row: { kind: string; itemId?: number | null; source?: string | null; quantity?: number | null; valueGp?: number | null },
  floorGp: number,
): boolean {
  if (row.kind === 'pet') return true;
  if (row.kind !== 'unique' && row.kind !== 'loot') return true;
  if (row.valueGp != null && row.valueGp > 0) return row.valueGp >= floorGp;
  // No price: rarity alone, at the feed's own bar.
  return clanRareDrop(dropInfo(row.source, row.itemId), row.quantity ?? 1, 0, null);
}

/** A board's Feed floor by its size: the more players, the bigger a drop must be to get a line. */
export function eventFeedFloor(players: number): number {
  if (players >= 1000) return 10_000_000;
  if (players >= 500) return 5_000_000;
  if (players >= 100) return 3_000_000;
  return EVENT_FEED_MIN_GP;
}

/**
 * A reported level as the clan's level rules read it. The plugin sends the number in `quantity` and
 * what kind of number in `sourceKind`: 'skill' (a level in `itemName`'s skill), 'total' (a round
 * total level) or 'max'.
 */
export function levelPostOfMoment(m: { itemName?: string | null; sourceKind?: string | null; quantity?: number | null }): LevelPost | null {
  const n = m.quantity ?? 0;
  if (m.sourceKind === 'max') return { type: 'total', milestone: n, maxed: true };
  if (m.sourceKind === 'total') return { type: 'total', milestone: n, maxed: false };
  if (m.sourceKind === 'skill') return { type: isCombat(m.itemName) ? 'combat' : 'skill', level: n };
  return null;
}

/** Would the clan's levels channel announce this level-up? */
export function clanWantsLevel(m: { itemName?: string | null; sourceKind?: string | null; quantity?: number | null }, clan: ClanScope): boolean {
  const post = levelPostOfMoment(m);
  return !!post && levelPostMatches(post, clan.levelRules ?? DEFAULT_LEVEL_RULES);
}

let clogIdByName: Map<string, number> | null = null;

/** A collection-log item's id by its name, or null. A slot's chat line names it and nothing more. */
export function clogItemIdByName(name: string | null | undefined): number | null {
  if (!name) return null;
  if (!clogIdByName) {
    clogIdByName = new Map();
    for (const page of clogPageNames()) {
      for (const item of clogPageItems(page)) {
        const key = norm(item.name);
        if (!clogIdByName.has(key)) clogIdByName.set(key, item.id);
      }
    }
  }
  return clogIdByName.get(norm(name)) ?? null;
}

let clogIds: Set<number> | null = null;

/** Every item with a collection-log slot. */
function clogItemIds(): Set<number> {
  if (clogIds) return clogIds;
  clogIds = new Set();
  for (const page of clogPageNames()) {
    for (const item of clogPageItems(page)) clogIds.add(item.id);
  }
  return clogIds;
}

/** The haul size the board's feed shows whatever it is. */
export const EVENT_FEED_MIN_GP = 1_000_000;

/**
 * Whether a stored board moment is worth a line in the board's feed. Ingest keeps generously —
 * event luck counts every 1-in-128 Dragon boots, and an on-board boss's rune stacks are its tile's
 * story — but a feed of four Vardorvis rune piles reads as spam. The feed shows pets, deaths,
 * levels and combat tasks, plus drops that fill a collection-log slot or are worth at least 1M.
 */
export function isEventFeedWorthy(row: { kind: string; itemId?: number | null; valueGp?: number | null }): boolean {
  if (row.kind !== 'unique' && row.kind !== 'loot') return true;
  if (row.itemId != null && clogItemIds().has(row.itemId)) return true;
  return (row.valueGp ?? 0) >= EVENT_FEED_MIN_GP;
}

/**
 * What this observation is to a competition week, or null when it's nothing to do with it.
 *
 * An efficiency week is account-wide — every drop and death in the game happens "during" it — so it
 * cannot claim by subject, and a feed that keeps everything says as little as one that keeps
 * nothing. It keeps only what stands on its own: every pet, and a drop that clears the clan feed's
 * own rarity bar (clanRareDrop at CLAN_MIN_RARITY_DENOMINATOR: one item, 1 in 500 or rarer). No
 * deaths, no levels, no combat tasks, no hauls kept for their price. That is what gives an
 * efficiency race a "Best drops" list (lib/bestDrops) without turning its feed into the clan's.
 */
function weeklyKindFor(obs: Observation, weekly: WeeklyScope): MomentKind | null {
  if (weekly.type === 'efficiency') {
    if (obs.kind === 'pet') return 'pet';
    if (obs.kind !== 'drop') return null;
    return clanRareDrop(dropInfo(obs.source, obs.itemId), obs.quantity ?? 1, CLAN_MIN_RARITY_DENOMINATOR, obs.valueGp) ? 'unique' : null;
  }
  // Log slots, diaries and quests are the clan's (clanKindFor), never a week's.
  if (CLAN_ONLY_KINDS.has(obs.kind)) return null;

  // A raid across its modes, or several bosses or skills added together: whatever belongs to any
  // one of them belongs to the week.
  const keys = weekly.type === 'boss' || weekly.type === 'skill' ? metricKeys(weekly.metric) : [];
  if (keys.length > 1) {
    for (const metric of keys) {
      const kind = weeklyKindFor(obs, { ...weekly, metric });
      if (kind) return kind;
    }
    return null;
  }

  if (obs.kind === 'ca') {
    // A combat task is boss content by definition, so a skill week has nothing to say about it.
    if (weekly.type !== 'boss') return null;
    const { tier, monster } = caFacts(obs);
    if (!matchesBoss(monster, weekly.metric)) return null;
    return caTierAtLeast(tier, MIN_ON_TOPIC_CA_TIER) ? 'ca' : null;
  }

  if (weekly.type === 'skill') {
    // A 99 in the very skill being raced is the biggest thing that can happen in a skill week, and a
    // 99 in some other skill has nothing to do with it. A total-level milestone belongs to no single
    // skill, so no skill week claims it.
    if (obs.kind === 'level') {
      return obs.sourceKind === 'skill' && !!obs.itemName && norm(obs.itemName) === norm(weekly.metric)
        ? 'level'
        : null;
    }
    // A skill week has no boss to drop from or die to, so only its pets qualify. Which pets those
    // are is the one thing the collection log can't tell us — see src/data/skillPets.json.
    if (obs.kind !== 'pet' || !obs.itemName) return null;
    return petsForSkill(weekly.metric).has(norm(obs.itemName)) ? 'pet' : null;
  }

  // A boss week is about a boss. Somebody's 99 Cooking that week is lovely and is not this week's
  // story; a max is, because a max is everybody's story.
  if (obs.kind === 'level') return obs.sourceKind === 'max' ? 'level' : null;

  const fromThisBoss = matchesBoss(obs.source, weekly.metric);
  if (obs.kind === 'death') {
    return fromThisBoss ? 'death' : null;
  }
  if (obs.kind === 'pet') {
    // A pet with no source (the chat line arrives alone for skilling pets) still counts when the pet
    // itself is on the boss's log page — that's what makes it this boss's pet.
    const onPage = obs.itemId != null && bossUniqueIds(weekly.metric).has(obs.itemId);
    return fromThisBoss || onPage ? 'pet' : null;
  }
  // A drop counts when it came from the boss being raced AND the game itself considers it notable.
  if (!fromThisBoss) return null;
  if (obs.itemId != null && bossNotableIds(weekly.metric).has(obs.itemId)) return 'unique';
  // The boss's log page is Jagex's own list of what's special about it, so where one exists it is
  // the answer — second-guessing it with a rarity floor is how 500 death runes became a highlight.
  if (bossClogPage(weekly.metric)) return null;
  // No page (a boss the log doesn't cover): fall back to the drop table's own rarity.
  return isRareSingle(dropInfo(obs.source, obs.itemId)) ? 'unique' : null;
}

/**
 * What this observation is to a running bingo.
 *
 * Wider than a competition week on purpose. A board is a week of people grinding content THEY chose,
 * and the near-misses are half the fun: the tile wanted a hilt and you got a chestplate, or you got
 * something huge from a boss nobody has a tile for. So a drop qualifies when the board named its
 * source, when the board wants the item (even if the tile was already finished, or the source was
 * wrong, or the drop credited nothing), or when it is simply worth a lot of money.
 */
function eventKindFor(obs: Observation, event: EventScope, info: DropInfo | null): MomentKind | null {
  // Log slots, diaries and quests are the clan's (clanKindFor). A slot that came off a drop already
  // reached the board as that drop.
  if (CLAN_ONLY_KINDS.has(obs.kind)) return null;
  // Every pet and every death during a bingo is a story — no filter, that IS the feed. A 99 or a max
  // reached mid-board is the same kind of story, and the board doesn't have to have asked for it.
  if (obs.kind === 'pet') return 'pet';
  if (obs.kind === 'death') return 'death';
  if (obs.kind === 'level') return 'level';

  if (obs.kind === 'ca') {
    const { tier, monster } = caFacts(obs);
    // On the board — someone's tile sent them to that boss and they cleared a task while there.
    const onBoard = !!monster && event.sources.some((s) => norm(s) === norm(monster));
    return caTierAtLeast(tier, onBoard ? MIN_ON_TOPIC_CA_TIER : MIN_OFF_TOPIC_CA_TIER) ? 'ca' : null;
  }

  const onBoardSource = !!obs.source && event.sources.some((s) => norm(s) === norm(obs.source!));
  const onBoardItem = obs.itemId != null && event.itemIds.includes(obs.itemId);
  const richEnough = (obs.valueGp ?? 0) >= event.minLootGp;
  // Event luck (lib/eventLuck) counts these, so every one is kept and reads as a unique.
  if (obs.itemId != null && event.luckItemIds?.includes(obs.itemId)) return 'unique';
  if (!onBoardSource && !onBoardItem && !richEnough) return null;
  // Genuinely rare reads as a unique; anything kept for its price alone is loot.
  return isRareSingle(info) ? 'unique' : 'loot';
}

/** One line of feed copy. Shared by the page and anything that posts a moment onward. */
export function momentSentence(m: {
  kind: string;
  itemName: string | null;
  quantity: number;
  source: string | null;
  sourceKind?: string | null;
  valueGp: number | null;
  tier?: string | null;
  /** Back-to-back repeats it stands for (lib/feedRuns): "died to Vorkath ×12". */
  run?: { n: number; mixed?: boolean } | null;
}): string {
  const run = m.run && m.run.n > 1 ? m.run : null;
  if (!run) return oneSentence(m);
  if (m.kind === 'death' && run.mixed) return m.source ? `died ×${run.n}, last to ${m.source}` : `died ×${run.n}`;
  return `${oneSentence(m)} ×${run.n}`;
}

function oneSentence(m: Parameters<typeof momentSentence>[0]): string {
  const item = m.itemName ?? 'something';
  const qty = m.quantity > 1 ? `${m.quantity.toLocaleString()} × ` : '';
  switch (m.kind) {
    case 'pet': {
      // A duplicate pet never fires the collection-log line that names it, so the feed says what it
      // honestly knows: that a pet happened.
      const pet = m.itemName ?? 'a pet';
      return m.source ? `got ${pet} from ${m.source}` : `got ${pet}`;
    }
    case 'unique':
      return m.source ? `got ${qty}${item} from ${m.source}` : `got ${qty}${item}`;
    case 'death':
      if (isFallenDeath(m)) return fallenSentence(deathCause(m.source, m.sourceKind));
      return deathCause(m.source, m.sourceKind) ? `died to ${deathCause(m.source, m.sourceKind)}` : 'died';
    case 'level': {
      // The quantity column holds the number reached, and sourceKind says what kind of number it is.
      const n = m.quantity.toLocaleString();
      if (m.sourceKind === 'max') return `maxed, with a total level of ${n}`;
      if (m.sourceKind === 'total') return `reached ${n} total level`;
      return m.itemName ? `reached level ${n} ${m.itemName}` : `reached level ${n}`;
    }
    case 'ca': {
      // The tier is the whole size of the news, so it leads even when we can't name the task.
      const tier = m.tier ? `${m.tier} ` : '';
      return m.itemName
        ? `completed the ${tier}combat task ${m.itemName}`
        : `completed a ${tier}combat task`;
    }
    case 'clog':
      return `filled a new collection log slot: ${item}`;
    case 'diary':
      return `completed the ${m.tier ? `${m.tier} ` : ''}${item} Diary`;
    case 'quest':
      return m.sourceKind === 'cape' ? `completed every quest (${item})` : `completed ${item}`;
    case 'milestone':
      return milestoneSentence(m);
    default:
      return m.source ? `looted ${qty}${item} from ${m.source}` : `looted ${qty}${item}`;
  }
}

export const MOMENT_EMOJI: Record<string, string> = {
  pet: '🐾',
  unique: '✨',
  death: '💀',
  loot: '💰',
  ca: '⚔️',
  level: '🎉',
  clog: '📖',
  diary: '📜',
  quest: '🗺️',
  milestone: '🏅',
};
