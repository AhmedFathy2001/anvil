// What each row of the events page says about joining, for every kind of thing a clan runs (lib/eventJoin).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardJoin, byNeed, clanEventJoin, rowTags, weekJoin, type BoardJoinInput, type ClanEventJoinInput, type WeekJoinInput } from '../src/lib/eventJoin';

const NOW = Date.parse('2026-12-25T12:00:00.000Z');
const HOUR = 3_600_000;
const kinds = (r: { todos: { kind: string }[] }) => r.todos.map((t) => t.kind);

const board = (over: Partial<BoardJoinInput> = {}) =>
  boardJoin(
    {
      href: '/events/7', live: false, signedIn: true, inIt: false, signupStatus: null, window: { open: true, reason: null }, signupOpensAt: null,
      answer: 'yes', involved: true, gated: false, autoAdds: false, fee: null, owes: null, shotLeftMs: null, draft: null, ...over,
    },
    NOW,
  );
const week = (over: Partial<WeekJoinInput> = {}) =>
  weekJoin({ href: '/weekly/3', signedIn: true, entered: false, seat: 'member', selfSignup: false, entrants: 'all', guests: 'off', swept: true, fee: null, owes: null, ...over });
const mass = (over: Partial<ClanEventJoinInput> = {}) =>
  clanEventJoin({ href: '/clan-events/2', signedIn: true, insider: true, seat: 'member', rsvp: true, going: false, signup: null, fee: null, ...over });

test('an open board sign-up is a to-do for its own people, with the entry said', () => {
  const r = board({ fee: 2_000_000 });
  assert.equal(r.join?.text, 'You can join, 2m gp entry');
  assert.equal(r.join?.open, true);
  assert.deepEqual(r.todos, [{ kind: 'signup', text: 'Sign-ups are open, 2m gp entry', action: 'Sign up', href: '/events/7/signup' }]);
});

test('somebody it is not theirs to be nudged about, or who took their sign-up back, only reads that they can join', () => {
  assert.deepEqual(kinds(board({ involved: false })), []);
  const back = board({ signupStatus: 'withdrawn' });
  assert.deepEqual(kinds(back), []);
  assert.equal(back.join?.text, 'You can join');
});

test('a board says who has to say yes, or why the answer is no', () => {
  assert.equal(board({ answer: 'ask', involved: false }).join?.text, 'You can ask to join');
  assert.equal(board({ answer: 'ask' }).todos[0].href, '/events/7');
  assert.equal(board({ answer: 'invite-only' }).join?.text, 'Invite only');
  assert.equal(board({ answer: 'banned' }).join?.open, false);
  assert.equal(board({ signupStatus: 'rejected' }).join?.text, 'Staff turned down your sign-up');
  assert.deepEqual(kinds(board({ answer: 'banned' })), []);
});

test('a board whose door is shut says when or how instead', () => {
  assert.equal(board({ window: { open: false, reason: 'closed' } }).join?.text, 'Sign-ups are closed');
  assert.equal(board({ window: { open: false, reason: 'not_open_yet' }, signupOpensAt: new Date(NOW + 5 * HOUR).toISOString() }).join?.text, 'Sign-ups open in 5h');
  assert.equal(board({ window: { open: false, reason: 'off' } }).join?.text, 'Staff add the players');
  assert.equal(board({ window: { open: false, reason: 'off' }, autoAdds: true }).join?.text, 'Members with the plugin are added');
  assert.equal(board({ live: true, window: { open: false, reason: 'event_started' } }).join?.text, 'Already started');
});

test('in it: no join line, and a pending sign-up says what it waits on', () => {
  assert.equal(board({ inIt: true, signupStatus: 'approved' }).join, null);
  assert.equal(board({ inIt: true, signupStatus: 'pending' }).join?.text, 'Staff still have to OK you');
});

test('a player who owes a shot, a pick and the entry gets one button for each', () => {
  const r = board({ inIt: true, signupStatus: 'approved', owes: { amount: 5_000_000, disputed: false }, shotLeftMs: 2 * HOUR, draft: { onClock: true, href: '/events/7/teams/4' } });
  assert.deepEqual(kinds(r), ['shot', 'draft', 'fee']);
  assert.equal(r.todos[0].text, 'Send your starting shot in the next 2h');
  assert.equal(r.todos[1].text, 'It’s your pick in the draft');
  assert.equal(r.todos[2].text, 'Pay the 5m gp entry in game');
});

