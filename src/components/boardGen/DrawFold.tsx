'use client';

// Exactly which kinds of tile get dealt (lib/boardGen/draws). Folded, with what is off said in one line.

import { useState } from 'react';
import { DRAWS, type Draw, type DrawKey } from '@/lib/boardGen/draws';
import { cn } from '@/lib/utils';
import { link } from './parts';

/** `mix`: the board has its own mix, so the areas of the game are set there. */
export default function DrawFold({ off, mix = false, onChange }: { off: readonly DrawKey[]; mix?: boolean; onChange: (off: DrawKey[]) => void }) {
  const [open, setOpen] = useState(false);
  const shown = DRAWS.filter((d: Draw) => !(mix && d.area));
  const names = shown.filter((d) => off.includes(d.key)).map((d) => d.name.replace(/ \(.*/, ''));
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={link}>{open ? 'Hide the kinds of tile' : 'Choose which kinds of tile'}</button>
      <p className="text-sm text-text-muted">{names.length ? `Left off: ${names.join(', ')}.` : 'Every kind can come up.'}</p>
      {open && (
        <div className="mt-3 space-y-4 rounded-xl border border-card-border bg-brown-dark p-4">
          {[...new Set(shown.map((d) => d.under))].map((under) => (
            <div key={under} role="group" aria-label={under}>
              <p className="mb-1.5 text-sm font-semibold">{under}</p>
              <div className="flex flex-wrap gap-1.5">
                {shown.filter((d) => d.under === under).map((d) => {
                  const on = !off.includes(d.key);
                  return (
                    <button key={d.key} type="button" aria-pressed={on} onClick={() => onChange(on ? [...off, d.key] : off.filter((k) => k !== d.key))} className={cn('min-h-11 rounded-lg border px-3 text-left text-sm transition-colors', on ? 'border-gold/50 bg-gold/10 text-foreground' : 'border-card-border text-text-muted line-through')}>
                      {d.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <p className="text-xs text-text-muted">A collection log slot only counts the first time somebody gets it. A combat task counts once for each team however often it is done, and one finished before the event can count again with Repeat completion on in the game&rsquo;s settings.</p>
        </div>
      )}
    </div>
  );
}
