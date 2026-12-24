// The ONE thing an event wants from its admin right now — the forge panel at the top of the event
// home. Every stage of an event has work that moves it forward; this names the next piece of it in
// plain words, with a single action, so an admin never has to work out what comes next.
//
// Pure (no `@/` imports): tests/event-next-step.test.ts runs it directly.

export type EventStage = 'build' | 'run' | 'wrap';

export interface NextStepInput {
  stage: EventStage;
  /** What this board calls its entries, singular and plural ("task"/"tasks", "tile"/"tiles"). */
  noun: { one: string; many: string };
  startDate: string | null;
  endDate: string | null;
  tileCount: number;
  expectedTiles: number;
  teamCount: number;
  assignedPlayers: number;
  signupCount: number;
  pendingSignups: number;
  /** Proofs the system flagged for a human look (submissions.flaggedReason). */
  flaggedProofs: number;
  payoutCount: number;
  unpaidPayouts: number;
  /** Readiness blockers (lib/eventReadiness), already sentences. */
  blockers: string[];
  /** Individual boards (a ladder) have no teams to make. */
  individual: boolean;
  /**
   * The board's Team placement (lib/teamPlacement). With 'auto' or 'solo' the teams are made from
   * sign-ups, so having none before the first sign-up is expected, not a gap to fill by hand.
   */
  placement?: string | null;
  /** A tile race: its tiles are written on the race map, where the roads are laid out too. */
  race?: boolean;
  /**
   * The clan uses surveys and this board has none yet — the wrap-up mentions it. Optional, so it is a
   * line in the last step rather than a step of its own that would sit there until somebody made one.
   */
  surveyMissing?: boolean;
}

export type NextStepAction =
  | { kind: 'link'; label: string; tab: string }
  /** Copy a member-facing link to this event: `/events/<id>/<path>`. */
  | { kind: 'copy'; label: string; path: string }
  | { kind: 'start'; label: string }
  /** Seat everyone waiting in the pool the way the board's Team placement seats a sign-up. */
  | { kind: 'team-up'; label: string }
  | { kind: 'none' };

/**
 * Which of the decisions below was taken. Stable, so the guide strip (lib/guidedFlows/runEvent) can
 * place the same answer on its list of steps without reading the wording.
 */
export type NextStepKey =
  | 'tiles'
  | 'approve'
  | 'share'
  | 'teams'
  | 'dates'
  | 'blocked'
  | 'ready'
  | 'proofs'
  | 'running'
  | 'prizes-set'
  | 'prizes-pay'
  | 'wrapped';

export interface NextStep {
  key: NextStepKey;
  title: string;
  body: string;
  action: NextStepAction;
  /** A quieter second way to do the same job, shown as a link beside the action. */
  alt?: { label: string; tab: string };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
}

/** What "Team everyone up" does, per placement. Said the same on the strip and the Teams page. */
export const TEAM_UP_HOW = {
  auto: 'Team everyone up and each person joins the team with the fewest players.',
  solo: 'Team everyone up and each player gets their own entry.',
} as const;

