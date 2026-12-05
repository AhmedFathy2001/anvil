'use client';

import { DEFAULT_AUTO_TEAM_COUNT, placementOf } from '@/lib/teamPlacement';
import { tileWithPartIds } from '@/lib/combo';
import type { Event, Tile, Team, Completion, Submission } from '@/lib/types';
import { useState, useCallback, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import EventBoard from '@/components/EventBoard';
import BoardFilters from '@/components/BoardFilters';
import TileDetailModal from '@/components/TileDetailModal';
import MissionAdminPanel from '@/components/MissionAdminPanel';
import MonthEndPanel from '@/components/MonthEndPanel';
import StartProofAdminPanel from '@/components/StartProofAdminPanel';
import CreditIntegrityPanel from '@/components/CreditIntegrityPanel';
import FinalHourButton from '@/components/FinalHourButton';
import { useEventStream, EventStreamData } from '@/hooks/useEventStream';
import { isPointsMode, eventNoun, isLadderFormat, isTileRaceFormat } from '@/lib/utils';
import { isBranchingRoute, raceGraph } from '@/lib/raceRoutes';
import { eventAxes, supportsMissions } from '@/lib/eventAxes';
import { ProofsToCheck } from './EventNextStep';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { eventStage, setupFacts, type EventStage, type StageCounts } from '@/lib/eventStage';
import { findBoardProblems, type BoardProblem } from '@/lib/boardMisconfig';
import { isPlaceholderTile } from '@/lib/placeholderTile';
import { parseEventRules, tierBonusOnlyRules } from '@/lib/eventRules';
import LiveFixPanel from './LiveFixPanel';
import type { RecordedTeamResult } from '@/lib/adminEventsOverview';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import { scoreTeams } from '@/lib/boardScoring';
import { useDialog } from '@/components/Confirm';
import CopyLinkButton from '@/components/CopyLinkButton';

/** One superlative, flattened for display — see lib/eventRecap. */
export interface RecapAwardSummary {
  key: string;
  emoji: string;
  title: string;
  winner: string;
  value: string;
  team: string | null;
}

interface Props {
  event: Event;
  tiles: Tile[];
  teams: Team[];
  completions: Completion[];
  stage: EventStage;
  counts: StageCounts;
  /** Finished events only: the standings as recorded when the event ended (lib/adminEventsOverview). */
  recorded?: RecordedTeamResult[];
  /** Finished events only: the top superlatives (lib/eventRecap), already formatted. */
  awards?: RecapAwardSummary[];
  tierBands?: TierBand[];
  /** The clan has surveys switched on (Admin → Features). */
  surveyOn?: boolean;
  /** Finished events only: the archive card, shown under the wrap-up rather than after the board,
   *  which grows as it's scrolled and kept pushing the download out of reach. */
  archive?: React.ReactNode;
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
  event,
  tiles,
  teams,
  completions,
  stage,
  counts,
  recorded = [],
  awards = [],
  tierBands = DEFAULT_TIER_BANDS,
  archive,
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
  const [localTiles, setLocalTiles] = useState<Tile[]>(tiles);
  const [liveCompletions, setLiveCompletions] = useState<Completion[]>(completions);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [matchedTileIds, setMatchedTileIds] = useState<Set<number> | null>(null);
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
  const noun = eventNoun(currentEvent.format);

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
      }).map((s) => [s.teamId, s]),
    );
    return teams
      .map((team) => ({
        team,
        score: scored.get(team.id)?.score ?? 0,
        bonus: scored.get(team.id)?.bonusScore ?? 0,
        tiles: liveCompletions.filter((c) => c.teamId === team.id).length,
      }))
      .sort((a, b) => b.score - a.score || a.team.name.localeCompare(b.team.name));
  }, [teams, liveCompletions, localTiles, pointsMode, currentEvent.rules, tierBands]);

  const topScore = standings[0]?.score ?? 0;

  // Recomputed from the streamed tiles, so fixing a tile clears it from the panel without a reload.
  // Written tiles nothing counts by itself: a Standard tile with no stat (what typing a label and
  // stopping gives you), or one with auto-crediting switched off. Fine for screenshot tasks — but a
  // board of "Zenyte shard" tiles that never track is the commonest first-bingo mistake.
  const handTiles = useMemo(
    () =>
      localTiles.filter(
        (t) =>
          !isPlaceholderTile(t) &&
          (!!t.autoTrackDisabled || ((t.tileType ?? 'standard') === 'standard' && !t.trackedStat)),
      ).length,
    [localTiles],
  );
  const parsedRules = useMemo(() => parseEventRules(currentEvent.rules), [currentEvent.rules]);
  const missionOn = parsedRules.mission != null;
  const startProofOn = parsedRules.startProof != null;
  const missionsAllowed = supportsMissions(eventAxes(currentEvent));
  const problems = useMemo(
    () => findBoardProblems(localTiles, { pointsMode }),
    [localTiles, pointsMode],
  );
  const hasStatTiles = useMemo(() => localTiles.some((t) => !!t.trackedStat), [localTiles]);

  // All-teams submission management from the board: click a tile to see/manage every team's proofs.
  const teamNameById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t.name])), [teams]);
  const selectedTile = localTiles.find((t) => t.id === selectedTileId) ?? null;
  // A combo's proof is its parts' (lib/combo): without them a combo opened here showed none at all.
  const selectedTileIds = tileWithPartIds(localTiles, selectedTileId);
  const selectedTileSubmissions = selectedTileId ? submissions.filter((s) => selectedTileIds.has(s.tileId)) : [];
  const selectedTileCompletedBy = selectedTileId
    ? liveCompletions
        .filter((c) => c.tileId === selectedTileId)
        .map((c) => {
          const t = teams.find((tm) => tm.id === c.teamId);
          return { teamId: c.teamId, teamName: t?.name ?? 'Team', color: t?.color ?? '#888', completedAt: c.completedAt };
        })
    : [];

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
    setSubmissions((list) => list.map((s) => (s.id === submissionId ? { ...s, amount } : s)));
  }

  async function deleteSubmission(submissionId: number, reason: string) {
    await clanFetch(
      `/api/events/${event.id}/submissions?submissionId=${submissionId}&reason=${encodeURIComponent(reason)}`,
      { method: 'DELETE' },
    );
    setSubmissions((list) => list.filter((s) => s.id !== submissionId));
  }

  // "What do I do next" is the guide strip above every tab of this event (./EventGuide, drawn by the
  // layout). It replaced the Next step panel that used to open this page.
  return (
    <div className="space-y-8">
      {stage === 'build' && (
        <BuildHome
          event={currentEvent}
          counts={counts}
          noun={noun}
          problems={problems}
          handTiles={handTiles}
          tiles={localTiles}
        />
      )}

      {stage === 'run' && (
        <RunHome
          problems={problems}
          hasStatTiles={hasStatTiles}
          event={currentEvent}
          counts={counts}
          standings={standings}
          topScore={topScore}
          pointsMode={pointsMode}
          streamConnected={streamConnected}
          completions={liveCompletions}
          tiles={localTiles}
          teams={teams}
          onEventChange={(e) => {
            setCurrentEvent(e);
            router.refresh();
          }}
        />
      )}

      {stage === 'wrap' && (
        <WrapHome
          event={currentEvent}
          counts={counts}
          standings={standings}
          recorded={recorded}
          awards={awards}
          pointsMode={pointsMode}
          onEventChange={(e) => {
            setCurrentEvent(e);
            router.refresh();
          }}
        />
      )}
      {stage === 'wrap' && archive}

      {stage !== 'build' && (
        <ProofsToCheck
          eventId={event.id}
          submissions={submissions}
          tiles={localTiles}
          teamNameById={teamNameById}
          onChange={() => {
            void fetchSubmissions();
            // The guide strip counts flagged proofs on the server: let it catch up.
            router.refresh();
          }}
          allHref={`/admin/events/${event.id}/proofs`}
        />
      )}

      {/* Missions and the starting shot are extras. Switched on, they're in use and stay out in the
          open (the starting shot becomes the review list once the event is live). Switched off, they
          fold into one "Extras" row — on a first classic bingo they used to sit right under "Add your
          tiles", two more things that looked required. A starting shot can't be added once the event
          has started, so it isn't offered then. Ladder month-end stays as it was. */}
      {stage !== 'wrap' && (missionOn || startProofOn) && (
        <>
          {missionOn && missionsAllowed && <MissionAdminPanel event={currentEvent} tiles={localTiles} allowed />}
          {startProofOn && <StartProofAdminPanel event={currentEvent} />}
        </>
      )}

      {stage !== 'wrap' && (
        <MonthEndPanel event={currentEvent} allowed={isLadderFormat(currentEvent.format)} />
      )}

      {stage !== 'wrap' && ((!missionOn && missionsAllowed) || (!startProofOn && stage === 'build')) && (
        <details className="group rounded-xl border border-card-border bg-card-bg">
          <summary className="cursor-pointer list-none px-5 py-3.5 flex items-center justify-between gap-3">
            <span>
              <span className="font-semibold">Extras</span>
              <span className="text-sm text-text-muted">
                {' · '}
                {[!missionOn && missionsAllowed && 'missions', !startProofOn && stage === 'build' && 'starting shot']
                  .filter(Boolean)
                  .join(', ')}{' '}
                — optional, off
              </span>
            </span>
            <span className="text-text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span>
          </summary>
          <div className="px-5 pb-5 space-y-6">
            {!missionOn && missionsAllowed && <MissionAdminPanel event={currentEvent} tiles={localTiles} allowed />}
            {!startProofOn && stage === 'build' && <StartProofAdminPanel event={currentEvent} />}
          </div>
        </details>
      )}

      {/* Kill credits the hiscores or the clock disagree with (lib/creditIntegrity). Renders nothing
          when the board adds up. */}
      {stage !== 'build' && <CreditIntegrityPanel eventId={currentEvent.id} />}

      {/* Board — search, filter, and click any tile to manage every team's submissions in one place. */}
      <div className="min-w-0">
        <SectionTitle
          sub={
            stage === 'build'
              ? 'A preview of what members will see. Click a tile to check how it reads.'
              : 'Click any tile to see and manage submissions from every team.'
          }
        >
          Board
        </SectionTitle>
        <BoardFilters tiles={localTiles} tierBands={tierBands} pointsMode={pointsMode} onMatched={setMatchedTileIds} />
        <EventBoard
          format={currentEvent.format}
          tiles={localTiles}
          boardSize={currentEvent.boardSize}
          completions={liveCompletions}
          teams={teams}
          pointsMode={pointsMode}
          onTileClick={setSelectedTileId}
          matchedTileIds={matchedTileIds}
          // A race previews as the members' race map (roads, even a single straight one), never
          // the old numbered snake.
          raceLayout="full"
        />
      </div>

      {selectedTile && (
        <TileDetailModal
          tile={selectedTile}
          submissions={selectedTileSubmissions}
          completedBy={selectedTileCompletedBy}
          ended={eventStage({ startDate: event.startDate ?? null, endDate: event.endDate ?? null, forceEndedAt: event.forceEndedAt ?? null }) === 'wrap'}
          canSubmit={false}
          canManage={true}
          canToggle={false}
          onDelete={deleteSubmission}
          onSetAmount={handleSetAmount}
          onMarked={fetchSubmissions}
          onClose={() => setSelectedTileId(null)}
          eventId={event.id}
          teamNameById={teamNameById}
          pointsMode={pointsMode}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Build — get it to the start line                                                              */
/* -------------------------------------------------------------------------------------------- */

function BuildHome({
  event,
  counts,
  noun,
  problems,
  handTiles,
  tiles,
}: {
  event: Event;
  counts: StageCounts;
  noun: string;
  problems: BoardProblem[];
  handTiles: number;
  tiles: Tile[];
}) {
  const [testingReveal, setTestingReveal] = useState(false);
  const [testRevealStatus, setTestRevealStatus] = useState('');

  const base = `/admin/events/${event.id}`;
  const race = isTileRaceFormat(event.format);
  // "5 steps, splits into 2" — the laid-out shape in a few words, or null for the straight road.
  const roads = useMemo(() => {
    if (!race || !isBranchingRoute(tiles)) return null;
    const g = raceGraph(tiles);
    const widest = Math.max(1, ...g.steps.map((s) => s.length));
    return `${g.steps.length} steps${widest > 1 ? `, up to ${widest} side by side` : ''}`;
  }, [race, tiles]);
  // The same three facts the guide strip ticks its steps from (lib/eventStage setupFacts).
  const { tilesDone, teamsDone, datesDone } = setupFacts(counts, { startDate: event.startDate ?? null });
  const blocked = counts.blockers.length > 0;

  const checks: CheckRow[] = [
    {
      done: tilesDone,
      title: tilesDone ? `${counts.tileCount} tiles authored` : `${counts.tileCount} of ${counts.expectedTiles} tiles written`,
      detail: tilesDone
        ? 'The board is complete.'
        : race
          ? 'Click a tile on the race map and type its task, or paste a list.'
          : 'Paste a list, draw from the library, or generate from the collection log.',
      href: race ? `${base}/tiles?view=map` : `${base}/tiles`,
      action: tilesDone ? 'Open the board' : 'Write tiles',
      blocking: false,
    },
    // A race's roads: optional (a straight road is a fine race), but say where they're laid out.
    ...(race
      ? [
          {
            done: true,
            title: roads ? `Roads: ${roads}` : 'Roads: one straight road',
            detail: roads ? 'Change the shape on the race map.' : 'Optional. Split it into roads that fork and meet again.',
            href: `${base}/tiles?view=map`,
            action: 'Lay out roads',
            blocking: false,
          },
        ]
      : []),
    // How the tiles count. Problems were only shown once the event was live (LiveFixPanel), by which
    // point a player had already wasted an evening on a tile that could never complete.
    ...(counts.tileCount > 0
      ? [
          (() => {
            const broken = problems.filter((p) => p.severity === 'broken');
            if (broken.length > 0) {
              return {
                done: false,
                title: `${broken.length} tile${broken.length === 1 ? '' : 's'} can’t complete as set up`,
                detail: `“${broken[0].label}”: ${broken[0].problem.toLowerCase()}. ${broken[0].fix}`,
                href: `${base}/tiles`,
                action: 'Fix tiles',
                blocking: false,
              };
            }
            if (handTiles > 0) {
              return {
                done: false,
                title: `${handTiles} tile${handTiles === 1 ? ' is' : 's are'} ticked by hand`,
                detail:
                  'Neither the plugin nor the hiscores counts them; a captain marks them done. Fine for screenshot tasks. Otherwise open the tile and pick the task.',
                href: `${base}/tiles`,
                action: 'Find them',
                blocking: false,
              };
            }
            return {
              done: true,
              title: 'Every tile counts by itself',
              detail: 'The plugin or the hiscores credits each one.',
              href: `${base}/tiles`,
              action: 'Check tiles',
              blocking: false,
            };
          })(),
        ]
      : []),
    (() => {
      const placement = placementOf(event);
      const fromSignups = counts.teamCount === 0 && (placement === 'auto' || placement === 'solo');
      const teamWord = (n: number) => (n === 1 ? 'team' : 'teams');
      const playerWord = (n: number) => (n === 1 ? 'player' : 'players');
      return {
        done: teamsDone,
        title: fromSignups
          ? 'Teams form as people sign up'
          : counts.teamCount === 0
            ? 'No teams yet'
            : counts.assignedPlayers === 0
              ? `${counts.teamCount} ${teamWord(counts.teamCount)}, nobody on one yet`
              : `${counts.teamCount} ${teamWord(counts.teamCount)}, ${counts.assignedPlayers} ${playerWord(counts.assignedPlayers)} placed`,
        detail: blocked
          ? capitalise(counts.blockers[0])
          : fromSignups
            ? placement === 'solo'
              ? 'Each person who signs up gets a team of their own.'
              : `The first sign-ups are spread across ${event.teamCount ?? DEFAULT_AUTO_TEAM_COUNT} teams.`
            : placement === 'draft'
              ? 'Draft them, or assign straight from the roster.'
              : 'People are placed when they sign up. You can still move anyone by hand.',
        href: `${base}/teams`,
        action: counts.teamCount === 0 && !fromSignups ? 'Set up teams' : event.draftStatus && event.draftStatus !== 'none' ? 'Open the draft' : 'Open teams',
        blocking: blocked,
      } satisfies CheckRow;
    })(),
    {
      done: datesDone,
      title: event.startDate
        ? `Runs from ${new Date(event.startDate).toLocaleDateString()}`
        : 'No dates set',
      detail: event.startDate
        ? event.endDate
          ? 'Starts and ends on schedule.'
          : 'Open-ended — it runs until you end it.'
        : `The ${noun} can still be started by hand, but nothing is scheduled.`,
      href: `${base}/settings#schedule`,
      action: 'Edit dates',
      blocking: false,
    },
    {
      done: counts.pendingSignups === 0,
      title:
        counts.pendingSignups > 0
          ? `${counts.pendingSignups} sign-up${counts.pendingSignups === 1 ? '' : 's'} waiting`
          : `${counts.signupCount} signed up`,
      detail: counts.pendingSignups > 0 ? 'Approve them so they can be put on a team.' : 'Nobody is waiting on a decision.',
      href: `${base}/signups`,
      // Sign-ups are open from the moment the event exists: this goes to the list, it switches nothing on.
      action: 'Review sign-ups',
      blocking: false,
    },
    {
      done: !!event.tilesRevealed,
      title: event.tilesRevealed ? 'Tiles are visible to members' : 'Tiles are hidden from members',
      detail: event.tilesRevealed
        ? 'Members can read the board before it starts.'
        : 'Fine either way — just decide on purpose before the start.',
      href: `${base}/settings/board#reveal`,
      action: 'Change',
      blocking: false,
    },
  ];

  async function testBoardReveal() {
    setTestingReveal(true);
    setTestRevealStatus('');
    try {
      const res = await clanFetch(`/api/admin/events/${event.id}/test-board-reveal`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      setTestRevealStatus(
        res.ok
          ? 'Preview posted to this clan\'s bingo channel. The real board is still hidden.'
          : data.error || 'Could not post the board preview.',
      );
    } finally {
      setTestingReveal(false);
    }
  }

  return (
    <section className="border border-gold/30 rounded-xl bg-card-bg overflow-hidden">
      <div className="p-5 bg-gradient-to-br from-gold/[0.07] to-transparent">
        {/* The guide strip above names the one next step; this is everything else, folded to a count
            unless something is blocking the start. */}
        <details open={blocked} className="group">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
            <h2 className="text-lg font-semibold flex items-center gap-2.5">
              <span className="molten-bar" />
              What is left before the start
              <span className="text-sm font-normal text-text-muted">
                {checks.filter((c) => c.done).length} of {checks.length} done
              </span>
            </h2>
            <span className="flex items-center gap-2">
              {blocked ? (
                <span className="text-xs font-medium px-2 py-1 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30">
                  {counts.blockers.length} blocking
                </span>
              ) : (
                <span className="text-xs font-medium px-2 py-1 rounded-full bg-accent-green/15 text-accent-green-light border border-accent-green/30">
                  Ready to go
                </span>
              )}
              <span aria-hidden className="text-text-muted text-sm transition-transform group-open:rotate-90">▸</span>
            </span>
          </summary>

          <div className="mt-4 space-y-2">
            {checks.map((c) => (
              <CheckRowView key={c.title} row={c} />
            ))}
          </div>
        </details>

        {/* The "starting soon" heads-up tells every clan to get ready — not something to offer on a
            board with nothing on it or nobody to play it. */}
        {event.startDate && counts.tileCount > 0 && counts.teamCount > 0 && (
          <div className="mt-4 pt-4 border-t border-card-border">
            <FinalHourButton eventId={event.id} />
          </div>
        )}
      </div>

      <div className="px-5 py-4 border-t border-card-border bg-black/10">
        <p className="text-[13px] text-text-muted mb-2">Worth checking first</p>
        <div className="flex flex-wrap gap-2">
          <QuietLink href={`/events/${event.id}`}>See the player&apos;s view ↗</QuietLink>
          <CopyLinkButton path={`/events/${event.id}/signup`} label="Copy sign-up link" />
          <QuietLink href={`/admin/events/${event.id}/tiles`}>Is the board fair? Check the balance</QuietLink>
          <button
            type="button"
            onClick={testBoardReveal}
            disabled={testingReveal || counts.tileCount === 0}
            className="px-2.5 py-1 text-xs rounded-lg border border-gold/40 text-gold hover:border-gold hover:bg-gold/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {testingReveal ? 'Posting board…' : 'Test board reveal in Discord'}
          </button>
        </div>
        {testRevealStatus && <p className="text-xs text-text-muted mt-2">{testRevealStatus}</p>}
      </div>
    </section>
  );
}

interface CheckRow {
  done: boolean;
  title: string;
  detail: string;
  href: string;
  action: string;
  blocking: boolean;
}

function CheckRowView({ row }: { row: CheckRow }) {
  return (
    <div
      className={`flex items-center gap-3 p-3 rounded-lg border ${
        row.blocking
          ? 'border-amber-400/40 bg-amber-400/10'
          : 'border-card-border bg-black/15'
      }`}
    >
      <span
        className={`w-6 h-6 rounded-full grid place-items-center text-xs flex-shrink-0 border ${
          row.done
            ? 'border-accent-green/50 text-accent-green bg-accent-green/10'
            : row.blocking
              ? 'border-amber-400/50 text-amber-300 bg-amber-400/10'
              : 'border-card-border text-text-muted'
        }`}
      >
        {row.done ? '✓' : row.blocking ? '!' : '·'}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{row.title}</span>
        <span className={`block text-xs ${row.blocking ? 'text-amber-300/90' : 'text-text-muted'}`}>{row.detail}</span>
      </span>
      <ClanLink
        href={row.href}
        className="px-2.5 py-1 text-xs rounded-lg border border-card-border hover:border-gold/50 hover:text-gold transition-colors whitespace-nowrap"
      >
        {row.action}
      </ClanLink>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Run — what's happening, what needs a decision                                                 */
/* -------------------------------------------------------------------------------------------- */

function RunHome({
  event,
  counts,
  problems,
  hasStatTiles,
  standings,
  topScore,
  pointsMode,
  streamConnected,
  completions,
  tiles,
  teams,
  onEventChange,
}: {
  event: Event;
  counts: StageCounts;
  problems: BoardProblem[];
  hasStatTiles: boolean;
  standings: { team: Team; score: number; bonus: number; tiles: number }[];
  topScore: number;
  pointsMode: boolean;
  streamConnected: boolean;
  completions: Completion[];
  tiles: Tile[];
  teams: Team[];
  onEventChange: (e: Event) => void;
}) {
  const [ending, setEnding] = useState(false);
  const { confirm, notify } = useDialog();
  const base = `/admin/events/${event.id}`;

  const tileById = useMemo(() => new Map(tiles.map((t) => [t.id, t])), [tiles]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const recent = useMemo(
    () =>
      [...completions]
        .sort((a, b) => (a.completedAt < b.completedAt ? 1 : -1))
        .slice(0, 8),
    [completions],
  );

  const scored = tiles.filter((t) => !t.optional).length;
  const cleared = new Set(completions.map((c) => c.tileId)).size;

  async function forceEnd() {
    const ok = await confirm({
      title: 'End the event now?',
      body: 'It stops accepting submissions immediately, standings are frozen as they are, and Discord is told.',
      confirmLabel: 'End event',
    });
    if (!ok) return;
    setEnding(true);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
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
    <div className="space-y-6">
      <LiveFixPanel eventId={event.id} problems={problems} hasStatTiles={hasStatTiles} />

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr] items-start">
      <section className="border border-card-border rounded-xl bg-card-bg p-5 min-w-0">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <span className="w-1 h-5 bg-accent-green rounded-full" />
            Live activity
          </h2>
          {/* This is the DATA connection, not the event's state — it used to just say "Live", which
              read as "the event is live" right next to a Draft badge. */}
          <span
            className="flex items-center gap-1.5 text-xs text-text-muted"
            title={
              streamConnected
                ? 'This page is streaming updates — completions appear without a refresh.'
                : 'Reconnecting to the update stream. This says nothing about whether the event is running.'
            }
          >
            <span className={`w-1.5 h-1.5 rounded-full ${streamConnected ? 'bg-accent-green animate-pulse' : 'bg-text-muted'}`} />
            {streamConnected ? 'Streaming' : 'Reconnecting…'}
          </span>
        </div>

        {recent.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nothing completed yet. Drops credit themselves as the plugin sees them.
          </p>
        ) : (
          <div className="divide-y divide-card-border">
            {recent.map((c) => {
              const tile = tileById.get(c.tileId);
              const team = teamById.get(c.teamId);
              return (
                <div key={c.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="w-6 h-6 rounded-md bg-accent-green/15 text-accent-green-light grid place-items-center text-[11px] flex-shrink-0">
                    ✓
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{tile?.label ?? 'A tile'}</span>
                    {team && <span className="text-text-muted"> · {team.name}</span>}
                  </span>
                  <span className="text-[11px] text-text-muted/70 tabular-nums flex-shrink-0" suppressHydrationWarning>
                    {new Date(c.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4 pt-4 border-t border-card-border flex flex-wrap gap-2">
          <QuietLink href={`${base}/stats`}>Stats</QuietLink>
          <QuietLink href={`${base}/teams`}>Teams</QuietLink>
          <button
            type="button"
            onClick={forceEnd}
            disabled={ending}
            className="ml-auto px-2.5 py-1 text-xs rounded-lg border border-red-500/30 text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors disabled:opacity-50"
          >
            {ending ? 'Ending…' : 'End event now'}
          </button>
        </div>
      </section>

      <div className="space-y-6 min-w-0">
        <StandingsPanel standings={standings} topScore={topScore} pointsMode={pointsMode} />

        <section className="border border-card-border rounded-xl bg-card-bg p-5">
          <h2 className="text-lg font-bold flex items-center gap-2 mb-3">
            <span className="w-1 h-5 bg-text-muted rounded-full" />
            Health
          </h2>
          <div className="space-y-2.5 text-sm">
            <Meter label="Board cleared" value={cleared} total={scored} />
            <Meter label="Teams scoring" value={standings.filter((s) => s.score > 0).length} total={standings.length} />
            {counts.pendingSignups > 0 && (
              <p className="text-xs text-amber-300">
                {counts.pendingSignups} sign-up{counts.pendingSignups === 1 ? '' : 's'} still waiting on a decision.
              </p>
            )}
          </div>
        </section>
      </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Wrap — settle up, tell the story, file it away                                                */
/* -------------------------------------------------------------------------------------------- */

function WrapHome({
  event,
  counts,
  standings,
  recorded,
  awards,
  pointsMode,
  onEventChange,
}: {
  event: Event;
  counts: StageCounts;
  standings: { team: Team; score: number; bonus: number; tiles: number }[];
  recorded: RecordedTeamResult[];
  awards: RecapAwardSummary[];
  pointsMode: boolean;
  onEventChange: (e: Event) => void;
}) {
  const [resuming, setResuming] = useState(false);
  const { confirm } = useDialog();
  const base = `/admin/events/${event.id}`;
  const unit = pointsMode ? 'pts' : 'tiles';
  // Prefer what was banked when the event ended; fall back to the live computation for events that
  // finished before results were recorded (the ones "Rebuild results" on the events list repairs).
  const podium = recorded.length
    ? recorded.slice(0, 3).map((r) => ({ id: r.teamId, name: r.name, score: r.points }))
    : standings.slice(0, 3).map((s) => ({ id: s.team.id, name: s.team.name, score: s.score }));
  const fromRecord = recorded.length > 0;

  const router = useRouter();
  const [cloning, setCloning] = useState(false);
  async function runAgain() {
    const ok = await confirm({
      title: `Run "${event.name}" again?`,
      body: 'A new event is created with the same settings, tiles and survey questions, and no teams, players or dates. You are taken straight to the copy.',
      confirmLabel: 'Create the copy',
      tone: 'gold',
    });
    if (!ok) return;
    setCloning(true);
    try {
      const res = await clanFetch(`/api/events/${event.id}/clone`, { method: 'POST' });
      if (!res.ok) return;
      const { id } = await res.json();
      router.push(clanUrl(`/admin/events/${id}`));
    } finally {
      setCloning(false);
    }
  }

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

  return (
    <div className="space-y-6">
      {podium.length > 0 && (
        <section className="border border-card-border rounded-xl bg-card-bg p-5">
          <h2 className="text-lg font-bold flex items-center gap-2 mb-4">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Final standings
            {!fromRecord && (
              <span className="text-[10px] font-normal uppercase tracking-wider text-text-muted/70">
                computed live — no recorded result
              </span>
            )}
          </h2>
          <div className="grid grid-cols-3 gap-2 items-end">
            {[podium[1], podium[0], podium[2]].map((row, i) =>
              row ? (
                <div
                  key={row.id}
                  className={`rounded-lg border p-3 text-center ${
                    i === 1
                      ? 'border-gold/40 bg-gradient-to-b from-gold/15 to-gold/[0.04] pb-5'
                      : 'border-card-border bg-black/15'
                  }`}
                >
                  <div className="text-lg">{i === 1 ? '🥇' : i === 0 ? '🥈' : '🥉'}</div>
                  <div className="text-sm font-semibold mt-1 truncate">{row.name}</div>
                  <div className={`text-xs tabular-nums ${i === 1 ? 'text-gold' : 'text-text-muted'}`}>
                    {Math.round(row.score).toLocaleString()} {unit}
                  </div>
                </div>
              ) : (
                <div key={`empty-${i}`} />
              ),
            )}
          </div>
        </section>
      )}

      {awards.length > 0 && (
        <section className="border border-card-border rounded-xl bg-card-bg p-5">
          <h2 className="text-lg font-bold flex items-center gap-2 mb-1">
            <span className="w-1 h-5 bg-violet-400 rounded-full" />
            Worth telling people
          </h2>
          <p className="text-sm text-text-muted mb-3">
            Worked out from what actually happened — the same awards the recap post uses.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {awards.map((a) => (
              <div key={a.key} className="flex items-center gap-3 p-3 rounded-lg border border-card-border bg-black/15">
                <span aria-hidden className="text-lg flex-shrink-0">{a.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] uppercase tracking-wider text-text-muted/70">{a.title}</span>
                  <span className="block text-sm font-medium truncate">{a.winner}</span>
                  {a.team && <span className="block text-[11px] text-text-muted truncate">{a.team}</span>}
                </span>
                <span className="text-xs tabular-nums text-gold flex-shrink-0">{a.value}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Everything left to do with a finished event, in one place. */}
      <section className="border border-gold/30 rounded-xl bg-card-bg p-5">
        <h2 className="text-lg font-bold flex items-center gap-2 mb-1">
          <span className="w-1 h-5 bg-gold rounded-full" />
          Wrapping up
        </h2>
        <p className="text-sm text-text-muted mb-3">Everything left to do with this event, top to bottom.</p>
        <ul className="divide-y divide-card-border/60">
          <WrapRow
            title="Pay the prizes"
            detail={
              counts.unpaidPayouts > 0
                ? `${counts.unpaidPayouts} ${counts.unpaidPayouts === 1 ? 'prize is' : 'prizes are'} still owed. Mark each winner paid, with a screenshot.`
                : counts.payoutCount > 0
                  ? 'All paid. Nothing outstanding.'
                  : 'No prizes set yet. Set who gets what, then mark each one paid.'
            }
            tone={counts.unpaidPayouts > 0 ? 'attn' : counts.payoutCount > 0 ? 'done' : undefined}
            action={<QuietLink href={`${base}/payouts`}>{counts.unpaidPayouts > 0 ? 'Pay prizes' : counts.payoutCount > 0 ? 'See prizes' : 'Set prizes'}</QuietLink>}
          />
          <WrapRow
            title="Send the recap"
            detail="The page that tells the story of the event. Share its link in your Discord."
            action={<QuietLink href={`/events/${event.id}/recap`}>Open the recap</QuietLink>}
          />
          <WrapRow
            title="Ask for feedback"
            detail={
              counts.surveyResponses > 0
                ? `${counts.surveyResponses} ${counts.surveyResponses === 1 ? 'reply' : 'replies'} so far. Read them before planning the next one.`
                : counts.hasSurvey
                  ? 'The survey is out. Mention it in the recap post: replies roughly double.'
                  : 'No survey yet. Ask a few questions while the event is fresh.'
            }
            tone={counts.surveyResponses > 0 ? 'done' : undefined}
            action={<QuietLink href={`${base}/survey`}>{counts.hasSurvey ? 'Open the survey' : 'Write a survey'}</QuietLink>}
          />
          <WrapRow
            title="The story"
            detail={
              awards.length > 0
                ? `${awards.length} award${awards.length === 1 ? '' : 's'} worked out, plus the per-member breakdown.`
                : 'The per-member breakdown behind the result.'
            }
            action={<QuietLink href={`${base}/stats`}>See the stats</QuietLink>}
          />
          <WrapRow
            title="Run it again"
            detail="Makes a copy with the same settings and tiles, and no teams, players or dates."
            action={
              <span className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={runAgain}
                  disabled={cloning}
                  className="px-2.5 py-1 text-xs rounded-lg border border-gold/40 text-gold bg-gold/10 hover:bg-gold/20 transition-colors disabled:opacity-50"
                >
                  {cloning ? 'Copying…' : 'Run it again'}
                </button>
                <QuietLink href={`${base}/settings/more#clone`}>Save as a template</QuietLink>
                {event.forceEndedAt && (
                  <button
                    type="button"
                    onClick={resume}
                    disabled={resuming}
                    className="px-2.5 py-1 text-xs rounded-lg border border-accent-green/30 text-accent-green-light bg-accent-green/10 hover:bg-accent-green/20 transition-colors disabled:opacity-50"
                  >
                    {resuming ? 'Resuming…' : 'Resume the event'}
                  </button>
                )}
              </span>
            }
          />
          <WrapRow
            title="Archive it"
            detail="Proof screenshots are deleted 90 days after the end. Download the archive to keep them."
            action={<a href="#archive" className="px-2.5 py-1 text-xs rounded-lg border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors">Go to the archive</a>}
          />
        </ul>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------------------------- */
/* Shared bits                                                                                   */
/* -------------------------------------------------------------------------------------------- */

export function StandingsPanel({
  standings,
  topScore,
  pointsMode,
}: {
  standings: { team: Team; score: number; bonus: number; tiles: number }[];
  topScore: number;
  pointsMode: boolean;
}) {
  if (standings.length === 0) return null;
  return (
    <section className="border border-card-border rounded-xl bg-card-bg p-5">
      <h2 className="text-lg font-bold flex items-center gap-2 mb-3">
        <span className="w-1 h-5 bg-gold rounded-full" />
        Standings
      </h2>
      <div className="space-y-1">
        {standings.map((row, i) => (
          <div key={row.team.id} className="grid grid-cols-[14px_1fr_auto] gap-2.5 items-center text-sm py-0.5">
            <span className="text-xs text-text-muted/70 tabular-nums">{i + 1}</span>
            <span className="flex items-center gap-2 min-w-0">
              <span className="truncate">{row.team.name}</span>
              <span className="flex-1 h-1 rounded-full bg-white/[0.06] overflow-hidden min-w-[24px]">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${topScore > 0 ? Math.round((row.score / topScore) * 100) : 0}%`,
                    background: row.team.color || '#d4a017',
                  }}
                />
              </span>
            </span>
            <span className={`tabular-nums text-xs ${i === 0 ? 'text-gold' : 'text-text-muted'}`}>
              {row.score.toLocaleString()} {pointsMode ? 'pts' : ''}
              {/* Mission points are inside that number but outside the board total, so say so. */}
              {row.bonus > 0 && <span className="text-purple-300/80"> (+{row.bonus})</span>}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Meter({ label, value, total }: { label: string; value: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span className="text-text-muted">{label}</span>
        <span className="tabular-nums">
          {value} / {total}
        </span>
      </div>
      <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
        <div className="h-full rounded-full bg-accent-green" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function WrapRow({
  title,
  detail,
  action,
  tone,
}: {
  title: string;
  detail: string;
  action: React.ReactNode;
  tone?: 'attn' | 'done';
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <div className={`text-sm font-semibold ${tone === 'attn' ? 'text-amber-300' : tone === 'done' ? 'text-accent-green-light' : ''}`}>{title}</div>
        <p className="text-xs text-text-muted mt-0.5">{detail}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </li>
  );
}

function QuietLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <ClanLink
      href={href}
      className="px-2.5 py-1 text-xs rounded-lg border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
    >
      {children}
    </ClanLink>
  );
}

function SectionTitle({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return (
    <>
      <h2 className="text-lg font-bold mb-1 flex items-center gap-2">
        <span className="w-1 h-5 bg-gold rounded-full" />
        {children}
      </h2>
      {sub && <p className="text-sm text-text-muted mb-3">{sub}</p>}
    </>
  );
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
