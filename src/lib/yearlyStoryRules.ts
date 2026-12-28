// The yearly Wrapped as a story: full-screen slides, one moment of the year each, then the title
// card. The pure half: lib/yearlyStory loads the inputs, the page draws the slides and the card
// routes draw the same slides as squares, so a saved picture always says what the slide said.
//
// HONESTY. Only what happened this year, as far as Anvil can tell. Everything here sits on top of
// lib/monthlyWrapped, which already leaves out what a first sync brings (log slots with no
// first_seen_at, the PBs of the first push). Hours per activity are ESTIMATED from the year's kills
// and XP at the efficiency model's rates (lib/efficiency periodHours), and the slide says so.

import { wikiImageUrl } from '@/lib/assetUrls';
import { ACTIVE_DAYS_NEEDED, isActiveDay, weekOf } from '@/lib/activityStreak';
import { BOSSES } from '@/lib/constants';
import { ordinal, shortNumber } from '@/lib/eventWrappedRules';
import { dropValue, isMegarare } from '@/lib/wrappedLoot';
import type { YearlyWrapped } from '@/lib/yearlyWrappedRules';

// ── The season ──────────────────────────────────────────────────────────────────────────────────

/**
 * The year whose Wrapped is "out" right now, for the banner and the ribbon: from 1 December (when
 * the year opens, lib/monthlyWrappedRules wrappedOpensAt) to the end of January. Null otherwise.
 */
export function wrappedSeason(now: Date = new Date()): string | null {
  const m = now.getUTCMonth();
  if (m === 11) return String(now.getUTCFullYear());
  if (m === 0) return String(now.getUTCFullYear() - 1);
  return null;
}

// ── Rarity tiers ────────────────────────────────────────────────────────────────────────────────

export type RarityTier = 'common' | 'uncommon' | 'rare' | 'mega';

/** Under 1 in 100 blue, 1 in 100 green, 1 in 500 orange, 1 in 1,000 and rarer pink. */
export function rarityTier(denominator: number | null | undefined): RarityTier {
  const d = denominator ?? 0;
  if (d >= 1000) return 'mega';
  if (d >= 500) return 'rare';
  if (d >= 100) return 'uncommon';
  return 'common';
}

export const TIER_COLOR: Record<RarityTier, string> = {
  common: '#6f9ccc',
  uncommon: '#6fae7c',
  rare: '#d88a3a',
  mega: '#c77aa8',
};

// ── The year's days ─────────────────────────────────────────────────────────────────────────────

export interface StoryDayRow {
  day: string;
  xpGained: number;
  ehbMilliGained: number;
  /** lib/statDeltas JSON: { skills?: {key: xp}, bosses?: {key: kc} }. */
  deltas: string | null;
}

export interface YearDays {
  /** Days that counted as play (lib/activityStreak isActiveDay), sorted. */
  activeDays: string[];
  /** The longest run of consecutive active days. */
  longestRun: number;
  /** Per calendar month (0 = January): XP and boss kills. */
  months: { xp: number; kills: number }[];
  /** XP gained per skill and kills per boss over the year. */
  skillGains: Record<string, number>;
  bossGains: Record<string, number>;
  /** The day with the most XP, per month. */
  bestDayByMonth: (string | null)[];
  /** Game weeks of the year (Wednesday reset), and whether each counted for the streak. */
  weeks: boolean[];
}

function parseDeltas(json: string | null): { skills?: Record<string, number>; bosses?: Record<string, number> } {
  if (!json) return {};
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}

