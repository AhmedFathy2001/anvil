// The Members page's week (app/members): who tops each boss, skill and the hours this week, how close
// it is, and what a player needs for the next place. Pure, so it runs in the browser on what the page
// already sent, and is tested without a database (tests/member-week.test.ts). The reads are
// lib/memberWeekDb.
//
// The week is the records' week (lib/recordsRules): Monday 00:00 UTC, so "the clan record for a week"
// and this week are the same kind of number.

import type { Scene } from '@/lib/scenes';

export const HOURS = 'hours';

export interface WeekMetric {
  key: string;
  label: string;
  kind: 'hours' | 'skill' | 'boss';
  icon: string | null;
  art: Scene | null;
  /** Kills an hour, for bosses that have a rate: what "about 9 minutes of killing" is worked out from. */
  perHour: number | null;
}

export interface WeekRecord {
  rsn: string;
  value: number;
  /** ISO start of the week it was set in. */
  startedAt: string;
}

/** A title that changed hands during the week. */
export interface TitleTaken {
  metric: string;
  by: string;
  from: string;
  /** YYYY-MM-DD. */
  day: string;
}

export interface MemberWeek {
  /** ISO start of the week shown. */
  start: string;
  /** Nobody has played since Monday yet, so this is last week, finished. */
  over: boolean;
  metrics: Record<string, WeekMetric>;
  /** Hours by seat; only seats that have any. */
  hours: Record<number, number>;
  /** What each seat did, most time first: [metric, XP or kills]. */
  acts: Record<number, [string, number][]>;
  /** The clan's best week in each metric, where this viewer may be told whose it is. */
  records: Record<string, WeekRecord>;
  taken: TitleTaken | null;
}

// ── From the daily rows ─────────────────────────────────────────────────────────────────────────

export interface WeekDayRow {
  seat: number;
  day: string;
  /** Hours that day, already held to a day's worth. */
  hours: number;
  /** member_daily_stats.deltas, as stored. */
  deltas: string | null;
}

/** Comes with every fight, so it is nobody's achievement and everybody's biggest "skill". */
const NOT_A_TITLE = new Set(['overall', 'hitpoints']);

/** A day's kills worth more than this many hours is a hiscores entry appearing whole, not a day's play. */
const MOST_HOURS_A_DAY = 48;

/** One day's rows by metric. `rate` is units an hour; a metric it does not know is not counted. */
export function dayGains(deltas: string | null, rate: (metric: string, kind: 'skill' | 'boss') => number | null): Record<string, number> {
  if (!deltas) return {};
  let d: { skills?: Record<string, number>; bosses?: Record<string, number> };
  try {
    d = JSON.parse(deltas) ?? {};
  } catch {
    return {};
  }
  const out: Record<string, number> = {};
  for (const kind of ['skill', 'boss'] as const) {
    for (const [k, v] of Object.entries((kind === 'skill' ? d.skills : d.bosses) ?? {})) {
      if (NOT_A_TITLE.has(k) || !Number.isFinite(v) || !(v > 0)) continue;
      const r = rate(k, kind);
      if (r == null || (kind === 'boss' && v / r > MOST_HOURS_A_DAY)) continue;
      out[k] = v;
    }
  }
  return out;
}

export interface Tally {
  hours: Record<number, number>;
  gains: Record<number, Record<string, number>>;
}

/** Everybody's week so far, up to and including `through` (every day when it is left out). */
export function tally(rows: { seat: number; day: string; hours: number; gains: Record<string, number> }[], through?: string): Tally {
  const out: Tally = { hours: {}, gains: {} };
  for (const r of rows) {
    if (through && r.day > through) continue;
    if (r.hours > 0) out.hours[r.seat] = (out.hours[r.seat] ?? 0) + r.hours;
    const g = (out.gains[r.seat] ??= {});
    for (const [k, v] of Object.entries(r.gains)) g[k] = (g[k] ?? 0) + v;
  }
  return out;
}

