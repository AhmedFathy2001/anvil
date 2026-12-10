'use client';

import { useTileNeighbours } from '@/hooks/useTileNav';
import { positionOrder } from '@/lib/tileNav';
import type { Event, Tile, Team, Completion, Submission, Player, PlayerGain } from '@/lib/types';
import type { ReactNode } from 'react';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import EventBoard from '@/components/EventBoard';
import TileDetailModal from '@/components/TileDetailModal';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { useUrlTile } from '@/hooks/useUrlTile';
import { eventStage } from '@/lib/eventStage';
import PlayerContributions from '@/components/PlayerContributions';
import LocalTime from '@/components/LocalTime';
import { useCountdown, useRefreshCountdown } from '@/hooks/useCountdown';
import { useDropProgress } from '@/hooks/useDropProgress';
import { tileWithPartIds } from '@/lib/combo';
import { ErrorBanner } from '@/components/BoardSkeleton';
import { isPointsMode } from '@/lib/utils';
import { scoreTeam, tierBonusStatus, tierBonusText } from '@/lib/boardScoring';
import { tierBonusOnlyRules } from '@/lib/eventRules';
import Input from '@/components/Input';
import { computeMemberBreakdown, topMember, rollupByOwner } from '@/lib/memberBreakdown';
import MvpHighlight from '@/components/MvpHighlight';
import MemberBreakdown from '@/components/MemberBreakdown';
import BoardFilters from '@/components/BoardFilters';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { clanFetch } from '@/lib/clanFetch';
import { useRouter } from 'next/navigation';
import StartingStatsLine, { useStartingStatsPoll } from '@/components/StartingStatsLine';
import type { StartingStatsStatus } from '@/lib/startingStatsRules';
import { claimFilterIds, TeamPlanPanel, TileClaimSection, useTeamClaims, type ClaimFilter } from './TeamClaims';
import { completionMarkers } from '@/lib/tileClaimsView';
import { prefetchTileDialog } from '@/lib/tileData';

interface Props {
  event: Event;
  team: Team;
  tiles: Tile[];
  completions: Completion[];
  players: Player[];
  /** Late joiners whose starting stats are being read, or were just taken (lib/startingStats). */
  startingStats?: Record<number, StartingStatsStatus>;
  // Resolved from the Discord session: is this user the captain, and do they have a
  // player row on the team (a captain is usually also a player).
  isCaptain: boolean;
  myPlayerId: number | null;
  myPlayerName: string | null;
  tierBands?: TierBand[];
  /**
   * The host hasn't unveiled the board yet. The team hub is a PLAYER surface — a captain is a
   * player with extra buttons, not staff — so the tiles never even reach this component; this only
   * says why the board is missing.
   */
  boardHidden?: boolean;
  /**
   * The manager's blocks (war-room banner, the manage card) — rendered here rather than above the
   * page so the team leads with what it IS. A captain arriving at their own team page was reading
   * two control panels before they got to the team's name.
   */
  tools?: ReactNode;
}

