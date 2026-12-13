'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import BetaTag from '@/components/BetaTag';
import ClanLink, { ClanPrefixProvider, useClanPrefixValue, useClanRelativePath } from '@/components/ClanLink';
import ClanCrest from '@/components/ClanCrest';
import CreatorChip from '@/components/CreatorChip';
import NoticeBell from '@/components/NoticeBell';
import PendingBadge from '@/components/PendingBadge';
import SupporterName from '@/components/SupporterName';
import { useModalA11y } from '@/hooks/useModalA11y';
import { CHANGED_EVENT } from '@/lib/clanFetch';
import { switchTargetPath } from '@/lib/clanSwitchTarget';
import { groupClansAndSpaces, outsiderWord, placeWord } from '@/lib/creatorSpaces';
import { clanBasePath, loginHref as loginHrefFor } from '@/lib/clanScopedPaths';
import type { SupporterStyle } from '@/lib/supporterStyle';
import type { SupporterTierId } from '@/lib/supporterTiers';
import type { StaffNav } from '@/lib/staffNav';
import { openGlobalSearch } from '@/components/shell/GlobalSearch';
import { RailHeading, RailItems, rowClass, under } from './RailGroups';
import { useRailSlotTarget } from './RailSlot';

/** One of the signed-in person's clans, with the relationship that decides its role word. */
export interface RailPlace {
  slug: string;
  name: string;
  logoUrl?: string | null;
  seat: 'member' | 'guest' | null;
  staff: boolean;
  role?: string | null;
  kind?: string;
  /** Something is running there now. */
  live?: boolean;
}

interface Props {
  /** The clan whose pages these are, or null on the apex. */
  clan: { slug: string; name: string; logoUrl?: string | null; kind?: string } | null;
  /** Every clan the signed-in person is in (includes the current one). */
  places: RailPlace[];
  user: {
    displayName: string;
    avatarUrl: string | null;
    supporter?: { tier: SupporterTierId; style: SupporterStyle | null } | null;
  } | null;
  /** The clan pages worth listing for this person (see the root layout for why each may be absent). */
  clanPages: { myTeams: number; coffer: boolean; fund: boolean; discordInvite: string | null };
  /** What they run here, or null. */
  staff: StaffNav | null;
  /** Platform operator: the /staff link with what's waiting on it. */
  platform: { count: number; title: string } | null;
  /** Writes the Anvil guide library without a platform role. */
  guideLibrary: boolean;
  /** Their own page: their main character's, or their locker. */
  profileHref: string | null;
  /** Their friends events (lib/friendEvents), or null to leave the group out. */
  friends: { live: { id: number; name: string; href: string }[]; total: number } | null;
  /** Streams running now that this person may see listed (lib/replayHome liveNowCount): a count on Live now. */
  liveCount?: number;
  /** The recording module is open to this person (lib/recordingSwitch): off, Your replays and Live now are left out. */
  recording?: boolean;
  /**
   * On one of Anvil's own pages, the clan the rail keeps showing (the last one visited, else the
   * first of theirs): `clan` is that clan and `prefix` its address, so its links still go there.
   */
  away?: { prefix: string } | null;
}

/**
 * THE ONE MENU. It replaces three: the Anvil rail the apex had, the top bar every clan page had, and
 * the admin sidebar that sat under that top bar on every staff page (so Guides and Coffer were each
 * listed twice, pointing at different pages, and a player page had no way back into admin at all).
 *
 * Top to bottom it is the order somebody thinks in: where am I (the clan, and the switch to another),
 * the clan's own pages, what I run here, the page I am on (an event's own pages, filled in by that
 * page through RailSlot), then the platform, then me.
 *
 * A player sees the same rail without the staff group. A stranger sees the clan's public pages and a
 * Sign in.
 *
 * ONE ELEMENT, TWO SHAPES. From `lg` it is a sticky column. Below, the same element is a drawer that
 * slides in from the left, under a slim top bar that keeps the clan, the bell and you in view. It is
 * one element rather than two so a page's section (RailSlot) has one place to render into.
 */
