// Somebody the in-game roster dropped, who is still playing.
//
// Two paths put a seat back, and they exist for the same reason: leaving the clan chat is not
// leaving the site. The clan still holds their history, their plugin may still be pointed here, and
// marking them gone deleted them from every clan surface while they carried on playing — which is
// how a person in the clan's Discord, turning up on its boards every day, became invisible to it.
//
// This file drives the PLAY path end to end, because that is the one that heals a seat already
// marked gone. The sync half is a pure rule (lib/rosterSync.departureFor) and is tested beside the
// rest of the roster diff.
//
// MEMBERSHIP IS NOT WHAT COMES BACK. A guest is what returns — the in-game roster remains the only
// thing that makes a member, which is the property the last two tests hold down.
//
// Run: npm run test:leaverguest

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('leaver-stays-guest');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let A: typeof import('../src/lib/auth.ts');

let clanId: number;
let otherClanId: number;
const TOKEN = 'test-token-leaver-guest';
const RSN = 'IMPURITY';

/** A plugin request as middleware hands it on: the token, the character, and the clan by slug. */
const play = (slug: string, rsn = RSN, token = TOKEN) =>
  new Request('https://example.test/api/plugin/config', {
    headers: { Authorization: `Bearer ${token}`, 'X-RSN': rsn, ...clanHeaders(slug) },
  });

const seatIn = async (clan: number, rsn: string) => {
  const [row] = await db
    .select({
      id: s.clanMemberships.id,
      kind: s.clanMemberships.kind,
      leftAt: s.clanMemberships.leftAt,
      source: s.clanMemberships.source,
      lastSeenInClan: s.clanMemberships.lastSeenInClan,
    })
    .from(s.clanMemberships)
    .innerJoin(s.accounts, eq(s.accounts.id, s.clanMemberships.accountId))
    .where(and(eq(s.clanMemberships.clanId, clan), eq(s.accounts.rsnNormalized, rsn.toLowerCase())));
  return row;
};

/** A character owned by `playerId`, seated in `clan` exactly as described. */
async function character(
  playerId: number,
  rsn: string,
  seat?: { clan: number; kind: 'member' | 'guest'; source?: string; left?: boolean },
) {
  const [acct] = await db
    .insert(s.accounts)
    .values({
      playerId,
      rsn,
      rsnNormalized: rsn.toLowerCase(),
      claimedAt: new Date('2024-01-01').toISOString(),
      verifiedAt: new Date('2024-01-01').toISOString(),
    })
    .returning();
  if (seat) {
    await db.insert(s.clanMemberships).values({
      clanId: seat.clan,
      accountId: acct.id,
      kind: seat.kind,
      source: seat.source ?? 'roster',
      leftAt: seat.left ? new Date('2025-06-01').toISOString() : null,
    });
  }
  return acct.id;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  A = await import('../src/lib/auth.ts');

  const clans = await addHosts([
      { slug: 'afk', name: 'The AFK Spot', inGameName: 'AFK Spot' },
      { slug: 'lfl', name: 'LFL', inGameName: 'LFL' },
    ]);
  [clanId, otherClanId] = clans.map((c) => c.id);
  // This file pins the 'guest' leaver setting (lib/guestRules): the clan keeps its leavers as guests.
  // The default, 'ask', leaves them for staff instead (last test).
  await (await import('../src/lib/settings.ts')).setSetting(clanId, 'leaver_policy', 'guest');

  const [person] = await db.insert(s.players).values({ displayName: 'tolleybt' }).returning();
  await db
    .insert(s.users)
    .values({ displayName: 'tolleybt', discordId: 'disc-leaver', pluginTokenHash: tokenHash(TOKEN), playerId: person.id })
    .returning();

  // The case from production: a member the roster dropped months ago, still played every day.
  await character(person.id, RSN, { clan: clanId, kind: 'member', left: true });
  // A live member, to prove a seat that is fine is left alone.
  await character(person.id, 'DEXTERITY', { clan: clanId, kind: 'member' });
  // A seat an admin ended by hand — their decision, not the plugin's to undo.
  await character(person.id, 'MONGED', { clan: clanId, kind: 'guest', source: 'admin', left: true });
  // A character with no seat here at all.
  await character(person.id, 'CREDIT');

  // Somebody else entirely, with their own login and their own departed seat.
  const [stranger] = await db.insert(s.players).values({ displayName: 'stranger' }).returning();
  await db
    .insert(s.users)
    .values({ displayName: 'stranger', discordId: 'disc-stranger', pluginTokenHash: tokenHash('token-stranger'), playerId: stranger.id })
    .returning();
  await character(stranger.id, 'FASCIST', { clan: clanId, kind: 'member', left: true });
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a departed seat comes back as a guest when its owner plays', async () => {
  const before = await seatIn(clanId, RSN);
  assert.notEqual(before.leftAt, null, 'starts out marked gone');

  await A.resolvePluginMember(play('afk'));

  const after = await seatIn(clanId, RSN);
  assert.equal(after.leftAt, null, 'they are on the roster again');
  assert.equal(after.kind, 'guest', 'as a guest — the in-game roster is what makes a member');
  assert.ok(after.lastSeenInClan, 'and the clan can see they are still around');
});

