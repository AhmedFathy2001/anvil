'use client';

import MotionImg from '@/components/MotionImg';
import { useEffect, useRef, useState } from 'react';
import { eventTimeState, formatExactTime, type EventPhase } from '@/lib/eventTime';
import ClanCrest from '@/components/ClanCrest';
import { useRouter } from 'next/navigation';
import { ordinal } from '@/lib/yourTeam';
import type { Scene } from '@/lib/scenes';
import FinalHourCountdown, { FINAL_HOUR_MS, FINAL_HOUR_GO_MS } from '@/components/FinalHourCountdown';

interface Props {
  name: string;
  /** Already resolved: the event's icon, else the host clan's logo, else null (crest). */
  iconUrl?: string | null;
  bannerUrl?: string | null;
  /** Vertical focus of the banner, 0–100 (null = centre). */
  bannerPosition?: number | null;
  /** Names the crest when there's no picture at all. */
  hostName?: string;
  /** A creator space's event: "Hosted by <creator>" under the title. Null/absent for a clan's. */
  hostedBy?: string | null;
  /** The board's organizer (lib/boardOwner), when one is named. */
  organizedBy?: string | null;
  shapeBadge: string;
  pointsOnBoard: number | null;
  teamsCount: number;
  prizePool: number;
  prizeBreakdown: string | null;
  startDate?: string | null;
  endDate?: string | null;
  forceEndedAt?: string | null;
  // Prize per placement (gp by place, index 0 = 1st), shown as the reward breakdown. Empty = not set.
  placementPrizes: number[];
  /** The board needs a starting shot — the final-hour countdown walks through the steps. */
  startProof?: boolean;
  /** A players board: every entry is one person, so the count says players. */
  solo?: boolean;
  /**
   * The start time came but the board can't start (no teams, a draft still running): the cron keeps
   * pushing startDate two minutes ahead (lib/eventLifecycle START_HOLD_MS), so a countdown would
   * reset forever and read as "going live" again and again. Held, the hero says so instead.
   */
  startHeld?: boolean;
  /** Game art behind the header when there is no banner (lib/scenes): the board's own boss. */
  scene?: Scene | null;
}

function countParts(ms: number) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(totalSec / 86_400),
    hours: Math.floor((totalSec % 86_400) / 3_600),
    mins: Math.floor((totalSec % 3_600) / 60),
    secs: totalSec % 60,
  };
}

// Compact gp for the prize chips: 275,000,000 → "275M", 1,200,000,000 → "1.2B".
function compactGp(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n % 1e9 === 0 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}


const STATUS: Record<EventPhase, { label: string; text: string }> = {
  active: { label: 'Live', text: 'text-accent-green-light' },
  upcoming: { label: 'Upcoming', text: 'text-blue-400' },
  ended: { label: 'Ended', text: 'text-text-muted' },
  'force-ended': { label: 'Ended', text: 'text-text-muted' },
  none: { label: 'Draft', text: 'text-text-muted' },
};

