'use client';
/* eslint-disable @next/next/no-img-element -- stored stills and posters through our own routes */

import { useEffect, useMemo, useRef, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import FollowButton, { type FollowView } from '@/components/follow/FollowButton';
import LiveAvatar from '@/components/live/LiveAvatar';
import WatchHeader from '@/components/watch/WatchHeader';
import type { BroadcastEntry } from '@/lib/broadcast';
import { compactCount, viewsLabel } from '@/lib/contentViewLabels';
import { LINK_CHANNEL_PATH } from '@/lib/spectateRules';
import type { TrendClip } from '@/lib/watchBrowse';
import { ACTIVITY_CATS, activityLabel, browseShown, followedFeed, initialsOf, pickFeatured, TREND_WINDOWS, type ActivityCat, type BrowseShow, type TrendWindow } from '@/lib/watchBrowseRules';

/** One card on Live now: a stream on Anvil, or someone live on their own channel only (`key` null). */
export interface BrowseLiveCard {
  id: string;
  key: string | null;
  path: string;
  rsn: string;
  userId: number;
  title: string;
  clan: string | null;
  clanOnly: boolean;
  /** Where the picture is, behind its delay; null when not known or hidden. */
  activity: string | null;
  cat: ActivityCat | null;
  paused: boolean;
  delay: string | null;
  liveFor: string | null;
  startedAtMs: number;
  viewers: number;
  watching: string | null;
  avatar: string | null;
  following: boolean;
  /** Also live on their linked channel: "Twitch", "Twitch and Kick". */
  channel: string | null;
  /** Their follow button's state; null on your own card (or signed out). */
  follow: FollowView | null;
  /** A frame of the stream held to its delay, once one is made (see the PR's thumbnail note). */
  still?: string | null;
}

/** A stream that ended lately: its kept replay, or its page with the clips cut from it. */
export interface BrowseEnded {
  id: string;
  path: string;
  streamPath: string;
  rsn: string;
  userId: number;
  avatar: string | null;
  title: string;
  ago: string;
  length: string;
  endedAtMs: number;
  clips: { path: string; title: string }[];
  replay: boolean;
  views: number | null;
  following: boolean;
  follow: FollowView | null;
}

const SHOWS: { id: BrowseShow; label: string }[] = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'following', label: 'Following' },
  { id: 'clan', label: 'My clans' },
];

const PILL = 'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors';
const pill = (on: boolean) => `${PILL} ${on ? 'border-gold bg-gold/[0.12] text-gold-light' : 'border-card-border bg-card-bg text-foreground/85 hover:border-gold/40'}`;
const TAG = 'rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white/90';
const LIVE_TAG = 'rounded bg-accent-red px-1.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide text-white';

/**
 * Watch, the Browse tab (canvas "Anvil live, replays and clips redesign", Browse): filters, the featured
 * stream and "From people you follow", the Live now rail, event boards, Browse by activity, trending clips,
 * recent replays and the link-your-channel prompt. Every list arrives already cut to what this viewer may
 * see (app/live/page); the filters and search here only narrow it.
 */
