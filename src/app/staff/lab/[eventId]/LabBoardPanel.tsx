'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { ProofsToCheck } from '@/app/admin/events/[eventId]/EventNextStep';
import { StandingsPanel } from '@/app/admin/events/[eventId]/OverviewClient';
import BoardFilters from '@/components/BoardFilters';
import EventBoard from '@/components/EventBoard';
import Select from '@/components/Select';
import TileDetailModal from '@/components/TileDetailModal';
import { useTileWalk } from '@/hooks/useTileNav';
import { useDropProgress } from '@/hooks/useDropProgress';
import { scoreTeams } from '@/lib/boardScoring';
import { boardStaffActions } from '@/lib/boardStaffActions';
import { clanFetch } from '@/lib/clanFetch';
import { tileWithPartIds } from '@/lib/combo';
import { eventStage } from '@/lib/eventStage';
import { DEFAULT_TIER_BANDS } from '@/lib/tileFilter';
import type { Event, PlayerGain, Submission, Team, Tile } from '@/lib/types';
import { isPointsMode } from '@/lib/utils';

interface BoardCompletion {
  tileId: number;
  teamId: number;
  completedAt: string | null;
}

/**
 * The lab session's board, drawn the way the event admin pages draw it: the standings, the proofs
 * the system flagged, the real board, and the tile dialog with every credit's proof. All teams at
 * once manages any team's proofs (as the event home does); one team adds what the admin team board
 * has (mark done, file a credit by hand). Every write goes through the event's own routes at the lab
 * clan's address, so it is authorised by the writer's lab-clan staff seat (page.tsx). Read-only
 * support gets the same board with no actions.
 */