/** The seat on top of each metric. A tie goes to the lower seat, so the same data always agrees. */
function leaders(t: Tally): Map<string, number> {
  const best = new Map<string, { seat: number; v: number }>();
  const see = (metric: string, seat: number, v: number) => {
    const b = best.get(metric);
    if (!b || v > b.v || (v === b.v && seat < b.seat)) best.set(metric, { seat, v });
  };
  for (const [seat, h] of Object.entries(t.hours)) if (h >= 0.05) see(HOURS, Number(seat), h);
  for (const [seat, g] of Object.entries(t.gains)) for (const [k, v] of Object.entries(g)) see(k, Number(seat), v);
  return new Map([...best].map(([k, b]) => [k, b.seat]));
}

/**
 * The newest title to change hands: the last day whose end has a different holder than the day before
 * it. The most contested one of that day. A title nobody held before is a first, not a change.
 */
export function lastTaken(rows: Parameters<typeof tally>[0], names: Map<number, string>): TitleTaken | null {
  const days = [...new Set(rows.map((r) => r.day))].sort();
  for (let i = days.length - 1; i > 0; i--) {
    const now = tally(rows, days[i]);
    const [after, before] = [leaders(now), leaders(tally(rows, days[i - 1]))];
    const crowd = (m: string) => (m === HOURS ? Object.keys(now.hours).length : Object.values(now.gains).filter((g) => g[m]).length);
    const changed = [...after]
      .filter(([m, seat]) => before.has(m) && before.get(m) !== seat && names.has(seat) && names.has(before.get(m)!))
      .sort(([a], [b]) => crowd(b) - crowd(a) || a.localeCompare(b));
    if (changed.length) {
      const [metric, seat] = changed[0];
      return { metric, by: names.get(seat)!, from: names.get(before.get(metric)!)!, day: days[i] };
    }
  }
  return null;
}

// ── The titles ──────────────────────────────────────────────────────────────────────────────────

export interface TitleRow {
  id: number;
  value: number;
}

export interface Title {
  metric: WeekMetric;
  /** Most first. */
  rows: TitleRow[];
}

/** One per metric somebody has: hours first, then bosses and skills in turn, the busiest of each first. */
export function weekTitles(players: { id: number; rsn: string }[], week: MemberWeek): Title[] {
  const name = new Map(players.map((p) => [p.id, p.rsn]));
  const by = new Map<string, TitleRow[]>();
  const add = (key: string, id: number, value: number) => by.set(key, [...(by.get(key) ?? []), { id, value }]);
  for (const p of players) {
    if ((week.hours[p.id] ?? 0) >= 0.05) add(HOURS, p.id, week.hours[p.id]);
    for (const [k, v] of week.acts[p.id] ?? []) add(k, p.id, v);
  }
  const all: Title[] = [...by].flatMap(([key, rows]) => {
    const metric = week.metrics[key];
    return metric ? [{ metric, rows: rows.sort((a, b) => b.value - a.value || name.get(a.id)!.localeCompare(name.get(b.id)!)) }] : [];
  });
  const of = (kind: WeekMetric['kind']) =>
    all.filter((t) => t.metric.kind === kind).sort((a, b) => b.rows.length - a.rows.length || a.metric.label.localeCompare(b.metric.label));
  const [bosses, skills] = [of('boss'), of('skill')];
  const out = of('hours');
  for (let i = 0; i < Math.max(bosses.length, skills.length); i++) out.push(...[bosses[i], skills[i]].filter(Boolean));
  return out;
}

/** The titles each player holds, by seat, in the order the titles are shown. */
export function titlesHeld(titles: Title[]): Map<number, WeekMetric[]> {
  const out = new Map<number, WeekMetric[]>();
  for (const t of titles) out.set(t.rows[0].id, [...(out.get(t.rows[0].id) ?? []), t.metric]);
  return out;
}

/** Where the viewer's best placed character stands, from 0; -1 when none is on it. */
export const placeOf = (t: Title, mine: ReadonlySet<number>) => t.rows.findIndex((r) => mine.has(r.id));

// ── Words ───────────────────────────────────────────────────────────────────────────────────────

export function xpShort(xp: number): string {
  if (xp >= 1_000_000_000) return `${(xp / 1_000_000_000).toFixed(2)}B`;
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(1)}M`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(0)}K`;
  return Math.round(xp).toLocaleString('en-US');
}

