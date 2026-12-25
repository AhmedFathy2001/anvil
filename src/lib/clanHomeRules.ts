// The clan home's own wording and folding: recurring results folded into one line, the viewer's
// place in what is on, the side column's presence chips and streak line.
//
// Pure (no `@/` imports), so tests/clan-home-rules.test.ts runs without a database.

import { ordinal } from './competitionTeams.ts';
import { boardPlaceWords, type BoardRanking, type BoardViewer, type WeeklyViewer } from './competitionRows.ts';

const DAY = 86_400_000;

/** A timestamp in either stored shape ('2026-12-14 10:00:00' or ISO), as ms; null when unreadable. */
export function stampMs(s: string | null | undefined): number | null {
  if (!s) return null;
  const iso = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

const MONTH = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
const DAY_OF = (t: number) => new Date(t).getUTCDate();

/** "Dec 14". */
export function dayText(t: number): string {
  return `${MONTH(t)} ${DAY_OF(t)}`;
}

/** "Dec 13 to 19", "Nov 28 to Dec 3"; one day is just "Dec 14". */
export function spanDays(from: number, to: number): string {
  if (dayText(from) === dayText(to)) return dayText(to);
  return MONTH(from) === MONTH(to) ? `${dayText(from)} to ${DAY_OF(to)}` : `${dayText(from)} to ${dayText(to)}`;
}

// ── Series names ────────────────────────────────────────────────────────────────────────────────

const WEEKDAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\.?';
const MONTHS = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const SEP = '(?:\\s*[-–—,:]\\s*|\\s+)';
const TAIL: RegExp[] = [
  /\s*[([][^)\]]*[)\]]\s*$/, // "(running)", "[EU]"
  new RegExp(`${SEP}${WEEKDAY}\\s*$`, 'i'), // "Friday"
  new RegExp(`${SEP}(?:${MONTHS}\\s*\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?\\s*${MONTHS})(?:,?\\s*\\d{4})?\\s*$`, 'i'), // "Dec 14", "14 Dec 2026"
  new RegExp(`${SEP}\\d{4}-\\d{2}-\\d{2}\\s*$`), // "2026-12-14"
  new RegExp(`${SEP}\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?\\s*$`), // "12/14"
  new RegExp(`${SEP}(?:#\\s*\\d+|(?:no\\.?|day|week|run|round|part|season)\\s*\\d+|\\d+)\\s*$`, 'i'), // "#7", "Day 3", "12"
];

/**
 * The name a run of a series shares with its other runs: trailing numbers, dates, weekdays and
 * bracketed notes taken off. "The AFK Spot Bingo #7" → "The AFK Spot Bingo"; "Raid night (Fri)" →
 * "Raid night". A name that is nothing but those keeps itself.
 */
export function seriesName(name: string): string {
  let s = name.trim();
  for (let guard = 0; guard < 8; guard++) {
    const before = s;
    for (const re of TAIL) s = s.replace(re, '');
    s = s.replace(/[\s\-–—,:]+$/, '');
    if (s === before) break;
  }
  return s || name.trim();
}

/** The part before the first colon ("Boss Rush: Chambers of Xeric" → "Boss Rush"), else the series name. */
export function seriesPrefix(name: string): string {
  const s = seriesName(name);
  const i = s.indexOf(':');
  return i > 0 ? s.slice(0, i).trim() : s;
}

// ── Folding finished results ────────────────────────────────────────────────────────────────────

export interface FinishedInput {
  key: string;
  href: string;
  name: string;
  /** Same-kind results only fold together: a bingo and a week never share a line. */
  kind: string;
  /** What it was, one line, for a result standing alone. */
  sub: string;
  winner: { name: string; text: string } | null;
  entrants: number | null;
  endedAt: string | null;
  /** Its picture: the skill, the boss, or the event's own. */
  icon?: string | null;
}

export interface FinishedLine {
  key: string;
  href: string;
  name: string;
  sub: string;
  /** "Minyol, 412 kills", or "Bonbonmon won 4, Taurak 3" for a folded series. Null = no winner. */
  winner: string | null;
  when: string;
  /** How many results the line stands for (1 = a single result). */
  runs: number;
  /** The newest result's key. */
  lead: string;
  /** The newest result's picture. */
  icon?: string | null;
}

/** Daily runs of one thing with different names ("Boss Rush: CoX", "Boss Rush: ToB") sit this close. */
const DAILY_GAP = 2 * DAY;
/** The same name repeated (a weekly raid night) folds when runs are at most this far apart. */
const WEEKLY_GAP = 8 * DAY;

