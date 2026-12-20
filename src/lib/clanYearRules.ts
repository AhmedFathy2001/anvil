// Clan Wrapped: a clan's year as a story, the pure half. lib/clanYear loads the inputs; the page
// draws the slides and the card routes draw the same words as squares.
//
// It stands on the player Wrapped (lib/yearlyStoryRules): the same days (shapeYearDays), the same
// estimated hours (lib/efficiency periodHours via topActivities), the same rarity tiers and scenes,
// and the same honesty rules. On top of those, three of its own:
//
//   WHO COUNTS. Current members who are on Anvil (signed in, or running the plugin). A name the
//   roster sync only read off the hiscores never appears, by name or in a total.
//   FROM WHEN. A member counts from the day they joined in game when that was this year, else from
//   1 January: a member who joined in November brings November and December, not their whole year.
//   NOTHING MADE UP. A figure Anvil does not store is not on a slide, and a slide with nothing
//   behind it is skipped rather than shown with zeros.

import { ACTIVE_DAYS_NEEDED } from '@/lib/activityStreak';
import { SKILLS } from '@/lib/constants';
import { ordinal, shortNumber } from '@/lib/eventWrappedRules';
import { pbTime } from '@/lib/monthlyWrappedRules';
import {
  SLIDE_ACCENT,
  SLIDE_SCENES,
  TIER_COLOR,
  activitiesHeadline,
  bossScene,
  oneIn,
  rarityTier,
  sceneUrl,
  shapeYearDays,
  topActivities,
  type Activity,
  type StoryDayRow,
  type StoryIcons,
  type YearDays,
} from '@/lib/yearlyStoryRules';

// ── Members ─────────────────────────────────────────────────────────────────────────────────────

/** The day a member starts counting: their in-game join day when it fell inside the year, else 1 January. */
export function countsFrom(year: string, ingameJoinedOn: string | null | undefined): string {
  const start = `${year}-01-01`;
  if (ingameJoinedOn && /^\d{4}-\d{2}-\d{2}/.test(ingameJoinedOn) && ingameJoinedOn.slice(0, 10) > start) return ingameJoinedOn.slice(0, 10);
  return start;
}

export interface ClanMemberYear {
  accountId: number;
  rsn: string;
  from: string;
  days: YearDays;
  xp: number;
  kills: number;
  /** Estimated hours (lib/efficiency periodHours) of what they did in the counted days. */
  hours: { skills: Record<string, number>; bosses: Record<string, number> };
}

/** One member's counted year: their daily rows from `from` on, shaped as the player story shapes them. */
export function memberYear(
  m: { accountId: number; rsn: string; from: string },
  year: string,
  rows: StoryDayRow[],
  today: string,
  hoursOf: (days: YearDays) => { skills: Record<string, number>; bosses: Record<string, number> },
): ClanMemberYear {
  const days = shapeYearDays(year, rows.filter((r) => r.day >= m.from), today);
  const xp = days.months.reduce((a, x) => a + x.xp, 0);
  const kills = Object.values(days.bossGains).reduce((a, b) => a + b, 0);
  return { accountId: m.accountId, rsn: m.rsn, from: m.from, days, xp, kills, hours: hoursOf(days) };
}

export interface ClanTotals {
  xp: number;
  kills: number;
  /** Bosses with at least one kill. */
  bosses: number;
  /** Days at least one member played (lib/activityStreak isActiveDay). */
  daysPlayed: number;
  hours: { skills: Record<string, number>; bosses: Record<string, number> };
  /** The first day any member has a counted row: the opening says "since" when it isn't 1 January. */
  firstDay: string | null;
}

export function clanTotals(members: ClanMemberYear[]): ClanTotals {
  const bossGains: Record<string, number> = {};
  const skills: Record<string, number> = {};
  const bosses: Record<string, number> = {};
  const days = new Set<string>();
  let xp = 0;
  let kills = 0;
  for (const m of members) {
    xp += m.xp;
    kills += m.kills;
    for (const [k, v] of Object.entries(m.days.bossGains)) bossGains[k] = (bossGains[k] ?? 0) + v;
    for (const [k, v] of Object.entries(m.hours.skills)) skills[k] = (skills[k] ?? 0) + v;
    for (const [k, v] of Object.entries(m.hours.bosses)) bosses[k] = (bosses[k] ?? 0) + v;
    for (const d of m.days.activeDays) days.add(d);
  }
  const sorted = [...days].sort();
  return {
    xp,
    kills,
    bosses: Object.values(bossGains).filter((v) => v > 0).length,
    daysPlayed: days.size,
    hours: { skills, bosses },
    firstDay: sorted[0] ?? null,
  };
}