export default function AppRail({ clan, places, user, clanPages, staff, platform, guideLibrary, profileHref, friends, liveCount = 0, recording = true, away = null }: Props) {
  const here = useClanRelativePath();
  const pathname = usePathname() ?? '/';
  const prefix = useClanPrefixValue();
  const slotRef = useRailSlotTarget();
  useFreshRail();
  // Remember where they were, so Anvil's own pages keep this clan's part of the rail (root layout).
  useEffect(() => {
    if (clan && !away) document.cookie = `anvil_rail_place=${encodeURIComponent(`${clan.kind === 'creator' ? 'creator' : 'clan'}:${clan.slug}`)}; path=/; max-age=31536000; samesite=lax`;
  }, [clan, away]);
  // A clan's rows never light up on Anvil's own pages: they are that clan's, not this page's.
  const clanHere = away ? '\u0000' : here;

  // The drawer is open only for the page it was opened on, so any navigation closes it.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === pathname;
  const close = useCallback(() => setOpenFor(null), []);
  // The clan list is open only on the page it was opened on, like the drawer.
  const [switchingOn, setSwitchingOn] = useState<string | null>(null);
  const switching = switchingOn === pathname;
  const setSwitching = (fn: (v: boolean) => boolean) => setSwitchingOn(fn(switching) ? pathname : null);
  // The clan list floats over the rail; a click anywhere else, or Escape, closes it.
  const switchRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!switching) return;
    const onDown = (e: PointerEvent) => {
      if (!switchRef.current?.contains(e.target as Node)) setSwitchingOn(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSwitchingOn(null);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [switching]);

  const signedIn = !!user;
  const isCurrent = (c: RailPlace) => !!clan && c.slug === clan.slug && (c.kind === 'creator') === (clan.kind === 'creator');
  const current = places.find(isCurrent) ?? null;
  const others = places.filter((c) => !isCurrent(c));
  const groups = groupClansAndSpaces(others, (c) => c.kind);
  const loginHref = loginHrefFor(prefix, pathname);

  const link = (href: string, label: string, icon: React.ReactNode, opts: { exact?: boolean; badge?: { count: number; title: string } | null; hint?: string; match?: string; clanSide?: boolean; after?: React.ReactNode } = {}) => {
    const at = opts.match ?? href;
    const h = opts.clanSide ? clanHere : here;
    const active = opts.exact ? h === at : under(h, at);
    return (
      <ClanLink key={href} href={href} title={opts.hint} aria-current={active ? 'page' : undefined} className={rowClass(active)}>
        <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center ${active ? 'text-gold' : 'text-text-dim'}`}>{icon}</span>
        <span className="truncate">{label}</span>
        {opts.badge && opts.badge.count > 0 && <span className="ml-auto"><PendingBadge count={opts.badge.count} title={opts.badge.title} /></span>}
        {opts.after}
      </ClanLink>
    );
  };

  const kind = clan?.kind;
  const clanHome = clan ? clanBasePath(clan) : '/';
  // A friends host has no home, list or roster: its pages are one event's, reached by invite link.
  // A page the staff group already lists (Events, People, Money) is not listed twice: the staff line
  // is the way in, and each of those pages links on to the public one.
  const runs = new Set((staff?.items ?? []).map((i) => i.href));
  const clanLinks = clan && kind !== 'friends'
    ? [
        link(clanHome, kind === 'creator' ? 'Space home' : 'Clan home', <HomeIcon />, { exact: true, match: '/', clanSide: true }),
        ...(runs.has('/admin/events') || runs.has('/admin/schedule') ? [] : [link('/events', 'Events', <CalendarIcon />, { clanSide: true })]),
        ...(kind === 'creator' || runs.has('/admin/people') ? [] : [link('/members', 'Members', <PeopleIcon />, { clanSide: true })]),
        link('/guides', 'Guides', <BookIcon />, { clanSide: true }),
        ...(signedIn && clanPages.myTeams > 0 ? [link('/team', clanPages.myTeams > 1 ? 'My teams' : 'My team', <FlagIcon />, { clanSide: true, badge: clanPages.myTeams > 1 ? { count: clanPages.myTeams, title: `You're on ${clanPages.myTeams} teams` } : null })] : []),
        ...(clanPages.coffer && !runs.has('/admin/money') ? [link('/coffer', 'Coffer', <CoinIcon />, { clanSide: true })] : []),
        ...(clanPages.fund ? [link('/fund', 'Fund', <CoinIcon />, { clanSide: true })] : []),
      ]
    : [];

  const roleWord = (c: RailPlace | null): string => {
    if (!c) return signedIn ? 'Visiting' : '';
    if (c.role) return c.role.charAt(0).toUpperCase() + c.role.slice(1);
    if (c.staff) return 'Staff';
    if (c.seat === 'member') return 'Member';
    if (c.seat === 'guest') return outsiderWord(c.kind).replace(/^./, (x) => x.toUpperCase());
    return '';
  };

  const avatar = (size: number) => <Avatar url={user?.avatarUrl ?? null} name={user?.displayName ?? '?'} size={size} />;

  // The platform: the same wherever you are. On the apex it is all there is, so it leads.
  const anvilGroup = (
    <div className="flex flex-col gap-px">
        <RailHeading>Anvil</RailHeading>
        {!clan && link('/', 'Home', <HomeIcon />, { exact: true })}
        {!clan && profileHref && link(profileHref, profileHref.startsWith('/p/') ? 'My public profile' : 'Your profile', <PersonIcon />)}
        {!clan && link('/events', 'Events', <CalendarIcon />)}
        {link('/clans', 'Clan Hall', <SearchIcon />, { exact: true })}
        {link('/leaderboard', 'Hall of Records', <ChartIcon />)}
        {signedIn && link('/challenges', 'Challenges', <SwordsIcon />)}
        {/* Scene replays (app/replays): your recordings, replay clips and streams, one click away
            instead of typed addresses. Live now (app/live) shows a count while someone you may watch streams. */}
        {recording && signedIn && link('/replays', 'Your replays', <ReplayIcon />, { after: <BetaTag small className="ml-auto" /> })}
        {recording && link('/live', 'Live now', <LiveIcon />, {
          exact: true,
          hint: liveCount > 0 ? `${liveCount} streaming now` : 'Players streaming their game on Anvil',
          after: (
            <>
              <BetaTag small className="ml-auto" />
              {liveCount > 0 && (
              <span className="ml-1.5 inline-flex items-center gap-1 rounded bg-accent-red/15 px-1.5 text-[10.5px] font-semibold tabular-nums text-accent-red" data-testid="rail-live-dot">
                <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
                {liveCount}
              </span>
              )}
            </>
          ),
        })}
        {!clan && link('/guides', 'Guides', <BookIcon />)}
        {!clan && link('/host', 'Host an event', <PlusIcon />)}
        {link('/guide', 'Help', <HelpIcon />, { hint: 'Using Anvil: the plugin, events, proofs' })}
        {/* Anvil is paid for by its supporters, so the way in is on every page. */}
        <ClanLink href="/supporter" className={`${rowClass(under(here, '/supporter'))} !text-gold`}>
          <span className="grid h-[18px] w-[18px] shrink-0 place-items-center"><StarIcon /></span>
          <span className="truncate">Support Anvil</span>
        </ClanLink>
      </div>
  );

  // The platform (/staff) is a place of its own, like a clan: its menu is the rail, under a card
  // that says where you are and the way back, not a boxed list wedged between Anvil's links.
  const inPlatform = !clan && (here === '/staff' || here.startsWith('/staff/'));

  const rail = inPlatform ? (
    <>
      <div className="flex items-center gap-2.5 rounded-lg border border-card-border bg-card-bg/70 px-2.5 py-2 max-lg:min-h-12">
        <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-md bg-gold/15 text-gold"><ShieldIcon /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-foreground">Anvil platform</span>
          <span className="block truncate text-[11px] text-text-muted">Every clan, not one</span>
        </span>
      </div>
      <div ref={slotRef} className="flex flex-col gap-4 empty:hidden" />
      <ClanLink prefetch={false} href="/" className={rowClass(false)}>
        <span className="grid h-[18px] w-[18px] shrink-0 place-items-center text-text-dim">←</span>
        <span className="truncate">Back to Anvil</span>
      </ClanLink>
    </>
  ) : (
    <>
      {/* Where am I, and the way to anywhere else that is mine. On Anvil's own pages there is no "where"
          to show (the logo above says it), so your clans are listed as rows further down instead. */}
      <ClanScope prefix={away?.prefix ?? null}>
      {clan && <div ref={switchRef} className="relative">
        <button
          type="button"
          onClick={() => setSwitching((v) => !v)}
          aria-expanded={switching}
          className="flex w-full items-center gap-2.5 rounded-lg border border-card-border bg-card-bg/70 px-2.5 py-2 text-left transition-colors hover:border-gold/35 max-lg:min-h-12"
        >
          {clan ? (
            <ClanCrest variant="letter" slug={clan.slug} name={clan.name} logoUrl={clan.logoUrl ?? null} size={26} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/icon-48.png" alt="" width={26} height={26} className="shrink-0 rounded-md" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-semibold text-foreground">{clan ? clan.name : 'Anvil'}</span>
            <span className="block truncate text-[11px] text-text-muted">
              {clan ? [roleWord(current), places.length > 1 ? `switch ${placeWord(kind)}` : ''].filter(Boolean).join(', ') : places.length ? 'Your clans' : 'Find a clan'}
            </span>
          </span>
          <svg className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform ${switching ? 'rotate-180' : ''}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <path d="M3 4.5L6 7.5L9 4.5" />
          </svg>
        </button>
        {switching && (
          <div className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-[70vh] overflow-y-auto rounded-lg border border-card-border bg-card-bg shadow-2xl">
            {groups.map((g) => (
              <div key={g.key} className="py-1">
                <RailHeading aside={<span className="font-mono text-[10px] text-text-dim/70">{g.items.length}</span>}>{g.label}</RailHeading>
                <div className="max-h-[40vh] overflow-y-auto">
                  {g.items.map((o) => (
                    <ClanLink
                      key={`${o.kind}:${o.slug}`}
                      href={clan && !away ? switchTargetPath(pathname, o) : clanBasePath(o)}
                      className="flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] text-text-muted transition-colors hover:bg-brown-light hover:text-foreground max-lg:min-h-11"
                    >
                      <ClanCrest variant="letter" slug={o.slug} name={o.name} logoUrl={o.logoUrl ?? null} size={18} />
                      <span className="min-w-0 flex-1 truncate">{o.name}</span>
                      {g.key === 'spaces' && <CreatorChip />}
                      {o.live && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-green-light" title="Something is running" />}
                      <span className="shrink-0 text-[10.5px] text-text-dim">{roleWord(o)}</span>
                    </ClanLink>
                  ))}
                </div>
              </div>
            ))}
            <div className="flex flex-col border-t border-card-border py-1">
              {clan && (
                <ClanLink prefetch={false} href="/" className="flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] text-text-muted hover:bg-brown-light hover:text-foreground max-lg:min-h-11">
                  <span className="w-[18px] text-center text-text-dim">⌂</span> Anvil home
                </ClanLink>
              )}
              <ClanLink prefetch={false} href="/clans" className="flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] text-text-muted hover:bg-brown-light hover:text-foreground max-lg:min-h-11">
                <span className="w-[18px] text-center text-gold">＋</span> {signedIn ? 'Join or start a clan' : 'Find a clan'}
              </ClanLink>
              <ClanLink prefetch={false} href="/host" className="flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] text-text-muted hover:bg-brown-light hover:text-foreground max-lg:min-h-11">
                <span className="w-[18px] text-center text-gold">▶</span> Host an event
              </ClanLink>
            </div>
          </div>
        )}
      </div>}

      {!clan && anvilGroup}

      {!clan && signedIn && (
        <div className="flex flex-col gap-px">
          {groups.map((g) => (
            <div key={g.key} className="flex flex-col gap-px">
              <RailHeading>{g.key === 'spaces' ? 'Your spaces' : 'Your clans'}</RailHeading>
              {g.items.map((o) => (
                <ClanLink key={`${o.kind}:${o.slug}`} href={clanBasePath(o)} className={rowClass(false)}>
                  <ClanCrest variant="letter" slug={o.slug} name={o.name} logoUrl={o.logoUrl ?? null} size={18} />
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {o.live && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-green-light" title="Something is running" />}
                  <span className="shrink-0 text-[10.5px] text-text-dim">{roleWord(o)}</span>
                </ClanLink>
              ))}
            </div>
          ))}
          {groups.length === 0 && <RailHeading>Your clans</RailHeading>}
          <ClanLink prefetch={false} href="/clans" className={rowClass(false)}>
            <span className="grid h-[18px] w-[18px] shrink-0 place-items-center text-gold"><PlusIcon /></span>
            <span className="truncate">{places.length ? 'Join or start a clan' : 'Find or start a clan'}</span>
          </ClanLink>
        </div>
      )}

      {clanLinks.length > 0 && (
        <div className="flex flex-col gap-px">
          {clanLinks}
          {clanPages.discordInvite && (
            <a href={clanPages.discordInvite} target="_blank" rel="noopener noreferrer" className={rowClass(false)}>
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center text-indigo-400"><DiscordIcon /></span>
              <span className="truncate">Discord</span>
              <span className="ml-auto text-[11px] text-text-dim" aria-hidden>↗</span>
            </a>
          )}
        </div>
      )}

      {/* What they run here. The way back into it from any page, a player's included. */}
      {staff && (
        <div className="flex flex-col">
          <RailHeading
            aside={
              staff.primary && (
                <ClanLink prefetch={false} href={staff.primary.href} className="rounded-md border border-gold/30 bg-gold/10 px-1.5 py-0.5 text-[11px] font-semibold text-gold hover:bg-gold/20 max-lg:px-2.5 max-lg:py-1.5">
                  {staff.primary.label}
                </ClanLink>
              )
            }
          >
            {staff.label}
          </RailHeading>
          <RailItems items={staff.items} here={clanHere} />
          {staff.guide && (
            <ClanLink prefetch={false} href={staff.guide.href} className={`${rowClass(under(clanHere, staff.guide.href))} mt-1`}>
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center text-text-dim"><HelpIcon /></span>
              <span className="truncate">{staff.guide.label}</span>
            </ClanLink>
          )}
        </div>
      )}

      </ClanScope>

      {friends && (
        <div className="flex flex-col gap-px">
          <RailHeading aside={friends.total > 0 ? <span className="font-mono text-[10px] text-text-dim/70">{friends.total}</span> : null}>Friends events</RailHeading>
          {link('/host/friends', friends.total > 0 ? 'Your friends events' : 'Host for friends', <PlusIcon />)}
          {friends.live.map((e) => (
            <ClanLink key={e.id} href={e.href} className={rowClass(false)}>
              <span className="w-[18px]" />
              <span className="truncate">{e.name}</span>
              <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-accent-green-light" title="Running now" />
            </ClanLink>
          ))}
        </div>
      )}

      {clan && anvilGroup}

      {(platform || guideLibrary) && (
        <div className="flex flex-col gap-px">
          <RailHeading>Anvil staff</RailHeading>
          {platform && link('/staff', 'Platform', <ShieldIcon />, { badge: platform })}
          {guideLibrary && link('/staff/guides', 'Guide library', <ShieldIcon />)}
        </div>
      )}

      {/* The page's own section, when it has one (your settings' sections). LAST, so the rows above
          are in the same place on every page and never pushed down by it. See RailSlot. */}
      <div ref={slotRef} className="flex flex-col gap-4 empty:hidden" />
    </>
  );

  const you = (
    <div className="border-t border-card-border-soft pt-3">
      {user ? (
        <AccountMenu
          avatar={avatar(28)}
          name={<SupporterName name={user.displayName} tier={user.supporter?.tier} style={user.supporter?.style} plain className="max-w-full align-middle" />}
        />
      ) : (
        <ClanLink href={loginHref} className="flex min-h-10 flex-1 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-sm font-medium text-gold hover:bg-gold/20 max-lg:min-h-11">
          Sign in
        </ClanLink>
      )}
    </div>
  );

  // The one search (components/shell/GlobalSearch, Ctrl K): events, your clans' settings, your own.
  const searchButton = signedIn ? (
    <button
      type="button"
      onClick={() => {
        close();
        openGlobalSearch();
      }}
      title="Search (Ctrl K)"
      aria-label="Search"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-text-muted hover:bg-brown-light hover:text-gold max-lg:h-11 max-lg:w-11"
    >
      <SearchIcon />
    </button>
  ) : null;

  return (
    <>
      {/* PHONES AND TABLETS: a slim bar that keeps where you are, the bell and you in view. The whole
          menu is the drawer behind the button. */}
      <header className="sticky top-0 z-40 flex h-14 items-center gap-1 border-b border-card-border bg-brown-dark/95 px-2 backdrop-blur-sm lg:hidden">
        <button
          type="button"
          onClick={() => setOpenFor(open ? null : pathname)}
          aria-expanded={open}
          aria-controls="app-rail"
          aria-label={open ? 'Close menu' : 'Open menu'}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-md text-text-muted hover:bg-brown-light hover:text-gold"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            {open ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 5.5h14M3 10h14M3 14.5h14" />}
          </svg>
        </button>
        <ClanLink href={clanHome} className="flex min-h-11 min-w-0 items-center gap-2 px-1">
          {clan ? (
            <ClanCrest variant="letter" slug={clan.slug} name={clan.name} logoUrl={clan.logoUrl ?? null} size={24} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/icon-48.png" alt="" width={24} height={24} className="shrink-0 rounded-md" />
          )}
          <span className={`truncate font-semibold ${clan ? 'text-[15px] text-foreground' : 'display text-[18px] text-gold'}`}>{clan ? clan.name : 'Anvil'}</span>
        </ClanLink>
        <span className="flex-1" />
        {/* Phones: the drawer hides the rail, so a stream going on still shows in the bar. */}
        {recording && liveCount > 0 && (
          <ClanLink
            href="/live"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-semibold text-accent-red"
            title={`${liveCount} streaming now`}
            data-testid="bar-live-chip"
          >
            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
            Live
          </ClanLink>
        )}
        {searchButton}
        {user && <NoticeBell />}
        {user ? (
          <ClanLink href="/profile" aria-label="Your profile" className="grid h-11 w-11 shrink-0 place-items-center rounded-md hover:bg-brown-light">
            {avatar(26)}
          </ClanLink>
        ) : (
          <ClanLink href={loginHref} className="ml-1 rounded-md border border-gold/30 bg-gold/10 px-3 py-2 text-sm text-gold">
            Sign in
          </ClanLink>
        )}
      </header>

      {open && <div aria-hidden onClick={close} className="fixed inset-0 z-40 bg-black/55 lg:hidden" />}
      {open && <DrawerA11y onClose={close} />}

      <nav
        id="app-rail"
        aria-label="Main"
        className={`fixed inset-y-0 left-0 z-50 flex w-[86vw] max-w-[310px] flex-col border-r border-card-border bg-brown-dark transition-transform duration-200 lg:sticky lg:top-0 lg:z-30 lg:h-screen lg:w-[248px] lg:max-w-none lg:shrink-0 lg:translate-x-0 lg:self-start lg:transition-none ${
          open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a')) close();
        }}
      >
        <div className="flex items-center gap-2 px-4 pb-2 pt-4">
          <ClanLink href="/" className="group flex min-w-0 items-center gap-2.5" title="Anvil">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon-48.png" alt="" width={26} height={26} className="shrink-0 rounded-md" />
            <span className="display text-[18px] font-semibold text-gold group-hover:text-gold-light">Anvil</span>
          </ClanLink>
          <span className="flex-1" />
          <span className="max-lg:hidden">{searchButton}</span>
          {user && <NoticeBell className="max-lg:hidden" menuAt="fixed left-[256px] top-3" />}
          <button type="button" onClick={close} aria-label="Close menu" className="grid h-11 w-11 place-items-center rounded-md text-text-muted hover:text-gold lg:hidden">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-3 pb-3 [scrollbar-color:rgba(201,162,77,0.25)_transparent] [scrollbar-width:thin]">
          {rail}
        </div>
        <div className="px-3 pb-3">{you}</div>
      </nav>
    </>
  );
}

/**
 * You, at the foot of the rail: one row that opens a small menu (profile, settings, sign out). It used
 * to be the row plus two loose icons, and the settings one read as a light-mode switch.
 */
function AccountMenu({ avatar, name }: { avatar: React.ReactNode; name: React.ReactNode }) {
  // Open only on the page it was opened on: picking one of its links closes it.
  const pathname = usePathname() ?? '/';
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean | ((o: boolean) => boolean)) => setOpenOn((typeof v === 'function' ? v(open) : v) ? pathname : null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpenOn(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const item = 'flex items-center gap-2.5 px-3 py-2 text-[13px] text-text-muted hover:bg-brown-light hover:text-foreground max-lg:min-h-11';
  return (
    <div ref={ref} className="relative">
      {open && (
        <div role="menu" className="absolute inset-x-0 bottom-full mb-1.5 overflow-hidden rounded-lg border border-card-border bg-card-bg py-1 shadow-xl">
          <ClanLink role="menuitem" href="/profile" className={item}><PersonIcon /> Profile and characters</ClanLink>
          <ClanLink role="menuitem" href="/settings" className={item}><SlidersIcon /> Account settings</ClanLink>
          {/* clan-prefix: platform -- signing out is the platform's, and a real navigation */}
          <a role="menuitem" href="/api/auth/logout?return=/" className={`${item} border-t border-card-border-soft hover:!text-accent-red`}><SignOutIcon /> Sign out</a>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="group flex w-full min-w-0 items-center gap-2.5 rounded-md p-1 text-left hover:bg-brown-light max-lg:min-h-11"
      >
        {avatar}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] group-hover:text-gold">{name}</span>
          <span className="block truncate text-[11px] text-text-dim">Profile, settings, sign out</span>
        </span>
        <svg className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform ${open ? '' : 'rotate-180'}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <path d="M3 4.5L6 7.5L9 4.5" />
        </svg>
      </button>
    </div>
  );
}

/** Escape, focus and scroll lock while the phone drawer is open; renders nothing. */
function DrawerA11y({ onClose }: { onClose: () => void }) {
  const ref = useModalA11y<HTMLElement>({ onClose });
  useLayoutEffect(() => {
    ref.current = document.getElementById('app-rail');
  }, [ref]);
  return null;
}

/**
 * Keeps the rail's counts true. The root layout draws them once, and does not draw again when the page
 * beside it saves something, so they are asked for again just after any change made on the page and
 * when the tab is looked at again. Waits while a field is being typed in.
 */
function useFreshRail(): void {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    const run = () => {
      if (typing()) return arm(1500);
      last = Date.now();
      router.refresh();
    };
    const arm = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, ms);
    };
    const onChanged = () => arm(600);
    const onVisible = () => document.visibilityState === 'visible' && Date.now() - last > 20_000 && arm(300);
    window.addEventListener(CHANGED_EVENT, onChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(CHANGED_EVENT, onChanged);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router]);
}

function Avatar({ url, name, size }: { url: string | null; name: string; size: number }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setFailed(true)} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
    );
  }
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4a3b2a] to-[#2a211a] text-[11px] font-semibold text-gold" style={{ width: size, height: size }}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

const s = { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true } as const;
const HomeIcon = () => <svg {...s}><path d="M2 7l6-4.5L14 7v6.5a1 1 0 01-1 1H3a1 1 0 01-1-1V7z" /></svg>;
const CalendarIcon = () => <svg {...s}><rect x="2.5" y="3.5" width="11" height="10" rx="1.2" /><path d="M2.5 6.8h11M5.5 2v3M10.5 2v3" /></svg>;
const PeopleIcon = () => <svg {...s}><circle cx="6" cy="5.5" r="2.3" /><path d="M1.8 13c.5-2.3 2.2-3.5 4.2-3.5s3.7 1.2 4.2 3.5M10.5 3.4a2.2 2.2 0 010 4.3M12 9.7c1.2.4 2 1.6 2.3 3.3" /></svg>;
const BookIcon = () => <svg {...s}><path d="M3 2.8h7a2 2 0 012 2v8.4H5a2 2 0 01-2-2V2.8z" /><path d="M6 6h5M6 8.6h5" /></svg>;
const FlagIcon = () => <svg {...s}><path d="M3.5 14V2.5M3.5 3h8l-1.6 2.7L11.5 8.5h-8" /></svg>;
const CoinIcon = () => <svg {...s}><circle cx="8" cy="8" r="5.5" /><path d="M8 5v6M6.3 6.4c.4-.6 1-.9 1.7-.9 1 0 1.7.5 1.7 1.2 0 1.6-3.4.9-3.4 2.6 0 .7.7 1.2 1.7 1.2.8 0 1.4-.3 1.8-.9" /></svg>;
const PersonIcon = () => <svg {...s}><circle cx="8" cy="5.5" r="2.4" /><path d="M2.8 13.2c.5-2.5 2.6-3.8 5.2-3.8s4.7 1.3 5.2 3.8" /></svg>;
const SearchIcon = () => <svg {...s}><circle cx="7" cy="7" r="4.4" /><path d="M10.4 10.4L14 14" /></svg>;
const ChartIcon = () => <svg {...s}><path d="M3 13V8.5M8 13V3.5M13 13V6" /></svg>;
const ReplayIcon = () => <svg {...s}><rect x="2" y="3.5" width="12" height="9" rx="1.4" /><path d="M6.8 6.3v3.4L9.8 8z" /></svg>;
const LiveIcon = () => <svg {...s}><circle cx="8" cy="8" r="1.6" /><path d="M5 5a4.2 4.2 0 000 6M11 5a4.2 4.2 0 010 6M3 3a7 7 0 000 10M13 3a7 7 0 010 10" /></svg>;
const SwordsIcon = () => <svg {...s}><path d="M2.5 2.5l7.5 7.5M13.5 2.5L6 10M4 12l-1.5 1.5M12 12l1.5 1.5M8.8 11.2l2 -2M7.2 11.2l-2 -2" /></svg>;
const PlusIcon = () => <svg {...s}><path d="M8 3.5v9M3.5 8h9" /></svg>;
const HelpIcon = () => <svg {...s}><circle cx="8" cy="8" r="5.8" /><path d="M6.4 6.3c.2-.9.9-1.5 1.7-1.5 1 0 1.7.6 1.7 1.5 0 1.3-1.7 1.3-1.7 2.6M8.1 11.2v.1" /></svg>;
const ShieldIcon = () => <svg {...s}><path d="M8 1.9l5 1.9v4.3c0 3.2-2.1 5.4-5 6.1-2.9-.7-5-2.9-5-6.1V3.8l5-1.9z" /></svg>;
const SlidersIcon = () => <svg {...s}><path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6" /><circle cx="10" cy="4.5" r="1.5" /><circle cx="6" cy="11.5" r="1.5" /></svg>;
const StarIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden><path d="M8 1.2l2 4.3 4.7.6-3.4 3.2.9 4.6L8 11.6 3.8 13.9l.9-4.6L1.3 6.1 6 5.5z" /></svg>;
const SignOutIcon = () => <svg {...s}><path d="M6 14H3.5A1.5 1.5 0 012 12.5v-9A1.5 1.5 0 013.5 2H6M10.5 11L14 8l-3.5-3M14 8H6.5" /></svg>;
const DiscordIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
  </svg>
);

/** The remembered clan's rows link into that clan from Anvil's own pages (AppRail `away`). */
function ClanScope({ prefix, children }: { prefix: string | null; children: React.ReactNode }) {
  return prefix == null ? <>{children}</> : <ClanPrefixProvider prefix={prefix}>{children}</ClanPrefixProvider>;
}