const DAY_MS = 86_400_000;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Everything the story reads off the year's daily rows. */
export function shapeYearDays(year: string, rows: StoryDayRow[], today: string): YearDays {
  const months = Array.from({ length: 12 }, () => ({ xp: 0, kills: 0 }));
  const bestDay: { day: string; xp: number }[] = Array.from({ length: 12 }, () => ({ day: '', xp: 0 }));
  const skillGains: Record<string, number> = {};
  const bossGains: Record<string, number> = {};
  const active = new Set<string>();
  for (const r of rows) {
    if (!r.day.startsWith(`${year}-`)) continue;
    const m = Number(r.day.slice(5, 7)) - 1;
    const d = parseDeltas(r.deltas);
    const xp = Math.max(0, r.xpGained);
    months[m].xp += xp;
    if (xp > bestDay[m].xp) bestDay[m] = { day: r.day, xp };
    for (const [k, v] of Object.entries(d.skills ?? {})) if (v > 0) skillGains[k] = (skillGains[k] ?? 0) + v;
    for (const [k, v] of Object.entries(d.bosses ?? {})) {
      if (!(v > 0)) continue;
      bossGains[k] = (bossGains[k] ?? 0) + v;
      months[m].kills += v;
    }
    if (isActiveDay(r)) active.add(r.day);
  }
  const activeDays = [...active].sort();

  let longestRun = 0;
  let run = 0;
  let prev = -Infinity;
  for (const d of activeDays) {
    const ms = dayMs(d);
    run = ms - prev === DAY_MS ? run + 1 : 1;
    prev = ms;
    longestRun = Math.max(longestRun, run);
  }

  // The game weeks that start inside the year, up to today.
  const perWeek = new Map<string, number>();
  for (const d of activeDays) perWeek.set(weekOf(d), (perWeek.get(weekOf(d)) ?? 0) + 1);
  const weeks: boolean[] = [];
  const end = today < `${year}-12-31` ? today : `${year}-12-31`;
  for (let ms = dayMs(weekOf(`${year}-01-01`)); ms <= dayMs(end); ms += 7 * DAY_MS) {
    const w = new Date(ms).toISOString().slice(0, 10);
    if (w < `${year}-01-01` && weeks.length === 0 && !perWeek.has(w)) continue;
    weeks.push((perWeek.get(w) ?? 0) >= ACTIVE_DAYS_NEEDED);
  }

  return {
    activeDays,
    longestRun,
    months,
    skillGains,
    bossGains,
    bestDayByMonth: bestDay.map((b) => (b.xp > 0 ? b.day : null)),
    weeks,
  };
}

// ── Top activities ──────────────────────────────────────────────────────────────────────────────

export interface Activity {
  /** 'skill:slayer' or 'boss:alchemicalHydra'. */
  key: string;
  kind: 'skill' | 'boss';
  name: string;
  hours: number;
}

const skillName = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);
export const bossLabel = (key: string) => BOSSES.find((b) => b.key === key)?.label ?? key;

/** The skills whose training is fighting: their activity reads "Ranged training", not "Ranged". */
const COMBAT = new Set(['attack', 'strength', 'defence', 'ranged', 'magic', 'hitpoints']);

/**
 * Where the hours went, biggest first: estimated hours per skill and per boss (lib/efficiency
 * periodHours), anything under an hour left out. Six at most. Fewer than three is no slide.
 */
