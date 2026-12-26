import { Children, type ReactNode } from 'react';
import ClanLink from '@/components/ClanLink';
import SupporterName from '@/components/SupporterName';
import type { Career, NextMilestone, RecentMilestone, Seat, Streak } from '@/lib/apexHomeSignals';
import { compactXp } from '@/lib/apexHomeSignals';
import type { SupporterStyle } from '@/lib/supporterStyle';
import type { SupporterTierId } from '@/lib/supporterTiers';
import { milestoneMetricLabel } from '@/lib/constants';
import { activityFor } from '@/lib/hiscoresActivities';
import { totalXpLabel } from '@/lib/totalXpMilestones';
import { clanPathOf, clanBasePath } from '@/lib/clanScopedPaths';

// The signed-in home's "how am I doing" half: the streak, and the panels beside the lists. The block that
// leads the page is components/home/HomeHero.

/**
 * The viewer's own Supporter flair. Every name this half of the page draws is one of THEIR
 * characters, so one look covers them all; fetched once by the page, never per name.
 */
export interface OwnFlair {
  tier: SupporterTierId | null;
  style: SupporterStyle | null;
}

/** One box on the home. */
export function Panel({ title, note, action, id, children }: { title: string; note?: string; action?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <section id={id} className="min-w-0 scroll-mt-24 rounded-2xl border border-card-border bg-card-bg px-4 py-4 sm:px-5">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="display text-xl font-semibold leading-tight">{title}</h2>
        {note && <span className="mr-auto text-sm text-text-muted">{note}</span>}
        {action}
      </div>
      {children}
    </section>
  );
}

