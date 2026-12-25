'use client';

import { ActivityHeatmap } from '@/components/stats/Charts';
import type { ClanAnalytics, RosterEvent } from '@/lib/memberProfile';
import ClanLink from '@/components/ClanLink';
import SupporterName from '@/components/SupporterName';
import type { SupporterLook } from '@/lib/supporterStyle';

// What the week strip opens to: the week's numbers and who made them, the roster's comings and goings,
// and the year. All of it comes off the same daily rows the profiles use, with no query per member.

const EVENT_COPY: Record<string, { verb: string; tone: string }> = {
  joined: { verb: 'joined', tone: 'text-accent-green-light' },
  returned: { verb: 'came back', tone: 'text-accent-green-light' },
  left: { verb: 'left', tone: 'text-text-muted' },
  rank_changed: { verb: 'rank changed', tone: 'text-gold' },
  renamed: { verb: 'renamed', tone: 'text-gold' },
};

/** Timeline dot colour per event — arrivals read as good news, admin changes as neutral gold. */
const EVENT_DOT: Record<string, string> = {
  joined: 'bg-accent-green-light',
  returned: 'bg-accent-green-light',
  rank_changed: 'bg-gold',
  renamed: 'bg-gold',
  left: 'bg-card-border',
};

function relativeDay(iso: string): string {
  const then = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`).getTime();
  if (Number.isNaN(then)) return '';
  const days = Math.floor((Date.now() - then) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export default function ClanPulse({
  analytics,
  rosterLog,
  tracked,
  supporterLooks = {},
  heat = 0,
  children,
}: {
  analytics: ClanAnalytics;
  rosterLog: RosterEvent[];
  /** Players on the roster, guests included, a player's characters counted once. */
  tracked: number;
  /** Supporter look (tier and colours) by roster name; only supporters appear. */
  supporterLooks?: Record<string, SupporterLook>;
  /** Percent of members on a weekly activity streak (lib/activityStreaks). */
  heat?: number;
  /** Under the year: where the numbers come from. */
  children?: React.ReactNode;
}) {
  const { totalEhp, totalEhb, activity, topWeek, activeThisWeek, activeToday, allTimeLeader } = analytics;
  const best = Math.max(...topWeek.map((t) => t.hours), 0.01);
  const numbers: [string, string][] = [
    [tracked.toLocaleString('en-US'), tracked === 1 ? 'player tracked' : 'players tracked'],
    [activeThisWeek.toLocaleString('en-US'), 'active in the last 7 days'],
    ...(activeToday > 0 ? [[activeToday.toLocaleString('en-US'), 'playing today'] as [string, string]] : []),
    ...(heat > 0 ? [[`${heat}%`, 'of members on a weekly streak'] as [string, string]] : []),
    [Math.round(totalEhp).toLocaleString('en-US'), 'clan hours played'],
    [Math.round(totalEhb).toLocaleString('en-US'), 'clan hours bossed'],
  ];

  return (
    <div className="grid gap-x-7 gap-y-6 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1 text-sm">
          {numbers.map(([n, label]) => (
            <div key={label} className="contents">
              <dt className="display text-lg font-semibold leading-snug text-gold-light tabular-nums">{n}</dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
        {allTimeLeader && allTimeLeader.ehp >= 1 && (
          <p className="text-sm text-text-muted">
            Most hours played of all time:{' '}
            <ClanLink href={`/members/${encodeURIComponent(allTimeLeader.rsn)}`} className="text-gold hover:underline">
              {allTimeLeader.rsn}
            </ClanLink>
            , {Math.round(allTimeLeader.ehp).toLocaleString('en-US')}.
          </p>
        )}

        <div>
          <h3 className="mb-2 text-sm font-semibold">Roster changes</h3>
          {rosterLog.length === 0 ? (
            <p className="text-sm text-text-muted">No joins or leaves recorded yet.</p>
          ) : (
            <ol className="relative max-h-72 overflow-y-auto pl-4 pr-1">
              <span className="absolute bottom-1.5 left-[3px] top-1.5 w-px bg-card-border" aria-hidden />
              {rosterLog.map((e, i) => {
                const copy = EVENT_COPY[e.type] ?? { verb: e.type, tone: 'text-text-muted' };
                return (
                  <li key={`${e.at}-${e.rsn}-${i}`} className="relative pb-3 pl-3 text-sm">
                    <span
                      className={`absolute -left-[16px] top-[7px] h-[7px] w-[7px] rounded-full border-2 border-card-bg ${EVENT_DOT[e.type] ?? 'bg-card-border'}`}
                      aria-hidden
                    />
                    <span className="float-right pl-2 text-[12px] tabular-nums text-text-muted">{relativeDay(e.at)}</span>
                    <ClanLink href={`/members/${encodeURIComponent(e.rsn)}`} className="text-gold hover:underline">
                      {e.rsn}
                    </ClanLink>{' '}
                    <span className={copy.tone}>{copy.verb}</span>
                    {e.detail && <span className="text-text-muted">, {e.detail}</span>}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>

      <div className="min-w-0 space-y-6">
        {topWeek.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold">Most hours in the last 7 days</h3>
            <ol className="grid gap-x-7 sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-4">
              {topWeek.map((t, i) => (
                <li key={t.rsn}>
                  <ClanLink
                    href={`/members/${encodeURIComponent(t.rsn)}`}
                    className="grid min-h-9 grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,6rem)_3.5rem] items-center gap-3 text-sm hover:text-gold max-sm:min-h-11"
                  >
                    <span className={`tabular-nums ${i < 3 ? 'font-semibold text-gold' : 'text-text-muted'}`}>{i + 1}</span>
                    <SupporterName name={t.rsn} tier={supporterLooks[t.rsn]?.tier} style={supporterLooks[t.rsn]?.style} tenure={supporterLooks[t.rsn]?.tenure} className="truncate" plain />
                    <span className="h-1.5 overflow-hidden rounded-sm bg-tile-bg" aria-hidden>
                      <span className="block h-full bg-gold" style={{ width: `${Math.max(4, (t.hours / best) * 100)}%` }} />
                    </span>
                    <span className="text-right tabular-nums text-text-muted">{t.hours.toFixed(1)}h</span>
                  </ClanLink>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div>
          <h3 className="mb-2 text-sm font-semibold">Clan activity, last 12 months</h3>
          {activity.some((a) => a.value > 0) ? (
            // 53 weeks share the width, down to a size that still reads; a phone scrolls them in their own box.
            <div className="overflow-x-auto overflow-y-hidden">
              <div className="min-w-[600px]">
                <ActivityHeatmap fluid days={activity} ariaLabel="Clan-wide efficient hours gained per day over the last 12 months" />
              </div>
            </div>
          ) : (
            <p className="text-sm text-text-muted">Nothing recorded yet. History builds from the next hiscores check.</p>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
