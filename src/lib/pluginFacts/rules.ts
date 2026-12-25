/**
 * The rule table a plugin with capability `rules` runs on (GET /api/plugin/rules).
 *
 * It tells the client only what it must decide ON THE SPOT: what deserves a screenshot (the frame is
 * gone by the time the site could answer) and what to say in chat right away. Which tile a fact
 * credits, and by how much, is the site's (lib/pluginFacts/match); a rule's `have`/`of` is just the
 * client's starting point for its instant chat line, corrected by every facts reply.
 *
 * Built from the exact config the plugin tracks (the config route's body), so the two never disagree.
 */
import { createHash } from 'node:crypto';
import { isCompeteMeasure } from '@/lib/competeRules';
import { boardLabel } from '@/lib/pluginBoardTiles';
import { statKeys } from '@/lib/tileKinds';
import { kcNamesForKey } from '@/lib/pluginStats';
import { killTargetKeys, type DropTile, type KillTile, type PlainTile, type RaidTile, type ValueTile } from '@/lib/pluginFacts/match';
import { startCountAllows } from '@/lib/tileConditions';
import { pluginItemId } from '@/lib/bannedGear';
import { HEALING_SIP_NAMES, ROOMS, type GearRules } from '@/lib/gearRules';
import { AUTOCAST_SPELLS, SPELL_FAMILIES } from '@/lib/spellRules';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { DIARY_AREAS } from '@/lib/constants';
import { withItemVariants } from '@/lib/itemVariants';

export interface StatTileIn {
  tileId: number;
  label: string;
  statName: string;
  statType: 'skill' | 'boss' | 'kc' | string;
  currentAmount: number;
  goalAmount: number;
  partOf?: number | null;
}

export interface RulesConfigIn {
  trackedDrops?: (DropTile & { partOf?: number | null })[] | null;
  trackedKills?: (KillTile & { partOf?: number | null })[] | null;
  trackedValues?: ValueTile[] | null;
  trackedStats?: StatTileIn[] | null;
  completedTiles?: { tileId: number }[] | null;
  trackedTimed?: (PlainTile & { minRaidLevel?: number; completed?: boolean })[] | null;
  trackedDeathless?: (PlainTile & { minRaidLevel?: number; partyTeamOnly?: boolean; completed?: boolean })[] | null;
  trackedLms?: (PlainTile & { completed?: boolean })[] | null;
  trackedPvp?: (PlainTile & { targets?: string[]; minLootValue?: number })[] | null;
  pvpRoster?: { name: string; teamId: number }[] | null;
  team?: { id: number } | null;
  trackedDiaries?: (PlainTile & { diaries?: string[] })[] | null;
  trackedCombatTasks?: (PlainTile & { tasks?: string[]; counted?: string[] })[] | null;
  trackedClog?: (PlainTile & { mode?: string; items?: string[] | null; groups?: Record<string, number[]>; completed?: boolean; proven?: boolean })[] | null;
  trackedGains?: (PlainTile & { itemIds?: number[]; completed?: boolean })[] | null;
  trackedCombos?: { tileId: number; label: string }[] | null;
  /** Raid tiles (lib/tileConditions); `needsPlugin` = this caller's plugin sends no raid facts. */
  trackedRaids?: (RaidTile & { needsPlugin?: boolean })[] | null;
}

/** What the rule table may ask of this caller's plugin. */
export interface RulesOpts {
  /** It sends `raid` facts and loot's raid level (lib/tileConditionsCheck RAID_FACTS_MIN_PLUGIN). */
  raidFacts?: boolean;
}

/**
 * A tile the plugin judges on the spot (timed, deathless, LMS, PvP, diary, combat task, clog, gain):
 * the event `on` must name one of `keys` (absent = any; "*" = any), already expanded here so the
 * client only checks equality — except timed/deathless, whose key is the activity the client's clear
 * parser matches. The client counts it (`of` 0 = never counted: a one-clear timed tile, a whole-page
 * clog tile), says `say` (a template key, default `on`) and sends the `tile` fact.
 */
