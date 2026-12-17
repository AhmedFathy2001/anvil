import { db } from '@/db';
import { clanRoster, cofferEntries, events as eventsTable, weeklyCompetitions } from '@/db/schema';
import { and, asc, count, eq, gt, isNull, ne, or, sql } from 'drizzle-orm';
import type { UserPayload } from '@/lib/auth';
import type { ClanContext } from '@/lib/clanContext';
import type { SidebarChild, SidebarGroup, SidebarItem } from '@/lib/railTypes';
import { redirectFor } from '@/lib/adminAccess';
import { atLeast, holdsModeratorTier, isStaffRole } from '@/lib/clanRoles';
import { rosterClanSeat } from '@/lib/seatScope';
import { getSetupStatus } from '@/lib/setupStatus';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { waitingCount } from '@/lib/clanTrialsDb';
import { notPractice } from '@/lib/practiceScope';
import { weeklyStatus } from '@/lib/weeklyStage';
import { isFriendsHost } from '@/lib/friendEventRules';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { pendingClaimRequests } from '@/lib/claimRequests';
import { pendingUpdateCount } from '@/lib/guides';
import { coHostedBoardLinks } from '@/lib/coHost';
import { getClanFeatures } from '@/lib/clanFeatures';
import { flaggedProofBoards } from '@/lib/flaggedProofs';
import { canPayForPlan } from '@/lib/planPayers';

/**
 * What this person runs in this clan, as the staff part of the app rail.
 *
 * It used to be the admin sidebar, a second menu that only existed under /admin and sat beside the
 * clan's own top bar. The rail is one menu on every page now, so the staff pages are a group in it,
 * there on a player page too: the way back into running the clan is never more than one click.
 *
 * A handful of lines. The ones that hold several pages (Events, Members, Guides, Settings) carry them
 * as `children`: the rail opens them as a menu of their own in place of the list, with a way back,
 * so it gets deeper rather than longer (components/shell/AppRail). Each page keeps its own address.
 *
 * Null for somebody who runs nothing here. Permissions are the same as the admin gate's
 * (lib/adminAccess); every page also checks for itself.
 */
export interface StaffNav {
  /** "Run Iron Forge", "Run your space". */
  label: string;
  /** Their grant here, said under their name: owner, admin, board editor… */
  role: string;
  items: SidebarItem[];
  /** The one "make something" action: + New event. */
  primary?: { href: string; label: string };
  /** How running it works, at the foot of the group: the admin guide, or the creators one. */
  guide?: { href: string; label: string };
}