export default function MyTeamClient({
  event,
  team: initialTeam,
  tiles,
  completions: initialCompletions,
  players,
  startingStats = {},
  isCaptain,
  myPlayerId,
  myPlayerName,
  tierBands = DEFAULT_TIER_BANDS,
  boardHidden = false,
  tools = null,
}: Props) {
  const [team, setTeam] = useState(initialTeam);
  const [completions, setCompletions] = useState(initialCompletions);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [gains, setGains] = useState<Record<number, PlayerGain[]>>({});
  // A combo's XP / KC parts (lib/combo): each member's gain per part, kept apart from the board's own
  // stat tiles so nothing that totals `gains` counts a part twice.
  const [partGains, setPartGains] = useState<Record<number, { playerId: number; gained: number }[]>>({});
  // The open tile lives in the URL (?tile=ID), same as the event page: deep link, Back closes.
  const [selectedTileId, setSelectedTileId] = useUrlTile((id) => tiles.some((t) => t.id === id));
  // Left / Right in the tile dialog walk the board the tile was opened from (hooks/useTileNav).
  const navFallback = useMemo(() => positionOrder(tiles), [tiles]);
  const tileNav = useTileNeighbours(selectedTileId, navFallback);
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(initialTeam.name);
  const [newColor, setNewColor] = useState(initialTeam.color);
  const [nameError, setNameError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastFetch, setLastFetch] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Board filters (search + category + tier) report their matched set here; null = no filter.
  const [matchedTileIds, setMatchedTileIds] = useState<Set<number> | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(true);
  // Which member's contributions the side panel shows. Auto-selected to the top contributor once
  // the breakdown loads (see effect below); null until then / after you close the panel.
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);

  const teamPlayers = useMemo(() => players.filter((p) => p.teamId === team.id), [players, team.id]);
  // A teammate added after the start whose starting stats are still being read: refresh lightly
  // until they land. Status only here — retrying is the host's.
  const router = useRouter();
  const startingStatsPoll = useStartingStatsPoll(
    Object.values(startingStats).some((s) => s.state === 'pending'),
    () => router.refresh(),
  );
  // Team-private planning: who is going for which tile. Not loaded while the board is sealed.
  const claims = useTeamClaims(team.id, !boardHidden && tiles.length > 0);
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>('all');
  const completedTileIds = useMemo(() => new Set(completions.map((c) => c.tileId)), [completions]);
  // The planning filter narrows the board on top of whatever search/category/tier filter is set.
  const boardMatched = useMemo(() => {
    const byClaim = claimFilterIds(claimFilter, tiles, claims.claims, completedTileIds);
    if (!byClaim) return matchedTileIds;
    if (!matchedTileIds) return byClaim;
    return new Set([...byClaim].filter((id) => matchedTileIds.has(id)));
  }, [claimFilter, tiles, claims.claims, completedTileIds, matchedTileIds]);
  const eventStarted = !event.startDate || new Date(event.startDate) <= new Date();
  // Captains may rebrand before start whenever no draft is actively assembling the roster. This
  // includes pre-assigned teams, whose draft status intentionally remains "none".
  const canEditName =
    isCaptain && !eventStarted && event.draftStatus !== 'active' && event.draftStatus !== 'paused';

  const eventCountdown = useCountdown(!eventStarted ? event.startDate : null);
  const { countdown, setNextRefresh } = useRefreshCountdown();

  async function refreshStats() {
    setRefreshing(true);
    try {
      // Captains-only: refresh the whole team (the button is gated to captains).
      const body = { teamId: team.id };
      const res = await clanFetch(`/api/events/${event.id}/refresh-stats`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) {
        setLastFetch(data.lastFetch);
        await fetchGains();
      } else if (res.status === 429 && data.nextRefresh) {
        setNextRefresh(new Date(data.nextRefresh));
      }
    } finally {
      setRefreshing(false);
    }
  }

  const fetchSubmissions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/submissions?teamId=${team.id}`);
    if (res.ok) setSubmissions(await res.json());
  }, [event.id, team.id]);

  const fetchCompletions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/completions`);
    if (res.ok) {
      const data = await res.json();
      setCompletions(data.filter((c: Completion) => c.teamId === team.id));
    }
  }, [event.id, team.id]);

  const fetchGains = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/gains?teamId=${team.id}`);
    if (res.ok) {
      const data = await res.json();
      const gainsMap: Record<number, PlayerGain[]> = {};
      let latestFetch: string | null = null;
      for (const tile of tiles) {
        if (tile.trackedStat) {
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
              if (playerData.lastFetch && (!latestFetch || playerData.lastFetch > latestFetch)) {
                latestFetch = playerData.lastFetch;
              }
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
      if (latestFetch) setLastFetch(latestFetch);
    }
  }, [event.id, team.id, tiles, teamPlayers]);

  useEffect(() => {
    async function loadData() {
      setFetchError(null);
      try {
        await Promise.all([fetchSubmissions(), fetchGains()]);
        setLoading(false);
      } catch {
        setFetchError('Failed to load data. Please refresh.');
        setLoading(false);
      }
    }
    loadData();
  }, [fetchSubmissions, fetchGains]);

  // Live without hammering: the board pulse (completions, submissions…) refetches the board's data,
  // the stats pulse (a KC/XP reading landed) only the progress numbers. Both 304 while nothing moved,
  // and poll only while this tab is the one being looked at (hooks/useLiveRefresh).
  const onBoardChange = useCallback(() => {
    fetchSubmissions();
    fetchCompletions();
    fetchGains();
  }, [fetchSubmissions, fetchCompletions, fetchGains]);
  // A finished event can't change: no polling at all (same rule as the scoreboard).
  const finished = eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap';
  useLiveRefresh({ url: `/api/events/${event.id}/pulse`, onChange: onBoardChange, enabled: !finished });
  useLiveRefresh({ url: `/api/events/${event.id}/pulse?part=stats`, onChange: fetchGains, enabled: !finished });

  function handleTileClick(tileId: number) {
    const tile = tiles.find((t) => t.id === tileId);
    if (!tile) return;
    // Always open the detail modal: captains toggle / manage from inside it (with the tile
    // overview, submissions and screenshots visible), members view read-only. Non-drop tiles
    // used to blind-toggle for captains and do nothing for members — both hid the overview.
    setSelectedTileId(tileId);
  }

  async function handleSubmit(data: { tileId: number; teamId: number; amount: number; imageUrl: string; note: string; creditPlayerId: number | null; durationSeconds?: number; itemId?: number }) {
    const res = await clanFetch(`/api/events/${event.id}/submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Submission failed');
    }
    await fetchSubmissions();
    await fetchCompletions();
  }

  // Correcting a credit's amount in place: a clan admin sets any amount, a captain or team staff may
  // only lower one (the route decides).
  async function handleSetAmount(submissionId: number, amount: number) {
    const res = await clanFetch(`/api/events/${event.id}/submissions?submissionId=${submissionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set-amount', amount }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Could not change that amount.');
    }
    await fetchSubmissions();
    await fetchCompletions();
  }

  async function handleDeleteSubmission(submissionId: number, reason: string) {
    const res = await clanFetch(
      `/api/events/${event.id}/submissions?submissionId=${submissionId}&reason=${encodeURIComponent(reason)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Could not remove that proof.');
    }
    await fetchSubmissions();
    await fetchCompletions();
  }

  async function handleToggle(tileId: number) {
    const res = await clanFetch(`/api/events/${event.id}/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: team.id, tileId }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'That didn’t save.');
    }
    await fetchCompletions();
  }

  const colorSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function saveTeamColorDirect(color: string) {
    setTeam((t) => ({ ...t, color }));
    // Native pickers fire change continuously while dragging — debounce to one save.
    if (colorSaveTimer.current) clearTimeout(colorSaveTimer.current);
    colorSaveTimer.current = setTimeout(async () => {
      const res = await clanFetch(`/api/events/${event.id}/teams`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId: team.id, color }),
      });
      if (res.ok) {
        const updated = await res.json();
        setTeam((t) => ({ ...t, color: updated.color }));
      }
    }, 700);
  }

  async function saveTeamName() {
    if (!newName.trim() || (newName === team.name && newColor === team.color)) {
      setEditingName(false);
      return;
    }
    setSavingName(true);
    setNameError(null);
    const res = await clanFetch(`/api/events/${event.id}/teams`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: team.id, name: newName.trim(), color: newColor }),
    });
    if (res.ok) {
      const updated = await res.json();
      setTeam({ ...team, name: updated.name, color: updated.color });
      setEditingName(false);
    } else {
      const data = await res.json().catch(() => ({}));
      setNameError(data.error || 'Could not save.');
    }
    setSavingName(false);
  }

  const partStatOf = useCallback((id: number) => partGains[id], [partGains]);
  const { dropProgress, perItemProgressMap } = useDropProgress(tiles, submissions, completions, team.id, partStatOf);

  const statProgress = new Map<number, { current: number; goal: number; statType?: string }>();
  for (const tile of tiles) {
    if (tile.trackedStat && tile.statGoal) {
      const tileGains = gains[tile.id] || [];
      const totalGained = tileGains.reduce((sum, p) => sum + p.gained, 0);
      statProgress.set(tile.id, { current: totalGained, goal: tile.statGoal, statType: tile.statType || undefined });
    }
  }

  const pointsMode = isPointsMode(event.scoringMode);
  // One shared scorer (lib/boardScoring) across every surface, so My Team can't quietly disagree
  // with the scoreboard about what this team has.
  const score = useMemo(
    () => scoreTeam({ scoringMode: event.scoringMode, rules: tierBonusOnlyRules(event.rules), tiles, completions, teamId: team.id, tierBands }),
    [event.scoringMode, event.rules, tiles, completions, team.id, tierBands],
  );
  const completed = score.score;
  const tierLines = useMemo(
    () => tierBonusStatus({ scoringMode: event.scoringMode, rules: tierBonusOnlyRules(event.rules), tiles, completions, teamId: team.id, tierBands }),
    [event.scoringMode, event.rules, tiles, completions, team.id, tierBands],
  );
  const total = score.total;
  const percentage = score.pct;

  const selectedTile = tiles.find((t) => t.id === selectedTileId);
  // A combo's proof is its parts' (lib/combo).
  const selectedTileIds = tileWithPartIds(tiles, selectedTileId);
  const selectedTileSubmissions = submissions.filter((s) => selectedTileIds.has(s.tileId));
  const selectedCompletion = selectedTileId == null
    ? undefined
    : completions.find((c) => c.tileId === selectedTileId);
  const selectedTileCompleters = completionMarkers({
    completion: selectedCompletion,
    submissions: selectedTileSubmissions,
    players: teamPlayers,
    myPlayerId,
  });
  const selectedTileCompletedBy = selectedTileId
    ? completions.filter((c) => c.tileId === selectedTileId).map((c) => ({ teamId: team.id, teamName: team.name, color: team.color, completedAt: c.completedAt }))
    : [];
  const selectedMember = teamPlayers.find((p) => p.id === selectedMemberId) ?? null;
  const selectedMemberSubmissions = selectedMemberId
    ? submissions.filter((s) => s.creditPlayerId === selectedMemberId)
    : [];

  // Multi-account 'per-person' events roll a person's several accounts into ONE contributor for the
  // breakdown + MVP. No-op for per-account and every maxAccounts=1 event (owners are all distinct).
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
  // Hide the day card while it just mirrors the overall MVP (early on everything was completed
  // recently); it reappears once they diverge.
  const teamMvpToday =
    teamMvpTodayRaw &&
    teamMvp &&
    teamMvpTodayRaw.playerId === teamMvp.playerId &&
    teamMvpTodayRaw.points === teamMvp.points &&
    teamMvpTodayRaw.tasks === teamMvp.tasks
      ? null
      : teamMvpTodayRaw;

  // The selected member's skill/boss (hiscores-tracked) contributions, pulled from the breakdown so
  // the side panel shows their XP / KC gains alongside their submission-based work.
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

  return (
    <div>
      <div className="flex items-center gap-3 mb-1 flex-wrap">
        {editingName ? (
          <label className="relative w-5 h-5 rounded-full ring-2 ring-offset-2 ring-offset-background cursor-pointer" style={{ backgroundColor: newColor }} title="Pick team color">
            <input
              type="color"
              value={newColor}
              onChange={(e) => setNewColor(e.target.value)}
              className="absolute inset-0 opacity-0 cursor-pointer"
            />
          </label>
        ) : canEditName ? (
          <label
            className="relative w-5 h-5 rounded-full ring-2 ring-offset-2 ring-offset-background cursor-pointer hover:ring-gold/70 transition-shadow"
            style={{ backgroundColor: team.color }}
            title="Click to change team color"
          >
            <input
              type="color"
              defaultValue={team.color}
              onChange={(e) => saveTeamColorDirect(e.target.value)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </label>
        ) : (
          <div className="w-5 h-5 rounded-full ring-2 ring-offset-2 ring-offset-background" style={{ backgroundColor: team.color }} />
        )}
        {editingName ? (
          <div className="flex items-center gap-2">
            <Input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="text-xl font-bold bg-brown-dark border border-card-border rounded px-2 py-0.5"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveTeamName();
                if (e.key === 'Escape') { setEditingName(false); setNewName(team.name); setNewColor(team.color); setNameError(null); }
              }}
            />
            <button onClick={saveTeamName} disabled={savingName} className="text-sm text-accent-green-light hover:text-accent-green transition-colors px-3 py-2 rounded-md hover:bg-accent-green/10">
              {savingName ? '...' : 'Save'}
            </button>
            <button onClick={() => { setEditingName(false); setNewName(team.name); setNewColor(team.color); setNameError(null); }} className="text-sm text-text-muted hover:text-foreground transition-colors px-3 py-2 rounded-md hover:bg-brown-light">
              Cancel
            </button>
            {nameError && <span className="text-xs text-red-400">{nameError}</span>}
          </div>
        ) : (
          <h1
            className={`text-2xl sm:text-3xl font-bold ${canEditName ? 'cursor-pointer hover:text-gold' : ''} transition-colors`}
            onClick={() => canEditName && setEditingName(true)}
            title={canEditName ? 'Click to edit team name & color' : undefined}
          >
            {team.name}
          </h1>
        )}
        {isCaptain && <span className="text-xs bg-accent-green/20 text-accent-green-light px-2 py-0.5 rounded-full font-medium">Captain</span>}
        {myPlayerName && <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-full font-medium">{myPlayerName}</span>}
      </div>
      <p className="text-text-muted text-sm mb-2">
        {event.name}
        {/* A finished event takes nothing more: no marking, no proof (the server refuses both). */}
        {!boardHidden && (finished ? '. The event has ended. Tap a tile to see how it went.' : isCaptain ? '. Tap a tile to mark it or add proof.' : '. Tap a tile to see how it counts and add proof.')}
        {/* "Where did my screenshot go?" — the member panel already lists a player's own proof; this
            opens it on them without having to know you can click your own name in the roster. */}
        {!boardHidden && myPlayerId != null && (
          <>
            {' '}
            <button type="button" onClick={() => setSelectedMemberId(myPlayerId)} className="text-gold hover:underline">
              Your proofs
            </button>
          </>
        )}
      </p>

      {eventCountdown && (
        <div className="mb-4 rounded-xl border border-gold/30 bg-gradient-to-b from-gold/15 to-transparent p-4 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <p className="text-xs uppercase tracking-wide text-text-muted">Event starts in</p>
            <p className="text-2xl font-extrabold text-gold tabular-nums leading-tight">{eventCountdown}</p>
            {event.startDate && (
              <p className="text-xs text-text-muted"><LocalTime date={event.startDate} /></p>
            )}
          </div>
          <div className="text-right">
            {/* With the board hidden the tiles never reached this component, so "on the board" would
                read 0 — which is a wrong number, not a missing one. Say the roster instead. */}
            <p className="text-xs uppercase tracking-wide text-text-muted">
              {boardHidden ? 'On the team' : 'On the board'}
            </p>
            <p className="text-2xl font-extrabold tabular-nums leading-tight" style={{ color: team.color }}>
              {boardHidden
                ? players.filter((p) => p.teamId === team.id).length
                : `${total.toLocaleString()} ${pointsMode ? 'pts' : 'tiles'}`}
            </p>
            <p className="text-xs text-text-muted">
              {boardHidden ? 'board revealed by the host' : `${players.filter((p) => p.teamId === team.id).length} on the team`}
            </p>
          </div>
        </div>
      )}

      {tools}

      {/* Manual refresh is captains-only now — a team override on top of the periodic stats cron.
          Regular members no longer refresh their own stats (rate-limit hygiene). */}
      {isCaptain && eventStarted && !finished && (
        <div className="mb-4 flex items-center gap-3 flex-wrap">
          <button
            onClick={refreshStats}
            disabled={refreshing || !!countdown}
            className="px-3 py-1.5 text-xs font-medium rounded bg-blue-500/20 border border-blue-500 text-blue-400 hover:bg-blue-500/30 disabled:opacity-50 transition-colors"
          >
            {refreshing ? 'Refreshing...' : countdown ? `Wait ${countdown}` : 'Refresh Team Stats'}
          </button>
          {lastFetch && <span className="text-xs text-text-muted">Last updated: <LocalTime date={lastFetch} /></span>}
        </div>
      )}

      {fetchError && <ErrorBanner message={fetchError} onRetry={() => { setFetchError(null); setLoading(true); fetchSubmissions().then(() => fetchGains()).then(() => setLoading(false)).catch(() => { setFetchError('Failed to load data. Please refresh.'); setLoading(false); }); }} />}

      {/* Desktop: team summary beside the board (mirrors the event + team-progress pages); stacks on
          mobile. Same shape as the view-only team board so the two never feel like different apps. */}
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
          {/* Progress — nothing to show while the board is hidden: total is 0 because the tiles
              never arrived, so the bar would read "0/0 · 0%" and mean nothing. */}
          {!boardHidden && (
          <div>
            <div className="flex justify-between text-sm mb-1">
              <span className="text-text-muted">{completed}/{total} {pointsMode ? 'pts' : 'completed'}</span>
              <span className="font-medium" style={{ color: team.color }}>{percentage}%</span>
            </div>
            <div className="w-full bg-brown-dark rounded-full h-2.5 overflow-hidden">
              <div className="h-full rounded-full transition-all duration-700" style={{ width: `${percentage}%`, background: `linear-gradient(90deg, ${team.color}cc, ${team.color})` }} />
            </div>
          </div>
          )}

          {/* Member breakdown — collapsible: points (points mode) / tasks each member contributed.
              Hidden with the board: with no tiles every row is a zero. */}
          {!boardHidden && teamPlayers.length > 0 && (
            <div className="border border-card-border rounded-xl bg-card-bg overflow-hidden">
              <button
                type="button"
                onClick={() => setBreakdownOpen((v) => !v)}
                aria-expanded={breakdownOpen}
                className="w-full flex items-center gap-2 px-4 py-3 text-left"
              >
                <span className={`text-text-muted text-xs transition-transform ${breakdownOpen ? 'rotate-90' : ''}`} aria-hidden>&#9656;</span>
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
                  />
                </div>
              )}
            </div>
          )}

          {selectedMember && (
            <aside className="min-w-0 border border-card-border rounded-xl bg-card-bg px-4 py-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="min-w-0 truncate text-xs font-semibold uppercase tracking-wide text-text-muted">{selectedMemberId === myPlayerId ? 'You' : selectedMember.name}</span>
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
                  playerName={selectedMemberId === myPlayerId ? (myPlayerName || 'You') : selectedMember.name}
                  statContributions={selectedMemberStatContributions}
                  estByTile={selectedMemberEst}
                />
              </div>
            </aside>
          )}

          {/* Team roster — open: this is the viewer's own team hub, and who is on it is the first question. */}
          {teamPlayers.length > 0 && (
            <details open className="border border-card-border rounded-xl bg-card-bg group">
              <summary className="cursor-pointer select-none list-none px-4 py-2.5 flex items-center gap-2 text-sm font-medium">
                <span className="transition-transform group-open:rotate-90 text-text-muted">▸</span>
                <span className="w-1 h-4 rounded-full" style={{ backgroundColor: team.color }} />
                Team Roster ({teamPlayers.length})
              </summary>
              <div className="px-4 pb-3 flex flex-wrap gap-2">
                {teamPlayers.map((player) => (
                  <span
                    key={player.id}
                    className={`text-sm px-3 py-1.5 rounded-lg border border-card-border inline-flex items-center gap-1.5 max-w-full ${player.frozenAt ? 'bg-brown-dark/50 text-text-muted' : 'bg-brown-dark'}`}
                  >
                    <span title={player.name} className={`min-w-0 truncate ${player.frozenAt ? 'line-through' : ''}`}>{player.name}</span>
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
            </details>
          )}
        </div>

        {/* Board column: always the full width. The picked member's detail sits in the summary
            column under the breakdown it was picked from, so opening it never squeezes the tiles. */}
        <div className="min-w-0">
          <div className="min-w-0">
            {boardHidden ? (
              <div className="border border-dashed border-card-border rounded-xl p-8 sm:p-10 text-center">
                <p className="text-lg font-semibold mb-1">The tiles aren&apos;t out yet</p>
                <p className="text-sm text-text-muted max-w-md mx-auto">
                  They appear here when the host reveals them or the event starts. Nobody has seen them yet, so
                  you aren&apos;t missing anything.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-sm">
                  <span className="rounded-lg border border-card-border bg-brown-dark px-3 py-1.5">
                    <span className="font-semibold" style={{ color: team.color }}>{teamPlayers.length}</span>
                    <span className="text-text-muted"> on your roster</span>
                  </span>
                  {eventCountdown && (
                    <span className="rounded-lg border border-card-border bg-brown-dark px-3 py-1.5">
                      <span className="font-semibold text-gold">{eventCountdown}</span>
                      <span className="text-text-muted"> until it starts</span>
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <>
            {/* Planning is for a board still in play. */}
            {!finished && (
              <TeamPlanPanel
                claims={claims}
                tiles={tiles}
                completedIds={completedTileIds}
                filter={claimFilter}
                onFilter={setClaimFilter}
                onOpenTile={handleTileClick}
              />
            )}
            <BoardFilters tiles={tiles} tierBands={tierBands} pointsMode={pointsMode} onMatched={setMatchedTileIds} />
            {/* Tier bonuses (rules.tierBonus): how far this team is from each one. */}
            {tierLines.length > 0 && (
              <ul className="mb-3 flex flex-wrap gap-2">
                {tierLines.map((l) => (
                  <li
                    key={l.key}
                    className={`text-xs px-2.5 py-1 rounded-full border ${l.earned ? 'border-accent-green/40 text-accent-green-light bg-accent-green/10' : 'border-purple-400/30 text-purple-200 bg-purple-500/10'}`}
                  >
                    {tierBonusText(l)}
                  </li>
                ))}
              </ul>
            )}
            <EventBoard
              format={event.format}
              tiles={tiles}
              boardSize={event.boardSize}
              boardCols={event.boardCols}
              completions={completions}
              teams={[team]}
              activeTeamId={team.id}
              interactive={isCaptain}
              onTileClick={handleTileClick}
              onTileIntent={(id) => {
                const t = tiles.find((x) => x.id === id);
                if (t) prefetchTileDialog({ eventId: event.id, tile: t as never, teamId: team.id, skipProof: true });
              }}
              dropProgress={dropProgress}
              statProgress={statProgress}
              pointsMode={pointsMode}
              matchedTileIds={boardMatched}
              claimedBy={claims.byTile}
            />
              </>
            )}
          </div>
        </div>
      </div>

      {selectedTile && (
        <TileDetailModal
          tile={selectedTile}
          race={event.format === 'tilerace' ? { tiles: tiles, completions: completions, teams: [team], viewerTeamId: team.id, onOpenTile: (id: number) => setSelectedTileId(id) } : null}
          submissions={selectedTileSubmissions}
          completedBy={selectedTileCompletedBy}
          ended={eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap'}
          canSubmit={eventStarted && !finished}
          canManage={isCaptain && eventStarted && !finished}
          canToggle={isCaptain && !selectedTile.trackedStat && eventStarted && !finished}
          onSubmit={handleSubmit}
          onDelete={handleDeleteSubmission}
          onSetAmount={handleSetAmount}
          onMarked={async () => {
            await fetchSubmissions();
            await fetchCompletions();
          }}
          onToggle={handleToggle}
          onClose={() => setSelectedTileId(null)}
          nav={{
            onPrev: tileNav.prev != null ? () => setSelectedTileId(tileNav.prev!) : undefined,
            onNext: tileNav.next != null ? () => setSelectedTileId(tileNav.next!) : undefined,
          }}
          eventId={event.id}
          teamId={team.id}
          dropProgress={dropProgress.get(selectedTile.id)}
          perItemProgress={perItemProgressMap.get(selectedTile.id)}
          teamPlayers={teamPlayers.map((p) => ({ id: p.id, name: p.name }))}
          currentPlayerId={myPlayerId ?? undefined}
          statProgress={gains[selectedTile.id]}
          pointsMode={pointsMode}
          extra={
            // Planning is for a board still in play: on a finished one only who did the tile is shown.
            finished && selectedTileCompletedBy.length === 0 ? undefined :
            <TileClaimSection
              claims={claims}
              tileId={selectedTile.id}
              completed={selectedTileCompletedBy.length > 0}
              completers={selectedTileCompleters}
            />
          }
        />
      )}
    </div>
  );
}