export function topActivities(hours: { skills: Record<string, number>; bosses: Record<string, number> }, limit = 6): Activity[] {
  const all: Activity[] = [
    ...Object.entries(hours.skills).map(([k, h]) => ({
      key: `skill:${k}`,
      kind: 'skill' as const,
      name: COMBAT.has(k) ? `${skillName(k)} training` : skillName(k),
      hours: h,
    })),
    ...Object.entries(hours.bosses).map(([k, h]) => ({ key: `boss:${k}`, kind: 'boss' as const, name: bossLabel(k), hours: h })),
  ];
  return all
    .filter((a) => a.hours >= 1)
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** "Hydra, then Agility": the two biggest, by their short names. */
export function activitiesHeadline(list: Activity[]): string {
  const short = (a: Activity) => {
    if (a.kind === 'skill') return a.name.replace(/ training$/, '');
    // A one-word alias that is a word of the name ("Hydra" for Alchemical Hydra); never a nickname
    // for something else ("Colosseum" for Sol Heredit, "Raids" for any raid).
    const b = BOSSES.find((x) => x.key === a.key.slice(5));
    const words = a.name.toLowerCase().split(/\s+/);
    const alias = b?.aliases?.find((s) => s.length >= 4 && !/\s/.test(s) && words.includes(s) && s !== words.join(' '));
    return alias ? alias.charAt(0).toUpperCase() + alias.slice(1) : a.name;
  };
  if (list.length === 0) return '';
  if (list.length === 1) return short(list[0]);
  return `${short(list[0])}, then ${short(list[1])}`;
}

// ── Titles ──────────────────────────────────────────────────────────────────────────────────────

export interface TitleDef {
  id: string;
  name: string;
  /** What earns it, as the cards and titles page lists it. */
  rule: string;
  color: string;
}

export const TITLES: TitleDef[] = [
  { id: 'lucky', name: 'The Lucky One', rule: 'A drop rarer than 1 in 5,000', color: '#6f9ccc' },
  { id: 'slayer', name: 'The Slayer', rule: 'A quarter of your XP was Slayer', color: '#e0aa1e' },
  { id: 'log', name: 'Log Hunter', rule: '50 or more new log slots', color: '#c77aa8' },
  { id: 'raider', name: 'Raider', rule: 'Raids were most of your kills', color: '#ad9fd0' },
  { id: 'present', name: 'Ever Present', rule: '40 or more active weeks', color: '#d88a3a' },
  { id: 'clan', name: 'Clan Regular', rule: '6 or more events', color: '#d9a074' },
  { id: 'boss', name: 'Boss Hunter', rule: 'More hours bossing than skilling', color: '#c8604f' },
  { id: 'skiller', name: 'The Skiller', rule: 'Mostly non-combat XP', color: '#6fae7c' },
];

const RAIDS = new Set([
  'chambersOfXeric',
  'chambersOfXericChallengeMode',
  'theatreOfBlood',
  'theatreOfBloodHardMode',
  'tombsOfAmascut',
  'tombsOfAmascutExpertMode',
  'fracturedArchive',
]);

export interface TitleInput {
  xpGained: number;
  skillGains: Record<string, number>;
  bossGains: Record<string, number>;
  newSlots: number;
  rarest: number | null;
  activeWeeks: number;
  events: number;
  bossHours: number;
  skillHours: number;
}

/** Every title the year earned, in the order above (rarest feats first). */
export function earnedTitles(t: TitleInput): TitleDef[] {
  const kills = Object.values(t.bossGains).reduce((a, b) => a + b, 0);
  const raidKills = Object.entries(t.bossGains).reduce((a, [k, v]) => (RAIDS.has(k) ? a + v : a), 0);
  const combatXp = Object.entries(t.skillGains).reduce((a, [k, v]) => (COMBAT.has(k) || k === 'slayer' ? a + v : a), 0);
  const ok: Record<string, boolean> = {
    lucky: (t.rarest ?? 0) >= 5000,
    slayer: t.xpGained > 0 && (t.skillGains.slayer ?? 0) >= t.xpGained / 4,
    log: t.newSlots >= 50,
    raider: kills > 0 && raidKills > kills / 2,
    present: t.activeWeeks >= 40,
    clan: t.events >= 6,
    boss: t.bossHours > 0 && t.bossHours > t.skillHours,
    skiller: t.xpGained > 0 && combatXp < t.xpGained / 2,
  };
  return TITLES.filter((d) => ok[d.id]);
}

/**
 * The one on the card: the first earned. Somebody who earned none still gets a title — Boss Hunter
 * when they bossed at all, else The Skiller — so the last slide is never empty.
 */
export function pickTitle(t: TitleInput): TitleDef {
  const earned = earnedTitles(t);
  if (earned[0]) return earned[0];
  return TITLES.find((d) => d.id === (t.bossHours > 0 ? 'boss' : 'skiller'))!;
}

// ── Scenes ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The place a boss lives, as an OSRS Wiki file (drawn through our cache, lib/assetUrls
 * wikiImageUrl). The title card and the bosses slide sit on the top boss's home.
 */
const BOSS_SCENES: Record<string, string> = {
  alchemicalHydra: 'Mount_Karuulm.png',
  zulrah: 'Zul-Andra.png',
  vorkath: 'Ungael.png',
  chambersOfXeric: 'Mount_Quidamortem.png',
  chambersOfXericChallengeMode: 'Mount_Quidamortem.png',
  theatreOfBlood: 'Ver_Sinhaza.png',
  theatreOfBloodHardMode: 'Ver_Sinhaza.png',
  tombsOfAmascut: 'Necropolis.png',
  tombsOfAmascutExpertMode: 'Necropolis.png',
  tzTokJad: 'Mor_Ul_Rek.png',
  tzKalZuk: 'Mor_Ul_Rek.png',
  solHeredit: 'Civitas_illa_Fortis.png',
  gauntlet: 'Prifddinas.png',
  corruptedGauntlet: 'Prifddinas.png',
  zalcano: 'Prifddinas.png',
  nightmare: 'Sisterhood_Sanctuary.png',
  phosanisNightmare: 'Sisterhood_Sanctuary.png',
  kraken: 'Kraken_Cove.png',
  sarachnis: 'Forthos_Dungeon.png',
  cerberus: 'Taverley_Dungeon.png',
  tempoross: 'Ruins_of_Unkah.png',
  wintertodt: 'Wintertodt_Camp.png',
  generalGraardor: 'God_Wars_Dungeon.png',
  commanderZilyana: 'God_Wars_Dungeon.png',
  kreeArra: 'God_Wars_Dungeon.png',
  krilTsutsaroth: 'God_Wars_Dungeon.png',
  nex: 'Ancient_Prison.png',
  dukeSucellus: 'Ghorrock_Prison.png',
  whisperer: 'Lassar_Undercity.png',
  leviathan: 'The_Scar.png',
  callisto: 'Wilderness.png',
  artio: 'Wilderness.png',
  venenatis: 'Wilderness.png',
  spindel: 'Wilderness.png',
  vetion: 'Wilderness.png',
  calvarion: 'Wilderness.png',
  scorpia: 'Wilderness.png',
  chaosElemental: 'Wilderness.png',
  chaosFanatic: 'Wilderness.png',
  crazyArchaeologist: 'Wilderness.png',
  abyssalSire: 'Catacombs_of_Kourend.png',
  skotizo: 'Catacombs_of_Kourend.png',
  thermonuclearSmokeDevil: 'Chasm_of_Fire.png',
};

