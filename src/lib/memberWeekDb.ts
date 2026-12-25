// The reads behind lib/memberWeek: the clan's daily rows for the week, its best weeks, and who came
// and went. The caller passes only the characters this viewer may be shown, so nothing about anyone
// else reaches the page's payload.

import { and, asc, between, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanRoster, memberDailyStats } from '@/db/schema';
import { BOSSES, EFFICIENCY_SCALE, SKILL_LABELS } from '@/lib/constants';
import { SKILLING_BOSSES, bossKillsPerHour, xpPerHourAt } from '@/lib/efficiency';
import {
  HOURS,
  dayGains,
  lastTaken,
  tally,
  type MemberWeek,
  type WeekMetric,
  type WeekRecord,
} from '@/lib/memberWeek';
import { periodStart } from '@/lib/recordsRules';
import { sceneForMetric } from '@/lib/scenes';
import { rosterClanSeat } from '@/lib/seatScope';
import { competitionIconUrl } from '@/lib/tileIcons';
import { ttlMemo } from '@/lib/ttlMemo';

const DAY = 86_400_000;
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Hours in one stored day, held to 24: a first sighting can book a whole account's history onto one. */
const cappedHours = sql<number>`LEAST(${memberDailyStats.ehpMilliGained} + ${memberDailyStats.ehbMilliGained}, ${24 * EFFICIENCY_SCALE})`;

const BOSS_LABEL = new Map(BOSSES.map((b) => [b.key, b.label]));

/** Units an hour, to weigh one thing against another. A boss without a rate still counts, slowly. */
function pace(metric: string, kind: 'skill' | 'boss'): number | null {
  if (kind === 'skill') return SKILL_LABELS[metric] ? (xpPerHourAt(metric, 99) ?? 100_000) : null;
  return BOSS_LABEL.has(metric) ? (bossKillsPerHour(metric) ?? 20) : null;
}

function metricOf(key: string): WeekMetric | null {
  if (key === HOURS) return { key, label: 'Hours', kind: 'hours', icon: null, art: null, perHour: null };
  const boss = BOSS_LABEL.get(key);
  const label = boss ?? SKILL_LABELS[key];
  if (!label) return null;
  const kind = boss ? ('boss' as const) : ('skill' as const);
  return {
    key,
    label,
    kind,
    icon: competitionIconUrl(kind, key),
    art: sceneForMetric(kind, key),
    perHour: boss && !SKILLING_BOSSES.has(key) ? bossKillsPerHour(key) : null,
  };
}