test('a live member who plays stays a member', async () => {
  await A.resolvePluginMember(play('afk', 'DEXTERITY'));
  const seat = await seatIn(clanId, 'DEXTERITY');
  assert.equal(seat.kind, 'member', 'playing never demotes anybody');
  assert.equal(seat.leftAt, null);
});

test('a seat an admin ended stays ended', async () => {
  await A.resolvePluginMember(play('afk', 'MONGED'));
  const seat = await seatIn(clanId, 'MONGED');
  assert.notEqual(seat.leftAt, null, 'a plugin ping is not an argument against an admin');
});

test('an alt with no seat in the home clan is NOT seated when the clan approves guests by hand', async () => {
  // The person is a live member here (DEXTERITY), so this is their home clan — but the clan's
  // policy is 'approval', and a background play must not file a join request every login.
  await A.resolvePluginMember(play('afk', 'CREDIT'));
  assert.equal(await seatIn(clanId, 'CREDIT'), undefined, 'no seat');
  const requests = await db.select().from(s.clanJoinRequests).where(eq(s.clanJoinRequests.clanId, clanId));
  assert.equal(requests.length, 0, 'and no request filed from a play');
});

test('…and gets a guest seat through the guest door when the clan is open', async () => {
  await db.update(s.hosts).set({ guestPolicy: 'open' }).where(eq(s.hosts.id, clanId));
  await A.resolvePluginMember(play('afk', 'CREDIT'));
  const seat = await seatIn(clanId, 'CREDIT');
  assert.ok(seat, 'seated');
  assert.equal(seat.kind, 'guest');
  assert.equal(seat.leftAt, null);
  assert.ok(seat.lastSeenInClan, 'stamped as seen');
});

test('in a clan where the person is only a guest, a play never seats another character', async () => {
  const [me] = await db.select().from(s.users).where(eq(s.users.pluginTokenHash, tokenHash(TOKEN)));
  await db.update(s.hosts).set({ guestPolicy: 'open' }).where(eq(s.hosts.id, otherClanId));
  await character(me.playerId!, 'VISITOR', { clan: otherClanId, kind: 'guest' });
  await character(me.playerId!, 'SECONDALT');
  await A.resolvePluginMember(play('lfl', 'SECONDALT'));
  assert.equal(await seatIn(otherClanId, 'SECONDALT'), undefined, 'not their home clan: no new seat');
});

test('a departed seat is not revived for somebody banned from the clan', async () => {
  const [banned] = await db.insert(s.players).values({ displayName: 'banned' }).returning();
  await db
    .insert(s.users)
    .values({ displayName: 'banned', discordId: 'disc-banned', pluginTokenHash: tokenHash('token-banned'), playerId: banned.id });
  await character(banned.id, 'BARRED', { clan: clanId, kind: 'member', left: true });
  await db.insert(s.clanBans).values({ clanId, playerId: banned.id, reason: 'test' });

  await A.resolvePluginMember(play('afk', 'BARRED', 'token-banned'));
  const seat = await seatIn(clanId, 'BARRED');
  assert.notEqual(seat.leftAt, null, 'a ban is not undone by logging in');
});

