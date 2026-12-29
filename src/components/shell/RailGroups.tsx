'use client';

import { useState } from 'react';
import ClanLink from '@/components/ClanLink';
import { Sprite } from '@/components/ItemSlot';
import type { LineIcon, SidebarChild, SidebarGroup, SidebarItem } from '@/lib/railTypes';

/**
 * `here` is `path` or a page under it — by whole path segments, so Clan settings (/admin/clan) is not
 * lit on Clan events (/admin/clan-events), which a plain startsWith matched.
 */
export function under(here: string, path: string): boolean {
  return here === path || here.startsWith(path.endsWith('/') ? path : `${path}/`);
}

export function isActive(here: string, item: SidebarItem): boolean {
  return (
    ((item.matchPrefix ? under(here, item.href) : here === item.href) || !!item.alsoMatch?.some((x) => under(here, x))) &&
    !item.exclude?.some((x) => under(here, x))
  );
}

/** Is a row's menu entry the page you are on (see SidebarChild exact, alsoMatch, exclude). */
export function childOn(here: string, kid: SidebarChild): boolean {
  return ((kid.exact ? here === kid.href : under(here, kid.href)) || !!kid.alsoMatch?.some((x) => under(here, x))) && !kid.exclude?.some((x) => under(here, x));
}

/** One rail row's classes: the lit one wears the gold edge, the rest are quiet until hovered. */
export function rowClass(active: boolean, quiet = false): string {
  return `flex min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors max-lg:min-h-11 ${
    active
      ? 'bg-gold/[0.09] text-gold shadow-[inset_2px_0_0_var(--gold)]'
      : quiet
        ? 'text-text-muted/55 hover:bg-brown-light hover:text-foreground'
        : 'text-text-muted hover:bg-brown-light hover:text-foreground'
  }`;
}

const LINE_ICONS: Record<LineIcon, string> = {
  today: 'M8 2.2a5.8 5.8 0 100 11.6A5.8 5.8 0 008 2.2zM8 4.8V8l2.2 1.4',
  inbox: 'M2.5 9l1.7-5.5h7.6L13.5 9v3.5a1 1 0 01-1 1h-9a1 1 0 01-1-1V9zM2.5 9h3l1 1.8h3l1-1.8h3',
  clans: 'M3 13.5V3h2v1.8h2V3h2v1.8h2V3h2v10.5H3zM6.5 13.5v-3a1.5 1.5 0 013 0v3',
  boards: 'M2.8 2.8h4v4h-4zM9.2 2.8h4v4h-4zM2.8 9.2h4v4h-4zM9.2 9.2h4v4h-4z',
  people: 'M8 3.1a2.4 2.4 0 100 4.8 2.4 2.4 0 000-4.8zM2.8 13.2c.5-2.5 2.6-3.8 5.2-3.8s4.7 1.3 5.2 3.8',
  money: 'M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v6M9.8 6.1C9.4 5.7 8.8 5.5 8 5.5c-1 0-1.7.5-1.7 1.2 0 1.6 3.4.9 3.4 2.6 0 .7-.7 1.2-1.7 1.2-.8 0-1.4-.3-1.8-.8',
  tools: 'M9.6 6.4a3 3 0 013.7-3.9l-1.8 1.8.4 1.4 1.4.4 1.2-1.2a3 3 0 01-4.1 3.2L5.6 13a1.5 1.5 0 01-2.2-2.2l6.2-4.4z',
};

/** A group's heading: small caps, the same voice in every group so the rail reads as one list. */
export function RailHeading({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-2.5 pb-1 pt-1">
      <span className="min-w-0 truncate font-mono text-[10px] uppercase tracking-[0.16em] text-text-dim">{children}</span>
      {aside && <span className="ml-auto shrink-0">{aside}</span>}
    </div>
  );
}