/** The first few rows, and the rest behind one press: thirty things on in a clan stay a short page. */
export function Capped({ max, children }: { max: number; children: ReactNode }) {
  const rows = Children.toArray(children);
  // One row is not worth hiding.
  const cut = rows.length > max + 1 ? max : rows.length;
  return (
    <>
      <div className="divide-y divide-card-border-soft">{rows.slice(0, cut)}</div>
      {rows.length > cut && (
        <details className="group border-t border-card-border-soft">
          <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm font-semibold text-gold hover:text-gold-light [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show {rows.length - cut} more</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <div className="divide-y divide-card-border-soft">{rows.slice(cut)}</div>
        </details>
      )}
    </>
  );
}

// ── Streak ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Weeks in a row with something to show for them.
 *
 * A streak beats a cumulative total because it is LOSABLE — that is the entire mechanic. The week
 * in progress is drawn differently from a finished one so the thing at risk is visible.
 */
export function StreakBadge({ streak }: { streak: Streak }) {
  if (streak.current === 0 && streak.best === 0) return null;
  return (
    <div className="flex items-center gap-3">
      <span className="display text-[40px] font-bold leading-none text-gold tabular-nums">{streak.current}</span>
      <span className="text-sm leading-tight">
        <b className="font-semibold">{streak.current === 1 ? 'week' : 'weeks'} in a row</b>
        <span className="ml-2 text-text-muted">best {streak.best}</span>
        <span aria-hidden className="mt-1.5 flex gap-1">
          {streak.weeks.map((on, i) => (
            <i key={i} className={`block h-2 w-4 rounded-sm ${on ? (i === streak.weeks.length - 1 ? 'bg-accent-green-light' : 'bg-gold') : 'bg-card-border'}`} />
          ))}
        </span>
      </span>
    </div>
  );
}

// ── Roster ───────────────────────────────────────────────────────────────────────────────────────

export interface RosterCharacter {
  id: number;
  rsn: string;
  xpThisWeek: number;
  seats: Seat[];
  next?: NextMilestone;
}

/**
 * Characters as cards, with where each one plays.
 *
 * THE ONE THING NO PER-CLAN SITE CAN DRAW. A clan sees the accounts holding a seat with it; only
 * here does "you" mean the person, with every character and every clan each of them plays in.
 *
 * Member and guest are drawn differently on purpose — a filled chip is a home, a dashed one is a
 * visit — because that distinction is the whole membership model and a colour alone would not say
 * which is which.
 */
export function Roster({ characters, flair }: { characters: RosterCharacter[]; flair?: OwnFlair | null }) {
  return (
    <Capped max={4}>
      {characters.map((c) => {
        const home = c.seats.find((s) => s.kind === 'member' && s.clanKind !== 'creator');
        return (
          <article key={c.id} className="py-3">
            <div className="flex items-start gap-3">
              <span aria-hidden className="display grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-black/25 text-lg text-text-muted">{c.rsn.charAt(0).toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <ClanLink href={`/p/${encodeURIComponent(c.rsn)}`} className="block truncate font-semibold leading-tight transition-colors hover:text-gold">
                  <SupporterName name={c.rsn} tier={flair?.tier} style={flair?.style} plain className="max-w-full" />
                </ClanLink>
                {/* The full character page as the home clan sees it: records, placings, goals. */}
                {home ? (
                  <ClanLink href={clanPathOf({ slug: home.clanSlug, kind: home.clanKind }, `/members/${encodeURIComponent(c.rsn)}`)} className="text-[13px] text-gold hover:text-gold-light max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
                    Full profile
                  </ClanLink>
                ) : (
                  <span className="text-[13px] text-text-muted">No home clan</span>
                )}
              </div>
              <span className="shrink-0 text-right leading-tight">
                <b className="font-semibold tabular-nums">{compactXp(c.xpThisWeek)}</b>
                <span className="block text-[13px] text-text-muted">XP this week</span>
              </span>
            </div>
            {/* A filled chip is a home, a dashed one a visit. */}
            {c.seats.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {c.seats.map((s) => (
                  <ClanLink
                    key={s.clanId}
                    href={clanBasePath({ slug: s.clanSlug, kind: s.clanKind })}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ${s.clanKind === 'creator' ? 'border border-gold/30 bg-gold/[0.06] text-text-muted' : s.kind === 'member' ? 'bg-gold/10 text-gold' : 'border border-dashed border-card-border text-text-muted'}`}
                  >
                    {s.clanName}
                    <span className="opacity-75">{s.clanKind === 'creator' ? 'creator' : s.kind === 'member' ? 'member' : 'guest'}</span>
                  </ClanLink>
                ))}
              </div>
            )}
            {c.next && (
              <div className="mt-2.5">
                <div className="mb-1.5 flex justify-between gap-3 text-[13px] text-text-muted">
                  <span className="truncate">{c.next.label}</span>
                  <span className="shrink-0">{compactXp(c.next.remaining)} to go</span>
                </div>
                <span className="block h-1.5 overflow-hidden rounded-full bg-black/35">
                  <span className="block h-full rounded-full bg-gold" style={{ width: `${Math.round(c.next.progress * 100)}%` }} />
                </span>
              </div>
            )}
          </article>
        );
      })}
    </Capped>
  );
}

// ── Career ───────────────────────────────────────────────────────────────────────────────────────

/**
 * What you have done across every clan you have ever played for.
 *
 * On its own plane — an inset well rather than another card — because it is the only block on the
 * page that is not about this week. It is also the thing a single-clan site structurally cannot
 * show, which is the argument for the platform existing at all.
 */
export function CareerWell({ career }: { career: Career }) {
  const cells: { label: string; value: number; note?: string }[] = [
    { label: 'Events played', value: career.events, note: career.clanNames.length > 1 ? `across ${career.clanNames.length} clans` : career.clanNames[0] },
    { label: 'Tiles finished', value: career.tilesFinished, note: career.tilesContributed > 0 ? `${career.tilesContributed} contributed to` : undefined },
    { label: 'Active days', value: career.activeDays },
  ];
  return (
    <dl className="divide-y divide-card-border-soft">
      {cells.map((c) => (
        <div key={c.label} className="flex items-baseline justify-between gap-3 py-2.5">
          <dt className="min-w-0 text-sm text-text-muted">
            {c.label}
            {c.note && <span className="block truncate text-[13px]">{c.note}</span>}
          </dt>
          <dd className="display text-2xl font-semibold leading-none tabular-nums">{c.value.toLocaleString('en')}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── Lately ───────────────────────────────────────────────────────────────────────────────────────

function milestoneLine(m: RecentMilestone): { badge: string; text: string } {
  // NOT `charAt(0).toUpperCase()`. That turned a hiscores key into a slightly different key —
  // "chambersOfXeric" read as "ChambersOfXeric" on the front page — because upper-casing a letter is
  // not translation. The boss table knows the English name; this asks it.
  const metric = milestoneMetricLabel(m.kind, m.metric, (k) => activityFor(k)?.label ?? null);
  switch (m.kind) {
    case 'level':
      return { badge: String(m.threshold), text: `${m.threshold} ${metric}` };
    case 'kc':
      return { badge: 'KC', text: `${m.threshold.toLocaleString()} ${metric}` };
    case 'ehp':
      return { badge: 'Hours played', text: `${m.threshold.toLocaleString()} efficient hours` };
    case 'ehb':
      return { badge: 'Hours bossed', text: `${m.threshold.toLocaleString()} efficient boss hours` };
    case 'totalxp':
      return { badge: totalXpLabel(m.threshold), text: `${totalXpLabel(m.threshold)} total XP` };
    default:
      return { badge: compactXp(m.threshold), text: `${compactXp(m.threshold)} ${metric || 'XP'}` };
  }
}

function ago(iso: string): string {
  const t = Date.parse(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return '';
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days <= 0) return 'today';
  const [n, unit] = days < 7 ? [days, 'day'] : days < 60 ? [Math.floor(days / 7), 'week'] : [Math.floor(days / 30), 'month'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/** Thresholds already detected and dated by the stats sweep. This only reads them. */
export function Lately({ milestones, flair }: { milestones: RecentMilestone[]; flair?: OwnFlair | null }) {
  return (
    <ul className="divide-y divide-card-border-soft">
      {milestones.map((m, i) => {
        const { badge, text } = milestoneLine(m);
        return (
          <li key={`${m.rsn}-${m.kind}-${m.metric}-${m.threshold}-${i}`} className="flex items-center gap-3 py-2.5 text-sm">
            <span className="grid h-10 min-w-10 max-w-16 shrink-0 place-items-center rounded-lg bg-black/25 px-1.5 text-center text-xs font-semibold leading-tight text-gold">{badge}</span>
            <span className="min-w-0 flex-1">
              <b className="block truncate font-semibold">{text}</b>
              <span className="flex min-w-0 gap-1 text-[13px] text-text-muted">
                <SupporterName name={m.rsn} tier={flair?.tier} style={flair?.style} plain className="min-w-0 truncate" />
                {ago(m.noticedAt) && <span className="-ml-1 shrink-0">, {ago(m.noticedAt)}</span>}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
