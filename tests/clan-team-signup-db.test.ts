// Signing up from the plugin's side panel for a board where each clan is a team: a member's team is
// their own clan's and nothing asks them; a guest picks one, and approving them puts them on it.
//
// Run: npx tsx --test tests/clan-team-signup-db.test.ts

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { dropDatabase, loadDb, resetDatabase, useTestDatabase } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-team-signup');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let panel: typeof import('../src/lib/pluginUi/signupPanel.ts');
let E = 0;
const team: Record<string, number> = {};
const seat: Record<string, number> = {};
const user: Record<string, number> = {};

const req = (who: string) => new Request('https://example.test/api/plugin/ui?clan=host', { headers: { Authorization: `Bearer tok-${who}`, 'X-Anvil-Text-Input': '1' } });
const form = async (who: string) => JSON.stringify(await panel.bingoSignupForm(req(who), { event: String(E) }));
const send = async (who: string, fields: Record<string, string> = {}) =>
  JSON.stringify(await panel.bingoSignupAct(req(who), { event: String(E) }, { acct: String(seat[who]), ...fields }, async (_r, a) => ({ ui: { t: 'text', text: JSON.stringify(a) } }) as never));
const signupOf = (who: string) => db.query.eventSignups.findFirst({ where: eq(s.eventSignups.userId, user[who]) });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  panel = await import('../src/lib/pluginUi/signupPanel.ts');
  const clans = await db.insert(s.hosts).values([{ slug: 'host', name: 'Host', status: 'active' }, { slug: 'rival', name: 'Rival', status: 'active' }]).returning();
  const [host, rival] = clans.map((c) => c.id);
  E = (await db.insert(s.events).values({ clanId: host, name: 'Clash', boardSize: 3, teamFormation: 'per_clan', startDate: new Date(Date.now() + 9 * 86400_000).toISOString() }).returning())[0].id;
  await db.insert(s.eventCohosts).values({ eventId: E, clanId: rival, status: 'accepted' });
  for (const t of await db.insert(s.teams).values([{ eventId: E, clanId: host, name: 'Host team', color: '#c00' }, { eventId: E, clanId: rival, name: 'Rival team', color: '#00c' }]).returning()) team[t.name] = t.id;
  for (const [name, clan, kind] of [['Homer', host, 'member'], ['Visitor', rival, 'member'], ['Drifter', host, 'guest']] as const) {
    const [p] = await db.insert(s.players).values({ displayName: name }).returning();
    const [u] = await db.insert(s.users).values({ displayName: name, discordId: `d-${name}`, playerId: p.id, pluginTokenHash: createHash('sha256').update(`tok-${name}`).digest('hex') }).returning();
    const now = new Date().toISOString();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase(), claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' }).returning();
    const [m] = await db.insert(s.clanMemberships).values({ clanId: clan, accountId: a.id, kind }).returning();
    user[name] = u.id;
    seat[name] = m.id;
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a member is told their team and never asked, and asking for another changes nothing', async () => {
  const f = await form('Homer');
  assert.match(f, /You’ll play for Host team, your clan’s team/);
  assert.doesNotMatch(f, /"name":"team"/);
  assert.match(await send('Homer', { team: String(team['Rival team']) }), /You’ll play for Host team once the host approves you/);
  assert.equal((await signupOf('Homer'))?.requestedTeamId, null);
});

test('a co-host’s own member goes with their clan', async () => {
  assert.match(await form('Visitor'), /You’ll play for Rival team/);
});

test('a guest picks a team, and it is theirs once approved', async () => {
  const f = await form('Drifter');
  assert.match(f, /"name":"team"/);
  assert.match(f, new RegExp(`"value":"${team['Host team']}"`), 'the clan they guest in to start with');
  assert.match(await send('Drifter', { team: String(team['Rival team']) }), /You’ll play for Rival team once/);
  assert.equal((await signupOf('Drifter'))?.requestedTeamId, team['Rival team']);
  const state = await panel.bingoSignupState(req('Drifter'), E);
  assert.deepEqual(state?.team, { name: 'Rival team', sure: false });
});

