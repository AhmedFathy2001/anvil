// A co-hosted event where each player goes on their own clan's team: what a yes sets up, the links,
// the switch, and where people land when they are let in.
//
// Run: npx tsx --test tests/clan-team-switch.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { clanTeamColour, placesOnEntry, teamColorForClan } from '../src/lib/teamPlacement.ts';

const DB = useTestDatabase('clan-team-switch');
let L: Awaited<ReturnType<typeof loadDb>>;
let C: typeof import('../src/lib/coHost.ts');
let T: typeof import('../src/lib/perClanTeams.ts');
let P: typeof import('../src/lib/teamPlacementDb.ts');

let host: number;
let rival: number;
let other: number;
let hostOwner: number;
let rivalOwner: number;
let rivalMod: number;
const dms: { userId: number; path: string; clanId: number }[] = [];
let n = 0;

async function player(clanId: number, rsn: string) {
  const { db, schema: s } = L;
  const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
  const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member', source: 'roster' }).returning();
  return { accountId: a.id, seatId: m.id, rsn };
}
async function event(over: Record<string, unknown> = {}) {
  const [ev] = await L.db.insert(L.schema.events).values({ clanId: host, name: `Clash ${++n}`, boardSize: 25, ...over }).returning();
  return ev;
}
const reload = async (id: number) => (await L.db.query.events.findFirst({ where: eq(L.schema.events.id, id) }))!;
const teamsOf = (id: number) => L.db.select().from(L.schema.teams).where(eq(L.schema.teams.eventId, id));
const staffOf = (id: number) =>
  L.db
    .select({ userId: L.schema.teamStaff.userId })
    .from(L.schema.teamStaff)
    .innerJoin(L.schema.teams, eq(L.schema.teams.id, L.schema.teamStaff.teamId))
    .where(eq(L.schema.teams.eventId, id));
async function accept(eventId: number) {
  const { id } = await C.inviteCoHost(eventId, rival, hostOwner);
  const r = await C.acceptCoHostInvite(id, rivalOwner);
  assert.ok(r.ok);
  return id;
}
async function enter(eventId: number, who: { accountId: number; seatId: number; rsn: string }, poolOnly = false) {
  const r = await P.seatSignupAccounts({
    event: await reload(eventId),
    accounts: [who],
    primarySeatId: who.seatId,
    inviteTeamId: null,
    pickTeamId: null,
    timezone: null,
    now: new Date().toISOString(),
    newPlayerToken: () => `t${++n}`,
    poolOnly,
  });
  assert.ok(r.ok);
  return r.teamId;
}

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
  C = await import('../src/lib/coHost.ts');
  T = await import('../src/lib/perClanTeams.ts');
  P = await import('../src/lib/teamPlacementDb.ts');
  C.coHostDeps.dm = async (userId, _msg, path, clanId) => {
    dms.push({ userId, path, clanId });
    return true;
  };
  const { db, schema: s } = L;
  const cs = await db
    .insert(s.hosts)
    .values([
      { slug: 'host', name: 'Host Clan' },
      { slug: 'rival', name: 'Rival Clan' },
      { slug: 'other', name: 'Other Clan' },
    ])
    .returning();
  [host, rival, other] = cs.map((c) => c.id);
  const us = await db
    .insert(s.users)
    .values([1, 2, 3].map((i) => ({ discordId: `90000000000000000${i}`, discordUsername: `u${i}`, username: `u${i}`, displayName: `u${i}`, passwordHash: 'x' })))
    .returning();
  [hostOwner, rivalOwner, rivalMod] = us.map((u) => u.id);
  await db.insert(s.clanStaff).values([
    { clanId: host, userId: hostOwner, role: 'owner' },
    { clanId: rival, userId: rivalOwner, role: 'owner' },
    { clanId: rival, userId: rivalMod, role: 'moderator' },
  ]);
});
after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

