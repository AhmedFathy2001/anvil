'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';
import LiveDropBoard from '@/components/LiveDropBoard';
import TileDetailModal from '@/components/TileDetailModal';
import { useTileWalk } from '@/hooks/useTileNav';
import LadderSeason from '@/components/ladder/LadderSeason';
import YouStrip from '@/components/ladder/YouStrip';
import YourSeason from '@/components/ladder/YourSeason';
import { ScopeBar, Podium, Chase } from '@/components/ladder/LadderBoard';
import { HallOfLadder, ActivityFeed } from '@/components/ladder/LadderExtras';
import { eventTimeState } from '@/lib/eventTime';
import { parseEventRules } from '@/lib/eventRules';
import { isPointsMode } from '@/lib/utils';
import type { LadderScope, LadderView } from '@/lib/ladderView';
import type { Tile as FullTile, Submission as FullSubmission } from '@/lib/types';
import { useUrlTile } from '@/hooks/useUrlTile';
import { dropProgressFor } from '@/hooks/useDropProgress';
import { tileProofUrl, useTileData } from '@/lib/tileData';
import { completionMarkers } from '@/lib/tileClaimsView';
import { useSeatTools, type BoardSeat } from '@/components/team/useSeatTools';
import StandingsHiddenNotice from '@/components/StandingsHiddenNotice';
import type { StandingsCurtainInfo } from '@/lib/standingsVisibility';
import type { SupporterLook } from '@/lib/supporterStyle';

/**
 * The ladder event page.
 *
 * The ladder's own part of the event page, under the same header, tabs and notices as every board.
 * A ladder is scored per person and usually never ends, so in place of the team scoreboard it has a
 * season card counting down to the RESET, the viewer's
 * own position is pinned to the top, the top three get a podium, and the board itself is the small
 * set of tasks that are open right now rather than a grid of everything that exists.
 *
 * All the derivation lives on the server (lib/ladderView) — this composes and ticks.
 */

/** The whole tile, for its dialog; these are the parts the board itself reads. */
interface LadderTile {
  id: number;
  label: string;
  trackedStat?: string | null;
  points?: number | null;
  icon?: string | null;
  revealedAt?: string | null;
  closedAt?: string | null;
}

interface Props {
  event: {
    id: number;
    name: string;
    scoringMode?: string | null;
    rules?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    forceEndedAt?: string | null;
  };
  tiles: LadderTile[];
  view: LadderView;
  hiddenTileCount: number;
  nextRevealAt: string | null;
  /** Something is on the line; the header says what. */
  hasPrize: boolean;
  /** Rotation expiry per open tile, computed server-side from the reveal rules. */
  expiryByTile: Record<number, string>;
  showTeam: boolean;
  /** Every task in the pool, revealed or not — the season card's "N open of M". */
  poolSize: number;
  /**
   * Hidden standings (lib/standingsVisibility). When set, the view was built from the viewer's own
   * rows only, so every ranking surface (champion, podium, chase, feed, hall, claim counts, the
   * viewer's own rank) is withheld and the notice stands in for it.
   */
  curtain?: StandingsCurtainInfo | null;
  /** Supporter tier by standings name; only supporters appear. */
  supporterLooks?: Record<string, SupporterLook>;
  /** Tiles each of the viewer's own teams has finished, by team id. */
  doneByTeam?: Record<number, number[]>;
  /** What the viewer may do here: their seats on this event (lib/teamSeats). */
  seats?: BoardSeat[];
  signedIn?: boolean;
}

