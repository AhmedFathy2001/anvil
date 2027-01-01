// Who a player is told to pay when several clans run an event: the host's staff while the host holds
// the cash, and the staff of the clan whose team they are on or joining when each clan collects.
//
// Run: npx tsx --test tests/fee-collectors-db.test.ts

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { dropDatabase, loadDb, resetDatabase, useTestDatabase } from './helpers/testDb.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('fee-collectors');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let lib: typeof import('../src/lib/feeCollectors.ts');
let held: typeof import('../src/lib/heldEntries.ts');
let E = 0;
let host = 0;
let rival = 0;
let hostTeam = 0;
let rivalTeam = 0;
const who: Record<string, { player: number; account: number; seat: number; user: number }> = {};

function session(userId: number): string {
  const payload = JSON.stringify({ userId, iat: Date.now(), sessionVersion: 0 });
  const sig = crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET || 'dev-admin-secret').update(payload).digest('hex');
  return `admin_session=${Buffer.from(payload).toString('base64')}.${sig}`;
}

async function inRequest<T>(req: Request, fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const store = {
    type: 'request',
    phase: 'render',
    headers: HeadersAdapter.seal(new Headers(req.headers)),
    cookies: RequestCookiesAdapter.seal(new RequestCookies(new Headers({ cookie: req.headers.get('cookie') ?? '' }))),
  };
  return workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, fn));
}

