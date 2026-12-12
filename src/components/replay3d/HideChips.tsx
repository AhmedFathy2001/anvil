'use client';

import { HIDE_CHOICES, HIDE_KEYS, type HideChoice } from '@/lib/replay3d/privacy';

/** The viewer's own choice of interfaces not to draw (only on this screen; lib/replay3d/privacy). */
export default function HideChips({ value, onChange }: { value: readonly HideChoice[]; onChange: (next: HideChoice[]) => void }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Interfaces to hide">
      <span className="text-xs text-white/50">Hide</span>
      {HIDE_KEYS.map((k) => {
        const on = value.includes(k);
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}
            className={`rounded-full border px-2 py-0.5 text-xs ${on ? 'border-gold bg-gold/15 text-gold' : 'border-card-border text-white/60 hover:border-gold hover:text-white'}`}
          >
            {HIDE_CHOICES[k].label}
          </button>
        );
      })}
    </span>
  );
}
