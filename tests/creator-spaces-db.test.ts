// Creator spaces against a real database: making one with no in-game name, the one-each cap, and
// the entry rule — a stranger walks straight into an open creator event, an approval one still
// waits, and an ordinary clan's open event is exactly as strict as before.
//
// Run: npm run test:creators   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';

const DB = useTestDatabase('creator-spaces');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let C: typeof import('../src/lib/clanCreate.ts');
let E: typeof import('../src/lib/eventEntry.ts');
let A: typeof import('../src/lib/eventAccess.ts');
let L: typeof import('../src/lib/clanListing.ts');
let setupStatus: typeof import('../src/lib/setupStatus.ts')['getSetupStatus'];

let n = 0;
/** A person with a login and one verified character. */
async function person(name: string): Promise<{ userId: number; playerId: number; accountId: number }> {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: name }).returning();
  const [a] = await db
    .insert(s.accounts)
    .values({ playerId: pl.id, rsn: name, rsnNormalized: name.toLowerCase(), verifiedAt: new Date().toISOString() })
    .returning();
  const [u] = await db
    .insert(s.users)
    .values({ playerId: pl.id, displayName: name, discordId: `99300000000000${String(n).padStart(4, '0')}` })
    .returning();
  return { userId: u.id, playerId: pl.id, accountId: a.id };
}

let streamer: Awaited<ReturnType<typeof person>>;
let spaceId: number;
let openEvent: number;
let approvalEvent: number;
/** Seated through the open event. */
let viewer1: Awaited<ReturnType<typeof person>>;
let G: typeof import('../src/lib/guestAdmission.ts');
let Seats: typeof import('../src/lib/eventSeats.ts');
let H: typeof import('../src/lib/creatorHome.ts');

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  C = await import('../src/lib/clanCreate.ts');
  E = await import('../src/lib/eventEntry.ts');
  A = await import('../src/lib/eventAccess.ts');
  L = await import('../src/lib/clanListing.ts');
  ({ getSetupStatus: setupStatus } = await import('../src/lib/setupStatus.ts'));
  G = await import('../src/lib/guestAdmission.ts');
  Seats = await import('../src/lib/eventSeats.ts');
  H = await import('../src/lib/creatorHome.ts');
  streamer = await person('Streamer');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const showcase = (clanId: number, value: string) =>
  db.update(s.settings).set({ value }).where(and(eq(s.settings.clanId, clanId), eq(s.settings.key, 'public_showcase')));