export interface EventRule {
  t: number;
  label: string;
  have: number;
  of: number;
  on: 'timed' | 'deathless' | 'lms' | 'pvp' | 'pvpLoot' | 'diary' | 'ca' | 'clog' | 'page' | 'gain' | 'raid';
  keys?: string[];
  /** Keys that never hit, even through a wildcard: a combat task already counted on the tile. */
  no?: string[];
  /** The event's value must be at most this: a clear's seconds, the deaths in a run (0), an LMS place. */
  max?: number;
  /** ...and at least this: a PvP kill's loot (gp). */
  min?: number;
  /** Exact party size (0 = any). */
  party?: number;
  /** ToA: the raid level the run must end at. */
  lvl?: number;
  /** Every player in the raid must be on the team. */
  team?: boolean;
  coop?: boolean;
  /** A clog page: item ids that must all be obtained on the open page. */
  need?: number[];
  say?: string;
  /**
   * Judged on the site (a raid tile, lib/tileConditions): the client never counts it or speaks for it,
   * it only reports each clear whose line names one of `keys` as a `raid` fact. The reply's notes say
   * whether it counted.
   */
  site?: true;
}

export interface DropRule {
  t: number;
  label: string;
  have: number;
  of: number;
  /** Accepted source kinds; absent = anything but PvP. */
  src?: string[];
  /** Loot source names that count (wiki-named; the client compares without the "(qualifier)"). */
  npcs?: string[];
  /** The client may count this tile itself for its chat line: one item = one credit, capped at `of`. */
  simple: boolean;
}

/**
 * An item hunt's target as a drop rule: the plugin shows the drop popup and prints the `hunt` line
 * when it lands, and sends nothing for it (the drop report already does). `t` is the hunt's
 * competition id, negated so it can never be a tile id.
 */
export interface HuntDropRule {
  t: number;
  label: string;
  have: 0;
  of: 1;
  npcs?: string[];
  hunt: string;
  simple: false;
}

export function huntDropRules(targets: { competitionId: number; hunt: string; itemId: number; name: string; sources: string[] }[]): Record<string, HuntDropRule[]> {
  const out: Record<string, HuntDropRule[]> = {};
  for (const h of targets) {
    (out[String(h.itemId)] ??= []).push({
      t: -h.competitionId,
      label: h.name,
      have: 0,
      of: 1,
      ...(h.sources.length ? { npcs: h.sources } : {}),
      hunt: h.hunt,
      simple: false,
    });
  }
  return out;
}

export interface KillRule {
  t: number;
  label: string;
  have: number;
  of: number;
  unit: string;
  /** A cap counter: counted, never a chat line. */
  quiet?: boolean;
  /** Attach the client's view of its company (shared-kill credit). */
  coop?: boolean;
  /** Kills in a row (lib/deathlessStreak): the client says when the player leaves the boss, which breaks it. */
  st?: true;
  /** Its combo's tile: the parts screenshot on the steps of whichever part is furthest along. */
  g?: number;
}

export interface ValueRule {
  t: number;
  label: string;
  /** A single haul at least this big counts; 0 for a running-total tile (every haul counts). */
  min: number;
  have: number;
  of: number;
  src?: string[];
  /** Quiet: no chat line, no screenshot (a Boss Rush's loot; a plugin that does not know it says both). */
  q?: true;
  /** Send the drop's items [id, qty] with its value fact (a Boss Rush prices them itself). */
  it?: true;
}

export interface StatRule {
  t: number;
  label: string;
  /** "xp" (skill) or "kc" (boss / activity count). */
  on: 'xp' | 'kc';
  /** The game names that feed it (a composite tile lists several), as {@link statRuleName} spells them. */
  names: string[];
  have: number;
  of: number;
  /** Chat line every `step` gained; 0 = completion only (a small requirement). */
  step: number;
  /** XP only: announce a step only with gains in ≥ active[0] distinct minutes of the last active[1]. */
  active?: [number, number];
}

