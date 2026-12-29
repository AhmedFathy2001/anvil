// A year's Wrapped for a player who is NOT on Anvil, the pure half: what the public tracker behind
// lib/outsideYear answers, turned into the same inputs the story is built from (lib/yearlyStoryRules).
//
// HONESTY. The tracker reads the hiscores now and then, so it knows XP, kills and log counts but no
// drops, pets or PBs, and those slides simply don't exist. A gain between two readings far apart
// can't be put on a day: when too much of the year is like that, the day and week slides are left
// out rather than shown too low.

import { BOSSES, SKILLS } from '@/lib/constants';
import { periodHours, rateTableFor } from '@/lib/efficiency';
import { shapeMonthlyWrapped, type MonthMilestoneRow } from '@/lib/monthlyWrappedRules';
import { shapeYearDays, topActivities, type StoryDayRow, type StoryInput, type YearDays } from '@/lib/yearlyStoryRules';
import type { YearlyWrapped } from '@/lib/yearlyWrappedRules';

// ── What the tracker answers (only the parts read here) ─────────────────────────────────────────

interface Change {
  gained: number;
  start: number;
  end: number;
}
export interface OutsidePlayer {
  displayName: string;
  type?: string | null;
}
export interface OutsideGains {
  startsAt: string | null;
  endsAt: string | null;
  data: {
    skills: Record<string, { experience: Change }>;
    bosses: Record<string, { kills: Change }>;
    activities?: Record<string, { score: Change }>;
    computed?: Record<string, { value: Change }>;
  };
}
export interface OutsideReading {
  value: number;
  date: string;
}
export interface OutsideAchievement {
  metric: string;
  measure?: string;
  threshold: number;
  createdAt: string;
  /** How far apart the two readings around it were, in ms: null when nobody knows the date. */
  accuracy: number | null;
}

// ── Names ───────────────────────────────────────────────────────────────────────────────────────

/** Theirs that differ from ours by more than case, underscores and a leading "the". */
const BOSS_ALIASES: Record<string, string> = {
  barrowschests: 'barrows',
  tombsofamascutexpert: 'tombsOfAmascutExpertMode',
};
const flat = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/^the(?!atre|rmo)/, '');
const BOSS_BY_NAME = new Map(BOSSES.map((b) => [flat(b.key), b.key]));

export function bossKeyOf(metric: string): string | null {
  const f = flat(metric);
  return BOSS_ALIASES[f] ?? BOSS_BY_NAME.get(f) ?? null;
}

const SKILL_SET = new Set<string>(SKILLS);
export function skillKeyOf(metric: string): string | null {
  const k = metric === 'runecrafting' ? 'runecraft' : metric;
  return k !== 'overall' && SKILL_SET.has(k) ? k : null;
}

/** A name the game allows, as typed; null for anything else (never sent anywhere). */
export function outsideName(raw: string): string | null {
  const name = raw.replace(/[\s_\u00a0]+/g, ' ').trim();
  return /^[A-Za-z0-9 -]{1,12}$/.test(name) ? name : null;
}

/** One form for a name however its gaps are typed: a space, a dash and an underscore are the same to the hiscores. */
export function sameName(rsn: string): string {
  return rsn.toLowerCase().replace(/[-_\s\u00a0]/g, ' ').trim();
}

// ── Days ────────────────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
/** Two readings this close put a gain on one day. */
const SAME_DAY_GAP = 1.5 * DAY;
/** Past this many days of play nobody can place, "you played on N days" would be wrong. */
const MAX_BLIND_DAYS = 14;
/** A gap longer than this can smear a gain over the wrong month. */
const MONTH_GAP = 10 * DAY;

export interface PlacedDays {
  rows: StoryDayRow[];
  /** The days can be counted: nearly every gain landed on one. */
  daysKnown: boolean;
  /** The months can be compared: nearly every gain landed in one. */
  monthsKnown: boolean;
}

/**
 * Total-XP readings → XP per day. A gain between two close readings goes on the day between them; a
 * gain over a longer gap is spread evenly across it, which is good enough for a month but not a day.
 */