/** Days of the year so far: all of them once it is over. */
export function daysSoFar(year: string, today: string): number {
  const total = Number(year) % 4 === 0 ? 366 : 365;
  if (today < `${year}-01-01`) return 0;
  if (today > `${year}-12-31`) return total;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${year}-01-01T00:00:00Z`)) / 86_400_000) + 1;
}

/** Game weeks of the year so far (Wednesday reset), as the player story counts them. */
export function weeksSoFar(year: string, today: string): number {
  return shapeYearDays(year, [], today).weeks.length;
}

/** XP from a fresh account (level 3: 10 Hitpoints) to every skill at 200M is not the point; to every 99 is. */
const XP_99 = 13_034_431;
const FRESH_HP_XP = 1_154;
export const MAX_FROM_LEVEL_3 = XP_99 * SKILLS.filter((s) => s !== 'overall').length - FRESH_HP_XP;

/** How many accounts the XP would take from level 3 to maxed. */
export function maxedAccounts(xp: number): number {
  return Math.floor(Math.max(0, xp) / MAX_FROM_LEVEL_3);
}

/** The longest run of counted weeks in a row. */
export function longestWeekRun(weeks: boolean[]): number {
  let best = 0;
  let run = 0;
  for (const w of weeks) {
    run = w ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** Members who joined in game this year: only a known in-game join date counts (a first roster sync's "joined" is not a join). */
export function joinedInYear(seats: { ingameJoinedOn: string | null }[], year: string): number {
  return seats.filter((s) => s.ingameJoinedOn?.startsWith(`${year}-`)).length;
}

/** "4.1 billion", "312 million", "84,000": the big number in words, where words read better than 4.1B. */
export function bigWords(n: number): string {
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(1)} billion`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n >= 100_000_000 ? 0 : 1)} million`;
  return Math.round(n).toLocaleString('en-US');
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ── Loot ────────────────────────────────────────────────────────────────────────────────────────

export interface ClanDrop {
  rsn: string;
  kind: string;
  itemId: number | null;
  itemName: string;
  /** 1-in-N, priced by the site from the drop dataset (moments.rarity_denominator). */
  denominator: number | null;
  occurredAt: string;
}

/**
 * The year's drops worth a slide: uniques and pets the plugin sent in, 1 in 100 or rarer, rarest
 * first. The same drop sent twice (a pet line and its loot line) counts once.
 */
export function yearLoot(drops: ClanDrop[]): { rare: ClanDrop[]; mega: number; pets: number } {
  const seen = new Set<string>();
  const rare: ClanDrop[] = [];
  let pets = 0;
  for (const d of drops) {
    if (d.kind !== 'unique' && d.kind !== 'pet') continue;
    const key = `${d.rsn.toLowerCase()}|${d.itemName.toLowerCase()}|${d.occurredAt.slice(0, 10)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (d.kind === 'pet') pets += 1;
    if ((d.denominator ?? 0) >= 100) rare.push(d);
  }
  rare.sort((a, b) => (b.denominator ?? 0) - (a.denominator ?? 0) || a.occurredAt.localeCompare(b.occurredAt));
  return { rare, mega: rare.filter((d) => rarityTier(d.denominator) === 'mega').length, pets };
}

// ── Events ──────────────────────────────────────────────────────────────────────────────────────

export interface ClanEventResult {
  id: number;
  name: string;
  /** lib/eventModes EventMode. */
  mode: string;
  startDate: string | null;
  endDate: string | null;
  players: number;
  tilesFinished: number;
  /** Final standings (lib/eventWrapped). Empty for a board with no teams. */
  teams: { name: string; rank: number; score: number; unit: string; mvp: string | null }[];
  /** Accounts that played it, for "Events played" on the member's slide. */
  accountIds: number[];
}

