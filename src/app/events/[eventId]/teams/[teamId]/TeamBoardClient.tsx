'use client';

import { useTileNeighbours } from '@/hooks/useTileNav';
import { positionOrder } from '@/lib/tileNav';
import type { Event, Tile, Team, Completion, Submission, Player, PlayerGain } from '@/lib/types';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import EventBoard from '@/components/EventBoard';
import TileDetailModal from '@/components/TileDetailModal';
import { useDropProgress } from '@/hooks/useDropProgress';
import { tileWithPartIds } from '@/lib/combo';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { eventStage } from '@/lib/eventStage';
import { useRouter } from 'next/navigation';
import { ErrorBanner } from '@/components/BoardSkeleton';
import { isPointsMode } from '@/lib/utils';
import { scoreTeam } from '@/lib/boardScoring';
import { tierBonusOnlyRules } from '@/lib/eventRules';
import { computeMemberBreakdown, topMember, rollupByOwner } from '@/lib/memberBreakdown';
import MemberBreakdown from '@/components/MemberBreakdown';
import MvpHighlight from '@/components/MvpHighlight';
import PlayerContributions from '@/components/PlayerContributions';
import BoardFilters from '@/components/BoardFilters';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { clanFetch } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import StartingStatsLine, { useStartingStatsPoll } from '@/components/StartingStatsLine';
import type { StartingStatsStatus } from '@/lib/startingStatsRules';

interface Props {
  event: Event;
  team: Team;
  tiles: Tile[];
  completions: Completion[];
  players: Player[];
  /** Late joiners whose starting stats are being read, or were just taken (lib/startingStats). */
  startingStats?: Record<number, StartingStatsStatus>;
  tierBands?: TierBand[];
  /** Weekly activity streak (weeks) by player name (lib/activityStreaks), for the member list. */
  streaks?: Record<string, number>;
  /** Names with an active day this week (lib/activityStreaks), streak or not. */
  activeNow?: string[];
}

