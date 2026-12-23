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
}

const ZERO: TeamScore = { teamId: 0, boardScore: 0, bonusScore: 0, score: 0, total: 0, unit: 'tiles', pct: 0 };

const MEDALS = ['🥇', '🥈', '🥉'];

export default function Scoreboard({ teams, scores, eventId, dropProgressByTeam, pointsMode, teamMvps, unranked = false, ended = false, teamLines }: ScoreboardProps) {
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

        return (
          <ClanLink
            key={team.id}
            href={`/events/${eventId}/teams/${team.id}`}
            className="block border rounded-xl p-4 transition-all duration-200 hover:scale-[1.01] hover:shadow-lg"
            style={{
              borderColor: isLeading ? team.color + '60' : 'var(--card-border)',
              backgroundColor: isLeading ? team.color + '08' : 'var(--card-bg)',
              boxShadow: isLeading ? `0 0 20px ${team.color}15` : undefined,
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-3 min-w-0">
                {numbered && <span className="text-lg w-7 text-center shrink-0">
                  {place <= 3 && completed > 0 ? MEDALS[place - 1] : (
                    <span className="text-text-muted text-sm font-mono">#{place}</span>
                  )}
                </span>}
                <div
                  className="w-3.5 h-3.5 rounded-full ring-2 ring-offset-1 ring-offset-background ring-current shrink-0"
                  style={{ backgroundColor: team.color, color: team.color }}
                />
                <span className="font-bold text-lg truncate">{team.name}</span>
              </div>
              <div className="text-right min-w-0">
                <div className="whitespace-nowrap">
                  <span className="text-xl font-bold" style={{ color: team.color }}>
                    {completed}
                  </span>
                  <span className="text-text-muted text-sm">/{score.total}{pointsMode ? ' pts' : ''}</span>
                  {/* Missions are bonus: they're in the big number but not in the total, which reads
                      as an error unless the extra is named. Shown only when there is one. */}
                  {score.bonusScore > 0 && (
                    <span title={bonusSources(score)} className="ml-1.5 text-[11px] rounded px-1.5 py-0.5 bg-purple-500/20 text-purple-200 border border-purple-400/30 align-middle">
                      +{score.bonusScore} bonus
                    </span>
                  )}
                </div>
                <p className="text-xs text-text-muted">
                  {tilesLeft} {pointsMode ? 'pts ' : ''}remaining
                  {dropInfo && dropInfo.inProgress > 0 && (
                    <span className="text-yellow-400">
                      {' · '}{dropInfo.inProgress} drop{dropInfo.inProgress !== 1 ? 's' : ''} in progress
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="w-full bg-brown-dark rounded-full h-3 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-700 ease-out"
                style={{
                  width: `${percentage}%`,
                  background: `linear-gradient(90deg, ${team.color}cc, ${team.color})`,
                  boxShadow: percentage > 0 ? `0 0 8px ${team.color}60` : undefined,
                }}
              />
            </div>
            <div className="flex justify-between mt-1.5">
              <span className="text-[11px] text-text-muted">{Math.round(percentage)}% complete{gapText ? ` · ${gapText}` : ''}</span>
              <span className="text-[11px] text-text-muted">View board &rarr;</span>
            </div>
            {teamLines?.[team.id] && <p className="mt-1.5 text-xs text-foreground/85">{teamLines[team.id]}</p>}
            {mvp && (
              <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-card-border/60 text-[11px] text-text-muted">
                <span aria-hidden>🏆</span>
                <span className="text-gold/90 font-medium truncate min-w-0">{mvp.name}</span>
                <span className="shrink-0 ml-auto">
                  {pointsMode ? `${mvp.points.toLocaleString()} pts` : `${mvp.tasks} task${mvp.tasks !== 1 ? 's' : ''}`}
                </span>
              </div>
            )}
          </ClanLink>
        );
      })}
      {teams.length === 0 && (
        <p className="text-text-muted text-center py-8">No teams yet.</p>
      )}
    </div>
  );
}