const event = async (cashPolicy = 'each-settles') => ({ ...(await db.query.events.findFirst({ where: eq(s.events.id, E) }))!, cashPolicy });
const signup = async (name: string, over: Partial<typeof s.eventSignups.$inferInsert> = {}) =>
  (await db.insert(s.eventSignups).values({ eventId: E, userId: who[name].user, clanMemberId: who[name].seat, status: 'pending', ...over }).returning())[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  lib = await import('../src/lib/feeCollectors.ts');
  held = await import('../src/lib/heldEntries.ts');
  [host, rival] = (await db.insert(s.hosts).values([{ slug: 'host', name: 'Host', status: 'active' }, { slug: 'rival', name: 'Rival', status: 'active' }]).returning()).map((c) => c.id);
  E = (await db.insert(s.events).values({ clanId: host, name: 'Clash', boardSize: 3, signupFee: 15_000_000, cashPolicy: 'each-settles', teamFormation: 'per_clan' }).returning())[0].id;
  await db.insert(s.eventCohosts).values({ eventId: E, clanId: rival, status: 'accepted' });
  [hostTeam, rivalTeam] = (await db.insert(s.teams).values([{ eventId: E, clanId: host, name: 'Host', color: '#c00' }, { eventId: E, clanId: rival, name: 'Rival', color: '#00c' }]).returning()).map((t) => t.id);
  for (const [name, clan, kind] of [['Homer', host, 'member'], ['Visitor', rival, 'member'], ['Drifter', host, 'guest'], ['Waiting', host, 'guest'], ['Seated', host, 'guest']] as const) {
    const [p] = await db.insert(s.players).values({ displayName: name }).returning();
    const [u] = await db.insert(s.users).values({ displayName: name, discordId: `d-${name}`, playerId: p.id }).returning();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
    const [m] = await db.insert(s.clanMemberships).values({ clanId: clan, accountId: a.id, kind }).returning();
    who[name] = { player: p.id, account: a.id, seat: m.id, user: u.id };
  }
  const [op] = await db.insert(s.players).values({ displayName: 'Outsider' }).returning();
  const [ou] = await db.insert(s.users).values({ displayName: 'Outsider', discordId: 'd-Outsider', playerId: op.id }).returning();
  who.Outsider = { player: op.id, account: 0, seat: 0, user: ou.id };
  for (const [name, clanId, role] of [['Host Boss', host, 'owner'], ['Rival Admin', rival, 'admin'], ['Rival Mod', rival, 'moderator'], ['Rival Till', rival, 'treasurer']] as const) {
    const [u] = await db.insert(s.users).values({ displayName: name, discordId: `d-${name}` }).returning();
    await db.insert(s.clanStaff).values({ clanId, userId: u.id, role });
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('before signing up, it is the clan whose team they are joining', async () => {
  const at = async (name: string, joiningTeamId: number | null) => lib.feeClanOf({ event: await event(), playerId: who[name].player, signup: null, joiningTeamId });
  assert.equal(await at('Drifter', rivalTeam), rival, 'a guest on the other clan’s link');
  assert.equal(await at('Drifter', hostTeam), host);
  assert.equal(await at('Visitor', null), rival, 'the other clan’s own member');
  assert.equal(await at('Homer', null), host);
  assert.equal(await at('Homer', 999_999), host, 'a team that isn’t on this event says nothing');
});

test('where the host holds the cash, everybody pays the host', async () => {
  assert.equal(await lib.feeClanOf({ event: await event('host-holds'), playerId: who.Visitor.player, signup: null, joiningTeamId: rivalTeam }), host);
  assert.equal(await lib.feeClanOf({ event: await event('clans-collect-host-pays'), playerId: who.Visitor.player, signup: null }), rival);
});

test('after signing up, it follows the team they asked for, were invited to, or are on', async () => {
  const at = async (name: string, row: Awaited<ReturnType<typeof signup>>, joiningTeamId?: number) => lib.feeClanOf({ event: await event(), playerId: who[name].player, signup: row, joiningTeamId });

  const asked = await signup('Drifter', { requestedTeamId: rivalTeam });
  assert.equal(await at('Drifter', asked), rival);
  assert.equal(await at('Drifter', asked, hostTeam), rival, 'the address bar can’t change it any more');

  const [invite] = await db.insert(s.teamInvites).values({ token: 'g5d4udvb42ax2n7y', teamId: rivalTeam, eventId: E }).returning();
  const waits = await signup('Waiting');
  assert.equal(await at('Waiting', waits), host);
  await held.noteHeldInvite({ clanId: host, seatId: who.Waiting.seat, signupId: waits.id, eventId: E, inviteId: invite.id });
  assert.equal(await at('Waiting', waits), rival, 'their link counts while staff confirm the character');

  const seated = await signup('Seated', { status: 'approved', requestedTeamId: hostTeam });
  await db.insert(s.eventParticipants).values({ eventId: E, clanMemberId: who.Seated.seat, accountId: who.Seated.account, name: 'Seated', teamId: rivalTeam });
  assert.equal(await at('Seated', seated), rival, 'the team they are on beats the one they asked for');

  assert.equal(await at('Visitor', await signup('Visitor')), rival);
});

test('a co-host that left hands its players’ fees back to the host', async () => {
  await db.delete(s.eventCohosts).where(eq(s.eventCohosts.eventId, E));
  const row = (await db.query.eventSignups.findFirst({ where: eq(s.eventSignups.userId, who.Seated.user) }))!;
  assert.equal(await lib.feeClanOf({ event: await event(), playerId: who.Seated.player, signup: row }), host);
  const waiting = (await db.query.eventSignups.findFirst({ where: eq(s.eventSignups.userId, who.Visitor.user) }))!;
  for (const teamFormation of ['per_clan', 'draft']) {
    assert.equal(await lib.feeClanOf({ event: { ...(await event()), teamFormation }, playerId: who.Visitor.player, signup: waiting }), host, `not on a team yet, ${teamFormation}`);
  }
  await db.insert(s.eventCohosts).values({ eventId: E, clanId: rival, status: 'accepted' });
});

test('through the route: the other clan’s staff can be named, the host’s can’t', async () => {
  const route = await import('../src/app/api/events/[eventId]/signup/report-payment/route.ts');
  const call = async (name: string, method: 'GET' | 'POST', query = '', body?: unknown) => {
    const req = new Request(`https://example.test/api/x${query}`, {
      method,
      headers: { cookie: session(who[name].user), 'Content-Type': 'application/json', ...clanHeaders('host') },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const res = await inRequest(req, () => route[method](req, { params: Promise.resolve({ eventId: String(E) }) }));
    return { status: res.status, json: await res.json() };
  };
  const staff = new Map((await db.select().from(s.users)).map((u) => [u.displayName, u.id]));
  const row = (await db.query.eventSignups.findFirst({ where: eq(s.eventSignups.userId, who.Seated.user) }))!;
  await db.insert(s.signupFees).values({ signupId: row.id, amount: 15_000_000, status: 'pending' });

  const seen = await call('Seated', 'GET');
  assert.equal(seen.json.clanName, 'Rival');
  assert.deepEqual(seen.json.collectors.map((c: { displayName: string }) => c.displayName), ['Rival Till', 'Rival Admin']);
  assert.equal((await call('Seated', 'POST', '', { collectorUserId: staff.get('Host Boss') })).status, 400);
  assert.equal((await call('Seated', 'POST', '', { collectorUserId: staff.get('Rival Till') })).json.fee.status, 'reported');

  // Nobody's guest, no sign-up, an invited-only event: the address alone says nothing about the other clan.
  await db.update(s.events).set({ visibility: 'invited' }).where(eq(s.events.id, E));
  assert.equal((await call('Outsider', 'GET', `?team=${rivalTeam}`)).status, 404);
  assert.equal((await call('Outsider', 'GET', `?team=${hostTeam}&invite=g5d4udvb42ax2n7y`)).json.clanName, 'Rival', 'a link answers for its own team only');
  const linked = await call('Outsider', 'GET', `?team=${rivalTeam}&invite=g5d4udvb42ax2n7y`);
  assert.equal(linked.json.clanName, 'Rival');
  assert.ok(linked.json.collectors.every((c: { discordUsername: string | null }) => c.discordUsername === null));
});

test('the list is that clan’s own, treasurers first, and never its moderators', async () => {
  const r = await lib.feeCollectors(rival);
  assert.equal(r.clanName, 'Rival');
  assert.deepEqual(r.collectors.map((c) => c.displayName), ['Rival Till', 'Rival Admin']);
  assert.deepEqual((await lib.feeCollectors(host)).collectors.map((c) => c.displayName), ['Host Boss']);
});
