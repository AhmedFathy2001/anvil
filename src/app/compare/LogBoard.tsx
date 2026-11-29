'use client';

import { useState, type ReactNode } from 'react';

/**
 * The log round as a board of page tiles. Picking a tile opens that page's slots under the board,
 * so the board stays a board instead of unfolding into a list.
 */
export default function LogBoard({ pages }: { pages: { key: string; tile: ReactNode; slots: ReactNode }[] }) {
  const [on, setOn] = useState<string | null>(pages[0]?.key ?? null);
  const open = pages.find((p) => p.key === on);
  return (
    <div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 md:grid-cols-6">
        {pages.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={on === p.key}
            onClick={() => setOn(on === p.key ? null : p.key)}
            className={`rounded-lg text-left outline-offset-2 ${on === p.key ? 'outline outline-2 outline-gold' : ''}`}
          >
            {p.tile}
          </button>
        ))}
      </div>
      {open && (
        <div className="arena-rise mt-3 rounded-xl border border-card-border bg-card-bg px-4 py-3">
          <div className="mb-2 text-sm font-semibold">{open.key}</div>
          {open.slots}
        </div>
      )}
    </div>
  );
}