test('a member’s character never carries the guest’s request, and with approval off a guest waits to be placed', async () => {
  const { submitEventSignup } = await import('../src/lib/eventSignupSubmit.ts');
  const now = new Date().toISOString();
  const [home] = await db.query.hosts.findMany({ where: eq(s.hosts.slug, 'host') });
  const [p] = await db.insert(s.players).values({ displayName: 'Two' }).returning();
  const [u] = await db.insert(s.users).values({ displayName: 'Two', discordId: 'd-Two', playerId: p.id }).returning();
  const seats: number[] = [];
  for (const [rsn, kind, isPrimary] of [['Two Guest', 'guest', 1], ['Two Member', 'member', 0]] as const) {
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), isPrimary, claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' }).returning();
    seats.push((await db.insert(s.clanMemberships).values({ clanId: home.id, accountId: a.id, kind }).returning())[0].id);
  }
  await db.update(s.events).set({ maxAccountsPerPerson: 2, signupsAutoApprove: true }).where(eq(s.events.id, E));
  const res = await submitEventSignup({ userId: u.id, playerId: p.id }, E, { clanMemberIds: seats, requestedTeamId: team['Rival team'] });
  assert.equal(res.status < 300, true, await res.clone().text());
  const rows = await db.query.eventSignups.findMany({ where: eq(s.eventSignups.userId, u.id) });
  const askedBy = new Map(rows.map((r) => [r.clanMemberId, r.requestedTeamId]));
  assert.deepEqual(rows.map((r) => r.status), ['approved', 'approved']);
  assert.deepEqual([askedBy.get(seats[0]), askedBy.get(seats[1])], [team['Rival team'], null]);
  const on = await db.query.eventParticipants.findMany({ where: eq(s.eventParticipants.eventId, E) });
  assert.equal(on.find((x) => x.clanMemberId === seats[0])?.teamId ?? null, null, 'not on the side they asked for until staff say so');
  assert.equal(on.find((x) => x.clanMemberId === seats[1])?.teamId, team['Host team']);
});

test('with approval off, each character goes to its own clan’s team, first time and when sent again', async () => {
  const { submitEventSignup } = await import('../src/lib/eventSignupSubmit.ts');
  const now = new Date().toISOString();
  const [home] = await db.query.hosts.findMany({ where: eq(s.hosts.slug, 'host') });
  const [away] = await db.query.hosts.findMany({ where: eq(s.hosts.slug, 'rival') });
  const [p] = await db.insert(s.players).values({ displayName: 'Split' }).returning();
  const [u] = await db.insert(s.users).values({ displayName: 'Split', discordId: 'd-Split', playerId: p.id }).returning();
  const seats: number[] = [];
  for (const [rsn, clans, isPrimary] of [['Split Home', [[home.id, 'member']], 1], ['Split Away', [[home.id, 'guest'], [away.id, 'member']], 0], ['Split Guest', [[home.id, 'guest']], 0]] as const) {
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), isPrimary, claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' }).returning();
    const rows = await db.insert(s.clanMemberships).values(clans.map(([clanId, kind]) => ({ clanId, accountId: a.id, kind }))).returning();
    seats.push(rows[0].id);
  }
  await db.update(s.events).set({ maxAccountsPerPerson: 3 }).where(eq(s.events.id, E));
  for (let i = 0; i < 2; i++) {
    const res = await submitEventSignup({ userId: u.id, playerId: p.id }, E, { clanMemberIds: seats });
    assert.ok(res.status < 300, await res.clone().text());
    const on = await db.query.eventParticipants.findMany({ where: eq(s.eventParticipants.eventId, E) });
    assert.deepEqual(seats.map((id) => on.find((x) => x.clanMemberId === id)?.teamId ?? null), [team['Host team'], team['Rival team'], null]);
  }
});

