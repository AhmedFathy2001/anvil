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
  onUseStreak,
  disabled,
}: {
  value: StreakRule | null | undefined;
  onChange: (v: StreakRule | null) => void;
  /** The tile is Solo: a streak is one player's. */
  solo: boolean;
  onSolo: () => void;
  /** A competitive tile can't also be a streak. */
  competitive: boolean;
  /** Drop the contest and use the streak instead (the choice offered while the tile competes). */
  onUseStreak?: () => void;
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
      {competitive && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
          <span>A streak is pass or fail, so it can’t also rank teams. Pick one: keep the contest, or count kills in a row.</span>
          {onUseStreak && (
            <button
              type="button"
              onClick={() => {
                onUseStreak();
                if (!solo) onSolo();
              }}
              disabled={disabled}
              className="min-h-11 sm:min-h-9 rounded-lg border border-gold/40 px-3 text-gold hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50"
            >
              Use kills in a row instead
            </button>
          )}
        </div>
      )}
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