export interface RuleTable {
  v: 1;
  /** item id → drop rules (any hit is screenshot-worthy). */
  drops: Record<string, DropRule[]>;
  /** lowercase kill-target key → kill rules. */
  kills: Record<string, KillRule[]>;
  values: ValueRule[];
  stats: StatRule[];
  /** Kill proof policy: tiles with `of` ≥ min screenshot only on `frac` steps (and completion). */
  proof: { min: number; frac: number };
  /** Chat templates; {label} {have} {of} {unit} {pct} are filled in by the client. */
  say: Record<string, string>;
  /** Every drop tile is done (and there is at least one): the client stops counting item gains. */
  blackout: boolean;
  /** A tile judges the fight: kill and clear facts carry the encounter (lib/gearRules). */
  enc?: true;
  /** The supply and spec limits the client checks as they happen, to say a run broke one (fightLimits). */
  lim?: FightLimit[];
  /** With `lim`: the drinks that heal, by the start of their name (lib/gearRules HEALING_SIP_NAMES). */
  heal?: string[];
  events: EventRule[];
}

/**
 * A tile's simple fight limits, for the client to say the moment a run breaks one ("failed this run:
 * you ate a shark"). It only warns: the site still judges every run (lib/gearRules). `src` is what the
 * fight must be: an NPC name hit (lowercase), a run's name, or "raid:toa" / "raid:cox" / "raid:tob".
 * `dl`: a delve or wave tile's depth; past it, nothing more can fail it.
 */
export interface FightLimit {
  t: number;
  label: string;
  src: string[];
  /** No food, no potions, no special attack; at most this many bites or doses. */
  f?: true;
  p?: true;
  s?: true;
  mf?: number;
  md?: number;
  dl?: number;
  /** No healing, or at most this many heals (bites and healing sips). */
  hl?: true;
  mh?: number;
  /** Banned spells: lower-cased names ("*" any), and the autocast values (varbit 276) that are them. */
  sp?: string[];
  sx?: number[];
  /** Nobody in the party dies; the party size as one raid pick asks it (op eq/gte/lte, n). */
  nd?: true;
  po?: string;
  pn?: number;
  /** CoX rooms (RuneLite's room names, lower-cased) the layout must have, and must not: said once it's scouted. */
  rn?: string[];
  ra?: string[];
  /** Banned items: the ids the client reports gear and supplies under (lib/bannedGear pluginItemId); checked against gear, supplies, bites and sips. */
  bi?: number[];
}

/** The client's name for each run kind (AnvilPlugin.runLine). */
const RUN_NAMES: Record<string, string> = { doom: 'doom of mokhaiotl', colo: 'fortis colosseum', inferno: 'inferno', caves: 'fight cave' };

/** The banned families as spell names and autocast values the client can match a cast against. */
function bannedSpells(families: string[] | null | undefined): { sp: string[]; sx?: number[] } | null {
  const fs = (families ?? []).map((k) => SPELL_FAMILIES.find((f) => f.key === k)).filter((f): f is (typeof SPELL_FAMILIES)[number] => !!f);
  if (!fs.length) return null;
  if (fs.some((f) => f.key === 'any')) return { sp: ['*'] };
  const auto = Object.entries(AUTOCAST_SPELLS).filter(([, n]) => fs.some((f) => f.match(n.toLowerCase())));
  return { sp: auto.map(([, n]) => n.toLowerCase()), sx: auto.map(([v]) => Number(v)) };
}

