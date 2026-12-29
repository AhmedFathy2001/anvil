/**
 * The platform's part of the side panel (components/shell/AppRail), on /staff.
 *
 * Seven rows: Today, Inbox, Clans, Boards, People, Money, Tools. Inbox is every queue that fills by itself
 * (feedback, reports, streams, requests, errors), one row with one count and a tab strip on the page
 * (app/staff/_components/StaffSectionTabs). Tools folds the rest. "Find a staff page" reaches every
 * page by name, including the ones with no row at all.
 *
 * Plain data, built from the operator's role and the badge map (lib/staffPending staffBadges), so the
 * root layout draws it with the rest of the panel: it is there on first paint, not filled in later.
 */

import type { SidebarItem } from '@/lib/railTypes';

/** The Inbox's pages, each with the addresses that are tabs of it. */
export const INBOX_TABS: { href: string; label: string; match: string[] }[] = [
  { href: '/staff/feedback', label: 'Feedback', match: ['/staff/feedback', '/staff/surveys'] },
  { href: '/staff/reports', label: 'Reports', match: ['/staff/reports', '/staff/promotions', '/staff/voice-reports'] },
  { href: '/staff/live', label: 'Live streams', match: ['/staff/live'] },
  { href: '/staff/ownership', label: 'Requests', match: ['/staff/ownership', '/staff/webhooks'] },
  { href: '/staff/errors', label: 'Errors', match: ['/staff/errors', '/staff/replay-problems', '/staff/overlays'] },
];

/** The badge map's key for each Inbox tab's count. */
export const INBOX_BADGE_KEY: Record<string, string> = {
  '/staff/feedback': '/staff/feedback',
  '/staff/reports': '/staff/reports',
  '/staff/live': '/staff/live',
  '/staff/ownership': '/staff/ownership',
  '/staff/errors': '/staff/errors',
};

/** Everything in the Inbox, as one count. */
export function inboxCount(badges: Record<string, number>): number {
  return INBOX_TABS.reduce((n, t) => n + (badges[INBOX_BADGE_KEY[t.href]] ?? 0), 0);
}

export interface PlatformTool {
  href: string;
  label: string;
  alsoMatch?: string[];
}

/** The tools by what they are for: the Tools page's sections and the row's own headings. Analytics is platform root's alone. */
export function platformToolGroups(isRoot: boolean): { label: string; tools: PlatformTool[] }[] {
  return [
    {
      label: 'Content',
      tools: [
        { href: '/staff/prepared', label: 'Prepared spaces' },
        { href: '/staff/guides', label: 'Library', alsoMatch: ['/staff/library'] },
        { href: '/staff/discover', label: 'Discover tips' },
        { href: '/staff/lab', label: 'Tile lab' },
      ],
    },
    {
      label: 'Messages',
      tools: [
        { href: '/staff/releases', label: 'Releases' },
        { href: '/staff/notices', label: 'Notices' },
        { href: '/staff/discord', label: 'Discord & chat', alsoMatch: ['/staff/event-chat'] },
      ],
    },
    {
      label: 'Switches',
      tools: [
        { href: '/staff/rollouts', label: 'Event type rollout' },
        { href: '/staff/recording', label: 'Recording and live' },
        { href: '/staff/highlights', label: 'Stream highlights' },
        { href: '/staff/chat-patterns', label: 'Chat lines', alsoMatch: ['/staff/mode-lines'] },
      ],
    },
    {
      label: 'System',
      tools: [
        { href: '/staff/health', label: 'Health' },
        ...(isRoot ? [{ href: '/staff/analytics', label: 'Analytics' }] : []),
        { href: '/staff/audit', label: 'Operator log' },
      ],
    },
  ];
}

/** Every tool, in the order the Tools row lists them. */
export function platformTools(isRoot: boolean): PlatformTool[] {
  return platformToolGroups(isRoot).flatMap((g) => g.tools);
}

/** The seven rows. */
export function platformRows(isRoot: boolean, badges: Record<string, number>): SidebarItem[] {
  const tools = platformTools(isRoot);
  const toolBadge = (badges['/staff/guides'] ?? 0) + (badges['/staff/prepared'] ?? 0);
  return [
    { href: '/staff', label: 'Today', icon: '', line: 'today', badge: badges['/staff'], attn: true },
    {
      href: '/staff/inbox',
      label: 'Inbox',
      icon: '',
      line: 'inbox',
      badge: inboxCount(badges),
      attn: true,
      matchPrefix: true,
      alsoMatch: INBOX_TABS.flatMap((t) => t.match),
    },
    { href: '/staff/clans', label: 'Clans', icon: '', line: 'clans', badge: badges['/staff/clans'], attn: true, matchPrefix: true, alsoMatch: ['/staff/ghost-clans', '/staff/servers'] },
    { href: '/staff/boards', label: 'Boards', icon: '', line: 'boards', matchPrefix: true },
    { href: '/staff/people', label: 'People', icon: '', line: 'people', matchPrefix: true },
    // Money is platform root's alone (lib/ownerAccess); without root the subscriptions list stands by itself.
    isRoot
      ? { href: '/staff/money', label: 'Money', icon: '', line: 'money', matchPrefix: true, alsoMatch: ['/staff/subscriptions'] }
      : { href: '/staff/subscriptions', label: 'Subscriptions', icon: '', line: 'money', matchPrefix: true },
    {
      href: '/staff/tools',
      label: 'Tools',
      icon: '',
      line: 'tools',
      badge: toolBadge || undefined,
      matchPrefix: true,
      alsoMatch: tools.flatMap((t) => [t.href, ...(t.alsoMatch ?? [])]),
      children: platformToolGroups(isRoot).flatMap((g) => g.tools.map((t, i) => ({ href: t.href, label: t.label, section: i === 0 ? g.label : undefined }))),
    },
  ];
}