// The event page's header, kept to one slim row so the board starts high: name and what it is on the
// left, the prize and the clock on the right. A host's banner sits whole beside them.
export default function EventHero({
  name,
  iconUrl = null,
  bannerUrl = null,
  bannerPosition = null,
  hostName,
  hostedBy,
  organizedBy,
  shapeBadge,
  pointsOnBoard,
  teamsCount,
  prizePool,
  prizeBreakdown,
  startDate,
  endDate,
  forceEndedAt,
  placementPrizes,
  startHeld = false,
  startProof = false,
  solo = false,
  scene = null,
}: Props) {
  // Client-only clock — null until mounted so SSR and first render agree (no hydration mismatch).
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  // `?finalHour=<seconds>` previews the final-hour takeover on any event, counting down from that
  // many seconds — for hosts checking how their banner and name read before the real thing.
  // Read once on the client; the server render has no clock, so nothing it shows depends on this.
  const [previewStart] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const secs = Number(new URLSearchParams(window.location.search).get('finalHour'));
    return secs > 0 && secs <= 3600 ? Date.now() + secs * 1000 : null;
  });

  const state = now === null ? null : eventTimeState({ startDate, endDate, forceEndedAt, now });
  const router = useRouter();
  const realStart = startDate ? new Date(startDate).getTime() : null;
  const fhTarget = previewStart ?? (forceEndedAt ? null : realStart);
  const fhLeft = now === null || fhTarget === null ? null : fhTarget - now;
  const finalHour = (previewStart !== null || !startHeld) && fhLeft !== null && fhLeft <= FINAL_HOUR_MS && fhLeft > -FINAL_HOUR_GO_MS;

  // When the real start passes, the server has just drawn the starting spot — re-fetch the page so
  // the starting-shot card shows up without a manual reload.
  const pastGo = fhLeft !== null && fhLeft <= -FINAL_HOUR_GO_MS;
  const refreshed = useRef(false);
  useEffect(() => {
    if (pastGo && previewStart === null && realStart !== null && Date.now() - realStart < 60_000 && !refreshed.current) {
      refreshed.current = true;
      router.refresh();
    }
  }, [pastGo, previewStart, realStart, router]);
  // Started with no end date is RUNNING (lib/eventStage: only force-end finishes it), not a draft.
  const openEnded = state?.phase === 'none' && realStart !== null && now !== null && realStart <= now;
  const phase: EventPhase = openEnded ? 'active' : (state?.phase ?? 'none');
  const status = STATUS[phase];
  const hasPrize = prizePool > 0;
  const prizes = placementPrizes.filter((p) => p > 0);

  if (finalHour && now !== null && fhTarget !== null) {
    return (
      <FinalHourCountdown
        name={name}
        iconUrl={iconUrl}
        bannerUrl={bannerUrl}
        bannerPosition={bannerPosition}
        hostName={hostName}
        prizePool={prizePool}
        teamsCount={teamsCount}
        startProof={startProof}
        target={fhTarget}
        now={now}
      />
    );
  }

  // One sentence under the name: what kind of board, how big, how many are in.
  const facts = [
    shapeBadge,
    // A territory war scores by the hour, so its board holds no points to count.
    pointsOnBoard ? `${pointsOnBoard.toLocaleString()} points on the board` : null,
    solo
      ? `${teamsCount.toLocaleString()} player${teamsCount !== 1 ? 's' : ''}, each on their own`
      : `${teamsCount} team${teamsCount !== 1 ? 's' : ''}`,
  ].filter(Boolean).join(', ');
  const by = [hostedBy ? `Hosted by ${hostedBy}` : null, organizedBy ? `${hostedBy ? 'organized' : 'Organized'} by ${organizedBy}` : null].filter(Boolean).join(', ');

  return (
    <header className={`relative mb-3 overflow-hidden rounded-xl border border-card-border bg-card-bg ${bannerUrl ? 'lg:flex lg:items-stretch' : ''}`}>
      {bannerUrl ? (
        // The host's banner, whole: always 3:1 and never height-capped (a cap cut off what the admin's
        // preview showed). Beside the title on wide screens, above it on narrow ones. Off-shape
        // uploads crop around the admin's chosen focus.
        <div className="relative aspect-[3/1] w-full shrink-0 self-center overflow-hidden lg:w-[52%]">
          <MotionImg src={bannerUrl} className="h-full w-full object-cover" style={{ objectPosition: `50% ${bannerPosition ?? 50}%` }} />
        </div>
      ) : scene ? (
        // The board's own boss, standing between the title and the clock; there only when there is room.
        // eslint-disable-next-line @next/next/no-img-element -- cached game art (lib/assetUrls), decorative
        <img src={scene.url} alt="" aria-hidden className="pointer-events-none absolute right-[26%] top-1/2 hidden h-[170%] w-auto -translate-y-[38%] object-contain opacity-45 xl:block" />
      ) : null}

      <div className={`relative flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3.5 sm:px-6 ${bannerUrl ? 'lg:content-center' : 'lg:min-h-[116px]'}`}>
        <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3.5">
          <ClanCrest name={hostName || name} logoUrl={iconUrl} size={56} rounded="rounded-xl" className="shrink-0 text-xl ring-2 ring-gold" />
          <div className="min-w-0">
            <h1 className="display break-words text-[26px] font-semibold leading-tight text-foreground sm:text-[32px]">{name}</h1>
            <p className="mt-0.5 text-sm text-foreground/80">
              {/* The status comes from the client clock: until it is known nothing is claimed. */}
              {now !== null && <span className={`font-semibold ${startHeld ? 'text-amber-300' : status.text}`}>{startHeld ? 'Waiting to start' : status.label}. </span>}
              {facts}
            </p>
            {by && <p className="text-sm text-text-muted">{by}</p>}
          </div>
        </div>
        <div className={`flex flex-wrap items-start gap-x-8 gap-y-2 max-sm:w-full max-sm:justify-between ${bannerUrl ? '' : 'sm:text-right'}`}>
          {hasPrize && (
            <div className="min-w-0 sm:max-w-[17rem]">
              <div className="display text-2xl font-semibold leading-none text-gold-light tabular-nums" title={`${prizePool.toLocaleString()} gp`}>{compactGp(prizePool)} gp</div>
              {/* What each place takes; the rest is on hover and in the payouts. */}
              <div className="mt-1.5 text-[13px] text-foreground/80" title={prizeBreakdown ?? undefined}>
                {prizes.length > 0
                  ? prizes.slice(0, 3).map((amt, i) => `${ordinal(i + 1)} ${compactGp(amt)}`).join(', ') + (prizes.length > 3 ? ` and ${prizes.length - 3} more` : '')
                  : prizeBreakdown ?? 'prize pool'}
              </div>
            </div>
          )}
          {startHeld ? (
            <div className="sm:max-w-[13rem]">
              <div className="display text-2xl font-semibold leading-none text-amber-300">On hold</div>
              <p className="mt-1.5 text-[13px] text-foreground/80">
                {teamsCount === 0 ? 'It starts as soon as the host sets up the teams.' : 'It starts as soon as the host finishes the draft.'}
              </p>
            </div>
          ) : (
            <Clock now={now} phase={phase} target={openEnded ? null : (state?.target ?? null)} startedAt={openEnded ? realStart : null} />
          )}
        </div>
      </div>
    </header>
  );
}

