'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import SupporterName from '@/components/SupporterName';
import { ProfileAvatar } from '@/components/ProfileMedia';
import { compactXp, foldHref, seatLabel, type FoldCharacter } from '@/lib/characterFold';
import type { ShownMedia } from '@/lib/profileMediaRules';
import type { SupporterStyle } from '@/lib/supporterStyle';
import type { SupporterTierId } from '@/lib/supporterTiers';

/**
 * The locker's character switcher, inside the character's hero (/profile?account=<rsn>): the person
 * they belong to (back to the overview), then every character as a card with its total level and
 * XP, the one being viewed lit gold. A card opens that character on the tab you are on now.
 */
export default function CharacterSwitch({
  displayName,
  supporterTier = null,
  supporterStyle = null,
  avatar,
  customAvatar = null,
  characters,
  selectedId,
  space,
}: {
  displayName: string;
  supporterTier?: SupporterTierId | null;
  supporterStyle?: SupporterStyle | null;
  avatar: string | null;
  customAvatar?: ShownMedia | null;
  characters: FoldCharacter[];
  selectedId: number;
  space: boolean;
}) {
  // The address as the pointer goes down, not at render: the profile's tabs rewrite ?tab= in place,
  // and a card should open the other character on the tab you are looking at now.
  const [search, setSearch] = useState<URLSearchParams | null>(null);
  const grab = () => setSearch(new URLSearchParams(window.location.search));

  return (
    <nav aria-label="Your characters" className="mt-5 rounded-xl border border-white/10 bg-black/35 p-3 backdrop-blur-sm">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
        {/* A link, not history.back(): a deep link has no overview behind it to go back to. */}
        <ClanLink
          href="/profile"
          className="inline-flex min-w-0 items-center gap-2 text-xs text-text-muted transition-colors hover:text-gold-light"
          aria-label={`Back to ${displayName}'s overview`}
        >
          <span aria-hidden>←</span>
          {customAvatar ? (
            <ProfileAvatar avatar={customAvatar} size={20} className="border border-gold/45" />
          ) : avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt="" width={20} height={20} className="h-5 w-5 shrink-0 rounded-full border border-gold/45" />
          ) : null}
          <SupporterName name={displayName} tier={supporterTier} style={supporterStyle} plain className="truncate font-semibold text-foreground" />
          <span className="text-text-dim">{characters.length} characters</span>
        </ClanLink>
        <ClanLink href="/settings/characters" className="ml-auto text-xs text-text-muted hover:text-gold">
          Manage characters
        </ClanLink>
      </div>

      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {characters.map((c) => {
          const on = c.accountId === selectedId;
          return (
            <li key={c.accountId} className="min-w-0">
              <ClanLink
                href={foldHref(c.rsn, search)}
                onPointerDown={grab}
                onFocus={grab}
                aria-current={on ? 'page' : undefined}
                title={c.playingIn ? `Playing ${c.playingIn}` : undefined}
                className={`group block h-full rounded-lg border px-3 py-2 transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
                  on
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
                  <SupporterName
                    name={c.rsn}
                    tier={supporterTier}
                    style={supporterStyle}
                    plain
                    star={false}
                    className={`truncate text-sm font-semibold ${on ? 'text-gold-light' : 'text-foreground group-hover:text-gold-light'}`}
                  />
                  {c.isPrimary && (
                    <span className="shrink-0 rounded-full border border-gold-dark px-1.5 text-[10px] leading-4 text-gold">main</span>
                  )}
                </span>
                <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] tabular-nums text-text-muted">
                  {c.totalLevel != null && <span>{c.totalLevel.toLocaleString()} total</span>}
                  {c.totalXp != null && c.totalXp > 0 && <span className="text-text-dim">{compactXp(c.totalXp)} XP</span>}
                  {c.totalLevel == null && (c.totalXp == null || c.totalXp <= 0) && (
                    <span className="font-sans text-text-dim">{seatLabel(c.seat, space)}</span>
                  )}
                </span>
              </ClanLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