/** The other slides' places: a town or a hub, never a boss. */
export const SLIDE_SCENES = {
  opening: 'Lumbridge_Castle.png',
  days: 'Varrock.png',
  activities: 'Grand_Exchange.png',
  xp: 'Falador.png',
  month: 'Edgeville.png',
  clan: 'Castle_Wars.png',
  streak: 'Wintertodt_Camp.png',
  fallback: 'Lumbridge.png',
} as const;

/** Our address for a scene: the wiki file through the site's image cache, at full size. */
export const sceneUrl = (file: string) => wikiImageUrl(file);

export function bossScene(key: string | null | undefined): string {
  return sceneUrl((key && BOSS_SCENES[key]) || SLIDE_SCENES.fallback);
}

/** A skill's cape as the wiki draws it big: "Slayer_cape_detail.png". */
export function capeDetail(skill: string): string {
  return wikiImageUrl(`${skillName(skill)}_cape_detail.png`);
}

/** An item's big wiki picture: "Hydra's_claw_detail.png" (falls back to the sprite on the page). */
export function itemDetail(name: string): string {
  return wikiImageUrl(`${name.replace(/ /g, '_')}_detail.png`);
}

// ── The slides ──────────────────────────────────────────────────────────────────────────────────

/** Slide order, from the approved story: opening, time, top activities third, then the rest. */
export const SLIDE_ORDER = ['opening', 'days', 'activities', 'xp', 'bosses', 'rarest', 'month', 'clan', 'streak', 'title'] as const;
export type SlideId = (typeof SLIDE_ORDER)[number];

export const SLIDE_ACCENT: Record<SlideId, string> = {
  opening: '#e0aa1e',
  days: '#6f9ccc',
  activities: '#d9b77a',
  xp: '#6fae7c',
  bosses: '#c8604f',
  rarest: '#c77aa8',
  month: '#ad9fd0',
  clan: '#d9a074',
  streak: '#d88a3a',
  title: '#e0aa1e',
};

/** What each slide needs to exist, as the cards and titles page lists it. */
export const SLIDE_WHEN: Record<SlideId, string> = {
  opening: 'Always',
  days: 'If any day of play was tracked',
  activities: 'If 3 or more activities took an hour',
  xp: 'If XP was gained',
  bosses: 'If bosses were killed',
  rarest: 'If a big drop or a new log slot arrived',
  month: 'If 2 or more months were played',
  clan: 'If clan events were played',
  streak: 'If any week counted',
  title: 'Always',
};

export interface StoryInput {
  rsn: string;
  year: string;
  y: YearlyWrapped;
  days: YearDays;
  activities: Activity[];
  /** Estimated hours bossing and skilling over the year (lib/efficiency periodHours). */
  bossHours: number;
  skillHours: number;
  /** 99s reached this year with the day Anvil noticed them. */
  ninetyNines: { skill: string; day: string }[];
  clanName: string | null;
}

/** A big picture (our cached path) and the small one to use when the wiki has no big one. */
export interface Pictured {
  src: string;
  fallback?: string;
}

/**
 * One slide: the words (shared by the page and the saved square) plus what only the page draws.
 * Text is final here so the picture and the slide can never disagree.
 */
