'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import AnvilMark from '@/components/AnvilMark';
import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import CopyLinkButton from '@/components/CopyLinkButton';
import MotionImg from '@/components/MotionImg';
import AskToJoinDrawer, { type AskClan, type AskState } from '@/components/AskToJoinDrawer';
import Input from '@/components/Input';
import {
  CLAN_FOCUS,
  FOCUS_LABEL,
  NO_FILTERS,
  PLAY_TIME_LABEL,
  PLAY_TIMES,
  TYPE_COLOR,
  WELCOME_LABEL,
  WELCOME_TYPES,
  fitRank,
  matchesFilters,
  mixKnownLine,
  mixLine,
  type AccountMix,
  type ClanFilters,
  type ClanFocus,
  type Fit,
  type PlayTime,
  type WelcomeType,
} from '@/lib/recruitRules';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { BoostedBadge, BoostedClanName } from '@/components/ClanBoost';
import { SupporterStar } from '@/components/SupporterName';
import type { TenureStepId } from '@/lib/supporterTiers';
import { boostPerks, byBoostLevel } from '@/lib/clanBoostRules';
import { clanBasePath } from '@/lib/clanScopedPaths';

export interface LookupClan {
  slug: string;
  name: string;
  members: number;
  /** The clan's own image, or null for the generated crest. */
  logoUrl?: string | null;
  /** The clan's wide banner, or null for a strip tinted from its crest. */
  bannerUrl?: string | null;
  bannerPosition?: number | null;
  /** The one-line hook from the clan's public profile. */
  tagline?: string | null;
  focus?: ClanFocus[];
  recruiting?: boolean;
  openToChallenges?: boolean;
  events?: number;
  /** What is running there now, if anything — the one thing worth reading first. */
  doing: string | null;
  /** The viewer's own standing here, so their clans do not offer them a way to apply. */
  seat: 'member' | 'guest' | null;
  /** The viewer is its owner or an admin. A clan with no roster yet gives them no seat. */
  runs?: boolean;
  /** In-game name proven, so this is the clan it says it is. */
  verified: boolean;
  /** How long it has paid for Anvil without a break (lib/clanTenure). */
  tenure?: { id: TenureStepId; months: number; line: string } | null;
  /** 'approval' | 'open' | 'closed'. */
  guestPolicy: string;
  /** 'creator' for a creator space (lib/creatorSpaces): no members, so no member pulse. */
  kind?: string;
  /** A creator space on Silver or up (lib/creatorPlans featuredListing): listed first by default. */
  featured?: boolean;
  /** Members who gained anything in seven days. */
  activeThisWeek: number;
  xpThisWeek: number;
  /** Its clan boost level in force (lib/clanBoosts): badge, name colour, order, featured row. */
  boostLevel?: number;
  boostNameStyle?: import('@/lib/clanBoostRules').ClanBoostNameStyle | null;
  /** Level 2+: the clan's own one-line pitch to recruits. */
  recruitingLine?: string | null;
  /** Recruiting (lib/recruit): the account-type mix of its members, counts only. */
  mix?: AccountMix | null;
  /** Types it takes; empty = all. */
  welcomeTypes?: WelcomeType[];
  plays?: PlayTime[];
  /** "1,750 total, 50 Chambers of Xeric kills", or null when it asks nothing. */
  reqLine?: string | null;
  /** "Europe, UTC+1". */
  region?: string | null;
  /** The viewer's main character against it, or null with no character. */
  fit?: Fit | null;
  /** The viewer's request here. */
  ask?: AskState;
}

export interface LookupViewer {
  signedIn: boolean;
  /** Signed in and a member of no in-game clan: recruiting clans that fit them lead. */
  clanless: boolean;
  main: { rsn: string; typeLabel: string | null; totalLevel: number | null } | null;
}

type Sort = 'active' | 'size' | 'name';



/**
 * Somewhere to play, or somebody to play against.
 *
 * THE QUESTION THIS PAGE ANSWERS is "would I join this clan", and a table of names and member counts
 * answers none of it. Each clan is drawn the way a Discord server invite is — its banner, its icon,
 * its one-line pitch — because that is the card people already know how to read, and it puts the
 * clan's own identity first and the numbers second.
 *
 * EVERY CLAN IN ONE LIST, the viewer's own included. They used to be split out into a row of chips
 * above, which with three clans on the platform left the actual list nearly empty. A clan you are in
 * is marked on its card instead, and simply offers no way to apply.
 *
 * Sorted by ACTIVITY by default, not alphabetically. A directory ordered by name tells you who is
 * called what; ordered by who is playing, the first card is somewhere worth clicking.
 *
 * CLANS AND CREATORS APART. A creator space (lib/creatorSpaces) is not a clan — no in-game clan, no
 * members — so the clan list, its counts and its filters are clans only, and listed creator spaces
 * get their own "Creators" section below (featured ones first), matched by the same search box.
 */

