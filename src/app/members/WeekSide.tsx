/* eslint-disable @next/next/no-img-element -- small game icons through our own proxy */
'use client';

import { useState } from 'react';
import type { ClanAnalytics } from '@/lib/memberProfile';
import type { RosterPlayer } from '@/lib/memberRoster';
import type { Happening, MemberWeek } from '@/lib/memberWeek';
import { Face } from './RankBadge';

const DAY = 86_400_000;
/** Weeks of the year the small chart has room for. The whole year is under "More about these numbers". */
const CHART_WEEKS = 18;
/** Names listed under "Show who". */
const LEAVERS = 60;

const box = 'rounded-[14px] border border-card-border bg-card-bg';
const link = 'inline-flex min-h-11 items-center font-semibold text-gold-light hover:underline sm:min-h-8';

function dayWords(at: string, today: string): string {
  const day = at.slice(0, 10);
  const ago = Math.round((Date.parse(today) - Date.parse(day)) / DAY);
  return ago <= 0 ? 'today' : ago === 1 ? 'yesterday' : `${ago} days ago`;
}

export default function WeekSide({
  happened,
  left,
  analytics,
  byName,
  week,
  onOpen,
  onLately,
  more,
  onMore,
}: {
  happened: Happening[];
  /** Names that left in the last month. Members only; null for anyone else. */
  left: string[] | null;
  analytics: ClanAnalytics;
  byName: Map<string, RosterPlayer>;
  week: MemberWeek;
  onOpen: (p: RosterPlayer) => void;
  onLately: () => void;
  more: boolean;
  onMore: () => void;
}) {
  const [who, setWho] = useState(false);
  const { activity, allTimeLeader } = analytics;
  const today = activity[activity.length - 1]?.day ?? '';
  const leader = allTimeLeader && allTimeLeader.ehp >= 1 ? allTimeLeader : null;
  const leaderRow = leader && byName.get(leader.rsn);
  return (
    <div className="grid min-w-0 content-start gap-4 md:max-xl:grid-cols-2">
      <section className={`${box} flex flex-col px-2 pb-2.5 pt-4`}>
        <h2 className="display px-2.5 pb-2 text-xl font-semibold">Just happened</h2>
        {happened.length === 0 ? (
          <p className="px-2.5 pb-2 text-sm text-text-muted">Drops, pets, 99s and titles changing hands show here as they come in.</p>
        ) : (
          <ol>
            {happened.map((h) => {
              const p = byName.get(h.rsn);
              const inner = (
                <>
                  {h.icon ? (
                    <span className="grid size-[42px] shrink-0 place-items-center rounded-lg bg-tile-bg">
                      <img src={h.icon} alt="" className="max-h-8 max-w-[34px] object-contain" />
                    </span>
                  ) : (
                    <Face name={h.rsn} src={p?.face} icon={p && week.metrics[week.acts[p.id]?.[0]?.[0]]?.icon} />
                  )}
                  <span className="min-w-0">
                    <b className="block truncate font-semibold">{h.rsn}</b>
                    <small className="block text-[13px] text-text-muted">
                      <span className="text-gold-light">{h.text}</span>, {dayWords(h.at, today)}
                    </small>
                  </span>
                </>
              );
              const row = 'flex min-h-[62px] w-full items-center gap-3 rounded-[9px] px-2.5 py-2 text-left';
              return (
                <li key={`${h.rsn}-${h.at}`}>
                  {p ? (
                    <button type="button" onClick={() => onOpen(p)} className={`${row} hover:bg-card-bg-hover`}>
                      {inner}
                    </button>
                  ) : (
                    <span className={row}>{inner}</span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <div className="mt-auto px-2.5 text-[13.5px] text-text-muted">
          <button type="button" onClick={onLately} className={link}>
            More in Lately
          </button>
          {left && left.length > 0 && (
            <p>
              {left.length.toLocaleString('en-US')} left in the last month.{' '}
              <button type="button" onClick={() => setWho((v) => !v)} aria-expanded={who} className={link}>
                {who ? 'Hide' : 'Show who'}
              </button>
              {who && <span className="block pb-1">{left.slice(0, LEAVERS).join(', ')}{left.length > LEAVERS ? ` and ${left.length - LEAVERS} more` : ''}.</span>}
            </p>
          )}
        </div>
      </section>

      <section className={`${box} px-[18px] py-4 text-sm`}>
        <SinceChart days={activity} />
        <p className="mt-3">
          <b className="display text-2xl font-semibold text-gold-light">{Math.round(analytics.totalEhp).toLocaleString('en-US')}</b> hours on everyone&apos;s accounts, all time
          {analytics.totalEhb >= 1 && (
            <>
              , and <b className="font-semibold">{Math.round(analytics.totalEhb).toLocaleString('en-US')}</b> on bosses
            </>
          )}
          .
        </p>
        {leader && (
          <p className="mt-1">
            Most hours of anyone:{' '}
            {leaderRow ? (
              <button type="button" onClick={() => onOpen(leaderRow)} className={link}>
                {leader.rsn}
              </button>
            ) : (
              <b className="font-semibold">{leader.rsn}</b>
            )}
            , {Math.round(leader.ehp).toLocaleString('en-US')} hours.
          </p>
        )}
        <button type="button" onClick={onMore} aria-expanded={more} aria-controls="clan-week" className={`${link} mt-1`}>
          {more ? 'Hide the numbers' : 'More about these numbers'}
        </button>
      </section>
    </div>
  );
}

/** The clan's last weeks, a square a day and a column a week, Monday first. */
function SinceChart({ days }: { days: { day: string; value: number }[] }) {
  if (days.length === 0) return null;
  const first = days.findIndex((d) => d.value > 0);
  // Whole weeks: today's column is filled up to today.
  const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const today = days[days.length - 1].day;
  let from = Math.max(0, days.length - ((CHART_WEEKS - 1) * 7 + weekday(today) + 1));
  if (first > from) from = Math.max(from, first - weekday(days[first].day));
  const shown = first === -1 ? [] : days.slice(from);
  const max = Math.max(...shown.map((d) => d.value), 1);
  const month = (day: string, style: 'short' | 'long') => new Date(`${day}T00:00:00Z`).toLocaleString('en-US', { month: style, timeZone: 'UTC' });
  const weeks = Array.from({ length: Math.ceil(shown.length / 7) }, (_, i) => shown[i * 7]);
  const starts = weeks.map((d, i) => (i === 0 || d.day.slice(0, 7) !== weeks[i - 1].day.slice(0, 7) ? i : -1)).filter((i) => i >= 0);
  return (
    <>
      <h2 className="display mb-2.5 text-xl font-semibold">{shown.length === 0 ? 'Clan activity' : shown.length < 35 ? 'Your first weeks' : `Since ${month(shown[0].day, 'long')}`}</h2>
      {shown.length === 0 ? (
        <p className="text-text-muted">History builds from the next hiscores check.</p>
      ) : (
        <>
          <div aria-hidden className="mb-1 flex text-xs text-text-muted">
            {starts.map((i, n) => {
              const cols = (starts[n + 1] ?? weeks.length) - i;
              return (
                <span key={i} className="shrink-0 whitespace-nowrap" style={{ width: cols * 15 }}>
                  {/* A month with a single column has no room for its name. */}
                  {cols > 1 ? month(weeks[i].day, 'short') : ''}
                </span>
              );
            })}
          </div>
          <div role="img" aria-label="Hours the clan played each day, brighter is more" className="grid auto-cols-[12px] grid-flow-col grid-rows-[repeat(7,12px)] gap-[3px]">
            {shown.map((d) => (
              <span
                key={d.day}
                title={`${d.day}: ${d.value.toFixed(1)} hours`}
                className={`rounded-[3px] ${d.value > 0 ? 'bg-gold' : 'bg-tile-border'}`}
                style={d.value > 0 ? { opacity: 0.25 + 0.75 * Math.sqrt(d.value / max) } : undefined}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}
