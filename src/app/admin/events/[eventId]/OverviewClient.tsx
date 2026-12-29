'use client';

import { useTileWalk } from '@/hooks/useTileNav';
import type { Event, Tile, Team, Completion, Submission } from '@/lib/types';
import { useState, useCallback, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import EventBoard from '@/components/EventBoard';
import ChallengeBoard from '@/components/board/ChallengeBoard';
import { clockKind } from '@/components/eventFrame/ClockBoard';
import EventTileList from '@/components/eventFrame/EventTileList';
import type { ModeFrame } from '@/components/eventFrame/modeFrame';
import ViewSwitch from '@/components/ViewSwitch';
import { raceGraph, roadOf, stepLine } from '@/lib/raceRoutes';
import { deriveTileIcon } from '@/lib/tileIcons';
import { unpackCompletions, type PackedCompletion } from '@/lib/completionWire';
import StaffTileDrawer from './StaffTileDrawer';
import MissionAdminPanel from '@/components/MissionAdminPanel';
import StartProofAdminPanel from '@/components/StartProofAdminPanel';
import CreditIntegrityPanel from '@/components/CreditIntegrityPanel';
import { useEventStream, EventStreamData } from '@/hooks/useEventStream';
import { isPointsMode, isTileRaceFormat } from '@/lib/utils';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import type { EventStage, StageCounts } from '@/lib/eventStage';
import { findBoardProblems } from '@/lib/boardMisconfig';
import { boardChecklistIssues } from '@/lib/boardChecklistIssues';
import { boardTiles, parseEventRules, tierBonusOnlyRules } from '@/lib/eventRules';
import LiveFixPanel, { RecheckButton, StartingPointsLink } from './LiveFixPanel';
import { ordinal } from '@/lib/utils';
import { finalPlaces } from '@/lib/finalPlaces';
import type { RecordedTeamResult } from '@/lib/adminEventsOverview';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import { scoreTeams, type ModeBonus } from '@/lib/boardScoring';
import { useDialog } from '@/components/Confirm';
import GameModeBoard from '@/components/board/GameModeBoard';
import { gameModeOf } from '@/lib/gameModes/rules';
import { parseTileParam } from '@/lib/urlTile';
import type { FlowView } from '@/lib/guidedFlow';
import EventChecklist, { type ChecklistIssue } from './EventChecklist';
import CrowdList from '@/components/eventFrame/CrowdList';
import NeedsALookBar from './NeedsALookBar';
import type { NeedsALookItem } from '@/lib/needsALook';

interface Props {
  /** While it runs: what needs a host's look (lib/needsALook), counted on the server. */
  needsLook?: NeedsALookItem[];
  event: Event;
  tiles: Tile[];
  /** Pictures read off the label, for tiles that track nothing (lib/tileLabelIcons). */
  labelIcons?: Record<number, string>;
  teams: Team[];
  packedCompletions: PackedCompletion[];
  /** When the next tile opens, on a board that opens them on a clock. */
  nextRevealAt?: string | null;
  stage: EventStage;
  counts: StageCounts;
  /** Finished events only: the standings as recorded when the event ended (lib/adminEventsOverview). */
  recorded?: RecordedTeamResult[];
  tierBands?: TierBand[];
  /** The clan has surveys switched on (Admin → Features). */
  surveyOn?: boolean;
  /** A game mode's points per team (lib/gameModes modeBonusFor): battleship hits, territory hours. */
  modeBonus?: ModeBonus | null;
  /** Elimination: the round each knocked-out team went out in (a cut not undone). */
  outRounds?: Record<number, number>;
  /** Finished events only: the archive card, shown under the wrap-up rather than after the board,
   *  which grows as it's scrolled and kept pushing the download out of reach. */
  archive?: React.ReactNode;
  /** The "Run an event" flow (lib/runEventGuide): the top row of the checklist. Null for a friends event. */
  guide?: FlowView | null;
  /** The clan has a bingo channel, so the Discord test post is offered. */
  discordReady?: boolean;
  /** Draw the checklist here. Before the start it lives on Edit instead, unless this person can't open Edit. */
  showChecklist?: boolean;
}

/**
 * The event's home, which is a different page in each of its three stages.
 *
 * Before it opens you're getting it to the start line, so home is a checklist that names what's
 * blocking and links to the tab that fixes it. While it runs you want what's happening and what
 * needs a decision. Once it's over the job is finite: settle up, tell the story, file it away.
 *
 * Configuration (shape, dates, reveal policy, editors, delete) moved to ./settings — it was
 * crowding out the thing people check ten times a day.
 */
export default function OverviewClient({
  needsLook = [],
  event,
  tiles,
  labelIcons,
  teams,
  packedCompletions,
  nextRevealAt = null,
  stage,
  counts,
  recorded = [],
  tierBands = DEFAULT_TIER_BANDS,
  archive,
  modeBonus = null,
  outRounds,
  guide = null,
  discordReady = false,
  showChecklist = true,
}: Props) {
  const router = useRouter();
  const [currentEvent, setCurrentEvent] = useState(event);
  // Follow the server's copy after every router.refresh(). Seeding once and never again left the
  // panels below holding the event as first rendered — the starting shot saved, then the mission
  // panel re-rendered with the pre-save rules. (Adjusting state during render, not in an effect,
  // so there's no frame showing the stale copy.)
  const [seenEvent, setSeenEvent] = useState(event);
  if (event !== seenEvent) {
    setSeenEvent(event);
    setCurrentEvent(event);
  }
  const [rawTiles, setLocalTiles] = useState<Tile[]>(tiles);
  // The same for the tiles: a mission just announced still read "Hidden" in the list.
  const [seenTiles, setSeenTiles] = useState(tiles);
  if (tiles !== seenTiles) {
    setSeenTiles(tiles);
    setLocalTiles(tiles);
  }
  const localTiles = useMemo(
    () => (labelIcons ? rawTiles.map((t) => (labelIcons[t.id] && !deriveTileIcon(t) ? { ...t, icon: labelIcons[t.id] } : t)) : rawTiles),
    [rawTiles, labelIcons],
  );
  const [liveCompletions, setLiveCompletions] = useState<Completion[]>(() => unpackCompletions(packedCompletions) as Completion[]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [selectedTileId, setSelectedTileId] = useState<number | null>(null);

  const { connected: streamConnected } = useEventStream(event.id, {
    onUpdate: useCallback((data: EventStreamData) => {
      setLiveCompletions(data.completions);
      setLocalTiles(data.tiles);
    }, []),
  });

  // All teams' submissions (full rows incl. proof images) for the click-through management modal.
  // Fetched directly — the event stream carries a lighter projection without imageUrl.
  const fetchSubmissions = useCallback(async () => {
    const res = await clanFetch(`/api/events/${event.id}/submissions`);
    if (res.ok) setSubmissions(await res.json());
  }, [event.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot mount fetch
    void fetchSubmissions();
  }, [fetchSubmissions]);

  const pointsMode = isPointsMode(currentEvent.scoringMode);

  // Standings, computed from the same rows the board draws, so they follow the live stream without
  // a second request. Mirrors lib/statStandings: optional tiles don't score, and a points board
  // uses each completion's frozen award where it has one.
  const standings = useMemo(() => {
    const scored = new Map(
      scoreTeams({
        scoringMode: pointsMode ? 'points' : 'tiles',
        rules: tierBonusOnlyRules(currentEvent.rules),
        tiles: localTiles,
        completions: liveCompletions,
        teams,
        tierBands,
        // The same mode points the event page adds (hits and sinks, regions held), or staff and
        // players would see two different scores.
        modeBonus,
      }).map((s) => [s.teamId, s]),
    );
    const doneBy = new Map<number, number>();
    for (const c of liveCompletions) doneBy.set(c.teamId, (doneBy.get(c.teamId) ?? 0) + 1);
    return teams
      .map((team) => ({
        team,
        score: scored.get(team.id)?.score ?? 0,
        bonus: scored.get(team.id)?.bonusScore ?? 0,
        tiles: doneBy.get(team.id) ?? 0,
        outRound: outRounds?.[team.id],
      }))
      // Elimination: the teams still in come first; the knocked-out ones after, latest out first.
      .sort((a, b) => (a.outRound ?? Infinity) < (b.outRound ?? Infinity) ? 1 : (a.outRound ?? Infinity) > (b.outRound ?? Infinity) ? -1 : b.score - a.score || a.team.name.localeCompare(b.team.name));
  }, [teams, liveCompletions, localTiles, pointsMode, currentEvent.rules, tierBands, modeBonus, outRounds]);

  const topScore = standings[0]?.score ?? 0;

  const parsedRules = useMemo(() => parseEventRules(currentEvent.rules), [currentEvent.rules]);
  const gameMode = gameModeOf(parsedRules);
  // A solo event's teams are its players, one each.
  const noun = currentEvent.teamPlacement === 'solo' ? 'players' : 'teams';
  // The board members see, once it is on: the timetable, what is open now, or each challenge's placings.
  const clock = stage === 'build' || gameMode ? null : clockKind(currentEvent, parsedRules);
  const challenges = stage !== 'build' && parsedRules.challenge ? localTiles.filter((t) => !!t.compete) : [];
  const startProofOn = parsedRules.startProof != null;
  const problems = useMemo(
    () => findBoardProblems(localTiles, { pointsMode }),
    [localTiles, pointsMode],
  );
  // One view of the board at a time. A board that is a list (a clock's, a Point Hunt) is only the list.
  const race = isTileRaceFormat(currentEvent.format);
  const listOnly = stage !== 'build' && !gameMode && !race && challenges.length === 0 && (clock != null || pointsMode);
  const [view, setView] = useState<'board' | 'tiles'>('board');
  const showList = stage !== 'build' && (listOnly || view === 'tiles');
  const listTiles = useMemo(() => boardTiles(localTiles), [localTiles]);
  const raceNotes = useMemo(() => {
    if (!race) return undefined;
    const graph = raceGraph(localTiles);
    return new Map(graph.nodes.map((n) => [n.id, graph.branching ? `${stepLine(graph, n.id)}, road ${roadOf(graph, n.id)}` : stepLine(graph, n.id)]));
  }, [race, localTiles]);
  const hasStatTiles = useMemo(() => localTiles.some((t) => !!t.trackedStat), [localTiles]);

  // Missions are not squares: the panel below the board lists them, each opening the same drawer.
  const boardOnly = useMemo(() => boardTiles(localTiles), [localTiles]);

  // All-teams submission management from the board: click a tile to see/manage every team's proofs.
  const selectedTile = localTiles.find((t) => t.id === selectedTileId) ?? null;
  // A game mode's own board opens a tile through ?tile= (openBoardTile): here that opens the staff
  // drawer, and closing the drawer takes the parameter back off.
  useEffect(() => {
    if (!gameMode) return;
    const read = () => {
      const id = parseTileParam(new URL(window.location.href).searchParams.get('tile'));
      if (id != null) setSelectedTileId(id);
    };
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [gameMode]);
  const closeTile = useCallback(() => {
    setSelectedTileId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('tile')) {
      url.searchParams.delete('tile');
      window.history.replaceState(null, '', url.toString());
    }
  }, []);
  // Left / Right in the drawer walk the board the tile was opened from (hooks/useTileNav). A tile
  // opened through ?tile= (a game mode's board) keeps the address on the tile shown, replacing the entry.
  const moveTile = useCallback((id: number) => {
    setSelectedTileId(id);
    const url = new URL(window.location.href);
    if (url.searchParams.has('tile')) {
      url.searchParams.set('tile', String(id));
      window.history.replaceState(null, '', url.toString());
    }
  }, []);
  const tileWalk = useTileWalk(selectedTileId, localTiles, moveTile);
  // Edit tile leaves for the Tiles page: load it while the panel is open, so the editor is not a wait.
  useEffect(() => {
    if (selectedTileId != null) router.prefetch(clanUrl(`/admin/events/${event.id}/tiles?tile=${selectedTileId}`));
  }, [selectedTileId, router, event.id]);


  // Before the start, what is wrong with the tiles is part of the checklist (lib/boardChecklistIssues).
  // Credits and players the integrity check flags (components/CreditIntegrityPanel): its count joins the bar.
  const [creditChecks, setCreditChecks] = useState(0);
  const [showBroken, setShowBroken] = useState(false);
  const issues = useMemo<ChecklistIssue[]>(
    () => (stage !== 'build' || counts.tileCount === 0 ? [] : boardChecklistIssues(localTiles, event.id, pointsMode)),
    [stage, counts.tileCount, localTiles, event.id, pointsMode],
  );

  // What a mode's board draws for the event: its one standings, with the mode's own line on each team.
  const modeFrame: ModeFrame = {
    eventId: event.id,
    standings: (lines) => <StandingsPanel standings={standings} topScore={topScore} pointsMode={pointsMode} noun={noun} lines={lines} />,
    eventPoints: (teamId) => standings.find((s) => s.team.id === teamId)?.score ?? null,
    hiddenNotice: null,
  };

  const endButton = (
    <EndEventButton
      eventId={event.id}
      onEventChange={(e) => {
        setCurrentEvent(e);
        router.refresh();
      }}
    />
  );

  // One checklist opens the page in every stage: the next step, then what is wrong (./EventChecklist).
  // It replaced the "Run an event" strip the layout drew here and the "Worth checking" card under it.
  return (
    <div className="space-y-8">
      {/* While it runs, the bar is the checklist: its only live step (the proofs) is one of the bar's
          counts, with the rest of what needs a look beside it, each opening its list. */}
      {stage === 'run' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 basis-72">
              <NeedsALookBar
                items={needsLook}
                creditChecks={creditChecks}
                broken={{ count: new Set(problems.map((p) => p.tileId)).size, open: showBroken, onToggle: () => setShowBroken((v) => !v) }}
              />
            </div>
            {/* On a phone it waits at the foot of the page: a thumb's width above the board is no place for it. */}
            <div className="hidden sm:block">{endButton}</div>
          </div>
          {showBroken && problems.length > 0 && <LiveFixPanel eventId={event.id} problems={problems} />}
        </div>
      ) : showChecklist ? (
      <EventChecklist
        view={guide}
        event={currentEvent}
        stage={stage}
        tileCount={counts.tileCount}
        issues={issues}
        discordReady={discordReady}
        onEventChange={(e) => {
          setCurrentEvent(e);
          router.refresh();
        }}
      />
      ) : (
        // Before the start the checklist is Edit's "Getting ready" (GettingReady): Manage has nothing yet.
        <p className="text-sm text-text-muted">Nothing to manage until it starts. What&apos;s left to set up is under Edit, Getting ready.</p>
      )}

      {/* Over: one row of what's left to do, then the board, then the result (below the board). */}
      {stage === 'wrap' && (
        <WrapUp
          event={currentEvent}
          counts={counts}
          hasArchive={!!archive}
          onEventChange={(e) => {
            setCurrentEvent(e);
            router.refresh();
          }}
        />
      )}


      {/* Board: a game mode previews as the members' own board (the road, the grid, the map); otherwise
          the board itself. Click any tile to see how it reads, or to manage every team's submissions.
          The search and filters that sat under every board moved out: finding one tile among many is
          the Edit tiles list's job, one link away. */}
      <div className="min-w-0">
        <SectionTitle
          sub={
            stage === 'build'
              ? 'Click a tile to check how it reads.'
              : stage === 'run'
                ? "Click a tile to mark it done, check its proofs or change a credit. Recheck only adds what was missed."
                : 'Click a tile to mark it done, check its proofs or change a credit.'
          }
          aside={
            localTiles.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {stage !== 'build' && !listOnly && (
                  <ViewSwitch
                    label="Board view"
                    value={view}
                    onChange={setView}
                    options={[
                      { key: 'board', label: race ? 'Map' : challenges.length > 0 ? 'Results' : 'Board' },
                      { key: 'tiles', label: 'Tiles', count: listTiles.length },
                    ]}
                  />
                )}
                {stage === 'run' && <RecheckButton eventId={event.id} />}
                {stage === 'run' && hasStatTiles && <StartingPointsLink eventId={event.id} />}
              </div>
            ) : null
          }
        >
          Board
        </SectionTitle>
        {showList ? (
          <EventTileList
            tiles={listTiles}
            completions={liveCompletions}
            entrants={teams.length}
            noun={noun}
            pointsMode={pointsMode}
            clock={clock}
            rules={parsedRules}
            nextRevealAt={nextRevealAt}
            finished={stage === 'wrap'}
            notes={raceNotes}
            onTileClick={setSelectedTileId}
          />
        ) : challenges.length > 0 ? (
          <ChallengeBoard
            eventId={currentEvent.id}
            ended={stage === 'wrap'}
            challenges={challenges.map((t) => ({ id: t.id, label: t.label, compete: t.compete ?? null }))}
            onOpen={setSelectedTileId}
          />
        ) : gameMode ? (
          <GameModeBoard eventId={currentEvent.id} mode={gameMode} frame={stage === 'run' ? modeFrame : undefined} />
        ) : (
          <EventBoard
            format={currentEvent.format}
            tiles={boardOnly}
            boardSize={currentEvent.boardSize}
            boardCols={currentEvent.boardCols}
            completions={liveCompletions}
            teams={teams}
            pointsMode={pointsMode}
            onTileClick={setSelectedTileId}
            // The Tiles view has the filters, and a race's list and standings have their own places.
            showStatusFilter={stage === 'build'}
            raceLayout={stage === 'build' ? 'full' : 'track'}
            raceList={false}
          />
        )}
      </div>

      {/* Kill credits the hiscores or the clock disagree with (lib/creditIntegrity). Renders nothing
          when the board adds up. */}
      {stage !== 'build' && <CreditIntegrityPanel eventId={currentEvent.id} onCount={setCreditChecks} />}

      {/* Then who's winning or what just came in, one at a time. A game mode's board has both itself. */}
      {stage === 'run' && !gameMode && (
        <RunGlance
          standings={standings}
          topScore={topScore}
          pointsMode={pointsMode}
          noun={noun}
          streamConnected={streamConnected}
          completions={liveCompletions}
          tiles={localTiles}
          teams={teams}
        />
      )}

      {/* Extras, here only while in use. Missions show once the board has a mission tile (added on the
          Board, in Edit). The starting shot is turned on in Board & rules and becomes the review list
          once the event is live. */}
      <MissionAdminPanel event={currentEvent} tiles={localTiles} onOpen={setSelectedTileId} over={stage === 'wrap'} tierBands={tierBands} />
      {stage !== 'wrap' && startProofOn && <StartProofAdminPanel event={currentEvent} />}

      {stage === 'run' && <div className="sm:hidden">{endButton}</div>}

      {stage === 'wrap' && <FinalStandings standings={standings} recorded={recorded} pointsMode={pointsMode} modeDecides={!!parsedRules.snakes || !!parsedRules.elimination} />}
      {stage === 'wrap' && archive}

      {selectedTile && (
        <StaffTileDrawer
          eventId={event.id}
          tile={selectedTile}
          tiles={localTiles}
          teams={teams.map((t) => ({ id: t.id, name: t.name, color: t.color ?? null }))}
          completions={liveCompletions}
          submissions={submissions}
          onSubmissionsChange={fetchSubmissions}
          ended={stage === 'wrap'}
          pointsMode={pointsMode}
          onEdit={() => router.push(clanUrl(`/admin/events/${event.id}/tiles?tile=${selectedTile.id}`))}
          onClose={closeTile}
          nav={tileWalk}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Run — what's happening, what needs a decision                                                 */
/* -------------------------------------------------------------------------------------------- */

/** Ends it early: beside the bar, away from the board's own buttons. */
function EndEventButton({ eventId, onEventChange }: { eventId: number; onEventChange: (e: Event) => void }) {
  const [ending, setEnding] = useState(false);
  const { confirm, notify } = useDialog();
  async function forceEnd() {
    const ok = await confirm({
      title: 'End the event now?',
      body: 'It stops accepting submissions immediately, standings are frozen as they are, and Discord is told.',
      confirmLabel: 'End event',
    });
    if (!ok) return;
    setEnding(true);
    try {
      const res = await clanFetch(`/api/events/${eventId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'force-end' }),
      });
      if (res.ok) onEventChange(await res.json());
      else notify((await res.json().catch(() => ({}))).error || 'Could not end the event.', 'error');
    } finally {
      setEnding(false);
    }
  }
  return (
    <button
      type="button"
      onClick={forceEnd}
      disabled={ending}
      className="inline-flex min-h-11 items-center rounded-lg border border-red-500/30 px-3 text-sm text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-50 sm:min-h-9"
    >
      {ending ? 'Ending…' : 'End event now'}
    </button>
  );
}

function RunGlance({
  standings,
  topScore,
  pointsMode,
  noun,
  streamConnected,
  completions,
  tiles,
  teams,
}: {
  standings: { team: Team; score: number; bonus: number; tiles: number; outRound?: number }[];
  topScore: number;
  pointsMode: boolean;
  noun: 'teams' | 'players';
  streamConnected: boolean;
  completions: Completion[];
  tiles: Tile[];
  teams: Team[];
}) {
  const tileById = useMemo(() => new Map(tiles.map((t) => [t.id, t])), [tiles]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const recent = useMemo(
    () => [...completions].sort((a, b) => (a.completedAt < b.completedAt ? 1 : -1)).slice(0, 8),
    [completions],
  );
  // The board's own tiles: a mission or an optional tile done is not part of "x of y".
  const onBoard = new Set(boardTiles(tiles).filter((t) => !t.optional).map((t) => t.id));
  const scored = onBoard.size;
  const cleared = new Set(completions.map((c) => c.tileId).filter((id) => onBoard.has(id))).size;
  const scoring = standings.filter((s) => s.score > 0).length;
  const [view, setView] = useState<'standings' | 'latest'>('standings');

  return (
    <section className="rounded-xl border border-card-border bg-card-bg p-5">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ViewSwitch
          label="Standings or latest tiles"
          value={view}
          onChange={setView}
          options={[{ key: 'standings', label: 'Standings' }, { key: 'latest', label: 'Latest tiles' }]}
        />
        <p className="text-sm text-text-muted">
          {cleared.toLocaleString()} of {scored.toLocaleString()} tiles done by someone, {scoring.toLocaleString()} of{' '}
          {standings.length.toLocaleString()} {noun} have scored.
        </p>
        {/* The page's own connection, not the event's state: said only when it drops. */}
        {!streamConnected && <span className="text-xs text-text-muted sm:ml-auto">Reconnecting…</span>}
      </div>
      {view === 'standings' ? (
        standings.length === 0 ? (
          <p className="text-sm text-text-muted">No {noun} yet.</p>
        ) : (
          <StandingsRows standings={standings} topScore={topScore} pointsMode={pointsMode} noun={noun} />
        )
      ) : recent.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing completed yet. Drops credit themselves as the plugin sees them.</p>
      ) : (
        <ul className="divide-y divide-card-border">
          {recent.map((c) => {
            const team = teamById.get(c.teamId);
            const tile = tileById.get(c.tileId);
            const icon = tile ? deriveTileIcon(tile) : null;
            return (
              <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="grid h-7 w-7 shrink-0 place-items-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {icon && <img src={icon} alt="" className="max-h-7 max-w-7 object-contain" />}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{tile?.label ?? 'A tile'}</span>
                  {team && <span className="text-text-muted">, {team.name}</span>}
                </span>
                <span className="flex-shrink-0 text-xs tabular-nums text-text-muted" suppressHydrationWarning>
                  {new Date(c.completedAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Wrap — settle up, tell the story, file it away                                                */
/* -------------------------------------------------------------------------------------------- */

/**
 * What's left to do with a finished event, as one row of links rather than four cards: the prizes,
 * the recap, the survey and the archive. The awards that had a card here are on the recap, where
 * members see them too.
 */
function WrapUp({
  event,
  counts,
  hasArchive,
  onEventChange,
}: {
  event: Event;
  counts: StageCounts;
  hasArchive: boolean;
  onEventChange: (e: Event) => void;
}) {
  const [resuming, setResuming] = useState(false);
  const { confirm } = useDialog();
  const base = `/admin/events/${event.id}`;

  async function resume() {
    const ok = await confirm({
      title: 'Resume this event?',
      body: 'It goes back to running and members can submit against it again.',
      confirmLabel: 'Resume',
      tone: 'gold',
    });
    if (!ok) return;
    setResuming(true);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resume' }),
      });
      if (res.ok) onEventChange(await res.json());
    } finally {
      setResuming(false);
    }
  }

  const survey =
    counts.surveyResponses > 0
      ? `${counts.surveyResponses} ${counts.surveyResponses === 1 ? 'reply' : 'replies'}`
      : counts.hasSurvey
        ? 'Survey is out'
        : 'Ask for feedback';
  return (
    <section aria-label="Wrap up" className="flex flex-wrap items-center gap-2 rounded-xl border border-gold/30 bg-card-bg px-4 py-3">
      <span className="mr-1 text-sm font-semibold">Wrap up</span>
      <WrapLink href={`${base}/payouts`}>Set the prizes</WrapLink>
      <WrapLink href={`/events/${event.id}/recap`}>Send the recap</WrapLink>
      <WrapLink href={`${base}/survey`} done={counts.surveyResponses > 0}>
        {survey}
      </WrapLink>
      {hasArchive && (
        // An in-page jump to the archive card under the board, not a clan route.
        <a href="#archive" className={wrapLinkCls(false)}>
          Download the archive
        </a>
      )}
      <WrapLink href={`/events/${event.id}/stats`}>Stats</WrapLink>
      {event.forceEndedAt && (
        <button
          type="button"
          onClick={resume}
          disabled={resuming}
          title="Ended too early? It goes back to running and members can submit against it again."
          className="ml-auto inline-flex min-h-9 items-center rounded-lg border border-accent-green/30 bg-accent-green/10 px-3 text-sm text-accent-green-light transition-colors hover:bg-accent-green/20 disabled:opacity-50"
        >
          {resuming ? 'Resuming…' : 'Resume the event'}
        </button>
      )}
    </section>
  );
}

function wrapLinkCls(done: boolean | undefined) {
  return `inline-flex min-h-9 items-center rounded-lg border px-3 text-sm transition-colors ${
    done
      ? 'border-accent-green/30 text-accent-green-light hover:bg-accent-green/10'
      : 'border-card-border text-text-muted hover:border-gold/40 hover:text-foreground'
  }`;
}

function WrapLink({ href, done, children }: { href: string; done?: boolean; children: React.ReactNode }) {
  return (
    <ClanLink href={href} prefetch={false} className={wrapLinkCls(done)}>
      {children}
    </ClanLink>
  );
}

/** The podium, under the board once it's over: what was banked at the end, or the live sum for older events. */
function FinalStandings({
  standings,
  recorded,
  pointsMode,
  modeDecides,
}: {
  standings: { team: Team; score: number; bonus: number; tiles: number; outRound?: number }[];
  recorded: RecordedTeamResult[];
  pointsMode: boolean;
  /** Snakes and elimination place teams by their own rules, not by score. */
  modeDecides: boolean;
}) {
  const unit = pointsMode ? 'pts' : 'tiles';
  // Prefer what was banked when the event ended; fall back to the live computation for events that
  // finished before results were recorded (the ones "Rebuild results" on the events list repairs).
  const all = recorded.length
    ? recorded.map((r) => ({ id: r.teamId, name: r.name, score: r.points }))
    : standings.map((s) => ({ id: s.team.id, name: s.team.name, score: s.score }));
  if (all.length === 0) return null;
  const places = finalPlaces(all, { modeDecides });
  const podium = places.filter((p) => p.place <= 3).slice(0, PODIUM_SHOWN);
  const firsts = places.filter((p) => p.place === 1).length;
  return (
    <section className="border border-card-border rounded-xl bg-card-bg p-5">
      <h2 className="text-lg font-bold flex items-center gap-2 mb-4">
        <span className="w-1 h-5 bg-gold rounded-full" />
        Final standings
      </h2>
      {podium.length === 0 ? (
        <p className="text-sm text-text-muted">It ended before anyone scored, so there is no winner.</p>
      ) : (
        <>
          {firsts > 1 && <p className="mb-3 text-sm text-text-muted">{firsts} finished level in first place.</p>}
          <ol className="grid gap-2 sm:grid-cols-3">
            {podium.map(({ row, place }) => (
              <li
                key={row.id}
                className={`flex items-center gap-3 rounded-lg border p-3 ${place === 1 ? 'border-gold/40 bg-gold/10' : 'border-card-border bg-black/15'}`}
              >
                <span className={`text-lg font-bold tabular-nums ${place === 1 ? 'text-gold' : 'text-text-muted'}`}>{ordinal(place)}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{row.name}</span>
                  <span className="block text-xs tabular-nums text-text-muted">
                    {Math.round(row.score).toLocaleString()} {unit}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** Ties can put many in the first three places; past this the event's own standings have them all. */
const PODIUM_SHOWN = 6;

/* -------------------------------------------------------------------------------------------- */
/* Shared bits                                                                                   */
/* -------------------------------------------------------------------------------------------- */

interface StandingsProps {
  standings: { team: Team; score: number; bonus: number; tiles: number; outRound?: number }[];
  topScore: number;
  pointsMode: boolean;
  noun?: 'teams' | 'players';
  /** A game mode's own line under each team ("3 of 4 ships afloat, 2 hits"). */
  lines?: Record<number, string>;
}

export function StandingsPanel(props: StandingsProps) {
  if (props.standings.length === 0) return null;
  return (
    <section className="border border-card-border rounded-xl bg-card-bg p-5">
      <h2 className="text-lg font-bold flex items-center gap-2 mb-3">
        <span className="w-1 h-5 bg-gold rounded-full" />
        Standings
      </h2>
      <StandingsRows {...props} />
    </section>
  );
}

function StandingsRows({ standings, topScore, pointsMode, noun = 'teams', lines }: StandingsProps) {
  const ranked = useMemo(() => standings.map((row, i) => ({ row, i })), [standings]);
  return (
      <CrowdList rows={ranked} noun={noun} namesOf={(r) => r.row.team.name} render={(list) => (
      <div className="space-y-1">
        {list.map(({ row, i }) => (
          <div key={row.team.id} className="grid grid-cols-[minmax(14px,auto)_1fr_auto] gap-2.5 items-center text-sm py-0.5">
            <span className="text-xs text-text-muted/70 tabular-nums">{i + 1}</span>
            <span className={`flex items-center gap-x-2 min-w-0 ${lines ? 'flex-wrap' : ''}`}>
              <span className={`truncate ${row.outRound ? 'text-text-muted line-through decoration-text-dim' : ''}`}>{row.team.name}</span>
              {row.outRound && <span className="shrink-0 rounded-full bg-accent-red/15 px-1.5 text-[10.5px] text-accent-red">Out in round {row.outRound}</span>}
              <span className="flex-1 h-1 rounded-full bg-white/[0.06] overflow-hidden min-w-[24px]">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${topScore > 0 ? Math.round((row.score / topScore) * 100) : 0}%`,
                    background: row.team.color || '#d4a017',
                  }}
                />
              </span>
              {lines?.[row.team.id] && <span className="basis-full text-xs text-text-muted">{lines[row.team.id]}</span>}
            </span>
            <span className={`tabular-nums text-xs ${lines ? 'self-start pt-0.5' : ''} ${i === 0 ? 'text-gold' : 'text-text-muted'}`}>
              {row.score.toLocaleString()} {pointsMode ? 'pts' : ''}
              {/* Mission points are inside that number but outside the board total, so say so. */}
              {row.bonus > 0 && <span className="text-purple-300/80"> (+{row.bonus})</span>}
            </span>
          </div>
        ))}
      </div>
      )} />
  );
}

function SectionTitle({ children, sub, aside }: { children: React.ReactNode; sub?: string; aside?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 max-w-3xl">
        {children && (
          <h2 className="text-lg font-bold mb-1 flex items-center gap-2">
            <span className="w-1 h-5 bg-gold rounded-full" />
            {children}
          </h2>
        )}
        {sub && <p className="text-sm text-text-muted">{sub}</p>}
      </div>
      {aside}
    </div>
  );
}

