'use client';

import { useEffect, useState } from 'react';
import { useClanRelativePath } from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import type { SupporterStyle } from '@/lib/supporterStyle';
import type { SupporterTierId } from '@/lib/supporterTiers';
import { RailSection } from '@/components/shell/RailSlot';
import { RailGroupList } from '@/components/shell/RailGroups';

import type { SidebarChild, SidebarGroup, SidebarItem } from '@/lib/railTypes';
export type { SidebarChild, SidebarGroup, SidebarItem };

interface Props {
  groups: SidebarGroup[];
  user?: {
    displayName: string;
    role: string;
    avatarUrl: string | null;
    /** Their Anvil Supporter flair, if they have one: the same star and colours they show everywhere else. */
    supporter?: { tier: SupporterTierId; style: SupporterStyle | null } | null;
  };
  /**
   * 'clan' is the shell's own nav. It hides itself inside a specific event, because that event's
   * layout renders its own rail — and it MUST be decided here, in a client component, rather than
   * in the shell layout: a parent layout doesn't re-render when you navigate between its children,
   * so a server-side decision would keep showing the first event you opened.
   */
  scope?: 'clan' | 'event';
  /** Event rails title themselves with the event rather than the signed-in user. */
  header?: { title: string; subtitle: string };
  /** The one "make something" action, above the groups — "+ New event". */
  primary?: { href: string; label: string };
  /** Where "Admin guide" at the foot of the rail goes. Omitted = no link. */
  guideHref?: string;
  /** The link's words — "Admin guide" for a clan, "Creator guide" for a creator space. */
  guideLabel?: string;
  /** Show the "Search settings" trigger (the dialog itself is mounted by the admin layout). */
  search?: boolean;
  /**
   * An address that answers `{ [href]: count }`: the badges are then kept live from it, over the ones
   * the items came with. The layout that builds this rail renders once, so a count it was drawn with
   * stayed until a full reload, after the queue behind it had been cleared.
   */
  badgeFeed?: string;
}




/**
 * The feed's counts, read when the page changes, when the tab is looked at again, every half minute,
 * and just after any staff request finishes (clearing a queue is one), so a badge follows what was
 * done without a reload. Null until the first answer: the items' own badges show meanwhile.
 */
function useLiveBadges(feed: string | undefined, here: string): Record<string, number> | null {
  const [live, setLive] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!feed) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      try {
        const res = await clanFetch(feed, { cache: 'no-store' });
        if (!res.ok || stopped) return;
        setLive((await res.json()) as Record<string, number>);
      } catch {
        /* the next read tries again */
      }
    };
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void read(), 500);
    };
    void read();
    const every = setInterval(() => document.visibilityState === 'visible' && void read(), 30_000);
    const onVisible = () => document.visibilityState === 'visible' && soon();
    document.addEventListener('visibilitychange', onVisible);
    // Another request to the staff API just finished: whatever it did may have moved a count.
    let watch: PerformanceObserver | null = null;
    try {
      watch = new PerformanceObserver((list) => {
        if (list.getEntries().some((e) => e.name.includes('/api/staff/') && !e.name.includes(feed))) soon();
      });
      watch.observe({ type: 'resource', buffered: false });
    } catch {
      /* no observer in this browser: the half-minute read still runs */
    }
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      clearInterval(every);
      document.removeEventListener('visibilitychange', onVisible);
      watch?.disconnect();
    };
  }, [feed, here]);
  return live;
}



/**
 * A page's own section of the app rail: an event's pages, a weekly competition's, the platform's.
 *
 * This used to be a whole second sidebar. The clan's admin menu sat in it, and inside an event the
 * event's menu replaced it, beside a clan top bar that was a third menu. The rail is the one menu now
 * (components/shell/AppRail), and this hands it the section that belongs to the page on screen, under
 * the clan's pages and what you run there. On a phone it is in the same drawer.
 */
export default function AdminSidebar({ groups, header, badgeFeed, plain = false }: Props & { plain?: boolean }) {
  const here = useClanRelativePath();
  const live = useLiveBadges(badgeFeed, here);
  return (
    <RailSection>
      <div className={plain ? 'flex flex-col gap-3' : 'flex flex-col gap-3 rounded-lg border border-gold/20 bg-gold/[0.04] p-1.5 pb-2'}>
        {header && (
          <div className="px-2 pt-1">
            <div className="truncate text-[13.5px] font-semibold text-gold-light">{header.title}</div>
            <div className="mt-0.5 truncate text-[10px] uppercase tracking-wide text-text-muted">{header.subtitle}</div>
          </div>
        )}
        <RailGroupList groups={groups} here={here} live={live} />
      </div>
    </RailSection>
  );
}