test('a creator space is made with no in-game name: open, public, unlisted, owned', async () => {
  const r = await C.createCreatorSpace({
    slug: 'cool-streamer',
    name: 'Cool Streamer',
    ownerUserId: streamer.userId,
    // An old client still sending a typed link: ignored, never stored (links come from OAuth only).
    ...({ twitchUrl: 'https://www.twitch.tv/coolstreamer' } as object),
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  if (!r.ok) return;
  spaceId = r.clanId;

  const row = (await db.query.hosts.findFirst({ where: eq(s.hosts.id, spaceId) }))!;
  assert.equal(row.kind, 'creator');
  assert.equal(await db.query.clans.findFirst({ where: eq(s.clans.id, spaceId) }), undefined, 'a space is not a clan');
  assert.equal(row.guestPolicy, 'open');
  assert.equal(row.visibility, 'public');

  const owner = await db.query.clanStaff.findFirst({
    where: and(eq(s.clanStaff.clanId, spaceId), eq(s.clanStaff.userId, streamer.userId)),
  });
  assert.equal(owner?.role, 'owner');

  const twitch = await db.query.settings.findFirst({
    where: and(eq(s.settings.clanId, spaceId), eq(s.settings.key, 'creator_twitch_url')),
  });
  assert.equal(twitch, undefined, 'a typed stream link is not stored');

  // Not in the directory until it opts in.
  const listed = async () =>
    (
      await db
        .select({ id: s.hosts.id })
        .from(s.hosts)
        .leftJoin(s.settings, L.showcaseJoinOn())
        .where(and(L.listedClanWhere(), eq(s.hosts.id, spaceId)))
    ).length > 0;
  assert.equal(await listed(), false, 'unlisted by default');
  await showcase(spaceId, 'on');
  assert.equal(await listed(), true, 'Advertise on Anvil lists it');
  await showcase(spaceId, 'off');
  assert.equal(await listed(), false);

  // Its checklist is the creator one, and it never sends anyone to the in-game setup wizard.
  const setup = await setupStatus(spaceId);
  assert.equal(setup.creator, true);
  assert.deepEqual(
    setup.steps.map((st) => st.key),
    ['event', 'share', 'stream', 'discord'],
  );
  // Connecting a stream and Discord are extras: a fresh space is not held up by either.
  assert.deepEqual(
    setup.steps.filter((st) => st.optional).map((st) => st.key),
    ['stream', 'discord'],
  );
  assert.equal(setup.isFresh, false);
});

test('one creator space per person', async () => {
  assert.equal(await C.ownedCreatorSpaceCount(streamer.userId), 1);
  const again = await C.createCreatorSpace({ slug: 'second-space', name: 'Second', ownerUserId: streamer.userId });
  assert.equal(again.ok, false);
  assert.equal(await db.query.hosts.findFirst({ where: eq(s.hosts.slug, 'second-space') }), undefined);

  // Somebody else may still make theirs.
  const other = await person('Other Host');
  const theirs = await C.createCreatorSpace({ slug: 'other-host', name: 'Other Host', ownerUserId: other.userId });
  assert.equal(theirs.ok, true);
});

test('bad input is refused: taken address', async () => {
  const p = await person('Linky');
  const taken = await C.createCreatorSpace({ slug: 'cool-streamer', name: 'Dup', ownerUserId: p.userId });
  assert.equal(taken.ok, false);
  assert.equal(await C.ownedCreatorSpaceCount(p.userId), 0);
});

test('public stream links come only from OAuth-connected channels; typed values are never shown', async () => {
  // A typed link left over from before (the retired settings): the page must not show it.
  await db.insert(s.settings).values([
    { clanId: spaceId, key: 'creator_twitch_url', value: 'https://twitch.tv/famousstreamer' },
    { clanId: spaceId, key: 'creator_kick_url', value: 'https://kick.com/famousstreamer' },
  ]);
  assert.deepEqual(await H.creatorLinks(spaceId), [], 'typed links ignored: nothing connected, nothing shown');
  assert.deepEqual((await H.creatorHomeView(spaceId))!.links, []);

  // Connect Twitch, Kick and YouTube (what the OAuth callbacks store). Links are built from them.
  const tok = { accessToken: 'x', refreshToken: 'y', expiresAt: '2099-01-01T00:00:00Z', scope: 's' };
  await db.insert(s.clanTwitchChannels).values({ clanId: spaceId, twitchUserId: '111', twitchLogin: 'RealStreamer', ...tok });
  await db.insert(s.clanKickChannels).values({
    clanId: spaceId,
    kickUserId: '222',
    kickSlug: 'realstreamer',
    ...tok,
    connectedAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  });
  await db.insert(s.clanYoutubeChannels).values({
    clanId: spaceId,
    youtubeChannelId: 'UCabcdefghijklmnopqrstuv',
    title: 'Real Streamer',
    handle: '@RealStreamer',
    ...tok,
  });
  const links = await H.creatorLinks(spaceId);
  assert.deepEqual(
    links.map((l) => [l.platform, l.url]),
    [
      ['twitch', 'https://www.twitch.tv/realstreamer'],
      ['youtube', 'https://www.youtube.com/@RealStreamer'],
      ['kick', 'https://kick.com/realstreamer'],
    ],
  );
  assert.ok(!links.some((l) => l.url.includes('famousstreamer')), 'the typed value never leaks through');

  // Disconnecting deletes the row, and the link goes with it.
  await db.delete(s.clanTwitchChannels).where(eq(s.clanTwitchChannels.clanId, spaceId));
  await db.delete(s.clanKickChannels).where(eq(s.clanKickChannels.clanId, spaceId));
  await db.delete(s.clanYoutubeChannels).where(eq(s.clanYoutubeChannels.clanId, spaceId));
  assert.deepEqual(await H.creatorLinks(spaceId), []);
});

test('a stranger entering an OPEN creator event is seated at once', async () => {
  [{ id: openEvent }, { id: approvalEvent }] = await db
    .insert(s.events)
    .values([
      { clanId: spaceId, name: 'Viewer Bingo', boardSize: 5, entry: 'open' },
      { clanId: spaceId, name: 'Careful Bingo', boardSize: 5, entry: 'approval' },
    ])
    .returning();

  const viewer = await person('Viewer');
  viewer1 = viewer;
  assert.deepEqual(await A.canEnterEvent({ eventId: openEvent, playerId: viewer.playerId }), {
    outcome: 'outsider',
    needsApproval: false,
  });

  const r = await E.enterEvent({
    eventId: openEvent,
    playerId: viewer.playerId,
    accountId: viewer.accountId,
    actorUserId: viewer.userId,
  });
  assert.equal(r.outcome, 'seated', JSON.stringify(r));
  const seat = await db.query.clanMemberships.findFirst({
    where: and(eq(s.clanMemberships.clanId, spaceId), eq(s.clanMemberships.accountId, viewer.accountId)),
  });
  // An EVENT seat for this event (lib/eventPlayers), never a guest one.
  assert.equal(seat?.kind, 'event');
  assert.equal(seat?.eventId, openEvent);
  assert.equal(seat?.leftAt, null);
  const asked = await db.query.clanJoinRequests.findFirst({ where: eq(s.clanJoinRequests.accountId, viewer.accountId) });
  assert.equal(asked, undefined, 'no request filed');

  // Seated now, so the ordinary sign-up path applies.
  assert.deepEqual(await A.canEnterEvent({ eventId: openEvent, playerId: viewer.playerId }), { outcome: 'insider' });
});

test('an APPROVAL creator event still waits on the host', async () => {
  // A real RSN (≤12 chars): pendingRequests hides implausible names, the per-event count does not.
  const viewer = await person('Patient');
  assert.deepEqual(await A.canEnterEvent({ eventId: approvalEvent, playerId: viewer.playerId }), {
    outcome: 'outsider',
    needsApproval: true,
  });

  const r = await E.enterEvent({
    eventId: approvalEvent,
    playerId: viewer.playerId,
    accountId: viewer.accountId,
    actorUserId: viewer.userId,
  });
  assert.equal(r.outcome, 'pending', JSON.stringify(r));
  const seat = await db.query.clanMemberships.findFirst({
    where: and(eq(s.clanMemberships.clanId, spaceId), eq(s.clanMemberships.accountId, viewer.accountId)),
  });
  assert.equal(seat, undefined, 'no seat until approved, although the space admits guests openly');
  const req = await db.query.clanJoinRequests.findFirst({
    where: and(eq(s.clanJoinRequests.clanId, spaceId), eq(s.clanJoinRequests.accountId, viewer.accountId)),
  });
  assert.equal(req?.status, 'pending');
});

test('a seat won through an OPEN event does not let them into an APPROVAL one', async () => {
  // Seated in the space already — but that seat opens the open event only, and this one asks about everyone.
  assert.deepEqual(await A.canEnterEvent({ eventId: approvalEvent, playerId: viewer1.playerId }), {
    outcome: 'outsider',
    needsApproval: true,
  });
  const approvalRow = { id: approvalEvent, clanId: spaceId };
  assert.deepEqual(await Seats.signupSeatsFor(approvalRow, viewer1.playerId), [], 'nothing to sign up with yet');
  assert.equal((await Seats.signupSeatsFor({ id: openEvent, clanId: spaceId }, viewer1.playerId)).length, 1, 'the open event still works');

  const r = await E.enterEvent({
    eventId: approvalEvent,
    playerId: viewer1.playerId,
    accountId: viewer1.accountId,
    actorUserId: viewer1.userId,
  });
  assert.equal(r.outcome, 'pending', JSON.stringify(r));
  const req = await db.query.clanJoinRequests.findFirst({
    where: and(eq(s.clanJoinRequests.accountId, viewer1.accountId), eq(s.clanJoinRequests.eventId, approvalEvent)),
  });
  assert.equal(req?.status, 'pending', 'an event-scoped request');
  // Asking twice is still one request.
  await E.enterEvent({ eventId: approvalEvent, playerId: viewer1.playerId, accountId: viewer1.accountId, actorUserId: viewer1.userId });
  const all = await db.query.clanJoinRequests.findMany({ where: eq(s.clanJoinRequests.accountId, viewer1.accountId) });
  assert.equal(all.length, 1);

  // The event's own Sign-ups tab lists it, another event's doesn't, and the dashboard counts it.
  const here = await G.pendingRequests(spaceId, { eventId: approvalEvent });
  assert.ok(here.some((p) => p.id === req!.id) && here.every((p) => p.eventId === approvalEvent));
  assert.equal((await G.pendingRequests(spaceId, { eventId: openEvent })).length, 0);
  assert.equal((await G.pendingRequestCountsByEvent(spaceId)).get(approvalEvent), here.length);

  // The host says yes: that invites them to THIS event, and now they are in.
  const ok = await G.approveRequest(req!.id, spaceId, streamer.userId);
  assert.equal(ok.ok, true);
  assert.deepEqual(await A.canEnterEvent({ eventId: approvalEvent, playerId: viewer1.playerId }), { outcome: 'insider' });
  assert.equal((await Seats.signupSeatsFor(approvalRow, viewer1.playerId)).length, 1);

  // A third approval event is its own question again.
  const [third] = await db.insert(s.events).values({ clanId: spaceId, name: 'Third Bingo', boardSize: 5, entry: 'approval' }).returning();
  assert.deepEqual(await A.canEnterEvent({ eventId: third.id, playerId: viewer1.playerId }), { outcome: 'outsider', needsApproval: true });
});

test('the owner plays their own events on a guest seat, even while a member of a real clan', async () => {
  const [realClan] = await addHosts({ slug: 'real-clan', name: 'Real Clan', inGameName: 'Real Clan' });
  await db
    .insert(s.clanMemberships)
    .values({ clanId: realClan.id, accountId: streamer.accountId, kind: 'member', source: 'roster' });

  // Even the approval event: the host is not asking themselves.
  const r = await E.enterEvent({
    eventId: approvalEvent,
    playerId: streamer.playerId,
    accountId: streamer.accountId,
    actorUserId: streamer.userId,
  });
  assert.equal(r.outcome, 'seated', JSON.stringify(r));
  const seat = await db.query.clanMemberships.findFirst({
    where: and(eq(s.clanMemberships.clanId, spaceId), eq(s.clanMemberships.accountId, streamer.accountId)),
  });
  assert.equal(seat?.kind, 'guest');
});

test('public players: only people on the board of events a stranger may open, only when listed', async () => {
  const seatOf = async (accountId: number) =>
    (await db.query.clanMemberships.findFirst({
      where: and(eq(s.clanMemberships.clanId, spaceId), eq(s.clanMemberships.accountId, accountId)),
    }))!.id;
  // Viewer is on the open event's board.
  await db.insert(s.eventParticipants).values({ eventId: openEvent, name: 'Viewer', accountId: viewer1.accountId, clanMemberId: await seatOf(viewer1.accountId) });
  // Somebody on an invite-only event's board — a stranger may not open that event.
  const secret = await person('Secret Player');
  const [hidden] = await db.insert(s.events).values({ clanId: spaceId, name: 'Private', boardSize: 5, visibility: 'invited' }).returning();
  await db.insert(s.clanMemberships).values({ clanId: spaceId, accountId: secret.accountId, kind: 'guest', source: 'application' });
  await db.insert(s.eventParticipants).values({ eventId: hidden.id, name: 'Secret Player', accountId: secret.accountId, clanMemberId: await seatOf(secret.accountId) });
  // A pending sign-up only, not on any board.
  const pendingPat = await person('Pending Pat');
  await db.insert(s.clanMemberships).values({ clanId: spaceId, accountId: pendingPat.accountId, kind: 'guest', source: 'application' });
  await db.insert(s.eventSignups).values({ eventId: openEvent, userId: pendingPat.userId, clanMemberId: await seatOf(pendingPat.accountId), status: 'pending' });

  // Unlisted (the default): no names for a stranger, but the space's staff still see them.
  const unlisted = (await H.creatorHomeView(spaceId))!;
  assert.deepEqual(unlisted.players, []);
  assert.equal(unlisted.playerCount, null);
  const staffView = (await H.creatorHomeView(spaceId, { viewerIsStaff: true }))!;
  assert.deepEqual(staffView.players.map((p) => p.rsn), ['Viewer']);

  // Listed: the stranger sees exactly the visible board's players.
  await showcase(spaceId, 'on');
  const listed = (await H.creatorHomeView(spaceId))!;
  assert.deepEqual(listed.players.map((p) => p.rsn), ['Viewer'], 'no invite-only player, no pending sign-up');

  // Hidden by the platform: nothing, whatever the space chose.
  await db.update(s.hosts).set({ platformHidden: true }).where(eq(s.hosts.id, spaceId));
  assert.deepEqual((await H.creatorHomeView(spaceId))!.players, []);
  await db.update(s.hosts).set({ platformHidden: false }).where(eq(s.hosts.id, spaceId));
  await showcase(spaceId, 'off');
});

test('an ordinary clan is unchanged: an unvouched stranger on an OPEN event still needs approval', async () => {
  const founder = await person('Founder');
  const made = await C.createClan({
    slug: 'plain-clan',
    name: 'Plain Clan',
    inGameName: 'Plain Clan',
    ownerUserId: founder.userId,
  });
  assert.equal(made.ok, true);
  if (!made.ok) return;
  const row = (await db.query.hosts.findFirst({ where: eq(s.hosts.id, made.clanId) }))!;
  assert.equal(row.kind, 'clan', 'clans default to kind=clan');
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: made.clanId, name: 'Clan Bingo', boardSize: 5, entry: 'open' })
    .returning();

  const stranger = await person('Stranger');
  assert.deepEqual(await A.canEnterEvent({ eventId: ev.id, playerId: stranger.playerId }), {
    outcome: 'outsider',
    needsApproval: true,
  });
  const r = await E.enterEvent({
    eventId: ev.id,
    playerId: stranger.playerId,
    accountId: stranger.accountId,
    actorUserId: stranger.userId,
  });
  assert.equal(r.outcome, 'pending');
  const seat = await db.query.clanMemberships.findFirst({
    where: and(eq(s.clanMemberships.clanId, made.clanId), eq(s.clanMemberships.accountId, stranger.accountId)),
  });
  assert.equal(seat, undefined);

  // And a clan still needs its in-game name.
  const nameless = await C.createClan({ slug: 'nameless', name: 'Nameless', ownerUserId: founder.userId });
  assert.equal(nameless.ok, false);

  // A guest seat in an ordinary clan still counts for its approval events (clan-wide rule unchanged).
  const [clanApproval] = await db
    .insert(s.events)
    .values({ clanId: made.clanId, name: 'Clan Careful', boardSize: 5, entry: 'approval' })
    .returning();
  const guest = await person('Clan Guest');
  await db.insert(s.clanMemberships).values({ clanId: made.clanId, accountId: guest.accountId, kind: 'guest', source: 'application' });
  assert.deepEqual(await A.canEnterEvent({ eventId: clanApproval.id, playerId: guest.playerId }), { outcome: 'insider' });

  // A clan with no showcase row is still listed (unchanged default).
  const listedClan = await db
    .select({ id: s.hosts.id })
    .from(s.hosts)
    .leftJoin(s.settings, L.showcaseJoinOn())
    .where(and(L.listedClanWhere(), eq(s.hosts.id, made.clanId)));
  assert.equal(listedClan.length, 1);
});