test('signed out: only an open door is worth a line, and nothing is a to-do', () => {
  assert.equal(board({ signedIn: false, answer: null, involved: false }).join?.text, 'Sign-ups are open');
  assert.equal(board({ signedIn: false, live: true, window: { open: false, reason: 'event_started' } }).join, null);
  assert.equal(week({ signedIn: false, seat: null }).join, null);
  assert.equal(week({ signedIn: false, seat: null, selfSignup: true }).join?.text, 'Sign-ups are open');
  assert.equal(mass({ signedIn: false, insider: false, seat: null }).join, null);
});

test('a week: swept in, picked by staff, or signed up for', () => {
  assert.equal(week().join?.text, 'You’re added automatically');
  assert.equal(week({ swept: false }).join?.text, 'Ask staff to add you');
  assert.equal(week({ seat: 'guest' }).join?.text, 'Members only');
  assert.equal(week({ seat: 'guest', guests: 'alts' }).join?.text, 'Members only');
  assert.equal(week({ seat: 'guest', guests: 'all' }).join?.text, 'You’re added automatically');
  assert.equal(week({ seat: null, guests: 'all' }).join?.text, 'Members and guests only');
  assert.equal(week({ entrants: 'selected' }).join?.text, 'Staff pick who plays');
  const open = week({ selfSignup: true, entrants: 'selected', fee: 500_000 });
  assert.equal(open.join?.text, 'You can join, 500k gp entry');
  assert.deepEqual(kinds(open), ['signup']);
  const guest = week({ selfSignup: true, seat: 'guest' });
  assert.equal(guest.join?.text, 'You can join');
  assert.deepEqual(kinds(guest), []);
  assert.equal(week({ selfSignup: true, seat: null }).join?.text, 'Members and guests only');
  assert.deepEqual(kinds(week({ entered: true, owes: 500_000 })), ['fee']);
});

test('a clan event: turn up, say you are going, or sign up', () => {
  assert.equal(mass({ rsvp: false }).join?.text, 'No sign-up, just turn up');
  assert.equal(mass().join?.text, 'You can join');
  assert.deepEqual(kinds(mass()), []);
  assert.equal(mass({ going: true }).join, null);
  assert.equal(mass({ insider: false, seat: null }).join?.text, 'Members and guests only');
  const s = { open: true, full: false, status: null, owes: false };
  assert.deepEqual(kinds(mass({ signup: s })), ['signup']);
  assert.equal(mass({ signup: { ...s, full: true } }).join?.text, 'It’s full');
  assert.equal(mass({ signup: { ...s, open: false } }).join?.text, 'Sign-ups are closed');
  assert.deepEqual(kinds(mass({ signup: { ...s, status: 'approved', owes: true }, fee: 1_000_000 })), ['fee']);
  assert.equal(mass({ signup: { ...s, status: 'pending' } }).join?.text, 'The host still has to OK you');
});

test('Guest only when every seat they play it on is a guest’s', () => {
  assert.deepEqual(rowTags(true, ['member']), ['Captain']);
  assert.deepEqual(rowTags(false, ['guest', 'member']), []);
  assert.deepEqual(rowTags(false, ['event']), ['Guest']);
  assert.deepEqual(rowTags(true, ['guest']), ['Captain', 'Guest']);
  assert.deepEqual(rowTags(false, []), []);
});

test('needs you: the clock first, then a draft, money, and sign-ups by start', () => {
  const row = (kind: 'shot' | 'draft' | 'fee' | 'signup', startDate: string | null) => ({ todos: [{ kind, text: '', action: '', href: '' }], startDate });
  const list = [row('signup', null), row('signup', '2026-12-27T00:00:00Z'), row('fee', null), row('signup', '2026-12-26T00:00:00Z'), row('shot', null), row('draft', null)];
  assert.deepEqual(list.sort(byNeed).map((r) => `${r.todos[0].kind} ${r.startDate?.slice(8, 10) ?? '-'}`), ['shot -', 'draft -', 'fee -', 'signup 26', 'signup 27', 'signup -']);
});
