'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useLayoutEffect, useState } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';

import ClanLink, { useClanPrefixValue } from '@/components/ClanLink';
import ClanCrest from '@/components/ClanCrest';
import PendingBadge from '@/components/PendingBadge';
import CreatorChip from '@/components/CreatorChip';
import { groupClansAndSpaces } from '@/lib/creatorSpaces';
import SupporterName from '@/components/SupporterName';
import type { SupporterStyle } from '@/lib/supporterStyle';
import type { SupporterTierId } from '@/lib/supporterTiers';
import { clanBasePath, loginHref } from '@/lib/clanScopedPaths';

export interface RailClan {
  slug: string;
  name: string;
  /** The clan's own image, or null for the generated crest. */
  logoUrl?: string | null;
  /** Something is running there right now — the one thing worth a dot in a nav. */
  live?: boolean;
  /** 'clan' | 'creator' (lib/creatorSpaces). Creator spaces list under "Your spaces", not "Your clans". */
  kind?: string;
}

/**
 * The platform's own navigation, on the apex.
 *
 * STICKY, not scrolling away. This is how you move between clans, so it has to be reachable from
 * anywhere on a long page — including the bottom of the landing. It owns its own scrollbar for the
 * case where somebody's clan list plus the nav is taller than their screen.
 *
 * RESPONSIVE BY CHANGING SHAPE, not by hiding. Below `lg` it becomes a horizontal scrollable top
 * bar that still shows your clans, because "which clans am I in" is the thing this rail exists to
 * answer and a hamburger hides exactly that.
 *
 * It turns into the sidebar at `lg`, not `md`. At 768 a 240px rail takes a third of the screen and
 * leaves the page 528 — narrower than the phone layout it just stopped using.
 *
 * There used to be one nav and it was a clan's — so the apex offered Events and Members, which 404
 * there because the apex has no roster. This is the other half of that split: the rail is what the
 * PLATFORM has, and a clan's pages keep the top nav they always had.
 *
 * Every destination here is a platform path, so ClanLink passes them through untouched — which is
 * why the rule forbidding bare next/link has no exception for "I know this one is safe". It caught
 * this file when it was first written with Link.
 */
