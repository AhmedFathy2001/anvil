import { runningParts, runningTotal } from '@/lib/runningCount';
import { linkCharacterHref } from '@/lib/clanScopedPaths';
import { enteredWord, scoredOfEntered } from '@/lib/weeklyCountWords';
import MotionImg from '@/components/MotionImg';

import CompetitionRow, { CompetitionRowList } from '@/components/events/CompetitionRow';
import { boardRow, countRows, rowWhen, sectionRows, weeklyRow, youreInNote, type BoardViewer, type WeeklyViewer } from '@/lib/competitionRows';
import { hubKind } from '@/lib/hubKinds';
import { totalDays } from '@/lib/competitionInsights';
import type { HubKind } from '@/lib/eventsHub';
import type { HomeClanEvent, HomeEvent, HomeView, HomeWeekly, HomeYou } from '@/lib/homeView';
import LocalTime from '@/components/LocalTime';
import AnvilMark from '@/components/AnvilMark';
import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import { BoostedBadge, boostedClanNameStyle } from '@/components/ClanBoost';
import { boostNameClass, boostPerks } from '@/lib/clanBoostRules';
import { displayImageUrl } from '@/lib/displayImageServer';

/**
 * The home page, in the pieces it's made of.
 *
 * Server components throughout — nothing here needs state, and the one thing that would (a live
 * countdown) already exists as EventTimer. What each piece is FOR:
 *
 *   hero      — the clan, in numbers, including how much it did this week
 *   you       — where the viewer stands in everything running at once
 *   live      — the two things worth opening today, or (when nothing is) what's next and what ended
 *   what's on — one card per competition you can still enter (live first, then scheduled)
 *   finished  — every recent result as a LINE, not a card: a finished competition is a name, a
 *               winner and a date, and eight of them shouldn't outweigh the one you can enter
 *   clan week — the sweep's own daily rollup, so the page says what the clan actually did
 */

const short = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n));

const weekday = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });

/** The UTC day key `i` days into a competition — the sparkline's bars are aligned to its day range. */
const dayAt = (startIso: string, i: number) =>
  new Date(Date.parse(startIso) + i * 86_400_000).toISOString().slice(0, 10);

const dateShort = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Home draws the same card as the hub, so it speaks the hub's vocabulary of kinds. */
const WEEK_KIND: Record<string, HubKind> = { skill: 'sotw', boss: 'botw', efficiency: 'eff' };

function unitFor(w: HomeWeekly): string {
  if (w.hunt) return w.huntPoints ? 'points' : 'drops';
  return w.type === 'skill' ? 'XP' : w.type === 'boss' ? 'KC' : 'h';
}

function weeklyValue(w: HomeWeekly, value: number): string {
  if (w.hunt) return `${value.toLocaleString()} ${w.huntPoints ? (value === 1 ? 'point' : 'points') : value === 1 ? 'drop' : 'drops'}`;
  if (w.type === 'efficiency') return `${(value / 1000).toFixed(1)}h`;
  return `${short(value)} ${unitFor(w)}`;
}

/* ---------------------------------------------------------------- hero ---- */