function chains(rows: (FinishedInput & { t: number })[], keyOf: (r: FinishedInput) => string, gap: number): (FinishedInput & { t: number })[][] {
  const buckets = new Map<string, (FinishedInput & { t: number })[]>();
  for (const r of rows) {
    const k = `${r.kind}|${keyOf(r).toLowerCase()}`;
    const list = buckets.get(k);
    if (list) list.push(r);
    else buckets.set(k, [r]);
  }
  const out: (FinishedInput & { t: number })[][] = [];
  for (const list of buckets.values()) {
    list.sort((a, b) => b.t - a.t);
    let cur: (FinishedInput & { t: number })[] = [];
    for (const r of list) {
      if (cur.length && cur[cur.length - 1].t - r.t > gap) {
        out.push(cur);
        cur = [];
      }
      cur.push(r);
    }
    if (cur.length) out.push(cur);
  }
  return out;
}

/** "Bonbonmon won 4, Taurak 3", most wins first; a three-way spread adds "2 others". */
export function winnersLine(names: (string | null)[]): string | null {
  const tally = new Map<string, number>();
  for (const n of names) if (n) tally.set(n, (tally.get(n) ?? 0) + 1);
  if (tally.size === 0) return null;
  const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const head = ranked.slice(0, 2).map(([n, k], i) => (i === 0 ? `${n} won ${k}` : `${n} ${k}`));
  const rest = ranked.length - 2;
  if (rest > 0) head.push(`${rest} other${rest === 1 ? '' : 's'}`);
  return head.join(', ');
}

function foldLine(group: (FinishedInput & { t: number })[], name: string, now: number): FinishedLine {
  const newest = group[0];
  const oldest = group[group.length - 1];
  const n = group.length;
  const avgGap = n > 1 ? (newest.t - oldest.t) / (n - 1) : 0;
  // Two runs are a pair, not a habit.
  const cadence = n < 3 ? null : avgGap <= 1.5 * DAY ? 'daily' : avgGap <= WEEKLY_GAP ? 'weekly' : null;
  const inWeek = now - oldest.t <= 7 * DAY;
  const counts = group.map((r) => r.entrants).filter((e): e is number => e != null && e > 0);
  const lo = counts.length ? Math.min(...counts) : null;
  const hi = counts.length ? Math.max(...counts) : null;
  const entered = lo == null ? '' : lo === hi ? `, ${lo} entered each` : `, ${lo} to ${hi} entered each`;
  return {
    key: `fold-${newest.key}`,
    href: newest.href,
    name: cadence ? `${name}, ${cadence}` : name,
    sub: `${n} runs ${inWeek ? 'this week' : `since ${dayText(oldest.t)}`}${entered}`,
    winner: winnersLine(group.map((r) => r.winner?.name ?? null)),
    when: spanDays(oldest.t, newest.t),
    runs: n,
    lead: newest.key,
    ...(newest.icon ? { icon: newest.icon } : {}),
  };
}

/**
 * Finished results as lines, newest first, with recurring ones folded into one line each.
 *
 * Two kinds of series fold. Runs of the same kind whose names share the part before a colon and
 * that ended within two days of each other (a daily Boss Rush whose bosses change each day), and
 * runs with the same name once numbers and dates are off it, ended at most eight days apart (a
 * weekly raid night). Monthly bingos #6 and #7 stay two lines: a month apart is two events, not a
 * series. Different SOTW skills never fold: their names differ after the colon, and a week apart is
 * past the daily gap.
 */
export function foldFinished(rows: FinishedInput[], now: number, limit = 6): FinishedLine[] {
  const dated = rows.map((r) => ({ ...r, t: stampMs(r.endedAt) ?? 0 }));
  const used = new Set<string>();
  const lines: (FinishedLine & { t: number })[] = [];

  for (const g of chains(dated, (r) => seriesPrefix(r.name), DAILY_GAP)) {
    if (g.length < 2) continue;
    g.forEach((r) => used.add(r.key));
    lines.push({ ...foldLine(g, seriesPrefix(g[0].name), now), t: g[0].t });
  }
  const left = dated.filter((r) => !used.has(r.key));
  for (const g of chains(left, (r) => seriesName(r.name), WEEKLY_GAP)) {
    if (g.length < 2) continue;
    g.forEach((r) => used.add(r.key));
    lines.push({ ...foldLine(g, seriesName(g[0].name), now), t: g[0].t });
  }
  for (const r of dated) {
    if (used.has(r.key)) continue;
    lines.push({
      key: r.key,
      href: r.href,
      name: r.name,
      sub: r.sub,
      winner: r.winner ? (r.winner.text ? `${r.winner.name}, ${r.winner.text}` : r.winner.name) : null,
      when: r.t ? dayText(r.t) : '',
      runs: 1,
      lead: r.key,
      ...(r.icon ? { icon: r.icon } : {}),
      t: r.t,
    });
  }
  return lines
    .sort((a, b) => b.t - a.t)
    .slice(0, limit)
    .map(({ t: _t, ...line }) => line);
}