export default function LabBoardPanel({
  event,
  tiles,
  teams,
  completions,
  participants,
  canManage,
  changeKey,
  onChanged,
}: {
  event: Event;
  tiles: Tile[];
  teams: Team[];
  completions: BoardCompletion[];
  participants: { id: number; name: string; teamId: number | null }[];
  canManage: boolean;
  /** Changes when the session's credits do, so the proofs are fetched again. */
  changeKey: string;
  onChanged: () => Promise<void>;
}) {
  const [teamId, setTeamId] = useState<number | null>(null);
  const [selectedTileId, setSelectedTileId] = useState<number | null>(null);
  const tileWalk = useTileWalk(selectedTileId, tiles, setSelectedTileId);
  const [matchedTileIds, setMatchedTileIds] = useState<Set<number> | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [gains, setGains] = useState<Record<number, PlayerGain[]>>({});
  // One team on the board (the usual lab session) is that team's board, with its full controls.
  const team = teams.find((t) => t.id === teamId) ?? (teams.length === 1 ? teams[0] : null);

  const fetchSubmissions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/submissions`);
    if (res.ok) setSubmissions(await res.json());
  }, [event.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch when the session's credits move
    void fetchSubmissions();
  }, [fetchSubmissions, changeKey]);

  const teamPlayers = useMemo(() => (team ? participants.filter((p) => p.teamId === team.id) : []), [participants, team]);

  // One team's stat-tile progress per member, as the admin team board shows it.
  useEffect(() => {
    if (!team) return;
    let stale = false;
    void (async () => {
      const res = await clanFetch(`/api/events/${event.id}/gains?teamId=${team.id}`);
      if (!res.ok || stale) return;
      const data = (await res.json()) as {
        playerId: number;
        tileGains?: Record<number, number>;
        gains?: Record<string, number>;
        current?: Record<string, number>;
      }[];
      const map: Record<number, PlayerGain[]> = {};
      for (const tile of tiles) {
        if (!tile.trackedStat) continue;
        map[tile.id] = teamPlayers.flatMap((p) => {
          const row = data.find((d) => d.playerId === p.id);
          if (!row) return [];
          return [{
            playerId: p.id,
            playerName: p.name,
            gained: row.tileGains?.[tile.id] ?? row.gains?.[tile.trackedStat!] ?? 0,
            current: row.current?.[tile.trackedStat!] ?? 0,
          }];
        });
      }
      setGains(map);
    })();
    return () => {
      stale = true;
    };
  }, [event.id, team, tiles, teamPlayers, changeKey]);

  const refresh = useCallback(async () => {
    await Promise.all([fetchSubmissions(), onChanged()]);
  }, [fetchSubmissions, onChanged]);
  const actions = useMemo(() => boardStaffActions(event.id, refresh), [event.id, refresh]);

  const pointsMode = isPointsMode(event.scoringMode);
  const boardCompletions = useMemo(
    () => completions.map((c, i) => ({ id: i + 1, teamId: c.teamId, tileId: c.tileId, completedAt: c.completedAt ?? '' })),
    [completions],
  );
  const shownCompletions = useMemo(
    () => (team ? boardCompletions.filter((c) => c.teamId === team.id) : boardCompletions),
    [boardCompletions, team],
  );
  // One team's proofs only, as the admin team board fetches them: progress is counted per team.
  const teamSubmissions = useMemo(() => (team ? submissions.filter((s) => s.teamId === team.id) : submissions), [submissions, team]);
  const { dropProgress, perItemProgressMap } = useDropProgress(tiles, teamSubmissions, shownCompletions, team?.id);

  const standings = useMemo(() => {
    const scored = new Map(
      scoreTeams({ scoringMode: event.scoringMode, tiles, completions: boardCompletions, teams }).map((s) => [s.teamId, s]),
    );
    return teams
      .map((t) => ({
        team: t,
        score: scored.get(t.id)?.score ?? 0,
        bonus: scored.get(t.id)?.bonusScore ?? 0,
        tiles: boardCompletions.filter((c) => c.teamId === t.id).length,
      }))
      .sort((a, b) => b.score - a.score || a.team.name.localeCompare(b.team.name));
  }, [teams, boardCompletions, tiles, event.scoringMode]);

  const teamNameById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t.name])), [teams]);
  const selectedTile = tiles.find((t) => t.id === selectedTileId) ?? null;
  const selectedIds = tileWithPartIds(tiles, selectedTileId);
  const tileSubmissions = teamSubmissions.filter((s) => selectedIds.has(s.tileId));
  const completedBy = selectedTileId
    ? shownCompletions
        .filter((c) => c.tileId === selectedTileId)
        .map((c) => {
          const t = teams.find((x) => x.id === c.teamId);
          return { teamId: c.teamId, teamName: t?.name ?? 'Team', color: t?.color ?? '#888', completedAt: c.completedAt };
        })
    : [];
  const ended = eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap';

  return (
    <section className="space-y-4">
      <h2 className="flex items-center gap-2 font-semibold text-gold"><span className="h-5 w-1 bg-gold" />Board</h2>
      <p className="-mt-2 text-xs text-text-muted">
        {canManage
          ? 'Click a tile to see its proofs. With all teams shown you can correct or remove any credit; pick a team to also mark tiles done or file a credit by hand.'
          : 'Click a tile to see its proofs. You can look but not change anything here.'}
      </p>

      <StandingsPanel standings={standings} topScore={standings[0]?.score ?? 0} pointsMode={pointsMode} />

      {canManage && (
        <ProofsToCheck
          eventId={event.id}
          submissions={submissions}
          tiles={tiles}
          teamNameById={teamNameById}
          onChange={() => void refresh()}
        />
      )}

      <div className="min-w-0">
        {teams.length > 1 && (
          <Select
            value={teamId == null ? 'all' : String(teamId)}
            onChange={(v) => setTeamId(v === 'all' ? null : Number(v))}
            options={[{ value: 'all', label: 'All teams' }, ...teams.map((t) => ({ value: String(t.id), label: t.name }))]}
            ariaLabel="Whose board"
            className="mb-3 w-full sm:w-56"
          />
        )}
        <BoardFilters tiles={tiles} tierBands={DEFAULT_TIER_BANDS} pointsMode={pointsMode} onMatched={setMatchedTileIds} />
        <EventBoard
          format={event.format}
          tiles={tiles}
          boardSize={event.boardSize}
          boardCols={event.boardCols}
          completions={shownCompletions}
          teams={team ? [team] : teams}
          activeTeamId={team?.id}
          onTileClick={setSelectedTileId}
          dropProgress={team ? dropProgress : undefined}
          pointsMode={pointsMode}
          matchedTileIds={matchedTileIds}
          raceLayout="full"
        />
      </div>

      {selectedTile && (
        <TileDetailModal
          tile={selectedTile}
          submissions={tileSubmissions}
          completedBy={completedBy}
          ended={ended}
          // Filing and marking done need a team; correcting or removing a credit does not.
          canSubmit={canManage && !!team}
          canManage={canManage}
          canToggle={canManage && !!team}
          onSubmit={canManage && team ? actions.submit : undefined}
          onDelete={canManage ? actions.remove : undefined}
          onSetAmount={canManage ? actions.setAmount : undefined}
          onSetItem={canManage && team ? actions.setItem : undefined}
          onToggle={canManage && team ? (tileId) => actions.toggle(team.id, tileId) : undefined}
          onClose={() => setSelectedTileId(null)}
          nav={tileWalk}
          eventId={event.id}
          teamId={team?.id}
          teamNameById={team ? undefined : teamNameById}
          race={team && event.format === 'tilerace' ? { tiles, completions: shownCompletions, teams: [team], viewerTeamId: team.id, onOpenTile: (id: number) => setSelectedTileId(id) } : null}
          dropProgress={team ? dropProgress.get(selectedTile.id) : undefined}
          perItemProgress={team ? perItemProgressMap.get(selectedTile.id) : undefined}
          statProgress={team ? gains[selectedTile.id] : undefined}
          teamPlayers={team ? teamPlayers.map((p) => ({ id: p.id, name: p.name })) : undefined}
          pointsMode={pointsMode}
        />
      )}
    </section>
  );
}