export async function memberWeek(
  seats: { id: number; accountId: number; rsn: string; isGuest: boolean }[],
  opts: {
    /** Guests compete for titles here ("members_count_guests"). */
    countGuests: boolean;
    /** The clan's best week in each skill and boss (lib/records getClanRecordHolders), hidden names out. */
    records: (WeekRecord & { metric: string })[];
    /** The clan's best week in hours, on the same terms. */
    hoursRecord: WeekRecord | null;
    now?: Date;
  },
): Promise<MemberWeek> {
  const now = opts.now ?? new Date();
  const thisWeek = Date.parse(periodStart('week', now));
  const seatOf = new Map(seats.map((s) => [s.accountId, s]));
  const read = (from: number) =>
    seats.length === 0
      ? Promise.resolve([])
      : db
          .select({ accountId: memberDailyStats.accountId, day: memberDailyStats.day, hours: cappedHours, deltas: memberDailyStats.deltas })
          .from(memberDailyStats)
          .where(and(between(memberDailyStats.day, dayKey(from), dayKey(from + 6 * DAY)), inArray(memberDailyStats.accountId, [...seatOf.keys()])))
          .orderBy(asc(memberDailyStats.day));

  let start = thisWeek;
  let raw = await read(start);
  // Early on a Monday nobody has a row yet: last week's result says more than an empty page.
  if (!raw.some((r) => Number(r.hours) > 0)) {
    start = thisWeek - 7 * DAY;
    raw = await read(start);
  }
  const over = start !== thisWeek;
  const rows = raw.map((r) => ({
    seat: seatOf.get(r.accountId)!.id,
    day: r.day,
    hours: Number(r.hours) / EFFICIENCY_SCALE,
    gains: dayGains(r.deltas, pace),
  }));

  const { hours, gains } = tally(rows);
  const metrics: MemberWeek['metrics'] = { [HOURS]: metricOf(HOURS)! };
  const acts: MemberWeek['acts'] = {};
  for (const [seat, g] of Object.entries(gains)) {
    const list = Object.entries(g).filter(([k]) => (metrics[k] ??= metricOf(k)!));
    if (!list.length) continue;
    const time = ([k, v]: [string, number]) => v / (pace(k, metrics[k].kind === 'boss' ? 'boss' : 'skill') ?? Infinity);
    acts[Number(seat)] = list.sort((a, b) => time(b) - time(a) || a[0].localeCompare(b[0]));
  }

  const competing = new Map(seats.filter((s) => opts.countGuests || !s.isGuest).map((s) => [s.id, s.rsn]));
  const record = ({ rsn, value, startedAt }: WeekRecord): WeekRecord => ({ rsn, value, startedAt });
  return {
    start: new Date(start).toISOString(),
    over,
    metrics,
    hours: Object.fromEntries(Object.entries(hours).map(([k, v]) => [k, Math.round(v * 100) / 100])),
    acts,
    records: {
      ...Object.fromEntries(opts.records.filter((r) => metrics[r.metric]).map((r) => [r.metric, record(r)])),
      ...(opts.hoursRecord ? { [HOURS]: record(opts.hoursRecord) } : {}),
    },
    taken: over ? null : lastTaken(rows.filter((r) => competing.has(r.seat)), competing),
  };
}

/**
 * The most hours one of the clan's current members put into a single week, over the last year. Not in
 * the records table, which keeps hours played and hours bossed apart. Kept a few minutes: it reads a
 * year of the clan's days and moves once a week at most.
 */
export function clanHoursRecord(clanId: number): Promise<WeekRecord | null> {
  return ttlMemo(`clan-hours-record:${clanId}`, async () => {
    const since = periodStart('week', new Date(Date.now() - 365 * DAY)).slice(0, 10);
    const week = sql<string>`to_char(date_trunc('week', ${memberDailyStats.day}::date), 'YYYY-MM-DD')`;
    const total = sql<number>`SUM(${cappedHours})`;
    const [top] = await db
      .select({ rsn: clanRoster.rsn, week, total })
      .from(memberDailyStats)
      .innerJoin(clanRoster, eq(clanRoster.accountId, memberDailyStats.accountId))
      .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt), gte(memberDailyStats.day, since)))
      .groupBy(clanRoster.rsn, week)
      .orderBy(desc(total))
      .limit(1);
    return top && Number(top.total) > 0 ? { rsn: top.rsn, value: Number(top.total) / EFFICIENCY_SCALE, startedAt: `${top.week}T00:00:00.000Z` } : null;
  }, 10 * 60_000);
}

/** Who joined and who left in the last 30 days, newest first, by where they stand now. */
export async function monthOfMoves(clanId: number, now = Date.now()): Promise<{ joined: number[]; left: string[] }> {
  const rows = await db
    .select({ seat: clanRoster.id, rsn: clanRoster.rsn, type: clanAuditLog.eventType, leftAt: clanRoster.leftAt })
    .from(clanAuditLog)
    .innerJoin(clanRoster, eq(clanAuditLog.clanMemberId, clanRoster.id))
    .where(
      and(
        eq(clanRoster.clanId, clanId),
        rosterClanSeat(),
        isNotNull(clanRoster.rsn),
        inArray(clanAuditLog.eventType, ['joined', 'left']),
        gte(clanAuditLog.occurredAt, dayKey(now - 30 * DAY)),
      ),
    )
    .orderBy(desc(clanAuditLog.occurredAt));
  const pick = (type: string, gone: boolean) => rows.filter((r) => r.type === type && (r.leftAt != null) === gone);
  return {
    joined: [...new Set(pick('joined', false).map((r) => r.seat))],
    left: [...new Set(pick('left', true).map((r) => r.rsn))],
  };
}
