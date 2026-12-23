'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';

import Select from '@/components/Select';
import ViewSwitch from '@/components/ViewSwitch';
import { clanFetch } from '@/lib/clanFetch';
import type { ClaimMarker } from '@/lib/tileClaimsView';
import type { EventSeat } from '@/lib/teamSeats';
import type { ProofAttachmentInput } from '@/lib/proofAttachments';
import { claimFilterIds, TileClaimSection, useTeamClaims, type ClaimFilter } from './TeamClaims';

/** A seat as the board gets it: with the names proof can be credited to. */
export interface BoardSeat extends EventSeat {
  roster: { id: number; name: string }[];
}

type ProofScope = 'team' | 'all';

interface NewProof {
  tileId: number;
  teamId: number;
  amount: number;
  imageUrl: string;
  note: string;
  creditPlayerId: number | null;
  durationSeconds?: number;
  itemId?: number;
  attachments?: ProofAttachmentInput[];
}

/**
 * What the viewer can do on the board for their own team: file and remove proof, mark tiles, call the
 * ones they're going for. One hook for every board, so the scoreboard and the ladder offer exactly the
 * same things.
 *
 * It acts for ONE team at a time. With everyone's board in view that is the viewer's own (their first
 * seat, or the one they picked when they hold several); looking at one of their teams it is that one;
 * looking at a rival's board there is nothing to do, and every tool stays away. The API makes each of
 * these checks again for itself.
 */
export function useSeatTools({
  eventId,
  seats,
  lensTeamId,
  startDate,
  finished,
  refresh,
}: {
  eventId: number;
  seats: BoardSeat[];
  /** The team the board is drawn for, null for everyone's. */
  lensTeamId: number | null;
  startDate?: string | null;
  finished: boolean;
  /** Read the board again after a write. */
  refresh: () => void;
}) {
  const [pickedTeamId, setPickedTeamId] = useState<number | null>(null);
  const [scope, setScope] = useState<ProofScope>('team');
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>('all');
  /** Bumped by every write, so the open tile's proof is read again. */
  const [version, setVersion] = useState(0);

  const home = seats.find((s) => s.teamId === pickedTeamId) ?? seats[0] ?? null;
  const acting = lensTeamId == null ? home : (seats.find((s) => s.teamId === lensTeamId) ?? null);
  const live = !finished && (!startDate || new Date(startDate) <= new Date());
  const claims = useTeamClaims(acting?.teamId ?? 0, acting != null);

  const write = useCallback(
    async (path: string, init: RequestInit, failed: string) => {
      const res = await clanFetch(`/api/events/${eventId}/${path}`, { ...init, headers: { 'Content-Type': 'application/json' } });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || failed);
      }
      setVersion((v) => v + 1);
      refresh();
    },
    [eventId, refresh],
  );

  const teamId = acting?.teamId;
  /** Spread onto the tile dialog. Nothing is on until the event starts, or once it's over. */
  const dialogFor = (tile: { trackedStat?: string | null }) => ({
    teamId,
    canSubmit: live && !!acting?.canSubmit,
    canManage: live && !!acting?.canManage,
    canToggle: live && !!acting?.isCaptain && !tile.trackedStat,
    currentPlayerId: acting?.playerId ?? undefined,
    teamPlayers: acting?.roster,
    onSubmit: (data: NewProof) => write('submissions', { method: 'POST', body: JSON.stringify(data) }, 'Submission failed'),
    onDelete: (submissionId: number, reason: string) =>
      write(`submissions?submissionId=${submissionId}&reason=${encodeURIComponent(reason)}`, { method: 'DELETE' }, 'Could not remove that proof.'),
    onSetAmount: (submissionId: number, amount: number) =>
      write(`submissions?submissionId=${submissionId}`, { method: 'PATCH', body: JSON.stringify({ action: 'set-amount', amount }) }, 'Could not change that amount.'),
    onToggle: (tileId: number) => write('completions', { method: 'POST', body: JSON.stringify({ teamId, tileId }) }, 'That didn’t save.'),
    onMarked: () => {
      setVersion((v) => v + 1);
      refresh();
    },
  });

  /** Which of several teams this is for, then who on the team is going for the tile. */
  const dialogTop = (tileId: number, done: boolean, completers: ClaimMarker[]): ReactNode => {
    if (!acting) return null;
    const pick = lensTeamId == null && seats.length > 1;
    // Planning is for a board still in play: on a finished one only who did the tile is shown.
    const plan = !finished || done;
    if (!pick && !plan) return null;
    return (
      <>
        {pick && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-text-muted">You’re acting for</span>
            <Select
              value={String(acting.teamId)}
              onChange={(v) => setPickedTeamId(Number(v))}
              ariaLabel="Which of your teams"
              className="min-w-0 flex-1 sm:max-w-64"
              options={seats.map((s) => ({ value: String(s.teamId), label: s.name, dot: s.color }))}
            />
          </div>
        )}
        {plan && <TileClaimSection claims={claims} tileId={tileId} completed={done} completers={completers} />}
      </>
    );
  };

  /** On everyone's board the proof list opens on the viewer's own team; one tap shows the rest. */
  const canWiden = lensTeamId == null && acting != null;
  const proofScope = (noun: 'teams' | 'players'): ReactNode =>
    canWiden ? (
      <ViewSwitch
        label="Whose proof"
        value={scope}
        onChange={setScope}
        options={[
          { key: 'team', label: noun === 'players' ? 'Your proof' : 'Your team’s proof' },
          { key: 'all', label: noun === 'players' ? 'Everyone’s' : 'Every team’s' },
        ]}
      />
    ) : null;

  return {
    acting,
    home,
    version,
    claims,
    claimFilter,
    setClaimFilter,
    claimIds: useCallback(
      (tiles: { id: number }[], doneIds: Set<number>) => (acting ? claimFilterIds(claimFilter, tiles, claims.claims, doneIds) : null),
      [acting, claimFilter, claims.claims],
    ),
    claimedBy: useMemo(() => (acting && !finished ? claims.byTile : null), [acting, finished, claims.byTile]),
    dialogFor,
    dialogTop,
    proofScope,
    /** The team whose proof the dialog reads; null for every team's. */
    proofTeamId: lensTeamId ?? (canWiden && scope === 'team' ? acting!.teamId : null),
    everyTeamsProof: canWiden && scope === 'all',
  };
}