export default function TeamBoardClient({ event, team, tiles, completions, players, startingStats = {}, tierBands = DEFAULT_TIER_BANDS, streaks = {}, activeNow = [] }: Props) {
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [matchedTileIds, setMatchedTileIds] = useState<Set<number> | null>(null);
  const [gains, setGains] = useState<Record<number, PlayerGain[]>>({});
  // A combo's XP / KC parts (lib/combo): each member's gain per part, kept apart from the board's own
  // stat tiles so nothing that totals `gains` counts a part twice.
  const [partGains, setPartGains] = useState<Record<number, { playerId: number; gained: number }[]>>({});
  const [selectedTileId, setSelectedTileId] = useState<number | null>(null);
  // Left / Right in the tile dialog walk the board the tile was opened from (hooks/useTileNav).
  const navFallback = useMemo(() => positionOrder(tiles), [tiles]);
  const tileNav = useTileNeighbours(selectedTileId, navFallback);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [breakdownOpen, setBreakdownOpen] = useState(true);
  // Which member's contributions the side panel shows. Auto-selected to the top contributor once the
  // breakdown loads (see effect below); null until then / after you close the panel.
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);

  const teamPlayers = useMemo(() => players.filter((p) => p.teamId === team.id), [players, team.id]);

  const fetchSubmissions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/submissions?teamId=${team.id}`);
    if (res.ok) setSubmissions(await res.json());
  }, [event.id, team.id]);

  const fetchGains = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/gains?teamId=${team.id}`);
    if (res.ok) {
      const data = await res.json();
      const gainsMap: Record<number, PlayerGain[]> = {};
      for (const tile of tiles) {
        if (tile.trackedStat) {
          gainsMap[tile.id] = [];
          for (const p of teamPlayers) {
            const playerData = data.find((d: { playerId: number }) => d.playerId === p.id);
            if (playerData) {
              const gained = playerData.tileGains?.[tile.id] ?? playerData.gains?.[tile.trackedStat] ?? 0;
              const current = playerData.current?.[tile.trackedStat] ?? 0;
              gainsMap[tile.id].push({
                playerId: p.id,
                playerName: p.name,
                gained,
                current,
              });
            }
          }
        }
      }
      setGains(gainsMap);
      const partMap: Record<number, { playerId: number; gained: number }[]> = {};
      for (const part of tiles.flatMap((t) => t.parts ?? [])) {
        if (!part.trackedStat) continue;
        partMap[part.id] = teamPlayers.flatMap((p) => {
          const d = data.find((x: { playerId: number }) => x.playerId === p.id);
          return d ? [{ playerId: p.id, gained: d.tileGains?.[part.id] ?? d.gains?.[part.trackedStat!] ?? 0 }] : [];
        });
      }
      setPartGains(partMap);
    }
  }, [event.id, team.id, tiles, teamPlayers]);

  useEffect(() => {
    setFetchError(null);
    Promise.all([fetchSubmissions(), fetchGains()])
      .then(() => setLoading(false))
      .catch((err) => {
        setFetchError(err instanceof Error ? err.message : 'Failed to load board data');
        setLoading(false);
      });
  }, [fetchSubmissions, fetchGains]);

  // Live without hammering: the board pulse (completions, submissions…) pulls everything, the stats
  // pulse (a KC/XP reading landed) only the progress numbers. Both 304 while nothing moved, and
  // poll only while this tab is the one being looked at (lib hooks/useLiveRefresh).
  const router = useRouter();
  // A late joiner still waiting on their starting stats: refresh lightly until they land.
  const startingStatsPoll = useStartingStatsPoll(
    Object.values(startingStats).some((s) => s.state === 'pending'),
    () => router.refresh(),
  );
  const onBoardChange = useCallback(() => {
    router.refresh();
    fetchSubmissions();
    fetchGains();
  }, [router, fetchSubmissions, fetchGains]);
  // A finished event can't change: no polling at all (same rule as the scoreboard).
  const finished = eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap';
  useLiveRefresh({ url: `/api/events/${event.id}/pulse`, onChange: onBoardChange, enabled: !finished });
  useLiveRefresh({ url: `/api/events/${event.id}/pulse?part=stats`, onChange: fetchGains, enabled: !finished });

  const pointsMode = isPointsMode(event.scoringMode);
  // Scored by lib/boardScoring, shared with the scoreboard — this screen also used to ignore a
  // frozen awardedPoints and re-price completions off the tile's live weight.
  const score = useMemo(
    () => scoreTeam({ scoringMode: event.scoringMode, rules: tierBonusOnlyRules(event.rules), tiles, completions, teamId: team.id, tierBands }),
    [event.scoringMode, event.rules, tiles, completions, team.id, tierBands],
  );
  const completed = score.score;
  const total = score.total;
  const tilesLeft = Math.max(0, total - score.boardScore);
  const percentage = score.pct;

  const partStatOf = useCallback((id: number) => partGains[id], [partGains]);
  const { dropProgress, perItemProgressMap } = useDropProgress(tiles, submissions, completions, team.id, partStatOf);

  // KC/XP tiles show the team's count on the board itself, exactly as My Team does.
  const statProgress = new Map<number, { current: number; goal: number; statType?: string }>();
  for (const tile of tiles) {
    if (tile.trackedStat && tile.statGoal) {
      const totalGained = (gains[tile.id] || []).reduce((sum, p) => sum + p.gained, 0);
      statProgress.set(tile.id, { current: totalGained, goal: tile.statGoal, statType: tile.statType || undefined });
    }
  }

  // Multi-account 'per-person' events roll a person's accounts into one contributor (MVP + breakdown).
  const perPersonMode = event.accountSlotMode === 'per-person';
  const ownerByPlayerId = useMemo(
    () => new Map(teamPlayers.map((p) => [p.id, p.ownerUserId ?? null] as const)),
    [teamPlayers],
  );

  const memberBreakdown = useMemo(() => {
    const bd = computeMemberBreakdown({
      teamId: team.id,
      scoringMode: event.scoringMode,
      players: teamPlayers,
      tiles,
      completions,
      submissions,
      statGains: gains,
    });
    return perPersonMode ? rollupByOwner(bd, ownerByPlayerId) : bd;
  }, [team.id, event.scoringMode, teamPlayers, tiles, completions, submissions, gains, perPersonMode, ownerByPlayerId]);

  // Auto-open the first person on the breakdown (top contributor) so their details show by default.
  // Runs once when the breakdown first has members; after that, closing the panel stays closed.
  const didAutoSelectMember = useRef(false);
  useEffect(() => {
    if (!didAutoSelectMember.current && memberBreakdown.length > 0) {
      didAutoSelectMember.current = true;
      setSelectedMemberId((cur) => cur ?? memberBreakdown[0].playerId);
    }
  }, [memberBreakdown]);

  // Team MVP (overall) + MVP of the day (top contributor over tiles completed in the last 24h).
  const teamMvp = topMember(memberBreakdown);
  const teamMvpTodayRaw = useMemo(() => {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const bd = computeMemberBreakdown({
      teamId: team.id,
      scoringMode: event.scoringMode,
      players: teamPlayers,
      tiles,
      completions: completions.filter((c) => c.completedAt >= dayAgo),
      submissions,
      statGains: gains,
    });
    return topMember(perPersonMode ? rollupByOwner(bd, ownerByPlayerId) : bd);
  }, [team.id, event.scoringMode, teamPlayers, tiles, completions, submissions, gains, perPersonMode, ownerByPlayerId]);
  const teamMvpToday =
    teamMvpTodayRaw &&
    teamMvp &&
    teamMvpTodayRaw.playerId === teamMvp.playerId &&
    teamMvpTodayRaw.points === teamMvp.points &&
    teamMvpTodayRaw.tasks === teamMvp.tasks
      ? null
      : teamMvpTodayRaw;

  const selectedMember = selectedMemberId != null ? teamPlayers.find((p) => p.id === selectedMemberId) ?? null : null;
  const selectedMemberSubmissions =
    selectedMemberId != null ? submissions.filter((s) => s.creditPlayerId === selectedMemberId) : [];
  // Skill/boss (hiscores-tracked) contributions for the panel — pulled from the breakdown.
  const selectedMemberStatContributions =
    selectedMemberId != null
      ? (memberBreakdown.find((m) => m.playerId === selectedMemberId)?.contributions ?? []).filter(
          (c) => c.statType != null,
        )
      : [];
  // Their open tiles' estimated points (points mode only — the breakdown leaves them 0 otherwise).
  const selectedMemberEst = new Map(
    (memberBreakdown.find((m) => m.playerId === selectedMemberId)?.contributions ?? [])
      .filter((c) => c.estPoints > 0)
      .map((c) => [c.tileId, c.estPoints] as const),
  );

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
      <ClanLink href={`/events/${event.id}`} className="inline-flex items-center gap-1 text-text-muted text-sm hover:text-gold transition-colors mb-4">
        &larr; Back to scoreboard
      </ClanLink>

      <div className="flex flex-wrap items-center gap-3 mb-1">
        <div
          className="w-5 h-5 rounded-full ring-2 ring-offset-2 ring-offset-background ring-current"
          style={{ backgroundColor: team.color, color: team.color }}
        />
        <h1 className="text-2xl sm:text-3xl font-bold">{team.name}</h1>
      </div>
      <p className="text-text-muted text-sm mb-2">{event.name}</p>

      {fetchError && (
        <ErrorBanner
          message={fetchError}
          onRetry={() => {
            setLoading(true);
            setFetchError(null);
            Promise.all([fetchSubmissions(), fetchGains()])
              .then(() => setLoading(false))
              .catch((err) => {
                setFetchError(err instanceof Error ? err.message : 'Failed to load board data');
                setLoading(false);
              });
          }}
        />
      )}


      {/* Desktop: team summary beside the board (mirrors the event page); stacks on mobile so the
          board leads. items-start keeps the shorter summary column pinned to the top. */}
      {(teamMvpToday || teamMvp) && (
        <div className={`mb-6 grid gap-3 ${teamMvpToday && teamMvp ? 'sm:grid-cols-2' : ''}`}>
          {teamMvpToday && (
            <MvpHighlight label="Team MVP of the day" emoji="🔥" name={teamMvpToday.name} points={teamMvpToday.points} tasks={teamMvpToday.tasks} pointsMode={pointsMode} />
          )}
          {teamMvp && (
            <MvpHighlight label="Team MVP" emoji="🏆" name={teamMvp.name} points={teamMvp.points} tasks={teamMvp.tasks} pointsMode={pointsMode} />
          )}
        </div>
      )}

      <div className="grid gap-6 lg:gap-8 items-start lg:grid-cols-[minmax(0,20rem)_1fr]">
        {/* Summary column — pinned beside the board with its own scroll, so a long member list
            never sends you up and down past the whole board to reach it. */}
        <div className="space-y-5 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:pr-1">
          {/* Progress */}
          <div>
            <div className="flex justify-between text-sm mb-1">
              <span className="text-text-muted">{completed}/{total} {pointsMode ? 'pts' : 'completed'}</span>
              <span className="font-medium" style={{ color: team.color }}>{percentage}%</span>
            </div>
            <div className="w-full bg-brown-dark rounded-full h-2.5 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{
                  width: `${percentage}%`,
                  background: `linear-gradient(90deg, ${team.color}cc, ${team.color})`,
                }}
              />
            </div>
            <p className="text-xs text-text-muted mt-1">{tilesLeft} {pointsMode ? 'pts ' : ''}remaining</p>
          </div>

          {/* Member breakdown — collapsible: points (points mode) / tasks each member contributed */}
          {teamPlayers.length > 0 && (
            <div className="border border-card-border rounded-xl bg-card-bg overflow-hidden">
              <button
                type="button"
                onClick={() => setBreakdownOpen((v) => !v)}
                aria-expanded={breakdownOpen}
                className="w-full flex items-center gap-2 px-4 py-3 text-left"
              >
                <span className={`text-text-muted text-xs transition-transform ${breakdownOpen ? 'rotate-90' : ''}`} aria-hidden>
                  &#9656;
                </span>
                <span className="text-sm font-semibold">Member breakdown</span>
                <span className="text-xs text-text-muted ml-auto">{pointsMode ? 'points, tasks' : 'tasks'}</span>
              </button>
              {breakdownOpen && (
                // Capped with its own scroll: a 30-member team would otherwise push the roster
                // below it off the bottom of the (already scrolling) column.
                <div className="px-4 pb-3 border-t border-card-border max-h-[55vh] overflow-y-auto">
                  <MemberBreakdown
                    members={memberBreakdown}
                    pointsMode={pointsMode}
                    teamScore={completed}
                    selectedPlayerId={selectedMemberId}
                    onSelect={setSelectedMemberId}
                    streaks={streaks}
                  />
                </div>
              )}
            </div>
          )}

          {selectedMember && (
            <aside className="min-w-0 border border-card-border rounded-xl bg-card-bg px-4 py-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">{selectedMember.name}</span>
                <button
                  type="button"
                  onClick={() => setSelectedMemberId(null)}
                  className="text-text-muted hover:text-foreground text-xl leading-none w-7 h-7 flex items-center justify-center -mr-1"
                  aria-label="Close member detail"
                >
                  ×
                </button>
              </div>
              {/* Own scroll region, capped, so a long list never pushes the roster out of reach. */}
              <div className="max-h-[50vh] overflow-y-auto pr-1">
                <PlayerContributions
                  submissions={selectedMemberSubmissions}
                  tiles={tiles}
                  playerName={selectedMember.name}
                  statContributions={selectedMemberStatContributions}
                  estByTile={selectedMemberEst}
                />
              </div>
            </aside>
          )}

          {/* Team Roster */}
          {teamPlayers.length > 0 && (
            <div>
              <h2 className="text-lg font-bold mb-3 flex items-center gap-2">
                <span className="w-1 h-5 rounded-full" style={{ backgroundColor: team.color }} />
                Team Roster
                {(() => {
                  const live = teamPlayers.filter((p) => !p.frozenAt);
                  const n = live.filter((p) => activeNow.includes(p.name)).length;
                  return live.length > 0 ? (
                    <span className="text-xs font-normal text-text-muted">{n} of {live.length} active this week</span>
                  ) : null;
                })()}
              </h2>
              <div className="flex flex-wrap gap-2">
                {teamPlayers.map((player) => (
                  <span
                    key={player.id}
                    className={`text-sm px-3 py-1.5 rounded-lg border border-card-border inline-flex items-center gap-1.5 ${player.frozenAt ? 'bg-card-bg/50 text-text-muted' : 'bg-card-bg'}`}
                  >
                    <span className={player.frozenAt ? 'line-through' : ''}>{player.name}</span>
                    {!player.frozenAt && activeNow.includes(player.name) && (
                      <span aria-label="Active this week" title="Active this week" className="h-1.5 w-1.5 rounded-full bg-accent-green-light" />
                    )}
                    {player.frozenAt && (
                      <span
                        className="text-[10px] text-amber-300/90 border border-amber-300/30 rounded px-1 py-px"
                        title="Subbed out — no longer active on this team"
                      >
                        Subbed out
                      </span>
                    )}
                    <StartingStatsLine status={startingStats[player.id]} lapsed={startingStatsPoll.lapsed} />
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Board column: always the full width. The picked member's detail sits in the summary
            column under the breakdown it was picked from, so opening it never squeezes the tiles. */}
        <div className="min-w-0">
          <div className="min-w-0">
            <BoardFilters tiles={tiles} tierBands={tierBands} pointsMode={pointsMode} onMatched={setMatchedTileIds} />
            <EventBoard
              format={event.format}
              tiles={tiles}
              boardSize={event.boardSize}
              boardCols={event.boardCols}
              completions={completions}
              teams={[team]}
              activeTeamId={team.id}
              onTileClick={(tileId) => setSelectedTileId(tileId)}
              dropProgress={dropProgress}
              statProgress={statProgress}
              pointsMode={pointsMode}
              matchedTileIds={matchedTileIds}
            />
          </div>
        </div>
      </div>

      {/* View-only Tile Detail Modal */}
      {selectedTile && (
        <TileDetailModal
          tile={selectedTile}
          race={event.format === 'tilerace' ? { tiles: tiles, completions: completions, teams: [team], viewerTeamId: team.id, onOpenTile: (id: number) => setSelectedTileId(id) } : null}
          submissions={selectedTileSubmissions}
          completedBy={selectedTileCompletedBy}
          ended={eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap'}
          canSubmit={false}
          canManage={false}
          canToggle={false}
          onClose={() => setSelectedTileId(null)}
          nav={{
            onPrev: tileNav.prev != null ? () => setSelectedTileId(tileNav.prev!) : undefined,
            onNext: tileNav.next != null ? () => setSelectedTileId(tileNav.next!) : undefined,
          }}
          eventId={event.id}
          teamId={team.id}
          dropProgress={dropProgress.get(selectedTile.id)}
          perItemProgress={perItemProgressMap.get(selectedTile.id)}
          statProgress={gains[selectedTile.id]}
          pointsMode={pointsMode}
        />
      )}
    </div>
  );
}
