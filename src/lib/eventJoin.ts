// What a row on the events page says about joining, and what it puts under "Needs you".
//
// One vocabulary for everything a clan runs: a board event of any mode, a weekly competition of any
// kind, and a clan event (a mass, a hangout). Each has its own rules for who gets in, so each has its
// own function here, and all of them answer in the same two shapes: a JOIN LINE ("You can join") and
// a list of TO-DOS, each with the one button that deals with it.
//
// The facts come from lib/viewerJoin, which asks the same authorities the forms themselves obey
// (lib/signup, lib/eventAccess, lib/weeklySignups, lib/clanEventModules). Nothing here decides who may
// enter; it only words what those said.
//
// Pure (no `@/` imports), so tests/event-join.test.ts runs without a database.

import { formatGp } from './adminEventsFormat.ts';
import { spanText } from './competitionRows.ts';
import { parseStamp } from './dbTime.ts';

export interface JoinLine {
  text: string;
  /** Something they can act on now, drawn brighter than a closed door. */
  open: boolean;
}

export type TodoKind = 'shot' | 'draft' | 'fee' | 'signup';

export interface RowTodo {
  kind: TodoKind;
  /** What is waiting: 'Sign-ups are open, 2m gp entry'. */
  text: string;
  /** The button. */
  action: string;
  href: string;
}

/** The viewer's part in a row, beyond their team: a captain, or playing as a guest. */
export type RowTag = 'Captain' | 'Guest';

export interface RowJoin {
  join: JoinLine | null;
  todos: RowTodo[];
  tags: RowTag[];
}

const open = (text: string): JoinLine => ({ text, open: true });
const shut = (text: string): JoinLine => ({ text, open: false });
const entry = (fee: number | null | undefined) => (fee && fee > 0 ? `, ${formatGp(fee)} gp entry` : '');

export type EntryAnswer = 'yes' | 'ask' | 'banned' | 'invite-only';

export interface BoardJoinInput {
  href: string;
  live: boolean;
  signedIn: boolean;
  /** On a team, in the pool, or holding a live sign-up. */
  inIt: boolean;
  signupStatus: string | null;
  /** lib/signup signupWindowState. */
  window: { open: boolean; reason: 'not_open_yet' | 'closed' | 'event_started' | 'off' | null };
  signupOpensAt: string | null;
  /** lib/eventAccess canEnterEvent, asked only while sign-ups are open and they are not in. */
  answer: EntryAnswer | null;
  /** The event is theirs to be nudged about (lib/eventAccess involvedInEvent), not merely visible. */
  involved: boolean;
  /** An outsider to a streamed event that checks a follow or a subscription first. */
  gated: boolean;
  /** Clan members with the plugin are added by themselves right now. */
  autoAdds: boolean;
  fee: number | null;
  /** What they still owe, when their sign-up is OK'd and unpaid. */
  owes: { amount: number; disputed: boolean } | null;
  /** How long is left to send a starting shot they owe; null when they owe none. */
  shotLeftMs: number | null;
  /** They captain a team here and the draft is running. */
  draft: { onClock: boolean; href: string } | null;
}

export function boardJoin(i: BoardJoinInput, now: number): { join: JoinLine | null; todos: RowTodo[] } {
  const todos: RowTodo[] = [];
  if (i.shotLeftMs != null) {
    todos.push({ kind: 'shot', text: `Send your starting shot in the next ${spanText(i.shotLeftMs)}`, action: 'Send it', href: i.href });
  }
  if (i.draft) {
    todos.push({ kind: 'draft', text: i.draft.onClock ? 'It’s your pick in the draft' : 'The draft is on and you’re a captain', action: 'Open the draft', href: i.draft.href });
  }
  if (i.owes) {
    todos.push({
      kind: 'fee',
      text: i.owes.disputed ? 'Staff have a question about your entry payment' : `Pay the ${formatGp(i.owes.amount)} gp entry in game`,
      action: i.owes.disputed ? 'See it' : 'How to pay',
      href: `${i.href}/signup`,
    });
  }
  if (i.inIt) return { join: i.signupStatus === 'pending' ? shut('Staff still have to OK you') : null, todos };
  if (i.signedIn && i.signupStatus === 'rejected') return { join: shut('Staff turned down your sign-up'), todos };

  if (i.live || i.window.reason === 'event_started') {
    if (!i.signedIn) return { join: null, todos };
    return { join: shut(i.autoAdds ? 'Members with the plugin are still added' : 'Already started'), todos };
  }
  if (i.window.reason === 'off') return { join: shut(i.autoAdds ? 'Members with the plugin are added' : 'Staff add the players'), todos };
  if (i.window.reason === 'not_open_yet') {
    const at = parseStamp(i.signupOpensAt);
    return { join: shut(at !== null && at > now ? `Sign-ups open in ${spanText(at - now)}` : 'Sign-ups aren’t open yet'), todos };
  }
  if (!i.window.open) return { join: shut('Sign-ups are closed'), todos };
  if (!i.signedIn) return { join: open('Sign-ups are open'), todos };

  const cost = entry(i.fee);
  if (i.answer === 'banned') return { join: shut('You can’t join this one'), todos };
  if (i.answer === 'invite-only') return { join: shut('Invite only'), todos };
  const asks = i.answer === 'ask';
  // Taking a sign-up back is an answer, so it is not asked again. They can still go back in.
  if (i.involved && i.signupStatus == null) {
    todos.push({
      kind: 'signup',
      text: `Sign-ups are open${cost}`,
      action: asks ? 'Ask to join' : 'Sign up',
      // An outsider is let in from the event's own page; the form is for people already in.
      href: asks ? i.href : `${i.href}/signup`,
    });
  }
  if (asks) return { join: open(`You can ask to join${cost}`), todos };
  return { join: open(i.gated ? 'You can join if you meet its entry rules' : `You can join${cost}`), todos };
}