/** "42.8h", "503", "1.4M": beside a name, where the metric is already said. */
export function shortAmount(m: WeekMetric, v: number): string {
  return m.kind === 'hours' ? `${v.toFixed(1)}h` : m.kind === 'boss' ? Math.round(v).toLocaleString('en-US') : xpShort(v);
}

/** "42.8 hours", "503 kills", "1.4M XP". */
export function amount(m: WeekMetric, v: number): string {
  if (m.kind === 'hours') return `${v.toFixed(1)} hours`;
  if (m.kind === 'skill') return `${xpShort(v)} XP`;
  const n = Math.round(v);
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'kill' : 'kills'}`;
}

export function ordinal(n: number): string {
  const end = n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n.toLocaleString('en-US')}${end}`;
}

export function timeWords(hours: number): string {
  const m = Math.max(1, Math.round(hours * 60));
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const h = (m / 60).toFixed(1).replace(/\.0$/, '');
  return `${h} ${h === '1' ? 'hour' : 'hours'}`;
}

/** The smallest amount that shows as more than nothing. */
const STEP: Record<WeekMetric['kind'], number> = { hours: 0.1, boss: 1, skill: 1 };

/** How the title stands: the gap at the top, or that nobody else is on it. */
export function raceLine(t: Title, names: Map<number, string>, over = false): string {
  const [a, b] = t.rows;
  if (!b) return over ? 'Nobody else touched it.' : 'Nobody else has touched it this week. One good session could take it.';
  const gap = a.value - b.value;
  const second = names.get(b.id) ?? '';
  if (gap < STEP[t.metric.kind]) return `Level with ${second}.${over ? '' : ' The next one takes it.'}`;
  if (gap / a.value < 0.12) return `Only ${amount(t.metric, gap)} ahead of ${second}.${over ? '' : ' This could flip tonight.'}`;
  const share = a.value / t.rows.reduce((s, r) => s + r.value, 0);
  if (share > 0.45 && t.rows.length > 2) return `Did ${Math.round(share * 100)}% of everything here, ${amount(t.metric, gap)} clear of ${second}.`;
  return `${amount(t.metric, gap)} clear of ${second}, with ${t.rows.length.toLocaleString('en-US')} players in the running.`;
}

/** Hours of play a gap is worth, where that can be said: hours themselves, and bosses with a rate. */
export function gapHours(m: WeekMetric, gap: number): number | null {
  return m.kind === 'hours' ? gap : m.kind === 'boss' && m.perHour ? gap / m.perHour : null;
}

/** What passes the player above: a kill more than the gap, or the gap itself where it is measured finer. */
const toPass = (m: WeekMetric, gap: number) => (m.kind === 'boss' ? gap + 1 : Math.max(gap, STEP[m.kind]));

/** The viewer's place in one title, in two parts: the bold one and the rest. */
export function placeLine(t: Title, mine: ReadonlySet<number>, names: Map<number, string>, over = false): { lead: string; rest: string } {
  const at = placeOf(t, mine);
  if (at === -1) {
    if (over) return { lead: 'You were not in this one.', rest: '' };
    const last = t.rows[t.rows.length - 1];
    return { lead: 'You are not in this one yet.', rest: `${amount(t.metric, toPass(t.metric, last.value))} passes ${names.get(last.id)}.` };
  }
  if (over) return { lead: at === 0 ? 'You won this one.' : `You came ${ordinal(at + 1)}.`, rest: '' };
  if (at === 0) {
    const b = t.rows.find((r) => !mine.has(r.id));
    if (!b) return { lead: 'This one is yours,', rest: 'and nobody else is on it.' };
    return { lead: 'This one is yours.', rest: `${names.get(b.id)} needs ${amount(t.metric, toPass(t.metric, t.rows[0].value - b.value))} to take it.` };
  }
  const above = t.rows[at - 1];
  const need = toPass(t.metric, above.value - t.rows[at].value);
  const time = t.metric.kind === 'boss' ? gapHours(t.metric, need) : null;
  return {
    lead: `You are ${ordinal(at + 1)}.`,
    rest: `${amount(t.metric, need)} more passes ${names.get(above.id)}${time != null ? `, about ${timeWords(time)} of killing` : ''}.`,
  };
}

