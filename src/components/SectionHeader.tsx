'use client';

import type { ReactNode } from 'react';

import ScrollStrip from '@/components/ScrollStrip';
import ClanLink, { useClanRelativePath } from '@/components/ClanLink';
import BetaTag from '@/components/BetaTag';

export interface SectionPage {
  href: string;
  title: string;
  blurb: string;
  /** Matches the path exactly instead of as a prefix. */
  exact?: boolean;
  /** Short tab label, when the title is too long for a tab. */
  tab?: string;
  badge?: number;
  show?: boolean;
  /** Still in beta: a Beta tag on its tab and beside its heading. */
  beta?: boolean;
  /** The page's main button, beside its heading (under it, full width, on a phone). */
  action?: ReactNode;
}

const HUB_BETA = 'In beta: it works, and it may still change as clans use it.';

/**
 * The heading for a hub (People, Clan): it names the page you are on, and tabs every page of the hub
 * this viewer may open. A hub with one visible page gets the heading alone.
 *
 * Tabs used to be split by "group", showing only the current page's siblings — so from Roster nothing
 * linked to Staff & roles or Who can join, and from Clan profile nothing linked to the Activity log.
 * A page you cannot reach from its own hub is a page nobody finds.
 */
/**
 * `bare`: the tabs alone, for a hub whose pages each carry their own heading and actions (Events).
 */
export default function SectionHeader({ pages, bare = false }: { pages: SectionPage[]; bare?: boolean }) {
  const pathname = useClanRelativePath();
  const visible = pages.filter((p) => p.show !== false);
  const matches = (p: SectionPage) => (p.exact ? pathname === p.href : pathname.startsWith(p.href));
  // The most specific match wins: /admin/people/staff over /admin/people.
  const here =
    [...visible].sort((a, b) => b.href.length - a.href.length).find(matches) ?? visible[0];

  return (
    <>
      {!bare && (
      <header className={`mb-6 ${here.action ? 'flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between' : ''}`}>
        <div className="min-w-0">
        <h1 className="display display-lg text-4xl sm:text-[44px] font-semibold leading-tight">
          {here.title}
          {here.beta && <BetaTag title={HUB_BETA} className="ml-3 align-middle" />}
        </h1>
        <p className="text-text-muted mt-2 text-[15px]">{here.blurb}</p>
        </div>
        {here.action && <div className="shrink-0">{here.action}</div>}
      </header>
      )}
      {visible.length > 1 && (
        <div className={`relative -mx-1 ${bare ? 'mb-6' : 'mb-8'}`}>
          <ScrollStrip className="flex items-center gap-1 border-b border-card-border overflow-x-auto overflow-y-hidden px-1">
            {visible.map((p) => {
              const active = p === here;
              return (
                <ClanLink
                  key={p.href}
                  href={p.href}
                  aria-current={active ? 'page' : undefined}
                  className={`relative px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-2 ${
                    active ? 'text-gold-light' : 'text-text-muted hover:text-foreground'
                  }`}
                >
                  {p.tab ?? p.title}
                  {p.beta && <BetaTag small title={HUB_BETA} />}
                  {p.badge != null && p.badge > 0 && (
                    <span className="rounded-full bg-gold/20 px-1.5 py-0.5 text-[11px] font-semibold text-gold">{p.badge}</span>
                  )}
                  {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gold" />}
                </ClanLink>
              );
            })}
          </ScrollStrip>
        </div>
      )}
    </>
  );
}
