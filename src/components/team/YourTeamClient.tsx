'use client';

import type { Event, Tile, Team, Completion, Submission, Player, PlayerGain } from '@/lib/types';
import type { ReactNode } from 'react';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import { eventStage } from '@/lib/eventStage';
import PlayerContributions from '@/components/PlayerContributions';
import LocalTime from '@/components/LocalTime';
import { useRefreshCountdown } from '@/hooks/useCountdown';
import { ErrorBanner } from '@/components/BoardSkeleton';
import { isPointsMode } from '@/lib/utils';
import { scoreTeam, type ModeBonus } from '@/lib/boardScoring';
import { tierBonusOnlyRules } from '@/lib/eventRules';
import Input from '@/components/Input';
import { computeMemberBreakdown, topMember, rollupByOwner } from '@/lib/memberBreakdown';
import MemberBreakdown from '@/components/MemberBreakdown';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { clanFetch } from '@/lib/clanFetch';
import { useRouter } from 'next/navigation';
import StartingStatsLine, { useStartingStatsPoll } from '@/components/StartingStatsLine';
import type { StartingStatsStatus } from '@/lib/startingStatsRules';
import ClanLink from '@/components/ClanLink';
import { teamPath } from '@/lib/teamPath';
import { parseStamp } from '@/lib/dbTime';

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
  /** A game mode's points for this team (lib/gameModes/scores modeBonusFor), worked out on the server. */
  modeBonus?: ModeBonus | null;
  /** The tiles aren't out yet: they never reach this component, so there is no progress to show. */
  boardHidden?: boolean;
  /** The draft, the fleet, the roster tools: what this viewer has to do for the team, under its name. */
  tools?: ReactNode;
  /** The roster on paper (sign-up answers), beside the roster itself. */
  shape?: ReactNode;
  /** Weekly activity streak (weeks) by player name (lib/activityStreaks), for the member list. */
  streaks?: Record<string, number>;
}

/**
 * The viewer's own team, inside its event: who is on it, who did what, and the tools their seat gives
 * them. The tiles are not here: the Board tab is the one board, and proof is filed on it.
 */
