// Whether a viewer can join each row of the events page, what waits on them, and their Captain / Guest
// tag (lib/viewerJoin), against a real database: a board, a week and a clan event of each kind.
//
// Run: npx tsx --test tests/viewer-join.test.ts   (needs TEST_DATABASE_URL, default the local dev container)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('viewer-join');
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let J: typeof import('../src/lib/viewerJoin.ts');
let C: typeof import('../src/lib/clanEvents.ts');

const DAY = 86_400_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const ev: Record<string, number> = {};
const wk: Record<string, number> = {};
const people: Record<string, { userId: number; playerId: number; seatId: number | null; accountId: number }> = {};
let clanId = 0;

before(async () => {
  await resetDatabase(DB);
  const { db, pool: p, schema: s } = await loadDb();
  pool = p;
  J = await import('../src/lib/viewerJoin.ts');
  C = await import('../src/lib/clanEvents.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'forge', name: 'Forge' }).returning();
  clanId = clan.id;

  const person = async (name: string, kind: 'member' | 'guest' | null) => {
    const [pl] = await db.insert(s.players).values({ displayName: name }).returning();
    const [u] = await db.insert(s.users).values({ displayName: name, playerId: pl.id }).returning();
    const [acc] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: name, rsnNormalized: name, verifiedAt: at(-DAY) }).returning();
    const seat = kind ? (await db.insert(s.clanMemberships).values({ clanId, accountId: acc.id, kind }).returning())[0] : null;
    people[name] = { userId: u.id, playerId: pl.id, seatId: seat?.id ?? null, accountId: acc.id };
  };
  await person('member', 'member');
  await person('guest', 'guest');
  await person('stranger', null);

  const event = async (key: string, over: Partial<typeof s.events.$inferInsert> = {}) => {
    const [e] = await db.insert(s.events).values({ clanId, name: key, boardSize: 25, startDate: at(2 * DAY), endDate: at(9 * DAY), ...over }).returning();
    ev[key] = e.id;
  };
  await event('open', { signupFee: 2_000_000 });
  await event('invited', { visibility: 'invited' });
  await event('closed', { signupDeadline: at(-DAY) });
  await event('live', { startDate: at(-DAY) });
  await event('owing', { signupFee: 1_000_000 });
  await event('draft', { draftStatus: 'active' });
  await event('shot', { startDate: at(-3_600_000), rules: JSON.stringify({ startProof: { locations: [], pick: 'random' } }), startProofDrawnAt: at(-3_600_000), startProofLocation: 'Varrock' });

  const member = people.member;
  const [su] = await db.insert(s.eventSignups).values({ eventId: ev.owing, userId: member.userId, clanMemberId: member.seatId!, status: 'approved' }).returning();
  await db.insert(s.signupFees).values({ signupId: su.id, amount: 1_000_000 });
  // The draft: member captains the first team, so the first pick is theirs. The guest waits in the pool.
  const [red] = await db.insert(s.teams).values({ eventId: ev.draft, name: 'Red', color: '#a00', captainUserId: member.userId }).returning();
  const [blue] = await db.insert(s.teams).values({ eventId: ev.draft, name: 'Blue', color: '#00a' }).returning();
  await db.update(s.events).set({ draftOrder: JSON.stringify([red.id, blue.id]) });
  await db.insert(s.eventParticipants).values({ eventId: ev.draft, name: 'guest', clanMemberId: people.guest.seatId, accountId: people.guest.accountId });
  const [team] = await db.insert(s.teams).values({ eventId: ev.shot, name: 'Green', color: '#0a0' }).returning();
  await db.insert(s.eventParticipants).values({ eventId: ev.shot, name: 'member', teamId: team.id, clanMemberId: member.seatId, accountId: member.accountId });

  const week = async (key: string, over: Partial<typeof s.weeklyCompetitions.$inferInsert> = {}) => {
    const [w] = await db.insert(s.weeklyCompetitions).values({ clanId, type: 'skill', metric: 'fishing', title: key, startDate: at(DAY), endDate: at(8 * DAY), includeGuests: 0, ...over }).returning();
    wk[key] = w.id;
  };
  await week('sotw');
  await week('botw', { type: 'boss', metric: 'zulrah', hostEntrants: 'selected' });
  await week('hunt', { type: 'hunt', metric: 'hunt', hostEntrants: 'selected', selfSignup: true, entryFee: 500_000 });
  await week('entered', { type: 'efficiency', metric: 'ehb', includeGuests: 1 });
  await db.insert(s.weeklyParticipants).values({ competitionId: wk.entered, clanMemberId: people.guest.seatId, rsn: 'guest', rsnNormalized: 'guest', feeAmount: 500_000, feeStatus: 'pending' });

  const mass = (title: string, modules: object) => db.insert(s.clanEvents).values({ clanId, title, startsAt: at(DAY), timezone: 'UTC', durationMin: 60, modules: modules as never });
  await mass('Mass', { rsvp: true });
  await mass('League', { signups: { on: true, cap: null, closes: 'start', approval: false } });
});

