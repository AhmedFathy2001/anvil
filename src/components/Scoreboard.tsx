'use client';

import type { TeamMvp } from '@/lib/memberBreakdown';
import ClanLink from '@/components/ClanLink';
import { bonusSources, type TeamScore } from '@/lib/boardScoring';
import { competitionRanks } from '@/lib/standingsWindow';

interface Team {
  id: number;
  name: string;
  color: string;
}

interface ScoreboardProps {
  teams: Team[];
  /** Per-team scores from lib/boardScoring — the one place any surface computes these. */
  scores: Map<number, TeamScore>;
  eventId: number;
  dropProgressByTeam?: Map<number, { inProgress: number; total: number }>;
  // When true scores are point weights, not raw tile counts — relabel the UI accordingly
  // ("X / Y pts", "X pts remaining").
  pointsMode?: boolean;
  // Per-team top contributor, shown as a small line on each card.
  teamMvps?: Record<number, TeamMvp | null>;
  /** Hidden standings: the cards are the viewer's own team(s), not a ranking — no medals, no #n. */
  unranked?: boolean;
  /** The event is over: the top team won, it is not "leading". */
  ended?: boolean;
  /** A game mode's own line per team ("3 of 5 ships afloat, 4 hits"). */
  teamLines?: Record<number, string>;
  /** Draw this team's board beside the standings (the page's team lens). Absent: no such board here. */
  onSeeBoard?: (teamId: number) => void;
  /** The viewer's own teams, tinted. */
  mine?: number[];
}

const ZERO: TeamScore = { teamId: 0, boardScore: 0, bonusScore: 0, score: 0, total: 0, unit: 'tiles', pct: 0 };

