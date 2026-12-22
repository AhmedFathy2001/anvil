'use client';

import { useCallback, useMemo } from 'react';

import ClanLink from '@/components/ClanLink';
import CrowdList from '@/components/eventFrame/CrowdList';
import { bonusSources, type TeamScore } from '@/lib/boardScoring';
import { competitionRanks, gapToPlaceAbove } from '@/lib/standingsWindow';

// The standings of a players board — solo placement, or a big board of one-person teams
// (lib/standingsWindow isSoloLike). A card per team is right for six teams and a wall for 170, so
// this is a ranked list: the top five, then the viewer's own line(s) with two either side, and the
// whole field a page at a time behind "View all", searchable by name. Normal team boards keep
// components/Scoreboard.
//
// `noun: 'teams'` is the same list for a board of many teams of any size (lib/standingsWindow
// isManyTeams): worded as teams, each row with its member count, the viewer's team(s) picked out,
// and the search matching a team's name or any member's.

interface Entrant {
  id: number;
  name: string;
  color: string;
}

interface Row extends Entrant {
  rank: number;
  score: TeamScore;
}

const ZERO: TeamScore = { teamId: 0, boardScore: 0, bonusScore: 0, score: 0, total: 0, unit: 'tiles', pct: 0 };
const MEDALS = ['🥇', '🥈', '🥉'];

export default function SoloStandings({
  teams,
  scores,
  eventId,
  pointsMode,
  myTeamIds = [],
  noun = 'players',
  members = {},
  ranked,
  teamLines,
}: {
  teams: Entrant[];
  /** Per-team scores from lib/boardScoring, the same the cards use. */
  scores: Map<number, TeamScore>;
  eventId: number;
  pointsMode?: boolean;
  /** The viewer's own entrants (one per account of theirs on the board). */
  myTeamIds?: number[];
  /** 'players' for a solo-like board, 'teams' for a many-teams board. */
  noun?: 'players' | 'teams';
  /** Teams wording: each team's member names (count on the row, names for the search). */
  members?: Record<number, string[]>;
  /**
   * An order and ranks already worked out on the server (a tile race: first to the finish, then
   * steps, then who got there first). Given, the list follows it instead of sorting by score/name.
   */
  ranked?: { id: number; rank: number }[];
  /** A game mode's own line per entrant ("3 of 5 ships afloat, 4 hits"). */
  teamLines?: Record<number, string>;
}) {
  const teamsMode = noun === 'teams';
  // Ranked once: best first, ties share a rank and read by name (the plugin's order too).
  const rows = useMemo<Row[]>(() => {
    const scoreOf = (t: Entrant) => scores.get(t.id) ?? ZERO;
    if (ranked) {
      const byId = new Map(teams.map((t) => [t.id, t]));
      const listed = ranked.flatMap((r) => (byId.has(r.id) ? [{ ...byId.get(r.id)!, rank: r.rank, score: scoreOf(byId.get(r.id)!) }] : []));
      const rest = teams.filter((t) => !ranked.some((r) => r.id === t.id)).map((t) => ({ ...t, rank: listed.length + 1, score: scoreOf(t) }));
      return [...listed, ...rest];
    }
    const sorted = [...teams].sort(
      (a, b) => scoreOf(b).score - scoreOf(a).score || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
    );
    const rank = competitionRanks(sorted, (t) => scoreOf(t).score);
    return sorted.map((t) => ({ ...t, rank: rank.get(t) ?? sorted.length, score: scoreOf(t) }));
  }, [teams, scores, ranked]);
  const mine = useMemo(() => new Set(myTeamIds), [myTeamIds]);
  const isMine = useCallback((r: Row) => mine.has(r.id), [mine]);

  // Not for a tile race: its order is first to the finish, so score gaps mean nothing there.
  const gap = useMemo(
    () => (ranked ? null : gapToPlaceAbove(rows, (r) => mine.has(r.id), (r) => r.score.score)),
    [rows, mine, ranked],
  );
  const myUnit = rows.find((r) => mine.has(r.id))?.score.unit === 'pts' ? 'points' : 'tiles';

  const memberCount = teamsMode ? (id: number) => members[id]?.length ?? 0 : undefined;

  if (rows.length === 0) return <p className="py-8 text-center text-text-muted">{teamsMode ? 'No teams yet.' : 'Nobody has joined yet.'}</p>;

  return (
    <div>
      <p className="mb-3 text-xs text-text-muted">
        {teamsMode ? `${rows.length.toLocaleString()} teams` : `${rows.length.toLocaleString()} players, each on their own`}
      </p>
      <CrowdList
        rows={rows}
        always
        noun={noun}
        isMine={isMine}
        namesOf={(r) => (teamsMode ? [r.name, ...(members[r.id] ?? [])] : r.name)}
        mineMoreWords={teamsMode ? 'of your teams' : 'of your accounts'}
        note={gap && (
          <p className="mt-1.5 text-[11px] text-accent-green-light">
            {gap.toPass.toLocaleString()} more {gap.toPass === 1 ? myUnit.replace(/s$/, '') : myUnit} to pass #{gap.aboveRank}.
          </p>
        )}
        render={(list) => (
          <div className="overflow-hidden rounded-xl border border-card-border">
            {list.map((r) => <StandingRow key={r.id} row={r} eventId={eventId} pointsMode={pointsMode} mine={mine.has(r.id)} memberCount={memberCount} line={teamLines?.[r.id]} />)}
          </div>
        )}
      />
    </div>
  );
}

function StandingRow({ row, eventId, pointsMode, mine, memberCount, line }: { line?: string; row: Row; eventId: number; pointsMode?: boolean; mine: boolean; memberCount?: (id: number) => number }) {
  const s = row.score;
  const medal = row.rank <= 3 && s.score > 0 ? MEDALS[row.rank - 1] : null;
  return (
    <ClanLink
      href={`/events/${eventId}/teams/${row.id}`}
      className={`grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3 border-b border-card-border/60 px-3 py-2 transition-colors last:border-b-0 hover:bg-card-bg-hover ${
        mine ? 'bg-gradient-to-r from-accent-green/20 to-card-bg shadow-[inset_3px_0_0_#34d058]' : 'bg-card-bg'
      }`}
    >
      <span className="text-center font-mono text-xs text-text-muted">{medal ?? `#${row.rank}`}</span>
      <span className="min-w-0">
        <span className="flex items-center gap-2 text-sm">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
          <span title={row.name} className={`truncate ${mine ? 'font-bold' : 'font-medium'}`}>{row.name}</span>
          {memberCount && (
            <span className="shrink-0 text-[11px] text-text-muted">
              {memberCount(row.id)} member{memberCount(row.id) === 1 ? '' : 's'}
            </span>
          )}
          {mine && <span className="shrink-0 text-[10px] uppercase tracking-wide text-accent-green-light">{memberCount ? 'your team' : 'you'}</span>}
        </span>
        {line && <span className="mt-0.5 block text-[11px] text-text-muted">{line}</span>}
        <span className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-brown-dark">
          <span className="block h-full rounded-full" style={{ width: `${s.pct}%`, backgroundColor: row.color }} />
        </span>
      </span>
      <span className="whitespace-nowrap text-right">
        <span className="font-mono text-sm font-bold tabular-nums">{s.score.toLocaleString()}</span>
        <span className="text-xs text-text-muted">/{s.total.toLocaleString()}{pointsMode ? ' pts' : ''}</span>
        {s.bonusScore > 0 && <span title={bonusSources(s)} className="ml-1 text-[10px] text-purple-200">+{s.bonusScore}</span>}
      </span>
    </ClanLink>
  );
}