export default function LadderClient({
  event,
  tiles,
  view,
  hiddenTileCount,
  nextRevealAt,
  hasPrize,
  expiryByTile,
  showTeam,
  poolSize,
  curtain = null,
  supporterLooks = {},
  doneByTeam = {},
  seats = [],
  signedIn = false,
}: Props) {
  const router = useRouter();
  const rules = useMemo(() => parseEventRules(event.rules), [event.rules]);
  const pointsMode = isPointsMode(event.scoringMode);
  const [scopeKey, setScopeKey] = useState<LadderScope['key']>(view.defaultScope);
  const scope = view.scopes.find((s) => s.key === scopeKey) ?? view.scopes[0];
  const openNow = tiles.filter((t) => t.revealedAt && !t.closedAt).length;

  // Whether the run is over. Every "open now" / "next drop" / "as people start claiming" phrase on
  // this page is written for a ladder that is still running; on a finished one they read as a
  // broken page — a countdown sitting at 00:00:00 above five tasks nobody can claim.
  const finished = useMemo(() => {
    const phase = eventTimeState({
      startDate: event.startDate,
      endDate: event.endDate,
      forceEndedAt: event.forceEndedAt,
    }).phase;
    return phase === 'ended' || phase === 'force-ended';
  }, [event.startDate, event.endDate, event.forceEndedAt]);

  // Relative timestamps in the feed need a client clock, and rendering them on the server would
  // hydrate to a different string a second later.
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Same live-refresh contract as the team scoreboard: poll a cheap ETag'd pulse on tab focus and
  // only re-fetch when the board actually moved.
  const onBoardChange = useCallback(() => router.refresh(), [router]);
  useLiveRefresh({ url: `/api/events/${event.id}/pulse`, onChange: onBoardChange, enabled: !event.forceEndedAt && !(event.endDate && Date.parse(event.endDate) <= Date.now()) });

  // The open tile is in the address (?tile=ID), as on every other board: it links, and Back closes it.
  const [selectedTileId, setSelectedTileId] = useUrlTile((id) => tiles.some((t) => t.id === id));
  const openTiles = useMemo(() => tiles.map((t, position) => ({ id: t.id, position })), [tiles]);
  const tileWalk = useTileWalk(selectedTileId, openTiles, setSelectedTileId);
  const tools = useSeatTools({ eventId: event.id, seats, lensTeamId: null, startDate: event.startDate, finished, refresh: onBoardChange });
  const proofRows = useTileData<FullSubmission[]>(selectedTileId ? tileProofUrl(event.id, selectedTileId, tools.proofTeamId) : null, [], tools.version);
  const proofForOpenTile = selectedTileId ? (proofRows === undefined ? null : Array.isArray(proofRows) ? proofRows : []) : null;
  // The acting team's own finishes; without a team, none.
  const myDoneTileIds = tools.acting ? doneByTeam[tools.acting.teamId] ?? [] : [];
  const selectedTile = selectedTileId ? tiles.find((t) => t.id === selectedTileId) : null;

  const acting = tools.acting;
  const actingDone = !!selectedTile && !!acting && myDoneTileIds.includes(selectedTile.id);
  const counts = selectedTile && acting
    ? dropProgressFor([selectedTile as unknown as FullTile], (proofForOpenTile ?? []).filter((x) => x.teamId === acting.teamId), [], acting.teamId)
    : null;

  const word = view.lifecycle === 'bounded' ? 'run' : view.lifecycle === 'endless' ? 'month' : 'season';

  return (
    <div>
      <LadderSeason
        lifecycle={view.lifecycle}
        season={view.season}
        startDate={event.startDate}
        finished={finished}
        openNow={openNow}
        poolSize={poolSize}
        totalPlayers={view.totalPlayers}
        hasPrize={hasPrize}
        champion={curtain ? null : view.champion}
        chaser={curtain ? null : view.chaser}
      />

      {curtain ? (
        <StandingsHiddenNotice curtain={curtain} className="mb-8" />
      ) : (
        <>
          {view.me && <YouStrip me={view.me} openNow={openNow} finished={finished} />}

          <ScopeBar scopes={view.scopes} value={scopeKey} onChange={setScopeKey} note={scope.note} />
          <div className="mb-8">
            <Podium
              scope={scope}
              streaks={view.streaks}
              sparks={view.sparks}
              mePlayerId={view.me?.playerId ?? null}
              showTeam={showTeam}
              supporterLooks={supporterLooks}
            />
          </div>
        </>
      )}

      <div className="grid items-start gap-8 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="min-w-0">
          <h2 className="mb-4 flex flex-wrap items-center gap-2 text-lg font-bold text-foreground">
            <span className="h-5 w-1 rounded-full bg-gold" />
            {finished ? 'How it finished' : 'Open now'}
            <span className="text-xs font-normal text-text-muted">
              {finished
                ? 'the final task list — nothing here can still be claimed'
                : rules.revealPolicy === 'rotating'
                  ? 'the board rotates — the oldest task expires as the next drops'
                  : 'click a task for details'}
            </span>
          </h2>
          <LiveDropBoard
            tiles={tiles}
            rules={rules}
            nextRevealAt={nextRevealAt}
            hiddenCount={hiddenTileCount}
            pointsMode={pointsMode}
            completedTileIds={new Set(view.myClaimedTileIds)}
            onTileClick={setSelectedTileId}
            noun="task"
            expiryByTile={expiryByTile}
            claimsByTile={curtain ? {} : view.claimsByTile}
            finished={finished}
          />
          {view.me && <YourSeason me={view.me} word={word} />}
        </div>

        {!curtain && (
          <div className="min-w-0">
            <Chase
              scope={scope}
              streaks={view.streaks}
              mePlayerId={view.me?.playerId ?? null}
              showTeam={showTeam}
              finished={finished}
              supporterLooks={supporterLooks}
            />
            {nowMs !== null && <ActivityFeed feed={view.feed} nowMs={nowMs} />}
          </div>
        )}
      </div>

      {!curtain && view.hall && <HallOfLadder hall={view.hall} />}

      {selectedTile && (
        <TileDetailModal
          tile={selectedTile as unknown as FullTile}
          submissions={proofForOpenTile ?? []}
          submissionsLoading={proofForOpenTile === null}
          completedBy={actingDone && acting ? [{ teamId: acting.teamId, teamName: acting.name, color: acting.color }] : []}
          dropProgress={counts?.dropProgress.get(selectedTile.id)}
          perItemProgress={counts?.perItemProgressMap.get(selectedTile.id)}
          ended={finished}
          {...tools.dialogFor(selectedTile)}
          extra={tools.dialogTop(
            selectedTile.id,
            actingDone,
            actingDone && acting
              ? completionMarkers({ completion: {}, submissions: (proofForOpenTile ?? []).filter((x) => x.teamId === acting.teamId), players: acting.roster, myPlayerId: acting.playerId })
              : [],
          )}
          proofScope={tools.proofScope(showTeam ? 'teams' : 'players')}
          noProofReason={finished || tools.home ? null : signedIn ? 'You can submit proof once you are in this event.' : 'Sign in to submit proof.'}
          onClose={() => setSelectedTileId(null)}
          nav={tileWalk}
          eventId={event.id}
          pointsMode={pointsMode}
        />
      )}
    </div>
  );
}