export interface Slide {
  id: SlideId;
  accent: string;
  /** Small line above the number. */
  kicker: string;
  big: string;
  /** Drawn smaller after the number: "h", " of 52 weeks". */
  bigTail?: string;
  line: string;
  sub?: string;
  /** The place behind it (our cached wiki picture). */
  scene: string;
  /** A picture beside or over it (our cached path); `fallback` if the big one is missing. */
  art?: { src: string; fallback?: string; pixel?: boolean } | null;
  // Page-only visuals.
  grid?: { days: string[]; year: string };
  bars?: { label: string; value: number; display: string; icon?: string | null }[];
  months?: { label: string; value: number; on: boolean }[];
  weeks?: boolean[];
  podium?: { label: string; place: number }[];
  drops?: string[];
  badge?: { title: string; line: string; art: string } | null;
  popup?: string | null;
  card?: {
    title: TitleDef;
    stats: { value: string; label: string }[];
    drop: { name: string; detail: string; icon: string } | null;
    /** What earned the title, in the player's own numbers. */
    proof: string;
    /** Up to three pictures for the card: the one in the middle first (the top boss when it has a picture). */
    cast: Pictured[];
  };
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = (day: string) => `${Number(day.slice(8, 10))} ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]}`;

/** "1 in 1,001". */
export const oneIn = (d: number) => `1 in ${d.toLocaleString('en-US')}`;

export interface StoryIcons {
  skill: (key: string) => string;
  boss: (key: string) => string | null;
  item: (id: number) => string;
  bossRender: (key: string) => string | null;
  /** The boss itself, full size, for the closing card: never a logo or a drop. */
  bossHero: (key: string) => string | null;
}

export function titleInputOf(s: StoryInput): TitleInput {
  return {
    xpGained: s.y.xpGained,
    skillGains: s.days.skillGains,
    bossGains: s.days.bossGains,
    newSlots: s.y.newSlots,
    rarest: s.y.slots[0]?.denominator ?? null,
    activeWeeks: s.days.weeks.filter(Boolean).length,
    events: s.y.events.length,
    bossHours: s.bossHours,
    skillHours: s.skillHours,
  };
}

/** The four numbers on the title card and the link card. */
export function storyCardStats(s: StoryInput): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  if (s.y.xpGained > 0) out.push({ value: shortNumber(s.y.xpGained), label: 'XP gained' });
  if (s.y.kcGained > 0) out.push({ value: shortNumber(s.y.kcGained), label: s.y.kcGained === 1 ? 'boss kill' : 'boss kills' });
  if (s.y.newSlots > 0) out.push({ value: shortNumber(s.y.newSlots), label: s.y.newSlots === 1 ? 'new log slot' : 'new log slots' });
  if (s.days.activeDays.length > 0) out.push({ value: String(s.days.activeDays.length), label: s.days.activeDays.length === 1 ? 'day played' : 'days played' });
  if (out.length < 4 && s.y.pbs.length > 0) out.push({ value: String(s.y.pbs.length), label: s.y.pbs.length === 1 ? 'PB' : 'PBs' });
  if (out.length < 4 && s.y.events.length > 0) out.push({ value: String(s.y.events.length), label: s.y.events.length === 1 ? 'event' : 'events' });
  return out.slice(0, 4);
}

/** Why they got this title, in their own numbers. */
export function titleProof(id: string, s: StoryInput): string {
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const pct = (n: number, of: number) => `${Math.round((n / Math.max(1, of)) * 100)}%`;
  const { skillGains, bossGains } = s.days;
  const kills = sum(bossGains);
  switch (id) {
    case 'lucky': {
      const rare = s.y.slots[0];
      return rare?.denominator ? `${rare.itemName}, a ${oneIn(rare.denominator)} drop` : 'Luck was on your side';
    }
    case 'slayer':
      return `${shortNumber(skillGains.slayer ?? 0)} Slayer XP, ${pct(skillGains.slayer ?? 0, s.y.xpGained)} of all you gained`;
    case 'log': {
      const pet = s.y.pets[0];
      return `${s.y.newSlots.toLocaleString('en-US')} new log slots${pet ? `, and ${pet.itemName} came along` : ''}`;
    }
    case 'raider': {
      const raids = Object.entries(bossGains).reduce((a, [k, v]) => (RAIDS.has(k) ? a + v : a), 0);
      return raids === kills ? `${raids.toLocaleString('en-US')} raids, and not one other boss` : `${raids.toLocaleString('en-US')} raids of ${kills.toLocaleString('en-US')} boss kills`;
    }
    case 'present':
      return `Active in ${s.days.weeks.filter(Boolean).length} of ${s.days.weeks.length} weeks`;
    case 'clan':
      return `${s.y.events.length} clan events played`;
    case 'boss': {
      const top = s.y.topBosses[0];
      return top ? `${top.kc.toLocaleString('en-US')} ${top.name} kills led the way` : `${kills.toLocaleString('en-US')} boss kills`;
    }
    default: {
      const top = s.y.topSkills[0];
      return top ? `${top.name} led with ${shortNumber(top.xp)} XP` : 'The year is still young';
    }
  }
}

