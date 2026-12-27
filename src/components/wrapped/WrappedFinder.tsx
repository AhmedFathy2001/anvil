'use client';

/* eslint-disable @next/next/no-img-element */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import { wikiImageUrl } from '@/lib/assetUrls';

/**
 * "See anyone's 2026 Wrapped": a name in, that player's year out, on Anvil or not (lib/outsideYear).
 * On both apex homes while the year is out, and under a story that came from outside.
 */
export default function WrappedFinder({ year, title, line, className = '' }: { year: string; title?: string; line?: string; className?: string }) {
  const [name, setName] = useState('');
  const [going, start] = useTransition();
  const router = useRouter();
  const rsn = name.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!rsn) return;
        // eslint-disable-next-line clan-scope/clan-prefix -- the apex character page
        start(() => router.push(`/p/${encodeURIComponent(rsn)}/wrapped/${year}`));
      }}
      className={`relative overflow-hidden rounded-xl border border-gold/50 bg-card-bg px-4 py-4 sm:px-5 ${className}`}
    >
      <img src={wikiImageUrl('Lumbridge_Castle.png')} alt="" className="absolute inset-0 h-full w-full object-cover opacity-20" />
      <div className="absolute inset-0 bg-gradient-to-r from-card-bg via-card-bg/80 to-transparent" />
      <div className="relative flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="display text-xl font-semibold text-gold-light">{title ?? `See any player’s ${year} Wrapped`}</h2>
          <p className="mt-0.5 text-sm text-text-muted">{line ?? 'Yours, a friend’s or a rival’s. They don’t need to be on Anvil.'}</p>
        </div>
        <div className="flex min-w-0 flex-1 basis-72 gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={12}
            placeholder="In-game name"
            aria-label="In-game name"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-lg bg-background px-3.5 py-2.5 text-[15px]"
          />
          <button type="submit" disabled={!rsn || going} className="shrink-0 rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-60">
            {going ? 'Loading…' : 'Show it'}
          </button>
        </div>
      </div>
    </form>
  );
}
