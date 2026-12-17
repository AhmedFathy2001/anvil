import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { provenPath } from '@/lib/requestHeaderProof';

import { requirePlatformPage } from '@/lib/platformAccess';
import { libraryActor } from '@/lib/guideAccess';
import { pendingCount as pendingProposals } from '@/lib/guideProposals';
import { pendingCount as pendingLibraryProposals } from '@/lib/libraryProposals';
import { staffPending } from '@/lib/staffPending';
import { platformBadgeMap } from '@/lib/platformNavDb';
import { INBOX_BADGE_KEY, INBOX_TABS } from '@/lib/platformNav';
import { hasPlatformRole } from '@/lib/clanRoles';
import { avatarUrl } from '@/lib/discord-oauth';
import { db } from '@/db';
import { users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import AdminSidebar from '../admin/_components/AdminSidebar';
import StaffSectionTabs, { type StaffSection } from './_components/StaffSectionTabs';

/**
 * The platform shell — /staff, on the apex only.
 *
 * THE GATE IS HERE AND ALSO ON EVERY ROUTE. This layout keeps a non-operator from rendering any
 * page beneath it, but it protects pages only: middleware never covers /api/*, so each
 * /api/staff/* handler runs `requirePlatformApi` for itself. A guard that exists in one place and
 * is assumed everywhere else is how 18 admin pages ended up relying on a token claim.
 *
 * 404, not 403, and not a redirect to a login. Someone without the role has no business knowing
 * this surface exists, and there is no flow that lands a normal member here by accident.
 */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePlatformPage('support');
  if (!actor) {
    // A LIBRARY GUIDE EDITOR holds no platform role — the grant is lateral, and on purpose. They get
    // /staff/guides and nothing else: this shell is the only thing standing between them and every
    // other /staff page, most of which do not guard themselves, so anything else is still a 404.
    const guides = await libraryActor();
    // Only a path middleware signed: an unknown one is not the library, so it 404s.
    const pathname = (await provenPath(await headers()))?.pathname;
    if (pathname == null) notFound();
    // The task and board library is the same library with other content, under the same grant.
    const inLibrary = ['/staff/guides', '/staff/library'].some((p) => pathname === p || pathname.startsWith(`${p}/`));
    if (!guides?.canEdit || !inLibrary) notFound();
    const me = await db.query.users.findFirst({
      where: eq(users.id, guides.user.userId),
      columns: { displayName: true, discordId: true, discordAvatar: true },
    });
    return (
      <div className="lg:flex lg:gap-6">
        <AdminSidebar
          groups={[
            {
              label: 'Platform',
              items: [
                { href: '/staff/guides', label: 'Guide library', icon: '📖', badge: await pendingProposals(), matchPrefix: true },
                { href: '/staff/library', label: 'Task & board library', icon: '▦', badge: await pendingLibraryProposals(), matchPrefix: true },
              ],
            },
          ]}
          user={{
            displayName: me?.displayName ?? guides.user.username ?? 'Editor',
            role: 'library guide editor',
            avatarUrl: me?.discordId ? avatarUrl(me.discordId, me.discordAvatar) : null,
          }}
        />
        <div className="flex-1 min-w-0">{children}</div>
      </div>
    );
  }

  // Money is platform root's alone (lib/ownerAccess).
  const isRoot = actor.role === 'root';

  const canWrite = hasPlatformRole(actor.role, 'staff');
  // The same counts the platform rows wear in the side panel, broken out by where each is cleared.
  const pending = await staffPending();
  const badge = await platformBadgeMap(pending);

  // THE ROWS ARE THE SIDE PANEL'S (lib/platformNav), drawn by the root layout with the rest of it so
  // they are there on first paint. Pages that are views of one thing share a row and get a tab strip
  // here: the Inbox's queues first, then a queue's own tabs under it.
  const sections: StaffSection[] = [
    { outer: true, tabs: INBOX_TABS.map((t) => ({ href: t.href, label: t.label, match: t.match, badge: badge[INBOX_BADGE_KEY[t.href]] || undefined })) },
    { exact: true, tabs: [{ href: '/staff/clans', label: 'On Anvil' }, { href: '/staff/ghost-clans', label: 'Ghost clans' }, { href: '/staff/servers', label: 'Discord servers' }] },
    ...(isRoot ? [{ tabs: [{ href: '/staff/money', label: 'Money' }, { href: '/staff/subscriptions', label: 'Subscriptions' }] }] : []),
    {
      tabs: [
        { href: '/staff/reports', label: 'Character reports', badge: pending.reports },
        { href: '/staff/promotions', label: 'Viewer reports', badge: pending.promoReports },
        // What viewers heard on a replay's or a live stream's voice (lib/voice).
        { href: '/staff/voice-reports', label: 'Voice reports' },
      ],
    },
    {
      tabs: [
        { href: '/staff/ownership', label: 'Ownership transfers', badge: pending.ownershipTransfers },
        { href: '/staff/webhooks', label: 'Shared webhooks', badge: pending.sharedWebhooks },
      ],
    },
    {
      tabs: [
        { href: '/staff/guides', label: 'Guides', badge: pending.guideProposals },
        { href: '/staff/library', label: 'Tasks & boards', badge: pending.libraryProposals },
      ],
    },
    { tabs: [{ href: '/staff/feedback', label: 'Feedback & bugs' }, { href: '/staff/surveys', label: 'Surveys' }] },
    // Server failures, what the 3D replay viewer draws wrong in the field (lib/replayProblems), and what it doesn't draw (lib/overlayGaps).
    { tabs: [{ href: '/staff/errors', label: 'Server errors' }, { href: '/staff/replay-problems', label: 'Replay problems' }, { href: '/staff/overlays', label: 'Overlays not drawn' }] },
    { tabs: [{ href: '/staff/discord', label: 'Anvil Discord' }, { href: '/staff/event-chat', label: 'Event chat' }] },
    { tabs: [{ href: '/staff/chat-patterns', label: 'Chat patterns' }, { href: '/staff/mode-lines', label: 'Game-mode lines' }] },
  ];

  return (
    <div className="lg:flex lg:gap-6">
      <div className="flex-1 min-w-0">
        {!canWrite && (
          // Support is read-only. Saying so up front beats letting someone find out by having a
          // button do nothing.
          <div className="mb-4 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm text-gray-300">
            You have <span className="text-gold">support</span> access: everything here is read-only.
          </div>
        )}
        <StaffSectionTabs sections={sections} />
        {children}
      </div>
    </div>
  );
}
