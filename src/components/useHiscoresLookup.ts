'use client';

import { useEffect, useState } from 'react';

import type { SearchType } from '@/lib/searchTypes';

export interface HiscoresHit {
  rsn: string;
  totalLevel: number;
  combatLevel: number | null;
  overallXp: number | null;
  /** Which hiscores it was on, when not the main ones. */
  on: string | null;
  /** The account type that was asked for. */
  type: SearchType | null;
  /** They are on Anvil, only not as the type asked for (or nothing has said which type). */
  onAnvil?: boolean;
  anvilType?: string | null;
}

/** The line under a hit: whether they are on Anvil, and where it was found. */
export function hiscoresHitNote(hit: HiscoresHit): string {
  const where = hit.on ? `${hit.on} hiscores` : 'hiscores';
  if (!hit.onAnvil) return `Not on Anvil, found on the ${where}`;
  return hit.anvilType ? `On Anvil as ${hit.anvilType}, found on the ${where}` : `On Anvil, found on the ${where}`;
}

/** The page a hit opens. One name can hold a main and a Hardcore Worlds save, so the one asked for is named. */
export const hiscoresHitHref = (hit: HiscoresHit) => `/p/${encodeURIComponent(hit.rsn)}${hit.type === 'hardcore_worlds' ? '?on=hardcore_worlds' : ''}`;

type Answer = { kind: 'found'; player: HiscoresHit } | { kind: 'none' } | { kind: 'busy' };

/** Long enough that only a finished name is asked about, not every letter of it. */
const PAUSE_MS = 500;

/**
 * Anvil, then the hiscores, then nothing: the middle step, for a name no search result has. Pass null
 * while Anvil is still answering or already has that exact name. `type` asks one account type's table.
 */
export function useHiscoresLookup(name: string | null, type: SearchType | null = null): { looking: boolean; hit: HiscoresHit | null; busy: boolean } {
  // Held with the name it answers, so a stale answer reads as "still looking".
  const [answer, setAnswer] = useState<{ name: string; type: SearchType | null; value: Answer } | null>(null);
  useEffect(() => {
    if (!name) return;
    let live = true;
    const t = setTimeout(async () => {
      const value = await fetch(`/api/players/hiscores?rsn=${encodeURIComponent(name)}${type ? `&type=${type}` : ''}`)
        .then((r) => r.json() as Promise<Answer>)
        .catch((): Answer => ({ kind: 'busy' }));
      if (live) setAnswer({ name, type, value });
    }, PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [name, type]);
  const mine = name && answer?.name === name && answer.type === type ? answer.value : null;
  return { looking: name != null && !mine, hit: mine?.kind === 'found' ? mine.player : null, busy: mine?.kind === 'busy' };
}

/** The same name however it was typed: case and the kind of gap don't matter. */
export const sameTypedName = (a: string, b: string) => a.toLowerCase().replace(/[\s_-]+/g, ' ').trim() === b.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