// ── Your place in what is on ────────────────────────────────────────────────────────────────────

/** The viewer's place in a week: "14th of 155", "Red Wolves, 2nd of 3", "In, nothing scored yet". */
export function weeklyStandingText(v: WeeklyViewer | null | undefined, entered: boolean): string | null {
  if (v?.side) {
    const place = v.side.scored ? (v.side.rank === 1 && v.side.clearLead ? 'leading' : `${ordinal(v.side.rank)} of ${v.side.of}`) : null;
    return place ? `${v.side.name}, ${place}` : v.side.name;
  }
  if (v?.person) return v.person.scored ? `${ordinal(v.person.rank)} of ${v.person.total}` : 'In, nothing scored yet';
  return entered ? 'In, nothing scored yet' : null;
}

/** The viewer's part in a board: "Red Wolves, 2nd of 4", "Playing as Taurak", "Signed up". */
export function boardStandingText(v: BoardViewer | null | undefined, ranking: BoardRanking | null | undefined, individuals: boolean): string | null {
  if (!v) return null;
  if (v.teamNames.length > 0) {
    const place = boardPlaceWords(v, ranking);
    const who = individuals ? `Playing as ${v.teamNames.join(', ')}` : v.teamNames.join(', ');
    return place ? `${who}, ${place}` : who;
  }
  return v.signedUp ? 'Signed up' : null;
}

export type OnNowCta = 'Open' | 'Sign up';

/** "Sign up" only where the form is open and they are not in it yet; everything else opens. */
export function onNowCta(o: { signupOpen: boolean; standing: string | null }): OnNowCta {
  return o.signupOpen && !o.standing ? 'Sign up' : 'Open';
}

// ── The side column ─────────────────────────────────────────────────────────────────────────────

export interface ChipPerson {
  name: string;
  rsn: string | null;
  inGame: boolean;
  voiceChannel?: string | null;
}

/** Who to show as chips first: in voice, then in game, then the rest, names A to Z within each. */
export function aroundChips<T extends ChipPerson>(people: readonly T[], max = 6): { shown: T[]; more: number } {
  const score = (p: ChipPerson) => (p.voiceChannel ? 0 : p.inGame ? 1 : 2);
  const sorted = [...people].sort((a, b) => score(a) - score(b) || (a.rsn ?? a.name).localeCompare(b.rsn ?? b.name));
  return { shown: sorted.slice(0, max), more: Math.max(0, sorted.length - max) };
}

/** "29% on a streak (47 of 160). Longest: Bonbonmon, 19 weeks. 3 started one this week." */
export function streakLine(h: { pct: number; on: number; total: number; started?: number; top?: { rsn: string; weeks: number }[] } | null | undefined): string | null {
  if (!h || h.on <= 0) return null;
  const bits = [`${h.pct}% on a streak (${h.on} of ${h.total}).`];
  const top = h.top?.[0];
  if (top) bits.push(`Longest: ${top.rsn}, ${top.weeks} week${top.weeks === 1 ? '' : 's'}.`);
  if (h.started && h.started > 0) bits.push(`${h.started} started one this week.`);
  return bits.join(' ');
}

/** "101.3M XP, up 25%" / "down 4%" / no comparison on a first tracked week. */
export function weekXpLine(total: number, deltaPct: number | null): string {
  const xp = total >= 1_000_000 ? `${(total / 1_000_000).toFixed(1)}M` : total >= 1_000 ? `${(total / 1_000).toFixed(1)}K` : String(Math.round(total));
  if (deltaPct == null) return `${xp} XP`;
  return `${xp} XP, ${deltaPct >= 0 ? 'up' : 'down'} ${Math.abs(deltaPct)}%`;
}


// ── The banner's race ───────────────────────────────────────────────────────────────────────────

export interface RaceEntry {
  name: string;
  value: number;
  /** The viewer's own entry (their character, or their team). */
  mine: boolean;
  /** A place the event decides itself (elimination, shortcuts and skulls), whatever the points say. */
  place?: number;
}

export interface RaceRow {
  rank: number;
  name: string;
  value: number;
  /** Bar width against the leader, 0 to 100. */
  pct: number;
  mine: boolean;
  leader: boolean;
}

/**
 * The race as the banner draws it: the top few, and the viewer's own row after them when they sit
 * lower down. Ties share a place, as the standings do. Entries with nothing scored are left out of
 * the top rows (a row of zeroes says nothing) but the viewer's own row shows even at zero.
 */