test('clan-team boards place on entry; a draft does not', () => {
  assert.equal(placesOnEntry({ teamPlacement: 'draft', teamFormation: 'per_clan' }), true);
  assert.equal(placesOnEntry({ teamPlacement: 'draft', teamFormation: 'draft' }), false);
  assert.equal(placesOnEntry({ teamPlacement: 'pick', teamFormation: 'draft' }), false);
  assert.equal(placesOnEntry({ teamPlacement: 'solo' }), true);
});

test('two clans with look-alike crest colours still get colours that read apart', () => {
  const crest = teamColorForClan('host');
  assert.equal(clanTeamColour('host', []), crest);
  assert.notEqual(clanTeamColour('host', [crest]), crest);
});

test('an invite messages the invited clan’s owner and admins, not its moderators', async () => {
  dms.length = 0;
  const ev = await event();
  await C.inviteCoHost(ev.id, rival, hostOwner);
  assert.deepEqual(dms, [{ userId: rivalOwner, path: '/c/rival/admin/events#cohost-invites', clanId: rival }]);

  // Withdrawn and sent again the same day: in the bell, but no second message.
  const [row] = await L.db.select().from(L.schema.eventCohosts).where(eq(L.schema.eventCohosts.eventId, ev.id));
  await C.endCoHosting(row.id, hostOwner);
  await C.inviteCoHost(ev.id, rival, hostOwner);
  assert.equal(dms.length, 1);
});

test('a yes gives both clans a team, and leaves the links to the host', async () => {
  const ev = await event();
  await accept(ev.id);
  const view = await T.clanTeamsOf(await reload(ev.id));
  assert.equal(view.on, false, 'the switch is the host’s to flip');
  assert.deepEqual(view.clans.map((c) => [c.name, c.isHost, c.teamId != null, !!c.link]), [
    ['Host Clan', true, true, false],
    ['Rival Clan', false, true, false],
  ]);
  await T.setClanTeams(await reload(ev.id), true, hostOwner);
  assert.ok((await T.clanTeamsOf(await reload(ev.id))).clans.every((c) => c.link), 'the host’s switch makes them');
  const [a, b] = await teamsOf(ev.id);
  assert.notEqual(a.color, b.color);
});

test('a host that already built its own teams gets no extra one', async () => {
  const ev = await event();
  await L.db.insert(L.schema.teams).values({ eventId: ev.id, name: 'Reds', color: '#dc2626' });
  await accept(ev.id);
  assert.deepEqual((await teamsOf(ev.id)).map((t) => t.clanId).sort(), [null, rival].sort());
});

test('switched on: waiting players move to their clan’s team, pending sign-ups wait on', async () => {
  const { db, schema: s } = L;
  const ev = await event();
  await accept(ev.id);
  const [h, r, o, pend] = [await player(host, 'H1'), await player(rival, 'R1'), await player(other, 'O1'), await player(rival, 'R2')];
  for (const who of [h, r, o]) assert.equal(await enter(ev.id, who), null, 'a draft board pools them');
  await enter(ev.id, pend, true);
  await db.insert(s.eventSignups).values({ eventId: ev.id, userId: rivalMod, clanMemberId: pend.seatId, profileData: '{}', status: 'pending', signedUpAt: 'x', updatedAt: 'x' });

  const done = await T.setClanTeams(await reload(ev.id), true, hostOwner);
  assert.deepEqual(done, { ok: true, placed: 2 });
  const byClan = new Map((await teamsOf(ev.id)).map((t) => [t.clanId, t.id]));
  const teamOf = async (acc: number) =>
    (await db.query.eventParticipants.findFirst({ where: and(eq(s.eventParticipants.eventId, ev.id), eq(s.eventParticipants.accountId, acc)) }))!.teamId;
  assert.equal(await teamOf(h.accountId), byClan.get(host));
  assert.equal(await teamOf(r.accountId), byClan.get(rival));
  assert.equal(await teamOf(o.accountId), null, 'their clan isn’t running this');
  assert.equal(await teamOf(pend.accountId), null, 'nobody has let them in yet');

  // Let in later: they land on their clan's team, the way approving does it.
  const placed = await P.enrolPlaced(await reload(ev.id), { eventId: ev.id, clanMemberId: pend.seatId, accountId: pend.accountId, name: 'R2', playerToken: 'z' });
  assert.ok(placed.ok && placed.teamId === byClan.get(rival));
  // And a fresh sign-up goes straight there, while one still waiting does not.
  assert.equal(await enter(ev.id, await player(host, 'H2')), byClan.get(host));
  assert.equal(await enter(ev.id, await player(host, 'H3'), true), null);

  // Off again: nobody already on a team moves.
  assert.ok((await T.setClanTeams(await reload(ev.id), false, hostOwner)).ok);
  assert.equal(await teamOf(h.accountId), byClan.get(host));
  assert.equal(await enter(ev.id, await player(host, 'H4')), null);
});