/** `boostLevel`: the clan's boost level in force (lib/clanBoosts): the badge, the name's gradient, and whether an animated banner plays. */
export function Hero({ view, boostLevel = 0, boostNameStyle }: { view: HomeView; boostLevel?: number; boostNameStyle?: import('@/lib/clanBoostRules').ClanBoostNameStyle | null }) {
  const boost = boostPerks(boostLevel);
  const { clanWeek, live } = view;
  const liveCount = { events: view.liveEventCount, competitions: view.weeklies.filter((w) => w.status === 'active').length };
  const stats = [
    { k: 'Members', v: view.memberCount.toLocaleString(), sub: 'in the clan right now' },
    {
      // Events AND weekly competitions, the same way every count on the site says it (lib/runningCount).
      k: 'Live now',
      v: String(runningTotal(liveCount)),
      sub: runningTotal(liveCount) > 0 ? runningParts(liveCount) : 'nothing running',
      cls: runningTotal(liveCount) > 0 ? 'text-gold-light' : '',
    },
    {
      k: 'This week',
      v: live.weekly ? live.weekly.metricLabel : 'Between weeks',
      sub: live.weekly ? enteredWord(live.weekly.entrants) : live.next ? `next one starts ${dateShort(live.next.startDate)}` : 'nothing scheduled',
      small: true,
    },
    {
      k: 'Clan XP this week',
      v: short(clanWeek.total),
      sub: clanWeek.deltaPct === null ? 'first tracked week' : `${clanWeek.deltaPct >= 0 ? '▲' : '▼'} ${Math.abs(clanWeek.deltaPct)}% on last week`,
      cls: 'text-accent-green-light',
      rule: true,
    },
    { k: 'Competitions run', v: String(view.competitionsRun), sub: 'every one of them below' },
  ];

  return (
    // THE SAME GROUND AS THE APEX. A clan's page and the platform's page were visibly two products
    // — one wearing a hammered ground, forge heat and a cut serif, the other a flat panel and a bold
    // grotesk — and a person crossing between them several times an hour saw the seam every time.
    <section className="forge-ground forge-heat relative mb-4 overflow-hidden rounded-2xl border border-gold/25 bg-card-bg">
      {/* The clan's own banner across the top, in the same always-3:1 frame as its public page and
          an event's header, so what the admin previewed is what shows. A plain <img>, so an
          animated banner stays animated. */}
      {view.bannerUrl && (
        <div className="relative aspect-[3/1] w-full overflow-hidden border-b border-gold/20">
          <MotionImg
            src={view.bannerUrl}
            className="h-full w-full object-cover"
            style={{ objectPosition: `50% ${view.bannerPosition ?? 50}%` }}
            // An animated banner plays from boost Level 2; below that its still frame.
            still={!boost.animatedBanner}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-card-bg/80 via-transparent to-transparent" />
        </div>
      )}
      <AnvilMark
        size={300}
        className={`pointer-events-none absolute -right-10 hidden text-gold/[0.045] sm:block ${view.bannerUrl ? 'bottom-[-40px]' : '-top-10'}`}
      />
      <div className="relative p-7 sm:p-8">
        {view.logoUrl && (
          <ClanCrest
            name={view.clanName}
            logoUrl={view.logoUrl}
            size={64}
            rounded="rounded-2xl"
            className={`mb-4 border-2 border-card-bg shadow-lg shadow-black/30 ${view.bannerUrl ? '-mt-16 sm:-mt-20' : ''}`}
          />
        )}
        <span className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-gold-dark">
          OSRS clan events
          {boost.badge && <span className="normal-case tracking-normal"><BoostedBadge level={boostLevel} /></span>}
        </span>
        <h1
          className={`display display-lg mt-2 text-[clamp(2.2rem,5vw,3.4rem)] font-semibold leading-[1.03] ${
            boost.gradientName ? boostNameClass(boostLevel) : 'bg-gradient-to-b from-[#ffe9a8] via-[#f2c14e] to-[#c8962c] bg-clip-text text-transparent'
          }`}
          style={boostedClanNameStyle(boostLevel, boostNameStyle)}
        >
          {view.clanName}
        </h1>
        <p className="mt-3 max-w-[54ch] text-sm text-text-muted">
          Bingos, the ladder, Skill and Boss of the Week — and every result the clan has ever put up.
        </p>

        <div className="mt-6 flex flex-wrap gap-x-7 gap-y-5">
          {stats.map((s) => (
            <div key={s.k} className={s.rule ? 'border-l border-card-border pl-7' : ''}>
              <div className="text-[10px] font-bold uppercase tracking-widest text-text-muted">{s.k}</div>
              <div className={`mt-1.5 font-mono font-bold leading-none tabular-nums ${s.small ? 'text-lg' : 'text-3xl'} ${s.cls ?? ''}`}>
                {s.v}
              </div>
              <div className="mt-1.5 text-[11.5px] text-text-muted">{s.sub}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- you ---- */

/**
 * The viewer's own week — or, when there isn't one, an honest account of why.
 *
 * THREE states, not two. Signing in makes you a user of the platform; it does not put you on any
 * clan's roster, and with one deployment serving every clan, "signed in but not a member here" is
 * the normal state of anyone looking at a clan that isn't theirs. Rendering that as "Sign in with
 * Discord" tells someone who is already signed in to sign in again, and hides the real reason there
 * is nothing to show.
 */
export function YouStrip({
  you,
  signedIn,
  discordInvite,
  returnTo,
}: {
  you: HomeYou | null;
  signedIn: boolean;
  discordInvite: string | null;
  /** The clan's own address (`/c/<slug>`), so signing in brings the person back here. */
  returnTo?: string;
}) {
  if (!you) {
    // Signed in, but nothing of theirs on this roster. Membership is granted — by the in-game roster
    // sync, by an admin, or by an approved guest application — so the useful next step is to link an
    // account, not to sign in again.
    const prompt = signedIn
      ? {
          title: "You're signed in, but not on this clan's roster",
          sub: 'Link a RuneScape account, or ask a mod to add you as a guest',
          href: linkCharacterHref('', returnTo, 'clan'),
          cta: 'Link an account',
        }
      : {
          title: 'Sign in to see your week',
          sub: 'Your rank in everything running, and your own gains',
          href: returnTo ? `/login?return=${encodeURIComponent(returnTo)}` : '/login',
          cta: 'Sign in with Discord',
        };
    return (
      <div className="mb-7 grid grid-cols-1 items-center gap-4 rounded-xl border border-gold/25 bg-gradient-to-r from-gold/10 to-card-bg p-3.5 sm:grid-cols-[1fr_auto]">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-lg border border-card-border bg-brown-dark/60 text-base">👤</span>
          <div>
            <div className="font-bold">{prompt.title}</div>
            <div className="text-xs text-text-muted">{prompt.sub}</div>
          </div>
        </div>
        <ClanLink
          href={prompt.href}
          className="justify-self-start rounded-lg border border-gold/35 bg-gold/15 px-4 py-2 text-xs font-bold text-gold-light transition-colors hover:bg-gold/25 sm:justify-self-end"
        >
          {prompt.cta}
        </ClanLink>
      </div>
    );
  }

  const pills = [
    you.weekly && {
      key: 'weekly',
      icon: you.weekly.iconUrl,
      emoji: null,
      label: you.weekly.label,
      value: `#${you.weekly.rank}`,
      sub: `of ${you.weekly.total}`,
    },
    you.ladder && {
      key: 'ladder',
      icon: null,
      emoji: '🪜',
      label: 'Ladder',
      value: `#${you.ladder.rank}`,
      sub: `of ${you.ladder.total}`,
    },
    you.xpThisWeek > 0 && {
      key: 'xp',
      icon: null,
      emoji: '📈',
      label: 'Your XP',
      value: short(you.xpThisWeek),
      sub: 'this week',
    },
    you.milestones > 0 && {
      key: 'ms',
      icon: null,
      emoji: '🏅',
      label: 'Milestones',
      value: String(you.milestones),
      sub: 'this week',
    },
  ].filter(Boolean) as { key: string; icon: string | null; emoji: string | null; label: string; value: string; sub: string }[];

  return (
    <div className="mb-7 grid grid-cols-1 items-center gap-4 rounded-xl border border-accent-green/25 bg-gradient-to-r from-accent-green/15 via-card-bg to-card-bg p-3.5 lg:grid-cols-[auto_1fr_auto]">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-lg border border-card-border bg-brown-dark/60 text-base">🔥</span>
        <div className="min-w-0">
          <div className="truncate font-bold">{you.rsn}</div>
          <div className="text-xs text-text-muted">
            {you.activeDays > 0 ? `${you.activeDays} of ${you.daysElapsed} days active this week` : 'nothing tracked this week yet'}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {pills.length === 0 ? (
          <span className="text-xs text-text-muted">Nothing scored yet — get on a board and this fills in.</span>
        ) : (
          pills.map((p) => (
            <span
              key={p.key}
              className="inline-flex items-center gap-2 rounded-full border border-card-border bg-brown-dark/50 px-3 py-1.5 text-xs text-text-muted"
            >
              {p.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.icon} alt="" className="h-4 w-4 object-contain" />
              ) : (
                <span aria-hidden>{p.emoji}</span>
              )}
              {p.label} <b className="font-mono font-bold text-foreground">{p.value}</b>
              <span className="text-text-muted/70">{p.sub}</span>
            </span>
          ))
        )}
      </div>

      <ClanLink
        href="/profile"
        title="Your characters, teams and settings"
        className="justify-self-start whitespace-nowrap rounded-lg border border-gold/35 bg-gold/15 px-4 py-2 text-xs font-bold text-gold-light transition-colors hover:bg-gold/25 lg:justify-self-end"
      >
        Your profile →
      </ClanLink>
      {discordInvite === null && null}
    </div>
  );
}

/* ------------------------------------------------------------ live now ---- */

export function LiveNow({ view }: { view: HomeView }) {
  const { weekly, event, next, justFinished } = view.live;
  const anythingLive = !!weekly || !!event;

  return (
    <>
      <SectionHead
        title={anythingLive ? 'Happening now' : 'Nothing live right now'}
        note={anythingLive ? 'the things worth opening today' : 'what is next, and what just finished'}
      />
      {/* Two columns only when there are two things. A fixed pair of tracks left a single live
          event sitting in half a row with the other half blank, which reads as something failing to
          load rather than as a clan with one thing on. */}
      <div className={`mb-9 grid grid-cols-1 gap-3.5 ${weekly && event ? 'lg:grid-cols-2' : ''}`}>
        {weekly && <WeeklyLiveCard w={weekly} />}
        {event && <EventLiveCard e={event} />}
        {!anythingLive && next && <NextUpCard w={next} members={view.memberCount} />}
        {!anythingLive && justFinished && <JustFinishedCard w={justFinished} />}
        {!anythingLive && !next && !justFinished && (
          <div className="rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted lg:col-span-2">
            No events or competitions yet — an admin can start one from the Admin tab.
          </div>
        )}
      </div>
    </>
  );
}

/** The clan's own events (a mass, a hangout) coming up — they aren't competitions, so they get a row of their own. */
export function ClanEvents({ view }: { view: HomeView }) {
  const list = view.clanEvents ?? [];
  if (list.length === 0) return null;
  return (
    <>
      <SectionHead title="Clan events" note="masses, hangouts and the like" more={{ href: '/events', label: 'All events' }} />
      <div className="mb-9 grid gap-3 sm:grid-cols-2">
        {list.map((e) => (
          <ClanEventCard key={e.id} e={e} />
        ))}
      </div>
    </>
  );
}

function ClanEventCard({ e }: { e: HomeClanEvent }) {
  return (
    <ClanLink
      href={`/clan-events/${e.id}`}
      className={`flex items-center gap-3 rounded-xl border bg-card-bg px-4 py-3 transition-colors hover:border-gold/50 ${e.live ? 'border-accent-green/40' : 'border-card-border'}`}
    >
      {e.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={displayImageUrl(e.imageUrl)} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-card-border object-cover" />
      ) : (
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-teal-400" />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {e.live && <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-accent-green-light">Live</span>}
          <span className="truncate font-semibold">{e.title}</span>
        </span>
        <span className="block truncate text-[12px] text-text-muted">
          <LocalTime date={e.start} />
          {e.weekly ? ' · weekly' : ''}
          {e.where ? ` · ${e.where}` : ''}
          {e.going != null ? ` · ${e.going} ${e.signups ? 'signed up' : 'going'}` : ''}
        </span>
      </span>
    </ClanLink>
  );
}

function CardShell({
  href,
  tone,
  children,
}: {
  href: string;
  tone: 'gold' | 'blue' | 'quiet';
  children: React.ReactNode;
}) {
  const toneCls =
    tone === 'gold'
      ? 'border-gold/30 bg-[radial-gradient(110%_90%_at_100%_0%,rgba(212,175,55,0.12),transparent_62%)]'
      : tone === 'blue'
        ? 'border-blue-400/25 bg-[radial-gradient(110%_90%_at_100%_0%,rgba(74,163,212,0.12),transparent_62%)]'
        : 'border-card-border';
  return (
    <ClanLink
      href={href}
      className={`block rounded-2xl border bg-card-bg p-5 transition-colors hover:border-gold/50 ${toneCls}`}
    >
      {children}
    </ClanLink>
  );
}

function WeeklyLiveCard({ w }: { w: HomeWeekly }) {
  const max = Math.max(...w.days, 1);
  return (
    <CardShell href={`/weekly/${w.id}`} tone="blue">
      <div className="flex items-start gap-3.5">
        {w.iconUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={w.iconUrl} alt="" className="h-10 w-10 shrink-0 object-contain" />
        )}
        <div className="min-w-0">
          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-accent-green-light">
            <span className="h-1.5 w-1.5 rounded-full bg-accent-green-light" />
            Live
          </span>
          <h3 className="mt-1.5 truncate text-xl font-extrabold">{w.title}</h3>
          <p className="mt-0.5 text-[12.5px] text-text-muted">
            {scoredOfEntered(w.scoring, w.entrants)}, ends {dateShort(w.endDate)}
          </p>
        </div>
      </div>

      {w.top && (
        <div className="mt-4 flex items-center gap-2.5 text-sm">
          <span aria-hidden>🥇</span>
          <span className="truncate font-semibold text-gold-light">
            {w.top.rsn}
            {w.top.tied && <span className="ml-1 font-normal text-text-muted">(tied)</span>}
          </span>
          <span className="ml-auto font-mono font-bold text-accent-green-light">{weeklyValue(w, w.top.value)}</span>
        </div>
      )}

      {/* Day one has no shape to draw: one bar is its own maximum, so it renders full height and
          full width — a chart insisting the clan is at 100% of something on the first morning. Say
          which day it is instead, and let the chart start when there are two days to compare. */}
      {w.days.length === 1 ? (
        <p className="mt-4 text-[11.5px] text-text-muted">
          Day 1 of {totalDays(w.startDate, w.endDate)} —{' '}
          <b className="font-semibold text-foreground">{weeklyValue(w, w.days[0])}</b> so far. The day-by-day
          shape starts tomorrow.
        </p>
      ) : w.days.length > 1 ? (
        <>
          <p className="mt-4 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">
            the whole clan, day by day
          </p>
          <div className="mt-1.5 flex h-9 items-end gap-1">
            {Array.from({ length: Math.max(w.days.length, totalDays(w.startDate, w.endDate)) }, (_, i) => {
              const d = w.days[i];
              return (
                <i
                  key={i}
                  title={`${weekday(dayAt(w.startDate, i))} · ${d == null ? 'not yet' : d > 0 ? `${short(d)} ${unitFor(w)}` : 'nothing'}`}
                  className={`block flex-1 rounded-sm ${d != null && d === max ? 'bg-gold-light' : d ? 'bg-blue-400/50' : 'bg-card-border'}`}
                  style={{ height: `${d ? Math.max(2, (d / max) * 36) : 2}px` }}
                />
              );
            })}
          </div>
        </>
      ) : null}
    </CardShell>
  );
}

function EventLiveCard({ e }: { e: HomeEvent }) {
  return (
    <CardShell href={`/events/${e.id}`} tone="gold">
      <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-accent-green-light">
        <span className="h-1.5 w-1.5 rounded-full bg-accent-green-light" />
        Live
      </span>
      <div className="mt-1.5 flex items-center gap-3">
        {e.iconUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={e.iconUrl} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" />
        )}
        <div className="min-w-0">
          <h3 className="truncate text-xl font-extrabold">{e.name}</h3>
          <p className="mt-0.5 text-[12.5px] text-text-muted">
            {e.shape}
            {e.chips.length > 0 && <>, {e.chips.join(', ')}</>}
          </p>
        </div>
      </div>

      {e.top && (
        <>
          <div className="mt-4 flex items-center gap-2.5 text-sm">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: e.top.color }} />
            <span className="truncate">
              leading <b className="font-bold">{e.top.name}</b>
            </span>
            <span className="ml-auto shrink-0 font-mono font-bold" style={{ color: e.top.color }}>
              {e.top.score.toLocaleString()}
              <span className="font-normal text-text-muted">
                /{e.top.total.toLocaleString()} {e.top.unit}
              </span>
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brown-dark">
            <div
              className="h-full rounded-full"
              style={{ width: `${pct(e.top.score, e.top.total)}%`, backgroundColor: e.top.color }}
            />
          </div>
        </>
      )}
      <p className="mt-3 text-[11.5px] text-text-muted">{e.foot}</p>
    </CardShell>
  );
}