test('in-game-clan admin APIs refuse a creator space with a plain 400, and let a clan through', async () => {
  const { refuseCreatorSpace } = await import('../src/lib/creatorGuard.ts');
  const space = (await db.query.hosts.findFirst({ where: eq(s.hosts.id, spaceId) }))!;
  const refused = refuseCreatorSpace(space);
  assert.ok(refused, 'a creator space is refused');
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /in-game clans/);

  const plain = (await db.query.hosts.findFirst({ where: eq(s.hosts.slug, 'plain-clan') }))!;
  assert.equal(refuseCreatorSpace(plain), null, 'an ordinary clan goes through');
  assert.equal(refuseCreatorSpace(null), null, 'no clan resolved: the route answers as it always did');
});

test('co-hosting: a creator space is refused on either side and offered nothing; two clans are unchanged', async () => {
  const coHost = await import('../src/lib/coHost.ts');
  const { CREATOR_NOT_AVAILABLE } = await import('../src/lib/creatorSpaces.ts');
  const plain = (await db.query.hosts.findFirst({ where: eq(s.hosts.slug, 'plain-clan') }))!;
  const clanEvent = (await db.query.events.findFirst({ where: and(eq(s.events.clanId, plain.id), eq(s.events.name, 'Clan Bingo')) }))!;
  const otherFounder = await person('OtherFounder');
  const other = await C.createClan({ slug: 'other-clan', name: 'Other Clan', inGameName: 'Other Clan', ownerUserId: otherFounder.userId });
  assert.equal(other.ok, true);
  if (!other.ok) return;

  // The route's check (POST /api/events/[id]/co-hosts): neither invited, nor inviting.
  assert.equal(await coHost.coHostKindRefusal(clanEvent.id, spaceId), CREATOR_NOT_AVAILABLE, 'a clan cannot invite a creator space');
  assert.equal(await coHost.coHostKindRefusal(openEvent, plain.id), CREATOR_NOT_AVAILABLE, 'a creator space cannot invite a clan');
  assert.equal(await coHost.coHostKindRefusal(clanEvent.id, other.clanId), null, 'clan to clan goes through');

  // An invite to the creator space left over from before: not offered, and accepting it is refused.
  const [legacy] = await db
    .insert(s.eventCohosts)
    .values({ eventId: clanEvent.id, clanId: spaceId, status: 'pending' })
    .returning();
  assert.deepEqual(await coHost.pendingCoHostInvites(spaceId), []);
  assert.deepEqual(await coHost.acceptCoHostInvite(legacy.id, streamer.userId), { ok: false, error: CREATOR_NOT_AVAILABLE });
  const after = await db.query.eventCohosts.findFirst({ where: eq(s.eventCohosts.id, legacy.id) });
  assert.equal(after?.status, 'pending', 'nothing provisioned');
  // Even an accepted leftover lists no co-hosted board in the creator's admin.
  await db.update(s.eventCohosts).set({ status: 'accepted' }).where(eq(s.eventCohosts.id, legacy.id));
  assert.deepEqual(await coHost.coHostedBoardsForClan(spaceId), []);

  // The ordinary path still works end to end.
  const { id } = await coHost.inviteCoHost(clanEvent.id, other.clanId, null);
  assert.equal((await coHost.pendingCoHostInvites(other.clanId)).length, 1);
  const accepted = await coHost.acceptCoHostInvite(id, otherFounder.userId);
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  assert.equal((await coHost.coHostedBoardsForClan(other.clanId)).length, 1);
});

