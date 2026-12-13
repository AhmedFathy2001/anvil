'use client';

import { useState } from 'react';
import ClanLink from '@/components/ClanLink';

export interface RegionRow {
  key: string;
  name: string;
  tileId: number | null;
  label: string | null;
  icon: string | null;
  /** "Fastest", "Most"; null = not a competitive tile yet. */
  measure: string | null;
  worth: number;
}

const FIRST_ROWS = 6;

/**
 * Territory war on the Tiles tab: the tiles read as "Regions". Each row is a region, its hold
 * challenge and what it earns an hour; Edit opens that tile's drawer below (?tile=), the competitive
 * tile editor (what is measured, gear and food rules, tie-breaks). Which tile decides which region,
 * and the worths, are set in Board & rules, step 1 of the war setup.
 */
export default function TerritoryRegionsPanel({ eventId, rows }: { eventId: number; rows: RegionRow[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const ready = rows.filter((r) => r.tileId != null).length;
  return (
    <section className="mb-5 rounded-xl border border-card-border bg-card-bg p-4" aria-label="Regions">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-5 w-1 rounded bg-gold" aria-hidden />
          <h2 className="text-[15px] font-bold">Regions</h2>
          <span className="text-xs text-text-muted">{ready} of {rows.length} have a challenge</span>
        </div>
        <ClanLink href={`/admin/events/${eventId}/tiles?rules=1#territory-regions`} className="inline-flex min-h-11 items-center text-xs font-semibold text-gold hover:underline">
          Match tiles to regions and set their worth
        </ClanLink>
      </div>
      <div className="hidden grid-cols-[44px_minmax(0,0.8fr)_minmax(0,1.6fr)_5rem_auto] gap-3 pb-1 text-[11px] text-text-muted sm:grid">
        <span />
        <span>Region</span>
        <span>Hold challenge</span>
        <span>Worth</span>
        <span />
      </div>
      <ul className="divide-y divide-card-border/60">
        {shown.map((r) => (
          <li key={r.key} className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[44px_minmax(0,0.8fr)_minmax(0,1.6fr)_5rem_auto]">
            <span className="row-span-2 flex h-11 w-11 items-center justify-center rounded-lg border border-card-border bg-brown-dark sm:row-span-1">
              {r.icon ? (
                // eslint-disable-next-line @next/next/no-img-element -- a small sprite from our image cache
                <img src={r.icon} alt="" width={30} height={30} className="h-[30px] w-[30px] object-contain [image-rendering:pixelated]" />
              ) : (
                <span className="font-serif text-lg font-bold text-text-muted" aria-hidden>{r.name[0]}</span>
              )}
            </span>
            <span className="text-sm font-bold">{r.name}</span>
            <span className="col-start-2 min-w-0 text-sm text-[#d8cbb3] sm:col-start-auto">
              {r.label ?? <span className="text-gold">No challenge: this region sits out</span>}
              {r.label && r.measure == null && <span className="block text-[11.5px] text-gold">Not competitive yet: open it and pick how it is won.</span>}
            </span>
            <span className="hidden text-sm sm:block">+{r.worth}/h</span>
            <span className="col-start-3 row-span-2 row-start-1 sm:col-start-auto sm:row-span-1 sm:row-start-auto">
              {r.tileId != null && (
                <ClanLink
                  href={`/admin/events/${eventId}/tiles?tile=${r.tileId}`}
                  scroll={false}
                  className="inline-flex min-h-11 items-center rounded-lg border border-card-border px-3 text-sm font-semibold hover:border-gold/60"
                  aria-label={`Edit ${r.name}'s challenge`}
                >
                  Edit
                </ClanLink>
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > FIRST_ROWS && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-1 min-h-11 text-[13px] font-semibold text-gold hover:underline">
          {all ? 'Show fewer regions' : `Show the other ${rows.length - FIRST_ROWS} regions`}
        </button>
      )}
    </section>
  );
}
