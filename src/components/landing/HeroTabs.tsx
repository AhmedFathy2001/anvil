'use client';

import { useState, type ReactNode } from 'react';

/**
 * The hero's format tabs. The panels are drawn on the server and handed in; this only says which one
 * shows.
 *
 * EVERY PANEL SHARES ONE CELL, and the inactive ones are hidden rather than unmounted: rendering only
 * the active panel made the box as tall as whatever was clicked, so the tabs slid out from under the
 * cursor and the headline beside them jumped. A grid whose children all sit at row 1 / column 1
 * reserves the tallest at any width with nothing measured. `invisible`, not `hidden`, keeps the box in
 * flow; transitions are off while hidden so an old board never flashes over the next.
 */
export default function HeroTabs({ tabs, panels }: { tabs: string[]; panels: ReactNode[] }) {
  const [on, setOn] = useState(0);
  return (
    <>
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Formats" className="mb-3 flex flex-wrap gap-1">
          {tabs.map((t, i) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={on === i}
              onClick={() => setOn(i)}
              className={`rounded-md border px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                on === i ? 'border-gold/30 bg-gold/[0.07] text-gold' : 'border-transparent text-text-muted hover:bg-brown-light hover:text-foreground'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="grid [&>*]:col-start-1 [&>*]:row-start-1">
        {panels.map((p, i) => (
          <div key={tabs[i]} role="tabpanel" aria-hidden={on !== i} inert={on !== i} className={on === i ? 'min-w-0' : 'invisible min-w-0 [&_*]:!transition-none'}>
            {p}
          </div>
        ))}
      </div>
    </>
  );
}
