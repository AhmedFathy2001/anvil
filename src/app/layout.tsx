import { clanRunsFund, fundConfigured } from '@/lib/clanFund';
import type { Metadata, Viewport } from "next";
import { supporterForUser } from '@/lib/supporter';
import { provenClan, provenPath } from '@/lib/requestHeaderProof';
import { profileMediaForUser } from '@/lib/profileMedia';
import { headers } from 'next/headers';
import { permanentRedirect, redirect } from 'next/navigation';
import { GOALS_KIND, goalBoardPath } from '@/lib/goalBoardRules';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { clanPrefix, currentClan } from '@/lib/clanContext';
import { isCreatorSpace, spaceDescription } from '@/lib/creatorSpaces';
import {
  APEX_TITLE,
  DEFAULT_DESCRIPTION,
  SITE_NAME,
  apexOrigin,
  canonicalPathFor,
  isNoIndexDeployment,
  isClanIndexable,
  isNoIndexPath,
  socialMetadata,
} from '@/lib/seo';
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import { verifyUser } from "@/lib/auth";
import { db } from "@/db";
import { users as usersTable } from "@/db/schema";
import { eq } from "drizzle-orm";
import { avatarUrl } from "@/lib/discord-oauth";
import { getClanDisplayName, getDiscordInviteUrl } from "@/lib/pluginConfig";

import AnalyticsBeacon from "@/components/AnalyticsBeacon";
import NumberInputGuard from "@/components/NumberInputGuard";
import SiteNav from "@/components/SiteNav";
import LabViewAsBanner from "@/components/LabViewAsBanner";
import ShellGuard from "@/components/ShellGuard";
import { countLiveTeamInvolvements } from "@/lib/myTeamNav";
import { clanHasCoffer } from "@/lib/coffer";
import { getClanFeatures } from "@/lib/clanFeatures";
import { characterCount, clansOfPerson, myProfileHref } from "@/lib/myClans";
import { clansWithSomethingLive } from "@/lib/apexHome";
import { liveNowCount } from "@/lib/replayHome";
import PlatformRail, { type RailClan } from "@/components/PlatformRail";
import { friendsPageReadable, friendsRailEntry } from "@/lib/friendEvents";
import { isFriendsHost } from "@/lib/friendEventRules";
import SiteFooter from "@/components/SiteFooter";
import ClanPrivate from "@/components/ClanPrivate";
import { canSeeClan } from "@/lib/clanAccess";
import { hasPlatformRole, isStaffRole } from "@/lib/clanRoles";
import { pendingSummary, staffPending } from "@/lib/staffPending";
import "./globals.css";
import ClanLink, { ClanPrefixProvider } from '@/components/ClanLink';
import { NavProgressProvider } from '@/components/NavProgress';
import { DialogProvider } from '@/components/Confirm';
import AccountDeletedNotice from '@/components/AccountDeletedNotice';
import { UnsavedChangesProvider } from '@/components/UnsavedChanges';
import { adminLanding } from '@/lib/adminAccess';

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The display face, and the one deliberate piece of brand on the page.
//
// Old School RuneScape's own wordmark is a heavy gold serif on dark, and so is most of the art the
// game ships. A grotesk headline reads as any SaaS product; a cut serif in gold reads as THIS GAME
// to the only people this site is for. WONK on and SOFT at zero keep the terminals square — struck
// rather than written, which is the other half of the name.
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  axes: ["SOFT", "WONK", "opsz"],
});