test('the space page lists its own events by the creator rules, and counts exactly the rows it lists', async () => {
  // A fresh space, so the rows here are the only ones it has.
  const host = await person('Rules Host');
  const made = await C.createCreatorSpace({ slug: 'rules-host', name: 'Rules Host', ownerUserId: host.userId });
  assert.equal(made.ok, true, JSON.stringify(made));
  if (!made.ok) return;
  const id = made.clanId;
  const now = new Date('2026-11-04T12:00:00Z');
  const rows = await db
    .insert(s.events)
    .values([
      // The bug: undated, sign-ups open by invite link. The clan hub dropped it; the header counted it.
      { clanId: id, name: 'Open Bingo', boardSize: 5, visibility: 'public' },
      { clanId: id, name: 'Live Race', boardSize: 5, visibility: 'clan', startDate: '2026-11-04 10:00:00', endDate: '2026-11-06 10:00:00' },
      { clanId: id, name: 'Next Week', boardSize: 5, visibility: 'public', startDate: '2026-11-11T18:00:00.000Z' },
      { clanId: id, name: 'Last Month', boardSize: 5, visibility: 'public', startDate: '2026-10-01 00:00:00', endDate: '2026-10-08 00:00:00' },
      // Invite-only, undated: never to a stranger; the host sees it tagged.
      { clanId: id, name: 'Secret Draft', boardSize: 5, visibility: 'invited' },
    ])
    .returning({ id: s.events.id, name: s.events.name });
  const idOf = (name: string) => rows.find((r) => r.name === name)!.id;

  const names = (v: Awaited<ReturnType<typeof H.creatorEventsView>>) =>
    Object.fromEntries(Object.entries(v.groups).map(([k, items]) => [k, items.map((i) => i.name)]));

  const stranger = await H.creatorEventsView(id, { now });
  assert.deepEqual(names(stranger), { live: ['Live Race'], open: ['Open Bingo'], upcoming: ['Next Week'], past: ['Last Month'] });
  assert.equal(stranger.count, 4);
  assert.equal(stranger.groups.open[0].href, `/events/${idOf('Open Bingo')}`);
  assert.equal(stranger.groups.open[0].line, 'Starts when the host starts it');
  assert.ok(Object.values(stranger.groups).flat().every((i) => !i.staffOnly));

  const staff = await H.creatorEventsView(id, { now, viewerIsStaff: true });
  assert.deepEqual(staff.groups.open.map((i) => [i.name, i.staffOnly]), [['Secret Draft', true], ['Open Bingo', false]]);
  assert.equal(staff.count, 5);

  // The header's number is the list's, for each viewer — never a raw count of rows.
  for (const [v, viewerIsStaff] of [[stranger, false], [staff, true]] as const) {
    assert.equal(v.count, Object.values(v.groups).flat().length);
    const home = (await H.creatorHomeView(id, { viewerIsStaff, now }))!;
    assert.equal(home.eventsRun, v.count);
    assert.equal(home.events.count, v.count);
  }
});

test('the plugin card for a creator space carries no member numbers', async () => {
  const { loadClanCard } = await import('../src/lib/clanCard.ts');
  const card = await loadClanCard({ id: spaceId, slug: 'cool-streamer', name: 'Cool Streamer', logoUrl: null, kind: 'creator' });
  assert.equal(card.kind, 'creator');
  assert.equal(card.members, 0);
  assert.deepEqual(card.topPlayers, []);
  assert.deepEqual(card.competitions, []);
});