export default function YourTeamClient({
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
  modeBonus = null,
  boardHidden = false,
  tools = null,
  shape = null,
  streaks = {},
}: Props) {
  const [team, setTeam] = useState(initialTeam);
  const [completions, setCompletions] = useState(initialCompletions);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [gains, setGains] = useState<Record<number, PlayerGain[]>>({});
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(initialTeam.name);
  const [newColor, setNewColor] = useState(initialTeam.color);
  const [nameError, setNameError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastFetch, setLastFetch] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);
  // Whose work the panel shows: the viewer's own to begin with, null once it's closed.
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(myPlayerId);

  const teamPlayers = useMemo(() => players.filter((p) => p.teamId === team.id), [players, team.id]);
  // A teammate added after the start whose starting stats are still being read: refresh lightly
  // until they land. Status only here — retrying is the host's.
  const router = useRouter();
  const startingStatsPoll = useStartingStatsPoll(
    Object.values(startingStats).some((s) => s.state === 'pending'),
    () => router.refresh(),
  );
  const eventStarted = !event.startDate || new Date(event.startDate) <= new Date();
  // Captains may rebrand before start whenever no draft is actively assembling the roster. This
  // includes pre-assigned teams, whose draft status intentionally remains "none".
  const canEditName =
    isCaptain && !eventStarted && event.draftStatus !== 'active' && event.draftStatus !== 'paused';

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
      // From the start on, as the board counts them: a start moved later leaves older rows behind.
      const from = parseStamp(event.startDate) ?? 0;
      setCompletions(data.filter((c: Completion) => c.teamId === team.id && (parseStamp(c.completedAt) ?? 0) >= from));
    }
  }, [event.id, event.startDate, team.id]);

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
      if (latestFetch) setLastFetch(latestFetch);
    }
  }, [event.id, team.id, tiles, teamPlayers]);

  useEffect(() => {
    async function loadData() {
      setFetchError(null);
      try {
        await Promise.all([fetchSubmissions(), fetchGains()]);
      } catch {
        setFetchError('Failed to load data. Please refresh.');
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

  const pointsMode = isPointsMode(event.scoringMode);
  // One shared scorer (lib/boardScoring) across every surface, so My Team can't quietly disagree
  // with the scoreboard about what this team has.
  const score = useMemo(
    () => scoreTeam({ scoringMode: event.scoringMode, rules: tierBonusOnlyRules(event.rules), tiles, completions, teamId: team.id, tierBands, modeBonus }),
    [event.scoringMode, event.rules, tiles, completions, team.id, tierBands, modeBonus],
  );
  const completed = score.score;
  const total = score.total;
  const percentage = score.pct;

  /** "Your proofs" opens every tile's proofs: alone on a team, the list is already on screen. */
  const [proofsOpened, setProofsOpened] = useState(0);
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
          <h2
            className={`text-2xl font-bold ${canEditName ? 'cursor-pointer hover:text-gold' : ''} transition-colors`}
            onClick={() => canEditName && setEditingName(true)}
            title={canEditName ? 'Click to edit team name & color' : undefined}
          >
            {team.name}
          </h2>
        )}
        {isCaptain && <span className="text-xs bg-accent-green/20 text-accent-green-light px-2 py-0.5 rounded-full font-medium">Captain</span>}
        {myPlayerName && <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-full font-medium">{myPlayerName}</span>}
      </div>
      <p className="text-text-muted text-sm mb-4">
        {boardHidden
          ? 'The tiles are not out yet. They open on the Board tab.'
          : finished
            ? 'The event has ended. This is how it went.'
            : <>To add proof, open a tile on the <ClanLink href={teamPath(event.id, team.id, { board: true })} className="text-gold hover:underline">board</ClanLink>.</>}
        {/* "Where did my screenshot go?": the member panel lists a player's own proof. */}
        {!boardHidden && myPlayerId != null && (
          <>
            {' '}
            <button type="button" onClick={() => { setSelectedMemberId(myPlayerId); setProofsOpened((n) => n + 1); requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }} className="text-gold hover:underline">
              Your proofs
            </button>
          </>
        )}
      </p>

      {tools}

      {fetchError && <ErrorBanner message={fetchError} onRetry={() => { setFetchError(null); fetchSubmissions().then(() => fetchGains()).catch(() => { setFetchError('Failed to load data. Please refresh.'); }); }} />}

      {!boardHidden && (
        <section aria-label="Progress" className="mb-6 rounded-xl border border-card-border bg-card-bg p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-lg font-bold tabular-nums">
              {completed.toLocaleString()} <span className="text-sm font-normal text-text-muted">of {total.toLocaleString()} {pointsMode ? 'points' : 'tiles'}</span>
            </span>
            <span className="text-sm font-medium tabular-nums" style={{ color: team.color }}>{percentage}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-brown-dark">
            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${percentage}%`, background: team.color }} />
          </div>
          {/* A captain's pull of the whole team, on top of the periodic one. Members have none of their own. */}
          {isCaptain && eventStarted && !finished && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={refreshStats}
                disabled={refreshing || !!countdown}
                className="min-h-9 rounded-lg border border-card-border px-3 text-xs font-medium text-text-muted transition-colors hover:border-gold/50 hover:text-gold disabled:opacity-50"
              >
                {refreshing ? 'Refreshing…' : countdown ? `Wait ${countdown}` : 'Refresh team stats'}
              </button>
              {lastFetch && <span className="text-xs text-text-muted">Last updated <LocalTime date={lastFetch} /></span>}
            </div>
          )}
        </section>
      )}

      {/* Phones: who did what, then the roster. A team of one has only itself to show. */}
      <div className={`grid items-start gap-6 ${boardHidden ? '' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]'}`}>
        {!boardHidden && (
          <div className="min-w-0 space-y-6">
            {teamPlayers.length > 1 && (
              <section className="rounded-xl border border-card-border bg-card-bg p-4">
                <div className="mb-2 flex items-baseline gap-2">
                  <h2 className="font-bold">Who did what</h2>
                  <span className="ml-auto text-xs text-text-muted">{pointsMode ? 'points and tasks' : 'tasks'}</span>
                </div>
                <MemberBreakdown
                  members={memberBreakdown}
                  pointsMode={pointsMode}
                  teamScore={completed}
                  selectedPlayerId={selectedMemberId}
                  onSelect={setSelectedMemberId}
                  streaks={streaks}
                />
              </section>
            )}
            {selectedMember && (
              <section ref={detailRef} className="min-w-0 scroll-mt-24 rounded-xl border border-card-border bg-card-bg p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 className="min-w-0 truncate font-bold">{selectedMemberId === myPlayerId ? 'What you did' : `What ${selectedMember.name} did`}</h2>
                  {teamPlayers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSelectedMemberId(null)}
                      className="-mr-1 flex h-11 w-11 items-center justify-center text-xl leading-none text-text-muted hover:text-foreground sm:h-8 sm:w-8"
                      aria-label="Close member detail"
                    >
                      ×
                    </button>
                  )}
                </div>
                <PlayerContributions
                  key={`${selectedMemberId}-${proofsOpened}`}
                  open={proofsOpened > 0 && selectedMemberId === myPlayerId}
                  submissions={selectedMemberSubmissions}
                  tiles={tiles}
                  playerName={selectedMemberId === myPlayerId ? (myPlayerName || 'You') : selectedMember.name}
                  statContributions={selectedMemberStatContributions}
                  estByTile={selectedMemberEst}
                />
              </section>
            )}
          </div>
        )}

        <div className="min-w-0 space-y-6">
          {teamPlayers.length > 1 && (teamMvp || teamMvpToday) && (
            <section className="rounded-xl border border-card-border bg-card-bg p-4">
              <h2 className="mb-2 font-bold">Top of the team</h2>
              <dl className="space-y-1.5 text-sm">
                {[
                  { when: 'Today', who: teamMvpToday },
                  { when: 'Overall', who: teamMvp },
                ].map(({ when, who }) =>
                  who ? (
                    <div key={when} className="flex items-baseline gap-3">
                      <dt className="w-16 shrink-0 text-text-muted">{when}</dt>
                      <dd className="min-w-0 flex-1 truncate font-semibold">{who.name}</dd>
                      <dd className="shrink-0 tabular-nums text-gold">
                        {pointsMode ? `${who.points.toLocaleString()} pts` : `${who.tasks} ${who.tasks === 1 ? 'task' : 'tasks'}`}
                      </dd>
                    </div>
                  ) : null,
                )}
              </dl>
            </section>
          )}
          <section className="rounded-xl border border-card-border bg-card-bg p-4">
            <h2 className="mb-3 flex items-baseline gap-2 font-bold">
              Roster <span className="text-sm font-normal tabular-nums text-text-muted">{teamPlayers.length}</span>
            </h2>
            {teamPlayers.length === 0 ? (
              <p className="text-sm text-text-muted">Nobody is on this team yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {teamPlayers.map((player) => (
                  <li
                    key={player.id}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border border-card-border px-3 py-1.5 text-sm ${player.frozenAt ? 'bg-brown-dark/50 text-text-muted' : 'bg-brown-dark'}`}
                  >
                    <span title={player.name} className={`min-w-0 truncate ${player.frozenAt ? 'line-through' : ''}`}>{player.name}</span>
                    {player.frozenAt && (
                      <span className="rounded border border-amber-300/30 px-1 py-px text-[10px] text-amber-300/90" title="Subbed out: no longer active on this team">
                        Subbed out
                      </span>
                    )}
                    <StartingStatsLine status={startingStats[player.id]} lapsed={startingStatsPoll.lapsed} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          {shape}
        </div>
      </div>
    </div>
  );
}
