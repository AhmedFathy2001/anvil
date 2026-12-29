'use client';

import { useSyncExternalStore } from 'react';

import { REVEAL_EVENT } from '@/components/HashReveal';
import PointsAdmin from '@/components/PointsAdmin';

import RanksPanel from './RanksPanel';

// A hash can change without a hashchange (Next links and the settings search use pushState); the admin
// layout's HashReveal announces those with its own event.
const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  window.addEventListener(REVEAL_EVENT, cb);
  return () => {
    window.removeEventListener('hashchange', cb);
    window.removeEventListener(REVEAL_EVENT, cb);
  };
};

/** Ranks | Points. The tab is the address's #points, so links from search, Discord and old pages land on it. */
export default function RanksPointsTabs() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  const tab = hash === '#points' ? 'points' : 'ranks';
  const go = (t: 'ranks' | 'points') => window.history.pushState(null, '', `#${t}`);
  return (
    <div>
      <div role="tablist" aria-label="Ranks and points" className="mb-5 flex gap-6 border-b border-card-border">
        {(['ranks', 'points'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => go(t)}
            className={`-mb-px border-b-2 px-0.5 py-2 text-sm max-sm:min-h-10 ${tab === t ? 'border-gold text-gold' : 'border-transparent text-text-muted hover:text-foreground'}`}
          >
            {t === 'ranks' ? 'Ranks' : 'Points'}
          </button>
        ))}
      </div>
      {tab === 'ranks' ? <RanksPanel /> : <PointsAdmin onRanks={() => go('ranks')} />}
    </div>
  );
}