export default function ClanLookup({ clans: everything, viewer = NO_VIEWER }: { clans: LookupClan[]; viewer?: LookupViewer }) {
  const [asks, setAsks] = useState<Record<string, AskState>>({});
  const withAsks = useMemo(() => everything.map((c) => (c.slug in asks ? { ...c, ask: asks[c.slug] } : c)), [everything, asks]);
  const clans = useMemo(() => withAsks.filter((c) => !isCreatorSpace(c)), [withAsks]);
  const creators = useMemo(() => withAsks.filter((c) => isCreatorSpace(c)), [withAsks]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('active');
  // Someone with no clan is here to find one: start on clans taking members.
  const [filters, setFilters] = useState<ClanFilters>(viewer.clanless ? { ...NO_FILTERS, recruiting: 'taking' } : NO_FILTERS);
  const [asking, setAsking] = useState<AskClan | null>(null);

  // `/clans?ask=<slug>`: the clan home's and the plugin's "Ask to join on Anvil" open the form here.
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get('ask');
    const c = slug ? everything.find((x) => x.slug === slug && !isCreatorSpace(x)) : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the address once, after hydration
    if (c) setAsking(askClan(c));
  }, [everything]);

  const filtering = filters.type != null || filters.recruiting !== 'any' || filters.plays != null || filters.content.length > 0 || filters.meets;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    let filtered = clans;
    if (q) {
      filtered = filtered.filter(
        (c) => c.name.toLowerCase().includes(q) || c.slug.includes(q) || (c.tagline ?? '').toLowerCase().includes(q),
      );
    }
    filtered = filtered.filter((c) =>
      matchesFilters({ recruiting: !!c.recruiting, welcomeTypes: c.welcomeTypes ?? [], plays: c.plays ?? [], focus: c.focus ?? [], fit: c.fit ?? null }, filters),
    );
    return [...filtered].sort((a, b) => {
      // No clan yet: taking members and fits you first, whatever the sort.
      const lead = viewer.clanless ? fitRank({ recruiting: !!a.recruiting, fit: a.fit ?? null }) - fitRank({ recruiting: !!b.recruiting, fit: b.fit ?? null }) : 0;
      if (lead) return lead;
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'size') return b.members - a.members || a.name.localeCompare(b.name);
      // Activity, and the share that played breaks the tie — so a small clan that all turned up
      // outranks a large one where the same number did. Boosted clans first in this default order
      // and in search results (a boost perk: placement, never a rank anywhere else).
      return byBoostLevel(a, b) || b.activeThisWeek - a.activeThisWeek || share(b) - share(a) || a.name.localeCompare(b.name);
    });
  }, [clans, query, sort, filters, viewer.clanless]);

  // SPOTLIGHT and FEATURED, while nobody is searching or filtering: Level 3 clans get the spotlight at
  // the very top, Level 2 the Featured row under it (lib/clanBoostRules boostPerks). They're left out
  // of the list below meanwhile, so no clan shows twice.
  const browsing = !query.trim() && !filtering;
  const spotlight = useMemo(() => (browsing ? clans.filter((c) => boostPerks(c.boostLevel ?? 0).spotlight).sort(byActivity) : []), [clans, browsing]);
  const featured = useMemo(
    () => (browsing ? clans.filter((c) => boostPerks(c.boostLevel ?? 0).featured && !boostPerks(c.boostLevel ?? 0).spotlight).sort(byActivity) : []),
    [clans, browsing],
  );
  const featuredSlugs = useMemo(() => new Set([...spotlight, ...featured].map((c) => c.slug)), [spotlight, featured]);
  const list = useMemo(() => shown.filter((c) => !featuredSlugs.has(c.slug)), [shown, featuredSlugs]);

  // Creators: the search applies; the clan filters do not. Featured spaces first (a Silver+ perk,
  // lib/creatorPlans featuredListing), then whoever is live, then events run.
  const shownCreators = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q ? creators.filter((c) => c.name.toLowerCase().includes(q) || c.slug.includes(q) || (c.tagline ?? '').toLowerCase().includes(q)) : creators;
    return [...filtered].sort(
      (a, b) =>
        Number(!!b.featured) - Number(!!a.featured) || Number(!!b.doing) - Number(!!a.doing) || (b.events ?? 0) - (a.events ?? 0) || a.name.localeCompare(b.name),
    );
  }, [creators, query]);

  // The platform at a glance — the same four-cell strip the Hall of Records opens its clans with.
  const totals = useMemo(
    () => ({
      clans: clans.length,
      members: clans.reduce((n, c) => n + c.members, 0),
      played: clans.reduce((n, c) => n + c.activeThisWeek, 0),
      live: clans.filter((c) => c.doing).length,
    }),
    [clans],
  );

  const ask = (c: LookupClan) => setAsking(askClan(c));

  return (
    <div className="mx-auto w-full max-w-6xl">
      <header className="relative mb-6 overflow-hidden">
        <AnvilMark size={190} className="pointer-events-none absolute -top-10 right-0 hidden text-gold/[0.04] sm:block" />
        <h1 className="display display-lg relative text-[clamp(1.7rem,4vw,2.2rem)] font-semibold">Clan Hall</h1>
        <p className="relative mt-2 max-w-[62ch] text-[14.5px] text-text-muted">
          For when you want somewhere to play, or somebody to play against. Joining one never affects the others: your account and characters
          follow you between them.
        </p>
      </header>

      {/* BOTH WAYS IN, side by side. Joining is the common case: Ask to join on a card sends the clan's
          staff your character with its checks. Starting one is a button, not a footnote. */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <div className={`rounded-xl border p-4 ${viewer.clanless ? 'border-gold/30 bg-gold/[0.06]' : 'border-card-border bg-card-bg'}`}>
          <p className={`text-[14.5px] font-semibold ${viewer.clanless ? 'text-gold' : ''}`}>{viewer.clanless ? 'Find your clan and ask to join' : 'Join a clan'}</p>
          <p className="mt-1 text-[13px] text-text-muted">
            Press Ask to join on a clan taking members. Their staff see {viewer.main ? viewer.main.rsn : 'your character'} as Anvil knows it, with a
            tick for each thing they ask.
          </p>
          <p className="mt-2 text-[12.5px] text-text-dim">
            Can&rsquo;t find your clan? It may not be on Anvil yet. Ask its leader to start it, and send them this:{' '}
            <CopyLinkButton
              path="/clans/new"
              label="Copy the link"
              className="rounded-md border border-card-border px-2 py-0.5 text-[12px] text-gold transition-colors hover:border-gold-dark"
            />
          </p>
        </div>
        <ClanLink
          href="/clans/new"
          className="group flex items-center gap-4 rounded-xl border border-card-border bg-card-bg p-4 transition-colors hover:border-gold/50 hover:bg-gold/10"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-semibold text-gold">Start your own clan</span>
            <span className="mt-1 block text-[13px] text-text-muted">Free, and live as soon as you submit.</span>
          </span>
          <span className="shrink-0 text-[13px] text-gold transition-transform group-hover:translate-x-0.5">Start →</span>
        </ClanLink>
        <ClanLink
          href="/clans/list"
          className="group flex items-center gap-4 rounded-xl border border-card-border bg-card-bg p-4 transition-colors hover:border-gold/50 hover:bg-gold/10 sm:col-span-2"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-semibold text-gold">Just want recruits? List your clan</span>
            <span className="mt-1 block text-[13px] text-text-muted">One short form and players can ask to join. No plugin or member list needed.</span>
          </span>
          <span className="shrink-0 text-[13px] text-gold transition-transform group-hover:translate-x-0.5">List it →</span>
        </ClanLink>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-card-border bg-card-border lg:grid-cols-4">
        <Stat label="Clans listed" value={totals.clans.toLocaleString()} />
        <Stat label="Members" value={totals.members.toLocaleString()} />
        <Stat label="Played this week" value={totals.played.toLocaleString()} />
        <Stat label="Running now" value={totals.live.toLocaleString()} dot={totals.live > 0} note={totals.live === 1 ? 'clan with a live event' : 'clans with a live event'} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
        <FilterSidebar filters={filters} onChange={setFilters} viewer={viewer} />

        <section className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clans…"
              aria-label="Search clans"
              className="min-w-0 flex-1 rounded-lg bg-card-bg px-3.5 py-2 text-[14px]"
            />
            <Chips
              value={sort}
              onChange={setSort}
              options={[
                ['active', 'Most active'],
                ['size', 'Biggest'],
                ['name', 'A–Z'],
              ]}
            />
          </div>

          {spotlight.length > 0 && (
            <section className="mb-8">
              <div className="mb-1 flex items-center gap-2.5">
                <span className="h-5 w-1 rounded-sm bg-gradient-to-b from-[#ffd27a] via-[#ff7ab8] to-[#7a8cff]" />
                <h2 className="text-[16.5px] font-semibold">Spotlight</h2>
                <span className="font-mono text-[11px] text-text-dim">{spotlight.length}</span>
              </div>
              <p className="mb-3 text-[13px] text-text-muted">Clans their own members boosted to Level 3. Not a ranking.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {spotlight.map((c) => (
                  <div key={c.slug} className="rounded-[13px] bg-gradient-to-br from-[#ffd27a]/40 via-[#ff7ab8]/40 to-[#7a8cff]/40 p-px">
                    <Card clan={c} />
                  </div>
                ))}
              </div>
            </section>
          )}

          {featured.length > 0 && (
            <section className="mb-8">
              <div className="mb-1 flex items-center gap-2.5">
                <span className="h-5 w-1 rounded-sm bg-gold" />
                <h2 className="text-[16.5px] font-semibold">Featured</h2>
                <span className="font-mono text-[11px] text-text-dim">{featured.length}</span>
              </div>
              <p className="mb-3 text-[13px] text-text-muted">Clans their own members boosted to Level 2.</p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {featured.map((c) => (
                  <Card key={c.slug} clan={c} />
                ))}
              </div>
            </section>
          )}

          <div className="mb-3 flex items-center gap-2.5">
            <span className="h-5 w-1 rounded-sm bg-gold" />
            <h2 className="text-[16.5px] font-semibold" data-testid="clan-count">
              {filtering ? `${shown.length} clan${shown.length === 1 ? '' : 's'} fit` : 'Every clan'}
            </h2>
            {!filtering && <span className="font-mono text-[11px] text-text-dim">{list.length}</span>}
            {viewer.clanless && <span className="ml-auto text-[12px] text-text-dim">Taking members and fits you first</span>}
          </div>

          {list.length === 0 && featured.length === 0 && spotlight.length === 0 ? (
            <p className="rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">
              {query
                ? `Nothing matching “${query}”. Not on Anvil yet? Ask your clan’s leader to start it.`
                : clans.length > 0
                  ? 'No clan fits that yet. Try fewer filters.'
                  : 'No clans are listed yet.'}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {list.map((c) => (
                <RecruitCard key={c.slug} clan={c} viewer={viewer} onAsk={ask} />
              ))}
              <StartYourOwn />
            </div>
          )}

          {shownCreators.length > 0 && (
            <section id="creators" className="mt-10 scroll-mt-24">
              <div className="mb-1 flex items-center gap-2.5">
                <span className="h-5 w-1 rounded-sm bg-gold" />
                <h2 className="text-[16.5px] font-semibold">Creators</h2>
                <span className="font-mono text-[11px] text-text-dim">{shownCreators.length}</span>
              </div>
              <p className="mb-3 text-[13px] text-text-muted">Streamers and groups hosting events on Anvil without an in-game clan. Anyone can play.</p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {shownCreators.map((c) => (
                  <Card key={c.slug} clan={c} />
                ))}
              </div>
            </section>
          )}

          <p className="mt-6 text-xs text-text-dim">
            Every clan here chose to be listed. A clan that keeps to itself is still reachable by link if it allows that: being unlisted is not the
            same as being private.
          </p>
        </section>
      </div>

      <AskToJoinDrawer clan={asking} onClose={() => setAsking(null)} onChange={(slug, a) => setAsks((v) => ({ ...v, [slug]: a }))} />
    </div>
  );
}

