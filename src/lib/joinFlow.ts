/**
 * One way in: how somebody goes from signing up to playing on a team, as five steps.
 *
 * Sign-ups, approval, the entry fee and team placement used to be set and worked in three places
 * (the Sign-ups tab, the Teams & Draft tab and Settings) even though they are one journey. This
 * describes that journey once, so the staff tab, the settings and the player's own join card all
 * say the same thing in the same order.
 *
 * PURE: no database import, so client components and tests can use it.
 */
import { formatGp } from '@/lib/adminEventsFormat';
import { placementOf, type TeamPlacement } from '@/lib/teamPlacement';

export type JoinStepKey = 'join' | 'ok' | 'pay' | 'team' | 'play';

export interface JoinFlowEvent {
  signupsEnabled?: boolean | null;
  /** "Straight in": sign-ups are approved as they are made (events.signups_auto_approve). */
  signupsAutoApprove?: boolean | null;
  autoEnroll?: string | null;
  signupFee?: number | null;
  guestSignupFee?: number | null;
  teamPlacement?: string | null;
  teamFormation?: string | null;
  startDate?: string | null;
}

export interface JoinStep {
  key: JoinStepKey;
  /** The short name of the step: Get in, OK, Pay, Team, Play. */
  name: string;
  /** What happens at this step on this event, as staff read it. */
  staff: string;
  /** The same, said to the player. */
  player: string;
  /** A second line, when there is something worth adding. */
  note?: string;
}

/** Players' own words for each team placement. */
const TEAM_STAFF: Record<TeamPlacement, string> = {
  auto: 'Anvil puts them on the smallest team',
  pick: 'They pick a team when they sign up',
  draft: 'Captains draft them, or you place them',
  solo: 'Everyone plays for themselves',
};
const TEAM_PLAYER: Record<TeamPlacement, string> = {
  auto: 'Anvil puts you on the smallest team',
  pick: 'You pick your team when you sign up',
  draft: 'Captains draft you onto a team',
  solo: 'You play for yourself',
};

/** "Thu Dec 11" from an ISO date; null when there is none or it does not parse. */
export function shortDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso.includes('T') || iso.endsWith('Z') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function joinSteps(event: JoinFlowEvent): JoinStep[] {
  const signups = event.signupsEnabled !== false;
  const straight = signups && !!event.signupsAutoApprove;
  const placement = placementOf(event);
  const perClan = event.teamFormation === 'per_clan';
  const day = shortDay(event.startDate);
  const steps: JoinStep[] = [
    {
      key: 'join',
      name: 'Get in',
      staff: signups ? 'Players sign up' : 'Staff add them',
      player: signups ? 'Sign up' : 'Staff add you',
      note: event.autoEnroll ? 'Clan members with the plugin are added too' : undefined,
    },
    {
      key: 'ok',
      name: 'OK',
      staff: !signups ? 'Nothing to OK' : straight ? 'Straight in, no OK' : 'Staff OK each one',
      player: straight ? 'You are in straight away' : 'Staff OK you',
      note: signups && !straight ? 'Invite links skip this' : undefined,
    },
  ];
  if (event.signupFee) {
    const guest = event.guestSignupFee != null && event.guestSignupFee !== event.signupFee ? `, guests ${formatGp(event.guestSignupFee)}` : '';
    steps.push({
      key: 'pay',
      name: 'Pay',
      staff: `${formatGp(event.signupFee)} entry${guest}`,
      player: `Pay the ${formatGp(event.signupFee)} entry in game`,
      note: 'Staff mark it paid',
    });
  }
  steps.push({
    key: 'team',
    name: 'Team',
    staff: perClan ? 'Their clan is their team' : TEAM_STAFF[placement],
    player: perClan ? 'You play for your clan' : TEAM_PLAYER[placement],
    note: placement === 'draft' && !perClan && day ? `Before ${day}` : undefined,
  });
  steps.push({
    key: 'play',
    name: 'Play',
    staff: day ? `Starts ${day}` : 'No start date yet',
    player: day ? `Starts ${day}` : 'Start date to come',
    note: 'Teams lock when it starts',
  });
  return steps;
}

