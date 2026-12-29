'use client';

// The clan's own gear prices a tile is judged on (lib/gearPrices), said on the tile itself: folded to
// one line, so nobody finds out from the leaderboard that their Infernal cape counted 10m.

import { useEffect, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import { gearPriceInput } from '@/lib/gearPrices';
import { itemIconUrl } from '@/lib/tileIcons';

export default function GearPricesNote({ eventId, tileId }: { eventId: number; tileId: number }) {
  const [prices, setPrices] = useState<{ id: number; name: string; gp: number }[]>([]);
  useEffect(() => {
    let live = true;
    clanFetch(`/api/events/${eventId}/gear-prices?tileId=${tileId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { prices?: { id: number; name: string; gp: number }[] } | null) => live && setPrices(d?.prices ?? []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [eventId, tileId]);
  if (!prices.length) return null;
  return (
    <details className="group rounded-lg border border-card-border bg-brown-dark/40 px-3 text-xs">
      <summary className="flex min-h-11 cursor-pointer list-none select-none items-center gap-2 text-foreground/85 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-text-muted transition-transform group-open:rotate-90">▸</span>
        {prices.length === 1 ? '1 item has' : `${prices.length} items have`} a price set by the clan
      </summary>
      <ul className="grid grid-cols-1 gap-x-4 gap-y-1 pb-3 sm:grid-cols-2">
        {prices.map((p) => (
          <li key={p.id} className="flex min-w-0 items-center gap-2">
            <ThingIcon src={itemIconUrl(p.id)} alt="" size={18} />
            <span className="truncate">{p.name}</span>
            <span className="ml-auto shrink-0 tabular-nums text-text-muted">{p.gp > 0 ? gearPriceInput(p.gp) : 'free'}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