export default function WatchBrowse({
  live,
  ended,
  trending,
  boards,
  initialShow,
  signedIn,
  clanIds,
  followedIds,
  viewerId,
}: {
  live: BrowseLiveCard[];
  ended: BrowseEnded[];
  trending: Record<TrendWindow, TrendClip[]>;
  boards: BroadcastEntry[];
  initialShow: BrowseShow;
  signedIn: boolean;
  clanIds: number[];
  followedIds: number[];
  viewerId: number | null;
}) {
  const [show, setShow] = useState<BrowseShow>(initialShow);
  const [cat, setCat] = useState<ActivityCat | null>(null);
  const [q, setQ] = useState('');
  const [win, setWin] = useState<TrendWindow>('today');
  const [searchOpen, setSearchOpen] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const followed = useMemo(() => new Set(followedIds), [followedIds]);
  const myClans = useMemo(() => new Set(clanIds), [clanIds]);
  const f = { show, cat, q };

  const liveShown = useMemo(
    () =>
      live.filter((c) =>
        browseShown(
          {
            following: c.following,
            myClan: c.clanOnly,
            cat: c.cat,
            words: [c.rsn, c.title, c.clan, c.activity, c.cat && activityLabel(c.cat)],
          },
          { show, cat, q },
        ),
      ),
    [live, show, cat, q],
  );
  const clipOk = (c: TrendClip) =>
    browseShown(
      {
        following: followed.has(c.userId),
        myClan: c.clanId != null && myClans.has(c.clanId),
        cat: c.cat,
        words: [c.rsn, c.title, c.cat && activityLabel(c.cat)],
      },
      f,
    );
  const clipsShown = trending[win].filter(clipOk);
  // Ended streams have no activity to file them by: under an activity filter they step aside.
  const endedShown = ended.filter(
    (e) =>
      !cat &&
      browseShown(
        {
          following: e.following,
          myClan: false,
          cat: null,
          words: [e.rsn, e.title],
        },
        { show: show === 'clan' ? 'everyone' : show, cat: null, q },
      ),
  );

  const featured = pickFeatured(liveShown.filter((c) => c.key != null)) ?? pickFeatured(liveShown);
  const rail = liveShown.filter((c) => c !== featured);
  const counts: Record<BrowseShow, number> = {
    everyone: live.length,
    following: live.filter((c) => c.following).length,
    clan: live.filter((c) => c.clanOnly).length,
  };
  const pickShow = (id: BrowseShow) => {
    setShow(id);
    const u = new URL(window.location.href);
    if (id === 'everyone') u.searchParams.delete('show');
    else u.searchParams.set('show', id);
    window.history.replaceState(null, '', u);
  };

  type Followed = {
    kind: 'live' | 'clip' | 'replay';
    userId: number;
    atMs: number;
    viewers?: number;
    name: string;
    avatar: string | null;
    what: string;
    path: string;
    badge: string;
  };
  const followedItems = followedFeed<Followed>(
    [
      ...live
        .filter((c) => c.following)
        .map((c) => ({
          kind: 'live' as const,
          userId: c.userId,
          atMs: c.startedAtMs,
          viewers: c.viewers,
          name: c.rsn,
          avatar: c.avatar,
          what: `Live: ${c.title}${c.watching ? `, ${c.watching}` : ''}`,
          path: c.path,
          badge: 'LIVE',
        })),
      ...trending.all
        .filter((c) => followed.has(c.userId))
        .map((c) => ({
          kind: 'clip' as const,
          userId: c.userId,
          atMs: c.atMs,
          name: c.rsn,
          avatar: null,
          what: `New clip: ${c.title}`,
          path: c.path,
          badge: 'Clip',
        })),
      ...ended
        .filter((e) => e.following)
        .map((e) => ({
          kind: 'replay' as const,
          userId: e.userId,
          atMs: e.endedAtMs,
          name: e.rsn,
          avatar: e.avatar,
          what: `${e.replay ? 'Replay' : 'Stream'}: ${e.title}, ${e.ago}`,
          path: e.path,
          badge: e.replay ? 'Replay' : 'Ended',
        })),
    ],
    6,
  );

  const actCounts = (id: ActivityCat) => {
    const l = live.filter((c) => c.cat === id).length;
    const k = trending.all.filter((c) => c.cat === id).length;
    return `${l} live, ${k} ${k === 1 ? 'clip' : 'clips'}`;
  };
  const chooseCat = (id: ActivityCat | null) => {
    setCat(id);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const search = (
    <Input
      type="search"
      value={q}
      onChange={(e) => setQ(e.target.value)}
      placeholder="Find a player, clan or boss"
      aria-label="Find a player, clan or boss"
      className="h-[42px] rounded-[10px] bg-card-bg px-3.5"
      data-testid="watch-search"
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-7 sm:gap-8" data-testid="live-now" ref={top}>
      <header className="flex flex-col gap-4 scroll-mt-20">
        <WatchHeader
          active="browse"
          aside={
            <button type="button" aria-label="Search" aria-expanded={searchOpen} onClick={() => setSearchOpen((o) => !o)} className="flex h-11 w-11 items-center justify-center text-foreground">
              <SearchIcon />
            </button>
          }
        >
          <span className="hidden w-[360px] max-w-full sm:ml-auto sm:block">{search}</span>
        </WatchHeader>
        {searchOpen && <div className="sm:hidden">{search}</div>}
        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Filters">
          {SHOWS.map((s) => (
            <button key={s.id} type="button" aria-pressed={show === s.id} onClick={() => pickShow(s.id)} className={pill(show === s.id)} data-testid={`live-show-${s.id}`}>
              {s.label}
              <span className="font-mono text-xs tabular-nums opacity-70">{counts[s.id]}</span>
            </button>
          ))}
          <span aria-hidden className="mx-1.5 h-[22px] w-px shrink-0 bg-card-border" />
          <button type="button" aria-pressed={cat == null} onClick={() => setCat(null)} className={pill(cat == null)}>
            All
          </button>
          {ACTIVITY_CATS.map((c) => (
            <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? null : c.id)} className={pill(cat === c.id)} data-testid={`watch-cat-${c.id}`}>
              {c.label}
            </button>
          ))}
        </div>
      </header>

      {/* Phone: the people you follow as a row of pictures, live ones ringed red. */}
      {followedItems.length > 0 && (
        <section aria-label="Following" className="-mx-4 flex gap-3.5 overflow-x-auto px-4 sm:hidden">
          {followedItems.map((i) => (
            <ClanLink key={`${i.kind}:${i.userId}`} href={i.path} className="flex w-[62px] shrink-0 flex-col items-center gap-1 text-[11px] text-foreground/85">
              <Ring live={i.kind === 'live'} name={i.name} avatar={i.avatar} size={56} />
              <span className="w-full truncate text-center">{i.name}</span>
            </ClanLink>
          ))}
        </section>
      )}

      <section aria-label="Featured live" className="grid gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {featured ? (
          <div className="hidden sm:block">
            <Featured c={featured} signedIn={signedIn} />
          </div>
        ) : (
          <NobodyLive show={show} anyLive={live.length > 0} q={q} cat={cat} signedIn={signedIn} />
        )}
        <div className="hidden flex-col gap-3.5 sm:flex" data-testid="watch-followed">
          <SectionTitle id="followed-h" size="sm">
            From people you follow
          </SectionTitle>
          {followedItems.length ? (
            <>
              {followedItems.slice(0, 4).map((i) => (
                <ClanLink
                  key={`${i.kind}:${i.userId}`}
                  href={i.path}
                  className="flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-3 py-2.5 transition-colors hover:border-gold/50"
                >
                  <Ring live={i.kind === 'live'} name={i.name} avatar={i.avatar} size={42} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{i.name}</span>
                    <span className="block truncate text-[13px] text-text-muted">{i.what}</span>
                  </span>
                  <span className={`rounded-[5px] px-1.5 py-0.5 text-[11px] font-bold ${i.kind === 'live' ? 'bg-accent-red text-white' : 'bg-white/[0.06] text-text-muted'}`}>{i.badge}</span>
                </ClanLink>
              ))}
              <button type="button" onClick={() => pickShow('following')} className="self-start text-[13px] font-semibold text-gold hover:text-gold-light">
                See everyone you follow
              </button>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-card-border px-4 py-5 text-sm text-text-muted">
              {signedIn ? (
                <>Press Follow on a player and their streams, clips and replays show here first. You hear when they go live, here and in Discord.</>
              ) : (
                <>
                  <ClanLink href="/login?return=%2Flive" className="font-semibold text-gold hover:text-gold-light">
                    Sign in
                  </ClanLink>{' '}
                  to follow players and see their streams, clips and replays here first.
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {liveShown.length > 0 && <LiveRail cards={rail} phoneFirst={featured} total={liveShown.length} signedIn={signedIn} />}

      {boards.length > 0 && (
        <section aria-label="Event broadcasts" className="flex flex-wrap items-center gap-3.5 rounded-xl border border-card-border bg-card-bg px-4 py-3.5 sm:px-[18px]" data-testid="live-broadcasts">
          <span className="text-sm font-bold text-gold-light">On event boards now</span>
          {boards.map((b) => (
            <ClanLink key={b.path} href={b.path} className="rounded-full border border-[#4a3c2c] px-3 py-1 text-sm hover:border-gold/60 hover:text-gold-light">
              {b.name}, {b.streams === 1 ? '1 player live' : `${b.streams} players live`}
            </ClanLink>
          ))}
          <span className="text-[13px] text-text-muted sm:ml-auto">Watch the board and the players together</span>
        </section>
      )}

      <section aria-labelledby="cat-h" className="flex flex-col gap-3.5">
        <SectionTitle id="cat-h">Browse by activity</SectionTitle>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
          {ACTIVITY_CATS.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => chooseCat(a.id)}
              aria-pressed={cat === a.id}
              data-cat={a.id}
              className={`watch-scene aspect-[2/1] rounded-[10px] text-left hover:outline-2 hover:outline-gold sm:aspect-[3/2] ${cat === a.id ? 'outline-2 outline-gold' : ''}`}
              data-testid={`watch-activity-${a.id}`}
            >
              <span className="absolute bottom-2 left-2.5 right-2.5 flex flex-col sm:bottom-2.5 sm:left-3">
                <span className="text-base font-extrabold sm:text-[19px]">{a.label}</span>
                <span className="hidden text-xs text-foreground/80 sm:block">{actCounts(a.id)}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="clips-h" className="flex flex-col gap-3.5" data-testid="watch-trending">
        <div className="flex flex-wrap items-center gap-2.5">
          <SectionTitle id="clips-h">Trending clips</SectionTitle>
          <span role="group" aria-label="Trending over" className="ml-auto flex gap-1 rounded-[9px] border border-card-border bg-card-bg p-[3px]">
            {TREND_WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                aria-pressed={win === w.id}
                onClick={() => setWin(w.id)}
                className={`rounded-[7px] px-3 py-1 text-[13px] ${win === w.id ? 'bg-gold/[0.12] font-semibold text-gold-light' : 'text-text-muted hover:text-foreground'}`}
                data-testid={`watch-trend-${w.id}`}
              >
                {w.label}
              </button>
            ))}
          </span>
        </div>
        {clipsShown.length ? (
          <div className="-mx-4 flex gap-2.5 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-4 sm:overflow-visible sm:px-0 lg:grid-cols-5">
            {clipsShown.slice(0, 10).map((c) => (
              <ClipCard key={c.id} c={c} />
            ))}
          </div>
        ) : (
          <Empty>{trending.all.length ? 'No clips match these filters.' : 'No clips shared yet. Clips cut from public streams and posted to open clans show here.'}</Empty>
        )}
      </section>

      <section aria-labelledby="rep-h" className="flex flex-col gap-3.5" data-testid="live-ended-list">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <SectionTitle id="rep-h">Recent replays</SectionTitle>
          <span className="text-[13px] text-text-muted">Streams that just ended, and the replays their streamers kept</span>
        </div>
        {endedShown.length ? (
          <div className="flex flex-col gap-3 sm:grid sm:grid-cols-2 sm:gap-[18px] lg:grid-cols-4">
            {endedShown.map((e) => (
              <EndedCard key={e.id} e={e} signedIn={signedIn} />
            ))}
          </div>
        ) : (
          <Empty>{ended.length ? 'No recent streams match these filters.' : 'No streams ended in the last day.'}</Empty>
        )}
      </section>

      <aside className="flex flex-col gap-3 rounded-xl border border-dashed border-[#4a3c2c] px-5 py-4 sm:flex-row sm:items-center sm:gap-4" data-testid="spectate-streamer-pointer">
        <span className="flex-1 text-sm text-foreground/85">
          Stream with a camera on your own channel? Link your Twitch, Kick or YouTube channel, and your page here shows your video with your game beside it.
        </span>
        <ClanLink href={LINK_CHANNEL_PATH} className="text-sm font-bold text-gold hover:text-gold-light" data-testid="live-link-channel">
          Link your channel
        </ClanLink>
        <ClanLink href={viewerId != null ? '/replays' : '/login?return=%2Freplays'} className="rounded-[9px] bg-gold px-4 py-2.5 text-center text-sm font-bold text-brown-dark hover:bg-gold-light">
          Go live from your studio
        </ClanLink>
      </aside>
    </div>
  );
}

function SearchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function SectionTitle({ id, children, size = 'md' }: { id: string; children: React.ReactNode; size?: 'sm' | 'md' }) {
  return (
    <h2 id={id} className={`flex items-center gap-2.5 font-bold ${size === 'sm' ? 'text-lg' : 'text-[17px] sm:text-xl'}`}>
      <span className="h-5 w-1 rounded-full bg-gold" />
      {children}
    </h2>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-card-border bg-card-bg px-4 py-5 text-sm text-text-muted">{children}</p>;
}

/** A picture in a ring: red while they are live. Initials when they have no picture. */
function Ring({ live, name, avatar, size }: { live: boolean; name: string; avatar: string | null; size: number }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-[#2a221b] font-extrabold ${live ? 'border-accent-red' : 'border-[#4a3c2c]'}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.3) }}
    >
      {avatar ? <img src={avatar} alt="" className="h-full w-full object-cover" /> : initialsOf(name)}
    </span>
  );
}

/** The card's picture: the stream's still when there is one, else its activity's ground with where they are and who. */
function Scene({ c, big = false }: { c: BrowseLiveCard; big?: boolean }) {
  return (
    <div className={`watch-scene aspect-video ${big ? 'rounded-[14px]' : 'rounded-[10px]'}`} data-cat={c.cat ?? undefined}>
      {c.still ? (
        <img src={c.still} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center">
          <span className="rounded-full ring-2 ring-black/40">
            <LiveAvatar name={c.rsn} avatar={c.avatar} userId={c.userId} size={big ? 72 : 48} />
          </span>
          {c.activity && <span className={`max-w-full truncate font-bold text-white/85 [text-shadow:0_1px_6px_#000] ${big ? 'text-lg' : 'text-[13px]'}`}>{c.activity}</span>}
        </span>
      )}
    </div>
  );
}

function ChannelIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
      <rect x="3" y="5" width="18" height="13" rx="2" />
      <path d="m10 9 5 2.5-5 2.5z" />
    </svg>
  );
}