const NO_VIEWER: LookupViewer = { signedIn: false, clanless: false, main: null };

/** The filter column: who a clan welcomes, whether it is taking members, when it plays, what it does, and whether you fit. */
function FilterSidebar({ filters, onChange, viewer }: { filters: ClanFilters; onChange: (f: ClanFilters) => void; viewer: LookupViewer }) {
  const set = <K extends keyof ClanFilters>(k: K, v: ClanFilters[K]) => onChange({ ...filters, [k]: v });
  return (
    <aside className="flex flex-col gap-4 self-start rounded-xl border border-card-border bg-card-bg p-4" aria-label="Find a clan">
      <span className="text-[15px] font-semibold">Find a clan</span>
      <FilterGroup label="Account types welcome">
        <Pill on={filters.type == null} onClick={() => set('type', null)}>
          Any
        </Pill>
        {WELCOME_TYPES.map((t) => (
          <Pill key={t} on={filters.type === t} onClick={() => set('type', t)}>
            {WELCOME_LABEL[t]}
          </Pill>
        ))}
      </FilterGroup>
      <FilterGroup label="Recruiting">
        {(
          [
            ['taking', 'Taking members'],
            ['invite', 'Not taking now'],
            ['any', 'Any'],
          ] as const
        ).map(([k, l]) => (
          <Pill key={k} on={filters.recruiting === k} onClick={() => set('recruiting', k)}>
            {l}
          </Pill>
        ))}
      </FilterGroup>
      <FilterGroup label="Plays most">
        <Pill on={filters.plays == null} onClick={() => set('plays', null)}>
          Any
        </Pill>
        {PLAY_TIMES.map((t) => (
          <Pill key={t} on={filters.plays === t} onClick={() => set('plays', t)}>
            {PLAY_TIME_LABEL[t]}
          </Pill>
        ))}
      </FilterGroup>
      <FilterGroup label="Content">
        {CLAN_FOCUS.filter((f) => f !== 'ironman').map((f) => {
          const on = filters.content.includes(f);
          return (
            <Pill key={f} on={on} onClick={() => set('content', on ? filters.content.filter((x) => x !== f) : [...filters.content, f])}>
              {FOCUS_LABEL[f]}
            </Pill>
          );
        })}
      </FilterGroup>
      {viewer.main ? (
        <>
          <button
            type="button"
            aria-pressed={filters.meets}
            onClick={() => set('meets', !filters.meets)}
            className={`rounded-lg border px-3 py-2 text-left text-[12.5px] transition-colors ${
              filters.meets ? 'border-[#86e0b4] bg-[#86e0b41a] text-[#86e0b4]' : 'border-card-border text-text-muted hover:text-foreground'
            }`}
          >
            {filters.meets ? '✓ ' : ''}I meet the requirements
          </button>
          <span className="text-[11.5px] leading-snug text-text-dim">
            Checks your own character: {viewer.main.rsn}
            {viewer.main.typeLabel ? `, ${viewer.main.typeLabel}` : ''}
            {viewer.main.totalLevel ? `, ${viewer.main.totalLevel.toLocaleString()} total` : ''}.
          </span>
        </>
      ) : (
        <span className="text-[11.5px] leading-snug text-text-dim">
          {viewer.signedIn ? 'Link a character to check which clans you meet.' : 'Sign in to check which clans your character meets.'}
        </span>
      )}
    </aside>
  );
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] text-text-muted">{label}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
        on ? 'border-gold bg-gold/[0.12] font-semibold text-gold-light' : 'border-card-border text-text-muted hover:text-foreground'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * One clan in the recruiting list: who it is and what it does on the left, who is in it (the
 * account-type mix, counts only) and who it welcomes on the right, and Ask to join.
 */