/** The clock at the right of the header: one large figure, and what it counts to under it. */
function Clock({ now, phase, target, startedAt }: { now: number | null; phase: EventPhase; target: number | null; startedAt: number | null }) {
  let big: string;
  let small: string | null = null;
  if (startedAt !== null) {
    big = 'No end date';
    small = `Started ${formatExactTime(startedAt)}`;
  } else if (phase === 'ended' || phase === 'force-ended') {
    big = 'Finished';
    small = target !== null ? formatExactTime(target) : null;
  } else if (now === null || target === null || target <= now) {
    // Before mount, unscheduled, or a target that just passed (the next tick works out the phase).
    big = target !== null ? formatExactTime(target) : now === null ? '\u00a0' : 'No date yet';
  } else {
    const { days, hours, mins, secs } = countParts(target - now);
    const two = (n: number) => String(n).padStart(2, '0');
    // Days down to minutes, and seconds only inside the last day.
    big = days > 0 ? `${days}d ${two(hours)}h ${two(mins)}m` : `${two(hours)}h ${two(mins)}m ${two(secs)}s`;
    small = `${phase === 'upcoming' ? 'until it starts' : 'left, ends'} ${formatExactTime(target)}`.replace('starts ', 'starts, ');
  }
  return (
    <div className="min-w-0">
      <div className="display whitespace-nowrap text-2xl font-semibold leading-none tabular-nums text-foreground">{big}</div>
      {small && <div className="mt-1.5 text-[13px] text-foreground/80">{small}</div>}
    </div>
  );
}