test('the other side’s captain neither sees nor approves guests asking for their team', async () => {
  await db.update(s.teams).set({ captainUserId: user.Visitor }).where(eq(s.teams.id, team['Rival team']));
  const { GET, POST } = await import('../src/app/api/team/[teamId]/requests/route.ts');
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const payload = JSON.stringify({ userId: user.Visitor, iat: Date.now(), sessionVersion: 0 });
  const sig = createHmac('sha256', process.env.ADMIN_SESSION_SECRET || 'dev-admin-secret').update(payload).digest('hex');
  const headers = new Headers({ cookie: `admin_session=${Buffer.from(payload).toString('base64')}.${sig}`, 'Content-Type': 'application/json' });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(headers), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const asCaptain = <T,>(fn: () => Promise<T>) => workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, fn));
  const ctx = { params: Promise.resolve({ teamId: String(team['Rival team']) }) };
  const asked = (await signupOf('Drifter'))!;
  const list = await asCaptain(() => GET(new Request('https://example.test/x', { headers }), ctx));
  assert.deepEqual([list.status, await list.json()], [200, { requests: [] }]);
  const yes = await asCaptain(() => POST(new Request('https://example.test/x', { method: 'POST', headers, body: JSON.stringify({ signupId: asked.id, action: 'approve' }) }), ctx));
  assert.equal(yes.status, 403);
  assert.match((await yes.json()).error, /own staff approve/);
  assert.equal((await signupOf('Drifter'))?.status, 'pending');
});

