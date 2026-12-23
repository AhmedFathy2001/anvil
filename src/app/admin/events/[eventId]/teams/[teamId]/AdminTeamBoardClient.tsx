'use client';

import { eventStage } from '@/lib/eventStage';
import type { Event, Tile, Team, Completion, Submission, Player, PlayerGain } from '@/lib/types';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import EventBoard from '@/components/EventBoard';
import BoardFilters from '@/components/BoardFilters';
import TileDetailModal from '@/components/TileDetailModal';
import { useTileWalk } from '@/hooks/useTileNav';
import { useDropProgress } from '@/hooks/useDropProgress';
import { tileWithPartIds } from '@/lib/combo';
import { isPointsMode } from '@/lib/utils';
import { scoreTeam, type ModeBonus } from '@/lib/boardScoring';
import { tierBonusOnlyRules } from '@/lib/eventRules';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { clanFetch } from '@/lib/clanFetch';
import { boardStaffActions } from '@/lib/boardStaffActions';
import ClanLink from '@/components/ClanLink';

interface Props {
  event: Event;
  team: Team;
  tiles: Tile[];
  completions: Completion[];
  players: Player[];
  tierBands?: TierBand[];
  /** A game mode's points for this team (lib/gameModes/scores modeBonusFor), worked out on the server. */
  modeBonus?: ModeBonus | null;
}

