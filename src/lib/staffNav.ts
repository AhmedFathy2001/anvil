import { db } from '@/db';
import { clanRoster, cofferEntries } from '@/db/schema';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { UserPayload } from '@/lib/auth';
import type { ClanContext } from '@/lib/clanContext';
import type { SidebarGroup, SidebarItem } from '@/lib/railTypes';
import { redirectFor } from '@/lib/adminAccess';
import { atLeast, isStaffRole } from '@/lib/clanRoles';
import { rosterClanSeat } from '@/lib/seatScope';
import { getSetupStatus } from '@/lib/setupStatus';
import { isCreatorSpace } from '@/lib/creatorSpaces';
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
 * Five lines, no sub-menus: each is a place with its own tabs. The old sidebar listed fifteen.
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

  const [provisional, claims, flagged, cofferPending, guideUpdates, setup, payer] = await Promise.all([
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
  ]);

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
        ...(canManageEvents ? [{ href: '/admin/events', label: 'Events', icon: '🎯', sprite: 'fireCape' as const, matchPrefix: true, row: 'events' as const }] : []),
        { href: '/admin/people', label: 'Players', icon: '🛡️', sprite: 'bandos', matchPrefix: true, row: 'people' },
        ...(features.on('fees') && canHandleMoney ? [{ href: '/admin/money', label: 'Money', icon: '💰', sprite: 'coins' as const, row: 'money' as const }] : []),
        ...(isAdmin
          ? [{ href: '/admin/space', label: 'Settings', icon: '🏰', sprite: 'zenyte' as const, matchPrefix: true, alsoMatch: ['/admin/integrations', '/admin/guides'], row: 'settings' as const }]
          : []),
      ],
      primary: isAdmin ? { href: '/admin/events/new', label: '+ New event' } : undefined,
      guide: { href: '/guide/creators', label: 'Creator guide' },
    };
  }

  // FIVE LINES, no sub-menus. Each one is a place with its own tabs (Events: list, calendar, clan
  // events, task library; Settings: profile to activity log), so the menu never grows a tree again.
  const events: SidebarItem = {
    href: canManageEvents ? '/admin/events' : '/admin/schedule',
    label: 'Events',
    icon: '🎯',
    sprite: 'fireCape',
    matchPrefix: true,
    alsoMatch: ['/admin/schedule', '/admin/weekly', '/admin/clan-events', '/admin/tile-library', '/admin/cohosted'],
    row: 'events',
  };

  const people: SidebarItem = {
    href: '/admin/people',
    label: 'People',
    icon: '🛡️',
    sprite: 'bandos',
    badge: provisional + claims,
    attn: provisional + claims > 0,
    matchPrefix: true,
    row: 'people',
  };

  const money: SidebarItem[] =
    canHandleMoney && (features.on('coffer') || features.on('fees'))
      ? [{ href: '/admin/money', label: 'Money', icon: '💰', sprite: 'coins', badge: cofferPending, attn: cofferPending > 0, alsoMatch: ['/admin/coffer', '/admin/fees'], row: 'money' }]
      : [];

  // SETTINGS: everything set once and rarely touched. Its tabs (app/admin/clan/ClanSettingsHeader)
  // show what this person may open; the line goes to the first of them.
  const setupOpen = !!setup && !(setup.guide ? setup.guide.complete : setup.allDone) && !setup.dismissed;
  const settingsPaths = ['/admin/clan', '/admin/features', '/admin/rules', '/admin/integrations', '/admin/guides', '/admin/plan', '/admin/clan/audit'];
  const firstSetting = isAdmin ? '/admin/clan' : payer ? '/admin/plan' : '/admin/clan/audit';
  const settings: SidebarItem = {
    href: firstSetting,
    label: 'Settings',
    icon: '🏰',
    sprite: 'zenyte',
    badge: guideUpdates,
    matchPrefix: true,
    alsoMatch: settingsPaths,
    exclude: ['/admin/clan-events'],
    row: 'settings',
  };

  return {
    label,
    role: session.role,
    items: [{ ...todo, badge: flagged + (setupOpen ? 1 : 0), attn: flagged > 0 }, events, people, ...money, settings, ...cohostedItems],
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