/** Who stands on the closing card: the top boss, the best drop, and a pet (else the rarest new slot). */
export function yearCast(s: StoryInput, icons: StoryIcons): Pictured[] {
  const boss = s.y.topBosses[0] ? icons.bossHero(s.y.topBosses[0].key) : null;
  const item = (i: { itemName: string; itemId?: number | null } | null | undefined): Pictured | null =>
    i && i.itemId != null ? { src: itemDetail(i.itemName.replace(/’/g, "'")), fallback: icons.item(i.itemId) } : null;
  const all = [boss ? { src: boss } : null, item(s.y.bestDrop), item(s.y.pets[0]), item(s.y.slots[0]), item(s.y.slots[1])];
  const seen = new Set<string>();
  return all.filter((p): p is Pictured => !!p && !seen.has(p.src) && !!seen.add(p.src)).slice(0, 3);
}

/** The slides this year has, in story order. A slide with nothing behind it is skipped. */
export function buildStory(s: StoryInput, icons: StoryIcons): Slide[] {
  const { y, days, year } = s;
  const out: Slide[] = [];
  const topBoss = y.topBosses[0] ?? null;
  const anvilSince = y.earlier ? longDay(y.earlier.anvilSince) : null;
  const since = anvilSince
    ? `XP and kills since ${y.trackedSince ? longDay(y.trackedSince) : '1 January'}, drops and events since ${anvilSince}. `
    : y.trackedSince
      ? `Tracked since ${longDay(y.trackedSince)}. `
      : '';
  /** For what only Anvil counts, when the rest of the year reaches further back. */
  const countedSince = anvilSince ? `Counted since ${anvilSince}.` : null;

  out.push({
    id: 'opening',
    accent: SLIDE_ACCENT.opening,
    kicker: `${s.rsn}’s year has loaded`,
    big: year,
    line: `${since}Tap to open it.`,
    scene: sceneUrl(SLIDE_SCENES.opening),
  });

  const nDays = days.activeDays.length;
  if (nDays > 0) {
    const total = Number(year) % 4 === 0 ? 366 : 365;
    out.push({
      id: 'days',
      accent: SLIDE_ACCENT.days,
      kicker: 'You played on',
      big: String(nDays),
      bigTail: nDays === 1 ? ' day' : ' days',
      line: `That’s ${nDays} of the year’s ${total}.`,
      sub: [days.longestRun > 1 ? `Your longest run: ${days.longestRun} days in a row.` : null, y.earlier && !y.earlier.daysKnown ? countedSince : null].filter(Boolean).join(' ') || undefined,
      scene: sceneUrl(SLIDE_SCENES.days),
      grid: { days: days.activeDays, year },
    });
  }

  if (s.activities.length >= 3) {
    const max = s.activities[0].hours;
    out.push({
      id: 'activities',
      accent: SLIDE_ACCENT.activities,
      kicker: 'Where your hours went',
      big: activitiesHeadline(s.activities),
      line: s.activities.map((a) => `${a.name} ${Math.round(a.hours)}h`).slice(0, 3).join(', '),
      sub: 'Hours worked out from your kills and XP at usual rates, so they’re close, not exact.',
      scene: sceneUrl(SLIDE_SCENES.activities),
      bars: s.activities.map((a) => ({
        label: a.name,
        value: max > 0 ? a.hours / max : 0,
        display: `${Math.round(a.hours).toLocaleString('en-US')}h`,
        icon: a.kind === 'skill' ? icons.skill(a.key.slice(6)) : icons.boss(a.key.slice(5)),
      })),
    });
  }

  if (y.xpGained > 0) {
    const top = y.topSkills[0];
    const ninety = s.ninetyNines[s.ninetyNines.length - 1] ?? null;
    out.push({
      id: 'xp',
      accent: SLIDE_ACCENT.xp,
      kicker: 'You gained',
      big: shortNumber(y.xpGained),
      line: top ? `XP. ${top.name} took ${shortNumber(top.xp)} of it.` : 'XP.',
      scene: sceneUrl(SLIDE_SCENES.xp),
      drops: y.topSkills.map((t) => `+${Math.round(t.xp / (nDays || 365)).toLocaleString('en-US')}`),
      art: { src: icons.skill(ninety?.skill ?? top?.key ?? 'overall'), pixel: true },
      badge: ninety
        ? {
            title: 'Congratulations!',
            line:
              s.ninetyNines.length > 1
                ? `${s.ninetyNines.length} 99s, the last ${skillName(ninety.skill)} on ${longDay(ninety.day)}`
                : `99 ${skillName(ninety.skill)}, ${longDay(ninety.day)}`,
            art: capeDetail(ninety.skill),
          }
        : null,
    });
  }

  if (topBoss) {
    const rest = y.topBosses.slice(1, 5);
    const max = rest[0]?.kc ?? 1;
    out.push({
      id: 'bosses',
      accent: SLIDE_ACCENT.bosses,
      kicker: 'You couldn’t leave it alone',
      big: topBoss.kc.toLocaleString('en-US'),
      line: `${topBoss.name} kills`,
      sub: y.kcGained > topBoss.kc ? `${y.kcGained.toLocaleString('en-US')} boss kills in all.` : undefined,
      scene: bossScene(topBoss.key),
      art: icons.bossRender(topBoss.key) ? { src: icons.bossRender(topBoss.key)! } : null,
      bars: rest.map((b) => ({ label: b.name, value: b.kc / max, display: b.kc.toLocaleString('en-US') })),
    });
  }

  const rare = y.slots[0];
  const slotsLine = `${y.newSlots.toLocaleString('en-US')} new log slot${y.newSlots === 1 ? '' : 's'} this year in all.`;
  const best = y.bestDrop;
  if (best) {
    const from = [best.source ? `from ${best.source}` : null, best.kc ? `at ${best.kc.toLocaleString('en-US')} KC` : null].filter(Boolean).join(' ');
    const plain = best.itemName.replace(/’/g, "'");
    out.push({
      id: 'rarest',
      accent: TIER_COLOR.mega,
      kicker: isMegarare(best.itemName) ? 'You got the megarare' : 'Your best drop',
      big: dropValue(best),
      line: `${best.itemName}${from ? `, ${from}` : ''}`,
      ...(y.newSlots > 0 ? { sub: slotsLine } : {}),
      scene: bossScene(topBoss?.key),
      art: best.itemId != null ? { src: itemDetail(plain), fallback: icons.item(best.itemId), pixel: true } : null,
      // The log's own popup, only when it really was a new slot.
      ...(y.slots.some((s) => s.itemId === best.itemId) ? { popup: `New item: ${plain}` } : {}),
    });
  } else if (rare && y.newSlots > 0) {
    const tier = rarityTier(rare.denominator);
    out.push({
      id: 'rarest',
      accent: TIER_COLOR[tier],
      kicker: rare.denominator ? 'Your rarest new log slot' : 'A new log slot',
      big: rare.denominator ? oneIn(rare.denominator) : rare.itemName,
      line: rare.denominator ? `${rare.itemName}${rare.source ? `, from ${rare.source}` : ''}` : rare.source ? `From ${rare.source}` : 'In your collection log',
      sub: slotsLine,
      scene: bossScene(topBoss?.key),
      art: rare.itemId != null ? { src: itemDetail(rare.itemName), fallback: icons.item(rare.itemId), pixel: true } : null,
      popup: `New item: ${rare.itemName}`,
    });
  }

  const played = days.months.filter((m) => m.xp > 0 || m.kills > 0).length;
  if (played >= 2 && y.busiestMonth) {
    const idx = Number(y.busiestMonth.key.slice(5, 7)) - 1;
    const m = days.months[idx];
    const best = days.bestDayByMonth[idx];
    const max = Math.max(...days.months.map((x) => x.xp), 1);
    const facts = [`${shortNumber(m.xp)} XP`, m.kills > 0 ? `${m.kills.toLocaleString('en-US')} kills` : null].filter(Boolean).join(' and ');
    out.push({
      id: 'month',
      accent: SLIDE_ACCENT.month,
      kicker: 'Your biggest month',
      big: MONTH_NAMES[idx],
      line: `${facts}.${best ? ` Best day: ${longDay(best)}.` : ''}`,
      scene: sceneUrl(SLIDE_SCENES.month),
      months: days.months.map((x, i) => ({ label: 'JFMAMJJASOND'[i], value: x.xp / max, on: i === idx })),
    });
  }

  if (y.events.length > 0) {
    const points = y.events.reduce((a, e) => a + e.points, 0);
    const finishes = y.events.filter((e) => e.team).sort((a, b) => a.team!.rank - b.team!.rank).slice(0, 3);
    const best = finishes[0];
    const award = y.events.flatMap((e) => e.awards.map((a) => ({ a, e: e.name })))[0];
    const bits = [
      best?.team ? `${ordinal(best.team.rank)} in ${best.name} with ${best.team.name}` : null,
      // Award titles can carry an emoji prefix (lib/recapAward); the story shows words only.
      award ? `the “${award.a.replace(/^[^\p{L}\p{N}]+/u, '')}” award in ${award.e}` : null,
    ].filter(Boolean);
    out.push({
      id: 'clan',
      accent: SLIDE_ACCENT.clan,
      kicker: s.clanName ? `With ${s.clanName}` : 'In clan events',
      big: `${y.events.length} event${y.events.length === 1 ? '' : 's'}.`,
      bigTail: points > 0 ? ` ${points.toLocaleString('en-US')} points.` : undefined,
      line: bits.length ? `${bits.join(', and ')}.`.replace(/^./, (c) => c.toUpperCase()) : 'Every one of them counted.',
      scene: sceneUrl(SLIDE_SCENES.clan),
      podium: finishes.map((e) => ({ label: e.name, place: e.team!.rank })),
    });
  }

  const activeWeeks = days.weeks.filter(Boolean).length;
  if (activeWeeks > 0) {
    out.push({
      id: 'streak',
      accent: SLIDE_ACCENT.streak,
      kicker: 'You kept showing up',
      big: String(activeWeeks),
      bigTail: ` of ${days.weeks.length} weeks`,
      line: y.streak && y.streak.best > 1 ? `Best streak: ${y.streak.best} weeks${y.streak.milestone ? `, ${y.streak.milestone}` : ''}.` : `A week counts after ${ACTIVE_DAYS_NEEDED} days of play.`,
      scene: sceneUrl(SLIDE_SCENES.streak),
      ...(countedSince ? { sub: countedSince } : {}),
      art: { src: wikiImageUrl('Fire.png') },
      weeks: days.weeks,
    });
  }

  const title = pickTitle(titleInputOf(s));
  const drop = best && best.itemId != null ? { name: best.itemName, detail: dropValue(best), icon: icons.item(best.itemId) } : rare && rare.itemId != null && rare.denominator ? { name: rare.itemName, detail: oneIn(rare.denominator), icon: icons.item(rare.itemId) } : null;
  out.push({
    id: 'title',
    accent: SLIDE_ACCENT.title,
    kicker: 'So, who were you this year?',
    big: title.name,
    line: title.rule,
    scene: bossScene(topBoss?.key),
    art: topBoss && icons.bossRender(topBoss.key) ? { src: icons.bossRender(topBoss.key)! } : null,
    card: { title, stats: storyCardStats(s), drop, proof: titleProof(title.id, s), cast: yearCast(s, icons) },
  });

  return out;
}

