/**
 * The Board's Manage "Needs a look" bar (app/admin/events/[eventId] OverviewClient): while an event runs,
 * one row of counts of what a host has to deal with, each linking to where it's dealt with. Only things
 * a person can clear count, and an item leaves the bar when its count reaches zero.
 *
 * Pure: the page gathers the facts (./needsALookDb), this words them. Credits that don't add up are
 * counted on the page itself (components/CreditIntegrityPanel) and joined in there.
 */

export interface NeedsALookItem {
  key: string;
  count: number;
  /** "4 proofs to check": the count is part of the words. */
  label: string;
  href: string;
  /** Who or what, for the tooltip: "Red Runners, Blue Bolters". */
  detail?: string;
  /** A deadline is close (an elimination cut): drawn in red. */
  urgent?: boolean;
}

export interface NeedsALookFacts {
  eventId: number;
  flaggedProofs: number;
  pendingSignups: number;
  /** Players on the board with no team, on a team board. */
  playersWithoutTeam: number;
  /** A race: teams still racing with no new tile for STUCK_HOURS. */
  stuckTeams: { name: string; hours: number }[];
  /** An elimination: teams below the red line when the cut is close. */
  belowLine: { names: string[]; hoursLeft: number } | null;
}

/** How long a race team goes without a tile before the host is told. */
export const STUCK_HOURS = 20;
/** How close an elimination cut must be before the teams under the line show. */
export const CUT_WARNING_HOURS = 3;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "20h" up to two days, then "3 days". */
const span = (hours: number) => (hours < 48 ? `${Math.floor(hours)}h` : plural(Math.floor(hours / 24), 'day', 'days'));

export function needsALookItems(f: NeedsALookFacts): NeedsALookItem[] {
  const base = `/admin/events/${f.eventId}`;
  const items: NeedsALookItem[] = [];
  if (f.belowLine && f.belowLine.names.length > 0) {
    const h = Math.max(1, Math.ceil(f.belowLine.hoursLeft));
    items.push({
      key: 'below-line',
      count: f.belowLine.names.length,
      label: `${plural(f.belowLine.names.length, 'team', 'teams')} below the red line, cut in ${plural(h, 'hour', 'hours')}`,
      href: `/events/${f.eventId}`,
      detail: f.belowLine.names.join(', '),
      urgent: true,
    });
  }
  if (f.flaggedProofs > 0) {
    items.push({ key: 'proofs', count: f.flaggedProofs, label: plural(f.flaggedProofs, 'proof to check', 'proofs to check'), href: `${base}/proofs` });
  }
  if (f.stuckTeams.length > 0) {
    const most = Math.max(...f.stuckTeams.map((t) => t.hours));
    items.push({
      key: 'stuck',
      count: f.stuckTeams.length,
      label: `${plural(f.stuckTeams.length, 'team', 'teams')} with no new tile in ${span(most)}`,
      href: `${base}/players`,
      detail: f.stuckTeams.map((t) => `${t.name} (${span(t.hours)})`).join(', '),
    });
  }
  if (f.playersWithoutTeam > 0) {
    items.push({ key: 'no-team', count: f.playersWithoutTeam, label: plural(f.playersWithoutTeam, 'player not on a team', 'players not on a team'), href: `${base}/players` });
  }
  if (f.pendingSignups > 0) {
    items.push({ key: 'signups', count: f.pendingSignups, label: plural(f.pendingSignups, 'sign-up waiting', 'sign-ups waiting'), href: `${base}/signups` });
  }
  return items;
}

/**
 * Race teams still racing whose last tile (or the start) was STUCK_HOURS or more ago. A team that has
 * reached the finish is done, not stuck.
 */
export function stuckRaceTeams(args: {
  teams: { id: number; name: string }[];
  /** Each completion's team, time and whether its tile is a finish. */
  completions: { teamId: number; at: number; finish: boolean }[];
  startMs: number;
  nowMs: number;
}): { name: string; hours: number }[] {
  const out: { name: string; hours: number }[] = [];
  for (const t of args.teams) {
    const mine = args.completions.filter((c) => c.teamId === t.id);
    if (mine.some((c) => c.finish)) continue;
    const last = Math.max(args.startMs, ...mine.map((c) => c.at));
    const hours = (args.nowMs - last) / 3_600_000;
    if (hours >= STUCK_HOURS) out.push({ name: t.name, hours });
  }
  return out.sort((a, b) => b.hours - a.hours);
}
