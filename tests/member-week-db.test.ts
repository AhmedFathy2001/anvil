// The reads behind the Members page's week: the calendar week, last week when this one is empty, the
// clan's best week in hours, and who the viewer is (lib/memberWeekDb, lib/clanInsider clanViewer).
//
// Run: npx tsx --test tests/member-week-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('memberweek');
const NOW = new Date('2026-12-25T12:00:00Z'); // a Friday; the week began on the 21st

let L: Awaited<ReturnType<typeof loadDb>>;
let clanId: number;
const seat: Record<string, { id: number; accountId: number; rsn: string; isGuest: boolean }> = {};
const player: Record<string, number> = {};

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
  const { db, schema: s } = L;
  clanId = (await db.insert(s.clans).values({ slug: 'here', name: 'Here' }).returning())[0].id;
  const other = (await db.insert(s.clans).values({ slug: 'there', name: 'There' }).returning())[0].id;
  const add = async (rsn: string, kind: 'member' | 'guest', at = clanId, leftAt: string | null = null) => {
    player[rsn] = (await db.insert(s.players).values({ displayName: rsn }).returning())[0].id;
    const accountId = (await db.insert(s.accounts).values({ playerId: player[rsn], rsn, rsnNormalized: rsn.toLowerCase(), claimedAt: NOW.toISOString() }).returning())[0].id;
    const id = (await db.insert(s.clanMemberships).values({ clanId: at, accountId, kind, leftAt }).returning())[0].id;
    seat[rsn] = { id, accountId, rsn, isGuest: kind === 'guest' };
  };
  await add('Ann', 'member');
  await add('Bob', 'member');
  await add('Visitor', 'guest');
  await add('Gone', 'member', clanId, '2026-12-20T00:00:00Z');
  await add('Stranger', 'member', other);
  const day = (rsn: string, d: string, hours: number, bosses: Record<string, number> = {}) =>
    db.insert(s.memberDailyStats).values({ accountId: seat[rsn].accountId, day: d, overallXp: 1, ehpMilliGained: hours * 1000, deltas: JSON.stringify({ bosses }) });
  await day('Ann', '2026-12-20', 9, { zulrah: 500 }); // Sunday: last week
  await day('Ann', '2026-12-21', 2, { zulrah: 20 });
  await day('Bob', '2026-12-23', 3, { zulrah: 30 });
  await day('Bob', '2026-10-06', 90, {}); // more than a day in a day
  await day('Bob', '2026-10-07', 5);
  await day('Visitor', '2026-12-24', 8, { zulrah: 99 });
  await day('Gone', '2026-10-07', 24);
  await day('Gone', '2026-10-08', 24);
  await day('Stranger', '2026-12-24', 20);
  await db.insert(s.clanAuditLog).values([
    { clanId, clanMemberId: seat.Bob.id, eventType: 'joined', occurredAt: '2026-12-10 10:00:00' },
    { clanId, clanMemberId: seat.Gone.id, eventType: 'joined', occurredAt: '2026-12-10 10:00:00' },
    { clanId, clanMemberId: seat.Gone.id, eventType: 'left', occurredAt: '2026-12-20 10:00:00' },
    { clanId, clanMemberId: seat.Ann.id, eventType: 'joined', occurredAt: '2026-10-10 10:00:00' },
  ]);
});

after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

const here = () => [seat.Ann, seat.Bob, seat.Visitor];
const opts = { countGuests: false, records: [], hoursRecord: null };

test('the week starts on Monday, and a title changing hands is only between those who compete', async () => {
  const { memberWeek } = await import('../src/lib/memberWeekDb.ts');
  const w = await memberWeek(here(), { ...opts, now: NOW });
  assert.equal(w.start, '2026-12-21T00:00:00.000Z');
  assert.equal(w.over, false);
  assert.deepEqual(w.hours, { [seat.Ann.id]: 2, [seat.Bob.id]: 3, [seat.Visitor.id]: 8 });
  assert.deepEqual(w.acts[seat.Ann.id], [['zulrah', 20]]);
  assert.deepEqual([w.taken?.by, w.taken?.from, w.taken?.day], ['Bob', 'Ann', '2026-12-23']);
  assert.equal((await memberWeek(here(), { ...opts, countGuests: true, now: NOW })).taken?.by, 'Visitor');
});

test('a Monday nobody has played yet shows last week, finished', async () => {
  const { memberWeek } = await import('../src/lib/memberWeekDb.ts');
  const w = await memberWeek(here(), { ...opts, now: new Date('2026-12-28T00:20:00Z') });
  assert.deepEqual([w.start, w.over, w.taken], ['2026-12-21T00:00:00.000Z', true, null]);
  const nobody = await memberWeek([], opts);
  assert.deepEqual([nobody.hours, nobody.acts], [{}, {}]);
});

test('the hours record is a current member’s, a day held to a day', async () => {
  const { clanHoursRecord } = await import('../src/lib/memberWeekDb.ts');
  assert.deepEqual(await clanHoursRecord(clanId), { rsn: 'Bob', value: 29, startedAt: '2026-10-05T00:00:00.000Z' });
});

test('new faces are still here, leavers are not', async () => {
  const { monthOfMoves } = await import('../src/lib/memberWeekDb.ts');
  assert.deepEqual(await monthOfMoves(clanId, NOW.getTime()), { joined: [seat.Bob.id], left: ['Gone'] });
});

test('a member, a guest, a guest who helps run the clan, and everyone else', async () => {
  const { clanViewer } = await import('../src/lib/clanInsider.ts');
  const { db, schema: s } = L;
  const user = async (rsn: string, v: Record<string, unknown> = {}) =>
    (await db.insert(s.users).values({ discordId: `d-${rsn}`, displayName: rsn, playerId: player[rsn], ...v } as typeof s.users.$inferInsert).returning())[0].id;
  const is = (rsn: string, userId: number | null = null) => clanViewer(clanId, { playerId: player[rsn], userId });
  assert.equal(await clanViewer(clanId, null), 'outsider');
  assert.equal(await is('Ann'), 'member');
  assert.equal(await is('Stranger'), 'outsider');
  assert.equal(await is('Gone'), 'outsider');
  const visitor = await user('Visitor');
  assert.equal(await is('Visitor', visitor), 'guest');
  await db.insert(s.clanStaff).values({ clanId, userId: visitor, role: 'moderator' });
  assert.equal(await is('Visitor', visitor), 'member');
});
