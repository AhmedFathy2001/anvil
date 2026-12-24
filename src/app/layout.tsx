import { clanRunsFund, fundConfigured } from '@/lib/clanFund';
import OpenAtTop from "@/components/OpenAtTop";
import type { Metadata, Viewport } from "next";
import { supporterForUser } from '@/lib/supporter';
import { provenClan, provenPath } from '@/lib/requestHeaderProof';
import { profileMediaForUser } from '@/lib/profileMedia';
import { cookies, headers } from 'next/headers';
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
import LabViewAsBanner from "@/components/LabViewAsBanner";
import ShellGuard from "@/components/ShellGuard";
import { countLiveTeamInvolvements } from "@/lib/myTeamNav";
import { clanHasCoffer } from "@/lib/coffer";
import { getClanFeatures } from "@/lib/clanFeatures";
import { characterCount, clansOfPerson, myCharacters, myProfileHref } from "@/lib/myClans";
import { platformBadgeMap } from "@/lib/platformNavDb";
import { SUPPORTER_TIERS } from "@/lib/supporterTiers";
import { clansWithSomethingLive } from "@/lib/apexHome";
import { clanBasePath } from '@/lib/clanScopedPaths';
import { railAwayFor } from '@/lib/railAway';
import GlobalSearch from '@/components/shell/GlobalSearch';
import AppRail from "@/components/shell/AppRail";
import { liveNowCount } from "@/lib/replayHome";
import { recordingSwitchOn } from "@/lib/recordingSwitch";
import { RailSlotProvider } from "@/components/shell/RailSlot";
import { staffNavFor } from "@/lib/staffNav";
import { friendsPageReadable, friendsRailEntry } from "@/lib/friendEvents";
import { isFriendsHost } from "@/lib/friendEventRules";
import SiteFooter from "@/components/SiteFooter";
import ClanPrivate from "@/components/ClanPrivate";
import { canSeeClan } from "@/lib/clanAccess";
import { hasPlatformRole } from "@/lib/clanRoles";
import { pendingSummary, staffPending } from "@/lib/staffPending";
import "./globals.css";
import { ClanPrefixProvider } from '@/components/ClanLink';
import { NavProgressProvider } from '@/components/NavProgress';
import { DialogProvider } from '@/components/Confirm';
import AccountDeletedNotice from '@/components/AccountDeletedNotice';
import { UnsavedChangesProvider } from '@/components/UnsavedChanges';
import ActivityMedia from '@/components/ActivityMedia';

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
function placeOrder<T extends { seat: string | null; staff: boolean; name: string }>(clans: T[]): T[] {
  const rank = (c: T) => (c.seat === 'member' ? 0 : c.staff ? 1 : 2);
  return [...clans].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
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
  // What the rail shows of the person: live clans, profile, friends events, staff pages, characters.
  const [liveIn, profileHref, friendsRail, staffNav, characters] = session
    ? await Promise.all([
        clansWithSomethingLive(myClans.map((c) => c.id)),
        myProfileHref(session.playerId),
        // Their friends events (lib/friendEvents): a Supporter perk with its own rail group, on every
        // page, in a clan or not, so the group never comes and goes as you move around.
        friendsRailEntry(session.userId).catch(() => null),
        // What they run here: the staff group of the rail (lib/staffNav).
        staffNavFor(session, clan),
        // Who you are at the foot of the panel: your main, and the rest to open.
        myCharacters(session.playerId).catch(() => []),
      ])
    : [new Set<number>(), null, null, null, []];
  // The platform's rows and their counts (lib/platformNav), drawn with the panel so /staff is laid
  // out on first paint wherever the operator came from.
  const platformBadges = platformPending ? await platformBadgeMap(platformPending).catch(() => null) : null;
  // The rail's Live now count (lib/replayHome): public streams and this person's clans' own.
  // The switch off (lib/recordingSwitch): no Replays or Live now in the rail, and no count to read. Staff
  // and the allow-list keep the pages by address, but the rail follows the switch itself, so a staff
  // member sees the rail as everyone else does.
  const recording = await recordingSwitchOn().catch(() => false);
  const railLive = recording ? await liveNowCount(myClans.map((c) => c.id)).catch(() => 0) : 0;
  // The switcher wants the whole set (including the current clan) with each one's relationship, so it
  // can show a role chip and mark where you are.
  const navClans = placeOrder(myClans).map((c) => ({
    id: c.id, slug: c.slug, name: c.name, logoUrl: c.logoUrl, seat: c.seat, staff: c.staff, role: c.role, kind: c.clanKind,
  }));
  // On Anvil's own pages the rail keeps a clan's rows where they always are (lib/railAway).
  const away = !clan && session ? await railAwayFor(session, navClans) : null;
  const railClan = clan ?? away?.clan ?? null;
  const foldOpen = (await cookies()).get('anvil_rail_anvil')?.value === 'open';

  return (
    <html lang="en" data-scroll-behavior="smooth">
      <head>
        {/* Moving between clans loads a new document. Hold its first paint until the rail is there, so
            the old page stays up instead of a frame with no menu (globals.css @view-transition). */}
        <link rel="expect" href="#app-rail" blocking="render" />
      </head>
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
        {/* Inside the Discord Activity, uploaded media goes through Discord's proxy (components/ActivityMedia). */}
        <ActivityMedia base={process.env.S3_PUBLIC_BASE_URL ?? null} />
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
        {/* ONE MENU, EVERYWHERE (components/shell/AppRail). The apex used to get a platform rail and a
            clan a top bar, with the admin area's own sidebar under that; the same rail now carries the
            clan's pages, what you run there, the page's own section and the platform. */}
        {/* One search across everything this person can open (Ctrl K, or the rail's magnifier). */}
        {session && <GlobalSearch clans={navClans.map((c) => ({ name: c.name, href: clanBasePath({ slug: c.slug, kind: c.kind }) }))} />}
        <RailSlotProvider>
          <div className="flex flex-1 flex-col lg:flex-row">
            <AppRail
              clan={railClan ? { slug: railClan.slug, name: railClan.name, logoUrl: railClan.logoUrl, kind: railClan.kind } : null}
              away={away ? { prefix: away.prefix } : null}
              places={navClans.map((c) => ({ ...c, live: liveIn.has(c.id) }))}
              user={session && userRow ? { displayName: userRow.displayName, avatarUrl: avatar, supporter: mySupport ? { tier: mySupport.tier.id, style: mySupport.style ?? null, name: SUPPORTER_TIERS[mySupport.tier.id].name } : null } : null}
              clanPages={away ? away.clanPages : { myTeams, coffer: hasCoffer, fund: hasFund, discordInvite }}
              staff={away ? away.staff : staffNav}
              platform={isPlatformStaff ? { ...(platformBadge ?? { count: 0, title: '' }), role: session?.platformRole ?? 'support', badges: platformBadges ?? {} } : null}
              characters={characters}
              // A library guide editor holds no platform role, so the Platform link would 404 for
              // them; they get a link to the one /staff page that is theirs.
              guideLibrary={!isPlatformStaff && userRow?.platformGuideEditor === true}
              profileHref={profileHref}
              friends={friendsRail}
              liveCount={railLive}
              recording={recording}
              foldOpen={foldOpen}
            />
            {/* The CONTENT COLUMN: page and footer together, beside the rail. One width for every page,
                clan or platform (the tile editor used to widen itself, which made it the odd one out
                among the event's tabs). It must not depend on the clan: this layout stays put across
                page changes, so a width picked from the clan showed a clan page full width first and
                then snapped it in. Platform pages centre their own narrower box inside it. */}
            <div className="flex min-w-0 flex-1 flex-col">
              <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
                {/* Shown once, on the page someone lands on after deleting their account. */}
                <AccountDeletedNotice />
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
              <SiteFooter />
            </div>
          </div>
        </RailSlotProvider>
        <AnalyticsBeacon />
        <NumberInputGuard />
        </UnsavedChangesProvider>
        </DialogProvider>
        </NavProgressProvider>
        </ClanPrefixProvider>
        <OpenAtTop />
      </body>
    </html>
  );
}
