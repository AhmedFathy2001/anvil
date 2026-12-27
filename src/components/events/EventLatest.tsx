import type { ReactNode } from 'react';

import ClanLink from '@/components/ClanLink';
import FeedList from '@/components/eventFrame/FeedList';
import FrameTitle from '@/components/eventFrame/FrameTitle';
import type { LatestLine, LatestTag } from '@/lib/eventLatest';

/**
 * The Board tab's short "Latest" strip with the day's MVPs beside it (lib/eventLatest). The full
 * feed is on Feed & chat, and firsts, luck and the numbers are on Stats; this only points at them.
 */

const TAG: Record<LatestTag, { label: string; cls: string }> = {
  step: { label: 'Step', cls: 'border-gold/40 text-gold-light' },
  tile: { label: 'Tile', cls: 'border-gold/40 text-gold-light' },
  drop: { label: 'Drop', cls: 'border-sky-400/40 text-sky-300' },
  pet: { label: 'Pet', cls: 'border-sky-400/40 text-sky-300' },
  log: { label: 'Log', cls: 'border-sky-400/40 text-sky-300' },
  death: { label: 'Death', cls: 'border-red-400/40 text-red-300' },
  milestone: { label: 'Milestone', cls: 'border-accent-green/40 text-accent-green' },
};

export interface LatestMvp {
  label: string;
  name: string;
  /** "6 tasks" / "42 pts" */
  score: string;
}

export default function EventLatest({
  lines,
  feedHref,
  statsHref,
  mvps,
  mvpTitle,
  loot = null,
  children,
}: {
  lines: LatestLine[];
  /** Feed & chat, for those who have that tab. */
  feedHref: string | null;
  statsHref: string | null;
  mvps: LatestMvp[];
  /** What the MVP card covers: "Today", "So far", or how it ended. */
  mvpTitle: string;
  /** Loot hauled (lib/eventLoot), already in words: the event's total, and the viewer's team's. */
  loot?: { total: string | null; team?: { name: string; gp: string } | null } | null;
  /** The full moments list, for viewers with no Feed & chat tab to open. */
  children?: ReactNode;
}) {
  if (lines.length === 0 && mvps.length === 0 && !children) return null;
  const aside = mvps.length > 0 || statsHref || loot;
  return (
    <div className={`mt-8 grid items-start gap-8 ${aside ? 'lg:grid-cols-[minmax(0,1fr)_360px]' : ''}`}>
      {(lines.length > 0 || children) && (
        <section aria-label="Latest" className="min-w-0 rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <FrameTitle>Latest</FrameTitle>
            {feedHref && (
              <ClanLink href={feedHref} className="inline-flex min-h-11 items-center text-sm text-gold hover:text-gold-light sm:min-h-0">
                Open the full feed and chat
              </ClanLink>
            )}
          </div>
          <FeedList
            className="mt-2"
            lines={lines.map((l) => ({ key: l.key, tag: TAG[l.tag], who: l.who, text: l.text, detail: l.detail || null, at: l.at }))}
          />
          {children && (
            <details className="mt-2 border-t border-card-border/60 pt-2">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm text-gold hover:text-gold-light">Show all moments</summary>
              <div className="mt-3">{children}</div>
            </details>
          )}
        </section>
      )}
      {aside && (
        <aside aria-label={mvpTitle} className="min-w-0 rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5">
          <h2 className="text-[15px] font-bold">{mvpTitle}</h2>
          {mvps.map((m) => (
            <div key={m.label} className="mt-3 flex items-baseline justify-between gap-3 text-sm">
              <span className="text-text-muted">{m.label}</span>
              <span className="min-w-0 truncate text-right">
                <b>{m.name}</b> <span className="ml-1 text-text-muted">{m.score}</span>
              </span>
            </div>
          ))}
          {loot && (
            <>
              {loot.total && (
                <div className="mt-3 flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-text-muted">Loot hauled</span>
                  <b>{loot.total}</b>
                </div>
              )}
              {loot.team && (
                <div className={`${loot.total ? 'mt-1.5' : 'mt-3'} flex items-baseline justify-between gap-3 text-sm`}>
                  <span className="min-w-0 truncate text-text-muted">{loot.total ? loot.team.name : `Loot hauled, ${loot.team.name}`}</span>
                  <b>{loot.team.gp}</b>
                </div>
              )}
            </>
          )}
          {statsHref && (
            <p className="mt-3 text-xs text-text-muted">
              Firsts, luck and the full numbers are on{' '}
              <ClanLink href={statsHref} className="text-gold hover:text-gold-light">
                Stats
              </ClanLink>
              .
            </p>
          )}
        </aside>
      )}
    </div>
  );
}