function RecruitCard({ clan, viewer, onAsk }: { clan: LookupClan; viewer: LookupViewer; onAsk: (c: LookupClan) => void }) {
  const level = clan.boostLevel ?? 0;
  const focus = clan.focus ?? [];
  const mix = clan.mix ?? null;
  const meta = [clan.region, ...(rosterIn(clan) ? [`${clan.members.toLocaleString()} member${clan.members === 1 ? '' : 's'}`, `${clan.activeThisWeek.toLocaleString()} played this week`] : [NO_ROSTER])]
    .filter(Boolean)
    .join(', ');
  const ask = clan.ask ?? null;
  const welcome = clan.welcomeTypes ?? [];
  const fit = clan.fit ?? null;
  const btn = 'rounded-lg px-3.5 py-1.5 text-[13px] transition-colors';

  return (
    <div className="grid gap-4 rounded-xl border border-card-border bg-card-bg px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_300px]" data-testid="recruit-card">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center gap-3">
          <ClanLink href={clanBasePath(clan)} className="shrink-0">
            <ClanCrest name={clan.name} logoUrl={clan.logoUrl} size={42} rounded="rounded-xl" />
          </ClanLink>
          <div className="min-w-0">
            <ClanLink href={clanBasePath(clan)} className="flex items-center gap-1.5 hover:text-gold">
              <BoostedClanName name={clan.name} level={level} nameStyle={clan.boostNameStyle} className="truncate text-[16px] font-semibold" />
              {clan.verified && (
                <span title="In-game name verified" className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-green/80 text-[10px] font-bold text-brown-dark">
                  ✓
                </span>
              )}
              {perksBadge(level)}
            </ClanLink>
            <span className="block truncate text-[12px] text-text-dim">{meta}</span>
          </div>
          <span
            className={`ml-auto shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
              clan.seat ? 'bg-gold/10 text-gold' : clan.recruiting ? 'bg-[#86e0b41f] text-[#86e0b4]' : 'bg-brown-light text-text-muted'
            }`}
          >
            {clan.seat ? (clan.seat === 'member' ? 'Your clan' : 'You’re a guest') : clan.recruiting ? 'Taking members' : 'Not taking members'}
          </span>
        </div>
        <p className="line-clamp-2 text-[13px] text-text-muted">
          {clan.tagline ?? (clan.events ? `${clan.events} event${clan.events === 1 ? '' : 's'} run on Anvil.` : 'New on Anvil.')}
          {clan.doing && <span className="ml-1 text-accent-green-light">Running now: {clan.doing}.</span>}
        </p>
        {boostPerks(level).recruitingLine && clan.recruitingLine && !clan.seat && (
          <p className="line-clamp-2 text-[12.5px] leading-snug text-[#ffc2de]">{clan.recruitingLine}</p>
        )}
        {focus.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {focus.map((f) => (
              <span key={f} className="rounded-full border border-card-border px-2 py-px text-[11.5px] text-text-muted">
                {FOCUS_LABEL[f]}
              </span>
            ))}
          </div>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-2 text-[12.5px]">
          {clan.reqLine ? (
            <span className={fit?.meets ? 'text-[#86e0b4]' : fit?.lines.some((l) => l.ok === false) ? 'text-[#ff9b8f]' : 'text-text-muted'}>
              {fit?.meets ? '✓ You meet: ' : fit?.lines.some((l) => l.ok === false) ? '✕ ' : 'Asks for: '}
              {clan.reqLine}
            </span>
          ) : (
            clan.recruiting && <span className="text-text-dim">No requirements listed</span>
          )}
          <span className="ml-auto">
            {clan.seat ? (
              <ClanLink href={clanBasePath(clan)} className="text-[13px] text-gold hover:text-gold-light">
                Open →
              </ClanLink>
            ) : ask?.status === 'open' ? (
              <button type="button" onClick={() => onAsk(clan)} className={`${btn} border border-card-border text-text-muted hover:text-foreground`}>
                {ask.staffReply ? 'Asked, they replied' : 'Asked, waiting'}
              </button>
            ) : ask?.status === 'accepted' ? (
              <button type="button" onClick={() => onAsk(clan)} className={`${btn} border border-[#86e0b4]/50 text-[#86e0b4]`}>
                They said yes
              </button>
            ) : clan.runs ? (
              <ClanLink href={`${clanBasePath(clan)}/admin/clan#clan-recruiting`} className="text-[13px] text-gold hover:text-gold-light">
                You run this clan, edit recruiting
              </ClanLink>
            ) : clan.recruiting ? (
              viewer.signedIn ? (
                <button type="button" onClick={() => onAsk(clan)} className={`${btn} bg-gold font-semibold text-brown-dark hover:bg-gold-light`} data-testid="ask-to-join">
                  Ask to join
                </button>
              ) : (
                <ClanLink href={`/login?return=${encodeURIComponent(`/clans?ask=${clan.slug}`)}`} className={`${btn} bg-gold font-semibold text-brown-dark hover:bg-gold-light`}>
                  Sign in to ask
                </ClanLink>
              )
            ) : (
              <ClanLink href={clanBasePath(clan)} className="text-[13px] text-text-dim hover:text-gold">
                View clan →
              </ClanLink>
            )}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex text-[12px] text-text-muted">
          <span>Who&rsquo;s in it</span>
          <span className="ml-auto text-text-dim">{mix && mix.known > 0 ? mixKnownLine(mix) : 'not known yet'}</span>
        </div>
        {mix && mix.parts.length > 0 ? (
          <>
            <div className="flex h-3 overflow-hidden rounded-full bg-brown-light" role="img" aria-label={mixLine(mix, 5)}>
              {mix.parts.map((p) => (
                <span key={p.type} style={{ width: `${p.pct}%`, background: TYPE_COLOR[p.type] }} />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-text-muted">
              {mix.parts.map((p) => (
                <span key={p.type} className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-sm" style={{ background: TYPE_COLOR[p.type] }} />
                  {p.pct}% {WELCOME_LABEL[p.type].toLowerCase()}
                </span>
              ))}
            </div>
          </>
        ) : (
          <div className="h-3 rounded-full bg-brown-light" />
        )}
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] text-text-dim">Welcome:</span>
          {(welcome.length ? welcome : WELCOME_TYPES).map((w) => (
            <span key={w} className="rounded-md bg-[#86e0b41f] px-1.5 py-px text-[11.5px] text-[#86e0b4]">
              {WELCOME_LABEL[w]}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function perksBadge(level: number) {
  return boostPerks(level).badge ? <BoostedBadge level={level} compact /> : null;
}

function Stat({ label, value, note, dot }: { label: string; value: string; note?: string; dot?: boolean }) {
  return (
    <div className="bg-card-bg px-4 py-3">
      <p className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-text-dim">{label}</p>
      <p className="mt-1 flex items-center gap-2 text-[20px] font-semibold tabular-nums">
        {dot && <span className="h-2 w-2 rounded-full bg-accent-green-light shadow-[0_0_8px] shadow-accent-green-light/60" />}
        {value}
      </p>
      {note && <p className="font-mono text-[10px] text-text-dim">{note}</p>}
    </div>
  );
}

function Chips<K extends string>({
  value,
  onChange,
  options,
}: {
  value: K;
  onChange: (k: K) => void;
  options: readonly (readonly [K, string])[];
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={value === key}
          className={`rounded-md border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] transition-colors ${
            value === key
              ? 'border-gold/30 bg-gold/[0.07] text-gold'
              : 'border-transparent text-text-muted hover:bg-brown-light hover:text-foreground'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * One clan, as a server invite card: banner, icon over its lower edge, name and pitch, then the
 * pulse. A clan with no banner gets a strip tinted from its crest's hue, so the grid never shows an
 * empty grey box and two banner-less clans still look like two different places.
 */
function Card({ clan }: { clan: LookupClan }) {
  const hue = nameHue(clan.name);
  const played = clan.members > 0 ? Math.round((clan.activeThisWeek / clan.members) * 100) : 0;
  const focus = clan.focus ?? [];
  const level = clan.boostLevel ?? 0;
  const perks = boostPerks(level);

  return (
    <ClanLink
      href={clanBasePath(clan)}
      className="group flex flex-col overflow-hidden rounded-xl border border-card-border bg-card-bg shadow-[0_1px_0_rgba(255,255,255,0.02)_inset] transition-all hover:-translate-y-0.5 hover:border-gold/40 hover:shadow-[0_10px_30px_-12px_rgba(0,0,0,0.7)]"
    >
      <div className="relative h-24 shrink-0 overflow-hidden">
        {clan.bannerUrl ? (
          <MotionImg
            src={clan.bannerUrl}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
            style={{ objectPosition: `50% ${clan.bannerPosition ?? 50}%` }}
            // A clan's animated banner plays from boost Level 2 (a creator space's always does).
            still={!isCreatorSpace(clan) && !perks.animatedBanner}
          />
        ) : (
          <div
            aria-hidden
            className="h-full w-full"
            style={{
              background: `radial-gradient(120% 140% at 85% 0%, hsl(${(hue + 30) % 360} 45% 30% / 0.9), transparent 60%), linear-gradient(135deg, hsl(${hue} 38% 22%), hsl(${hue} 30% 12%))`,
            }}
          >
            <AnvilMark size={120} className="absolute -bottom-6 right-3 text-white/[0.06]" />
          </div>
        )}
        {/* Fade into the card so the icon's ring reads against either a photo or a gradient. */}
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card-bg/80 to-transparent" />

        {clan.seat && (
          <span className="absolute left-3 top-3 rounded-md border border-gold/40 bg-brown-dark/80 px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.12em] text-gold backdrop-blur-sm">
            {clan.kind === 'creator' ? 'You play here' : clan.seat === 'member' ? 'Your clan' : 'You’re a guest'}
          </span>
        )}
        {clan.doing && (
          <span className="absolute right-3 top-3 flex max-w-[60%] items-center gap-1.5 rounded-md bg-brown-dark/80 px-2 py-0.5 text-[11.5px] backdrop-blur-sm">
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent-green-light" />
            <span className="truncate">{clan.doing}</span>
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col px-4 pb-4">
        <div className="-mt-8 flex items-end gap-2">
          <span className="relative rounded-2xl bg-card-bg p-1">
            <ClanCrest name={clan.name} logoUrl={clan.logoUrl} size={56} rounded="rounded-xl" className="text-lg" />
          </span>
        </div>

        <div className="mt-2 flex items-center gap-1.5">
          <BoostedClanName name={clan.name} level={level} nameStyle={clan.boostNameStyle} className="truncate text-[16px] font-semibold" />
          {clan.verified && (
            // The badge means the in-game name is proven — the thing that stops somebody
            // registering a famous clan's name and collecting its members.
            <span
              title="In-game name verified"
              className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent-green/80 text-[10px] font-bold text-brown-dark"
            >
              ✓
            </span>
          )}
          {clan.tenure && (
            <span title={clan.tenure.line} className="inline-flex shrink-0 text-gold-light">
              <SupporterStar size={14} tenure={clan.tenure.id} decorative />
              <span className="sr-only">{clan.tenure.line}</span>
            </span>
          )}
          {perks.badge && (
            <span className="ml-auto">
              <BoostedBadge level={level} compact />
            </span>
          )}
        </div>

        <p className="mt-1 line-clamp-2 min-h-[2.5em] text-[13px] leading-snug text-text-muted">
          {clan.tagline ??
            (clan.events
              ? `${clan.events} event${clan.events === 1 ? '' : 's'} run on Anvil.`
              : 'New on Anvil.')}
        </p>

        {perks.recruitingLine && clan.recruitingLine && !clan.seat && (
          <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-snug text-[#ffc2de]">{clan.recruitingLine}</p>
        )}

        {focus.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {focus.map((f) => (
              <span
                key={f}
                className="rounded border border-card-border bg-brown-light/60 px-1.5 py-px text-[11px] text-text-muted"
              >
                {FOCUS_LABEL[f]}
              </span>
            ))}
          </div>
        )}

        {/* THE PULSE, in the shape Discord prints "1,234 Online · 9,876 Members" — which everybody
            already reads without thinking. "Online" here is "played this week". */}
        <div className="mt-auto pt-4">
          {clan.kind === 'creator' ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
              <span className="rounded border border-gold/30 bg-gold/10 px-1.5 py-px text-[11px] font-medium text-gold">Creator</span>
              <span className="text-text-dim">
                <b className="font-semibold tabular-nums text-foreground">{(clan.events ?? 0).toLocaleString()}</b> event
                {clan.events === 1 ? '' : 's'}
              </span>
            </div>
          ) : (
          <>
          {!rosterIn(clan) ? (
            <p className="text-[12.5px] text-text-dim">{NO_ROSTER}</p>
          ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-accent-green-light" />
              <b className="font-semibold tabular-nums">{clan.activeThisWeek.toLocaleString()}</b>
              <span className="text-text-dim">played this week</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-text-dim/60" />
              <b className="font-semibold tabular-nums">{clan.members.toLocaleString()}</b>
              <span className="text-text-dim">member{clan.members === 1 ? '' : 's'}</span>
            </span>
          </div>
          )}
          {/* Nothing at 0%: a bare "0%" sat right above the Recruiting tag and read as "0% recruiting". */}
          {clan.members > 0 && played > 0 && (
            <div className="mt-2 flex items-center gap-2">
              <span className="block h-1 flex-1 overflow-hidden rounded-sm bg-brown-light">
                <span
                  className="block h-full rounded-sm bg-gradient-to-r from-gold-dark to-gold"
                  style={{ width: `${Math.min(100, played)}%` }}
                />
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-text-dim">
                {played}% played{clan.xpThisWeek > 0 && <> · {compact(clan.xpThisWeek)} xp</>}
              </span>
            </div>
          )}
          </>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-card-border pt-3">
            {/* CAN I EVEN GET IN. Only worth saying to somebody who is not already here. */}
            {!clan.seat && (
              <Tag tone={clan.recruiting || clan.guestPolicy === 'open' ? 'green' : clan.guestPolicy === 'closed' ? 'dim' : 'gold'}>
                {clan.recruiting ? 'Recruiting' : doorway(clan.guestPolicy)}
              </Tag>
            )}
            {clan.openToChallenges && <Tag tone="red">Open to challenges</Tag>}
            <span className="ml-auto text-[12px] text-text-dim transition-colors group-hover:text-gold">
              {clan.seat ? 'Open →' : clan.kind === 'creator' ? 'View space →' : 'View clan →'}
            </span>
          </div>
        </div>
      </div>
    </ClanLink>
  );
}

/** The grid's last card — the moment somebody who did not find their clan should make one. */
function StartYourOwn() {
  return (
    <ClanLink
      href="/clans/new"
      className="group flex min-h-[260px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-card-border p-6 text-center transition-colors hover:border-gold/40 hover:bg-card-bg"
    >
      <span className="grid h-12 w-12 place-items-center rounded-xl border border-gold/30 bg-gold/[0.07] text-2xl text-gold">
        +
      </span>
      <span className="text-[15px] font-semibold">Your clan here</span>
      <span className="max-w-[28ch] text-[12.5px] text-text-dim">
        Start your own — it is free, and live as soon as you submit.
      </span>
    </ClanLink>
  );
}

function Tag({ tone, children }: { tone: 'green' | 'gold' | 'dim' | 'red'; children: ReactNode }) {
  const cls = {
    green: 'bg-accent-green/10 text-accent-green-light',
    gold: 'bg-gold/[0.08] text-gold-dark',
    dim: 'bg-brown-light text-text-dim',
    red: 'bg-red-500/10 text-red-300',
  }[tone];
  return (
    <span className={`rounded-md px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] ${cls}`}>
      {children}
    </span>
  );
}

/** What the guest policy means to somebody standing outside. */
function doorway(policy: string): string {
  // Says WHAT the policy is about. "By approval" alone left you guessing — joining? viewing? It is
  // the guest door: who may join this clan's events from outside it.
  if (policy === 'open') return 'Guests welcome';
  if (policy === 'closed') return 'No guests';
  return 'Guests by approval';
}

/** A Clan Hall clan as the Ask to join panel shows it. */
function askClan(c: LookupClan): AskClan {
  return { slug: c.slug, name: c.name, logoUrl: c.logoUrl ?? null, bannerUrl: c.bannerUrl ?? null, bannerPosition: c.bannerPosition ?? null, animatedBanner: boostPerks(c.boostLevel ?? 0).animatedBanner };
}

/** The same hue ClanCrest's initials variant derives, so the banner strip matches the icon. */
function nameHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

const byActivity = (a: LookupClan, b: LookupClan) => b.activeThisWeek - a.activeThisWeek || a.name.localeCompare(b.name);

/** Has a member list ever come in? A clan that was only listed has none, and "0 members" would read as dead. */
const rosterIn = (c: LookupClan) => c.verified || c.members > 1;
const NO_ROSTER = 'Member list not synced yet';

const share = (c: LookupClan) => (c.members > 0 ? c.activeThisWeek / c.members : 0);

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}