// ── What counts ─────────────────────────────────────────────────────────────────────────────────

/** The honesty rules, shown under the story and on the cards page. */
export const WHAT_COUNTS: { kind: 'Counts' | 'Says so' | 'Left out' | 'Estimated'; text: string }[] = [
  { kind: 'Counts', text: 'XP and kills: the difference between readings across the year. A first reading is the starting line, never a gain.' },
  { kind: 'Counts', text: 'Log slots Anvil saw arrive after your first sync. Slots already in the log at first sync have no date and stay out.' },
  { kind: 'Counts', text: 'PBs set after your first PB push. That first push (all your old bests) is left out.' },
  { kind: 'Counts', text: 'Drops, pets and moments the plugin saw happen, with their date, in clans that are public.' },
  { kind: 'Estimated', text: 'Hours per activity: worked out from the year’s kills and XP at the same rates as hours played and hours bossed. Close, not exact.' },
  { kind: 'Says so', text: 'When tracking started mid-year, the opening says since when, and every number is from then.' },
  { kind: 'Left out', text: 'Time logged in. A day counts as played from real XP or kills, never from being online.' },
  { kind: 'Left out', text: 'Any slide with nothing behind it.' },
];

/** The same rules for a year whose first months came from public hiscores readings (lib/earlierYear). */
export function whatCounts(earlier: { anvilSince: string } | null | undefined): typeof WHAT_COUNTS {
  if (!earlier) return WHAT_COUNTS;
  const text = `Before ${longDay(earlier.anvilSince)}, when Anvil started: XP, kills, 99s and log counts come from public hiscores readings. Drops, pets, personal bests, events and weeks start from that day.`;
  return WHAT_COUNTS.map((c) => (c.text.startsWith('When tracking started mid-year') ? { ...c, text } : c));
}