export default function PlatformRail({
  clans,
  signedIn,
  displayName,
  avatarUrl = null,
  supporter = null,
  characterCount,
  myProfileHref,
  platformStaff,
  platformBadge,
  guideLibrary,
  friends = null,
  liveCount = 0,
}: {
  clans: RailClan[];
  signedIn: boolean;
  displayName: string | null;
  /** Their uploaded avatar, else their Discord one (resolved by the root layout); null draws the initial. */
  avatarUrl?: string | null;
  /** Their Supporter look, for their own name in the account block. */
  supporter?: { tier: SupporterTierId; style: SupporterStyle | null } | null;
  characterCount?: number;
  /** The signed-in person's own profile — their main character's page, or their locker. */
  myProfileHref?: string | null;
  /** Holds a platform role. A separate axis from any clan grant — see lib/clanRoles. */
  platformStaff?: boolean;
  /** What's waiting on a platform operator, for the Platform link (lib/staffPending). */
  platformBadge?: { count: number; title: string } | null;
  /** Writes the Anvil guide library without holding a platform role. */
  guideLibrary?: boolean;
  /** Their friends events (lib/friendEvents friendsRailEntry), or null to leave the group out. */
  friends?: { live: { id: number; name: string; href: string }[]; total: number } | null;
  /** Streams running now that this person may see listed (lib/replayHome liveNowCount): a red dot on Live now. */
  liveCount?: number;
}) {
  const pathname = usePathname() ?? '/';
  const clanPrefix = useClanPrefixValue();
  // A Discord avatar hash goes stale when they change it there; a broken image falls back to the initial.
  const [avatarFailed, setAvatarFailed] = useState(false);
  // Phones: the links fold behind a menu button instead of a sideways-scrolling strip.
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const item = (href: string, label: string, icon: React.ReactNode, exact = href === '/', badge?: { count: number; title: string } | null, hint?: string, after?: React.ReactNode) => {
    // Prefix match, so /guide/<page> keeps Guides lit. Exact for the root, and for the Clan Hall:
    // /clans/new is the create form, not the hall, and lighting the hall there says you are browsing.
    // A segment prefix, not a string one: /guides must not light Help (/guide).
    const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    return (
      <ClanLink
        key={href}
        href={href}
        aria-current={active ? 'page' : undefined}
        title={hint}
        className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors max-lg:min-h-11 ${
          active
            ? 'bg-gold/[0.09] text-gold shadow-[inset_2px_0_0_var(--gold)]'
            : 'text-text-muted hover:bg-brown-light hover:text-foreground'
        }`}
      >
        <span className={`shrink-0 ${active ? 'text-gold' : 'text-text-dim'}`}>{icon}</span>
        {label}
        {badge && badge.count > 0 && <PendingBadge count={badge.count} title={badge.title} />}
        {after}
      </ClanLink>
    );
  };

  return (
    // `self-start` is for the DESKTOP row, where it stops the rail stretching to the page's height.
    // Applied at every width it also cancels the mobile column's stretch, so the bar sized itself to
    // its own content — 539px of clans against a 422px screen — and dragged the whole page sideways
    // with it. Cross-axis alignment means opposite things in the two directions this flips between.
    <nav className="sticky top-0 z-40 flex w-full shrink-0 flex-wrap items-center gap-2 border-b border-card-border bg-brown-dark p-2 lg:h-screen lg:w-[240px] lg:flex-nowrap lg:flex-col lg:items-stretch lg:gap-6 lg:self-start lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-4">
      {/* Mounted only while the phone menu is open, so it is in the Escape stack only then. */}
      {menuOpen && <PhoneMenuA11y onClose={closeMenu} />}
      {/* THE LOGO IS THE ARTWORK, not the drawn path. `AnvilMark` exists so the mark can be a 600px
          watermark without going to mush — that is a background job. Where the logo is acting as the
          logo, the real icon wins: it is what sits in the browser tab and in everybody's bookmarks,
          and a site whose header mark and favicon are two different drawings looks unfinished. */}
      <ClanLink href="/" className="group order-1 flex shrink-0 items-center gap-2.5 px-2 lg:order-none">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-48.png" alt="" width={26} height={26} className="shrink-0 rounded-md" />
        <span className="display text-[18px] font-semibold text-gold">Anvil</span>
      </ClanLink>

      {/* Phones: a layer under the open menu that takes an outside tap (and closes), so the tap does
          not also land on the page. */}
      {menuOpen && <div aria-hidden onClick={closeMenu} className="absolute inset-x-0 top-full h-[100dvh] bg-black/40 lg:hidden" />}
      {/* Every link: a drawer under the bar on a phone (menu button), the rail itself on a desktop. */}
      <div
        id="platform-menu"
        className={`order-4 basis-full flex-col gap-4 pb-2 max-lg:absolute max-lg:inset-x-0 max-lg:top-full max-lg:max-h-[calc(100dvh-3.5rem)] max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:border-b max-lg:border-card-border max-lg:bg-brown-dark max-lg:p-2 max-lg:shadow-xl lg:order-none lg:flex lg:basis-auto lg:gap-6 lg:pb-0 ${menuOpen ? 'flex' : 'hidden'}`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) setMenuOpen(false);
        }}
      >
      <div className="flex shrink-0 flex-col gap-0.5">
        <div className="px-2.5 pb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-text-dim">
          Platform
        </div>
        {item('/', 'Home', <HomeIcon />)}
        {/* Your own page, one click from anywhere — it used to take a search of the Hall of Records. */}
        {myProfileHref &&
          (myProfileHref.startsWith('/p/')
            ? item(myProfileHref, 'My public profile', <ProfileIcon />, false, null, 'What other people see')
            : item(myProfileHref, 'Your profile', <ProfileIcon />, false, null, 'Your characters, teams and settings'))}
        {/* Head-to-head (lib/h2h): yours across every clan, and free (one open at a time). Only a
            profile card and a DM linked it, so most people never learned it existed. */}
        {signedIn && item('/challenges', 'Challenges', <SwordsIcon />)}
        {/* Scene replays (app/replays): your recordings, replay clips and streams, one click away
            instead of typed addresses. Live now (app/live) lights up while someone you may watch streams. */}
        {signedIn && item('/replays', 'Your replays', <ReplayIcon />)}
        {item(
          '/live',
          'Live now',
          <LiveIcon />,
          true,
          null,
          liveCount > 0 ? `${liveCount} streaming now` : 'Players streaming their game on Anvil',
          liveCount > 0 ? (
            <span className="ml-auto inline-flex items-center gap-1 rounded bg-accent-red/15 px-1.5 text-[10.5px] font-semibold tabular-nums text-accent-red" data-testid="rail-live-dot">
              <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
              {liveCount}
            </span>
          ) : null,
        )}
        {item('/clans', 'Clan Hall', <SearchIcon />, true)}
        {/* The public events directory: every event a host advertised on Anvil. The rail is apex-only,
            so this resolves to the apex /events, never a clan's hub. */}
        {item('/events', 'Events', <CalendarIcon />)}
        {/* No in-game clan needed: a streamer or a friend group hosts from a creator space. */}
        {item('/host', 'Host an event', <PlusIcon />)}
        {item('/leaderboard', 'Hall of Records', <ChartIcon />)}
        {/* In-game guides (gear, routes) and Anvil's own help are two things: Guides is the game, Help is Anvil. */}
        {item('/guides', 'Guides', <BookIcon />)}
        {item('/guide', 'Help', <BookIcon />, false, null, 'Using Anvil: the plugin, events, proofs')}
        {/* /staff existed and NOTHING linked to it. Platform capability is its own axis — no clan
            role confers it — so an operator had to know the URL to reach the platform's own admin. */}
        {platformStaff && item('/staff', 'Platform', <ShieldIcon />, false, platformBadge)}
        {guideLibrary && item('/staff/guides', 'Guide library', <ShieldIcon />)}
        {/* Phones only: the account links live at the bottom of the menu, not in the bar. */}
        {signedIn && <div className="flex flex-col lg:hidden">{item('/settings', 'Settings', <PersonIcon />)}</div>}
      </div>

      {/* "Your clans", then "Your spaces" (creator spaces are not clans — lib/creatorSpaces). An
          empty group is left out, so somebody with only a space sees no empty clans heading. */}
      {groupClansAndSpaces(clans, (c) => c.kind).map((g) => (
        <div key={g.key} className="flex min-h-0 shrink-0 flex-col gap-0.5">
          {/* A divider only where the row is horizontal. On the desktop rail the section heading
              below already does this job, and a rule as well would be one line too many. */}
                    <div className="flex items-center gap-2 px-2.5 pb-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-text-dim">
              {g.label}
            </span>
            <span className="font-mono text-[10px] text-text-dim/70">{g.items.length}</span>
          </div>
          {/* Capped and scrolling: guesting into other clans' events is meant to be ordinary, so a
              dozen seats is a normal account. A rail listing all of them pushes the nav off screen. */}
          <div className="flex max-h-[40vh] flex-col gap-0.5 overflow-y-auto lg:max-h-[min(34vh,320px)]">
            {g.items.map((c) => (
              <ClanLink
                key={`${c.kind}:${c.slug}`}
                href={clanBasePath(c)}
                className="flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13.5px] text-text-muted transition-colors hover:bg-brown-light hover:text-foreground"
              >
                <ClanCrest name={c.name} logoUrl={c.logoUrl} size={18} />
                <span className="truncate">{c.name}</span>
                {g.key === 'spaces' && <CreatorChip />}
                {c.live && (
                  <span
                    className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-accent-green-light"
                    title="Something is running"
                  />
                )}
              </ClanLink>
            ))}
          </div>
        </div>
      ))}

      {/* Friends events (lib/friendEventRules): a Supporter's private boards, hosted from no clan or
          space. Their own group, so a creator who is also a Supporter sees both ways of hosting. */}
      {friends && (
        <div className="flex min-h-0 shrink-0 flex-col gap-0.5">
                    <div className="flex items-center gap-2 px-2.5 pb-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-text-dim">Friends events</span>
            {friends.total > 0 && <span className="font-mono text-[10px] text-text-dim/70">{friends.total}</span>}
          </div>
          {item('/host/friends', friends.total > 0 ? 'Your friends events' : 'Host for friends', <PlusIcon />)}
          {friends.live.map((e) => (
            <ClanLink
              key={e.id}
              href={e.href}
              className="flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13.5px] text-text-muted transition-colors hover:bg-brown-light hover:text-foreground"
            >
              <span className="truncate">{e.name}</span>
              <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-accent-green-light" title="Running now" />
            </ClanLink>
          ))}
        </div>
      )}

      {/* THE WAY IN, which the rail did not have.
          /clans/new was reachable from pricing, about, the portal and both landing pages — every
          surface a person sees BEFORE they have an account — and from nowhere at all once they were
          signed in and looking at this nav. Someone in one clan who wanted a second had to go back
          to marketing to find the button. Signed-in only for the same reason the form is: a clan
          needs an owner, and the session is what names one.

          It leads to the Clan Hall, not the form: "start or join" from a nav is one intent, and most
          people pressing it are looking for a clan that already exists. The hall opens with both
          choices side by side; landing on the create form instead had them making a second clan. */}
      {signedIn && (
        <ClanLink
          href="/clans"
          className="flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-dashed border-card-border px-2.5 py-1.5 text-[13px] text-text-muted transition-colors hover:border-gold/40 hover:text-gold lg:justify-start"
        >
          <span className="shrink-0 text-text-dim">
            <PlusIcon />
          </span>
          Join or start a clan
        </ClanLink>
      )}

      {signedIn && (
        <a
          href="/api/auth/logout?return=/"
          className="mt-1 flex min-h-11 shrink-0 items-center justify-center gap-2 border-t border-card-border px-2.5 pt-3 text-[13.5px] font-medium text-foreground/70 transition-colors hover:text-accent-red lg:hidden"
        >
          <SignOutIcon />
          Sign out
        </a>
      )}
      </div>

      {/* The way out. The first cut of this rail had no sign-out at all, because it lived in the
          clan nav that the apex no longer renders. */}
      <div className="order-2 ml-auto flex min-w-0 shrink items-center gap-2.5 pl-2 lg:order-none lg:ml-0 lg:mt-auto lg:shrink-0 lg:flex-wrap lg:border-t lg:border-card-border-soft lg:pt-3">
        {signedIn ? (
          <>
            {/* The name gets the rail's whole width; Sign out sits on its own line under it. Beside it,
                the button left the name about 80px ("Max ..."). */}
            <ClanLink href="/profile" title={displayName ?? undefined} className="group flex min-w-0 items-center gap-2.5 max-lg:min-h-11 lg:w-full">
              {avatarUrl && !avatarFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarUrl}
                  alt=""
                  width={26}
                  height={26}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-[26px] w-[26px] shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4a3b2a] to-[#2a211a] text-[11px] font-semibold text-gold">
                  {(displayName ?? '?').charAt(0).toUpperCase()}
                </span>
              )}
              <span className="min-w-0 text-[13px] group-hover:text-gold">
                <span className="block truncate">
                  <SupporterName
                    name={displayName ?? 'You'}
                    tier={supporter?.tier}
                    style={supporter?.style}
                    plain
                    className="max-w-full align-middle"
                  />
                </span>
                {characterCount != null && (
                  <span className="hidden whitespace-nowrap font-mono text-[10.5px] text-text-dim lg:block">
                    {characterCount} character{characterCount === 1 ? '' : 's'}
                  </span>
                )}
              </span>
            </ClanLink>
            {/* clan-prefix: platform — /api/auth/logout is the platform's, and signing out has to be
                a real navigation rather than a client-side route. */}
            <a
              href="/api/auth/logout?return=/"
              title="Sign out"
              aria-label="Sign out"
              className="flex shrink-0 items-center gap-1.5 rounded-md border border-card-border px-2 py-1 text-[12px] max-lg:hidden font-medium text-foreground/80 transition-colors hover:border-accent-red/50 hover:bg-accent-red/10 hover:text-accent-red"
            >
              <SignOutIcon />
              <span className="hidden sm:inline">Sign out</span>
            </a>
          </>
        ) : (
          item(loginHref(clanPrefix, pathname), 'Sign in', <PersonIcon />)
        )}
      </div>

      {/* Phones: the menu hides the rail's links, so a stream going on still shows in the bar. */}
      {liveCount > 0 && (
        <ClanLink
          href="/live"
          className="order-3 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-accent-red/40 px-2.5 text-[12px] font-semibold text-accent-red lg:hidden"
          title={`${liveCount} streaming now`}
          data-testid="bar-live-chip"
        >
          <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
          Live
        </ClanLink>
      )}
      <button
        type="button"
        className="order-3 grid h-8 w-8 max-lg:h-11 max-lg:w-11 shrink-0 place-items-center rounded-md border border-card-border text-text-muted hover:border-gold/40 hover:text-gold lg:hidden"
        aria-expanded={menuOpen}
        aria-controls="platform-menu"
        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        onClick={() => setMenuOpen((o) => !o)}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          {menuOpen ? <path d="M4 4l8 8M12 4l-8 8" /> : <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />}
        </svg>
      </button>
    </nav>
  );
}

const s = {
  width: 15,
  height: 15,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
} as const;

const HomeIcon = () => <svg {...s}><path d="M2 7l6-4.5L14 7v6.5a1 1 0 01-1 1H3a1 1 0 01-1-1V7z" /></svg>;
const ProfileIcon = () => <svg {...s}><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 14c.6-2.9 2.7-4.5 5.25-4.5s4.65 1.6 5.25 4.5" /></svg>;
const SearchIcon = () => <svg {...s}><circle cx="7" cy="7" r="4.4" /><path d="M10.4 10.4L14 14" /></svg>;
const CalendarIcon = () => <svg {...s}><rect x="2.5" y="3.5" width="11" height="10" rx="1.2" /><path d="M2.5 6.8h11M5.5 2v3M10.5 2v3" /></svg>;
const SwordsIcon = () => <svg {...s}><path d="M2.5 2.5l7.5 7.5M13.5 2.5L6 10M4 12l-1.5 1.5M12 12l1.5 1.5M8.8 11.2l2 -2M7.2 11.2l-2 -2" /></svg>;
const ChartIcon = () => <svg {...s}><path d="M3 13V8.5M8 13V3.5M13 13V6" /></svg>;
const BookIcon = () => <svg {...s}><path d="M3 2.8h7a2 2 0 012 2v8.4H5a2 2 0 01-2-2V2.8z" /><path d="M6 6h5M6 8.6h5" /></svg>;
const PersonIcon = () => <svg {...s}><circle cx="8" cy="5.5" r="2.4" /><path d="M2.8 13.2c.5-2.5 2.6-3.8 5.2-3.8s4.7 1.3 5.2 3.8" /></svg>;
const PlusIcon = () => <svg {...s}><path d="M8 3.5v9M3.5 8h9" /></svg>;
const ShieldIcon = () => <svg {...s}><path d="M8 1.9l5 1.9v4.3c0 3.2-2.1 5.4-5 6.1-2.9-.7-5-2.9-5-6.1V3.8l5-1.9z" /></svg>;
const ReplayIcon = () => <svg {...s}><rect x="2" y="3.5" width="12" height="9" rx="1.4" /><path d="M6.8 6.3v3.4L9.8 8z" /></svg>;
const LiveIcon = () => <svg {...s}><circle cx="8" cy="8" r="1.6" /><path d="M5 5a4.2 4.2 0 000 6M11 5a4.2 4.2 0 010 6M3 3a7 7 0 000 10M13 3a7 7 0 010 10" /></svg>;
const SignOutIcon = () => (
  <svg {...s}><path d="M6 14H3.5A1.5 1.5 0 012 12.5v-9A1.5 1.5 0 013.5 2H6M10.5 11L14 8l-3.5-3M14 8H6.5" /></svg>
);

/** Escape, focus and scroll lock for the open phone menu (#platform-menu); renders nothing. */
function PhoneMenuA11y({ onClose }: { onClose: () => void }) {
  const ref = useModalA11y<HTMLElement>({ onClose });
  useLayoutEffect(() => {
    ref.current = document.getElementById('platform-menu');
  }, [ref]);
  return null;
}