/** The viewer's standing in the clan whose page this is. */
export type ClanSeat = 'member' | 'guest' | null;

export interface WeekJoinInput {
  href: string;
  signedIn: boolean;
  entered: boolean;
  seat: ClanSeat;
  /** This clan's own competition, and people enter themselves (lib/weeklySignups signupOpen). */
  selfSignup: boolean;
  /** This clan's side: everyone on the roster, or the people staff pick. */
  entrants: 'all' | 'selected';
  /** lib/weeklyGuests: which guests are swept in. */
  guests: 'off' | 'all' | 'alts';
  /** One of their characters is on the roster in the way the automatic entry needs. */
  swept: boolean;
  fee: number | null;
  owes: number | null;
}

export function weekJoin(i: WeekJoinInput): { join: JoinLine | null; todos: RowTodo[] } {
  const todos: RowTodo[] = [];
  if (i.owes) todos.push({ kind: 'fee', text: `Pay the ${formatGp(i.owes)} gp entry in game`, action: 'How to pay', href: i.href });
  if (i.entered) return { join: null, todos };
  if (i.selfSignup) {
    if (!i.signedIn) return { join: open('Sign-ups are open'), todos };
    if (!i.seat) return { join: shut('Members and guests only'), todos };
    const cost = entry(i.fee);
    if (i.seat === 'member') todos.push({ kind: 'signup', text: `Sign-ups are open${cost}`, action: 'Sign up', href: i.href });
    return { join: open(`You can join${cost}`), todos };
  }
  if (!i.signedIn) return { join: null, todos };
  if (i.entrants === 'selected') return { join: shut('Staff pick who plays'), todos };
  if (i.seat === 'member' || (i.seat === 'guest' && i.guests === 'all')) return { join: shut(i.swept ? 'You’re added automatically' : 'Ask staff to add you'), todos };
  return { join: shut(i.guests === 'all' ? 'Members and guests only' : 'Members only'), todos };
}

export interface ClanEventJoinInput {
  href: string;
  signedIn: boolean;
  /** A seat or a staff grant in the clan (the door its going and sign-up routes use). */
  insider: boolean;
  seat: ClanSeat;
  /** "I'm going" is on. */
  rsvp: boolean;
  going: boolean;
  signup: { open: boolean; full: boolean; status: string | null; owes: boolean } | null;
  fee: number | null;
}

export function clanEventJoin(i: ClanEventJoinInput): { join: JoinLine | null; todos: RowTodo[] } {
  const todos: RowTodo[] = [];
  const s = i.signup;
  if (!s) {
    if (!i.signedIn) return { join: null, todos };
    if (!i.rsvp) return { join: i.insider ? open('No sign-up, just turn up') : null, todos };
    if (i.going) return { join: null, todos };
    return { join: i.insider ? open('You can join') : shut('Members and guests only'), todos };
  }
  if (s.status === 'pending' || s.status === 'approved') {
    if (s.owes && s.status === 'approved') {
      todos.push({ kind: 'fee', text: `Pay the ${i.fee ? `${formatGp(i.fee)} gp ` : ''}entry in game`, action: 'How to pay', href: i.href });
    }
    return { join: s.status === 'pending' ? shut('The host still has to OK you') : null, todos };
  }
  if (s.status === 'rejected') return { join: shut('The host turned down your sign-up'), todos };
  if (!s.open) return { join: shut('Sign-ups are closed'), todos };
  if (s.full) return { join: shut('It’s full'), todos };
  if (!i.signedIn) return { join: open('Sign-ups are open'), todos };
  if (!i.insider) return { join: shut('Members and guests only'), todos };
  const cost = entry(i.fee);
  if (i.seat !== 'guest' && s.status == null) todos.push({ kind: 'signup', text: `Sign-ups are open${cost}`, action: 'Sign up', href: i.href });
  return { join: open(`You can join${cost}`), todos };
}

/** Guest = every seat they play this one on is a guest's. A member with a guest alt plays as a member. */
export function rowTags(captain: boolean, seatKinds: readonly string[]): RowTag[] {
  const tags: RowTag[] = [];
  if (captain) tags.push('Captain');
  if (seatKinds.length > 0 && seatKinds.every((k) => k !== 'member')) tags.push('Guest');
  return tags;
}

const URGENCY: Record<TodoKind, number> = { shot: 0, draft: 1, fee: 2, signup: 3 };

/** "Needs you", most pressing first: a shot with a clock on it, a draft turn, money owed, then sign-ups by start. */
export function byNeed(a: { todos: RowTodo[]; startDate: string | null }, b: { todos: RowTodo[]; startDate: string | null }): number {
  const rank = (t: RowTodo[]) => Math.min(...t.map((x) => URGENCY[x.kind]));
  const at = (d: string | null) => parseStamp(d) ?? Number.MAX_SAFE_INTEGER;
  return rank(a.todos) - rank(b.todos) || at(a.startDate) - at(b.startDate);
}