test('somebody in one of the clans can sign up with a character that isn’t, as a guest of this event alone', async () => {
  const { submitEventSignup } = await import('../src/lib/eventSignupSubmit.ts');
  const { withdrawEventSignup } = await import('../src/lib/eventSignupSubmit.ts');
  const { otherCharactersFor, signupSeatsFor } = await import('../src/lib/eventSeats.ts');
  const [host, rival] = [(await db.query.hosts.findFirst({ where: eq(s.hosts.slug, 'host') }))!.id, (await db.query.hosts.findFirst({ where: eq(s.hosts.slug, 'rival') }))!.id];
  const [away] = await db.insert(s.hosts).values({ slug: 'away', name: 'Away', status: 'active' }).returning();
  const [p] = await db.insert(s.players).values({ displayName: 'Many' }).returning();
  const [u] = await db.insert(s.users).values({ displayName: 'Many', discordId: 'd-Many', playerId: p.id, pluginTokenHash: createHash('sha256').update('tok-Many').digest('hex') }).returning();
  const now = new Date().toISOString();
  const acc: Record<string, number> = {};
  for (const [rsn, isPrimary, clan, kind, method] of [['Many Main', 1, rival, 'member', 'plugin'], ['Many Alt', 0, away.id, 'member', 'plugin'], ['Many Claim', 0, null, null, 'manual']] as const) {
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), isPrimary, claimedAt: now, verifiedAt: method === 'manual' ? null : now, provisional: method === 'manual' ? 1 : 0, verificationMethod: method }).returning();
    if (clan) await db.insert(s.clanMemberships).values({ clanId: clan, accountId: a.id, kind });
    acc[rsn] = a.id;
  }
  // A guest seat in the co-host is not a place in the event either, and hid the character before.
  await db.insert(s.clanMemberships).values({ clanId: rival, accountId: acc['Many Alt'], kind: 'guest' });
  await db.update(s.events).set({ maxAccountsPerPerson: 1, signupsAutoApprove: false }).where(eq(s.events.id, E));
  const event = { id: E, clanId: host };
  const seats = await signupSeatsFor(event, p.id);
  assert.deepEqual(seats.map((x) => x.rsn), ['Many Main']);
  assert.deepEqual((await otherCharactersFor(event, p.id, seats)).map((o) => o.rsn), ['Many Alt'], 'an unproven claim is not offered');
  assert.deepEqual(await otherCharactersFor(event, p.id, []), [], 'somebody with no seat of their own goes through the door');

  user.Many = u.id;
  const f = await form('Many');
  assert.match(f, /Many Alt \(guest\)/);

  const me = { userId: u.id, playerId: p.id };
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [-acc['Many Claim']] })).status, 403);
  const [drifter] = await db.select().from(s.accounts).where(eq(s.accounts.rsn, 'Drifter'));
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [-drifter.id] })).status, 403, 'somebody else’s character');

  const res = await submitEventSignup(me, E, { clanMemberIds: [-acc['Many Alt']], requestedTeamId: team['Rival team'] });
  assert.equal(res.status, 200, await res.clone().text());
  const row = (await signupOf('Many'))!;
  const seatRow = (await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, row.clanMemberId!) }))!;
  assert.deepEqual([seatRow.kind, seatRow.eventId, seatRow.clanId, seatRow.accountId], ['event', E, host, acc['Many Alt']], 'a seat for this event, not on the clan’s lists');
  assert.equal(row.requestedTeamId, team['Rival team']);

  // Sent again with the id the page had before: the same seat, no second sign-up.
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [-acc['Many Alt']], requestedTeamId: team['Rival team'] })).status, 200);
  assert.equal((await db.select().from(s.eventSignups).where(eq(s.eventSignups.userId, u.id))).length, 1);

  // An event that asks about every outsider still asks, where members go straight in.
  await db.update(s.events).set({ signupsAutoApprove: true, entry: 'approval' }).where(eq(s.events.id, E));
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [seatRow.id], requestedTeamId: team['Rival team'] })).status, 200);
  assert.equal((await signupOf('Many'))!.status, 'pending');
  await db.update(s.events).set({ signupsAutoApprove: false, entry: 'open' }).where(eq(s.events.id, E));

  // Turned down with one character: another is not a way round it.
  await db.update(s.eventSignups).set({ status: 'rejected' }).where(eq(s.eventSignups.id, row.id));
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [-acc['Many Alt']] })).status, 403);

  await withdrawEventSignup(me, E);
  assert.equal((await signupOf('Many'))!.status, 'rejected', 'withdrawing doesn’t wipe the host’s no');
  await db.update(s.events).set({ signupsAutoApprove: true }).where(eq(s.events.id, E));
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [seats[0].id] })).status, 200);
  await db.insert(s.teamInvites).values({ token: 'g5d4udvb42ax2n7y', teamId: team['Rival team'], eventId: E }).onConflictDoNothing();
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [seats[0].id], inviteToken: 'g5d4udvb42ax2n7y' })).status, 200);
  assert.equal((await submitEventSignup(me, E, { clanMemberIds: [seatRow.id], inviteToken: 'g5d4udvb42ax2n7y' })).status, 403, 'a team’s link is no way round it either');
  const both = await db.select().from(s.eventSignups).where(eq(s.eventSignups.userId, u.id));
  assert.deepEqual(both.map((x) => x.status).sort(), ['pending', 'rejected'], 'their clan character may ask again, and the host still decides');
  await db.update(s.events).set({ signupsAutoApprove: false }).where(eq(s.events.id, E));

  // A link kept for a character staff had yet to confirm is not used after the host's no.
  const { completeHeldEntries, noteHeldInvite } = await import('../src/lib/heldEntries.ts');
  const waits = both.find((x) => x.status === 'pending')!;
  const [link] = await db.select().from(s.teamInvites).where(eq(s.teamInvites.token, 'g5d4udvb42ax2n7y'));
  await noteHeldInvite({ clanId: host, seatId: waits.clanMemberId!, signupId: waits.id, eventId: E, inviteId: link.id });
  const done = await completeHeldEntries({ clanId: host, seatId: waits.clanMemberId!, actorUserId: null, by: 'plugin' });
  assert.deepEqual([done.approved.length, done.waiting.length], [0, 1]);

  // Staff closed its place in the event, or ended its seat in the clan: not offered.
  await db.update(s.clanMemberships).set({ leftAt: now }).where(eq(s.clanMemberships.id, seatRow.id));
  assert.deepEqual(await otherCharactersFor(event, p.id, seats), []);
  await db.update(s.clanMemberships).set({ kind: 'guest', eventId: null, source: 'manual' }).where(eq(s.clanMemberships.id, seatRow.id));
  assert.deepEqual(await otherCharactersFor(event, p.id, seats), []);
  await db.update(s.clanMemberships).set({ source: 'application' }).where(eq(s.clanMemberships.id, seatRow.id));
  assert.equal((await otherCharactersFor(event, p.id, seats)).length, 1, 'a visit that lapsed by itself is no answer');

  // A clan that takes no guests offers none.
  await db.update(s.hosts).set({ guestPolicy: 'closed' }).where(eq(s.hosts.id, host));
  assert.deepEqual(await otherCharactersFor(event, p.id, seats), []);
  await db.update(s.hosts).set({ guestPolicy: 'approval' }).where(eq(s.hosts.id, host));
});

test('with one character the panel sends no account, and it signs up with that one', async () => {
  const back = async (_r: unknown, a: unknown) => ({ ui: { t: 'text', text: JSON.stringify(a) } }) as never;
  const out = JSON.stringify(await panel.bingoSignupAct(req('Homer'), { event: String(E) }, {}, back));
  assert.doesNotMatch(out, /Pick the account/);
});