/** The whole journey in one sentence, for the top of the join card and the sign-up form. */
export function joinSentence(event: JoinFlowEvent): string {
  const placement = placementOf(event);
  const parts: string[] = [event.signupsEnabled === false ? 'Staff add you' : event.signupsAutoApprove ? 'Sign up and you are in' : 'Sign up and staff OK you'];
  if (event.signupFee) parts.push(`pay the ${formatGp(event.signupFee)} entry in game`);
  if (event.teamFormation === 'per_clan') parts.push('you play for your clan');
  else if (placement === 'auto') parts.push('Anvil puts you on the smallest team');
  else if (placement === 'pick') parts.push('your team is the one you pick');
  else if (placement === 'draft') parts.push('captains draft the teams' + (shortDay(event.startDate) ? ` before ${shortDay(event.startDate)}` : ''));
  if (parts.length === 1) return parts[0] + '.';
  return `${parts.slice(0, -1).join(', ')}, then ${parts[parts.length - 1]}.`;
}

/** What staff still have to do at each step. Counts of zero are dropped by the caller. */
export interface JoinCounts {
  signedUp: number;
  waiting: number;
  notPaid: number;
  noTeam: number;
}

export interface SignupLike {
  status: string;
  fee?: { status: string } | null;
}
export interface PlayerLike {
  teamId: number | null;
}

/** Fee statuses that need nothing more from staff: cleared, or given back. */
export const PAID = new Set(['confirmed', 'refunded']);

export function joinCounts(event: JoinFlowEvent, signups: readonly SignupLike[], players: readonly PlayerLike[]): JoinCounts {
  const live = signups.filter((s) => s.status === 'pending' || s.status === 'approved');
  const teamsMatter = placementOf(event) !== 'solo' && event.teamFormation !== 'per_clan';
  return {
    signedUp: live.length,
    waiting: live.filter((s) => s.status === 'pending').length,
    notPaid: event.signupFee ? live.filter((s) => s.status === 'approved' && s.fee && !PAID.has(s.fee.status)).length : 0,
    noTeam: teamsMatter ? players.filter((p) => p.teamId == null).length : 0,
  };
}

/** The viewer's own place on the way in, for the join card on the event page. */
export interface MyJoin {
  /** Their sign-up's status, or null when they have not signed up (or withdrew). */
  status: 'pending' | 'approved' | 'rejected' | null;
  /** Their fee's status (signup_fees), or null when they owe none. */
  feeStatus: string | null;
  /** The team they are on, when they are on one. */
  teamName: string | null;
  /** The draft is running now. */
  drafting: boolean;
}

export interface MyStep {
  key: JoinStepKey;
  name: string;
  /** Where they are at this step, in their words. */
  line: string;
  done: boolean;
}

/**
 * Each step as it stands for this one player, and the step they are on now (null once every step
 * before Play is done). Signed out or not signed up reads as the general journey with Get in first.
 */
export function myJourney(event: JoinFlowEvent, me: MyJoin): { steps: MyStep[]; now: JoinStepKey | null } {
  const placement = placementOf(event);
  const perClan = event.teamFormation === 'per_clan';
  const noTeams = perClan || placement === 'solo';
  const inIt = me.status === 'pending' || me.status === 'approved';
  const okd = me.status === 'approved';
  const paid = me.feeStatus == null || PAID.has(me.feeStatus);
  const base = joinSteps(event);
  const steps: MyStep[] = base.map((s) => {
    switch (s.key) {
      case 'join':
        return { key: s.key, name: s.name, line: inIt ? 'Signed up' : event.signupsEnabled === false ? 'Staff add you' : 'Not signed up yet', done: inIt };
      case 'ok':
        return {
          key: s.key,
          name: s.name,
          line: event.signupsAutoApprove ? 'Straight in' : okd ? 'Staff OK’d you' : inIt ? 'Waiting for staff to OK you' : 'Staff OK each sign-up',
          done: okd,
        };
      case 'pay': {
        const line = !inIt
          ? s.player
          : me.feeStatus == null || PAID.has(me.feeStatus)
            ? 'Paid'
            : me.feeStatus === 'reported' || me.feeStatus === 'collected'
              ? 'Marked paid, staff are checking it'
              : me.feeStatus === 'disputed'
                ? 'Staff have a question about your payment'
                : s.player;
        return { key: s.key, name: s.name, line, done: inIt && paid };
      }
      case 'team': {
        if (noTeams) return { key: s.key, name: s.name, line: s.player, done: okd };
        if (me.teamName) return { key: s.key, name: s.name, line: `On ${me.teamName}`, done: true };
        const line = me.drafting && okd ? 'In the draft pool, captains are picking now' : s.player;
        return { key: s.key, name: s.name, line, done: false };
      }
      default:
        return { key: s.key, name: s.name, line: s.player, done: false };
    }
  });
  const now = inIt ? (steps.find((s) => !s.done && s.key !== 'play')?.key ?? null) : 'join';
  return { steps, now };
}
