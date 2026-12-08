'use client';

import { useEffect, useState } from 'react';

import { ClipFigure } from '@/components/ClipCard';
import type { FeedClip } from '@/lib/clipFeed';
import { SectionHead } from './parts';

/**
 * The newest few clips on the Overview: the moments themselves, on video, where a visitor sees them
 * first. The full searchable list stays on the Moments tab. Same feed as that tab (/api/profile-clips),
 * so the same clips are hidden from the same people. Pinned clips lead, then the newest.
 */
export default function LatestClips({ accountId, clanId, count, capped, onAll }: { accountId: number; clanId?: number; count: number; capped: boolean; onAll: () => void }) {
  const [clips, setClips] = useState<FeedClip[] | null>(null);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({ account: String(accountId) });
    if (clanId != null) params.set('clan', String(clanId));
    fetch(`/api/profile-clips?${params}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ clips: FeedClip[]; pinned?: FeedClip[] }>) : { clips: [] as FeedClip[], pinned: [] as FeedClip[] }))
      .then((b) => {
        const pins = b.pinned ?? [];
        const ids = new Set(pins.map((c) => c.id));
        if (live) setClips([...pins, ...b.clips.filter((c) => !ids.has(c.id))].slice(0, 3));
      })
      .catch(() => live && setClips([]));
    return () => {
      live = false;
    };
  }, [accountId, clanId, reload]);

  if (clips && clips.length === 0) return null;
  return (
    <section>
      <SectionHead title="Latest clips" aside={`${count}${capped ? '+' : ''} in all`}>
        <button type="button" onClick={onAll} className="text-xs font-semibold text-gold hover:underline">
          All clips
        </button>
      </SectionHead>
      {clips == null ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
          {Array.from({ length: Math.min(3, count) }, (_, i) => (
            <div key={i} className="aspect-video animate-pulse rounded-xl border border-card-border bg-card-bg" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {clips.map((c) => (
            <ClipFigure key={`${c.id}-${c.pinned ? 1 : 0}`} clip={c} look="profile" onPinChange={() => setReload((n) => n + 1)} onGone={(id) => setClips((cur) => (cur ?? []).filter((x) => x.id !== id))} />
          ))}
        </div>
      )}
    </section>
  );
}