/** Every open kill, timed or raid tile with a limit the client can catch as it happens, as it checks it. */
export function fightLimits(cfg: RulesConfigIn): FightLimit[] {
  const done = new Set((cfg.completedTiles ?? []).map((c) => c.tileId));
  const out: FightLimit[] = [];
  const rows: { tileId: number; label: string; board?: unknown; conditions?: { gear?: GearRules | null; noDeaths?: boolean; raids?: { raid: string; depth?: number | null; party?: { op: string; n: number } | null }[] } | null; completed?: boolean; src: string[] }[] = [
    ...(cfg.trackedKills ?? []).map((k) => ({ ...k, src: (k.targetNpcs ?? []).flatMap(killTargetKeys) })),
    ...(cfg.trackedTimed ?? []).map((t) => ({ ...t, src: t.activity ? [t.activity.trim().toLowerCase()] : [] })),
    ...(cfg.trackedRaids ?? []).map((r) => ({ ...r, src: (r.conditions?.raids ?? []).map((p) => RUN_NAMES[p.raid] ?? `raid:${p.raid}`) })),
  ];
  for (const r of rows) {
    const g = r.conditions?.gear ?? {};
    if (r.completed || done.has(r.tileId) || !r.src.length) continue;
    const lim: FightLimit = { t: r.tileId, label: named(r as { label: string; board?: unknown }), src: [...new Set(r.src)] };
    if (g.noFood) lim.f = true;
    if (g.noPotions) lim.p = true;
    if (g.noSpec) lim.s = true;
    if (g.maxFood != null && g.maxFood > 0) lim.mf = g.maxFood;
    if (g.maxPotionDoses != null && g.maxPotionDoses > 0) lim.md = g.maxPotionDoses;
    if (g.noHealing) lim.hl = true;
    if (g.maxHealing != null && g.maxHealing > 0) lim.mh = g.maxHealing;
    const spells = bannedSpells(g.noSpells);
    if (spells) Object.assign(lim, spells);
    if (r.conditions?.noDeaths) lim.nd = true;
    const room = (keys: string[] | undefined) => (keys ?? []).flatMap((k) => (k.startsWith('cox:') ? (ROOMS.find((x) => x.key === k)?.match ?? []) : []));
    if (room(g.rooms?.need).length) lim.rn = room(g.rooms?.need);
    if (room(g.rooms?.avoid).length) lim.ra = room(g.rooms?.avoid);
    if (g.banned?.length) lim.bi = [...new Set(g.banned.map(pluginItemId))];
    const picks = r.conditions?.raids ?? [];
    // One pick: its party size is known the moment the party is seen. Several: each judged on the site.
    if (picks.length === 1 && picks[0].party) {
      lim.po = picks[0].party.op;
      lim.pn = picks[0].party.n;
    }
    if (!lim.f && !lim.p && !lim.s && !lim.mf && !lim.md && !lim.hl && !lim.mh && !lim.sp && !lim.nd && !lim.po && !lim.rn && !lim.ra && !lim.bi) continue;
    // One run pick: its depth bounds what can fail it. Several picks: the whole run, to be safe.
    if (picks.length === 1 && RUN_NAMES[picks[0].raid] && picks[0].depth) lim.dl = picks[0].depth;
    out.push(lim);
  }
  return out.slice(0, 40);
}

/** A competitive kill tile's `of`: never reached, so the client keeps sending every kill. */
export const COMPETE_OPEN = 1_000_000_000;

/** Where a sustained-activity gate sits for XP lines: gains in 5 distinct minutes of the last 10. */
export const XP_ACTIVE: [number, number] = [5, 10];

/**
 * About a tenth of the requirement, rounded to a clean number (1 / 2 / 2.5 / 5 × a power of ten).
 * Small requirements announce completion only: under 10 for counts, under 10k for XP.
 */
export function statStep(of: number, on: 'xp' | 'kc'): number {
  if (!(of > 0) || of < (on === 'xp' ? 10_000 : 10)) return 0;
  const raw = of / 10;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  const nice = m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10;
  return Math.max(1, Math.round(nice * p));
}

