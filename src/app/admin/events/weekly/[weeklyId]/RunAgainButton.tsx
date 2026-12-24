'use client';

import { useRunAgain } from './useRunAgain';

/** "Run it again" on a finished competition's own page. */
export default function RunAgainButton({ comp }: { comp: { id: number; title: string } }) {
  const { runAgain, copying } = useRunAgain(comp);
  return (
    <button
      type="button"
      onClick={runAgain}
      disabled={copying}
      className="px-3 py-1.5 text-xs rounded-lg border border-gold/40 text-gold hover:bg-gold/10 transition-colors disabled:opacity-50"
    >
      {copying ? 'Copying…' : 'Run it again'}
    </button>
  );
}