export function placeDays(readings: OutsideReading[]): PlacedDays {
  const pts = readings
    .map((r) => ({ at: Date.parse(r.date), xp: r.value }))
    .filter((r) => Number.isFinite(r.at) && r.xp > 0)
    .sort((a, b) => a.at - b.at);
  const byDay = new Map<string, number>();
  const add = (at: number, xp: number) => {
    const d = new Date(at).toISOString().slice(0, 10);
    byDay.set(d, (byDay.get(d) ?? 0) + xp);
  };
  let total = 0;
  let blindDays = 0;
  let farXp = 0;
  for (let i = 1; i < pts.length; i++) {
    const gained = pts[i].xp - pts[i - 1].xp;
    if (gained <= 0) continue;
    const gap = pts[i].at - pts[i - 1].at;
    total += gained;
    if (gap <= SAME_DAY_GAP) {
      add(pts[i - 1].at + gap / 2, gained);
      continue;
    }
    const n = Math.ceil(gap / DAY);
    blindDays += n;
    if (gap > MONTH_GAP) farXp += gained;
    for (let k = 0; k < n; k++) add(pts[i - 1].at + ((k + 0.5) * gap) / n, gained / n);
  }
  return {
    rows: [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, xp]) => ({ day, xpGained: Math.round(xp), ehbMilliGained: 0, deltas: null })),
    daysKnown: total > 0 && blindDays <= MAX_BLIND_DAYS,
    monthsKnown: total > 0 && farXp <= total / 10,
  };
}

// ── The year ────────────────────────────────────────────────────────────────────────────────────

const XP_99 = 13_034_431;
const XP_CAP = 200_000_000;
/** An achievement noticed between readings further apart than this has no date worth showing. */
const MAX_BLUR = 14 * DAY;

/** The year's 99s and milestones, dated well enough to call this year's. The top step per skill or boss only. */
export function yearAchievements(list: OutsideAchievement[], year: string): { rows: MonthMilestoneRow[]; ninetyNines: { skill: string; day: string }[] } {
  const inYear = list.filter((a) => a.createdAt.startsWith(`${year}-`) && a.accuracy != null && a.accuracy >= 0 && a.accuracy <= MAX_BLUR);
  const ninetyNines: { skill: string; day: string }[] = [];
  const top = new Map<string, MonthMilestoneRow>();
  for (const a of inYear) {
    const skill = skillKeyOf(a.metric);
    const boss = skill ? null : bossKeyOf(a.metric);
    let row: MonthMilestoneRow | null = null;
    if (skill && a.threshold === XP_99) ninetyNines.push({ skill, day: a.createdAt.slice(0, 10) });
    else if (skill && a.threshold > XP_99) row = { kind: 'xp', metric: skill, threshold: a.threshold };
    else if (a.metric === 'overall' && a.measure === 'experience' && a.threshold >= 1e6) row = { kind: 'totalxp', metric: null, threshold: Math.round(a.threshold / 1e6) };
    else if (boss) row = { kind: 'kc', metric: boss, threshold: a.threshold };
    if (!row) continue;
    const key = `${row.kind}:${row.metric}`;
    if ((top.get(key)?.threshold ?? 0) < row.threshold) top.set(key, row);
  }
  ninetyNines.sort((a, b) => a.day.localeCompare(b.day));
  return { rows: [...ninetyNines.map((n) => ({ kind: 'level', metric: n.skill, threshold: 99 })), ...top.values()], ninetyNines };
}

const milli = (c: Change | undefined) => Math.round(Math.max(0, c?.gained ?? 0) * 1000);

/** Everything the page, the cards and the story need, from the tracker's answers. */
export function outsideStoryInput(input: {
  year: string;
  now: Date;
  player: OutsidePlayer;
  gains: OutsideGains;
  readings: OutsideReading[];
  achievements: OutsideAchievement[];
}): StoryInput {
  const { year, now, player, gains } = input;
  const skillGains: Record<string, number> = {};
  const xpNow = new Map<string, number>();
  for (const [metric, v] of Object.entries(gains.data.skills)) {
    const key = skillKeyOf(metric);
    if (!key) continue;
    if (v.experience.end > 0) xpNow.set(key, v.experience.end);
    if (v.experience.gained > 0) skillGains[key] = v.experience.gained;
  }
  const bossGains: Record<string, number> = {};
  for (const [metric, v] of Object.entries(gains.data.bosses)) {
    const key = bossKeyOf(metric);
    if (key && v.kills.gained > 0) bossGains[key] = v.kills.gained;
  }

  const byXp = placeDays(input.readings);
  // At 200M Hitpoints a fight no longer moves total XP, so days and months read off it would miss
  // most of what a bosser did ("6 days" beside 28,000 kills).
  const capped = (xpNow.get('hitpoints') ?? 0) >= XP_CAP;
  const placed = capped ? { ...byXp, daysKnown: false, monthsKnown: false } : byXp;
  const shaped = shapeYearDays(year, placed.rows, now.toISOString().slice(0, 10));
  const days: YearDays = {
    ...shaped,
    skillGains,
    bossGains,
    ...(placed.daysKnown ? {} : { activeDays: [], longestRun: 0, weeks: [], bestDayByMonth: shaped.bestDayByMonth.map(() => null) }),
  };

  const { rows: milestones, ninetyNines } = yearAchievements(input.achievements, year);
  const month = shapeMonthlyWrapped({
    rsn: player.displayName,
    monthKey: year,
    now,
    days: [
      {
        xpGained: gains.data.skills.overall?.experience.gained ?? 0,
        ehpMilliGained: milli(gains.data.computed?.ehp?.value),
        ehbMilliGained: milli(gains.data.computed?.ehb?.value),
        deltas: JSON.stringify({ skills: skillGains, bosses: bossGains }),
      },
    ],
    milestones,
    clog: [],
    pbs: [],
    moments: [],
    rarity: new Map(),
    petIds: new Set(),
  });

  // The log count is a difference between two readings, so both have to exist.
  const log = gains.data.activities?.collections_logged?.score;
  const busiest = shaped.months.reduce((best, m, i) => (m.xp > shaped.months[best].xp ? i : best), 0);
  const since = gains.startsAt?.slice(0, 10) ?? null;
  const y: YearlyWrapped = {
    ...month,
    daysActive: days.activeDays.length,
    newSlots: log && log.start > 0 ? Math.max(0, log.gained) : 0,
    trackedSince: since && since > `${year}-01-01` ? since : null,
    busiestMonth: placed.monthsKnown && shaped.months[busiest].xp > 0 ? { key: `${year}-${String(busiest + 1).padStart(2, '0')}`, xp: shaped.months[busiest].xp } : null,
    events: [],
    streak: null,
  };

  const hours = periodHours(xpNow, skillGains, bossGains, rateTableFor(player.type));
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  return {
    rsn: player.displayName,
    year,
    y,
    days,
    activities: topActivities(hours),
    bossHours: sum(hours.bosses),
    skillHours: sum(hours.skills),
    ninetyNines,
    clanName: null,
  };
}