test('playing for one clan leaves the other clan’s rosters alone', async () => {
  await A.resolvePluginMember(play('afk'));
  const elsewhere = await seatIn(otherClanId, RSN);
  assert.equal(elsewhere, undefined, 'LFL gained nothing from a session played for the AFK Spot');
});

test('somebody else’s character is not seated by your client', async () => {
  // The token is tolleybt's; the RSN belongs to the stranger. Ownership is the gate.
  await A.resolvePluginMember(play('afk', 'FASCIST'));
  const seat = await seatIn(clanId, 'FASCIST');
  assert.notEqual(seat.leftAt, null, 'their seat is still theirs, and still departed');
});

test('a clan that asks about each leaver keeps the seat gone until staff decide', async () => {
  const settings = await import('../src/lib/settings.ts');
  await settings.setSetting(clanId, 'leaver_policy', 'ask');
  try {
    const [person] = await db.select({ id: s.players.id }).from(s.players).where(eq(s.players.displayName, 'tolleybt'));
    await character(person.id, 'WAITER', { clan: clanId, kind: 'member', left: true });
    await A.resolvePluginMember(play('afk', 'WAITER'));
    const after = await seatIn(clanId, 'WAITER');
    assert.notEqual(after.leftAt, null, 'a login does not answer for staff');
    assert.equal(after.kind, 'member');
  } finally {
    await settings.setSetting(clanId, 'leaver_policy', 'guest');
  }
});

test('somebody staff removed stays removed, and their drops stop posting here', async () => {
  // The clan at its most welcoming: it keeps its leavers as guests and is open to anybody.
  const settings = await import('../src/lib/settings.ts');
  const G = await import('../src/lib/guestAdmission.ts');
  const { socialEmissionClans } = await import('../src/lib/emissionRouting.ts');
  const { eq: is } = await import('drizzle-orm');
  await db.update(s.hosts).set({ guestPolicy: 'open' }).where(is(s.hosts.id, clanId));
  const [guest] = await db.insert(s.players).values({ displayName: 'former guest' }).returning();
  await db.insert(s.users).values({ displayName: 'former guest', discordId: 'disc-former', pluginTokenHash: tokenHash('token-former'), playerId: guest.id });
  const posts = async (id: number) => (await socialEmissionClans(id)).some((c) => c.clanId === clanId);
  try {
    for (const source of ['application', 'roster', 'admin']) {
      const rsn = `FORMER ${source}`.slice(0, 12);
      const id = await character(guest.id, rsn, { clan: clanId, kind: 'guest', source });
      assert.equal(await posts(id), true, `${source}: a guest posts`);

      await G.removeSeatByStaff((await seatIn(clanId, rsn)).id);
      await A.resolvePluginMember(play('afk', rsn, 'token-former'));
      assert.equal((await G.admit({ clanId, accountId: id, source: 'plugin' })).outcome, 'refused', source);
      assert.notEqual((await seatIn(clanId, rsn)).leftAt, null, `${source}: still removed after playing`);
      assert.equal(await posts(id), false, `${source}: posts nothing here`);
      assert.equal(await G.removedByStaff(clanId, id), true);

      await G.restoreSeatByStaff((await seatIn(clanId, rsn)).id);
      assert.equal(await posts(id), true, `${source}: staff can put them back`);
      assert.equal(await G.removedByStaff(clanId, id), false);
    }
  } finally {
    await settings.setSetting(clanId, 'leaver_policy', 'guest');
    await db.update(s.hosts).set({ guestPolicy: 'approval' }).where(is(s.hosts.id, clanId));
  }
});

