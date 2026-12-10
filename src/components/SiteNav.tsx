'use client';

import { switchTargetPath } from '@/lib/clanSwitchTarget';
import SupporterName from '@/components/SupporterName';
import type { SupporterStyle } from '@/lib/supporterStyle';
import type { SupporterTierId } from '@/lib/supporterTiers';

import { usePathname } from 'next/navigation';
import ClanCrest from '@/components/ClanCrest';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';
import ClanLink, { useClanPrefixValue } from '@/components/ClanLink';
import NoticeBell from '@/components/NoticeBell';
import PendingBadge from '@/components/PendingBadge';
import CreatorChip from '@/components/CreatorChip';
import { adminMenuLabel, groupClansAndSpaces, outsiderWord, placeWord } from '@/lib/creatorSpaces';
import { clanBasePath, loginHref as loginHrefFor } from '@/lib/clanScopedPaths';

interface NavUser {
  displayName: string;
  avatarUrl: string | null;
  /** Their Anvil Supporter flair, if they have one: the same star and colours they show everywhere else. */
  supporter?: { tier: SupporterTierId; style: SupporterStyle | null } | null;
}

/** One of the signed-in person's clans, with the relationship that decides its role chip. */
export interface NavClan {
  slug: string;
  name: string;
  logoUrl?: string | null;
  seat: 'member' | 'guest' | null;
  staff: boolean;
  /** The clan grant they hold here, if any — 'owner', 'admin', 'moderator', 'treasurer', 'editor'. */
  role?: string | null;
  /** 'clan' | 'creator' (lib/creatorSpaces). In a creator space a guest seat reads "player". */
  kind?: string;
}

interface Props {
  signedIn: boolean;
  /** Live teams / captain seats / open sign-ups. 0 hides the My Team item entirely. */
  myTeams: number;
  /** The clan keeps a coffer — only then does the page have anything to show. */
  hasCoffer?: boolean;
  /** The clan runs a fund (lib/clanFund): members can chip in toward its plan. */
  hasFund?: boolean;
  isStaff: boolean;
  /** The first admin surface this person's grant may actually open in the current clan. */
  adminHref: string;
  /** Set for platform operators only: what's waiting on them (lib/staffPending). */
  platformBadge?: { count: number; title: string } | null;
  discordInvite: string | null;
  user: NavUser | null;
  /** The clan whose pages these are, or null on the apex. */
  clan: { slug: string; name: string; logoUrl?: string | null; kind?: string } | null;
  /** Every clan the signed-in person is in (includes the current one), for the switcher. */
  myClans: NavClan[];
}

/** The switcher's crest — the shared one, which shows the clan's image when it has uploaded one. */
function Crest({ slug, name, logoUrl, size = 18 }: { slug: string; name: string; logoUrl?: string | null; size?: number }) {
  return <ClanCrest variant="letter" slug={slug} name={name} logoUrl={logoUrl ?? null} size={size} />;
}

/**
 * What to call this person here.
 *
 * AUTHORITY OUTRANKS THE SEAT, and it is named rather than flattened to "staff". The old order
 * checked the seat first, so the owner of two clans saw "member" beside the one whose roster they
 * had joined and "staff" beside the one they had not — two labels, neither of them "owner", for the
 * same relationship. A seat says whether you are on the roster; a grant says whether you run the
 * place, and that is the more useful of the two to put on a switcher.
 */
/** What "guest" means, on hover — the word alone reads as "not really in". */
const GUEST_HINT = 'Guest: you can play this clan’s events; you’re not on its in-game member list';

function roleHint(c: NavClan): string | undefined {
  return roleLabel(c) === 'guest' ? GUEST_HINT : undefined;
}

function roleLabel(c: NavClan): string {
  if (c.role) return c.role;
  if (c.staff) return 'staff';
  if (c.seat === 'member') return 'member';
  if (c.seat === 'guest') return outsiderWord(c.kind);
  return '';
}