// 48px is listed because it is the size Bing and Google actually render beside a result, and both
// prefer a declared multiple of 48 over scaling the 32 up or the 192 down.
const ICONS = {
  icon: [
    { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
    { url: "/icon-48.png", sizes: "48x48", type: "image/png" },
    { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
  ],
  apple: [{ url: "/icon-192.png", sizes: "192x192" }],
};

/**
 * The forge gold, as the page's theme colour. Discord paints it down the left edge of every embed a
 * link to this site unfurls as, which is the one place the colour is seen most.
 */
export const viewport: Viewport = { themeColor: "#e0aa1e" };

/**
 * The browser tab, and it belongs to whoever's page this is.
 *
 * A static export was right exactly once: one deployment, one clan, one title. On the platform it
 * meant every clan's every page announced itself as "Anvil" — a member with four clans open had four
 * identical tabs, and a clan that had just created itself and typed its own name got somebody else's
 * product name back.
 *
 * The apex keeps the product title, because there the page really is the platform's.
 */
export async function generateMetadata(): Promise<Metadata> {
  const clan = await currentClan();
  const [prefix, h] = await Promise.all([clanPrefix(), headers()]);

  // The INNER path — middleware forwards it on every request, and on a clan-prefixed one it is
  // already the rewritten path, so `/c/x/events/5` and `x.anvilosrs.com/events/5` both arrive here
  // as `/events/5`. That is what lets one canonical rule serve both addressing schemes.
  // Only a path middleware signed: unknown renders as `/` but is never indexed.
  const proven = await provenPath(h);
  const pathname = proven?.pathname || '/';
  const canonical = canonicalPathFor({ prefix, pathname, clanSlug: clan?.slug, clanKind: clan?.kind });

  // WHAT MAY BE INDEXED. Two separate refusals, and they fail in the same safe direction:
  // a gated or personal path is never indexed anywhere, and a clan that is not `public`, or that
  // the platform hid or suspended, is not indexed at all (lib/seo isClanIndexable).
  const indexable =
    !isNoIndexDeployment() &&
    proven != null &&
    !isNoIndexPath(pathname) &&
    (!clan || isClanIndexable(clan));

  const name = clan ? await getClanDisplayName(clan.id, clan.name || SITE_NAME) : null;

  return {
    // Every relative URL below — canonical, OG image, alternates — resolves against the APEX, not
    // against whichever of a clan's three addresses answered this request. See lib/seo.
    metadataBase: new URL(apexOrigin()),
    icons: ICONS,
    ...socialMetadata({
      title: name ? `${name} — ${SITE_NAME}` : APEX_TITLE,
      description: name ? spaceDescription(clan?.kind, name) : DEFAULT_DESCRIPTION,
      canonical,
      // The card a link becomes when it is pasted into Discord, which is where nearly every link to
      // this site is pasted. Until this existed, a clan's board arrived as a bare grey URL.
      image: clan ? `/api/og/clan/${clan.slug}${clan.kind === 'creator' ? '?k=s' : ''}` : '/api/og/site',
      noIndex: !indexable,
    }),
  };
}

/**
 * Which of a person's clans to show first.
 *
 * A member seat is the clan they belong to; the rest are places they visit. Guesting into other
 * clans' events is meant to be ordinary, so this list can be long, and the ordering is what keeps it
 * usable: your own clan, then staff seats, then everything else alphabetically.
 */
function railOrder(
  clans: { id: number; slug: string; name: string; logoUrl: string | null; seat: string | null; staff: boolean; clanKind: string }[],
  live: Set<number>,
): RailClan[] {
  const rank = (c: { seat: string | null; staff: boolean }) =>
    c.seat === 'member' ? 0 : c.staff ? 1 : 2;
  return [...clans]
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .map((c) => ({ slug: c.slug, name: c.name, logoUrl: c.logoUrl, live: live.has(c.id), kind: c.clanKind }));
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Null on the apex, which is a legitimate place to be: the directory and the platform surfaces
  // belong to no clan. The shell renders without clan branding rather than failing.
  const clan = await currentClan();
  // A creator space reached through the CLAN prefix — an old `/c/<space>` link from before spaces got
  // /s/ (lib/clanContext resolveClanBySlug falls back to it). Move the reader to the real address, so
  // every link the page builds from the prefix is a /s/ one too.
  if (clan && isCreatorSpace(clan)) {
    // Proven values only (lib/requestHeaderProof): this echoes the path into a Location header.
    const h = await headers();
    const addressed = await provenClan(h);
    if (addressed?.kind === 'clan') {
      const path = await provenPath(h);
      permanentRedirect(`${clanPathOf(clan, path?.pathname ?? '/')}${path?.search ?? ''}`);
    }
  }
  // A GOALS HOST (lib/goalBoards) is a character's hidden host, not a clan: it has no home, roster or
  // events list, so `/c/<its slug>` showed "this clan keeps its events to its own members". Its boards
  // live at /goals/<id>; an event link goes to that board, anything else to the goals page.
  if (clan?.kind === GOALS_KIND) {
    const path = await provenPath(await headers());
    const board = path?.pathname.match(/\/events\/(\d+)/);
    redirect(board ? goalBoardPath(Number(board[1])) : '/goals'); // clan-prefix: platform -- goals boards live on the apex
  }
  const session = await verifyUser();
  let userRow: { displayName: string; discordId: string | null; discordAvatar: string | null; role: string; platformGuideEditor: boolean } | null = null;
  if (session?.userId) {
    const found = await db.query.users.findFirst({
      where: eq(usersTable.id, session.userId),
      columns: { displayName: true, discordId: true, discordAvatar: true, role: true, platformGuideEditor: true },
    });
    if (found) userRow = found;
  }
  // The nav shows your own name with your Supporter flair, like everywhere else your name appears.
  const mySupport = session?.userId ? await supporterForUser(session.userId).catch(() => null) : null;
  // "My Team" only appears when there's something of theirs to reach — a live team, a captain seat,
  // or an open sign-up. Between events that's nobody, and a nav item whose page says "you're not on
  // a team" isn't navigation.
  // In a creator space, only a team in one of ITS events (lib/myTeamNav onlyClanId).
  const myTeams =
    session?.userId && clan
      ? await countLiveTeamInvolvements(session.userId, new Date(), isCreatorSpace(clan) ? clan.id : undefined)
      : 0;
  // The Coffer link appears once a clan actually keeps one. Same rule as "My Team": a nav item whose
  // page reads "nothing here yet" is not navigation, and most clans will never run prize missions.
  // And never when the clan has switched the coffer off on Admin → Features: off is off for everyone.
  const hasCoffer =
    clan && !isCreatorSpace(clan) ? (await getClanFeatures(clan.id)).on('coffer') && (await clanHasCoffer(clan.id)) : false;
  // The clan fund (lib/clanFund), listed while the owner runs one on a deployment that sells it.
  const hasFund = clan && !isCreatorSpace(clan) && fundConfigured() ? await clanRunsFund(clan.id) : false;

  // Their own picture in the chrome: the one they uploaded on Profile look (a Supporter perk; the
  // still frame, since this sits on every page), else their Discord avatar, else the shells draw the
  // initial. The apex rail used to take no picture at all, so it was the initial for everybody.
  const ownMedia = session?.userId
    ? await profileMediaForUser(session.userId, { still: true, tier: mySupport?.tier.id ?? null })
    : null;
  const avatar =
    ownMedia?.avatar?.src ?? (userRow?.discordId ? avatarUrl(userRow.discordId, userRow.discordAvatar) : null);
  // WHO SEES THE ADMIN LINK. `isStaffRole` ranks the clan roles, and asking it rather than
  // hand-listing them is the whole point: the list here read
  // ['admin','treasurer','moderator','editor'] and OWNER WAS NOT IN IT, so the one person who
  // certainly runs the clan had no way into their own admin area — while 'editor', which is not a
  // clan role at all, sat in the list doing nothing. Authoring is a capability rather than a tier
  // (lib/adminAccess), so it is asked separately; that is what lets a plain member with a board
  // grant reach the tiles surface.
  const isStaff = isStaffRole(session?.role) || !!session?.canEditTiles || !!session?.canEditGuides;
  // Point at somewhere the current grant can open. A board-scoped editor belongs on My boards;
  // sending them through Dashboard first needlessly relies on the admin shell to redirect them and
  // was the path that once dropped The AFK Spot's clan prefix entirely.
  const adminHref = session
    ? adminLanding({
        role: session.role,
        canEditTiles: session.canEditTiles,
        editorScope: session.editorScope,
        canEditGuides: session.canEditGuides,
        treasurerScope: session.treasurerScope,
      })
    : '/admin/dashboard';

  // The other axis entirely. Platform capability is not a clan role and no clan can confer it, so
  // an operator had no link to /staff anywhere in the app — the page existed and nothing pointed at
  // it. `support` is the lowest rung that may open it, matching app/staff/layout.
  const isPlatformStaff = hasPlatformRole(session?.platformRole, 'support');
  // What's waiting on them, on the link itself — so an operator learns there is something to do
  // without having to open /staff to find out there isn't.
  const platformPending = isPlatformStaff ? await staffPending().catch(() => null) : null;
  const platformBadge = platformPending ? { count: platformPending.total, title: pendingSummary(platformPending) } : null;

  // Clan-specific Discord invite: admin-configurable (settings) with an env fallback. The link is
  // hidden entirely when neither is set, so a fresh self-hosted instance shows no dead link.
  const discordInvite = clan ? await getDiscordInviteUrl(clan.id) : null;

  // MAY THIS PERSON READ THIS CLAN AT ALL? Asked once, here, because a clan that keeps to itself
  // keeps all of itself — boards, roster, records — and asking on each of thirty pages is thirty
  // chances to forget. When the answer is no the page is replaced by the clan's card, which says
  // which clan it is and how to ask in; a 404 would claim the clan does not exist, and somebody
  // following a link from Discord could not tell that from a typo.
  //
  // A FRIENDS host (lib/friendEventRules) is members-only and has no members: its players hold event
  // seats, which never open a clan. What it has to show them is one event's pages, so those pass
  // through to the event page's own check (lib/eventAccess canSeeEvent: invited by its link, or on
  // it); its staff see everything; every other page of it stays behind the card.
  const clanReadable = clan
    ? isFriendsHost(clan)
      ? await friendsPageReadable({
          clanId: clan.id,
          // Unproven is '' — no public path — so a forged header cannot open a members-only host.
          pathname: (await provenPath(await headers()))?.pathname ?? '',
          playerId: session?.playerId ?? null,
          userId: session?.userId ?? null,
        })
      : await canSeeClan({
          clanId: clan.id,
          visibility: clan.visibility,
          playerId: session?.playerId,
          userId: session?.userId,
        })
    : true;

  // HAVE THEY PROVED ANY CHARACTER? Only asked when the answer above was no, and it decides which of
  // two very different people is standing there. `canSeeClan` matches a seat through
  // accounts.player_id, so somebody the roster sync listed this morning still fails it until they
  // claim a character — and the card was telling that person "you are just not on the list" while
  // their RSN sat in clan_memberships, then offering to let them apply as a guest to their own clan.
  const hasCharacter =
    !clanReadable && session?.playerId != null ? (await characterCount(session.playerId)) > 0 : false;

  // Awaited HERE rather than inline in the JSX below. `<ClanPrefixProvider prefix={await …}>` put a
  // suspend point in the middle of the element tree, and the server then streamed the shell in a
  // different shape than the client rebuilt it — the hydration diff showed <main> on the client
  // where the server had already opened the page's own <div>. React responds to that by throwing the
  // server HTML away and re-rendering the whole tree, which is why the FIRST click on any link did
  // nothing: it landed on markup that was being replaced. Awaiting before the return keeps the tree
  // synchronous once it starts.
  const prefix = await clanPrefix();

  // The person's clans, so the header can say where you are and offer the rest of what is yours.
  // Only for someone signed in — a stranger has none, and asking costs two queries.
  const myClans = session ? await clansOfPerson(session.playerId, session.userId) : [];
  // Only the apex rail shows these, so only the apex pays for the queries.
  const [myCharacters, liveIn, profileHref, friendsRail] =
    session && !clan
      ? await Promise.all([
          characterCount(session.playerId),
          clansWithSomethingLive(myClans.map((c) => c.id)),
          myProfileHref(session.playerId),
          // Their friends events (lib/friendEvents): a Supporter perk with its own sidebar group.
          friendsRailEntry(session.userId).catch(() => null),
        ])
      : [0, new Set<number>(), null, null];
  // The rail's Live now dot (lib/replayHome): public streams and this person's clans' own. Apex only.
  const railLive = !clan ? await liveNowCount(myClans.map((c) => c.id)).catch(() => 0) : 0;
  // The switcher wants the whole set (including the current clan) with each one's relationship, so it
  // can show a role chip and mark where you are.
  const navClans = myClans.map((c) => ({
    slug: c.slug, name: c.name, logoUrl: c.logoUrl, seat: c.seat, staff: c.staff, role: c.role, kind: c.clanKind,
  }));

  return (
    <html lang="en">
      <body
        // Extensions write attributes onto <body> before React hydrates — ColorZilla's
        // `cz-shortcut-listen`, and password managers and grammar checkers do the same. React counts
        // that as a mismatch, throws the server HTML away and regenerates the tree, and the first
        // click on any link lands on markup being replaced and does nothing. Suppression is scoped
        // to THIS element's attributes; children are still checked normally, so a real mismatch
        // inside the page is not hidden by it.
        suppressHydrationWarning
        className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} antialiased flex min-h-screen flex-col`}
      >
        {/* The clan prefix, read from the header middleware set and handed to every ClanLink below.
            It cannot be recovered further down: middleware rewrites /c/<slug>/x to /x before Next
            routes it, so by render time the framework's path no longer has it. */}
        <ClanPrefixProvider prefix={prefix}>
        {/* Every page is server-rendered on demand, so a click is a round trip with nothing visible
            happening until it lands. This says something is coming — but only once the wait passes
            a threshold, so a fast navigation stays as quiet as it was. See NavProgress. */}
        <NavProgressProvider>
        {/* Asking before a destructive thing, and saying what happened after — in the app's own
            chrome rather than the browser's. Mounted at the root because the admin area is not the
            only place that asks; see components/Confirm. */}
        <DialogProvider>
        <UnsavedChangesProvider>
        {/* Catches a shell left over from the clan you were in a moment ago — see ShellGuard. */}
        <ShellGuard prefix={prefix} />
        {/* Staff viewing as a lab test user: said on every page, with the way back. */}
        {session?.labViewAs && <LabViewAsBanner name={session.labViewAs.name} />}
        {/* ONE NAV PER PLACE. The apex gets a rail of what the PLATFORM has; a clan keeps the top
            nav it always had. They were the same component until now, which is why the apex offered
            Events and Members — clan pages that 404 there because the apex has no roster. */}
        {!clan ? (
          <div className="flex flex-1 flex-col lg:flex-row">
            <PlatformRail
              clans={railOrder(myClans, liveIn)}
              signedIn={!!session}
              displayName={userRow?.displayName ?? null}
              avatarUrl={session ? avatar : null}
              supporter={mySupport ? { tier: mySupport.tier.id, style: mySupport.style ?? null } : null}
              characterCount={session ? myCharacters : undefined}
              myProfileHref={profileHref}
              friends={friendsRail}
              liveCount={railLive}
              platformStaff={isPlatformStaff}
              platformBadge={platformBadge}
              // A library guide editor holds no platform role, so the Platform link would 404 for
              // them; they get a link to the one /staff page that is theirs.
              guideLibrary={!isPlatformStaff && userRow?.platformGuideEditor === true}
            />
            {/* The CONTENT COLUMN: page and footer together, beside the rail. The footer used to
                be a sibling of this whole row, so it ran underneath the rail from x=0 while
                everything else began at 240 — and centred its own text on the window rather than on
                the column above it. The bottom of the page looked like it had come apart. */}
            <div className="flex min-w-0 flex-1 flex-col">
              {/* Padding lives HERE, not on each page. Moving it onto the pages left every apex
                  surface I did not personally touch — guides, records, profile, /u, /p — jammed
                  against the rail with no margin at all. The landing bleeds out of it on purpose. */}
              <main className="flex-1 px-4 py-8 sm:px-6 lg:px-8">
                {/* Shown once, on the page someone lands on after deleting their account. */}
                <AccountDeletedNotice />
                {children}
              </main>
              <SiteFooter />
            </div>
          </div>
        ) : (
        <>
        <nav className="border-b-2 border-gold/20 bg-gradient-to-b from-card-bg to-background sticky top-0 z-50 backdrop-blur-sm">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between relative">
            {/* The wordmark goes to the clan you are in, not the apex. Pointing it at '/' made the
                one control every site puts you "home" with the one that ejected you from the clan. */}
            {/* The same lockup the rail wears: the real icon, and the wordmark in the display face. */}
            <ClanLink href={clan ? clanPathOf(clan) : '/'} className="group flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icon-48.png" alt="" width={26} height={26} className="shrink-0 rounded-md" />
              <span className="display text-[18px] font-semibold text-gold transition-colors group-hover:text-gold-light">
                Anvil
              </span>
            </ClanLink>
            <SiteNav
              clan={clan ? { slug: clan.slug, name: clan.name, logoUrl: clan.logoUrl, kind: clan.kind } : null}
              myClans={navClans}
              signedIn={!!session}
              myTeams={myTeams}
              hasCoffer={hasCoffer}
              hasFund={hasFund}
              isStaff={isStaff}
              adminHref={adminHref}
              platformBadge={isPlatformStaff ? platformBadge ?? { count: 0, title: '' } : null}
              discordInvite={discordInvite}
              user={session && userRow ? { displayName: userRow.displayName, avatarUrl: avatar, supporter: mySupport ? { tier: mySupport.tier.id, style: mySupport.style ?? null } : null } : null}
            />
          </div>
        </nav>
        {/* A page that marks itself data-wide-page (the tile editor: board + tile panel side by side)
            gets a wider column on big screens instead of leaving half the window empty. */}
        <main className="max-w-7xl has-[[data-wide-page]]:max-w-[1720px] w-full mx-auto px-4 sm:px-6 py-8 flex-1">
          {clanReadable ? (
            children
          ) : (
            <ClanPrivate
              name={clan!.name}
              slug={clan!.slug}
              logoUrl={clan!.logoUrl}
              signedIn={!!session}
              hasCharacter={hasCharacter}
              guestPolicy={clan!.guestPolicy}
              kind={clan!.kind}
            />
          )}
        </main>
        </>
        )}
        {clan && <SiteFooter />}
        <AnalyticsBeacon />
        <NumberInputGuard />
        </UnsavedChangesProvider>
        </DialogProvider>
        </NavProgressProvider>
        </ClanPrefixProvider>
      </body>
    </html>
  );
}