export function RailBadge({ value, attn }: { value: number | string | undefined; attn?: boolean }) {
  if (value == null || value === 0 || value === '') return null;
  return (
    <span
      className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
        attn ? 'bg-yellow-500/20 text-yellow-400' : 'bg-white/[0.06] text-text-muted'
      }`}
    >
      {value}
    </span>
  );
}

/**
 * A list of rail rows, with a hub's own pages indented under it: always while you are inside the hub,
 * and on demand (the chevron) from anywhere else.
 */
export function RailItems({
  items,
  here,
  live,
}: {
  items: SidebarItem[];
  here: string;
  /** Live badge counts by href, over the ones the items came with (see AdminSidebar badgeFeed). */
  live?: Record<string, number> | null;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (href: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  return (
    <ul className="flex flex-col gap-px">
      {items.map((item) => {
        const active = isActive(here, item);
        const kids = item.children ?? [];
        // Inside one of the hub's own things (a single event), its list of pages steps aside for that
        // thing's own section of the rail (see RailSlot), which would otherwise be pushed off screen.
        const deep = !!item.kidsStepAsideUnder && new RegExp(item.kidsStepAsideUnder).test(here);
        const showKids = kids.length > 0 && ((active && !deep) || expanded.has(item.href));
        const n = live?.[item.href];
        const badge = typeof n === 'number' ? n : item.badge;
        return (
          <li key={item.href} className="relative">
            <ClanLink prefetch={false} href={item.href} aria-current={active ? 'page' : undefined} className={rowClass(active, item.quiet)}>
              <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center ${active ? '' : 'opacity-75 saturate-[.7]'}`}>
                {item.sprite ? (
                  <Sprite name={item.sprite} className="h-auto max-h-[18px] w-auto max-w-[18px]" />
                ) : item.line ? (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={LINE_ICONS[item.line]} />
                  </svg>
                ) : (
                  <span className="text-[13px] leading-none">{item.icon}</span>
                )}
              </span>
              <span className="truncate">{item.label}</span>
              <RailBadge value={badge} attn={item.attn} />
              {kids.length > 0 && (!active || deep) && <span aria-hidden className="w-5 shrink-0" />}
            </ClanLink>
            {kids.length > 0 && (!active || deep) && (
              <button
                type="button"
                onClick={() => toggle(item.href)}
                aria-expanded={showKids}
                aria-label={`${showKids ? 'Hide' : 'Show'} the pages in ${item.label}`}
                className="absolute right-0.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-text-dim hover:bg-brown-light hover:text-gold max-lg:h-10 max-lg:w-10"
              >
                <span aria-hidden className={`text-base leading-none transition-transform ${showKids ? 'rotate-90' : ''}`}>
                  ›
                </span>
              </button>
            )}
            {showKids && (
              <ul className="mb-1 ml-[19px] mt-px flex flex-col gap-px border-l border-card-border pl-2">
                {kids.map((kid) => {
                  const on = childOn(here, kid);
                  return (
                    <li key={kid.href}>
                      {kid.section && <div className="px-2.5 pb-0.5 pt-1.5 text-[10.5px] text-text-dim">{kid.section}</div>}
                      <ClanLink
                        prefetch={false}
                        href={kid.href}
                        aria-current={on ? 'page' : undefined}
                        className={`flex items-center rounded-md px-2.5 py-1 text-[13px] transition-colors max-lg:min-h-10 ${
                          on ? 'bg-gold/10 text-gold-light' : 'text-text-muted hover:bg-brown-light hover:text-foreground'
                        }`}
                      >
                        {kid.label}
                      </ClanLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Several titled groups, as a section of the rail. */
export function RailGroupList({ groups, here, live }: { groups: SidebarGroup[]; here: string; live?: Record<string, number> | null }) {
  return (
    <>
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col">
          <RailHeading>{g.label}</RailHeading>
          <RailItems items={g.items} here={here} live={live} />
        </div>
      ))}
    </>
  );
}
