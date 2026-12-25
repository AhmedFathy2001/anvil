import { hubKind } from '@/lib/hubKinds';
import { kindIconUrl } from '@/lib/kindIcons';
import { itemIconUrl } from '@/lib/tileIcons';
import type { HubKind } from '@/lib/eventsHub';
import type { BoardViewer, WeeklyViewer } from '@/lib/competitionRows';
import { boardStandingText, dayText, foldFinished, onNowCta, stampMs, weeklyStandingText, type FinishedInput } from '@/lib/clanHomeRules';
import type { HomeEvent, HomeView, HomeWeekly } from '@/lib/homeView';
import { HomeCard, OnNowList, type OnNowItem } from '@/components/home/ClanHomeParts';

/**
 * The members' clan home: what it reads out of lib/homeView for the shared parts
 * (components/home/ClanHomeParts). What's on with the viewer's place in it, the finished results
 * folded, what's next, and the week's milestones.
 */

const WEEK_KIND: Record<string, string> = { skill: 'sotw', boss: 'botw', efficiency: 'eff' };

const clean = (s: string) => s.replaceAll(' · ', ', ');

const short = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}K` : String(Math.round(n));

function weeklyValue(w: HomeWeekly, value: number): string {
  if (w.hunt) return `${value.toLocaleString('en-US')} ${w.huntPoints ? (value === 1 ? 'point' : 'points') : value === 1 ? 'drop' : 'drops'}`;
  if (w.type === 'efficiency') return `${(value / 1000).toFixed(1)}h`;
  return `${short(value)} ${w.type === 'skill' ? 'XP' : 'KC'}`;
}

const kindOf = (w: HomeWeekly): HubKind => (w.rush ? 'rush' : w.hunt ? 'hunt' : ((WEEK_KIND[w.type] ?? 'sotw') as HubKind));

const iconOfWeek = (w: HomeWeekly) => w.iconUrl ?? kindIconUrl(kindOf(w));
const iconOfBoard = (e: HomeEvent) => e.iconUrl ?? kindIconUrl(e.mode);

/** The tag, or the line itself, already says when it starts. */
const saysStart = (foot: string) => /^starts /i.test(foot);

const endsText = (iso: string | null) => {
  const t = stampMs(iso);
  return t ? `ends ${dayText(t)}` : 'no end date';
};

/** Live first (soonest to end), then boards taking sign-ups, then the rest of what's scheduled. */
export function memberOnNow(
  view: HomeView,
  myBoards: ReadonlyMap<number, BoardViewer>,
  myWeeks: ReadonlyMap<number, WeeklyViewer>,
  signupOpen: ReadonlySet<number>,
): OnNowItem[] {
  const items: (OnNowItem & { order: number; at: number })[] = [];
  for (const w of view.weeklies) {
    if (w.status === 'completed') continue;
    const live = w.status === 'active';
    const lead = live && w.top ? ` ${w.top.rsn}${w.top.tied ? ' (tied)' : ''} leads with ${weeklyValue(w, w.top.value)}.` : '';
    // Before the start there is nothing to have scored: they are simply in.
    const standing = weeklyStandingText(myWeeks.get(w.id), w.mine);
    const you = !live && standing?.startsWith('In,') ? 'You’re in' : standing;
    items.push({
      key: `w${w.id}`,
      href: `/weekly/${w.id}`,
      tone: live ? 'live' : 'soon',
      tag: live ? `Live, ${hubKind(kindOf(w)).label}` : `Starts ${dayText(stampMs(w.startDate) ?? 0)}`,
      name: w.title,
      sub: clean(`${w.metricLabel}. ${w.entrants} entered, ${live ? endsText(w.endDate) : `runs to ${dayText(stampMs(w.endDate) ?? 0)}`}.${lead}`),
      iconUrl: iconOfWeek(w),
      you,
      cta: { label: 'Open', href: `/weekly/${w.id}`, primary: true },
      order: live ? 0 : 2,
      at: stampMs(live ? w.endDate : w.startDate) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  for (const e of view.events) {
    if (e.status === 'past') continue;
    const live = e.status === 'live';
    const open = !live && signupOpen.has(e.id);
    const individuals = /^\d+ player/.test(e.chips[0] ?? '');
    const standing = boardStandingText(myBoards.get(e.id), e.ranking, individuals);
    const lead = live && e.top ? ` ${e.top.name} leads, ${e.top.score.toLocaleString('en-US')}${e.top.total > 0 ? ` of ${e.top.total.toLocaleString('en-US')}` : ''} ${e.top.unit}.` : '';
    const cta = onNowCta({ signupOpen: open, standing });
    items.push({
      key: `e${e.id}`,
      href: `/events/${e.id}`,
      tone: live ? 'live' : open ? 'open' : 'soon',
      tag: live ? `Live, ${hubKind(e.mode).label}` : open ? 'Sign-ups open' : e.startDate ? `Starts ${dayText(stampMs(e.startDate) ?? 0)}` : 'Not scheduled yet',
      name: e.name,
      sub: clean(`${[e.shape, ...e.chips].join(', ')}.${live ? ` ${endsText(e.endDate).replace(/^e/, 'E')}.` : ''}${lead}${!live && e.foot && !saysStart(e.foot) ? ` ${e.foot}.` : ''}`),
      iconUrl: iconOfBoard(e),
      you: standing ?? (open ? 'Not signed up' : null),
      cta: { label: cta, href: cta === 'Sign up' ? `/events/${e.id}/signup` : `/events/${e.id}`, primary: true },
      order: live ? 0 : open ? 1 : 2,
      at: stampMs(live ? e.endDate : e.startDate) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  // Within live: the viewer's own first.
  return items
    .sort((a, b) => a.order - b.order || Number(!a.you || a.you === 'Not signed up') - Number(!b.you || b.you === 'Not signed up') || a.at - b.at)
    .map(({ order: _o, at: _a, ...i }) => i);
}

/** Every recent result, folded, as FinishedList draws it. */
export function memberFinished(view: HomeView, now: number) {
  const rows: FinishedInput[] = [
    ...view.weeklies
      .filter((w) => w.status === 'completed')
      .map((w) => ({
        key: `w${w.id}`,
        href: `/weekly/${w.id}`,
        name: w.title,
        kind: kindOf(w),
        sub: clean(`${w.metricLabel}, ${w.entrants} entered`),
        winner: w.top ? { name: w.top.tied ? `${w.top.rsn} (tied)` : w.top.rsn, text: weeklyValue(w, w.top.value) } : null,
        entrants: w.entrants,
        endedAt: w.endDate,
        icon: iconOfWeek(w),
      })),
    ...view.events
      .filter((e: HomeEvent) => e.status === 'past')
      .map((e) => ({
        key: `e${e.id}`,
        href: `/events/${e.id}`,
        name: e.name,
        kind: e.mode,
        sub: clean(e.shape),
        winner: e.top ? { name: e.top.name, text: `${e.top.score.toLocaleString('en-US')} ${e.top.unit}` } : null,
        entrants: null,
        endedAt: e.endDate,
        icon: iconOfBoard(e),
      })),
  ];
  return foldFinished(rows, now, 6);
}

/** The soonest thing still to start: a week or a board, with its sign-up state. */
export function memberNextUp(view: HomeView, signupOpen: ReadonlySet<number>, myBoards: ReadonlyMap<number, BoardViewer>) {
  const cands: { name: string; icon: string; href: string; start: number | null; line: string; action: { label: string; href: string; quiet?: boolean } | null }[] = [];
  for (const w of view.weeklies) {
    if (w.status !== 'upcoming') continue;
    const s = stampMs(w.startDate);
    const e = stampMs(w.endDate);
    const days = s && e ? Math.max(1, Math.round((e - s) / 86_400_000)) : null;
    cands.push({
      name: w.title,
      icon: iconOfWeek(w),
      href: `/weekly/${w.id}`,
      start: s,
      line: clean(`${s ? `Starts ${new Date(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'Not scheduled yet'}${days ? `, runs ${days} day${days === 1 ? '' : 's'}` : ''}. ${w.metricLabel}.`),
      action: { label: w.mine ? 'You’re in' : 'Open', href: `/weekly/${w.id}`, quiet: w.mine },
    });
  }
  for (const e of view.events) {
    if (e.status !== 'upcoming') continue;
    const s = stampMs(e.startDate);
    const end = stampMs(e.endDate);
    const days = s && end ? Math.max(1, Math.round((end - s) / 86_400_000)) : null;
    const mine = myBoards.get(e.id);
    const open = signupOpen.has(e.id);
    const inIt = !!mine && (mine.signedUp || mine.teamNames.length > 0);
    cands.push({
      name: e.name,
      icon: iconOfBoard(e),
      href: `/events/${e.id}`,
      start: s,
      line: clean(
        `${s ? `Starts ${new Date(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'Not scheduled yet'}${days ? `, runs ${days} day${days === 1 ? '' : 's'}` : ''}.${e.foot && !saysStart(e.foot) ? ` ${e.foot}.` : ''}`,
      ),
      action: inIt ? { label: 'You’re signed up', href: `/events/${e.id}`, quiet: true } : open ? { label: 'Sign up', href: `/events/${e.id}/signup` } : { label: 'Open', href: `/events/${e.id}`, quiet: true },
    });
  }
  cands.sort((a, b) => (a.start ?? Number.MAX_SAFE_INTEGER) - (b.start ?? Number.MAX_SAFE_INTEGER));
  return cands[0] ?? null;
}

/** Levels, thresholds and drops from this week, and streak steps reached. */
export function MilestonesCard({ view }: { view: HomeView }) {
  const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const streaks = view.heat?.milestones.slice(0, 3) ?? [];
  if (view.milestones.length === 0 && streaks.length === 0) return null;
  return (
    <HomeCard title="Milestones" size="sm">
      <ul className="flex flex-col gap-1.5">
        {view.milestones.map((m, i) => (
          <li key={i} className="flex items-center gap-2 text-[12.5px]">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              {m.iconUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- cached game art
                <img src={m.iconUrl} alt="" className="h-5 w-5 object-contain [image-rendering:pixelated]" />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">
              <b className="font-semibold">{m.rsn}</b> <span className="text-text-muted">{m.text}</span>
            </span>
            <span className="shrink-0 text-[11px] text-text-dim">{weekday(m.day)}</span>
          </li>
        ))}
        {streaks.map((m) => (
          <li key={`s-${m.rsn}`} className="flex items-center gap-2 text-[12.5px]">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- cached item sprite: a tinderbox for a streak */}
              <img src={itemIconUrl(590)} alt="" className="h-5 w-5 object-contain [image-rendering:pixelated]" />
            </span>
            <span className="min-w-0">
              <b className="font-semibold">{m.rsn}</b> <span className="text-text-muted">reached {m.name}, {m.weeks} weeks on a streak</span>
            </span>
          </li>
        ))}
      </ul>
    </HomeCard>
  );
}

/** Live and the viewer's own come first, so what is cut is the furthest off; Events has the rest. */
const ON_NOW_SHOWN = 8;

/** Everything live or coming, with the viewer's place, for the main column. */
export function MemberOnNow({ items }: { items: OnNowItem[] }) {
  if (items.length === 0) return null;
  return (
    <HomeCard
      title={items.some((i) => i.tone === 'live') ? 'On now and coming' : 'Also coming'}
      more={{ href: '/events', label: items.length > ON_NOW_SHOWN ? `${items.length - ON_NOW_SHOWN} more on Events` : 'All competitions' }}
    >
      <OnNowList items={items.slice(0, ON_NOW_SHOWN)} member />
    </HomeCard>
  );
}

export { clean as cleanDots, short as shortNumber, weeklyValue };