after(async () => {
  await pool?.end();
  await dropDatabase(DB);
});

async function see(name: string | null) {
  const who = name ? people[name] : null;
  const clanEvents = await C.listClanEvents(clanId, { userId: who?.userId ?? null });
  const map = await J.viewerJoins({
    clanId,
    viewer: who ? { userId: who.userId, playerId: who.playerId } : null,
    boards: Object.entries(ev).map(([k, id]) => ({ id, live: k === 'live' || k === 'shot', mine: false })),
    weekIds: Object.values(wk),
    clanEvents,
  });
  const c = (title: string) => map.get(`c${clanEvents.find((e) => e.title === title)!.id}`)!;
  return { b: (k: string) => map.get(`e${ev[k]}`)!, w: (k: string) => map.get(`w${wk[k]}`)!, c };
}
const need = (r: { todos: { kind: string }[] }) => r.todos.map((t) => t.kind);

test('a member: open sign-ups wait on them, whatever kind of event it is', async () => {
  const m = await see('member');
  assert.equal(m.b('open').join?.text, 'You can join, 2m gp entry');
  assert.deepEqual(need(m.b('open')), ['signup']);
  assert.equal(m.b('closed').join?.text, 'Sign-ups are closed');
  assert.equal(m.b('live').join?.text, 'Already started');
  assert.equal(m.w('sotw').join?.text, 'You’re added automatically');
  assert.equal(m.w('botw').join?.text, 'Staff pick who plays');
  assert.deepEqual(need(m.w('hunt')), ['signup']);
  assert.deepEqual(need(m.c('League')), ['signup']);
  assert.equal(m.c('Mass').join?.text, 'You can join');
  assert.deepEqual(need(m.c('Mass')), []);
});

test('a member: an unpaid entry, a draft turn and a starting shot wait on them too', async () => {
  const m = await see('member');
  assert.deepEqual(need(m.b('owing')), ['fee']);
  assert.deepEqual(need(m.b('draft')), ['draft']);
  assert.equal(m.b('draft').todos[0].text, 'It’s your pick in the draft');
  assert.deepEqual(m.b('draft').tags, ['Captain']);
  assert.deepEqual(need(m.b('shot')), ['shot']);
  assert.deepEqual(m.b('shot').tags, []);
});

test('a guest: may join, is not nagged, and carries the tag where they play', async () => {
  const g = await see('guest');
  assert.equal(g.b('open').join?.open, true);
  assert.deepEqual(need(g.b('open')), []);
  assert.deepEqual(g.b('draft').tags, ['Guest']);
  assert.equal(g.w('sotw').join?.text, 'Members only');
  assert.deepEqual(g.w('entered').tags, ['Guest']);
  assert.deepEqual(need(g.w('entered')), ['fee']);
});

test('somebody from outside asks, or is told who it is for', async () => {
  const o = await see('stranger');
  assert.equal(o.b('open').join?.text, 'You can ask to join, 2m gp entry');
  assert.equal(o.b('invited').join?.text, 'Invite only');
  assert.equal(o.w('hunt').join?.text, 'Members and guests only');
  assert.equal(o.c('League').join?.text, 'Members and guests only');
  for (const r of [o.b('open'), o.w('hunt'), o.c('League')]) assert.deepEqual(r.todos, []);
});

test('signed out: open doors only, and nothing waits on anyone', async () => {
  const a = await see(null);
  assert.equal(a.b('open').join?.text, 'Sign-ups are open');
  assert.equal(a.w('sotw').join, null);
  assert.deepEqual([a.b('open'), a.b('draft'), a.b('shot'), a.w('hunt'), a.c('League')].flatMap((r) => [...r.todos, ...r.tags]), []);
});