export async function staffNavFor(session: UserPayload | null, clan: ClanContext | null): Promise<StaffNav | null> {
  if (!session || !clan || isGoalsHost(clan)) return null;
  const isStaffHere = isStaffRole(session.role) || session.canEditTiles || session.canEditGuides;
  if (!isStaffHere) return null;

  const access = {
    role: session.role,
    canEditTiles: session.canEditTiles,
    editorScope: session.editorScope,
    canEditGuides: session.canEditGuides,
    treasurerScope: session.treasurerScope,
  };
  const creator = isCreatorSpace(clan);
  const isAdmin = atLeast(session.role, 'admin');
  const label = `Run ${creator ? 'your space' : clan.name}`;

  // A FRIENDS host has its boards and nothing else (lib/friendEventRules).
  if (isFriendsHost(clan)) {
    return {
      label: 'Your friends events',
      role: 'host',
      items: [{ href: '/admin/events', label: 'Your boards', icon: '🎯', sprite: 'fireCape', matchPrefix: true, row: 'events' }],
      primary: { href: '/admin/events/first', label: '+ New friends event' },
    };
  }

  // A grant without a tier: their whole world is the boards (or guides) they hold.
  const isScopedEditor = !isStaffRole(session.role) && session.canEditTiles;
  const isGuideWriter = !isStaffRole(session.role) && session.canEditGuides;
  const isBoardTreasurer = session.role === 'treasurer' && session.treasurerScope === 'assigned';
  const boardsOnly = isScopedEditor || isBoardTreasurer;

  const cohosted = isBoardTreasurer ? [] : await coHostedBoardLinks(clan.id, session.userId, isScopedEditor);
  const cohostedItems: SidebarItem[] = cohosted.map((b) => ({ href: b.href, label: b.name, icon: '🤝', matchPrefix: true }));

  if (boardsOnly || isGuideWriter) {
    const items: SidebarItem[] = [
      ...(boardsOnly ? [{ href: '/admin/events', label: 'My boards', icon: '🎯', sprite: 'fireCape' as const, matchPrefix: true, row: 'events' as const }] : []),
      ...(isGuideWriter || (isBoardTreasurer && session.canEditGuides)
        ? [{ href: '/admin/guides', label: 'Guides', icon: '📖', sprite: 'graceful' as const, badge: await pendingUpdateCount(clan.id), matchPrefix: true, row: 'guides' as const }]
        : []),
      ...(isScopedEditor ? cohostedItems : []),
    ];
    return {
      label,
      role: isBoardTreasurer ? 'board treasurer' : isScopedEditor && isGuideWriter ? 'board & guide editor' : isScopedEditor ? 'board editor' : 'guide editor',
      items,
    };
  }

  const features = await getClanFeatures(clan.id);
  const canCheckProofs = redirectFor('/admin/proofs', access) === null;
  const canManageEvents = isAdmin || session.canEditTiles;
  const canHandleMoney = isAdmin || session.role === 'treasurer';
  const can = (href: string) => redirectFor(href, access) === null;
  const isModerator = holdsModeratorTier(session);

  const [provisional, claims, flagged, cofferPending, guideUpdates, setup, payer, trialsWaiting, running] = await Promise.all([
    creator
      ? Promise.resolve(0)
      : db
          .select({ c: count() })
          .from(clanRoster)
          .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.provisional, 1), isNull(clanRoster.leftAt), rosterClanSeat()))
          .then((r) => r[0]?.c ?? 0),
    creator ? Promise.resolve(0) : pendingClaimRequests(clan.id).then((r) => r.length),
    canCheckProofs ? flaggedProofBoards(clan.id).then((b) => b.reduce((n, x) => n + x.count, 0)) : Promise.resolve(0),
    canHandleMoney && features.on('coffer')
      ? db
          .select({ c: count() })
          .from(cofferEntries)
          .where(and(eq(cofferEntries.clanId, clan.id), eq(cofferEntries.kind, 'donation'), eq(cofferEntries.status, 'pending')))
          .then((r) => r[0]?.c ?? 0)
      : Promise.resolve(0),
    pendingUpdateCount(clan.id),
    isAdmin ? getSetupStatus(clan.id) : Promise.resolve(null),
    !isAdmin && !creator ? canPayForPlan(clan.id, session.userId) : Promise.resolve(false),
    isModerator && !creator ? waitingCount(clan.id) : Promise.resolve(0),
    canManageEvents ? runningEvents(clan.id) : Promise.resolve([]),
  ]);

  // The events running now, under Events: each opens that event's own pages in the panel.
  const runningKids: SidebarChild[] = running.map((e, i) => ({ href: e.href, label: e.name, ...(i === 0 ? { section: 'Running now' } : {}) }));
  const taskLibrary: SidebarChild | null =
    can('/admin/tile-library') && session.canEditTiles !== false ? { href: '/admin/tile-library', label: 'Task library', section: 'Tools' } : null;

  // TO DO: everything waiting on a person. Flagged proofs are part of it (only the ones the system
  // was unsure about ever need a person), so their count is its badge and their queue one of its pages.
  const todo: SidebarItem = {
    href: '/admin/dashboard',
    label: 'To do',
    icon: '⌂',
    sprite: 'hammer',
    badge: flagged,
    attn: flagged > 0,
    alsoMatch: ['/admin/proofs', '/admin/setup', '/admin/announce'],
    row: 'todo',
  };

  // A creator space: its events, its players, its settings, and nothing about an in-game clan.
  if (creator) {
    return {
      label,
      role: session.role,
      items: [
        todo,
        ...(canManageEvents
          ? [
              {
                href: '/admin/events',
                label: 'Events',
                icon: '🎯',
                sprite: 'fireCape' as const,
                matchPrefix: true,
                alsoMatch: ['/admin/schedule', '/admin/tile-library'],
                row: 'events' as const,
                children: menu([
                  { href: '/admin/events', label: 'All events', exact: true, alsoMatch: ['/admin/events/new', '/admin/events/first'] },
                  can('/admin/schedule') && { href: '/admin/schedule', label: 'Calendar' },
                  ...runningKids,
                  taskLibrary,
                ]),
              },
            ]
          : []),
        {
          href: '/admin/people',
          label: 'Players',
          icon: '🛡️',
          sprite: 'bandos',
          matchPrefix: true,
          row: 'people',
          children: menu([
            { href: '/admin/people', label: 'Players', exact: true },
            isModerator && { href: '/admin/people/viewers', label: 'Past viewers' },
            isAdmin && { href: '/admin/people/staff', label: 'Staff & roles' },
          ]),
        },
        ...(features.on('fees') && canHandleMoney ? [{ href: '/admin/money', label: 'Money', icon: '💰', sprite: 'coins' as const, row: 'money' as const }] : []),
        ...(isAdmin
          ? [
              {
                href: '/admin/space',
                label: 'Settings',
                icon: '🏰',
                sprite: 'zenyte' as const,
                matchPrefix: true,
                alsoMatch: ['/admin/integrations', '/admin/guides'],
                row: 'settings' as const,
                children: menu([
                  can('/admin/space') && { href: '/admin/space', label: 'Space settings' },
                  can('/admin/integrations') && { href: '/admin/integrations', label: 'Discord' },
                  can('/admin/guides') && { href: '/admin/guides', label: 'Guides', badge: guideUpdates },
                ]),
              },
            ]
          : []),
      ],
      primary: isAdmin ? { href: '/admin/events/new', label: '+ New event' } : undefined,
      guide: { href: '/guide/creators', label: 'Creator guide' },
    };
  }

  // EVENTS: what members see, then the staff pages (EventsTabs' tabs: a tab shows to whoever the
  // admin gate lets open it), the events running now, and the tools.
  const clanEventsTab = can('/admin/clan-events') && !can('/admin/events');
  const events: SidebarItem = {
    href: canManageEvents ? '/admin/events' : '/admin/schedule',
    label: 'Events',
    icon: '🎯',
    sprite: 'fireCape',
    matchPrefix: true,
    alsoMatch: ['/admin/schedule', '/admin/weekly', '/admin/clan-events', '/admin/tile-library', '/admin/cohosted'],
    row: 'events',
    children: menu([
      { href: '/events', label: 'Events' },
      can('/admin/events') && {
        href: '/admin/events',
        label: 'Manage events',
        exact: true,
        alsoMatch: ['/admin/events/new', '/admin/events/first', '/admin/cohosted', ...(clanEventsTab ? [] : ['/admin/clan-events'])],
      },
      can('/admin/schedule') && { href: '/admin/schedule', label: 'Calendar', alsoMatch: ['/admin/weekly'] },
      clanEventsTab && { href: '/admin/clan-events', label: 'Clan events' },
      ...runningKids,
      taskLibrary,
    ]),
  };

  const people: SidebarItem = {
    href: '/admin/people',
    label: 'Members',
    icon: '🛡️',
    sprite: 'bandos',
    badge: provisional + claims + trialsWaiting,
    attn: provisional + claims + trialsWaiting > 0,
    matchPrefix: true,
    row: 'people',
    // MEMBERS: the public leaderboard first, then the roster and its jobs (app/admin/people/layout's
    // tabs, shown to the same people).
    children: menu([
      { href: '/members', label: 'Members' },
      { href: '/admin/people', label: 'Manage members', exact: true },
      isModerator && streamsEvents(clan) && { href: '/admin/people/viewers', label: 'Past viewers' },
      { href: '/admin/people/needs-review', label: 'Needs review', badge: provisional + claims, attn: provisional + claims > 0 },
      isModerator && { href: '/admin/people/trials', label: 'Trials', badge: trialsWaiting, attn: trialsWaiting > 0 },
      isAdmin && { href: '/admin/people/ranks', label: 'Rank-ups' },
      isModerator && { href: '/admin/people/points', label: 'Clan points' },
      isAdmin && { href: '/admin/people/staff', label: 'Staff & roles' },
      isAdmin && { href: '/admin/people/access', label: 'Who can join' },
    ]),
  };

  // GUIDES: the clan's guides, and managing them for whoever may.
  const guides: SidebarItem[] = can('/admin/guides')
    ? [
        {
          href: '/admin/guides',
          label: 'Guides',
          icon: '📖',
          sprite: 'graceful',
          badge: guideUpdates,
          matchPrefix: true,
          row: 'guides',
          children: menu([
            { href: '/guides', label: 'Guides' },
            { href: '/admin/guides', label: 'Manage guides', badge: guideUpdates },
          ]),
        },
      ]
    : [];

  const money: SidebarItem[] =
    canHandleMoney && (features.on('coffer') || features.on('fees'))
      ? // ONE PAGE: the clan's Coffer, with the treasurer's part under the pot (app/coffer).
        [{ href: '/coffer', label: 'Coffer', icon: '💰', sprite: 'coins', badge: cofferPending, attn: cofferPending > 0, alsoMatch: ['/admin/money', '/admin/coffer', '/admin/fees'], row: 'money' }]
      : [];

  // SETTINGS: everything set once and rarely touched. Its tabs (app/admin/clan/ClanSettingsHeader)
  // show what this person may open; the line goes to the first of them.
  const setupOpen = !!setup && !(setup.guide ? setup.guide.complete : setup.allDone) && !setup.dismissed;
  const settingsPaths = ['/admin/clan', '/admin/features', '/admin/rules', '/admin/integrations', '/admin/plan', '/admin/clan/audit'];
  const firstSetting = isAdmin ? '/admin/clan' : payer ? '/admin/plan' : '/admin/clan/audit';
  const settings: SidebarItem = {
    href: firstSetting,
    label: 'Settings',
    icon: '🏰',
    sprite: 'zenyte',
    badge: guides.length ? 0 : guideUpdates,
    matchPrefix: true,
    alsoMatch: guides.length ? settingsPaths : [...settingsPaths, '/admin/guides'],
    exclude: ['/admin/clan-events'],
    row: 'settings',
    // ClanSettingsHeader's tabs, shown to the same people; Guides has its own row.
    children: menu([
      can('/admin/features') && { href: '/admin/clan', label: 'Clan profile', exclude: ['/admin/clan/boosts', '/admin/clan/audit'] },
      can('/admin/features') && { href: '/admin/features', label: 'Features' },
      can('/admin/rules') && { href: '/admin/rules', label: 'Rules & scoring' },
      can('/admin/integrations') && { href: '/admin/integrations', label: 'Discord' },
      can('/admin/features') && { href: '/admin/clan/boosts', label: 'Boosts' },
      can('/admin/plan') && { href: '/admin/plan', label: 'Plan and billing' },
      can('/admin/clan/audit') && { href: '/admin/clan/audit', label: 'Activity log' },
    ]),
  };

  return {
    label,
    role: session.role,
    items: [{ ...todo, badge: flagged + (setupOpen ? 1 : 0), attn: flagged > 0 }, events, people, ...guides, ...money, settings, ...cohostedItems],
    primary: isAdmin
      ? { href: '/admin/events/new', label: '+ New event' }
      : features.on('weekly')
        ? { href: '/admin/weekly', label: '+ Competition' }
        : undefined,
    guide: { href: '/guide/admin', label: 'Admin guide' },
  };
}