/** A stat name reduced to lowercase letters and digits ("Kree'Arra", "kree arra" → "kreearra"); the plugin folds the KC line / skill the same way. */
export function statRuleName(n: string): string {
  return n.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** An RSN as the client compares it: lowercase, space/underscore runs as one space. */
function rsnKey(n: string): string {
  return n.replace(/[\s_]+/g, ' ').trim().toLowerCase();
}

/** Diary selectors ("Ardougne Elite", "Any Elite", "Lumbridge Any") as "<area> <tier>" keys, "*" either side for Any; an area matches every diary area containing it. */
export function diaryKeys(selectors: string[]): string[] {
  const out = new Set<string>();
  for (const sel of selectors) {
    const s = sel?.trim() ?? '';
    const cut = s.lastIndexOf(' ');
    if (cut <= 0) continue;
    const area = s.slice(0, cut).trim().toLowerCase();
    const tier = s.slice(cut + 1).trim().toLowerCase();
    const tierKey = tier === 'any' ? '*' : statRuleName(tier);
    const areas = area === 'any' ? ['*'] : [area, ...DIARY_AREAS.map((a) => a.toLowerCase()).filter((a) => a.includes(area))].map(statRuleName);
    for (const a of areas) out.add(`${a} ${tierKey}`);
  }
  return [...out];
}

/** PvP selectors as RSN keys: "any" → "*", "team:other" → every rival on the roster, "rsn:<name>" → that name. */
export function pvpKeys(targets: string[], roster: { name: string; teamId: number }[], myTeam: number | null | undefined): string[] {
  const out = new Set<string>();
  for (const sel of targets) {
    const s = sel?.trim() ?? '';
    if (s.toLowerCase() === 'any') out.add('*');
    else if (s.toLowerCase() === 'team:other') {
      if (myTeam != null) for (const r of roster) if (r?.name && r.teamId !== myTeam) out.add(rsnKey(r.name));
    } else if (s.toLowerCase().startsWith('rsn:')) out.add(rsnKey(s.slice(4)));
    // A bare name (older lab boards stored one) is a named bounty too, never nothing.
    else if (s) out.add(rsnKey(s));
  }
  out.delete('');
  return [...out];
}

/** The event rules for the tiles the plugin judges itself, open ones only. */
export function buildEventRules(cfg: RulesConfigIn, opts: RulesOpts = {}): EventRule[] {
  const done = new Set((cfg.completedTiles ?? []).map((c) => c.tileId));
  const combo = new Map((cfg.trackedCombos ?? []).map((c) => [c.tileId, c.label]));
  const open = (r: PlainTile & { completed?: boolean }) => !r.completed && !done.has(r.tileId) && (isCompeteMeasure(r.compete) || (r.currentAmount ?? 0) < Math.max(1, r.requiredAmount ?? 1));
  // A contest gets an unreachable goal: a released plugin stops counting a tile at its goal (RuleEngine.credit).
  const base = (r: PlainTile, on: EventRule['on']): EventRule => ({ t: r.tileId, label: r.label, have: r.currentAmount ?? 0, of: isCompeteMeasure(r.compete) ? COMPETE_OPEN : Math.max(1, r.requiredAmount ?? 1), on });
  const out: EventRule[] = [];
  for (const r of cfg.trackedTimed ?? []) {
    if (r.completed || done.has(r.tileId) || !r.activity) continue;
    // A Barracuda Trials rank tile wants the exact course and rank, no cap or party; it may count runs.
    const trial = !!parseTrialRankTile(r.activity);
    const runs = trial ? Math.max(1, r.requiredAmount ?? 1) : 1;
    out.push({
      ...base(r, 'timed'),
      have: runs > 1 ? r.currentAmount ?? 0 : 0,
      of: runs > 1 ? runs : 0,
      keys: [r.activity],
      // A competitive tile takes every clear (its cap, if any, still applies).
      ...(trial ? {} : { max: r.thresholdSeconds ?? (isCompeteMeasure(r.compete) ? undefined : 0), party: r.partySize ?? 0 }),
      lvl: r.minRaidLevel ?? 0,
      ...(runs > 1 ? { say: 'timedRuns' } : {}),
    });
  }
  for (const r of cfg.trackedDeathless ?? []) {
    if (!open(r) || !r.activity) continue;
    out.push({
      ...base(r, 'deathless'),
      keys: [r.activity],
      max: 0,
      party: r.partySize ?? 0,
      lvl: r.minRaidLevel ?? 0,
      ...(r.partyTeamOnly ? { team: true } : {}),
      ...((r.coopCredit ?? '').toLowerCase() === 'per-kill' || (r.coopMinMembers ?? 0) > 0 ? { coop: true } : {}),
    });
  }
  for (const r of cfg.trackedLms ?? []) {
    if (r.completed || done.has(r.tileId)) continue;
    out.push({ ...base(r, 'lms'), max: Math.max(1, r.placementCap ?? 1) });
  }
  for (const r of cfg.trackedPvp ?? []) {
    const keys = pvpKeys(r.targets ?? [], cfg.pvpRoster ?? [], cfg.team?.id);
    if (!open(r) || keys.length === 0) continue;
    const min = r.minLootValue ?? 0;
    out.push({ ...base(r, min > 0 ? 'pvpLoot' : 'pvp'), keys, ...(min > 0 ? { min } : {}) });
  }
  for (const r of cfg.trackedDiaries ?? []) {
    const keys = diaryKeys(r.diaries ?? []);
    if (open(r) && keys.length) out.push({ ...base(r, 'diary'), keys });
  }
  for (const r of cfg.trackedCombatTasks ?? []) {
    const no = r.counted ?? [];
    const keys = [...new Set((r.tasks ?? []).map((s) => statRuleName(s ?? '')).filter((k) => k && !no.includes(k)))];
    if (open(r) && keys.length) out.push({ ...base(r, 'ca'), keys, ...(no.length ? { no } : {}) });
  }
  for (const r of cfg.trackedClog ?? []) {
    if (r.completed || done.has(r.tileId)) continue;
    const label = r.partOf && combo.has(r.partOf) ? `${combo.get(r.partOf)!.trim()} \u2014 ${r.label.trim()}` : r.label;
    const keys = r.items == null ? ['*'] : [...new Set(r.items.map(statRuleName).filter(Boolean))];
    if (r.mode === 'complete') {
      // A whole-page tile takes slots on its pages uncounted, and waits for a screenshot of each finished page.
      out.push({ ...base(r, 'clog'), label, have: 0, of: 0, keys, say: 'clog0' });
      // The caller's page proof is live: nothing more to capture (a deleted one brings the pages back).
      for (const [page, ids] of r.proven ? [] : Object.entries(r.groups ?? {})) {
        if (ids?.length) out.push({ ...base(r, 'page'), label, have: 0, of: 0, keys: [page], need: ids });
      }
    } else if (open(r)) out.push({ ...base(r, 'clog'), label, keys });
    // Its slots counted but not complete: the unlock push files slots with no screenshot (lib/clogTileCredit),
    // and completing wants one. Kept watched uncounted, so the next slot says so and brings the screenshot.
    else out.push({ ...base(r, 'clog'), label, have: 0, of: 0, keys, say: 'clog0' });
  }
  for (const r of cfg.trackedGains ?? []) {
    if (open(r) && r.itemIds?.length) out.push({ ...base(r, 'gain'), keys: r.itemIds.map(String) });
  }
  // Raid tiles: only for a plugin that sends raid facts. An older one is never handed a rule it
  // can't keep; its panel row says the tile needs the latest plugin instead.
  if (opts.raidFacts !== false) {
    for (const r of cfg.trackedRaids ?? []) {
      if (r.needsPlugin || r.completed || done.has(r.tileId) || (!isCompeteMeasure(r.compete) && r.currentAmount >= Math.max(1, r.requiredAmount)) || !r.keys?.length) continue;
      // Known from the event start that this player can't take it: nothing to report.
      if (r.conditions?.startCount && r.startCount != null && !startCountAllows(r.conditions.startCount, r.startCount)) continue;
      out.push({ ...base(r, 'raid'), label: named(r), keys: r.keys, site: true });
    }
  }
  return out;
}

/**
 * Another board's row (tagged by lib/pluginBoardTiles) says which board in its chat line, so one drop
 * on two boards reads as two lines that can be told apart. Plugin-judged kinds arrive suffixed already.
 */
export function named(r: { label: string; board?: unknown }): string {
  // A practice board's row starts "[Practice] " instead (lib/pluginBoardTiles boardLabel).
  return boardLabel(r.label, r.board as { name?: string | null; practice?: boolean | null } | null | undefined);
}

function isSimpleDrop(d: DropTile): boolean {
  return !d.itemRequirements?.length && d.countMode !== 'distinct' && !(d.perKillCap ?? 0) && !(d.partySize ?? 0);
}


export function buildRuleTable(cfg: RulesConfigIn, opts: RulesOpts = {}): RuleTable {
  const done = new Set((cfg.completedTiles ?? []).map((c) => c.tileId));
  const drops: Record<string, DropRule[]> = {};
  for (const d of cfg.trackedDrops ?? []) {
    // A ToA-level drop tile is judged off the loot's raid level, which an older plugin never sends.
    if (d.conditions?.toaLevel && opts.raidFacts === false) continue;
    const perItem = !!d.itemRequirements?.length;
    // A contest (lib/competeMore) never completes mid-event: every drop past the goal still ranks.
    if (!isCompeteMeasure(d.compete) && (perItem ? done.has(d.tileId) : d.currentAmount >= d.requiredAmount)) continue;
    // Every form of each listed item (the plugin matches by id): the log's sceptre id is not the one Plunder gives.
    const ids = perItem ? withItemVariants(d.itemRequirements!.map((r) => r.itemId)) : d.itemIds ?? [];
    const rule: DropRule = {
      t: d.tileId,
      label: named(d),
      have: d.currentAmount,
      of: isCompeteMeasure(d.compete) ? COMPETE_OPEN : d.requiredAmount,
      // A ToA-level tile can refuse a drop the client would have counted: never its own line.
      simple: isSimpleDrop(d) && !d.conditions?.toaLevel,
      ...(d.acceptedSources?.length ? { src: d.acceptedSources } : {}),
      ...(d.sourceNpcs?.length ? { npcs: d.sourceNpcs } : {}),
    };
    for (const id of new Set(ids)) (drops[id] ??= []).push(rule);
  }

  const kills: Record<string, KillRule[]> = {};
  // Only real combos group their parts' screenshots (a race's easier option is tagged partOf too).
  const combos = new Set((cfg.trackedCombos ?? []).map((c) => c.tileId));
  for (const k of cfg.trackedKills ?? []) {
    const compete = isCompeteMeasure(k.compete);
    if (!compete && k.currentAmount >= k.requiredAmount) continue;
    // A start-count tile this player is known to be out of (lib/tileConditions): not watched at all.
    if (k.conditions?.startCount && k.startCount != null && !startCountAllows(k.conditions.startCount, k.startCount)) continue;
    const cap = k.capOf != null && k.capOf > 0;
    if (cap && done.has(k.capOf!)) continue;
    const rule: KillRule = {
      t: k.tileId,
      label: named(k),
      // A competitive tile never fills: every kill is sent, with no line of its own (the site's reply
      // says where the team stands) and no screenshot milestones.
      have: compete ? 0 : k.currentAmount,
      of: compete ? COMPETE_OPEN : k.requiredAmount,
      unit: k.unit?.trim() || 'kill',
      ...(cap || compete ? { quiet: true } : {}),
      ...((k.coopCredit ?? '').toLowerCase() === 'per-kill' || (k.coopMinMembers ?? 0) > 0 ? { coop: true } : {}),
      ...(k.conditions?.streak ? { st: true as const } : {}),
      ...(k.partOf && combos.has(k.partOf) && !compete ? { g: k.partOf } : {}),
    };
    for (const target of k.targetNpcs ?? []) {
      for (const key of killTargetKeys(target)) if (!(kills[key] ??= []).includes(rule)) kills[key].push(rule);
    }
  }

  const values: ValueRule[] = (cfg.trackedValues ?? [])
    .filter((v) => !v.completed)
    .map((v) => {
      const total = (v.mode ?? '').toLowerCase() === 'total';
      // A contest (Most loot) never fills: every haul at its sources is a result.
      if (total && isCompeteMeasure(v.compete)) return { t: v.tileId, label: named(v), min: 0, have: 0, of: COMPETE_OPEN, ...(v.sources?.length ? { src: v.sources } : {}) };
      return {
        t: v.tileId,
        label: named(v),
        min: total ? 0 : v.thresholdGp,
        have: total ? Math.min(v.currentGp ?? 0, v.thresholdGp) : 0,
        of: v.thresholdGp,
        ...(v.sources?.length ? { src: v.sources } : {}),
      };
    });

  const stats: StatRule[] = [];
  for (const s of cfg.trackedStats ?? []) {
    if (done.has(s.tileId) || !(s.goalAmount > 0) || s.currentAmount >= s.goalAmount) continue;
    const on: 'xp' | 'kc' = s.statType === 'skill' ? 'xp' : 'kc';
    // A composite tile lists several keys; a boss key answers to every name its KC line can carry.
    const keys = statKeys(s.statName);
    const names = (on === 'kc' ? keys.flatMap((k) => { const n = kcNamesForKey(k); return n.length ? n : [k]; }) : keys)
      .map(statRuleName)
      .filter(Boolean);
    if (names.length === 0) continue;
    stats.push({
      t: s.tileId,
      label: s.label,
      on,
      names: [...new Set(names)],
      have: s.currentAmount,
      of: s.goalAmount,
      step: statStep(s.goalAmount, on),
      ...(on === 'xp' ? { active: XP_ACTIVE } : {}),
    });
  }

  const allDrops = cfg.trackedDrops ?? [];
  // A competitive or gear-ruled tile is judged on the fight: the plugin sends its encounter (lib/gearRules).
  const fights = [...(cfg.trackedKills ?? []), ...(cfg.trackedTimed ?? []), ...(cfg.trackedRaids ?? [])];
  // A combat task with limits is judged on the fight it was completed in: its fact carries that too.
  const enc = fights.some((r) => isCompeteMeasure(r.compete) || !!r.conditions?.gear) || (cfg.trackedCombatTasks ?? []).some((r) => !!r.conditions?.gear);
  const lim = fightLimits(cfg);
  return {
    v: 1,
    ...(enc ? { enc: true } : {}),
    ...(lim.length ? { lim, heal: HEALING_SIP_NAMES } : {}),
    blackout: allDrops.length > 0 && allDrops.every((d) => d.currentAmount >= d.requiredAmount),
    drops,
    kills,
    values,
    stats,
    events: buildEventRules(cfg, opts),
    proof: { min: 25, frac: 0.25 },
    say: {
      drop: 'Tracked drop: {label} ({have}/{of})',
      dropPlain: 'Tracked drop: {label}',
      hunt: 'Item hunt: {label} ({hunt})',
      kill: 'Tracked {unit}: {label} ({have}/{of})',
      value: 'Loot worth {gp} counted: {label}',
      xp: '{label}: {have}/{of} xp ({pct}%)',
      kc: '{label}: {have}/{of} ({pct}%)',
      done: 'Tile complete: {label}!',
      timed: 'Tracked timed clear: {label} in {x}',
      timedRuns: 'Tracked timed clear: {label} in {x} ({have}/{of} runs)',
      deathless: 'Tracked deathless run: {label} ({have}/{of})',
      'deathless.max': 'Not deathless: {label} \u2014 {x} this run.',
      'deathless.party': 'Deathless run not counted for {label}: party of {seen}, tile requires {party}.',
      'deathless.team': 'Deathless run not counted for {label}: {why}.',
      lms: 'Tracked LMS placement: {x} \u2014 {label}',
      clog: 'Collection log: +1 slot for {label} ({have}/{of})',
      clog0: 'Collection log: +1 slot for {label}',
      gain: 'Tracking gains: {label} ({have}/{of})',
    },
  };
}

/**
 * A short fingerprint of the rule table a team's plugins count by, progress left out ("have" moves with
 * every credit and needs no refetch): it changes only when what is watched, or how, does.
 */
export function ruleVersion(config: Record<string, unknown>): string {
  const table = buildRuleTable(config as RulesConfigIn);
  const body = JSON.stringify(table, (k, v) => (k === 'have' ? undefined : v));
  return createHash('sha1').update(body).digest('base64url').slice(0, 12);
}