function NextUpCard({ w, members }: { w: HomeWeekly; members: number }) {
  return (
    <CardShell href={`/weekly/${w.id}`} tone="blue">
      <div className="flex items-start gap-3.5">
        {w.iconUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={w.iconUrl} alt="" className="h-10 w-10 shrink-0 object-contain" />
        )}
        <div className="min-w-0">
          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-blue-400">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-400" />
            Next up
          </span>
          <h3 className="mt-1.5 truncate text-xl font-extrabold">{w.title}</h3>
          <p className="mt-0.5 text-[12.5px] text-text-muted">starts {dateShort(w.startDate)}</p>
        </div>
      </div>
      <div className="mt-4">
        <div className="mb-1.5 flex justify-between text-[11.5px] text-text-muted">
          <span>Enrolled</span>
          <span>
            <b className="font-semibold text-foreground">{w.entrants}</b> of {members}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-brown-dark">
          <div className="h-full rounded-full bg-blue-400" style={{ width: `${pct(w.entrants, members)}%` }} />
        </div>
      </div>
    </CardShell>
  );
}

function JustFinishedCard({ w }: { w: HomeWeekly }) {
  return (
    <CardShell href={`/weekly/${w.id}`} tone="quiet">
      <div className="flex items-start gap-3.5">
        {w.iconUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={w.iconUrl} alt="" className="h-10 w-10 shrink-0 object-contain opacity-80" />
        )}
        <div className="min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">Just finished</span>
          <h3 className="mt-1.5 truncate text-xl font-extrabold">{w.title}</h3>
          <p className="mt-0.5 text-[12.5px] text-text-muted">
            {dateShort(w.startDate)} – {dateShort(w.endDate)} · {w.entrants} scored
          </p>
        </div>
      </div>
      {w.top && (
        <div className="mt-4 flex items-center gap-2.5 text-sm">
          <span aria-hidden>🥇</span>
          <span className="truncate font-semibold text-gold-light">
            {w.top.rsn}
            {w.top.tied && <span className="ml-1 font-normal text-text-muted">(tied)</span>}
          </span>
          <span className="ml-auto font-mono font-bold text-accent-green-light">{weeklyValue(w, w.top.value)}</span>
        </div>
      )}
    </CardShell>
  );
}