/** The rail's groups, for a client that only wants the lists. */
export function staffGroups(nav: StaffNav | null): SidebarGroup[] {
  return nav ? [{ label: nav.label, items: nav.items }] : [];
}

/** A row's menu: the entries this person may open, or none when fewer than two are left. */
function menu(kids: (SidebarChild | false | null | undefined)[]): SidebarChild[] | undefined {
  const out = kids.filter((k): k is SidebarChild => !!k);
  return out.length >= 2 ? out : undefined;
}

/** Events and competitions running in the clan now, newest first: the first five. */
async function runningEvents(clanId: number): Promise<{ href: string; name: string }[]> {
  const nowIso = new Date().toISOString();
  const [ev, wk] = await Promise.all([
    db
      .select({ id: eventsTable.id, name: eventsTable.name })
      .from(eventsTable)
      .where(
        and(
          eq(eventsTable.clanId, clanId),
          notPractice(),
          isNull(eventsTable.forceEndedAt),
          sql`${eventsTable.startDate} is not null and ${eventsTable.startDate} <= ${nowIso}`,
          or(isNull(eventsTable.endDate), gt(eventsTable.endDate, nowIso)),
        ),
      )
      .orderBy(asc(eventsTable.startDate))
      .limit(5),
    db
      .select({ id: weeklyCompetitions.id, title: weeklyCompetitions.title, startDate: weeklyCompetitions.startDate, endDate: weeklyCompetitions.endDate, status: weeklyCompetitions.status })
      .from(weeklyCompetitions)
      .where(and(eq(weeklyCompetitions.clanId, clanId), ne(weeklyCompetitions.status, 'completed')))
      .then((rows) => rows.filter((w) => weeklyStatus(w) === 'active')),
  ]);
  return [
    ...ev.map((e) => ({ href: `/admin/events/${e.id}`, name: e.name })),
    ...wk.map((w) => ({ href: `/admin/events/weekly/${w.id}`, name: w.title })),
  ].slice(0, 5);
}
