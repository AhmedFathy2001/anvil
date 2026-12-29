// The months of a year before Anvil first read a character, from public hiscores readings, and how they
// join the rest of the year. Pure half of lib/earlierYear.
//
// HONESTY. Only what the hiscores say reaches back: XP, kills, log counts and dated 99s. Drops, pets,
// personal bests, events and weekly streaks still start with Anvil, and the story says so.

import { outsideStoryInput, type OutsideAchievement, type OutsideGains, type OutsideReading } from '@/lib/outsideYearRules';
import { placeDays, gainedNothing, skillKeyOf } from '@/lib/outsideYearRules';
import { bossName, skillName } from '@/lib/monthlyWrappedRules';
import { shapeYearDays, type StoryDayRow, type YearDays } from '@/lib/yearlyStoryRules';
import type { YearlyWrapped } from '@/lib/yearlyWrappedRules';

export interface EarlierYear {
  /** The first reading's day. */
  from: string;
  xpGained: number;
  ehpGained: number;
  ehbGained: number;
  newSlots: number;
  skillGains: Record<string, number>;
  bossGains: Record<string, number>;
  rows: StoryDayRow[];
  daysKnown: boolean;
  monthsKnown: boolean;
  maxed: string[];
  milestones: string[];
  ninetyNines: { skill: string; day: string }[];
}

/** What Anvil's first reading of the year said: total XP, and XP per skill as far as we know it. */
export interface StartLine {
  overallXp: number;
  skills: Record<string, number>;
}

/**
 * Is it the same character? Names change hands, and those readings go by name. XP never goes down, so
 * every skill must have ended at or under where Anvil's readings start, and not so far under that it
 * could be anybody.
 */
export function sameCharacter(gains: OutsideGains, start: StartLine): boolean {
  const end = gains.data.skills.overall?.experience.end ?? 0;
  if (!(end > 0) || end > start.overallXp || end < start.overallXp / 2) return false;
  return Object.entries(gains.data.skills).every(([metric, v]) => {
    const key = skillKeyOf(metric);
    const ours = key ? start.skills[key] : undefined;
    return ours == null || v.experience.end <= ours;
  });
}

/** Null when the readings aren't this character's, or nothing went up. */
export function shapeEarlier(input: {
  rsn: string;
  year: string;
  now: Date;
  start: StartLine;
  gains: OutsideGains;
  readings: OutsideReading[];
  achievements: OutsideAchievement[];
}): EarlierYear | null {
  const { rsn, year, now, gains, readings, achievements } = input;
  if (!gains.startsAt || !gains.endsAt || gains.startsAt === gains.endsAt || !sameCharacter(gains, input.start)) return null;
  // Only up to the last reading counted: the rest of the year is Anvil's own.
  const until = gains.endsAt;
  const s = outsideStoryInput({
    year,
    now,
    player: { displayName: rsn },
    gains,
    readings: readings.filter((r) => r.date <= until),
    achievements: achievements.filter((a) => a.createdAt <= until),
  });
  if (gainedNothing(s.y)) return null;
  const placed = placeDays(readings.filter((r) => r.date <= until));
  return {
    from: gains.startsAt.slice(0, 10),
    xpGained: s.y.xpGained,
    ehpGained: s.y.ehpGained,
    ehbGained: s.y.ehbGained,
    newSlots: s.y.newSlots,
    skillGains: s.days.skillGains,
    bossGains: s.days.bossGains,
    rows: placed.rows,
    // Empty when they can't be counted (lib/outsideYearRules).
    daysKnown: s.days.activeDays.length > 0,
    monthsKnown: s.y.busiestMonth != null,
    maxed: s.y.maxed,
    milestones: s.y.milestones,
    ninetyNines: s.ninetyNines,
  };
}

const add = (a: Record<string, number>, b: Record<string, number>) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
};
const top = (r: Record<string, number>, n: number) =>
  Object.entries(r)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);

/** Anvil's own part of the year with the earlier part added in front. */
export function joinYear(own: { year: string; today: string; anvilSince: string; y: YearlyWrapped; rows: StoryDayRow[] }, e: EarlierYear): { y: YearlyWrapped; days: YearDays } {
  const { year, today, y } = own;
  const mine = shapeYearDays(year, own.rows, today);
  const all = shapeYearDays(year, [...e.rows.filter((r) => r.day < own.anvilSince), ...own.rows], today);
  const days: YearDays = {
    ...(e.daysKnown ? all : mine),
    // Weeks and streaks are Anvil's own count throughout.
    weeks: mine.weeks,
    months: e.monthsKnown ? all.months : mine.months,
    skillGains: add(mine.skillGains, e.skillGains),
    bossGains: add(mine.bossGains, e.bossGains),
  };
  const busiest = days.months.reduce((best, m, i) => (m.xp > days.months[best].xp ? i : best), 0);
  const total = (l: string) => l.endsWith(' total XP');
  const hasTotal = y.milestones.some(total);
  return {
    days,
    y: {
      ...y,
      xpGained: y.xpGained + e.xpGained,
      kcGained: Object.values(days.bossGains).reduce((a, b) => a + b, 0),
      ehpGained: y.ehpGained + e.ehpGained,
      ehbGained: y.ehbGained + e.ehbGained,
      newSlots: y.newSlots + e.newSlots,
      daysActive: days.activeDays.length,
      topSkills: top(days.skillGains, 3).map(([key, xp]) => ({ key, name: skillName(key), xp })),
      topBosses: top(days.bossGains, 5).map(([key, kc]) => ({ key, name: bossName(key), kc })),
      maxed: [...new Set([...e.maxed, ...y.maxed])],
      milestones: [...new Set([...y.milestones, ...e.milestones.filter((m) => !(hasTotal && total(m)))])],
      trackedSince: e.from > `${year}-01-07` ? e.from : null,
      // Unknown months could have been the biggest.
      busiestMonth: e.monthsKnown && days.months[busiest].xp > 0 ? { key: `${year}-${String(busiest + 1).padStart(2, '0')}`, xp: days.months[busiest].xp } : null,
      earlier: { anvilSince: own.anvilSince, daysKnown: e.daysKnown },
    },
  };
}
