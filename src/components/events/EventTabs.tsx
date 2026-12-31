'use client';

import ScrollStrip from '@/components/ScrollStrip';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink, { useClanPrefixValue, useClanRelativePath } from '@/components/ClanLink';
import ActionMenu from '@/components/ActionMenu';
import type { EventTabsData } from '@/lib/eventTabs';
import type { EventStaffTabs } from '@/lib/eventStaffTabs';
import { isActive } from '@/components/shell/RailGroups';
import { withClanPrefix } from '@/lib/clanScopedPaths';
import { useTabBadges } from '@/lib/tabBadges';
import { OPEN_RULES } from '@/components/eventFrame/HowItCounts';

/** 'staff': a staff page of the event, where none of the players' tabs is the one open. */
type Active = 'board' | 'team' | 'stats' | 'live' | 'chat' | 'staff';

/**
 * The event's own pages as one tab bar: Board, Your team (for whoever holds a seat on one), Feed & chat, Stats, Rules, and Moderate on the far
 * right for chat staff. The same bar sits on the event page and on its Stats, Feed & chat and
 * Moderate pages (which tabs show: lib/eventTabs eventTabsFor), so people move between them.
 *
 * Rules has no page of its own. On the event page (`rules` given) its tab opens the rules panel under
 * the bar; `?rules=1#rules` links (the Discord rules post) open it on load via `rulesOpen`. On the
 * other pages it links to exactly that.
 */