export function nextStep(e: NextStepInput): NextStep {
  if (e.stage === 'build') {
    if (e.expectedTiles > 0 && e.tileCount < e.expectedTiles && e.race) {
      // A race is built on its map: the roads' shape first, then each tile written in place.
      const left = e.expectedTiles - e.tileCount;
      return {
        key: 'tiles',
        title: e.tileCount === 0 ? 'Lay out your race' : `Write ${plural(left, `more ${e.noun.one}`, `more ${e.noun.many}`)}`,
        body:
          e.tileCount === 0
            ? `Pick the shape of the roads (one straight road, or roads that split and meet again), then click each ${e.noun.one} on the map and type its task (“zenyte shard”, “100 zulrah”).`
            : `${e.tileCount} of ${e.expectedTiles} are written. The blank ones are the dashed ${e.noun.many} on the map.`,
        action: { kind: 'link', label: 'Open the race map', tab: 'tiles?view=map' },
        alt: { label: 'or fill it from a list', tab: 'tiles?view=list' },
      };
    }
    if (e.expectedTiles > 0 && e.tileCount < e.expectedTiles) {
      const left = e.expectedTiles - e.tileCount;
      return {
        key: 'tiles',
        title: e.tileCount === 0 ? `Add your ${e.noun.many}` : `Add ${plural(left, `more ${e.noun.one}`, `more ${e.noun.many}`)}`,
        body:
          e.tileCount === 0
            ? `Click a ${e.noun.one} and type the task (“zenyte shard”, “100 zulrah”) and it’s set up to track itself. Or fill the whole board from the task library in one go.`
            : `${e.tileCount} of ${e.expectedTiles} are written. Finish the board before you open sign-ups.`,
        action: { kind: 'link', label: e.tileCount === 0 ? `Add ${e.noun.many}` : `Finish the ${e.noun.many}`, tab: 'tiles' },
      };
    }
    if (e.pendingSignups > 0) {
      return {
        key: 'approve',
        title: `Approve ${plural(e.pendingSignups, 'sign-up', 'sign-ups')}`,
        body: 'People are waiting to hear if they’re in. Approve them before you make teams.',
        action: { kind: 'link', label: 'Review sign-ups', tab: 'players' },
      };
    }
    const formsFromSignups = e.placement === 'auto' || e.placement === 'solo';
    if (!e.individual && e.signupCount === 0 && (e.teamCount === 0 || (formsFromSignups && e.assignedPlayers === 0))) {
      // Sign-ups are open from the moment an event exists, so "open" them was a step with nothing to
      // press. What's actually missing is people knowing where to go.
      return {
        key: 'share',
        title: 'Share the sign-up link',
        body: formsFromSignups
          ? 'The board is ready and sign-ups are open. Post the link in your Discord: teams are made from sign-ups, so you do not build them yourself. The event can start once someone has signed up.'
          : 'The board is ready and sign-ups are open. Post the link in your Discord, then make teams from who signs up.',
        action: { kind: 'copy', label: 'Copy sign-up link', path: 'signup' },
      };
    }
    // A ladder plays without teams on screen, but each player still scores through one of their own: people
    // waiting without theirs are the one thing left to seat.
    const seatIndividuals = e.individual && formsFromSignups && e.signupCount > 0;
    if ((!e.individual || seatIndividuals) && (e.teamCount === 0 || e.assignedPlayers === 0)) {
      // Sign-ups normally land on a team by themselves here. These did not (they came in before the
      // placement was set, say), so the one job left is to seat them, and the button does it.
      if (formsFromSignups) {
        return {
          key: 'teams',
          title: 'Team everyone up',
          body: `${plural(e.signupCount, 'person has', 'people have')} signed up but nobody is on a team yet. ${TEAM_UP_HOW[e.placement === 'solo' ? 'solo' : 'auto']}`,
          action: { kind: 'team-up', label: 'Team everyone up' },
        };
      }
      return {
        key: 'teams',
        title: 'Make the teams',
        body:
          e.teamCount === 0
            ? `${plural(e.signupCount, 'person has', 'people have')} signed up. Create the teams, then draft or place players.`
            : 'The teams exist but nobody is on one yet. Run the draft or place players by hand.',
        action: { kind: 'link', label: 'Make teams', tab: 'players' },
      };
    }
    if (!e.startDate) {
      return {
        key: 'dates',
        title: 'Pick the dates',
        body: 'Everything is ready except when it runs. Set a start and end, or start it right now.',
        action: { kind: 'link', label: 'Set the dates', tab: 'settings#schedule' },
      };
    }
    if (e.blockers.length > 0) {
      return {
        key: 'blocked',
        title: 'Almost ready',
        body: `It can’t start yet: ${e.blockers[0]}.`,
        action: { kind: 'link', label: 'Fix it', tab: 'players' },
      };
    }
    return {
      key: 'ready',
      title: `Ready. It starts on ${day(e.startDate)}`,
      body: 'Nothing left to do. It opens by itself on schedule, or you can start it now.',
      action: { kind: 'start', label: 'Start now' },
    };
  }

  if (e.stage === 'run') {
    if (e.flaggedProofs > 0) {
      return {
        key: 'proofs',
        title: `Check ${plural(e.flaggedProofs, 'proof', 'proofs')}`,
        body: 'Most things count by themselves through the plugin. These were flagged for a human look.',
        action: { kind: 'link', label: 'Check proofs', tab: 'proofs' },
      };
    }
    return {
      key: 'running',
      title: 'It’s running',
      body: e.endDate
        ? `Nothing needs you right now. It ends on ${day(e.endDate)}.`
        : 'Nothing needs you right now. It has no end date, so it runs until you press “End event now” under Live activity.',
      action: { kind: 'link', label: 'See the standings', tab: 'stats' },
    };
  }

  // wrap
  if (e.flaggedProofs > 0) {
    return {
      key: 'proofs',
      title: `Check ${plural(e.flaggedProofs, 'proof', 'proofs')} before paying out`,
      body: 'Settle anything flagged first, so the final standings are right.',
      action: { kind: 'link', label: 'Check proofs', tab: 'proofs' },
    };
  }
  if (e.payoutCount === 0) {
    return {
      key: 'prizes-set',
      title: 'Set the prizes',
      body: 'The event is over. Decide who gets what, then mark each prize paid as you hand it out.',
      action: { kind: 'link', label: 'Set prizes', tab: 'payouts' },
    };
  }
  if (e.unpaidPayouts > 0) {
    return {
      key: 'prizes-pay',
      title: `Pay ${plural(e.unpaidPayouts, 'prize', 'prizes')}`,
      body: 'Hand out the gp in game, then mark each one paid.',
      action: { kind: 'link', label: 'Pay prizes', tab: 'payouts' },
    };
  }
  // Not "nothing left": proof screenshots leave storage 90 days after the end (lib/eventMediaRetention)
  // and the archive card at the bottom of this page was the only place that said so.
  return {
    key: 'wrapped',
    title: 'All wrapped up',
    body:
      'Prizes are paid. Proof screenshots are deleted 90 days after the end, so download the archive if you want to keep them.' +
      (e.surveyMissing ? ' Want feedback? Add a short survey on the Survey tab — players answer it on the event page.' : ''),
    action: { kind: 'link', label: 'Download the archive', tab: '#archive' },
  };
}
