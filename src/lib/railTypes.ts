/**
 * The shape of everything listed in the app rail (components/shell/AppRail): the clan's pages, the
 * staff group, and a section a page adds for itself (an event's own pages, the platform's).
 * Plain data, so a server layout can build it and hand it to the client rail.
 */

import type { SpriteName } from '@/components/ItemSlot';
export type LineIcon = 'today' | 'inbox' | 'clans' | 'boards' | 'people' | 'money' | 'tools';

export interface SidebarItem {
  href: string;
  label: string;
  /** Emoji fallback. Ignored when `sprite` is set. */
  icon: string;
  /** A line icon drawn like the clan rows' (components/shell/RailGroups LINE_ICONS), over `icon`. */
  line?: LineIcon;
  /** An OSRS item sprite standing for the page (see components/ItemSlot). */
  sprite?: SpriteName;
  /** A number badge (hidden at 0) or a short word — 'read-only', '0 of 8', 'unpaid'. */
  badge?: number | string;
  /** Amber badge: this one is waiting on someone. */
  attn?: boolean;
  /** Reachable, but not part of the job at hand — an event's Payouts before it has ended. */
  quiet?: boolean;
  matchPrefix?: boolean; // highlight when pathname starts with href
  /** Sub-paths that have their own item, so this one shouldn't light up there too. */
  exclude?: string[];
  /** Other path prefixes that belong to this item — a hub whose tabs live at other addresses. */
  alsoMatch?: string[];
  /**
   * A hub's own pages, listed indented under it: always while you are inside the hub, and on demand
   * (the chevron) from anywhere else. A tabbed hub hides what it holds behind one word, so its tabs
   * are named here without each becoming a top-level item.
   */
  children?: SidebarChild[];
  /** A pattern (RegExp source) for pages deep inside the hub where its children stay folded. */
  kidsStepAsideUnder?: string;
  /**
   * The clan row this staff page takes the place of (components/shell/AppRail): staff see the same
   * rows as a member, in the same order, each pointing at the page they run it from. Unset = an extra
   * row under the fixed ones (a co-hosted board).
   */
  row?: ClanRow;
}

/** The clan's rows, in the order the rail always draws them. */
export const CLAN_ROWS = ['home', 'todo', 'events', 'people', 'guides', 'team', 'money', 'settings'] as const;
export type ClanRow = (typeof CLAN_ROWS)[number];

/**
 * Clan pages that belong to the Events row without living under /events: a competition's standings and
 * a clan event. Without them the panel fell back to the top list on those pages.
 */
export const EVENTS_ALSO = ['/weekly', '/clan-events'];

export interface SidebarChild {
  href: string;
  label: string;
  /** Lit only on exactly this path — the hub's first tab shares its address with the hub. */
  exact?: boolean;
  /** A count (hidden at 0), as on a rail row. */
  badge?: number;
  /** Amber count: waiting on someone. */
  attn?: boolean;
  /** A small heading this one starts, in a staff row's menu: "Running now", "Tools". */
  section?: string;
  /** Other path prefixes that light this one up (the Calendar's weekly pages). */
  alsoMatch?: string[];
  /** Sub-paths that have their own entry, so this one stays dark there. */
  exclude?: string[];
}

export interface SidebarGroup {
  label: string;
  items: SidebarItem[];
}

