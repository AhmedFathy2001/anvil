import ModeratorGuide from '@/app/admin/_components/ModeratorGuide';
import { goalBoardPath, isGoalsHost } from '@/lib/goalBoardRules';
import { headers } from 'next/headers';
import { adminGateTarget, redirectFor } from '@/lib/adminAccess';
import { provenPath } from '@/lib/requestHeaderProof';
import { atLeast, isStaffRole } from '@/lib/clanRoles';
import { clanPrefix, requireClan } from '@/lib/clanContext';
import { clanHrefs } from '@/lib/clanPath';
import { redirect } from 'next/navigation';
import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { rosterClanSeat } from '@/lib/seatScope';
import { and, count, eq, isNull } from 'drizzle-orm';
import { verifyUser } from '@/lib/auth';
import AdminSettingsSearch from './_components/AdminSettingsSearch';
import HashReveal from '@/components/HashReveal';
import { FEATURES } from '@/lib/features';
import { creatorHidesAdminPath, isCreatorSpace, placeWord, streamsEvents } from '@/lib/creatorSpaces';
import { friendsAllowsAdminPath, isFriendsHost } from '@/lib/friendEventRules';
import { pendingClaimRequests } from '@/lib/claimRequests';
import { getClanFeatures } from '@/lib/clanFeatures';
import { flaggedProofBoards } from '@/lib/flaggedProofs';
import { pendingTransferForClan } from '@/lib/ownershipTransfers';
import OwnershipTransferBanner from './_components/OwnershipTransferBanner';