export interface StaffPage {
  href: string;
  label: string;
  /** Where it sits, said beside it in the results: "Inbox", "Tools". */
  where: string;
  /** Other words it is found by. */
  words?: string;
}

/**
 * Every staff page somebody might type the name of: the rows, their tabs, the tools, and the pages
 * no row lists (lab scenarios, guide categories, find a person).
 */
export function staffPages(isRoot: boolean): StaffPage[] {
  return [
    { href: '/staff', label: 'Today', where: 'Platform', words: 'home name disputes' },
    { href: '/staff/boards', label: 'Clan boards', where: 'Boards', words: 'bingo events manage' },
    { href: '/staff/boards?tab=competitions', label: 'Competitions', where: 'Boards', words: 'weekly sotw botw skill boss week hunt rush' },
    { href: '/staff/boards?tab=goals', label: 'Goal boards', where: 'Boards', words: 'goals character' },
    { href: '/staff/boards?tab=prepared', label: 'Prepared goal boards', where: 'Boards', words: 'creator unclaimed oda' },
    { href: '/staff/feedback', label: 'Feedback and bugs', where: 'Inbox' },
    { href: '/staff/surveys', label: 'Surveys', where: 'Inbox' },
    { href: '/staff/reports', label: 'Character reports', where: 'Inbox' },
    { href: '/staff/promotions', label: 'Viewer reports', where: 'Inbox', words: 'promotions' },
    { href: '/staff/voice-reports', label: 'Voice reports', where: 'Inbox' },
    { href: '/staff/live', label: 'Live streams', where: 'Inbox', words: 'stream ban' },
    { href: '/staff/ownership', label: 'Ownership transfers', where: 'Inbox', words: 'requests' },
    { href: '/staff/webhooks', label: 'Shared webhooks', where: 'Inbox', words: 'requests discord' },
    { href: '/staff/errors', label: 'Server errors', where: 'Inbox' },
    { href: '/staff/replay-problems', label: 'Replay problems', where: 'Inbox' },
    { href: '/staff/overlays', label: 'Overlays not drawn', where: 'Inbox' },
    { href: '/staff/clans', label: 'Clans on Anvil', where: 'Clans', words: 'billing' },
    { href: '/staff/ghost-clans', label: 'Ghost clans', where: 'Clans' },
    { href: '/staff/servers', label: 'Discord servers', where: 'Clans' },
    { href: '/staff/people', label: 'People', where: 'People', words: 'users' },
    { href: '/staff/people/find', label: 'Find a person', where: 'People', words: 'search user rsn discord' },
    ...(isRoot
      ? [
          { href: '/staff/money', label: 'Money', where: 'Money', words: 'revenue' },
          { href: '/staff/subscriptions', label: 'Subscriptions', where: 'Money', words: 'supporters paying' },
        ]
      : [{ href: '/staff/subscriptions', label: 'Subscriptions', where: 'Money', words: 'supporters paying' }]),
    ...platformTools(isRoot).map((t) => ({ href: t.href, label: t.label, where: 'Tools' })),
    { href: '/staff/library', label: 'Task and board library', where: 'Tools', words: 'templates' },
    { href: '/staff/guides/proposals', label: 'Guide proposals', where: 'Tools', words: 'library' },
    { href: '/staff/guides/categories', label: 'Guide categories', where: 'Tools', words: 'library' },
    { href: '/staff/guides/gear', label: 'Guide gear', where: 'Tools', words: 'library items' },
    { href: '/staff/event-chat', label: 'Event chat', where: 'Tools', words: 'plugin' },
    { href: '/staff/mode-lines', label: 'Game-mode lines', where: 'Tools', words: 'chat' },
    { href: '/staff/lab/scenarios', label: 'Lab scenarios', where: 'Tools', words: 'tile lab test' },
    { href: '/staff/lab/people', label: 'Lab test people', where: 'Tools', words: 'tile lab view as' },
    { href: '/staff/lab/supporter', label: 'Lab supporter tiers', where: 'Tools', words: 'tile lab' },
  ];
}

/** The pages whose name, place or words hold every word typed, best first. */
export function findStaffPages(pages: StaffPage[], query: string): StaffPage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = pages
    .map((p) => {
      const label = p.label.toLowerCase();
      const all = `${label} ${p.where.toLowerCase()} ${p.words ?? ''} ${p.href}`;
      if (!words.every((w) => all.includes(w))) return null;
      const score = label.startsWith(words[0]) ? 0 : label.includes(words[0]) ? 1 : 2;
      return { p, score };
    })
    .filter((x): x is { p: StaffPage; score: number } => !!x);
  scored.sort((a, b) => a.score - b.score);
  return scored.map((x) => x.p);
}
