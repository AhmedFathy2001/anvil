// The game modes' end-of-event awards, said as recap awards (lib/recapAward) so the recap page, the
// end post, Wrapped and the admin overview show them beside the rest. Pure: the pickers live with
// each mode (eliminationAwards, battleshipAwards, territoryAwards); lib/eventRecap loads their
// inputs and adds what these return. Each award carries a game-art icon, never an emoji.

import { MODE_AWARD_ICONS, plural, teamEntry, type RecapAward, type RecapEntry } from '@/lib/recapAward';
import type { EliminationAwards } from '@/lib/gameModes/elimination';
import type { BattleshipAwards } from '@/lib/gameModes/battleship';
import type { TerritoryAwards } from '@/lib/gameModes/territory';
import { regionName } from '@/lib/gameModes/territoryMap';

type TeamOf = (teamId: number) => { name: string; color: string | null } | undefined;

function ranked(key: string, icon: string, title: string, blurb: string, entries: RecapEntry[]): RecapAward | null {
  if (!entries.length) return null;
  return { key, icon, title, blurb, winner: entries[0], runnersUp: entries.slice(1, 3) };
}

const present = (a: RecapAward | null): a is RecapAward => a != null;

/** "round 2", or "the final" for the last round. */
function roundWords(round: number, finalRound: number): string {
  return round === finalRound ? 'the final' : `round ${round}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function eliminationRecapAwards(
  a: EliminationAwards,
  ctx: { finalRound: number; teamOf: TeamOf; personOf: (participantId: number) => { name: string } | undefined },
): RecapAward[] {
  const clutch = ranked(
    'clutch-survivor',
    MODE_AWARD_ICONS.clutchSurvivor,
    'Clutch survivor',
    'Stayed above the red line by the smallest margin at a cut',
    a.clutch.map((c) =>
      teamEntry(ctx.teamOf(c.teamId), c.margin, c.margin === 0 ? 'through on the tie-break' : `${plural(c.margin, 'point')} clear`, `At the end of round ${c.round}`),
    ),
  );
  const biggest = ranked(
    'biggest-round',
    MODE_AWARD_ICONS.biggestRound,
    'Biggest round',
    'Most points in a single round',
    a.biggestRound.map((b) => teamEntry(ctx.teamOf(b.teamId), b.points, plural(b.points, 'point'), cap(roundWords(b.round, ctx.finalRound)))),
  );
  const travelled = ranked(
    'travelled-furthest',
    MODE_AWARD_ICONS.travelledFurthest,
    'Travelled furthest',
    'Knocked out, joined another team and went furthest after',
    a.travelled.flatMap((t) => {
      const person = ctx.personOf(t.participantId);
      if (!person) return [];
      const team = ctx.teamOf(t.teamId);
      const reach = t.reach === 'won' ? 'won the final' : t.reach === 'final' ? 'reached the final' : `lasted to round ${t.reachRound}`;
      return [{
        name: person.name,
        teamName: team?.name ?? null,
        teamColor: team?.color ?? null,
        value: t.rounds,
        valueLabel: `${plural(t.rounds, 'more round')}`,
        detail: `Joined ${team?.name ?? 'a team'} after round ${t.joinedRound}, ${reach}`,
      }];
    }),
  );
  return [clutch, biggest, travelled].filter(present);
}

/**
 * Battleship's awards. Sharpshooter and Shipwright are per person and built by the recap from
 * battleshipCredits (they need its per-person merge); this says the team one, Last ship standing:
 * the one fleet still afloat, or, when every fleet went down, the one that went down last. Several
 * fleets afloat at the end is no "last ship", so no award.
 */
export function battleshipTeamAwards(a: BattleshipAwards, ctx: { teamOf: TeamOf }): RecapAward[] {
  const l = a.lastAfloat;
  if (!l || l.teamsAfloat > 1) return [];
  const entry = l.afloat > 0
    ? teamEntry(ctx.teamOf(l.teamId), l.afloat, `${plural(l.afloat, 'ship')} afloat`, 'The last fleet on the water')
    : teamEntry(ctx.teamOf(l.teamId), 0, 'last to go down', 'Every fleet sank; theirs held out longest');
  return [{ key: 'last-ship-standing', icon: MODE_AWARD_ICONS.lastShipStanding, title: 'Last ship standing', blurb: 'The fleet that outlasted the rest', winner: entry, runnersUp: [] }];
}

export const SHARPSHOOTER = { key: 'sharpshooter', icon: MODE_AWARD_ICONS.sharpshooter, title: 'Sharpshooter', blurb: 'Finished the squares that landed the most hits' } as const;
export const SHIPWRIGHT = { key: 'shipwright', icon: MODE_AWARD_ICONS.shipwright, title: 'Shipwright', blurb: 'Patched the most damage on their own fleet' } as const;

/** "3 days" past two days, else "17 hours". */
export function holdLength(hours: number): string {
  if (hours >= 48) return plural(Math.round(hours / 24), 'day');
  return plural(Math.max(1, Math.round(hours)), 'hour');
}

export function territoryRecapAwards(a: TerritoryAwards, ctx: { teamOf: TeamOf }): RecapAward[] {
  const out: RecapAward[] = [];
  if (a.longestHold) {
    out.push({
      key: 'longest-hold',
      icon: MODE_AWARD_ICONS.longestHold,
      title: 'Longest hold',
      blurb: 'Held one region the longest without losing it',
      winner: teamEntry(ctx.teamOf(a.longestHold.teamId), a.longestHold.hours, holdLength(a.longestHold.hours), regionName(a.longestHold.region)),
      runnersUp: [],
    });
  }
  if (a.mostCaptures) {
    out.push({
      key: 'most-captures',
      icon: MODE_AWARD_ICONS.mostCaptures,
      title: 'Most captures',
      blurb: 'Took the most regions',
      winner: teamEntry(ctx.teamOf(a.mostCaptures.teamId), a.mostCaptures.count, `${plural(a.mostCaptures.count, 'region')} taken`),
      runnersUp: [],
    });
  }
  if (a.lastSteal) {
    out.push({
      key: 'last-minute-steal',
      icon: MODE_AWARD_ICONS.lastSteal,
      title: 'Last-minute steal',
      blurb: 'The last region taken in the final hour',
      winner: teamEntry(ctx.teamOf(a.lastSteal.teamId), a.lastSteal.minutesLeft, `${plural(a.lastSteal.minutesLeft, 'minute')} to spare`, regionName(a.lastSteal.region)),
      runnersUp: [],
    });
  }
  return out;
}
