'use client';

import { useState, type ReactNode } from 'react';

import ClanLink from '@/components/ClanLink';

/** One of the owner's characters, as a card in the band. */
export interface BandCharacter {
  key: number;
  rsn: string;
  /** Where the card goes. With `keepTab`, ?tab= of the page you are on is carried over. */
  href: string;
  isPrimary: boolean;
  selected: boolean;
  /** The figures on the card's second line ("2,229 total", "419M XP"). */
  facts: string[];
  /** Said instead of the facts when there are none ("no seat", "not in this clan"). */
  note?: string | null;
  /** A small tag after the name: "guest", "iron". */
  tag?: string | null;
  /** Name of a live event it is playing, for the green dot. */
  playingIn?: string | null;
}

/**
 * THE PERSON BEHIND A CHARACTER, inside its hero: who plays it and every other character they own, as
 * cards, the one on screen lit. The owner sees it on all of their characters; a clan's signed-in
 * viewers see it on that clan's member pages (lib/characterProfileRules `persona`). The open internet
 * never sees which characters are one person's.
 */
export default function CharacterBand({
  owner,
  characters,
  manage = null,
  keepTab = false,
  children,
}: {
  /** The person: name, picture, and where their name goes (their overview), if anywhere. */
  owner: { name: ReactNode; avatar: ReactNode; href: string | null; label: string };
  characters: BandCharacter[];
  /** "Manage characters", for the owner. */
  manage?: { href: string; label: string } | null;
  /** Carry ?tab= over (the owner's own profile): the same tab of another character is the comparison. */
  keepTab?: boolean;
  /** The owner's own line under the cards (plugin status, live events). */
  children?: ReactNode;
}) {
  // The address as the pointer goes down, not at render: the profile's tabs rewrite ?tab= in place.
  const [tab, setTab] = useState<string | null>(null);
  const grab = () => {
    if (keepTab) setTab(new URLSearchParams(window.location.search).get('tab'));
  };
  const withTab = (href: string) => (keepTab && tab ? `${href}${href.includes('?') ? '&' : '?'}tab=${encodeURIComponent(tab)}` : href);

  const who = (
    <>
      {owner.avatar}
      <span className="min-w-0">
        <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-text-dim">{owner.label}</span>
        <span className="block truncate text-sm font-semibold text-foreground">{owner.name}</span>
      </span>
    </>
  );

  return (
    <nav aria-label={`${owner.label} and their characters`} className="mt-5 rounded-xl border border-white/10 bg-black/35 p-3 backdrop-blur-sm">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
        {owner.href ? (
          <ClanLink href={owner.href} className="inline-flex min-w-0 items-center gap-2.5 rounded-lg transition-colors hover:text-gold-light">
            {who}
          </ClanLink>
        ) : (
          <span className="inline-flex min-w-0 items-center gap-2.5">{who}</span>
        )}
        <span className="text-xs text-text-dim">
          {characters.length} character{characters.length === 1 ? '' : 's'}
        </span>
        {manage && (
          <ClanLink href={manage.href} className="ml-auto text-xs text-text-muted hover:text-gold">
            {manage.label}
          </ClanLink>
        )}
      </div>

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {characters.map((c) => (
          <li key={c.key} className="min-w-0">
            <ClanLink
              href={withTab(c.href)}
              onPointerDown={grab}
              onFocus={grab}
              aria-current={c.selected ? 'page' : undefined}
              title={c.playingIn ? `Playing ${c.playingIn}` : undefined}
              className={`group block h-full rounded-lg border px-3 py-2 transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                c.selected
                  ? 'border-gold/70 bg-gold/15 shadow-[0_0_0_1px_rgba(232,179,58,0.25),0_0_18px_-6px_rgba(232,179,58,0.6)]'
                  : 'border-white/10 bg-black/30 hover:-translate-y-0.5 hover:border-gold/45 hover:bg-black/45'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {c.playingIn && (
                  <>
                    <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-green-light ring-2 ring-accent-green/25" />
                    <span className="sr-only">Playing {c.playingIn}.</span>
                  </>
                )}
                <span className={`truncate text-sm font-semibold ${c.selected ? 'text-gold-light' : 'text-foreground group-hover:text-gold-light'}`}>
                  {c.rsn}
                </span>
                {c.isPrimary && <span className="shrink-0 rounded-full border border-gold-dark px-1.5 text-[10px] leading-4 text-gold">main</span>}
                {c.tag && <span className="shrink-0 rounded-full border border-white/15 px-1.5 text-[10px] leading-4 text-text-muted">{c.tag}</span>}
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] tabular-nums text-text-muted">
                {c.facts.length > 0
                  ? c.facts.map((f, i) => (
                      <span key={f} className={i > 0 ? 'text-text-dim' : undefined}>
                        {f}
                      </span>
                    ))
                  : c.note && <span className="font-sans text-text-dim">{c.note}</span>}
              </span>
            </ClanLink>
          </li>
        ))}
      </ul>

      {children}
    </nav>
  );
}
