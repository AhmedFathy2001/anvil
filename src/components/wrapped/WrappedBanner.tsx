'use client';

/* eslint-disable @next/next/no-img-element */

import { useState, useSyncExternalStore } from 'react';

import ClanLink from '@/components/ClanLink';
import { wikiImageUrl } from '@/lib/assetUrls';

/**
 * "Your 2026 Wrapped is ready": for a signed-in player, on their profile and the apex home, while
 * the year is out (lib/yearlyStoryRules wrappedSeason). Gone once they open it (the story sets the
 * same key) or close it. Starts hidden and shows after reading the key, so it never flashes for
 * someone who already closed it.
 */
export default function WrappedBanner({ year, href, className = '' }: { year: string; href: string; className?: string }) {
  const key = `anvil-wrapped-${year}-seen`;
  const [closed, setClosed] = useState(false);
  // Server and first paint: hidden ('seen'), then the stored answer.
  const seen = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem(key) === '1';
      } catch {
        return false;
      }
    },
    () => true,
  );
  if (seen || closed) return null;
  const close = () => {
    try {
      localStorage.setItem(key, '1');
    } catch {
      // Private mode: it closes for this visit only.
    }
    setClosed(true);
  };
  return (
    <div className={`relative flex items-center gap-3 overflow-hidden rounded-xl border border-gold/50 bg-card-bg py-3 pl-4 pr-2 ${className}`}>
      <img src={wikiImageUrl('Lumbridge_Castle.png')} alt="" className="absolute inset-0 h-full w-full object-cover opacity-20" />
      <div className="absolute inset-0 bg-gradient-to-r from-card-bg via-card-bg/80 to-transparent" />
      <span className="display relative text-2xl font-bold text-gold">{year}</span>
      <span className="relative text-sm font-semibold">Your {year} Wrapped is ready.</span>
      <ClanLink href={href} className="relative ml-auto shrink-0 rounded-lg bg-gold px-3.5 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
        Open it
      </ClanLink>
      <button type="button" onClick={close} aria-label="Close" className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-white/5 hover:text-foreground">
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      </button>
    </div>
  );
}
