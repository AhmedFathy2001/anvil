// Goals boards against a real database: staff prepare one for a character nobody has claimed, it is
// theirs to edit until the character is claimed, then the character's owner is its only staff; the
// board is a live one-player board the plugin's other-boards fold finds; and it never shows up in
// the clan listings friends hosts are kept out of.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/goal-boards-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('goal-boards');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const ids = {} as Record<string, number>;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [staffPerson] = await db.insert(s.players).values({ displayName: 'Staffer' }).returning();
  const [staffer] = await db.insert(s.users).values({ displayName: 'Staffer', discordId: 'd-staff', playerId: staffPerson.id, platformRole: 'staff' }).returning();
  ids.staff = staffer.id;
  // A creator's character, seen by nobody yet: its person is a placeholder until it is claimed.
  const [placeholder] = await db.insert(s.players).values({ displayName: 'Hc Oda' }).returning();
  const [acct] = await db.insert(s.accounts).values({ playerId: placeholder.id, rsn: 'Hc Oda', rsnNormalized: 'hc oda' }).returning();
  ids.account = acct.id;
  ids.placeholder = placeholder.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('staff prepare a board for an unclaimed character and may edit it', async () => {
  const goals = await import('../src/lib/goalBoards.ts');
  assert.equal(await goals.mayManageCharacterGoals(ids.account, { playerId: null, isPlatformStaff: true }), true);
  assert.equal(await goals.mayManageCharacterGoals(ids.account, { playerId: 999, isPlatformStaff: false }), false, 'a stranger may not');

  const made = await goals.createGoalBoard({ accountId: ids.account, name: 'HCW goals', endDate: null, worldModes: ['hardcore'], mainGameOff: true, byUserId: ids.staff, byPlatformStaff: true });
  assert.ok(made.ok);
  ids.event = made.eventId;
  ids.host = made.host.id;

  const [host] = await db.select().from(s.clans).where(eq(s.clans.id, ids.host));
  assert.equal(host.kind, 'goals');
  assert.equal(host.goalsAccountId, ids.account);
  assert.equal(host.platformHidden, true);
  const staffRows = await db.select().from(s.clanStaff).where(eq(s.clanStaff.clanId, ids.host));
  assert.deepEqual(staffRows.map((r) => r.userId), [ids.staff], 'the preparer edits it while nobody owns the character');

  const [ev] = await db.select().from(s.events).where(eq(s.events.id, ids.event));
  assert.equal(ev.scoringMode, 'points');
  assert.equal(ev.endDate, null, 'no deadline: it runs until ended');
  assert.deepEqual(JSON.parse(ev.rules!).worldModes, ['hardcore']);
  const players = await db.select().from(s.eventParticipants).where(eq(s.eventParticipants.eventId, ids.event));
  assert.equal(players.length, 1);
  assert.equal(players[0].accountId, ids.account);
  assert.ok(players[0].clanMemberId, 'seated with an event seat, so the plugin and the sweep track it');
  assert.ok(players[0].teamId);

  const again = await goals.ensureGoalsHost(ids.account, ids.staff);
  assert.equal(again.id, ids.host, 'one host per character');
});

test('once the character is claimed its owner is the only staff, and the board finds them', async () => {
  const goals = await import('../src/lib/goalBoards.ts');
  // The creator signs in and verifies the character (claiming moves it onto their person).
  const [person] = await db.insert(s.players).values({ displayName: 'Odablock' }).returning();
  const [owner] = await db.insert(s.users).values({ displayName: 'Odablock', discordId: 'd-oda', playerId: person.id }).returning();
  await db.update(s.accounts).set({ playerId: person.id, claimedAt: new Date().toISOString() }).where(eq(s.accounts.id, ids.account));

  assert.equal(await goals.syncGoalsOwner({ id: ids.host, slug: 'x', accountId: ids.account }), owner.id);
  const staffRows = await db.select().from(s.clanStaff).where(eq(s.clanStaff.clanId, ids.host));
  assert.deepEqual(staffRows.map((r) => [r.userId, r.role]), [[owner.id, 'owner']], 'the preparer stepped away');
  assert.equal(await goals.mayManageCharacterGoals(ids.account, { playerId: person.id, isPlatformStaff: false }), true);
  assert.deepEqual((await goals.goalBoardsOf(ids.account)).map((b) => b.id), [ids.event]);
  assert.equal((await goals.goalBoard(ids.event))?.accountId, ids.account);
});