test('many players of one clan at once make one team', async () => {
  const ev = await event({ teamFormation: 'per_clan' });
  const crowd = await Promise.all(Array.from({ length: 12 }, (_, i) => player(host, `Crowd ${i}`)));
  const ids = new Set(await Promise.all(crowd.map((c) => enter(ev.id, c))));
  assert.equal(ids.size, 1);
  assert.equal((await teamsOf(ev.id)).length, 1);
});

test('it can’t change once the event has started, during a draft, or on a solo board', async () => {
  for (const over of [{ startDate: '2020-01-01T00:00:00Z' }, { draftStatus: 'drafting' }, { teamPlacement: 'solo' }]) {
    const r = await T.setClanTeams(await event(over), true, hostOwner);
    assert.equal(r.ok, false, JSON.stringify(over));
  }
});

test('a link is made once, only for a clan running the event, and stays off when turned off', async () => {
  const { db, schema: s } = L;
  const ev = await event();
  await accept(ev.id);
  const first = await T.clanTeamLink(await reload(ev.id), rival, hostOwner);
  assert.equal(await T.clanTeamLink(await reload(ev.id), rival, hostOwner), first);
  assert.equal(await T.clanTeamLink(await reload(ev.id), other, hostOwner), null);
  await db.update(s.teamInvites).set({ revokedAt: 'x' }).where(eq(s.teamInvites.eventId, ev.id));
  await T.setClanTeams(await reload(ev.id), true, hostOwner);
  const links = new Map((await T.clanTeamsOf(await reload(ev.id))).clans.map((c) => [c.clanId, c.link]));
  assert.equal(links.get(rival), null, 'the switch does not turn a link back on');
  assert.ok(links.get(host), 'a team that never had one gets its first');
});

test('removing a co-host with players on its team ends its staff’s seats and its link', async () => {
  const ev = await event();
  const cohostId = await accept(ev.id);
  assert.equal((await staffOf(ev.id)).length, 2);
  await T.setClanTeams(await reload(ev.id), true, hostOwner);
  const teamId = await enter(ev.id, await player(rival, 'R9'));
  await L.db.update(L.schema.teams).set({ captainUserId: rivalMod }).where(eq(L.schema.teams.id, teamId!));
  assert.deepEqual(await C.endCoHosting(cohostId, hostOwner), { ok: true, removedTeam: false });
  assert.equal((await teamsOf(ev.id)).find((t) => t.id === teamId)!.captainUserId, null, 'their staff captain steps down');
  const live = (await L.db.select().from(L.schema.teamInvites).where(eq(L.schema.teamInvites.teamId, teamId!))).filter((i) => !i.revokedAt);
  assert.equal(live.length, 0);
  assert.deepEqual(await staffOf(ev.id), []);

  // A captain who is only a player of that clan stays.
  const ev2 = await event();
  const second = await accept(ev2.id);
  await T.setClanTeams(await reload(ev2.id), true, hostOwner);
  const team2 = await enter(ev2.id, await player(rival, 'R10'));
  const [plain] = await L.db.insert(L.schema.users).values({ displayName: 'Plain' }).returning();
  await L.db.update(L.schema.teams).set({ captainUserId: plain.id }).where(eq(L.schema.teams.id, team2!));
  await C.endCoHosting(second, hostOwner);
  assert.equal((await teamsOf(ev2.id)).find((t) => t.id === team2)!.captainUserId, plain.id);
});
