'use client';

// A kills-in-a-row tile's streaks (lib/deathlessStreak): each player's current streak and their best,
// read off the tile's own kill rows (a death sets the kills before it aside).

import type { Submission, Tile } from '@/lib/types';
import { normalizeStreak, streakLines, streakWords } from '@/lib/deathlessStreak';
import { parseConditions } from '@/lib/tileConditions';

export default function StreakBoard({ tile, submissions }: { tile: Pick<Tile, 'id' | 'conditions' | 'requiredAmount'>; submissions: Submission[] }) {
  const rule = normalizeStreak(parseConditions(tile.conditions ?? null)?.streak ?? null);
  if (!rule) return null;
  const rows = submissions.filter((s) => s.tileId === tile.id);
  const names = new Map<number, string>();
  for (const s of rows) {
    const id = s.creditPlayerId ?? s.playerId;
    const name = s.creditPlayerName ?? s.uploaderName;
    if (id != null && name && !names.has(id)) names.set(id, name);
  }
  const lines = streakLines(rows);
  const need = tile.requiredAmount ?? 1;
  return (
    <div className="mb-4 rounded-lg border border-card-border bg-card-bg p-3 space-y-2">
      <p className="text-xs text-foreground/85">
        <span className="font-semibold text-gold">{need.toLocaleString('en-US')} kills {streakWords(rule)}.</span> A death resets that player’s streak to 0.
      </p>
      {lines.length === 0 ? (
        <p className="text-xs text-text-muted">No kills yet.</p>
      ) : (
        <ol className="space-y-1">
          {lines.slice(0, 10).map((l) => (
            <li key={l.playerId} className="flex items-baseline justify-between gap-3 text-xs text-foreground/85">
              <span className="truncate">{names.get(l.playerId) ?? 'Unattributed'}</span>
              <span className="shrink-0 tabular-nums">
                {l.current} now<span className="text-text-muted">, best {l.best}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="text-[11px] text-text-muted">Deaths are seen only while the Anvil plugin runs: a death with the plugin off doesn’t reset a streak.</p>
    </div>
  );
}
