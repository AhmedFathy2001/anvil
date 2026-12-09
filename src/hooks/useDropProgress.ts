'use client';

import { useMemo } from 'react';
import type { Tile, Submission, ItemRequirementProgress } from '@/lib/types';
import { countProgress } from '@/lib/countProgress';
import { parseCapBy } from '@/lib/tileCaps';
import { comboProgressLine, comboView, type ComboView } from '@/lib/comboProgress';
import { collectionCellProgress, evaluateCollection, type CollectionRequirement } from '@/lib/collectionSets';

export interface DropProgress {
  current: number;
  required: number;
  /** A combo's own wording (lib/combo): "1 of 2" / "75%" on the cell, the open parts on hover. */
  text?: string;
  note?: string;
  /** A combo's full view — the detail modal lists its parts from it. */
  combo?: ComboView;
  /** Any credit counted, even when `current` (sets done, say) is still 0: the board's "In progress". */
  started?: boolean;
}

/** A completion as the board holds it — enough to tell which team finished which part. */
interface DoneRow {
  tileId: number;
  teamId?: number;
  creditPlayerId?: number | null;
}

/**
 * Per-tile count progress for ONE team's board. `completions` (that team's, or every team's with
 * `teamId` to pick theirs) lets a COMBO (lib/combo) read which of its parts are done.
 */
export function useDropProgress(tiles: Tile[], submissions: Submission[], completions?: DoneRow[], teamId?: number, statOf?: StatOf) {
  return useMemo(() => dropProgressFor(tiles, submissions, completions, teamId, statOf), [tiles, submissions, completions, teamId, statOf]);
}

/**
 * A stat tile's gains for the team, per member (a combo's XP / KC part reads its progress from these).
 * A view that only has the team's total passes one row for it.
 */
export type StatOf = (tileId: number) => { playerId: number; gained: number }[] | undefined;

/** The hook's work, pure: `submissions` are ONE team's rows. */
export function dropProgressFor(tiles: Tile[], submissions: Submission[], completions?: DoneRow[], teamId?: number, statOf?: StatOf) {
  {
    const dropProgress = new Map<number, DropProgress>();
    const perItemProgressMap = new Map<number, ItemRequirementProgress[]>();

    for (const tile of tiles) {
      // Count/aggregate tiles all sum submission `amount` toward `requiredAmount` (drop = item drops,
      // kill = NPC kills, lap = agility laps, gain = items gathered, diary/ca = completions,
      // deathless = runs, lms = games, value/valuetotal = gp — where the sum is a rough progress
      // indicator; single-haul completion is server-side on max). Only drops carry per-item
      // requirements; the rest sum a single amount.
      if (
        (tile.tileType === 'drop' || tile.tileType === 'kill' || tile.tileType === 'lap'
          || tile.tileType === 'pvp'
          || tile.tileType === 'gain' || tile.tileType === 'diary' || tile.tileType === 'ca'
          || tile.tileType === 'deathless' || tile.tileType === 'raid' || tile.tileType === 'lms'
          || tile.tileType === 'value' || tile.tileType === 'valuetotal'
          // Collection-log NEW SLOTS; a whole-page tile is read off members' logs server-side.
          || (tile.tileType === 'clog' && tile.countMode !== 'complete'))
        && tile.requiredAmount
      ) {
        // Every row: a capped counter's cap rows (lib/tileCaps) limit its count; countProgress only
        // ever adds the tile's own credits.
        const tileSubs = submissions.filter((s) => s.tileId === tile.id);
        // Mode-aware (lib/countProgress — the same rule the server completes on): Team Total sums the
        // team, Solo shows the best single member's count, so the bar can't read 10/10 on a tile that
        // needs one member to get there alone.
        const { current } = countProgress(
          tileSubs,
          tile.trackingMode,
          tile.tileType === 'clog' ? 'slots' : tile.itemRequirements ? null : tile.countMode,
          parseCapBy(tile.capBy),
        );
        dropProgress.set(tile.id, { current, required: tile.requiredAmount });

        if (tile.itemRequirements) {
          const reqs = JSON.parse(tile.itemRequirements) as { itemId: number; name: string; requiredAmount: number }[];
          perItemProgressMap.set(tile.id, reqs.map(req => ({
            ...req,
            currentAmount: tileSubs.filter(s => s.itemId === req.itemId && s.goal == null).reduce((sum, s) => sum + s.amount, 0),
          })));
        }
      }

      // Item set tiles carry no requiredAmount (the sets are the goal), so the count block above
      // skips them. Show sets done instead, summed over the team as the server completes them.
      if (tile.itemRequirements && !tile.requiredAmount) {
        let reqs: CollectionRequirement[] = [];
        try {
          reqs = JSON.parse(tile.itemRequirements) as CollectionRequirement[];
        } catch {
          reqs = [];
        }
        if (reqs.length > 0) {
          const tileSubs = submissions.filter((s) => s.tileId === tile.id && s.goal == null);
          const items = reqs.map((r) => ({
            ...r,
            currentAmount: tileSubs.filter((s) => s.itemId === r.itemId).reduce((sum, s) => sum + s.amount, 0),
          }));
          const p = collectionCellProgress(evaluateCollection(items, tile.groupMode, tile.setsRequired));
          dropProgress.set(tile.id, {
            current: p.current,
            required: p.required,
            text: p.text,
            // Seven of the eight Barrows pieces is no set done yet, but the tile is well under way.
            started: items.some((it) => it.currentAmount > 0),
          });
          perItemProgressMap.set(tile.id, items);
        }
      }

      // COMBO (lib/combo): parts done against what the rule needs, or a mix's combined share.
      if (tile.tileType === 'combo' && tile.parts?.length) {
        const done = new Map(
          (completions ?? [])
            .filter((c) => teamId == null || c.teamId == null || c.teamId === teamId)
            .map((c) => [c.tileId, c.creditPlayerId ?? null] as const),
        );
        const view = comboView(tile, tile.parts, (id) => ({
          done: done.has(id),
          doneBy: done.get(id) ?? null,
          subs: submissions.filter((s) => s.tileId === id),
          stat: statOf?.(id),
        }));
        dropProgress.set(tile.id, {
          current: view.done,
          required: view.needed,
          text: view.share != null ? view.summary : `${Math.min(view.done, view.needed)} of ${view.needed}`,
          note: comboProgressLine(view),
          combo: view,
        });
      }
    }

    return { dropProgress, perItemProgressMap };
  }
}
