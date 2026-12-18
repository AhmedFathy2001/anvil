// Guests, the database half (lib/guestRulesDb): "Left in game" and the event-only guest tidy-up.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('guests-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let G: typeof import('../src/lib/guestRulesDb.ts');
let clanId: number;
let staffUser: number;

async function seat(name: string, v: { kind: 'member' | 'guest'; left?: string | null; source?: string; rank?: string | null; claimed?: boolean }) {
  const [pl] = await db.insert(s.players).values({ displayName: name }).returning();
  const [a] = await db
    .insert(s.accounts)
    .values({ playerId: pl.id, rsn: name, rsnNormalized: name.toLowerCase(), claimedAt: v.claimed === false ? null : '2024-01-01T00:00:00.000Z' })
    .returning();
  const [m] = await db
    .insert(s.clanMemberships)
    .values({ clanId, accountId: a.id, kind: v.kind, source: v.source ?? 'roster', leftAt: v.left ?? null, rank: v.rank ?? null })
    .returning();
  return m.id;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  G = await import('../src/lib/guestRulesDb.ts');
  const [c] = await db.insert(s.clans).values({ slug: 'afk', name: 'The AFK Spot' }).returning();
  clanId = c.id;
  const [u] = await db.insert(s.users).values({ displayName: 'staff', discordId: 'disc-staff' }).returning();
  staffUser = u.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a leaver the sync marked waiting is listed, and staff keep or remove them', async () => {
  const now = new Date().toISOString();
  const waiting = await seat('Waiter', { kind: 'member', left: now, rank: 'general' });
  const kept = await seat('Keeper', { kind: 'member', left: now });
  const unmarked = await seat('Oldleft', { kind: 'member', left: now });
  const unclaimed = await seat('Nobody', { kind: 'member', left: now, claimed: false });
  for (const id of [waiting, kept, unclaimed]) {
    await db.insert(s.clanAuditLog).values({ clanId, clanMemberId: id, eventType: 'left', newValue: JSON.stringify({ waiting: true }) });
  }
  // Without the waiting mark (an older departure) or nobody behind the name: not listed.
  void unmarked;
  const list = await G.leftInGame(clanId);
  assert.deepEqual(list.map((l) => l.rsn).sort(), ['Keeper', 'Waiter']);

  assert.deepEqual(await G.decideLeaver(clanId, kept, 'keep', staffUser), { ok: true });
  const k = await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, kept) });
  assert.equal(k?.kind, 'guest');
  assert.equal(k?.leftAt, null);

  assert.deepEqual(await G.decideLeaver(clanId, waiting, 'remove', staffUser), { ok: true });
  const w = await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, waiting) });
  assert.equal(w?.source, 'manual', 'marked so nothing automatic brings them back');
  assert.notEqual(w?.leftAt, null);

  assert.equal((await G.leftInGame(clanId)).length, 0);
  assert.equal((await G.decideLeaver(clanId, waiting, 'keep', staffUser)).ok, false, 'decided once');
});

test('a banned leaver cannot be kept as a guest, only removed', async () => {
  const now = new Date().toISOString();
  const id = await seat('Banned1', { kind: 'member', left: now });
  await db.insert(s.clanAuditLog).values({ clanId, clanMemberId: id, eventType: 'left', newValue: JSON.stringify({ waiting: true }) });
  const m = await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, id) });
  const acc = await db.query.accounts.findFirst({ where: eq(s.accounts.id, m!.accountId) });
  await db.insert(s.clanBans).values({ clanId, playerId: acc!.playerId! });
  const res = await G.decideLeaver(clanId, id, 'keep', staffUser);
  assert.equal(res.ok, false);
  const after1 = await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, id) });
  assert.notEqual(after1?.leftAt, null, 'still gone');
  assert.deepEqual(await G.decideLeaver(clanId, id, 'remove', staffUser), { ok: true });
});

test('guests who only came for an event are listed, and ending one makes them that event’s player', async () => {
  const [ev] = await db.insert(s.events).values({ clanId, name: 'Summer Bingo', boardSize: 5 }).returning();
  const visitor = await seat('Visitor', { kind: 'guest', source: 'application' });
  await db.insert(s.clanAuditLog).values({ clanId, clanMemberId: visitor, eventType: 'entered_event_as_guest' });
  await db.insert(s.eventSignups).values({ eventId: ev.id, clanMemberId: visitor, status: 'approved' });
  const friend = await seat('Friend', { kind: 'guest', source: 'admin' });
  void friend;
  const exMember = await seat('Exmember', { kind: 'guest' });
  await db.insert(s.clanAuditLog).values([
    { clanId, clanMemberId: exMember, eventType: 'entered_event_as_guest' },
    { clanId, clanMemberId: exMember, eventType: 'left' },
  ]);

  const list = await G.eventOnlyGuests(clanId);
  assert.deepEqual(list.map((g) => [g.rsn, g.eventName]), [['Visitor', 'Summer Bingo']]);

  assert.deepEqual(await G.endGuestSpot(clanId, visitor, staffUser), { ok: true });
  const v = await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, visitor) });
  assert.equal(v?.kind, 'event');
  assert.equal(v?.eventId, ev.id);
  assert.equal((await G.eventOnlyGuests(clanId)).length, 0);
  assert.equal((await G.endGuestSpot(clanId, exMember, staffUser)).ok, false, 'an ex-member is never in this list');
});
