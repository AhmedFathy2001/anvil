'use client';
/* eslint-disable @next/next/no-img-element -- stored stills through our own storage */

import { useMemo, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import LiveAvatar from '@/components/live/LiveAvatar';

export type LiveShow = 'everyone' | 'following' | 'clan';

export interface LiveCard {
  key: string;
  path: string;
  rsn: string;
  clan: string | null;
  clanOnly: boolean;
  /** Where they are as the stream shows it (behind its delay); null when not known or hidden. */
  activity: string | null;
  /** Logged out or hopping worlds, as the stream shows it (behind its delay): still live, it picks up again. */
  paused?: boolean;
  delay: string;
  liveFor: string;
  watching: string;
  avatar: string | null;
  following: boolean;
  /** The streamer's title for the stream, null for none. */
  title?: string | null;
  /**
   * A frame of the stream, held to its delay. TODO(live still): fill from /api/live/:key/still once a
   * render path makes one cheaply (the render worker is too heavy for a card); Reel's `thumb` takes the same.
   */
  still?: string | null;
}

export interface EndedCard {
  path: string;
  rsn: string;
  avatar: string | null;
  when: string;
  clips: { path: string; title: string }[];
  replay: string | null;
  /** The streamer's title for the stream, null for none. */
  title?: string | null;
}

const TABS: { id: LiveShow; label: string }[] = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'following', label: 'Following' },
  { id: 'clan', label: 'My clans' },
];

/**
 * Live now's cards with their filters (everyone, people you follow, your clans' own streams) and a
 * name search, all on the list the server already cut to what this viewer may see.
 */
export default function LiveDirectory({ cards, ended, initialShow, signedIn }: { cards: LiveCard[]; ended: EndedCard[]; initialShow: LiveShow; signedIn: boolean }) {
  const [show, setShow] = useState<LiveShow>(initialShow);
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return cards.filter((c) => (show === 'following' ? c.following : show === 'clan' ? c.clanOnly : true) && (!needle || c.rsn.toLowerCase().includes(needle) || (c.title ?? '').toLowerCase().includes(needle) || (c.clan ?? '').toLowerCase().includes(needle)));
  }, [cards, show, q]);
  const pick = (id: LiveShow) => {
    setShow(id);
    const u = new URL(window.location.href);
    if (id === 'everyone') u.searchParams.delete('show');
    else u.searchParams.set('show', id);
    window.history.replaceState(null, '', u);
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Who to spectate" className="inline-flex rounded-lg border border-card-border bg-card-bg p-0.5">
          {TABS.map((t) => {
            const n = t.id === 'everyone' ? cards.length : t.id === 'following' ? cards.filter((c) => c.following).length : cards.filter((c) => c.clanOnly).length;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={show === t.id}
                onClick={() => pick(t.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] ${show === t.id ? 'bg-gold/15 font-semibold text-gold' : 'text-text-muted hover:text-foreground'}`}
                data-testid={`live-show-${t.id}`}
              >
                {t.label}
                <span className="tabular-nums text-xs opacity-80">{n}</span>
              </button>
            );
          })}
        </div>
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a player or clan" aria-label="Find a player or clan" className="h-9 w-full bg-card-bg sm:ml-auto sm:w-64" />
      </div>

      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-card-border bg-card-bg px-5 py-8 text-center" data-testid="live-now-empty">
          {cards.length === 0 ? (
            <>
              <p className="font-semibold">Nobody to spectate right now</p>
              <p className="mx-auto mt-2 max-w-[56ch] text-sm text-text-muted">
                Anyone with the Anvil plugin can be spectated: open the Anvil panel in RuneLite, go to the You tab and press Go live. It sends the game only, no camera or voice.
              </p>
            </>
          ) : show === 'following' ? (
            <>
              <p className="font-semibold">Nobody you follow is on right now</p>
              <p className="mx-auto mt-2 max-w-[56ch] text-sm text-text-muted">
                {signedIn ? 'Press Follow on a stream and you’ll hear when they go live, here and in Discord.' : 'Sign in to follow players and hear when they go live.'}
              </p>
            </>
          ) : show === 'clan' ? (
            <p className="font-semibold">{signedIn ? 'Nobody in your clans is on to spectate' : 'Sign in to spectate your clans’ own players'}</p>
          ) : (
            <p className="font-semibold">Nobody to spectate matches “{q.trim()}”</p>
          )}
          {!signedIn && (
            <ClanLink href="/login?return=%2Flive" className="mt-4 inline-block text-sm text-gold hover:underline">
              Sign in
            </ClanLink>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((c) => (
            <li key={c.key} data-testid="live-now-row">
              <Card c={c} />
            </li>
          ))}
        </ul>
      )}

      {ended.length > 0 && (
        <section className="mt-10" data-testid="live-ended-list">
          <h2 className="mb-3 text-sm font-semibold text-text-muted">Earlier today</h2>
          <ul className="divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">
            {ended.map((e) => (
              <li key={e.path + e.when} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <LiveAvatar name={e.rsn} avatar={e.avatar} size={32} />
                <div className="min-w-0 flex-1">
                  <ClanLink href={e.path} className="font-semibold hover:text-gold">
                    {e.rsn}
                  </ClanLink>
                  {e.title && <p className="truncate text-sm text-foreground/85">{e.title}</p>}
                  <p className="text-xs text-text-muted">{e.when}</p>
                </div>
                <span className="flex flex-wrap items-center gap-2">
                  {e.clips.slice(0, 2).map((cl) => (
                    <ClanLink key={cl.path} href={cl.path} className="max-w-[14rem] truncate rounded-md border border-card-border px-2.5 py-1 text-xs text-foreground/85 hover:border-gold/50 hover:text-gold">
                      {cl.title}
                    </ClanLink>
                  ))}
                  {e.replay && (
                    <ClanLink href={e.replay} className="rounded-md border border-gold/50 px-2.5 py-1 text-xs font-semibold text-gold hover:bg-gold/10">
                      Watch the replay
                    </ClanLink>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Card({ c }: { c: LiveCard }) {
  return (
    <ClanLink href={c.path} className="group flex h-full flex-col overflow-hidden rounded-xl border border-card-border bg-card-bg transition-colors hover:border-gold/50">
      <div className="relative aspect-video overflow-hidden bg-[#0b0908]">
        {c.still ? (
          <img src={c.still} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <>
            {c.avatar && <img src={c.avatar} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-xl" />}
            <span className="absolute inset-0 flex items-center justify-center">
              <LiveAvatar name={c.rsn} avatar={c.avatar} size={64} />
            </span>
          </>
        )}
        <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded bg-accent-red px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
          <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
          Spectate
        </span>
        {c.clanOnly && <span className="absolute left-[5.5rem] top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gold">Clan only</span>}
        {c.paused && <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gold">Paused</span>}
        <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] tabular-nums text-white/90">{c.watching}</span>
        {c.following && <span className="absolute right-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-gold">Following</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3.5">
        <p className="truncate text-[15px] font-semibold group-hover:text-gold">{c.rsn}</p>
        {c.title && <p className="truncate text-sm text-foreground">{c.title}</p>}
        {c.activity && <p className="truncate text-sm text-foreground/85">{c.activity}</p>}
        <p className="mt-auto truncate text-xs text-text-muted">
          {c.clan ? `${c.clan}. ` : ''}
          {c.delay}, live for {c.liveFor}
        </p>
      </div>
    </ClanLink>
  );
}