export function raceRows(entries: readonly RaceEntry[], top = 4): RaceRow[] {
  const sorted = [...entries].sort((a, b) => (a.place ?? 0) - (b.place ?? 0) || b.value - a.value || a.name.localeCompare(b.name));
  // Nobody has scored and nothing places them: everyone level on 0 is not a 1st place.
  if (sorted.every((e) => e.value <= 0 && e.place == null)) return [];
  const max = Math.max(1, ...sorted.map((e) => e.value));
  const ranked = sorted.map((e) => ({
    rank: e.place ?? sorted.filter((o) => o.value > e.value).length + 1,
    name: e.name,
    value: e.value,
    pct: Math.max(0, Math.min(100, Math.round((e.value / max) * 100))),
    mine: e.mine,
    leader: false,
  }));
  for (const r of ranked) r.leader = r.rank === 1 && r.value > 0;
  const shown = ranked.slice(0, top).filter((r) => r.value > 0 || r.mine);
  const mine = ranked.find((r) => r.mine);
  if (mine && !shown.includes(mine)) shown.push(mine);
  return shown;
}

/** Under the race for the viewer: how far off the place above they are; null when it has nothing to say. */
export function raceNote(rows: readonly RaceRow[], all: readonly RaceEntry[], unit: string): string | null {
  const mine = rows.find((r) => r.mine);
  if (!mine) return null;
  if (mine.rank === 1) return mine.value > 0 ? 'You’re in front.' : null;
  // Placed by the event itself: a points gap would not say how to climb.
  if (all.some((e) => e.place != null)) return null;
  const above = [...all].filter((e) => e.value > mine.value).sort((a, b) => a.value - b.value)[0];
  if (!above) return null;
  const gap = above.value - mine.value;
  return `You’re ${gap.toLocaleString('en-US')} ${unit} behind ${ordinal(mine.rank - 1)}.`;
}

// ── Loot ────────────────────────────────────────────────────────────────────────────────────────

export interface LootIn {
  rsn: string;
  itemId: number | null;
  itemName: string;
  pet: boolean;
  rarity: number | null;
  valueGp: number | null;
  count: number;
  /** One loot key or one player's pile, drawn as a single line: how many items it held. */
  haulItems?: number;
}

/** The loot grid's order: pets, then rarest, then dearest. */
export function lootOrder<T extends LootIn>(drops: readonly T[], limit = 8): T[] {
  return [...drops]
    .filter((d) => d.itemId != null || d.pet)
    .sort((a, b) => Number(b.pet) - Number(a.pet) || (b.rarity ?? 0) - (a.rarity ?? 0) || (b.valueGp ?? 0) - (a.valueGp ?? 0) || a.rsn.localeCompare(b.rsn))
    .slice(0, limit);
}

/** The small line under a drop: "Pet, 1 in 3,000", "1 in 512", "12.4M gp", or null. */
export function lootRarityText(d: Pick<LootIn, 'pet' | 'rarity' | 'valueGp'>): string | null {
  const rate = d.rarity && d.rarity > 1 ? `1 in ${d.rarity.toLocaleString('en-US')}` : null;
  if (d.pet) return rate ? `Pet, ${rate}` : 'Pet';
  if (rate) return rate;
  if (d.valueGp && d.valueGp > 0) {
    const v = d.valueGp;
    return `${v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1_000 ? `${Math.round(v / 1_000)}K` : v} gp`;
  }
  return null;
}

/** The colour step for a drop's line: 'rare' at 1 in 1,000 or rarer (and pets), 'mid' otherwise. */
export function lootTone(d: Pick<LootIn, 'pet' | 'rarity'>): 'rare' | 'mid' {
  return d.pet || (d.rarity ?? 0) >= 1000 ? 'rare' : 'mid';
}

// ── Countdown ───────────────────────────────────────────────────────────────────────────────────

/** "6 days 14 hours 22 min" as parts; under a day it is hours and minutes; past is null. */
export function countdownParts(ms: number): { v: number; l: string }[] | null {
  if (!(ms > 0)) return null;
  const mins = Math.floor(ms / 60_000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const parts: { v: number; l: string }[] = [];
  if (d > 0) parts.push({ v: d, l: d === 1 ? 'day' : 'days' });
  if (d > 0 || h > 0) parts.push({ v: h, l: h === 1 ? 'hour' : 'hours' });
  parts.push({ v: m, l: 'min' });
  return parts;
}

/** "ends in 1 day 4 hours", "ends in 35 min". */
export function endsInText(ms: number): string {
  if (!(ms > 0)) return 'ending now';
  const mins = Math.floor(ms / 60_000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  if (d > 0) return `ends in ${d} day${d === 1 ? '' : 's'}${h > 0 ? ` ${h} hour${h === 1 ? '' : 's'}` : ''}`;
  if (h > 0) return `ends in ${h} hour${h === 1 ? '' : 's'}`;
  return `ends in ${mins} min`;
}