export default function AdminTeamBoardClient({ event, team, tiles, completions: initialCompletions, players, tierBands = DEFAULT_TIER_BANDS, modeBonus = null }: Props) {
  const router = useRouter();
  const [completions, setCompletions] = useState(initialCompletions);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [selectedTileId, setSelectedTileId] = useState<number | null>(null);
  const tileWalk = useTileWalk(selectedTileId, tiles, setSelectedTileId);
  const [matchedTileIds, setMatchedTileIds] = useState<Set<number> | null>(null);
  const [gains, setGains] = useState<Record<number, PlayerGain[]>>({});

  // Memoized so fetchGains' identity is stable — otherwise a fresh array each render re-runs the
  // gains effect on every render → setGains → re-render loop (which also stole focus from modals).
  const teamPlayers = useMemo(() => players.filter((p) => p.teamId === team.id), [players, team.id]);

  const fetchSubmissions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/submissions?teamId=${team.id}`);
    if (res.ok) setSubmissions(await res.json());
  }, [event.id, team.id]);

  // Stat-tile (skill XP / boss KC) progress per tile → the modal's "Player Progress" panel. Mirrors
  // TeamBoardClient; without it the admin board's stat tiles read "No stat progress data available".
  const fetchGains = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/gains?teamId=${team.id}`);
    if (!res.ok) return;
    const data = await res.json();
    const gainsMap: Record<number, PlayerGain[]> = {};
    for (const tile of tiles) {
      if (!tile.trackedStat) continue;
      gainsMap[tile.id] = [];
      for (const p of teamPlayers) {
        const playerData = data.find((d: { playerId: number }) => d.playerId === p.id);
        if (playerData) {
          gainsMap[tile.id].push({
            playerId: p.id,
            playerName: p.name,
            gained: playerData.tileGains?.[tile.id] ?? playerData.gains?.[tile.trackedStat] ?? 0,
            current: playerData.current?.[tile.trackedStat] ?? 0,
          });
        }
      }
    }
    setGains(gainsMap);
  }, [event.id, team.id, tiles, teamPlayers]);

  const fetchCompletions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/completions`);
    if (res.ok) {
      const data = await res.json();
      setCompletions(data.filter((c: Completion) => c.teamId === team.id));
    }
  }, [event.id, team.id]);

  useEffect(() => { fetchSubmissions(); fetchGains(); }, [fetchSubmissions, fetchGains]);

  function handleTileClick(tileId: number) {
    setSelectedTileId(tileId);
  }

  // The staff writes (lib/boardStaffActions), shared with the tile lab's board.
  const actions = boardStaffActions(event.id, async () => {
    await fetchSubmissions();
    await fetchCompletions();
  });

  const { dropProgress, perItemProgressMap } = useDropProgress(tiles, submissions, completions, team.id);

  const pointsMode = isPointsMode(event.scoringMode);
  // Scored by lib/boardScoring, so what staff see here matches the public board and the payouts.
  const score = scoreTeam({ scoringMode: event.scoringMode, rules: tierBonusOnlyRules(event.rules), tiles, completions, teamId: team.id, tierBands, modeBonus });
  const completed = score.score;
  const total = score.total;

  const selectedTile = tiles.find((t) => t.id === selectedTileId);
  // A combo's proof is its parts' (lib/combo).
  const selectedTileIds = tileWithPartIds(tiles, selectedTileId);
  const selectedTileSubmissions = submissions.filter((s) => selectedTileIds.has(s.tileId));
  const selectedTileCompletedBy = selectedTileId
    ? completions
        .filter((c) => c.tileId === selectedTileId)
        .map((c) => ({ teamId: team.id, teamName: team.name, color: team.color, completedAt: c.completedAt }))
    : [];

  return (
    <div>
      <ClanLink
        href={`/admin/events/${event.id}`}
        className="inline-flex items-center gap-1 text-text-muted text-sm hover:text-gold transition-colors mb-4"
      >
        &larr; Back to event
      </ClanLink>
      <div className="flex items-center gap-3 mb-1">
        <div className="w-5 h-5 rounded-full" style={{ backgroundColor: team.color }} />
        <h1 className="text-2xl sm:text-3xl font-bold">{team.name}</h1>
        <span className="text-xs bg-gold/20 text-gold px-2 py-0.5 rounded-full font-medium">Admin</span>
      </div>
      <p className="text-text-muted text-sm mb-6">
        Click tiles to view details and manage · {completed}/{total} {pointsMode ? 'pts' : 'completed'}
      </p>

      <BoardFilters tiles={tiles} tierBands={tierBands} pointsMode={pointsMode} onMatched={setMatchedTileIds} />

      <EventBoard
        format={event.format}
        tiles={tiles}
        boardSize={event.boardSize}
        boardCols={event.boardCols}
        completions={completions}
        teams={[team]}
        activeTeamId={team.id}
        onTileClick={handleTileClick}
        dropProgress={dropProgress}
        pointsMode={pointsMode}
        matchedTileIds={matchedTileIds}
        raceLayout="full"
      />

      {/* Tile Detail Modal */}
      {selectedTile && (
        <TileDetailModal
          tile={selectedTile}
          submissions={selectedTileSubmissions}
          completedBy={selectedTileCompletedBy}
          ended={eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap'}
          canSubmit={true}
          canManage={true}
          canToggle={true}
          onSubmit={actions.submit}
          onDelete={actions.remove}
          onSetAmount={actions.setAmount}
          onSetItem={actions.setItem}
          onToggle={(tileId) => actions.toggle(team.id, tileId)}
          onMarked={async () => {
            await fetchSubmissions();
            await fetchCompletions();
          }}
          onClose={() => setSelectedTileId(null)}
          nav={tileWalk}
          eventId={event.id}
          teamId={team.id}
          // A tile race: the tile's place on this team's route, its easier options and its lifeline
          // (an admin can spend one for the team here, or give one back).
          race={event.format === 'tilerace' ? { tiles, completions, teams: [team], viewerTeamId: team.id, onOpenTile: (id: number) => setSelectedTileId(id) } : null}
          dropProgress={dropProgress.get(selectedTile.id)}
          perItemProgress={perItemProgressMap.get(selectedTile.id)}
          statProgress={gains[selectedTile.id]}
          teamPlayers={teamPlayers.map((p) => ({ id: p.id, name: p.name }))}
          pointsMode={pointsMode}
        />
      )}
    </div>
  );
}