/** The title where the viewer's next place costs the least time. Null when no gap can be put in hours. */
export function easiestClimb(titles: Title[], mine: ReadonlySet<number>): Title | null {
  let best: { t: Title; cost: number } | null = null;
  for (const t of titles) {
    const at = placeOf(t, mine);
    if (at < 1) continue;
    const cost = gapHours(t.metric, toPass(t.metric, t.rows[at - 1].value - t.rows[at].value));
    if (cost != null && (!best || cost < best.cost)) best = { t, cost };
  }
  return best?.t ?? null;
}

/** A guest's line: titles are the members', and this is where theirs would put them. */
export function guestLine(t: Title, value: number, over = false): { lead: string; rest: string } {
  const lead = 'You are a guest here, so titles skip you.';
  if (!(value >= STEP[t.metric.kind])) return { lead, rest: over ? '' : 'You haven’t done any this week.' };
  const place = t.rows.filter((r) => r.value > value).length + 1;
  return { lead, rest: `Your ${amount(t.metric, value)} would be ${ordinal(place)} of ${(t.rows.length + 1).toLocaleString('en-US')}.` };
}

/** "50.1 hours in a week", whose and when, and how far off this week's leader is. */
export function recordLine(t: Title, record: WeekRecord | undefined, week: Pick<MemberWeek, 'start' | 'over'>): { lead: string; rest: string } | null {
  if (!record) return null;
  const top = t.rows[0].value;
  // The record is written as the week goes, so this week's leader may already hold it.
  if (record.startedAt.slice(0, 10) >= week.start.slice(0, 10) || top >= record.value) {
    return { lead: 'New clan record', rest: `${amount(t.metric, Math.max(top, record.value))}, the most in any week we have counted.` };
  }
  const month = new Date(record.startedAt).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const gap = record.value - top;
  return {
    lead: `Clan record: ${amount(t.metric, record.value)} in a week`,
    rest: `${record.rsn}, ${month}.${week.over || gap < STEP[t.metric.kind] ? '' : ` ${amount(t.metric, gap)} to go.`}`,
  };
}

// ── The list's own questions ────────────────────────────────────────────────────────────────────

/** The things somebody spent the week on: enough to say two players play alike. */
const MAIN_THINGS = 3;
const mainThings = (week: MemberWeek, id: number) => (week.acts[id] ?? []).slice(0, MAIN_THINGS).map(([k]) => k);

/** Everyone who also did one of the viewer's main things this week. */
export function playsLike(week: MemberWeek, players: { id: number }[], me: number): Set<number> {
  const mine = new Set(mainThings(week, me));
  return new Set(players.filter((p) => p.id !== me && mainThings(week, p.id).some((k) => mine.has(k))).map((p) => p.id));
}

/** The players just above and below the viewer on hours, `each` on either side. */
export function rivals(titles: Title[], me: number, each = 4): Set<number> {
  const rows = titles.find((t) => t.metric.kind === 'hours')?.rows ?? [];
  const at = rows.findIndex((r) => r.id === me);
  return new Set(at === -1 ? [] : rows.slice(Math.max(0, at - each), at + each + 1).map((r) => r.id).filter((id) => id !== me));
}

// ── Just happened ───────────────────────────────────────────────────────────────────────────────

export interface Happening {
  rsn: string;
  text: string;
  icon: string | null;
  /** ISO time or a plain day. */
  at: string;
}

/** The newest few, one a person, with a title that changed hands leading while it is fresh. */
export function justHappened(items: Happening[], taken: Happening | null, now = Date.now(), limit = 3): Happening[] {
  const time = (at: string) => Date.parse(at.length === 10 ? `${at}T00:00:00Z` : at.includes('T') ? at : `${at.replace(' ', 'T')}Z`);
  const fresh = taken && now - time(taken.at) < 3 * 86_400_000 ? [taken] : [];
  const seen = new Set<string>();
  return [...fresh, ...[...items].sort((a, b) => time(b.at) - time(a.at))]
    .filter((x) => !seen.has(x.rsn) && seen.add(x.rsn))
    .slice(0, limit);
}
