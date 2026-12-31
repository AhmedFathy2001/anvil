// How big a team to plan tiles for. Pure.
//
// While people are still signing up, players so far over teams says who has turned up, not who will
// play: five early sign-ups on three teams read as a team of one, and a 300-tile hunt came out sized
// for a single player. Until the line-up is settled the size is a question, with a sensible guess.

export interface TeamSizeFacts {
  /** Players on teams, or approved sign-ups before there are any. */
  players: number;
  teams: number;
  /** The most a team takes, where the host set one. */
  cap?: number | null;
  signupsEnabled: boolean;
  signupDeadline: string | null;
  startDate: string | null;
  /** 'none' | 'live' | 'done'-ish; anything finished means the teams are made. */
  draftDone?: boolean;
}

const past = (iso: string | null, now: number) => iso != null && Date.parse(iso) <= now;

/** The real players per team, or null while the line-up can still change. */
export function settledTeamSize(f: TeamSizeFacts, now: number): number | null {
  if (f.teams <= 0 || f.players <= 0) return null;
  const settled = past(f.startDate, now) || past(f.signupDeadline, now) || !!f.draftDone;
  return settled ? f.players / f.teams : null;
}

/** What to start the "Players on a team" question at while it isn't settled. */
export function guessTeamSize(f: TeamSizeFacts, fallback: number): number {
  if (f.cap && f.cap > 0) return f.cap;
  const soFar = f.teams > 0 ? Math.round(f.players / f.teams) : 0;
  // Staff fill the teams by hand: what they have built so far is a fair sign, bar the very first few.
  if (!f.signupsEnabled && soFar >= 2) return soFar;
  return Math.max(soFar, fallback);
}
