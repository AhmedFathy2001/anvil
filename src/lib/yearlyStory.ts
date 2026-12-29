// The yearly Wrapped story: loads what lib/yearlyStoryRules shapes into slides. Same gate as the
// year page (callers settle visibility first), same account-keyed inputs as lib/yearlyWrapped.

import { and, eq, gte, like, lt } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, memberDailyStats, memberMilestones } from '@/db/schema';
import { wikiImageUrl } from '@/lib/assetUrls';
import { earlierYear, type Earlier } from '@/lib/earlierYear';
import { joinYear } from '@/lib/earlierYearRules';
import { periodHours, rateTableFor } from '@/lib/efficiency';
import { getAccountProfile } from '@/lib/memberProfile';
import { bossHeroForStatKey, bossIconForStatKey, bossImageForStatKey, itemIconUrl, skillIconUrl } from '@/lib/tileIcons';
import {
  buildStory,
  shapeYearDays,
  topActivities,
  type Slide,
  type StoryIcons,
  type StoryInput,
} from '@/lib/yearlyStoryRules';
import { getYearlyWrapped } from '@/lib/yearlyWrapped';
import type { YearlyWrapped } from '@/lib/yearlyWrappedRules';

/** How the story finds pictures: skill icons off the wiki, boss drops as item sprites. */
export const STORY_ICONS: StoryIcons = {
  skill: (key) => skillIconUrl(key) ?? wikiImageUrl('Stats_icon.png'),
  boss: (key) => bossIconForStatKey(key),
  item: itemIconUrl,
  bossRender: (key) => bossImageForStatKey(key),
  bossHero: bossHeroForStatKey,
};

export interface YearStory {
  input: StoryInput;
  slides: Slide[];
}

export async function getYearStory(
  accountId: number,
  rsn: string,
  year: string,
  own: YearlyWrapped,
  clanName: string | null,
  before: Pick<Earlier, 'value'> & { firstDay: string | null },
): Promise<YearStory> {
  const [rows, nines, profile, acct] = await Promise.all([
    db
      .select({
        day: memberDailyStats.day,
        xpGained: memberDailyStats.xpGained,
        ehbMilliGained: memberDailyStats.ehbMilliGained,
        deltas: memberDailyStats.deltas,
      })
      .from(memberDailyStats)
      .where(and(eq(memberDailyStats.accountId, accountId), gte(memberDailyStats.day, `${year}-01-01`), lt(memberDailyStats.day, `${Number(year) + 1}-01-01`))),
    db
      .select({ metric: memberMilestones.metric, noticedAt: memberMilestones.noticedAt })
      .from(memberMilestones)
      .where(
        and(
          eq(memberMilestones.accountId, accountId),
          eq(memberMilestones.kind, 'level'),
          // A skill's 99, not combat level 126 (lib/combatLevel).
          eq(memberMilestones.threshold, 99),
          like(memberMilestones.noticedAt, `${year}%`),
        ),
      ),
    getAccountProfile(accountId).catch(() => null),
    db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { accountType: true } }),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const { y, days } =
    before.value && before.firstDay
      ? joinYear({ year, today, anvilSince: before.firstDay, y: own, rows }, before.value)
      : { y: own, days: shapeYearDays(year, rows, today) };
  const xpNow = new Map<string, number>((profile?.skills ?? []).map((s) => [s.key, s.xp]));
  const hours = periodHours(xpNow, days.skillGains, days.bossGains, rateTableFor(acct?.accountType));
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

  const input: StoryInput = {
    rsn,
    year,
    y,
    days,
    activities: topActivities(hours),
    bossHours: sum(hours.bosses),
    skillHours: sum(hours.skills),
    ninetyNines: [...(before.value?.ninetyNines ?? []), ...nines
      .filter((n): n is { metric: string; noticedAt: string } => !!n.metric && !!n.noticedAt)
      .map((n) => ({ skill: n.metric, day: n.noticedAt.slice(0, 10) }))]
      .sort((a, b) => a.day.localeCompare(b.day)),
    clanName,
  };
  return { input, slides: buildStory(input, STORY_ICONS) };
}

const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<{ y: YearlyWrapped; story: YearStory }> }>();

/**
 * The year and its story together, kept ten minutes per character: the page, its link card and a
 * saved slide each ask for the same thing, often seconds apart.
 */
export function yearWithStory(accountId: number, rsn: string, year: string, clanName: string | null): Promise<{ y: YearlyWrapped; story: YearStory }> {
  const key = `${accountId}:${year}:${rsn}:${clanName ?? ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = (async () => {
    const [own, before] = await Promise.all([getYearlyWrapped(accountId, rsn, year), earlierYear(accountId, rsn, year)]);
    // The earlier months may still be on their way: the next look asks again.
    if (!before.settled) cache.delete(key);
    const story = await getYearStory(accountId, rsn, year, own, clanName, before);
    return { y: story.input.y, story };
  })().catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return value;
}

/** Whether a character has any tracked day in the year: the banner and ribbon only point at a year with something in it. */
export async function hasYearData(accountId: number, year: string): Promise<boolean> {
  const rows = await db
    .select({ id: memberDailyStats.id })
    .from(memberDailyStats)
    .where(and(eq(memberDailyStats.accountId, accountId), gte(memberDailyStats.day, `${year}-01-01`), lt(memberDailyStats.day, `${Number(year) + 1}-01-01`)))
    .limit(1);
  return rows.length > 0;
}