function Featured({ c, signedIn }: { c: BrowseLiveCard; signedIn: boolean }) {
  return (
    <div className="group relative" data-testid="watch-featured">
      <Scene c={c} big />
      <ClanLink href={c.path} aria-hidden tabIndex={-1} className="absolute inset-0 rounded-[14px] group-hover:outline-2 group-hover:outline-gold" />
      <span className="pointer-events-none absolute left-3.5 top-3.5 flex flex-wrap gap-1.5">
        <span className={`${LIVE_TAG} text-xs`}>Live</span>
        {c.watching && <span className={`${TAG} text-xs`}>{c.watching}</span>}
        {c.delay && <span className={`${TAG} text-xs`}>{c.delay}</span>}
        {c.clanOnly && <span className={`${TAG} text-xs text-gold`}>Clan only</span>}
        {c.paused && <span className={`${TAG} text-xs text-gold-light`}>Paused</span>}
      </span>
      {c.channel && (
        <span className={`pointer-events-none absolute right-3.5 top-3.5 flex items-center gap-1.5 ${TAG} text-xs`} title={`Also live on ${c.channel}`}>
          <ChannelIcon />
          Also live on their channel
        </span>
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-3 rounded-b-[14px] bg-gradient-to-b from-transparent to-black/80 px-4 pb-4 pt-10 sm:px-[18px]">
        <Ring live name={c.rsn} avatar={c.avatar} size={44} />
        <span className="min-w-0 flex-1">
          <ClanLink href={c.path} className="pointer-events-auto block truncate text-lg font-extrabold group-hover:text-gold-light sm:text-xl">
            {c.title}
          </ClanLink>
          <span className="block truncate text-sm text-foreground/85">
            {c.rsn}
            {c.clan && <span className="text-text-muted">, {c.clan}</span>}
          </span>
        </span>
        <span className="pointer-events-auto relative z-10 hidden items-center gap-2 sm:flex">
          {c.activity && <span className="rounded-full border border-white/25 px-2.5 py-0.5 text-xs">{c.activity}</span>}
          <FollowButton target={c.key ? { key: c.key } : { name: c.rsn }} initial={c.follow} signedIn={signedIn} compact />
        </span>
      </span>
    </div>
  );
}

function NobodyLive({ show, anyLive, q, cat, signedIn }: { show: BrowseShow; anyLive: boolean; q: string; cat: ActivityCat | null; signedIn: boolean }) {
  return (
    <div className="flex aspect-video flex-col items-center justify-center rounded-[14px] border border-dashed border-card-border bg-card-bg px-6 text-center" data-testid="live-now-empty">
      {!anyLive ? (
        <>
          <p className="font-semibold">Nobody is live right now</p>
          <p className="mx-auto mt-2 max-w-[56ch] text-sm text-text-muted">
            Anyone with the Anvil plugin can go live: open the Anvil panel in RuneLite, go to the You tab and press Go live. It sends the game only, no camera or voice.
          </p>
        </>
      ) : show === 'following' ? (
        <>
          <p className="font-semibold">Nobody you follow is live right now</p>
          <p className="mx-auto mt-2 max-w-[56ch] text-sm text-text-muted">
            {signedIn ? 'Press Follow on a stream and you’ll hear when they go live, here and in Discord.' : 'Sign in to follow players and hear when they go live.'}
          </p>
        </>
      ) : show === 'clan' ? (
        <p className="font-semibold">{signedIn ? 'Nobody in your clans is live' : 'Sign in to watch your clans’ own streams'}</p>
      ) : (
        <p className="font-semibold">Nobody live matches {q.trim() ? `“${q.trim()}”` : cat ? activityLabel(cat) : 'these filters'}</p>
      )}
      {!signedIn && (
        <ClanLink href="/login?return=%2Flive" className="mt-4 inline-block text-sm text-gold hover:underline">
          Sign in
        </ClanLink>
      )}
    </div>
  );
}

/** Live now. On a phone the featured stream leads the list (the big card is for wider screens). */
function LiveRail({ cards, phoneFirst, total, signedIn }: { cards: BrowseLiveCard[]; phoneFirst: BrowseLiveCard | null; total: number; signedIn: boolean }) {
  const row = useRef<HTMLUListElement>(null);
  const scroll = (dir: 1 | -1) =>
    row.current?.scrollBy({
      left: dir * row.current.clientWidth * 0.9,
      behavior: 'smooth',
    });
  return (
    <section aria-labelledby="live-h" className={`flex flex-col gap-3.5 ${cards.length ? '' : 'sm:hidden'}`} data-testid="live-spectate-list">
      <div className="flex flex-wrap items-center gap-2.5">
        <SectionTitle id="live-h">Live now</SectionTitle>
        <span className="flex items-center gap-1.5 rounded-md bg-accent-red/15 px-2 py-0.5 text-xs font-bold text-[#ee8075]">
          <span aria-hidden className="h-[7px] w-[7px] animate-pulse rounded-full bg-accent-red" />
          {total} live
        </span>
        <span className="hidden text-[13px] text-text-muted md:inline">Their game drawn from the Anvil plugin, behind the delay each one picked</span>
        {cards.length > 3 && (
          <span className="ml-auto hidden gap-1.5 sm:flex">
            <button type="button" aria-label="Scroll back" onClick={() => scroll(-1)} className="h-9 w-9 rounded-[9px] border border-card-border bg-card-bg text-text-muted hover:text-foreground">
              &#8249;
            </button>
            <button type="button" aria-label="Scroll on" onClick={() => scroll(1)} className="h-9 w-9 rounded-[9px] border border-card-border bg-card-bg hover:text-gold-light">
              &#8250;
            </button>
          </span>
        )}
      </div>
      <ul
        ref={row}
        className="flex flex-col gap-4 sm:grid sm:snap-x sm:auto-cols-[calc((100%-2*16px)/3)] sm:grid-flow-col sm:gap-4 sm:overflow-x-auto sm:pb-1 lg:auto-cols-[calc((100%-3*18px)/4)] lg:gap-[18px] [scrollbar-width:thin]"
      >
        {phoneFirst && (
          <li className="sm:hidden" data-testid="live-now-row">
            <LiveCard c={phoneFirst} signedIn={signedIn} />
          </li>
        )}
        {cards.map((c) => (
          <li key={c.id} className="snap-start" data-testid="live-now-row">
            <LiveCard c={c} signedIn={signedIn} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function LiveCard({ c, signedIn }: { c: BrowseLiveCard; signedIn: boolean }) {
  return (
    <div className="group relative flex flex-col gap-2.5">
      <div className="relative rounded-[10px] group-hover:outline-2 group-hover:outline-gold">
        <Scene c={c} />
        <span className="pointer-events-none absolute left-2 top-2 flex flex-wrap gap-1.5">
          <span className={LIVE_TAG}>Live</span>
          {c.clanOnly && <span className={TAG}>Clan only</span>}
          {c.paused && <span className={`${TAG} text-gold-light`}>Paused</span>}
        </span>
        {c.channel && (
          <span className={`pointer-events-none absolute right-2 top-2 flex items-center gap-1 ${TAG}`} title={`Also live on ${c.channel}`}>
            <ChannelIcon />
            <span className="max-sm:hidden">{c.key ? 'Also on their channel' : `On ${c.channel}`}</span>
          </span>
        )}
        {c.watching && <span className={`pointer-events-none absolute bottom-2 left-2 ${TAG}`}>{c.watching}</span>}
        {c.delay && <span className={`pointer-events-none absolute bottom-2 right-2 ${TAG}`}>{c.delay}</span>}
      </div>
      <div className="flex gap-2.5">
        <Ring live name={c.rsn} avatar={c.avatar} size={36} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <ClanLink href={c.path} className="truncate text-[15px] font-bold leading-snug after:absolute after:inset-0 after:content-[''] group-hover:text-gold-light">
            {c.title}
          </ClanLink>
          <span className="truncate text-[13px] text-text-muted">
            {c.rsn}
            {c.clan ? `, ${c.clan}` : ''}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {c.activity && <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-foreground/85">{c.activity}</span>}
            {c.cat && <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-foreground/85">{activityLabel(c.cat)}</span>}
            {c.liveFor && <span className="text-xs text-text-muted">{c.liveFor}</span>}
          </span>
          <span className="relative z-10 mt-1.5">
            <FollowButton target={c.key ? { key: c.key } : { name: c.rsn }} initial={c.follow} signedIn={signedIn} compact />
          </span>
        </span>
      </div>
    </div>
  );
}

function ClipCard({ c }: { c: TrendClip }) {
  // Shown once it has loaded: a clip with no still keeps its activity's ground, never a broken picture.
  const [loaded, setLoaded] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // A poster that loaded before the page hydrated never fires onLoad: look once mounted.
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && el.naturalWidth > 0) setLoaded(true);
  }, []);
  const len = c.seconds != null ? `${Math.floor(c.seconds / 60)}:${String(c.seconds % 60).padStart(2, '0')}` : null;
  return (
    <ClanLink href={c.path} className="group flex w-[140px] shrink-0 flex-col gap-1.5 sm:w-auto sm:gap-2" data-testid="watch-clip">
      <span className="watch-scene block aspect-[9/13] rounded-[10px] group-hover:outline-2 group-hover:outline-gold sm:aspect-[4/5]" data-cat={c.cat ?? undefined}>
        <img ref={img} src={c.poster} alt="" loading="lazy" onLoad={() => setLoaded(true)} className={`absolute inset-0 h-full w-full object-cover ${loaded ? '' : 'invisible'}`} />
        <span className="absolute left-2 top-2 rounded px-1.5 py-0.5 text-[11px] font-extrabold text-brown-dark" style={{ background: c.badge.color }}>
          {c.badge.label}
        </span>
        <span className={`absolute right-2 top-2 hidden sm:block ${TAG}`}>{c.media === 'video' ? 'Video' : 'Replay'}</span>
        {len && <span className={`absolute bottom-2 right-2 font-mono ${TAG}`}>{len}</span>}
      </span>
      <span className="line-clamp-2 text-[13px] font-bold leading-snug group-hover:text-gold-light sm:text-sm">{c.title}</span>
      <span className="-mt-1 hidden text-xs text-text-muted sm:block">
        {c.rsn}, {viewsLabel(c.views).toLowerCase()}
      </span>
    </ClanLink>
  );
}

function EndedCard({ e, signedIn }: { e: BrowseEnded; signedIn: boolean }) {
  const clipLine = e.clips.length === 0 ? 'No clips yet' : `${e.clips.length >= 4 ? '4 or more' : e.clips.length} ${e.clips.length === 1 ? 'clip' : 'clips'} from this stream`;
  return (
    <div className="group relative flex gap-2.5 sm:flex-col sm:gap-2">
      <span className="watch-scene block aspect-video w-[140px] shrink-0 rounded-[10px] group-hover:outline-2 group-hover:outline-gold sm:w-auto">
        <span className="absolute inset-0 flex items-center justify-center">
          <LiveAvatar name={e.rsn} avatar={e.avatar} userId={e.userId} size={40} />
        </span>
        <span className={`absolute left-2 top-2 ${TAG}`}>{e.replay ? 'Replay' : 'Ended'}</span>
        <span className={`absolute bottom-2 right-2 font-mono ${TAG}`}>{e.length}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:gap-1">
        <ClanLink href={e.path} className="line-clamp-2 text-sm font-bold after:absolute after:inset-0 after:content-[''] group-hover:text-gold-light sm:text-[15px]">
          {e.title}
        </ClanLink>
        <span className="text-xs text-text-muted sm:text-[13px]">
          {e.rsn}, {e.ago}
          {e.views != null && e.views > 0 ? `, ${compactCount(e.views)} ${e.views === 1 ? 'view' : 'views'}` : ''}
        </span>
        <span className="text-xs text-foreground/85">{clipLine}</span>
        {(e.clips.length > 0 || (e.replay && e.streamPath !== e.path)) && (
          <span className="relative z-10 mt-1 hidden flex-wrap gap-1.5 sm:flex">
            {e.clips.slice(0, 2).map((cl) => (
              <ClanLink
                key={cl.path}
                href={cl.path}
                className="max-w-[12rem] truncate rounded-md border border-card-border px-2 py-0.5 text-xs text-foreground/85 hover:border-gold/50 hover:text-gold"
              >
                {cl.title}
              </ClanLink>
            ))}
          </span>
        )}
        {e.follow && !e.following && (
          <span className="relative z-10 mt-1 hidden sm:block">
            <FollowButton target={{ name: e.rsn }} initial={e.follow} signedIn={signedIn} compact />
          </span>
        )}
      </span>
    </div>
  );
}
