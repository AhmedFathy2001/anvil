// A captain is a USER; the seats they play on belong to the PLAYER behind that login. Seating a captain
// matched roster player ids against the user id, which only worked while the two numbers happened to be
// equal — on a live board both captains (user 1 / player 2, user 50 / player 51) read as "isn't on the
// roster" while sitting on it.
//
// Run: npx tsx --test tests/captain-seat.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('captain-seat');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let C: typeof import('../src/lib/teamCaptain.ts');
let eventId: number;
let teamId: number;
let captainUser: number;
let participantId: number;
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let seatId: number;
let accountId: number;

before(async () => {
  await resetDatabase(DB);
  const loaded = await loadDb();
  db = loaded.db;
  s = loaded.schema;
  pool = loaded.pool;
  C = await import('../src/lib/teamCaptain.ts');

  // Push the player ids past the user ids so the two can't line up by accident.
  await db.insert(s.players).values([{ displayName: 'filler 1' }, { displayName: 'filler 2' }]);
  const [person] = await db.insert(s.players).values({ displayName: 'Drenvox' }).returning();
  const [user] = await db.insert(s.users).values({ displayName: 'Ahmed', playerId: person.id }).returning();
  captainUser = user.id;
  assert.notEqual(user.id, person.id);

  const [clan] = await db.insert(s.clans).values({ slug: 'host', name: 'Host' }).returning();
  const [account] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Drenvox', rsnNormalized: 'drenvox' }).returning();
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: account.id }).returning();
  seatId = seat.id;
  accountId = account.id;
  const [ev] = await db.insert(s.events).values({ clanId: clan.id, name: 'War', boardSize: 5 }).returning();
  eventId = ev.id;
  const [team] = await db
    .insert(s.teams)
    .values({ eventId, name: 'The AFK Spot', color: '#f80', captainPassword: 'x', captainUserId: user.id })
    .returning();
  teamId = team.id;
  const [p] = await db
    .insert(s.eventParticipants)
    .values({ eventId, name: 'Drenvox', teamId, clanMemberId: seat.id, accountId: account.id })
    .returning();
  participantId = p.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a captain already on their team is found there, through the player behind the login', async () => {
  const seat = await C.placeCaptainOnTeam(eventId, teamId, captainUser);
  assert.deepEqual(seat, { playerId: participantId, reason: null });
});

// The pool case: a captain who signed up sits on the event with no team, and naming them must move
// THAT row onto the team. The update keyed on `players.id` — the person table — with no join, which
// Postgres rejects ("missing FROM-clause entry"). Captain assignment 500'd after saving, and draft
// start (which re-seats every captain first) failed outright for any board whose captain was pooled.
test('a captain sitting unassigned in the pool is moved onto their team', async () => {
  const { eq } = await import('drizzle-orm');
  const [ev] = await db.insert(s.events).values({ clanId: (await db.query.events.findFirst({ where: eq(s.events.id, eventId) }))!.clanId, name: 'Pool', boardSize: 5 }).returning();
  const [team] = await db
    .insert(s.teams)
    .values({ eventId: ev.id, name: 'Pooled', color: '#0af', captainPassword: 'x', captainUserId: captainUser })
    .returning();
  const [p] = await db
    .insert(s.eventParticipants)
    .values({ eventId: ev.id, name: 'Drenvox', teamId: null, clanMemberId: seatId, accountId })
    .returning();

  const seat = await C.placeCaptainOnTeam(ev.id, team.id, captainUser);
  assert.deepEqual(seat, { playerId: p.id, reason: null });
  const row = await db.query.eventParticipants.findFirst({ where: eq(s.eventParticipants.id, p.id) });
  assert.equal(row?.teamId, team.id);

  // And draft start's pass over every captain doesn't throw.
  await C.seatEventCaptains(ev.id);
});

// What a seat adds to the event page. The three kinds differ in exactly these flags, and each mirrors
// a check the API makes for itself.
test('seats: a captain files and manages, a player files, team staff manage, a stranger has none', async () => {
  const { eventSeatsFor } = await import('../src/lib/teamSeats.ts');
  const { eq } = await import('drizzle-orm');
  const flags = (seat: { isCaptain: boolean; isStaff: boolean; canManage: boolean; canSubmit: boolean; delegated: boolean }) =>
    ({ captain: seat.isCaptain, staff: seat.isStaff, manage: seat.canManage, submit: seat.canSubmit, delegated: seat.delegated });
  const person = (await db.query.users.findFirst({ where: eq(s.users.id, captainUser) }))!;
  const me = { userId: captainUser, playerId: person.playerId };

  const [captain] = await eventSeatsFor(eventId, me);
  assert.equal(captain.teamId, teamId);
  assert.equal(captain.playerId, participantId);
  assert.deepEqual(flags(captain), { captain: true, staff: false, manage: true, submit: true, delegated: false });

  await db.update(s.teams).set({ captainUserId: null }).where(eq(s.teams.id, teamId));
  const [player] = await eventSeatsFor(eventId, me);
  assert.deepEqual(flags(player), { captain: false, staff: false, manage: false, submit: true, delegated: false });

  // A visiting clan's moderator, on a team that is a co-host clan's.
  const [visitors] = await db.insert(s.clans).values({ slug: 'visitors', name: 'Visitors' }).returning();
  const [mod] = await db.insert(s.players).values({ displayName: 'Visiting mod' }).returning();
  const [modUser] = await db.insert(s.users).values({ displayName: 'Visiting mod', playerId: mod.id }).returning();
  await db.update(s.teams).set({ clanId: visitors.id, captainUserId: captainUser }).where(eq(s.teams.id, teamId));
  await db.insert(s.teamStaff).values({ teamId, userId: modUser.id });
  const [staff] = await eventSeatsFor(eventId, { userId: modUser.id, playerId: mod.id });
  assert.deepEqual(flags(staff), { captain: false, staff: true, manage: true, submit: false, delegated: true });

  // The team's pages are on the event, so an invite-only event opens for them and still not for a stranger.
  const { canSeeEvent } = await import('../src/lib/eventAccess.ts');
  await db.update(s.events).set({ visibility: 'invited' }).where(eq(s.events.id, eventId));
  const [stranger] = await db.insert(s.players).values({ displayName: 'Stranger' }).returning();
  const [strangerUser] = await db.insert(s.users).values({ displayName: 'Stranger', playerId: stranger.id }).returning();
  assert.equal(await canSeeEvent({ eventId, playerId: mod.id }), true);
  assert.equal(await canSeeEvent({ eventId, playerId: stranger.id }), false);
  assert.equal(await canSeeEvent({ eventId, playerId: null }), false);
  assert.deepEqual(await eventSeatsFor(eventId, { userId: strangerUser.id, playerId: stranger.id }), []);
  assert.deepEqual(await eventSeatsFor(eventId, null), []);
});

test('an old team address becomes the team page, or the board with that team or tile open', async () => {
  const { teamPath } = await import('../src/lib/teamPath.ts');
  assert.equal(teamPath(8, 7), '/events/8/teams/7');
  assert.equal(teamPath(8, 7, { board: true }), '/events/8?team=7');
  assert.equal(teamPath(8, 7, { tile: 49 }), '/events/8?team=7&tile=49');
});