export interface ClanWeekly {
  id: number;
  /** weekly_competitions.type: 'skill' | 'boss' | 'hunt' | 'efficiency' | … */
  type: string;
  title: string;
  /** The top of the final board, when anyone gained. */
  winner: string | null;
  accountIds: number[];
}

/** One format, said the way people say it. */
const MODE_NOUN: Record<string, [string, string]> = {
  classic: ['bingo', 'bingos'],
  leagues: ['point hunt', 'point hunts'],
  race: ['tile race', 'tile races'],
  showdown: ['showdown', 'showdowns'],
  luckydraw: ['lucky draw', 'lucky draws'],
  bounty: ['bounty hunt', 'bounty hunts'],
  ladder: ['ladder', 'ladders'],
  challenge: ['challenge', 'challenges'],
  battleship: ['battleship', 'battleships'],
  territory: ['territory war', 'territory wars'],
  elimination: ['elimination', 'eliminations'],
  snakes: ['shortcuts and skulls board', 'shortcuts and skulls boards'],
};
const WEEKLY_NOUN: Record<string, [string, string]> = {
  skill: ['skill week', 'skill weeks'],
  boss: ['boss week', 'boss weeks'],
  hunt: ['item hunt', 'item hunts'],
  efficiency: ['efficiency week', 'efficiency weeks'],
};

/** "7 bingos, 4 battleships and 10 boss weeks": biggest first, weeklies after boards. */
export function formatCounts(events: Pick<ClanEventResult, 'mode'>[], weeklies: Pick<ClanWeekly, 'type'>[]): string {
  const tally = (list: string[], nouns: Record<string, [string, string]>, fallback: [string, string]) => {
    const counts = new Map<string, number>();
    for (const k of list) counts.set(k in nouns ? k : '_', (counts.get(k in nouns ? k : '_') ?? 0) + 1);
    return [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, n]) => {
        const [one, many] = nouns[k] ?? fallback;
        return `${n} ${n === 1 ? one : many}`;
      });
  };
  const parts = [
    ...tally(events.map((e) => e.mode), MODE_NOUN, ['board', 'boards']),
    ...tally(weeklies.map((w) => w.type), WEEKLY_NOUN, ['competition', 'competitions']),
  ];
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