export default function EventTabs({
  eventId,
  active,
  tabs,
  rules = null,
  hasRules = false,
  rulesOpen = false,
  staff = null,
}: {
  eventId: number;
  active: Active;
  tabs: EventTabsData;
  /** The rules panel's content: the event page only. */
  rules?: ReactNode | null;
  /** Elsewhere: whether to show a Rules tab linking back to the event page's panel. */
  hasRules?: boolean;
  rulesOpen?: boolean;
  /** The staff's tabs, after a divider (lib/eventStaffTabs). Null for players. */
  staff?: EventStaffTabs | null;
}) {
  const [open, setOpen] = useState(rulesOpen);
  const bar = useRef<HTMLDivElement>(null);
  // "All the rules" in the How it counts line opens the panel up here.
  useEffect(() => {
    if (!rules) return;
    const show = () => {
      setOpen(true);
      bar.current?.scrollIntoView({ block: 'start' });
    };
    window.addEventListener(OPEN_RULES, show);
    return () => window.removeEventListener(OPEN_RULES, show);
  }, [rules]);
  const here = useClanRelativePath();
  const counted = useTabBadges();
  const badgeOf = (t: EventStaffTabs['tabs'][number]) => shown(counted[t.href] ?? t.badge);
  const prefix = useClanPrefixValue();
  const router = useRouter();
  const showRules = !!rules || hasRules;
  if (!tabs.team && !tabs.stats && !tabs.live && !tabs.moderate && !showRules && !staff) return null;

  // With the staff's half the bar holds up to ten tabs: closer together, so they fit a laptop.
  const tab = `flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 ${staff ? 'px-2.5' : 'px-3.5'} py-2.5 text-sm font-semibold transition-colors`;
  const on = `${tab} border-gold text-gold`;
  const idle = `${tab} border-transparent text-text-muted hover:text-foreground`;
  const base = `/events/${eventId}`;
  // The Board tab is lit on every one of the board's modes: Manage and Edit are the board too.
  const board = staff?.board;
  const boardLit = active === 'staff' && !!board && [board.manage, board.edit].some((h) => h && h.split('?')[0] === here);

  const moreItems = staff
    ? [
        ...(tabs.moderate ? [{ label: 'Moderate chat', onClick: () => router.push(withClanPrefix(prefix, `${base}/chat`)) }] : []),
        ...staff.more.map((t) => ({ label: t.label, onClick: () => router.push(withClanPrefix(prefix, t.href)) })),
      ]
    : [];
  const moreLit = !!staff && (staff.more.some((t) => isActive(here, t)) || active === 'chat');
  const waiting = !!staff && staff.tabs.some((t) => t.attn && badgeOf(t) != null);

  return (
    <div ref={bar} id={rules ? 'rules' : undefined} className="mb-6 scroll-mt-20">
      {/* "More" sits outside the strip: inside it, it scrolled out of view and its menu was clipped. */}
      <div className="flex items-stretch border-b border-card-border">
      <ScrollStrip
        aria-label="Event pages"
        className="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {active === 'board' ? (
          rules && open ? (
            <button type="button" onClick={() => setOpen(false)} className={idle}>
              <Icon d={BOARD} />
              Board
            </button>
          ) : (
            <span className={on} aria-current="page">
              <Icon d={BOARD} />
              Board
            </span>
          )
        ) : boardLit ? (
          <span className={on} aria-current="page">
            <Icon d={BOARD} />
            Board
          </span>
        ) : (
          // Staff's Board opens on their mode for this stage (lib/eventStaffTabs BoardModes).
          <ClanLink prefetch={false} href={staff?.board?.landing ?? base} className={idle}>
            <Icon d={BOARD} />
            Board
          </ClanLink>
        )}
        {tabs.team && (
          <ClanLink prefetch={false} href={`${base}/teams/${tabs.team.teamId}`} className={active === 'team' ? on : idle} aria-current={active === 'team' ? 'page' : undefined}>
            <Icon d={TEAM} />
            {tabs.team.label}
          </ClanLink>
        )}
        {tabs.live && (
          <ClanLink prefetch={false} href={`${base}/live`} className={active === 'live' ? on : idle} aria-current={active === 'live' ? 'page' : undefined}>
            <Icon d="M4 5h16v11H9l-5 4z" />
            Feed &amp; chat
            {tabs.unread && (
              <span className="rounded-full bg-accent-green/15 px-1.5 py-px text-[11px] font-semibold text-accent-green-light">
                {tabs.unreadCount > 99 ? '99+' : tabs.unreadCount} new
              </span>
            )}
          </ClanLink>
        )}
        {tabs.stats && (
          <ClanLink prefetch={false} href={`${base}/stats`} className={active === 'stats' ? on : idle} aria-current={active === 'stats' ? 'page' : undefined}>
            <Icon d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
            Stats
          </ClanLink>
        )}
        {rules ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="event-rules-panel"
            className={open ? on : idle}
          >
            <Icon d={RULES} />
            Rules
          </button>
        ) : (
          hasRules && (
            <ClanLink prefetch={false} href={`${base}?rules=1#rules`} className={idle}>
              <Icon d={RULES} />
              Rules
            </ClanLink>
          )
        )}
        {staff && (
          <>
            {/* Players see the tabs before this line; what is after it is for the people running it. */}
            <span aria-hidden className="mx-1.5 my-2 w-px shrink-0 bg-card-border" title="Only staff see the tabs after this line" />
            {staff.tabs.map((t) => {
              const lit = isActive(here, t);
              const badge = badgeOf(t);
              return (
                <ClanLink
                  key={t.href}
                  prefetch={false}
                  href={t.href}
                  aria-current={lit ? 'page' : undefined}
                  className={lit ? on : idle}
                >
                  {t.label}
                  {badge != null && (
                    <span className={`rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums ${t.attn ? 'bg-yellow-500/20 text-yellow-300' : 'bg-white/[0.06] text-text-muted'}`}>
                      {badge}
                    </span>
                  )}
                </ClanLink>
              );
            })}
          </>
        )}
        {/* Staff with their own tabs find Moderate under More: the bar has no room left for it. */}
        {tabs.moderate && !staff && (
          <ClanLink
 prefetch={false}
            href={`${base}/chat`}
            title="Staff only: delete messages, time out or ban players, pause the chat"
            aria-current={active === 'chat' ? 'page' : undefined}
            className={`${tab} ml-auto ${
              active === 'chat' ? 'border-sky-300 text-sky-200' : 'border-transparent text-sky-300/80 hover:text-sky-200'
            }`}
          >
            <Icon d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
            Moderate
          </ClanLink>
        )}
      </ScrollStrip>
      {staff && moreItems.length > 0 && (
        <span className={`hidden shrink-0 items-center pl-2 lg:flex ${moreLit ? '[&_button]:text-gold' : ''}`}>
          <ActionMenu label="More" align="right" items={moreItems} />
        </span>
      )}
      {/* A phone shows three or four tabs and nothing says the rest are to the side, so its menu lists
          the staff's pages too, with what is waiting on each. */}
      {staff && staff.tabs.length + moreItems.length > 0 && (
        <span className={`flex shrink-0 items-center pl-2 lg:hidden ${moreLit || staff.tabs.some((t) => isActive(here, t)) ? '[&_button]:text-gold' : ''}`}>
          <ActionMenu
            label={
              <>
                More
                {waiting && <span aria-label="Something is waiting on you" className="h-1.5 w-1.5 rounded-full bg-yellow-400" />}
              </>
            }
            align="right"
            items={[
              ...staff.tabs.map((t) => ({
                label: badgeOf(t) != null ? `${t.label} (${badgeOf(t)})` : t.label,
                variant: isActive(here, t) ? ('gold' as const) : undefined,
                onClick: () => router.push(withClanPrefix(prefix, t.href)),
              })),
              ...moreItems.map((m, i) => ({ ...m, separatorBefore: i === 0 && staff.tabs.length > 0 })),
            ]}
          />
        </span>
      )}
      </div>
      {rules && open && (
        <div id="event-rules-panel" className="rounded-b-xl border border-t-0 border-card-border bg-card-bg p-4">
          {rules}
        </div>
      )}
    </div>
  );
}

/** The number or word beside a staff tab, or null when it has nothing to say. */
const shown = (badge: EventStaffTabs['tabs'][number]['badge']) => (badge != null && badge !== 0 && badge !== '' && badge !== 'none' ? badge : null);

const BOARD = 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z';
const TEAM = 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.3M18 14.3c2.2.8 3.5 2.9 3.5 5.7';
const RULES = 'M4 6h16M4 12h10M4 18h7';

function Icon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className="h-4 w-4 fill-none stroke-current"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}