/* ----------------------------------------------------- what's on / done ---- */

/**
 * Everything the clan has run, in two registers.
 *
 * It used to be two sections of identical cards — eight weeklies and three events, nearly all of
 * them finished — so the page's whole middle was a wall of grey "Done" tiles and the one board
 * starting next month was buried in it. A finished competition is a RESULT: a name, a winner and a
 * date. It doesn't need a card, and eight of them shouldn't outweigh the thing you can still enter.
 *
 * So: anything live or scheduled keeps a full row, and everything finished collapses into one
 * dense list underneath — the same information in a fifth of the height, and read at a glance.
 */
export function Competitions({
  view,
  now,
  myBoards,
  myWeeks,
}: {
  view: HomeView;
  now: number;
  /** Where the viewer stands in the weeks they are in (lib/viewerWeeklyStandings), by week id. */
  myWeeks?: ReadonlyMap<number, WeeklyViewer>;
  /** The viewer's part in the listed board events (lib/viewerEvents), by event id. */
  myBoards?: ReadonlyMap<number, BoardViewer>;
}) {
  // Whatever "Happening now" is already showing full-size, so the page doesn't print the live BOTW
  // twice in a row — which it did, and which was half of why the middle read as a wall.
  const featured = new Set<string>();
  const anythingLive = !!view.live.weekly || !!view.live.event;
  if (view.live.weekly) featured.add(`w${view.live.weekly.id}`);
  if (view.live.event) featured.add(`e${view.live.event.id}`);
  if (!anythingLive) {
    // With nothing live it falls back to next-up and just-finished cards — same rule applies.
    if (view.live.next) featured.add(`w${view.live.next.id}`);
    if (view.live.justFinished) featured.add(`w${view.live.justFinished.id}`);
  }

  const liveWeeklies = view.weeklies.filter((w) => w.status !== 'completed' && !featured.has(`w${w.id}`));
  const liveEvents = view.events.filter((e) => e.status !== 'past' && !featured.has(`e${e.id}`));

  // The same rows, in the same order, as the events page (lib/competitionRows): what the viewer
  // is in first, then the rest that is running, then what is scheduled.
  const mineKeys = new Set([
    ...liveEvents.filter((e) => myBoards?.has(e.id)).map((e) => `e${e.id}`),
    ...liveWeeklies.filter((w) => w.mine).map((w) => `w${w.id}`),
  ]);
  const sections = sectionRows(
    [
      ...liveEvents.map((e) => boardRow(e, myBoards?.get(e.id))),
      ...liveWeeklies.map((w) =>
        weeklyRow({
          id: w.id,
          kind: w.hunt ? 'hunt' : WEEK_KIND[w.type] ?? 'sotw',
          name: w.title,
          metricLabel: w.metricLabel,
          iconUrl: w.iconUrl,
          state: w.status === 'active' ? 'live' : 'upcoming',
          startDate: w.startDate,
          endDate: w.endDate,
          entrants: w.entrants,
          unit: unitFor(w),
          top: w.top,
        }, myWeeks?.get(w.id)),
      ),
    ],
    mineKeys,
  );
  const cards = [...sections.running, ...sections.upNext];
  // What the viewer is in that "Happening now" already shows: counted in the heading, not listed twice.
  const featuredMine = {
    events: view.live.event && featured.has(`e${view.live.event.id}`) && myBoards?.has(view.live.event.id) ? 1 : 0,
    competitions: view.weeklies.filter((w) => w.mine && w.status !== 'completed' && featured.has(`w${w.id}`)).length,
  };
  const anyOpen = sections.mine.length + cards.length > 0;

  const finished: FinishedRow[] = [
    ...view.weeklies
      .filter((w) => w.status === 'completed')
      .map((w) => ({
        key: `w${w.id}`,
        href: `/weekly/${w.id}`,
        kind: w.hunt ? 'hunt' : WEEK_KIND[w.type] ?? 'sotw',
        name: w.title,
        sub: `${w.metricLabel} · ${w.entrants} entered`,
        winner: w.top ? { name: w.top.rsn, text: weeklyValue(w, w.top.value) } : null,
        endedAt: w.endDate,
      })),
    ...view.events
      .filter((e) => e.status === 'past')
      .map((e) => ({
        key: `e${e.id}`,
        href: `/events/${e.id}`,
        kind: e.mode,
        name: e.name,
        sub: e.shape,
        winner: e.top ? { name: e.top.name, text: `${e.top.score.toLocaleString()} ${e.top.unit}` } : null,
        endedAt: e.endDate,
      })),
  ]
    .filter((r) => !featured.has(r.key))
    .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
    .slice(0, FINISHED_ROWS);

  if (!anyOpen && finished.length === 0) return null;
  const all = { href: '/events', label: 'All competitions →' };

  return (
    <>
      {sections.mine.length > 0 && (
        <>
          <SectionHead title="You’re in" note={youreInNote(countRows(sections.mine), featuredMine)} more={all} />
          <div className="mb-9">
            <CompetitionRowList count={sections.mine.length}>
              {sections.mine.map((r) => (
                <li key={r.key}>
                  <CompetitionRow row={r} when={rowWhen(r, now)} mine />
                </li>
              ))}
            </CompetitionRowList>
          </div>
        </>
      )}

      {cards.length > 0 && (
        <>
          <SectionHead
            title="On now and coming up"
            note="everything you can still enter"
            more={sections.mine.length > 0 ? undefined : all}
          />
          <div className="mb-9">
            <CompetitionRowList count={cards.length}>
              {cards.map((r) => (
                <li key={r.key}>
                  <CompetitionRow row={r} when={rowWhen(r, now)} />
                </li>
              ))}
            </CompetitionRowList>
          </div>
        </>
      )}

      {finished.length > 0 && (
        <>
          <SectionHead
            title="Recently finished"
            note="who won, and when"
            more={anyOpen ? undefined : all}
          />
          <div className="mb-9 overflow-hidden rounded-xl border border-card-border bg-card-bg">
            {finished.map((r) => (
              <FinishedLine key={r.key} row={r} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** How many results the list carries before "All competitions" takes over. */
const FINISHED_ROWS = 8;

interface FinishedRow {
  key: string;
  href: string;
  kind: HubKind;
  name: string;
  sub: string;
  winner: { name: string; text: string } | null;
  endedAt: string | null;
}

/** One finished competition, as a line: what it was, who won it, when it ended. */
function FinishedLine({ row }: { row: FinishedRow }) {
  const meta = hubKind(row.kind);
  return (
    <ClanLink
      href={row.href}
      className="flex items-center gap-3 border-t border-card-border px-3.5 py-2.5 transition-colors first:border-t-0 hover:bg-card-bg-hover"
    >
      <span aria-hidden className="h-7 w-1 shrink-0 rounded-full" style={{ background: meta.accent }} />
      <span aria-hidden className="hidden text-base sm:block">{meta.emoji}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold">{row.name}</span>
        <span className="block truncate text-[11px] text-text-muted">{row.sub}</span>
      </span>
      {row.winner && (
        <span className="hidden min-w-0 text-right sm:block">
          <span className="block truncate text-[13px] font-medium">{row.winner.name}</span>
          <span className="block truncate text-[11px] text-text-muted">{row.winner.text}</span>
        </span>
      )}
      <span className="w-14 shrink-0 text-right font-mono text-[11px] text-text-muted">
        {row.endedAt ? dateShort(row.endedAt) : ''}
      </span>
    </ClanLink>
  );
}

/* ----------------------------------------------------------- clan week ---- */

export function ClanWeek({ view }: { view: HomeView }) {
  const { clanWeek, milestones } = view;
  if (clanWeek.total === 0 && milestones.length === 0) return null;
  const max = Math.max(...clanWeek.days.map((d) => d.xp), 1);
  const bestIdx = clanWeek.days.findIndex((d) => d.xp === max);

  return (
    <>
      <SectionHead title="This week in the clan" note="every gain the sweep recorded, rolled up" />
      <div className="grid gap-3.5 lg:grid-cols-[1.25fr_0.75fr]">
        <div className="rounded-2xl border border-card-border bg-card-bg p-5">
          <h3 className="text-sm font-bold">Clan XP, day by day</h3>
          <p className="mt-0.5 text-[11.5px] text-text-muted">
            {short(clanWeek.total)} XP across {view.memberCount} members
            {clanWeek.total > 0 && (
              <>
                {' '}· biggest day was <b className="font-semibold text-foreground">{weekday(clanWeek.days[bestIdx].day)}</b>
              </>
            )}
          </p>
          <div className="mt-4 grid h-32 grid-cols-7 gap-2">
            {clanWeek.days.map((d, i) => (
              <div key={d.day} className="grid grid-rows-[auto_minmax(0,1fr)_auto] gap-1.5">
                <span className={`text-center font-mono text-[11px] font-bold ${d.xp === 0 ? 'text-text-muted' : ''}`}>
                  {d.xp === 0 ? '—' : short(d.xp)}
                </span>
                <span className="flex items-end">
                  <i
                    className={`block w-full rounded-t-md ${
                      i === clanWeek.days.length - 1
                        ? 'bg-gradient-to-b from-gold-light to-gold-dark/30'
                        : 'bg-gradient-to-b from-accent-green/75 to-accent-green/25'
                    }`}
                    style={{ height: `${d.xp === 0 ? 2 : Math.max(2, (d.xp / max) * 100)}%`, opacity: d.xp === 0 ? 0.25 : 1 }}
                  />
                </span>
                <span className="text-center text-[10px] text-text-muted">{weekday(d.day)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-card-border bg-card-bg p-5">
          <h3 className="text-sm font-bold">Milestones</h3>
          <p className="mt-0.5 text-[11.5px] text-text-muted">levels, thresholds and drops from this week</p>
          <div className="mt-2.5">
            {milestones.length === 0 ? (
              <p className="py-4 text-center text-xs text-text-muted">Nothing crossed or dropped yet this week.</p>
            ) : (
              milestones.map((m, i) => (
                <div key={i} className="flex items-center gap-2.5 border-t border-card-border/60 py-2 text-[12.5px] first:border-t-0">
                  {m.iconUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.iconUrl} alt="" className="h-[18px] w-[18px] shrink-0 object-contain" />
                  ) : (
                    <span aria-hidden>🏅</span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-text-muted">
                    <b className="font-semibold text-foreground">{m.rsn}</b> {m.text}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-text-muted">{weekday(m.day)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
      {view.heat && view.heat.on > 0 && <ClanHeat heat={view.heat} />}
    </>
  );
}

/** Clan heat: who keeps showing up week after week (lib/activityStreak). */
function ClanHeat({ heat }: { heat: NonNullable<HomeView['heat']> }) {
  return (
    <div className="mt-3.5 grid gap-3.5 rounded-2xl border border-card-border bg-card-bg p-5 lg:grid-cols-[0.8fr_1fr_1fr]">
      <div>
        <h3 className="text-sm font-bold">Clan heat</h3>
        <p className="mt-0.5 text-[11.5px] text-text-muted">members with 3+ active days a week, week after week</p>
        <p className="mt-3 flex items-baseline gap-2">
          <span className="font-mono text-3xl font-bold text-gold-light">{heat.pct}%</span>
          <span className="text-[12.5px] text-text-muted">
            {heat.on} of {heat.total} on a streak
          </span>
        </p>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-card-border" aria-hidden>
          <div className="h-full rounded-full bg-[#ff8a3d]" style={{ width: `${heat.pct}%` }} />
        </div>
        {heat.started > 0 && (
          <p className="mt-2 text-[12px] text-text-muted">
            {heat.started} started a new streak this week
          </p>
        )}
      </div>
      <div>
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">Longest streaks</h4>
        <ol className="mt-1.5">
          {heat.top.map((t, i) => (
            <li key={t.rsn} className="flex items-center gap-2.5 border-t border-card-border/60 py-1.5 text-[12.5px] first:border-t-0">
              <span className="w-4 font-mono text-[11px] text-text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate font-semibold">{t.rsn}</span>
              <span className="shrink-0 font-mono text-[12px] font-semibold text-[#ff8a3d]">{t.weeks} wk</span>
            </li>
          ))}
        </ol>
      </div>
      <div>
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">Milestones this week</h4>
        {heat.milestones.length === 0 ? (
          <p className="py-3 text-[12px] text-text-muted">None yet. Kindled at 4 weeks, Steady 12, Forged 26, Eternal 52.</p>
        ) : (
          <ul className="mt-1.5">
            {heat.milestones.slice(0, 5).map((m) => (
              <li key={m.rsn} className="flex items-center gap-2.5 border-t border-card-border/60 py-1.5 text-[12.5px] first:border-t-0">
                <span className="w-7 shrink-0 font-mono text-[12px] font-bold text-gold-light">{m.weeks}</span>
                <span className="min-w-0 flex-1 truncate">
                  <b className="font-semibold">{m.rsn}</b> <span className="text-text-muted">reached {m.name}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- bits ----- */

function SectionHead({
  title,
  note,
  more,
}: {
  title: string;
  note?: string;
  more?: { href: string; label: string };
}) {
  return (
    <div className="mb-3.5 flex flex-wrap items-center gap-3">
      <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        {title}
      </h2>
      {note && <span className="text-xs text-text-muted">{note}</span>}
      {more && (
        <ClanLink href={more.href} className="ml-auto text-xs text-text-muted transition-colors hover:text-gold max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
          {more.label}
        </ClanLink>
      )}
    </div>
  );
}

const pct = (score: number, total: number) => (total > 0 ? Math.min(100, Math.round((score / total) * 100)) : 0);