const dayMs = (s: string | null) => (s ? Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z')) : NaN);

/** How many days a board ran, start to end, counting a part day as a day. Null without both dates. */
export function eventDays(e: Pick<ClanEventResult, 'startDate' | 'endDate'>): number | null {
  const a = dayMs(e.startDate);
  const b = dayMs(e.endDate);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return Math.ceil((b - a) / 86_400_000);
}

/** The three worth remembering: most players, the smallest winning margin, the longest run. */
export function eventHighlights(events: ClanEventResult[]): {
  biggest: { name: string; players: number } | null;
  closest: { name: string; gap: number; unit: string } | null;
  longest: { name: string; days: number } | null;
} {
  const biggest = [...events].filter((e) => e.players >= 2).sort((a, b) => b.players - a.players || a.id - b.id)[0] ?? null;
  // Closest by share of the winner's score: 1 tile in 25 is closer than 40 points in 9,000.
  let closest: { name: string; gap: number; unit: string; share: number } | null = null;
  for (const e of events) {
    const first = e.teams.find((t) => t.rank === 1);
    const second = e.teams.find((t) => t.rank === 2);
    if (!first || !second || !(first.score > 0)) continue;
    const gap = Math.round((first.score - second.score) * 100) / 100;
    if (gap <= 0) continue;
    const share = gap / first.score;
    if (!closest || share < closest.share) closest = { name: e.name, gap, unit: first.unit, share };
  }
  const longest = events
    .map((e) => ({ name: e.name, days: eventDays(e), id: e.id }))
    .filter((e): e is { name: string; days: number; id: number } => e.days != null && e.days >= 2)
    .sort((a, b) => b.days - a.days || a.id - b.id)[0] ?? null;
  return {
    biggest: biggest ? { name: biggest.name, players: biggest.players } : null,
    closest: closest ? { name: closest.name, gap: closest.gap, unit: closest.unit } : null,
    longest: longest ? { name: longest.name, days: longest.days } : null,
  };
}

/** "by 1 tile", "by 40 points". */
export function marginWords(gap: number, unit: string): string {
  const u = unit === 'tiles' || unit === 'tile' ? ['tile', 'tiles'] : unit === 'pts' || unit === 'points' ? ['point', 'points'] : [unit, unit];
  return `by ${gap.toLocaleString('en-US')} ${gap === 1 ? u[0] : u[1]}`;
}

/** Most of something per name, most first, then by name. Names compare without case. */
export function tallyNames(names: (string | null | undefined)[]): { name: string; count: number }[] {
  const by = new Map<string, { name: string; count: number }>();
  for (const raw of names) {
    const name = raw?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const hit = by.get(key);
    if (hit) hit.count += 1;
    else by.set(key, { name, count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ── PBs ─────────────────────────────────────────────────────────────────────────────────────────

export interface ClanPb {
  rsn: string;
  activity: string;
  teamSize: number;
  centis: number;
}

export function pbLabel(activity: string, teamSize: number): string {
  const name = activity.replace(/\b\w/g, (c) => c.toUpperCase());
  if (teamSize === 1) return `${name}, solo`;
  if (teamSize > 1) return `${name}, ${teamSize} players`;
  return name;
}

/**
 * The PBs to name: the activities most members set a PB in this year, each with its fastest time.
 * Callers pass only PBs that count (lib/monthlyWrappedRules pbsSetInPeriod per account).
 */
export function pbHighlights(pbs: ClanPb[], limit = 3): { label: string; rsn: string; time: string }[] {
  const groups = new Map<string, { label: string; best: ClanPb; names: Set<string> }>();
  for (const p of pbs) {
    if (!(p.centis > 0)) continue;
    const key = `${p.activity.toLowerCase()}|${p.teamSize}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { label: pbLabel(p.activity, p.teamSize), best: p, names: new Set([p.rsn.toLowerCase()]) });
    else {
      g.names.add(p.rsn.toLowerCase());
      if (p.centis < g.best.centis) g.best = p;
    }
  }
  return [...groups.values()]
    .sort((a, b) => b.names.size - a.names.size || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map((g) => ({ label: g.label, rsn: g.best.rsn, time: pbTime(g.best.centis).replace(/\.00$/, '') }));
}

// ── The slides ──────────────────────────────────────────────────────────────────────────────────

export const CLAN_SLIDE_ORDER = ['opening', 'together', 'activities', 'loot', 'events', 'winners', 'pbs', 'people', 'you', 'close'] as const;
export type ClanSlideId = (typeof CLAN_SLIDE_ORDER)[number];

/** Slides a shared link or a saved square can name: every one but the member's own. */
export const PUBLIC_CLAN_SLIDES: readonly ClanSlideId[] = CLAN_SLIDE_ORDER.filter((s) => s !== 'you');

export interface ClanRow {
  label: string;
  detail?: string;
  value?: string;
  icon?: string | null;
  /** Drawn in gold: a megarare, a top winner. */
  gold?: boolean;
  href?: string;
}

export interface ClanSlide {
  id: ClanSlideId;
  accent: string;
  kicker: string;
  big: string;
  line: string;
  /** Small print at the bottom of the slide. */
  foot?: string;
  /** The place behind it (our cached wiki picture, or the clan's banner); null for the plain dark. */
  scene: string | null;
  rows: ClanRow[];
  /** The closing card's numbers. */
  stats?: { value: string; label: string }[];
}

export interface ClanStoryInput {
  clanName: string;
  year: string;
  today: string;
  /** The clan's own banner, when it has one: the opening and the closing card sit on it. */
  banner: string | null;
  members: ClanMemberYear[];
  totals: ClanTotals;
  loot: ReturnType<typeof yearLoot>;
  events: ClanEventResult[];
  weeklies: ClanWeekly[];
  pbCount: number;
  pbRows: { label: string; rsn: string; time: string }[];
  joined: number;
  rankChanges: number;
}

export interface ClanViewer {
  rsn: string;
  accountIds: number[];
  /** Their own Wrapped, when their year has anything in it. */
  wrappedHref: string | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

const ACCENT = {
  opening: SLIDE_ACCENT.opening,
  together: SLIDE_ACCENT.xp,
  activities: SLIDE_ACCENT.activities,
  loot: TIER_COLOR.mega,
  events: SLIDE_ACCENT.clan,
  winners: SLIDE_ACCENT.title,
  pbs: SLIDE_ACCENT.bosses,
  people: SLIDE_ACCENT.days,
  you: SLIDE_ACCENT.month,
  close: SLIDE_ACCENT.title,
} satisfies Record<ClanSlideId, string>;

/** The opening's place when the clan has no banner: Mount Karuulm, as in the approved story. */
export const CLAN_OPENING_SCENE = 'Mount_Karuulm.png';

/** Up to four figures for the closing card and the link card, biggest story first. */
export function clanCardStats(s: ClanStoryInput): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  if (s.totals.xp > 0) out.push({ value: shortNumber(s.totals.xp), label: 'XP gained' });
  if (s.loot.mega > 0) out.push({ value: String(s.loot.mega), label: s.loot.mega === 1 ? 'megarare' : 'megarares' });
  const events = s.events.length + s.weeklies.length;
  if (events > 0) out.push({ value: String(events), label: events === 1 ? 'event' : 'events' });
  if (s.totals.kills > 0) out.push({ value: shortNumber(s.totals.kills), label: 'boss kills' });
  if (out.length < 4 && s.pbCount > 0) out.push({ value: String(s.pbCount), label: 'PBs' });
  if (out.length < 4 && s.totals.daysPlayed > 0) out.push({ value: String(s.totals.daysPlayed), label: 'days played' });
  return out.slice(0, 4);
}

/** Members placed by XP, most first; members with none are not placed. */
export function xpPlaces(members: ClanMemberYear[]): ClanMemberYear[] {
  return members.filter((m) => m.xp > 0).sort((a, b) => b.xp - a.xp || a.rsn.localeCompare(b.rsn));
}

/** The member's own slide, or null when they have nothing in the clan's year. */
export function youSlide(s: ClanStoryInput, viewer: ClanViewer, icons: StoryIcons): ClanSlide | null {
  const mine = s.members.filter((m) => viewer.accountIds.includes(m.accountId));
  if (mine.length === 0) return null;
  const xp = mine.reduce((a, m) => a + m.xp, 0);
  const placed = xpPlaces(s.members);
  const best = Math.min(...mine.map((m) => {
    const i = placed.findIndex((p) => p.accountId === m.accountId);
    return i < 0 ? Infinity : i;
  }));
  const played = (ids: number[]) => ids.some((id) => viewer.accountIds.includes(id));
  const events = s.events.filter((e) => played(e.accountIds)).length + s.weeklies.filter((w) => played(w.accountIds)).length;
  const allEvents = s.events.length + s.weeklies.length;
  const names = new Set(mine.map((m) => m.rsn.toLowerCase()));
  const myDrop = s.loot.rare.find((d) => names.has(d.rsn.toLowerCase())) ?? null;
  if (xp <= 0 && events === 0 && !myDrop) return null;

  const share = s.totals.xp > 0 ? (xp / s.totals.xp) * 100 : 0;
  const bits = [
    xp > 0 && share > 0 ? `${share >= 10 ? Math.round(share) : +share.toFixed(1)}% of the clan’s XP` : null,
    events > 0 ? plural(events, 'event') : null,
  ].filter(Boolean);
  const line = bits.length
    ? `${bits.join(', ')}${myDrop ? `, and that ${myDrop.itemName}` : ''}.`.replace(/^./, (c) => c.toUpperCase())
    : myDrop
      ? `And that ${myDrop.itemName}.`
      : '';
  const rows: ClanRow[] = [];
  if (Number.isFinite(best)) rows.push({ label: 'Your place in XP', detail: `of ${placed.length}`, value: ordinal(best + 1) });
  if (allEvents > 0) rows.push({ label: 'Events played', detail: `of ${allEvents}`, value: String(events) });
  if (viewer.wrappedHref) rows.push({ label: 'Your Wrapped', detail: 'your own year', value: 'Open', href: viewer.wrappedHref });
  const topBoss = Object.entries(mine.sort((a, b) => b.xp - a.xp)[0].days.bossGains).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    id: 'you',
    accent: ACCENT.you,
    kicker: `Just for you, ${viewer.rsn}`,
    big: 'You were part of it',
    line,
    foot: 'Only you see this slide',
    scene: topBoss ? bossScene(topBoss) : sceneUrl(SLIDE_SCENES.clan),
    rows: myDrop?.itemId != null ? [{ label: myDrop.itemName, detail: longDay(myDrop.occurredAt.slice(0, 10)), value: myDrop.denominator ? oneIn(myDrop.denominator) : '', icon: icons.item(myDrop.itemId), gold: rarityTier(myDrop.denominator) === 'mega' }, ...rows] : rows,
  };
}

/** The slides this year has, in story order. A slide with nothing behind it is skipped. */
export function buildClanStory(s: ClanStoryInput, icons: StoryIcons, viewer: ClanViewer | null = null): ClanSlide[] {
  const out: ClanSlide[] = [];
  const { totals, year } = s;
  const opening = s.banner ?? sceneUrl(CLAN_OPENING_SCENE);
  const counted = s.members.length;
  const weeks = weeksSoFar(year, s.today);
  const since = totals.firstDay && totals.firstDay > `${year}-01-01` ? ` Counting since ${longDay(totals.firstDay)}.` : '';

  out.push({
    id: 'opening',
    accent: ACCENT.opening,
    kicker: s.clanName,
    big: `Our ${year}`,
    line: `${plural(counted, 'member')}, ${plural(weeks, 'week')}, and Anvil counting all of it.${since}`,
    foot: 'Tap to start',
    scene: opening,
    rows: [],
  });

  if (totals.xp > 0 || totals.kills > 0) {
    const maxed = maxedAccounts(totals.xp);
    const rows: ClanRow[] = [];
    if (totals.xp > 0 && totals.kills > 0) rows.push({ label: 'Boss kills', detail: `across ${plural(totals.bosses, 'boss', 'bosses')}`, value: totals.kills.toLocaleString('en-US') });
    if (totals.daysPlayed > 0) rows.push({ label: 'Days someone played', detail: `out of ${daysSoFar(year, s.today)}`, value: totals.daysPlayed.toLocaleString('en-US') });
    out.push({
      id: 'together',
      accent: ACCENT.together,
      kicker: 'Together',
      big: totals.xp > 0 ? `${bigWords(totals.xp)} XP` : `${bigWords(totals.kills)} boss kills`,
      line:
        totals.xp <= 0
          ? `Across ${plural(totals.bosses, 'boss', 'bosses')}.`
          : maxed >= 1
            ? `Enough to max ${plural(maxed, 'account')} from level 3.`
            : `Between ${plural(counted, 'member')}.`,
      foot: 'From the plugin and hiscores readings, members only',
      scene: null,
      rows,
    });
  }

  const acts: Activity[] = topActivities(totals.hours, 5);
  if (acts.length >= 3) {
    out.push({
      id: 'activities',
      accent: ACCENT.activities,
      kicker: 'Where the hours went',
      big: activitiesHeadline(acts),
      line: 'The clan’s top activities, by hours worked out from kills and XP.',
      foot: 'Hours are close, not exact',
      scene: acts[0].kind === 'boss' ? bossScene(acts[0].key.slice(5)) : sceneUrl(SLIDE_SCENES.activities),
      rows: acts.map((a) => ({
        label: a.name,
        value: `${Math.round(a.hours).toLocaleString('en-US')}h`,
        icon: a.kind === 'skill' ? icons.skill(a.key.slice(6)) : icons.boss(a.key.slice(5)),
      })),
    });
  }

  const { loot } = s;
  if (loot.rare.length > 0) {
    const top = loot.rare.slice(0, 4);
    const pets = loot.pets > 0 ? ` And ${plural(loot.pets, 'pet')}.` : '';
    out.push({
      id: 'loot',
      accent: ACCENT.loot,
      kicker: 'The loot',
      big: loot.mega > 0 ? plural(loot.mega, 'megarare') : plural(loot.rare.length, 'rare drop'),
      line: `${loot.mega > 0 ? 'The rarest drops anyone in the clan got this year.' : 'Drops of 1 in 100 or rarer, rarest first.'}${pets}`,
      foot: 'Drops sent in by the plugin',
      scene: sceneUrl(SLIDE_SCENES.activities),
      rows: top.map((d) => ({
        label: d.itemName,
        detail: `${d.rsn}, in ${MONTHS[Number(d.occurredAt.slice(5, 7)) - 1]}`,
        value: d.denominator ? oneIn(d.denominator) : '',
        icon: d.itemId != null ? icons.item(d.itemId) : null,
        gold: rarityTier(d.denominator) === 'mega',
      })),
    });
  }

  const nEvents = s.events.length + s.weeklies.length;
  if (nEvents > 0) {
    const tiles = s.events.reduce((a, e) => a + e.tilesFinished, 0);
    const h = eventHighlights(s.events);
    const rows: ClanRow[] = [];
    if (h.biggest) rows.push({ label: 'Biggest', detail: `${h.biggest.name}, ${plural(h.biggest.players, 'player')}` });
    if (h.closest) rows.push({ label: 'Closest finish', detail: `${h.closest.name}, ${marginWords(h.closest.gap, h.closest.unit)}` });
    if (h.longest) rows.push({ label: 'Longest', detail: `${h.longest.name}, ${plural(h.longest.days, 'day')}` });
    const counts = formatCounts(s.events, s.weeklies);
    out.push({
      id: 'events',
      accent: ACCENT.events,
      kicker: 'Events',
      big: plural(nEvents, 'event'),
      line: `${counts ? `${counts.replace(/^./, (c) => c.toUpperCase())}.` : ''}${tiles > 0 ? ` ${plural(tiles, 'tile')} finished.` : ''}`.trim(),
      scene: sceneUrl(SLIDE_SCENES.clan),
      rows,
    });
  }

  const teamWins = tallyNames(s.events.flatMap((e) => e.teams.filter((t) => t.rank === 1 && e.teams.length > 1).map((t) => t.name)));
  const sotw = tallyNames(s.weeklies.filter((w) => w.type === 'skill').map((w) => w.winner));
  const botw = tallyNames(s.weeklies.filter((w) => w.type === 'boss').map((w) => w.winner));
  const mvps = tallyNames(s.events.flatMap((e) => e.teams.map((t) => t.mvp)));
  const winnerRows: ClanRow[] = [];
  if (sotw[0]) winnerRows.push({ label: sotw[0].name, detail: 'Skill of the Week', value: plural(sotw[0].count, 'win'), gold: true });
  if (mvps[0]) winnerRows.push({ label: mvps[0].name, detail: 'team MVP', value: plural(mvps[0].count, 'time') });
  if (botw[0]) winnerRows.push({ label: botw[0].name, detail: 'Boss of the Week', value: plural(botw[0].count, 'win') });
  if (teamWins[0] || winnerRows.length > 0) {
    const team = teamWins[0];
    const lead = [...sotw, ...botw].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))[0];
    // The headline is whoever stands out: a team that won more than once, else a player who did.
    let big: string;
    if (team && team.count >= 2) big = `${team.name} won ${team.count}`;
    else if (lead && lead.count >= 2) big = `${lead.name} won ${lead.count}`;
    else if (mvps[0] && mvps[0].count >= 2) big = `${mvps[0].name}, MVP ${mvps[0].count} times`;
    else if (teamWins.length > 1) big = plural(teamWins.length, 'winning team');
    else if (team) big = `${team.name} won`;
    else big = `${(lead ?? mvps[0]).name} won`;
    out.push({
      id: 'winners',
      accent: ACCENT.winners,
      kicker: 'The winners',
      big,
      line: team && (team.count >= 2 || big.endsWith('winning teams')) ? 'Most event wins by a team, and the players who won the most.' : 'The players who won the most.',
      scene: null,
      rows: winnerRows.slice(0, 4),
    });
  }

  if (s.pbCount > 0) {
    out.push({
      id: 'pbs',
      accent: ACCENT.pbs,
      kicker: 'Personal bests',
      big: `${plural(s.pbCount, 'PB')} set`,
      line: 'The clan’s best times that fell this year.',
      foot: 'PBs from a first sync are left out',
      scene: bossScene(Object.entries(totals.hours.bosses).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null),
      rows: s.pbRows.map((p) => ({ label: p.label, detail: p.rsn, value: p.time })),
    });
  }

  const byDays = [...s.members].filter((m) => m.days.activeDays.length > 0).sort((a, b) => b.days.activeDays.length - a.days.activeDays.length || a.rsn.localeCompare(b.rsn))[0];
  const byXp = xpPlaces(s.members)[0];
  const byStreak = s.members
    .map((m) => ({ m, run: longestWeekRun(m.days.weeks) }))
    .filter((x) => x.run >= 2)
    .sort((a, b) => b.run - a.run || a.m.rsn.localeCompare(b.m.rsn))[0];
  const peopleRows: ClanRow[] = [];
  if (byDays) peopleRows.push({ label: byDays.rsn, detail: 'most days played', value: byDays.days.activeDays.length.toLocaleString('en-US') });
  if (byXp) peopleRows.push({ label: byXp.rsn, detail: 'most XP', value: shortNumber(byXp.xp) });
  if (byStreak) peopleRows.push({ label: byStreak.m.rsn, detail: `longest streak, ${ACTIVE_DAYS_NEEDED}+ days a week`, value: `${byStreak.run} weeks` });
  if (s.joined > 0 || peopleRows.length > 0) {
    const bits = [
      s.rankChanges > 0 ? `${s.joined > 0 ? 'And ' : ''}${plural(s.rankChanges, 'member')} got a new rank.` : null,
      byDays ? `Most played: ${byDays.rsn}, ${plural(byDays.days.activeDays.length, 'day')}.` : null,
    ].filter(Boolean);
    out.push({
      id: 'people',
      accent: ACCENT.people,
      kicker: 'The people',
      big: s.joined > 0 ? `${s.joined.toLocaleString('en-US')} joined` : 'The regulars',
      line: bits.join(' '),
      scene: null,
      rows: peopleRows,
    });
  }

  if (viewer) {
    const you = youSlide(s, viewer, icons);
    if (you) out.push(you);
  }

  const stats = clanCardStats(s);
  out.push({
    id: 'close',
    accent: ACCENT.close,
    kicker: `${s.clanName}, ${year}`,
    big: stats.length ? stats.slice(0, 3).map((st) => `${st.value} ${st.label === 'XP gained' ? 'XP' : st.label}`).join(', ') : `Our ${year}`,
    line: `See you in ${Number(year) + 1}.`,
    scene: opening,
    rows: [],
    stats,
  });
  return out;
}

/** The honesty rules for the clan story, shown under it. */
export const CLAN_WHAT_COUNTS: { kind: 'Counts' | 'Estimated' | 'Left out'; text: string }[] = [
  { kind: 'Counts', text: 'XP, kills, drops and PBs of current members who are on Anvil: signed in, or running the plugin. Names only read off the hiscores never appear.' },
  { kind: 'Counts', text: 'Each member from the day they joined in game, when that was this year. Before that their year was someone else’s.' },
  { kind: 'Counts', text: 'XP and kills: the difference between readings. A first reading is the starting line, never a gain.' },
  { kind: 'Counts', text: 'Drops and pets the plugin sent in to this clan, priced 1 in N from the drop table.' },
  { kind: 'Counts', text: 'PBs set after a member’s first PB push. That first push, all their old bests, is left out.' },
  { kind: 'Counts', text: 'Events and weekly competitions that started this year and have finished, the ones anybody can open.' },
  { kind: 'Estimated', text: 'Hours per activity, worked out from the kills and XP at usual rates. Close, not exact.' },
  { kind: 'Left out', text: 'Clue scrolls: Anvil keeps the totals, not when each one was opened.' },
  { kind: 'Left out', text: 'Any slide with nothing behind it.' },
];