export default function Scoreboard({ teams, scores, eventId, dropProgressByTeam, pointsMode, teamMvps, unranked = false, ended = false, teamLines, onSeeBoard, mine = [] }: ScoreboardProps) {
  const scoreOf = (teamId: number) => scores.get(teamId) ?? ZERO;
  // Rank on total earned, mission bonus included — it's points the team actually holds.
  const sortedTeams = [...teams].sort((a, b) => scoreOf(b.id).score - scoreOf(a.id).score);
  // Level teams share a place, and its medal: "1, 2, 2, 4", as the ranked list and the plugin have it.
  const placeOf = competitionRanks(sortedTeams, (t) => scoreOf(t.id).score);
  // Before anyone has scored there is no order to number.
  const numbered = !unranked && sortedTeams.length > 0 && scoreOf(sortedTeams[0].id).score > 0;

  return (
    <div className="space-y-2.5">
      {sortedTeams.map((team, index) => {
        const score = scoreOf(team.id);
        const completed = score.score;
        const place = placeOf.get(team) ?? index + 1;
        const shares = sortedTeams.some((t) => t.id !== team.id && placeOf.get(t) === place);
        const percentage = score.pct;
        // What's LEFT is board work, so it counts down the board half. A mission bonus is points in
        // hand, not board progress — subtracting it here would advertise a shorter board than exists.
        const tilesLeft = Math.max(0, score.total - score.boardScore);
        const isLeading = !unranked && place === 1 && completed > 0;
        // The gap to the team above, as the race page words it ("3 behind", "leading"). Nothing before
        // anyone has scored — a gap between zeros is noise — and nothing when standings are hidden.
        const above = index > 0 ? sortedTeams[index - 1] : null;
        const gap = above ? scoreOf(above.id).score - completed : 0;
        const gapText =
          unranked || scoreOf(sortedTeams[0].id).score <= 0
            ? null
            : above === null
              ? shares
                ? ended
                  ? 'finished level at the top'
                  : 'level at the top'
                : ended
                  ? 'finished first'
                  : 'leading'
              : gap > 0
                ? `${gap}${pointsMode ? ' pts' : ''} behind ${above.name}`
                : `level with ${above.name}`;
        const dropInfo = dropProgressByTeam?.get(team.id);
        const mvp = teamMvps?.[team.id] ?? null;
        const isMine = mine.includes(team.id);
        const href = `/events/${eventId}/teams/${team.id}`;

        return (
          <div
            key={team.id}
            className="rounded-xl border px-3.5 py-3"
            style={{
              borderColor: isMine || isLeading ? team.color + '80' : 'var(--card-border)',
              backgroundColor: isMine ? team.color + '14' : 'var(--card-bg)',
            }}
          >
            <div className="flex items-start gap-2.5">
              {numbered && (
                <span className={`display w-7 shrink-0 text-2xl font-semibold leading-none ${place === 1 ? 'text-gold' : 'text-text-muted'}`}>{place}</span>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span aria-hidden className="h-2.5 w-2.5 shrink-0 self-center rounded-full" style={{ backgroundColor: team.color }} />
                  <ClanLink href={href} className="min-w-0 truncate text-[15px] font-semibold hover:underline" title={team.name}>{team.name}</ClanLink>
                  <span className="ml-auto shrink-0 whitespace-nowrap">
                    <span className="display text-xl font-semibold tabular-nums">{completed.toLocaleString()}</span>
                    <span className="text-[13px] text-text-muted">{score.total > 0 ? ` of ${score.total.toLocaleString()}` : ''}{pointsMode ? ' pts' : score.total > 0 ? '' : ' tiles'}</span>
                  </span>
                </div>
                {score.total > 0 && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-brown-dark">
                  <div className="h-full rounded-full transition-all duration-700 ease-out" style={{ width: `${percentage}%`, backgroundColor: team.color }} />
                </div>
                )}
                {/* No tiles on the board: nothing is left to do, so there is no count of it. */}
                {(score.total > 0 || gapText) && (
                <p className="mt-1.5 text-[13px] text-text-muted">
                  {gapText ? `${gapText[0].toUpperCase()}${gapText.slice(1)}${score.total > 0 ? ', ' : ''}` : ''}
                  {score.total > 0 && `${tilesLeft.toLocaleString()} ${pointsMode ? 'pts ' : ''}remaining`}
                  {dropInfo && dropInfo.inProgress > 0 && (
                    <span className="text-yellow-400">, {dropInfo.inProgress} drop{dropInfo.inProgress !== 1 ? 's' : ''} in progress</span>
                  )}
                </p>
                )}
                {/* Missions are bonus: they're in the big number but not in the total, which reads
                    as an error unless the extra is named. Shown only when there is one. */}
                {score.bonusScore > 0 && (
                  <p title={bonusSources(score)} className="mt-0.5 text-[13px] text-purple-200">+{score.bonusScore} bonus</p>
                )}
                {teamLines?.[team.id] && <p className="mt-1 text-[13px] text-foreground/85">{teamLines[team.id]}</p>}
                {mvp && (
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    Top player: <span className="font-medium text-foreground">{mvp.name}</span>, {pointsMode ? `${mvp.points.toLocaleString()} pts` : `${mvp.tasks} tile${mvp.tasks !== 1 ? 's' : ''}`}
                  </p>
                )}
                <div className="-mb-2 flex flex-wrap gap-x-5">
                  {onSeeBoard && (
                    <button type="button" onClick={() => onSeeBoard(team.id)} className="inline-flex min-h-10 items-center text-sm text-gold hover:underline" aria-label={`See ${team.name}'s board`}>
                      See board
                    </button>
                  )}
                  <ClanLink href={href} className="inline-flex min-h-10 items-center text-sm text-gold hover:underline" aria-label={`${team.name}'s team page`}>
                    Team page
                  </ClanLink>
                </div>
              </div>
            </div>
          </div>
        );
      })}
      {teams.length === 0 && (
        <p className="text-text-muted text-center py-8">No teams yet.</p>
      )}
    </div>
  );
}
