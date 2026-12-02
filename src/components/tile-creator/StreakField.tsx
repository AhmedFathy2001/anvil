'use client';

// A kill tile's "in a row" rule (lib/deathlessStreak): the tile's count is kills by one player with no
// death of theirs between them. Deaths come from the plugin, so the text says what it can't see.

import { useId } from 'react';

import Checkbox from '@/components/Checkbox';
import type { StreakRule } from '@/lib/deathlessStreak';

export default function StreakField({
  value,
  onChange,
  solo,
  onSolo,
  competitive,
  disabled,
}: {
  value: StreakRule | null | undefined;
  onChange: (v: StreakRule | null) => void;
  /** The tile is Solo: a streak is one player's. */
  solo: boolean;
  onSolo: () => void;
  /** A competitive tile can't also be a streak. */
  competitive: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={`${id}-h`} className="rounded-xl border border-card-border bg-brown-dark/40 p-3 space-y-2">
      <p id={`${id}-h`} className="text-sm font-semibold">Kills in a row</p>
      <Checkbox
        checked={!!value}
        onChange={(on: boolean) => {
          onChange(on ? {} : null);
          if (on && !solo) onSolo();
        }}
        disabled={disabled || competitive}
        label="The kills must be in a row, without dying"
        description="One player’s streak: dying resets their count to 0. The tile completes when someone’s streak reaches the amount."
        className="text-xs"
      />
      {competitive && <p className="text-xs text-text-muted">Turn off the competitive measure to use this.</p>}
      {value && (
        <>
          <Checkbox
            checked={!!value.anyDeath}
            onChange={(on: boolean) => onChange(on ? { anyDeath: true } : {})}
            disabled={disabled}
            label="Any death breaks it, wherever it happens"
            description="Off: only a death at this boss breaks it (killed by it, or with it close by when you died, like venom or a mechanic)."
            className="text-xs"
          />
          {!solo && <p className="text-xs text-red-400">A streak is one player’s: set the tile to Solo.</p>}
          <p className="text-xs text-text-muted">
            Deaths are seen only while the Anvil plugin is running. A death with the plugin off, or on an older plugin that doesn’t say what was close by, may not break the streak. A finished tile stays finished.
          </p>
        </>
      )}
    </div>
  );
}
