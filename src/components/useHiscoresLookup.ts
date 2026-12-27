'use client';

import { useEffect, useState } from 'react';

export interface HiscoresHit {
  rsn: string;
  totalLevel: number;
  combatLevel: number | null;
  overallXp: number | null;
}
type Answer = { kind: 'found'; player: HiscoresHit } | { kind: 'none' } | { kind: 'busy' };

/** Long enough that only a finished name is asked about, not every letter of it. */
const PAUSE_MS = 500;

/**
 * Anvil, then the hiscores, then nothing: the middle step, for a name no search result has. Pass null
 * while Anvil is still answering or already has that exact name.
 */
export function useHiscoresLookup(name: string | null): { looking: boolean; hit: HiscoresHit | null; busy: boolean } {
  // Held with the name it answers, so a stale answer reads as "still looking".
  const [answer, setAnswer] = useState<{ name: string; value: Answer } | null>(null);
  useEffect(() => {
    if (!name) return;
    let live = true;
    const t = setTimeout(async () => {
      const value = await fetch(`/api/players/hiscores?rsn=${encodeURIComponent(name)}`)
        .then((r) => r.json() as Promise<Answer>)
        .catch((): Answer => ({ kind: 'busy' }));
      if (live) setAnswer({ name, value });
    }, PAUSE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [name]);
  const mine = name && answer?.name === name ? answer.value : null;
  return { looking: name != null && !mine, hit: mine?.kind === 'found' ? mine.player : null, busy: mine?.kind === 'busy' };
}

/** The same name however it was typed: case and the kind of gap don't matter. */
export const sameTypedName = (a: string, b: string) => a.toLowerCase().replace(/[\s_-]+/g, ' ').trim() === b.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