test("the plugin's other-boards fold finds the board for the character", async () => {
  const { liveBoardsForCharacter } = await import('../src/lib/pluginBoards.ts');
  const boards = await liveBoardsForCharacter(new Request('https://example.test/api/plugin/config'), ids.account);
  assert.deepEqual(boards.map((b) => b.eventId), [ids.event]);
});

test('it stays out of clan listings', async () => {
  const { notFriendsEvent, isHiddenHost } = await import('../src/lib/friendEventsSql.ts');
  const listed = await db.select({ id: s.events.id }).from(s.events).where(and(eq(s.events.id, ids.event), notFriendsEvent(s.events.clanId)));
  assert.equal(listed.length, 0);
  assert.equal(await isHiddenHost(ids.host), true);
});

test('the database keeps the staff in step when the character changes hands', async () => {
  // The character is released, then claimed by somebody else: no code calls any sync.
  await db.update(s.accounts).set({ claimedAt: null }).where(eq(s.accounts.id, ids.account));
  assert.equal((await db.select().from(s.clanStaff).where(eq(s.clanStaff.clanId, ids.host))).length, 0, 'released: nobody holds the boards');
  const [person] = await db.insert(s.players).values({ displayName: 'Buyer' }).returning();
  const [buyer] = await db.insert(s.users).values({ displayName: 'Buyer', discordId: 'd-buyer', playerId: person.id }).returning();
  await db.update(s.accounts).set({ playerId: person.id, claimedAt: new Date().toISOString() }).where(eq(s.accounts.id, ids.account));
  const rows = await db.select().from(s.clanStaff).where(eq(s.clanStaff.clanId, ids.host));
  assert.deepEqual(rows.map((r) => [r.userId, r.role]), [[buyer.id, 'owner']]);
});

test('nobody signs up to a goals board', async () => {
  const { enterEvent } = await import('../src/lib/eventEntry.ts');
  const [person] = await db.insert(s.players).values({ displayName: 'Stranger' }).returning();
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Stranger', rsnNormalized: 'stranger', claimedAt: new Date().toISOString(), verifiedAt: new Date().toISOString(), verificationMethod: 'plugin' }).returning();
  const res = await enterEvent({ eventId: ids.event, playerId: person.id, accountId: acct.id, actorUserId: null });
  assert.equal(res.outcome, 'refused');
  assert.equal(await db.select().from(s.eventParticipants).where(eq(s.eventParticipants.eventId, ids.event)).then((r) => r.length), 1, 'still its one player');
});

test('the goals page reads the board: its character, its goals and their progress', async () => {
  const { goalBoardPage } = await import('../src/lib/goalBoardView.ts');
  await db.insert(s.tiles).values([
    { eventId: ids.event, position: 0, label: 'Infernal cape', tileType: 'drop', requiredAmount: 1, points: 1 },
    { eventId: ids.event, position: 1, label: '50 PvP kills', tileType: 'pvp', requiredAmount: 50, points: 1 },
  ]);
  const page = await goalBoardPage(ids.event);
  assert.ok(page);
  assert.equal(page.rsn, 'Hc Oda');
  assert.deepEqual(page.modes.map((m) => m.key), ['hardcore']);
  assert.equal(page.deadline, 'No end date');
  assert.deepEqual(page.goals.map((g) => [g.label, g.text, g.percent, g.done]), [
    ['Infernal cape', '', 0, false],
    ['50 PvP kills', '0 / 50', 0, false],
  ]);
  assert.deepEqual(page.live, [], 'not live');
  assert.equal(await goalBoardPage(999999), null);
});
