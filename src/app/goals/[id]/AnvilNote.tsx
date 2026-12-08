'use client';

import { useState } from 'react';
import ClanLink from '@/components/ClanLink';

/**
 * How the board knows, under the progress: answers the question a viewer from a stream already has,
 * and says what Anvil is only when they ask. Never a banner.
 */
export default function AnvilNote({ rsn }: { rsn: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-text-muted">
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-accent-green-light" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>Updates by itself from {rsn}&apos;s game. Kills, levels and drops come straight from RuneLite, nobody types them in.</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="font-semibold text-gold underline underline-offset-2 hover:text-gold-light">
          What&apos;s Anvil?
        </button>
      </p>
      {open && (
        <div className="mt-3 flex max-w-2xl gap-3 rounded-xl border border-card-border bg-black/30 p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- our own mark */}
          <img src="/icon-48.png" alt="" className="h-8 w-8 shrink-0" />
          <div className="text-[13.5px]">
            <p className="font-semibold">Anvil is a RuneLite plugin plus this site.</p>
            <p className="mt-1 text-text-muted">
              It tracks your account for you: goal boards like this one, clan bingos and competitions, all checked against the game. Free to use.
            </p>
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-semibold">
              <ClanLink href="/goals" className="text-gold hover:text-gold-light">
                Make a board for my account
              </ClanLink>
              <ClanLink href="/guide/plugin" className="text-gold hover:text-gold-light">
                Get the plugin
              </ClanLink>
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