test('linking a character staff removed says whose it is, and does not bring the seat back', async () => {
  const G = await import('../src/lib/guestAdmission.ts');
  const unlinked = async (rsn: string) => {
    const [ghost] = await db.insert(s.players).values({ displayName: rsn }).returning();
    const id = await character(ghost.id, rsn, { clan: clanId, kind: 'guest', source: 'application' });
    await db.update(s.accounts).set({ claimedAt: null, verifiedAt: null }).where(eq(s.accounts.id, id));
    return id;
  };
  const owner = await db.query.users.findFirst({ where: eq(s.users.discordId, 'disc-stranger') });
  const claimed = async (id: number) => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) }))?.claimedAt != null;

  // By playing with the plugin, and by pressing Add on a detected character.
  const link: [string, (rsn: string) => Promise<unknown>][] = [
    ['played', (rsn) => A.resolvePluginMember(play('afk', rsn, 'token-stranger'))],
    ['added', (rsn) => A.claimAccountForUser(clanId, owner!.id, rsn, rsn.toLowerCase(), null)],
  ];
  for (const [how, run] of link) {
    const kept = `KEPT ${how}`;
    const gone = `GONE ${how}`;
    const keptId = await unlinked(kept);
    const goneId = await unlinked(gone);
    await db.update(s.clanMemberships).set({ leftAt: new Date().toISOString() }).where(eq(s.clanMemberships.accountId, keptId));
    await G.removeSeatByStaff((await seatIn(clanId, gone)).id);
    await run(kept);
    await run(gone);
    assert.deepEqual([await claimed(keptId), await claimed(goneId)], [true, true], `${how}: both are linked`);
    assert.equal((await seatIn(clanId, kept)).leftAt, null, `${how}: a seat that only lapsed comes back`);
    assert.notEqual((await seatIn(clanId, gone)).leftAt, null, `${how}: a removed one does not`);
    assert.equal(await G.removedByStaff(clanId, goneId), true);
  }
});

test('a banned person gets no seat by linking another character, and an ended seat hands out no role', async () => {
  const B = await import('../src/lib/clanBans.ts');
  const { applyPendingRole } = await import('../src/lib/pending-role.ts');
  const [banned] = await db.insert(s.players).values({ displayName: 'banned one' }).returning();
  const [login] = await db
    .insert(s.users)
    .values({ displayName: 'banned one', discordId: 'disc-barred', pluginTokenHash: tokenHash('token-barred'), playerId: banned.id })
    .returning();
  await character(banned.id, 'BANNED MAIN');
  const owner = await db.query.users.findFirst({ where: eq(s.users.discordId, 'disc-stranger') });
  assert.equal((await B.banFromClan({ clanId, playerId: banned.id, reason: 'test', byUserId: owner!.id })).ok, true);

  // A name nobody has seen, both ways of linking it.
  await A.resolvePluginMember(play('afk', 'NEW PLAYED', 'token-barred'));
  assert.deepEqual(await A.claimAccountForUser(clanId, login.id, 'NEW ADDED', 'new added', null), { ok: true, clanMemberId: null });
  // Somebody else's unlinked guest: a name alone neither takes the character nor ends its seat.
  // With the character's own hash it is theirs, and the ban ends the seat.
  for (const [rsn, hash] of [['LIVE BYNAME', null], ['LIVE BYHASH', '777888999']] as const) {
    const [ghost] = await db.insert(s.players).values({ displayName: rsn }).returning();
    const id = await character(ghost.id, rsn, { clan: clanId, kind: 'guest', source: 'application' });
    await db.update(s.accounts).set({ claimedAt: null, verifiedAt: null, accountHash: hash }).where(eq(s.accounts.id, id));
    if (!hash) await A.resolvePluginMember(play('afk', rsn, 'token-barred'));
    const r = await A.claimAccountForUser(clanId, login.id, rsn, rsn.toLowerCase(), hash);
    const claimedAt = (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) }))?.claimedAt;
    assert.deepEqual([r.ok, claimedAt != null, (await seatIn(clanId, rsn)).leftAt != null], hash ? [true, true, true] : [false, false, false], rsn);
  }
  for (const rsn of ['NEW PLAYED', 'NEW ADDED']) assert.equal(await seatIn(clanId, rsn), undefined, rsn);

  const ended = await seatIn(clanId, 'LIVE BYHASH');
  await db.update(s.clanMemberships).set({ pendingRole: 'admin' }).where(eq(s.clanMemberships.id, ended.id));
  assert.equal(await applyPendingRole(ended.id, login.id, 'plugin'), false);
});
