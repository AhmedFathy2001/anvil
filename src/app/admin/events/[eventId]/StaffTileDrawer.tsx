'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import TileDetailModal from '@/components/TileDetailModal';
import type { TileWalk } from '@/hooks/useTileNav';
import { clanFetch } from '@/lib/clanFetch';
import { tileWithPartIds } from '@/lib/combo';
import type { Completion, Submission, Tile } from '@/lib/types';

export interface DrawerTeam {
  id: number;
  name: string;
  color: string | null;
}

/**
 * THE staff tile drawer: one tile, every team. The board on Overview and the list on Tiles both open
 * it, so the same place shows where each team is, who did it, the proofs (flagged ones with "Looks
 * fine"), Mark done / Mark not done, and an Edit tile button into the editor.
 *
 * It loads the board's credits and completions itself, so a page needs only the tile and the teams.
 * A page that already holds them (Overview, which streams completions) passes them in instead.
 */
export default function StaffTileDrawer({
  eventId,
  tile,
  tiles,
  teams,
  completions: givenCompletions,
  submissions: givenSubmissions,
  onSubmissionsChange,
  pointsMode,
  ended,
  onEdit,
  onClose,
  nav,
}: {
  eventId: number;
  tile: Tile;
  tiles: Tile[];
  teams: DrawerTeam[];
  completions?: Completion[];
  submissions?: Submission[];
  /** After a delete, an amount change, a flag cleared or a mark: the page refetches its own copy. */
  onSubmissionsChange?: () => void | Promise<void>;
  pointsMode?: boolean;
  ended?: boolean;
  /** Open this tile in the tile editor. */
  onEdit?: () => void;
  onClose: () => void;
  /** Left / Right through the board's tiles (TileDetailModal's nav). */
  nav?: TileWalk;
}) {
  const [ownSubs, setOwnSubs] = useState<Submission[] | null>(null);
  const [ownCompletions, setOwnCompletions] = useState<Completion[] | null>(null);

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([
      givenSubmissions ? null : clanFetch(`/api/events/${eventId}/submissions`).catch(() => null),
      givenCompletions ? null : clanFetch(`/api/events/${eventId}/completions`).catch(() => null),
    ]);
    if (s?.ok) setOwnSubs(await s.json());
    if (c?.ok) setOwnCompletions(await c.json());
  }, [eventId, givenSubmissions, givenCompletions]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one fetch when the drawer opens
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    await Promise.all([load(), onSubmissionsChange?.()]);
  }, [load, onSubmissionsChange]);

  const submissions = useMemo(() => givenSubmissions ?? ownSubs ?? [], [givenSubmissions, ownSubs]);
  const completions = useMemo(() => givenCompletions ?? ownCompletions ?? [], [givenCompletions, ownCompletions]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const teamNameById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t.name])), [teams]);

  // A combo's proof is its parts' (lib/combo).
  const ids = tileWithPartIds(tiles, tile.id);
  const partIds = [...ids].filter((id) => id !== tile.id);
  const tileSubs = submissions.filter((s) => ids.has(s.tileId));
  const completedBy = completions
    .filter((c) => c.tileId === tile.id)
    .map((c) => {
      const t = teamById.get(c.teamId);
      return { teamId: c.teamId, teamName: t?.name ?? 'Team', color: t?.color ?? '#888', completedAt: c.completedAt };
    });

  // Which teams finished each part of a combo.
  const partCompletedBy = partIds.length
    ? Object.fromEntries(
        partIds.map((pid) => [
          pid,
          completions
            .filter((c) => c.tileId === pid)
            .map((c) => ({ teamName: teamById.get(c.teamId)?.name ?? 'Team', color: teamById.get(c.teamId)?.color ?? '#888' })),
        ]),
      )
    : undefined;

  // Where each team that hasn't finished stands: parts done on a combo, the count on a count tile.
  const required = tile.requiredAmount ?? 1;
  const teamProgress: Record<number, string> = {};
  for (const team of teams) {
    if (partIds.length) {
      const done = partIds.filter((pid) => completions.some((c) => c.tileId === pid && c.teamId === team.id)).length;
      teamProgress[team.id] = `${done} of ${partIds.length} parts`;
    } else if (required > 1) {
      const have = tileSubs.filter((s) => s.teamId === team.id).reduce((n, s) => n + (s.amount ?? 1), 0);
      teamProgress[team.id] = `${Math.min(have, required).toLocaleString()} of ${required.toLocaleString()}`;
    }
  }

  async function setAmount(submissionId: number, amount: number) {
    const res = await clanFetch(`/api/events/${eventId}/submissions?submissionId=${submissionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set-amount', amount }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Could not change that amount.');
    }
    await refresh();
  }

  async function remove(submissionId: number, reason: string) {
    await clanFetch(`/api/events/${eventId}/submissions?submissionId=${submissionId}&reason=${encodeURIComponent(reason)}`, {
      method: 'DELETE',
    });
    await refresh();
  }

  async function clearFlag(submissionId: number) {
    await clanFetch(`/api/events/${eventId}/submissions?submissionId=${submissionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear-flag' }),
    });
    await refresh();
  }

  return (
    <TileDetailModal
      tile={tile}
      submissions={tileSubs}
      submissionsLoading={!givenSubmissions && ownSubs === null}
      completedBy={completedBy}
      partCompletedBy={partCompletedBy}
      ended={ended}
      canSubmit={false}
      canManage
      canToggle={false}
      onDelete={remove}
      onSetAmount={setAmount}
      onClearFlag={clearFlag}
      onMarked={refresh}
      teamProgress={Object.keys(teamProgress).length ? teamProgress : undefined}
      onClose={onClose}
      nav={nav}
      eventId={eventId}
      teamNameById={teamNameById}
      pointsMode={pointsMode}
      extra={
        onEdit || tileSubs.length > 0 ? (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {/* Every proof on the board, this tile's first: the Proofs tab, filtered to it. */}
            {tileSubs.length > 0 && (
              <ClanLink href={`/admin/events/${eventId}/proofs?tile=${tile.id}`} className="text-xs font-semibold text-gold hover:underline">
                This tile on Proofs &rarr;
              </ClanLink>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="rounded-lg border border-gold/40 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10"
              >
                Edit tile
              </button>
            )}
          </div>
        ) : undefined
      }
    />
  );
}