const DiscordIcon = (
  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
  </svg>
);

export default function SiteNav({ signedIn, myTeams, hasCoffer = false, hasFund = false, isStaff, adminHref, platformBadge = null, discordInvite, user, clan, myClans }: Props) {
  const [open, setOpen] = useState(false);
  const closeMenu = useCallback(() => setOpen(false), []);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const pathname = usePathname();
  const clanPrefix = useClanPrefixValue();

  // Same slug AND same namespace: a clan and a creator space may share a slug (/c/x vs /s/x).
  const isCurrent = (c: NavClan) =>
    !!clan && c.slug === clan.slug && (c.kind === 'creator') === (clan.kind === 'creator');
  const current = myClans.find(isCurrent) ?? null;
  const otherClans = myClans.filter((c) => !isCurrent(c));
  // Creator spaces are not clans: they get their own "Your spaces" group (lib/creatorSpaces).
  const otherGroups = groupClansAndSpaces(otherClans, (c) => c.kind);

  // Close the switcher on an outside click or Escape — a dropdown that traps the pointer is worse
  // than the inline list it replaces.
  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) setSwitcherOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [switcherOpen]);
  // Any navigation closes it.
  useEffect(() => {
    setSwitcherOpen(false);
  }, [pathname]);

  // Sign in and come back to where you were. The login round trip already honours `?return=`
  // end-to-end (login page -> /api/auth/discord/start -> cookie -> callback -> safeReturnPath), and
  // middleware sets it for /admin and /team — but the nav button, which is how most people sign in,
  // sent everyone to the home page. Reading someone's event board, clicking Sign in and losing the
  // page was the common way to hit that.
  const loginHref = loginHrefFor(clanPrefix, pathname);

  // Close the mobile menu on navigation so it never lingers over the next page.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // ONE NAV, TWO PLACES TO BE. Events and Members belong to a clan; on the apex there is no roster
  // to list and no board to open, and offering them anyway meant a header whose links 404 — which is
  // most of what made the platform feel like a directory bolted onto a clan site rather than one
  // system. So the apex advertises what the apex has.
  // A friends host (lib/friendEventRules) has no home, list or roster to link to: its pages are one
  // event's, reached by invite link, so its header is just the logo, the switcher and the account.
  const links = clan?.kind === 'friends'
    ? []
    : clan
    ? [
        // The clan's own home, spelled out rather than '/'. A bare '/' is the APEX, so "Home" from
        // inside a clan used to throw you out to the directory — you could not stay anywhere.
        { href: clanBasePath(clan), label: 'Home' },
        // One entry for competitions. A Skill of the Week is an event, and having two links meant
        // knowing which table the clan filed something under before you could find it. In a creator
        // space /events is the space's own list (app/events), not the clan hub.
        { href: '/events', label: 'Events' },
        // A creator space has no members — its players are on its home page (lib/creatorSpaces).
        ...(clan.kind === 'creator' ? [] : [{ href: '/members', label: 'Members' }]),
        // In-game guides: the clan's own and its copies, the Anvil library for the rest.
        { href: '/guides', label: 'Guides' },
        ...(signedIn && myTeams > 0
          ? [{ href: '/team', label: myTeams > 1 ? `My Teams · ${myTeams}` : 'My Team' }]
          : []),
        ...(hasCoffer ? [{ href: '/coffer', label: 'Coffer' }] : []),
        ...(hasFund ? [{ href: '/fund', label: 'Fund' }] : []),
      ]
    : [
        { href: '/clans', label: 'Clans' },
        { href: '/events', label: 'Events' },
        { href: '/leaderboard', label: 'Leaderboard' },
        // The Anvil library of in-game guides. Help for Anvil itself stays at /guide (the footer).
        { href: '/guides', label: 'Guides' },
      ];

  const avatar = user?.avatarUrl && !avatarFailed ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={user.avatarUrl}
      alt=""
      width={24}
      height={24}
      referrerPolicy="no-referrer"
      // A Discord avatar hash goes stale when they change it there: fall back to the initial.
      onError={() => setAvatarFailed(true)}
      className="h-6 w-6 shrink-0 rounded-full object-cover"
    />
  ) : (
    <span className="w-6 h-6 rounded-full bg-gold/20 text-gold text-xs flex items-center justify-center font-semibold">
      {(user?.displayName || '?').charAt(0).toUpperCase()}
    </span>
  );

  return (
    <>
      {/* Desktop links */}
      <div className="ml-5 hidden min-w-0 flex-1 items-center gap-1 lg:flex">
        {/* WHERE YOU ARE, AND WHAT ELSE IS YOURS.
            One control that names the clan you're in and drops down to the rest of what's yours,
            plus the ways back to the platform. It's the "you're in one app, not on this clan's site"
            control — so it renders even with a single clan, because "All clans" and "Anvil" are
            the way out, not furniture. */}
        {clan && (
          <div ref={switcherRef} className="relative mr-1 pr-2 border-r border-card-border">
            <button
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              className="flex items-center gap-2 px-2 py-1.5 rounded-md text-sm font-medium text-foreground/90 hover:bg-brown-light transition-all"
              title={clan.kind === 'creator' ? 'Your clans and spaces' : 'Switch clan'}
            >
              <Crest slug={clan.slug} name={clan.name} logoUrl={clan.logoUrl} />
              <span className="max-w-[10rem] truncate">{clan.name}</span>
              <svg className={`w-3 h-3 text-text-muted transition-transform ${switcherOpen ? 'rotate-180' : ''}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4.5L6 7.5L9 4.5" /></svg>
            </button>
            {switcherOpen && (
              <div
                role="menu"
                className="absolute left-0 top-full mt-1.5 w-64 rounded-xl border border-card-border bg-card-bg shadow-xl overflow-hidden z-50"
              >
                {current && (
                  <div className="flex items-center gap-2.5 px-3 py-2.5 border-b border-card-border">
                    <Crest slug={current.slug} name={current.name} logoUrl={current.logoUrl ?? clan?.logoUrl} size={26} />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">{current.name}</div>
                      <div className="text-[11px] text-text-muted" title={roleHint(current)}>You’re here{roleLabel(current) && ` · ${roleLabel(current)}`}</div>
                    </div>
                  </div>
                )}
                {otherClans.length > 0 && (
                  <div className="py-1 max-h-64 overflow-y-auto">
                    {otherGroups.map((g) => (
                      <div key={g.key}>
                        <div className="px-3 pt-1.5 pb-1 text-[10px] uppercase tracking-wider text-text-muted/70">{g.label}</div>
                        {g.items.map((o) => (
                          <ClanLink
                            key={o.slug}
                            href={switchTargetPath(pathname ?? '/', o)}
                            role="menuitem"
                            className="flex items-center gap-2.5 px-3 py-2 hover:bg-brown-light transition-all"
                          >
                            <Crest slug={o.slug} name={o.name} logoUrl={o.logoUrl} size={20} />
                            <span className="text-sm text-foreground/90 truncate flex-1">{o.name}</span>
                            {g.key === 'spaces' && <CreatorChip />}
                            {roleLabel(o) && (
                              <span title={roleHint(o)} className="text-[10px] px-1.5 py-0.5 rounded-full bg-brown-light text-text-muted shrink-0">{roleLabel(o)}</span>
                            )}
                          </ClanLink>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
                <div className="border-t border-card-border py-1">
                  <ClanLink prefetch={false} href="/clans" role="menuitem" className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all">
                    <span className="w-[18px] text-center">⛨</span> All clans
                  </ClanLink>
                  {signedIn && (
                    <ClanLink prefetch={false} href="/clans/new" role="menuitem" className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all">
                      <span className="w-[18px] text-center text-gold">＋</span> Create a clan
                    </ClanLink>
                  )}
                  <ClanLink prefetch={false} href="/host" role="menuitem" className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all">
                    <span className="w-[18px] text-center text-gold">▶</span> Host an event
                  </ClanLink>
                  <ClanLink prefetch={false} href="/" role="menuitem" className="flex items-center gap-2.5 px-3 py-2 text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all">
                    <span className="w-[18px] text-center">⌂</span> Anvil
                  </ClanLink>
                </div>
              </div>
            )}
          </div>
        )}
        {links
          .filter((l) => l.href !== '/team')
          .map((l) => (
            <ClanLink
              key={l.href}
              href={l.href}
              className="whitespace-nowrap px-3 py-1.5 rounded-md text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all"
            >
              {l.label}
            </ClanLink>
          ))}

        <div className="ml-auto flex items-center gap-1.5 pl-2">
          {/* My teams: a chip with a count, so a second line can never happen. */}
          {signedIn && clan && myTeams > 0 && (
            <ClanLink
              href="/team"
              title={myTeams > 1 ? `You're on ${myTeams} teams` : 'Your team'}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-card-border px-3 py-1 text-sm text-foreground/85 hover:border-gold/40 hover:text-gold transition-all"
            >
              {myTeams > 1 ? 'My teams' : 'My team'}
              {myTeams > 1 && <span className="rounded-full bg-gold/15 px-1.5 text-[11px] font-semibold text-gold tabular-nums">{myTeams}</span>}
            </ClanLink>
          )}

          {/* Staff surfaces. One menu when there are two (the clan's admin and the platform's);
              a plain link when there is one. /staff lives on the apex, never under a clan's prefix. */}
          {isStaff && platformBadge ? (
            <Menu
              label={
                <>
                  Manage
                  {platformBadge.count > 0 && <PendingBadge count={platformBadge.count} title={platformBadge.title} />}
                </>
              }
              buttonClass="text-gold/80 hover:text-gold hover:bg-gold/10"
              pathname={pathname}
            >
              <ClanLink prefetch={false} href={adminHref} role="menuitem" className={MENU_ITEM}>
                {adminMenuLabel(clan?.kind)}
              </ClanLink>
              <a href="/staff" role="menuitem" className={MENU_ITEM}>
                Platform staff
                {platformBadge.count > 0 && <PendingBadge count={platformBadge.count} title={platformBadge.title} />}
              </a>
            </Menu>
          ) : isStaff ? (
            <ClanLink href={adminHref} className="px-3 py-1.5 rounded-md text-sm text-gold/80 hover:text-gold hover:bg-gold/10 transition-all">
              Admin
            </ClanLink>
          ) : platformBadge ? (
            <a href="/staff" className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm text-gold/80 hover:text-gold hover:bg-gold/10 transition-all">
              Platform
              {platformBadge.count > 0 && <PendingBadge count={platformBadge.count} title={platformBadge.title} />}
            </a>
          ) : null}

          {signedIn && user && <NoticeBell />}

          {discordInvite && (
            <a
              href={discordInvite}
              target="_blank"
              rel="noopener noreferrer"
              title={`The ${placeWord(clan?.kind)}'s Discord`}
              aria-label={`The ${placeWord(clan?.kind)}'s Discord`}
              className="p-2 rounded-md text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/10 transition-all"
            >
              {DiscordIcon}
            </a>
          )}

          {signedIn && user ? (
            // You: profile, settings, supporting Anvil and signing out, under your own name.
            <Menu
              label={
                <>
                  {avatar}
                  <SupporterName
                    name={user.displayName}
                    tier={user.supporter?.tier}
                    style={user.supporter?.style}
                    plain
                    className="max-w-[9rem] truncate text-sm text-foreground/85"
                  />
                </>
              }
              buttonClass="pl-1.5 border-l border-card-border rounded-l-none ml-1 hover:bg-brown-light"
              align="right"
              pathname={pathname}
            >
              <ClanLink prefetch={false} href="/profile" role="menuitem" title="Your characters, teams and settings" className={MENU_ITEM}>
                Your profile
              </ClanLink>
              {/* Head-to-head lives on the apex and belongs to the person, like the profile. */}
              <ClanLink prefetch={false} href="/challenges" role="menuitem" className={MENU_ITEM}>
                Challenges
              </ClanLink>
              {/* Your recordings, replay clips and streams (app/replays), and who is streaming (app/live). */}
              <ClanLink prefetch={false} href="/replays" role="menuitem" className={MENU_ITEM}>
                Your replays
              </ClanLink>
              <ClanLink prefetch={false} href="/live" role="menuitem" className={MENU_ITEM}>
                Live now
              </ClanLink>
              <ClanLink prefetch={false} href="/settings" role="menuitem" className={MENU_ITEM}>
                Settings
              </ClanLink>
              {/* Anvil is paid for by its supporters, so the way in is one click from every page. */}
              <ClanLink prefetch={false} href="/supporter" role="menuitem" className={`${MENU_ITEM} text-gold`}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden><path d="M8 1.2l2 4.3 4.7.6-3.4 3.2.9 4.6L8 11.6 3.8 13.9l.9-4.6L1.3 6.1 6 5.5z" /></svg>
                Support Anvil
              </ClanLink>
              <div className="my-1 border-t border-card-border" />
              <a href="/api/auth/logout?return=/" role="menuitem" className={`${MENU_ITEM} hover:!text-accent-red`}>
                Sign out
              </a>
            </Menu>
          ) : (
            <>
              <ClanLink
                href="/supporter"
                title="Support Anvil"
                aria-label="Support Anvil"
                className="p-2 rounded-md text-gold hover:text-gold-light hover:bg-gold/10 transition-all"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden><path d="M8 1.2l2 4.3 4.7.6-3.4 3.2.9 4.6L8 11.6 3.8 13.9l.9-4.6L1.3 6.1 6 5.5z" /></svg>
              </ClanLink>
              {/* ClanLink keeps login clan-aware; loginHref (usePathname) carries the return. */}
              <ClanLink
                href={loginHref}
                className="ml-1 px-3 py-1.5 rounded-md text-sm bg-gold/10 text-gold hover:bg-gold/20 transition-all border border-gold/30"
              >
                Sign in
              </ClanLink>
            </>
          )}
        </div>
      </div>

      {/* Mobile: avatar shortcut + hamburger */}
      <div className="flex lg:hidden items-center gap-1">
        {signedIn && user && <NoticeBell />}
        {signedIn && user && (
          <ClanLink href="/profile" className="p-1.5 rounded-md hover:bg-brown-light max-lg:flex max-lg:h-11 max-lg:w-11 max-lg:items-center max-lg:justify-center" title={user.displayName}>
            {avatar}
          </ClanLink>
        )}
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          data-menu-toggle
          className="p-2 rounded-md text-text-muted hover:text-foreground hover:bg-brown-light transition-all max-lg:flex max-lg:h-11 max-lg:w-11 max-lg:items-center max-lg:justify-center"
        >
          {open ? (
            <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          ) : (
            <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M3 5.5h14M3 10h14M3 14.5h14" />
            </svg>
          )}
        </button>
      </div>

      {/* Mobile menu panel: overlays the page (absolute under the bar, scrolls inside), closes on
          navigation, Escape and an outside tap. */}
      {open && (
        <PhoneSheet onClose={closeMenu}>
          <div className="px-4 py-3 flex flex-col gap-1">
            {/* Your clans — the switcher, on mobile. Present with one clan too: the way back is here. */}
            {clan && (
              <div className="mb-2 pb-2 border-b border-card-border flex flex-col gap-0.5">
                {current && (
                  <div className="flex items-center gap-2.5 px-3 py-1.5">
                    <Crest slug={current.slug} name={current.name} logoUrl={current.logoUrl ?? clan?.logoUrl} size={22} />
                    <span className="text-sm font-semibold text-foreground truncate">{current.name}</span>
                    <span className="ml-auto text-xs text-text-muted">here</span>
                  </div>
                )}
                {otherGroups.map((g) => (
                  <div key={g.key} className="flex flex-col gap-0.5">
                    <div className="px-3 pt-1.5 text-xs uppercase tracking-wider text-text-muted/70">{g.label}</div>
                    {g.items.map((o) => (
                      <ClanLink
                        key={o.slug}
                        href={switchTargetPath(pathname ?? '/', o)}
                        onClick={closeMenu}
                        className="flex min-h-11 items-center gap-2.5 px-3 py-2 rounded-md hover:bg-brown-light transition-all"
                      >
                        <Crest slug={o.slug} name={o.name} logoUrl={o.logoUrl} />
                        <span className="text-sm text-foreground/90 truncate flex-1">{o.name}</span>
                        {g.key === 'spaces' && <CreatorChip />}
                        {roleLabel(o) && <span className="text-xs text-text-muted">{roleLabel(o)}</span>}
                      </ClanLink>
                    ))}
                  </div>
                ))}
                <div className="flex gap-1 px-1 pt-1">
                  <ClanLink href="/clans" onClick={closeMenu} className="flex min-h-11 flex-1 items-center justify-center px-2 py-1.5 rounded-md text-xs text-text-muted hover:bg-brown-light transition-all">All clans</ClanLink>
                  <ClanLink href="/" onClick={closeMenu} className="flex min-h-11 flex-1 items-center justify-center px-2 py-1.5 rounded-md text-xs text-text-muted hover:bg-brown-light transition-all">Anvil</ClanLink>
                </div>
              </div>
            )}
            {links.map((l) => (
              <ClanLink
                key={l.href}
                href={l.href}
                onClick={closeMenu}
                className="flex min-h-11 items-center px-3 py-2.5 rounded-md text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all"
              >
                {l.label}
              </ClanLink>
            ))}
            {signedIn && (
              <ClanLink
                href="/challenges"
                onClick={closeMenu}
                className="flex min-h-11 items-center px-3 py-2.5 rounded-md text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all"
              >
                Challenges
              </ClanLink>
            )}
            {isStaff && (
              <ClanLink
                href={adminHref}
                onClick={closeMenu}
                className="flex min-h-11 items-center px-3 py-2.5 rounded-md text-sm text-gold/70 hover:text-gold hover:bg-gold/10 transition-all"
              >
                Admin
              </ClanLink>
            )}
            {platformBadge && (
              <a href="/staff" className="flex min-h-11 items-center gap-1.5 px-3 py-2.5 rounded-md text-sm text-gold/70 hover:text-gold hover:bg-gold/10 transition-all">
                Platform
                {platformBadge.count > 0 && <PendingBadge count={platformBadge.count} title={platformBadge.title} />}
              </a>
            )}
            <ClanLink
              href="/supporter"
              onClick={closeMenu}
              className="min-h-11 px-3 py-2.5 rounded-md text-sm text-gold hover:text-gold-light hover:bg-gold/10 transition-all flex items-center gap-1.5"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden><path d="M8 1.2l2 4.3 4.7.6-3.4 3.2.9 4.6L8 11.6 3.8 13.9l.9-4.6L1.3 6.1 6 5.5z" /></svg>
              Support Anvil
            </ClanLink>
            {discordInvite && (
              <a
                href={discordInvite}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 px-3 py-2.5 rounded-md text-sm text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/10 transition-all flex items-center gap-1.5"
              >
                {DiscordIcon}
                Discord
              </a>
            )}
            <div className="border-t border-card-border mt-1 pt-2 flex flex-col gap-1">
              {signedIn && user ? (
                <>
                  <ClanLink
                    href="/profile"
                    onClick={closeMenu}
                    className="flex min-h-11 items-center gap-2 px-3 py-2 rounded-md hover:bg-brown-light transition-all min-w-0"
                  >
                    {avatar}
                    <SupporterName
                      name={user.displayName}
                      tier={user.supporter?.tier}
                      style={user.supporter?.style}
                      plain
                      className="text-sm text-foreground/80 truncate"
                    />
                  </ClanLink>
                  <ClanLink
                    prefetch={false}
                    href="/replays"
                    onClick={closeMenu}
                    className="flex min-h-11 items-center px-3 py-2.5 rounded-md text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all"
                  >
                    Your replays
                  </ClanLink>
                  <ClanLink
                    prefetch={false}
                    href="/live"
                    onClick={closeMenu}
                    className="flex min-h-11 items-center px-3 py-2.5 rounded-md text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all"
                  >
                    Live now
                  </ClanLink>
                  <ClanLink
                    prefetch={false}
                    href="/settings"
                    onClick={closeMenu}
                    className="flex min-h-11 items-center px-3 py-2.5 rounded-md text-sm text-text-muted hover:text-foreground hover:bg-brown-light transition-all"
                  >
                    Settings
                  </ClanLink>
                  {/* Sign out is last and set apart, so it is never next to something you tap often. */}
                  <a
                    href="/api/auth/logout?return=/"
                    className="mt-3 flex min-h-11 items-center justify-center gap-1.5 border-t border-card-border px-3 py-2 pt-3 text-sm font-medium text-foreground/70 transition-all hover:text-accent-red"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden><path d="M6 14H3.5A1.5 1.5 0 012 12.5v-9A1.5 1.5 0 013.5 2H6M10.5 11L14 8l-3.5-3M14 8H6.5" /></svg>
                    Sign out
                  </a>
                </>
              ) : (
                <ClanLink
                  href={loginHref}
                  onClick={closeMenu}
                  className="flex min-h-11 items-center justify-center px-3 py-2.5 rounded-md text-sm bg-gold/10 text-gold hover:bg-gold/20 transition-all border border-gold/30"
                >
                  Sign in
                </ClanLink>
              )}
            </div>
          </div>
        </PhoneSheet>
      )}
    </>
  );
}