// Admin shell — wraps every page under /admin (including the login page).
// On the login page there's no session yet, so the sidebar is skipped and the
// child renders centered as before. Authenticated admin/mod pages get the
// two-column layout with a contextual sidebar.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await verifyUser();

  // THE GATE. It used to be ninety lines of middleware deciding from the role baked into the session
  // cookie; it runs here because only this layer can ask the database whose clan this host is and
  // what this person holds in it. Middleware still refuses an unsigned or stale session at the edge,
  // which is the most it can honestly judge.
  //
  // A REDIRECT, NOT plain children. Falling through to render the page was safe only while
  // middleware blocked the request first — every admin page would otherwise render for anyone with
  // a session, and most of them carry no guard of their own.
  //
  // EVERY REDIRECT OUT OF HERE CARRIES THE CLAN. `x-anvil-clan-slug` names the clan, but the
  // pathname arrives with `/c/<slug>` already stripped, so a bare `/admin/events` sends a
  // path-addressed clan's staff to the APEX — where they hold nothing, and the gate there turns
  // them away to the home page. The gate was right about them every time; it just answered at the
  // wrong address. Admins never saw it, because an admin is the one grant this function lets
  // through without redirecting at all. See lib/clanPath.
  // Only a path middleware signed; null when it is unknown (see lib/adminAccess adminGateTarget).
  const proven = (await provenPath(await headers()))?.pathname ?? null;
  const pathname = proven ?? '';
  const href = await clanHrefs();
  if (!session) redirect('/login?return=' + encodeURIComponent(href(pathname || '/admin')));

  const access = {
    role: session.role,
    canEditTiles: session.canEditTiles,
    editorScope: session.editorScope,
    canEditGuides: session.canEditGuides,
    canCreateEvents: session.canCreateEvents,
    treasurerScope: session.treasurerScope,
    settingsScope: session.settingsScope,
    boardMoney: session.boardMoney,
  };
  const target = adminGateTarget(proven, access);
  if (target) redirect(href(target));

  // Moderator-or-better, or the authoring capability: anything less was turned away above. Sent to
  // THIS clan's home rather than the apex: they were looking at this clan, and being told "not for
  // you" is not a reason to also lose your place.
  const isStaffHere = isStaffRole(session.role) || session.canEditTiles || session.canEditGuides || session.settingsScope !== 'none';
  if (!isStaffHere) redirect((await clanPrefix()) || '/');

  const clan = await requireClan();
  // Provisional members AND claim requests — the two things the Needs review tab holds. Counting
  // only the first left somebody stuck outside a clan whose roster already listed them, with no
  // badge anywhere to say a person was waiting. See app/admin/people/layout.
  const [provisionalRows, claimRequests] = await Promise.all([
    db
      .select({ c: count() })
      .from(clanRoster)
      // An event player's seat is not on the roster: never a claim for this clan to review.
      .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.provisional, 1), isNull(clanRoster.leftAt), rosterClanSeat()))
      .then((r) => r[0]?.c ?? 0),
    pendingClaimRequests(clan.id).then((r) => r.length),
  ]);
  const provisionalCount = provisionalRows + claimRequests;

  // Flagged proofs across every board — the moderators' queue (/admin/proofs). Badged in the sidebar
  // for whoever may open it; computed only for them.
  const canCheckProofs = redirectFor('/admin/proofs', access) === null;
  const flaggedCount = canCheckProofs
    ? (await flaggedProofBoards(clan.id)).reduce((n, b) => n + b.count, 0)
    : 0;

  const isBoardTreasurer = session.role === 'treasurer' && session.treasurerScope === 'assigned';
  const isAdmin = atLeast(session.role, 'admin');
  // A creator space (lib/creatorSpaces) has no roster, in-game verification or weeklies, so their
  // entries go and the clan words become the space's.
  const creator = isCreatorSpace(clan);
  // The in-game-clan pages (weeklies, roster review, coffer, …) are not on a creator's menu, and a
  // typed-in address to one lands on the dashboard instead. One list, lib/creatorSpaces; each of
  // those pages also checks it (lib/creatorGuard), because this layout does not re-run when the
  // browser moves between pages under it.
  if (creator && creatorHidesAdminPath(pathname)) redirect(href('/admin/dashboard'));
  // A FRIENDS host (lib/friendEventRules) has its events and nothing else: no dashboard, people,
  // Discord, settings or plan. Its home is the owner's /host/friends on the apex; any other admin
  // address goes there.
  // A GOALS host (lib/goalBoards) has no admin at all: its board is edited, overlay included, on
  // its own /goals page. Any admin address goes there.
  if (isGoalsHost(clan)) {
    const board = /^\/admin\/events\/(\d+)/.exec(pathname)?.[1];
    redirect(board ? goalBoardPath(Number(board)) : '/goals'); // clan-prefix: platform -- goals boards live on the apex
  }
  if (isFriendsHost(clan)) {
    if (!friendsAllowsAdminPath(pathname)) redirect('/host/friends'); // clan-prefix: platform -- the friends host's home is on the apex
    return (
      <div className="min-w-0">
        <p className="mb-3 text-[13px] text-text-dim">
          {/* clan-prefix: platform -- /host/friends is the apex's list of this person's friends events */}
          <a href="/host/friends" className="hover:text-gold">
            ← Your friends events and invite links
          </a>
        </p>
        {children}
      </div>
    );
  }
  // An authoring grant without a tier: their whole world is the boards they hold. Give them ONLY
  // "My boards"; no dashboard, weekly, clan or schedule. The path gate above already enforced it.
  const isScopedEditor = !isStaffRole(session.role) && session.canEditTiles;
  // The same, for guides: a member who writes guides sees the guides and nothing else.
  const isGuideWriter = !isStaffRole(session.role) && session.canEditGuides;
  // And for a board-only treasurer: "My boards", where their money tabs are — not the moderator menu
  // (dashboard, people, activity log), which lib/adminAccess no longer lets them open.
  // Event settings without a tier: the same, on the events they may set up.
  const isSettingsOnly = !isStaffRole(session.role) && !session.canEditTiles && session.settingsScope !== 'none';
  const boardsOnly = isScopedEditor || isBoardTreasurer || isSettingsOnly;

  // The menu itself is the app rail's staff group now (lib/staffNav, components/shell/AppRail).
  const features = await getClanFeatures(clan.id);
  if (boardsOnly || isGuideWriter) {
    return (
      <div className="min-w-0">
        <AdminSettingsSearch access={access} features={FEATURES.filter((f) => features.on(f.key)).map((f) => f.key)} creator={creator} streaming={streamsEvents(clan)} />
        <HashReveal />
        {children}
      </div>
    );
  }

  // A pending ownership transfer (lib/ownershipTransfers) is said on every admin page while it waits.
  const pendingTransfer = isAdmin ? await pendingTransferForClan(clan.id) : null;

  return (
    <div className="min-w-0">
      {/* Ctrl/Cmd+K from anywhere in the admin area — inside an event too, where the rail above is hidden. */}
      <AdminSettingsSearch access={access} features={FEATURES.filter((f) => features.on(f.key)).map((f) => f.key)} creator={creator} streaming={streamsEvents(clan)} />
      {/* #anchors land opened, scrolled to and ringed — search results, cross-page links, pasted URLs. */}
      <HashReveal />
      <div className="min-w-0">
        {session.actingAs && (
          // Borrowed authority, said out loud. An operator working inside someone else's clan should
          // never be able to forget that is what they are doing — and the clan's own audit log
          // already carries the same fact, so this is the half the operator sees.
          <div className="mb-4 rounded-xl border border-amber-700 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
            You are acting as staff of <span className="font-semibold">{clan.name}</span> on a
            temporary platform grant, not a role in this {placeWord(clan.kind)}. It expires{' '}
            {session.actingAs.expiresAt.replace('T', ' ').slice(0, 16)} UTC and this {placeWord(clan.kind)} can
            see it in their history.
          </div>
        )}
        {pendingTransfer && <OwnershipTransferBanner viewerUserId={session.userId} transfer={pendingTransfer} />}
        {/* A moderator's round, as a guide strip: only for moderators, and only while something waits. */}
        {session.role === 'moderator' && canCheckProofs && (flaggedCount > 0 || provisionalCount > 0) && (
          <ModeratorGuide flaggedProofs={flaggedCount} peopleWaiting={provisionalCount} />
        )}
        {children}
      </div>
    </div>
  );
}