/** Nothing went up all year. Not "has no hours": those move by themselves when the tracker changes its rates. */
export const gainedNothing = (y: YearlyWrapped) => y.xpGained <= 0 && y.kcGained <= 0 && y.newSlots <= 0;

/**
 * The same, from our own daily hiscores readings of a looked-up name (lib/trackedNames). Only what the
 * hiscores say: events, drops and the rest are never handed in, so they can't be shown.
 */
export function ownStoryInput(input: {
  rsn: string;
  year: string;
  now: Date;
  /** The first day counted. */
  since: string;
  rows: (StoryDayRow & { ehpMilliGained: number })[];
  milestones: (MonthMilestoneRow & { noticedAt: string })[];
  xpNow: Map<string, number>;
}): StoryInput {
  const { rsn, year, now, since, rows, xpNow } = input;
  const days = shapeYearDays(year, rows, now.toISOString().slice(0, 10));
  const month = shapeMonthlyWrapped({
    rsn,
    monthKey: year,
    now,
    days: rows,
    milestones: input.milestones,
    clog: [],
    pbs: [],
    moments: [],
    rarity: new Map(),
    petIds: new Set(),
  });
  const busiest = days.months.reduce((best, m, i) => (m.xp > days.months[best].xp ? i : best), 0);
  const y: YearlyWrapped = {
    ...month,
    trackedSince: since > `${year}-01-01` ? since : null,
    busiestMonth: days.months[busiest].xp > 0 ? { key: `${year}-${String(busiest + 1).padStart(2, '0')}`, xp: days.months[busiest].xp } : null,
    events: [],
    streak: null,
  };
  const hours = periodHours(xpNow, days.skillGains, days.bossGains, rateTableFor(null));
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  return {
    rsn,
    year,
    y,
    days,
    activities: topActivities(hours),
    bossHours: sum(hours.bosses),
    skillHours: sum(hours.skills),
    ninetyNines: input.milestones
      .filter((m) => m.kind === 'level' && m.threshold === 99 && m.metric)
      .map((m) => ({ skill: m.metric!, day: m.noticedAt.slice(0, 10) }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    clanName: null,
  };
}

/** The honesty rules for a year that came from outside, in place of WHAT_COUNTS. */
export const OUTSIDE_WHAT_COUNTS: { kind: 'Counts' | 'Says so' | 'Left out' | 'Estimated'; text: string }[] = [
  { kind: 'Counts', text: 'XP, kills and new log slots: the difference between the first and last hiscores reading of the year.' },
  { kind: 'Estimated', text: 'Hours per activity: worked out from the year’s kills and XP at usual rates. Close, not exact.' },
  { kind: 'Says so', text: 'When the first reading came later than 1 January, the opening says since when, and every number is from then.' },
  { kind: 'Left out', text: 'Drops, pets and personal bests. The hiscores don’t have them; the Anvil plugin sees them happen.' },
  { kind: 'Left out', text: 'Days and weeks played, when the readings were too far apart to tell, or Hitpoints is at 200M and kills no longer move XP.' },
];