/**
 * The phone menu's frame: Escape, focus and scroll lock come from useModalA11y; a tap outside (on
 * the layer under it) also closes it. Positioned under the bar and capped to the screen so the menu scrolls inside itself
 * instead of pushing the page down.
 */
function PhoneSheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useModalA11y<HTMLDivElement>({ onClose });
  return (
    <>
      {/* A real layer under the menu, over the page. A document-level listener closed the menu on an
          outside tap but let the same tap through, so it also opened whatever row was under the
          finger. This takes the tap and nothing else gets it. */}
      <div aria-hidden onClick={onClose} className="lg:hidden absolute inset-x-0 top-full h-[100dvh] bg-black/40" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        tabIndex={-1}
        className="lg:hidden absolute top-full inset-x-0 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b-2 border-gold/20 bg-card-bg shadow-xl focus:outline-none"
      >
        {children}
      </div>
    </>
  );
}

const MENU_ITEM =
  'flex items-center gap-2 px-3 py-2 text-sm text-foreground/85 hover:text-foreground hover:bg-brown-light transition-all';

/**
 * A small dropdown for the nav (Manage, you): opens on click, closes on an outside click, Escape or
 * any navigation. The switcher keeps its own, richer one.
 */
function Menu({
  label,
  children,
  buttonClass = '',
  align = 'left',
  pathname,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  buttonClass?: string;
  align?: 'left' | 'right';
  pathname: string | null;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 rounded-md text-sm transition-all ${buttonClass}`}
      >
        {label}
        <svg className={`w-3 h-3 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 4.5L6 7.5L9 4.5" />
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute top-full mt-1.5 min-w-[12rem] overflow-hidden rounded-xl border border-card-border bg-card-bg py-1 shadow-xl z-50 ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
