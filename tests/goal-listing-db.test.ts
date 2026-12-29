// "Show on Anvil" for goal boards (lib/goalListing): off by default, the owner's call, and gone the
// moment whoever turned it on may no longer. Plus the search's account types and the staff lists.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/goal-listing-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';

const DB = useTestDatabase('goal-listing');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let lib: typeof import('../src/lib/goalListing.ts');
let ownerUser: number;
let ownerPlayer: number;
let staffUser: number;
let claimed: { accountId: number; eventId: number };
let prepared: { accountId: number; eventId: number };

const now = () => new Date().toISOString();

async function person(name: string, discordId: string, platformRole: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, discordId, playerId: p.id, platformRole }).returning();
  return { playerId: p.id, userId: u.id };
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  lib = await import('../src/lib/goalListing.ts');
  const { createGoalBoard } = await import('../src/lib/goalBoards.ts');
  const owner = await person('Owner', '10000000000008881', 'none');
  const staff = await person('Staffer', '10000000000008882', 'staff');
  ownerUser = owner.userId;
  ownerPlayer = owner.playerId;
  staffUser = staff.userId;
  const [other] = await db.insert(s.players).values({ displayName: 'Creator' }).returning();
  const make = async (values: typeof s.accounts.$inferInsert, name: string) => {
    const [a] = await db.insert(s.accounts).values(values).returning();
    const made = await createGoalBoard({ accountId: a.id, name, endDate: null, byUserId: staffUser, byPlatformStaff: true });
    assert.ok(made.ok);
    await db.insert(s.tiles).values([0, 1].map((position) => ({ eventId: made.eventId, position, label: `Goal ${position}` })));
    return { accountId: a.id, eventId: made.eventId };
  };
  claimed = await make({ playerId: owner.playerId, rsn: 'Iron One', rsnNormalized: 'iron one', claimedAt: now(), accountType: 'ironman' }, 'Road to max');
  prepared = await make({ playerId: other.id, rsn: 'Hcw Star', rsnNormalized: 'hcw star', accountType: 'normal', hardcoreWorldsAt: now() }, 'Creator goals');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const ids = async () => (await lib.readListed()).map((b) => b.id).sort();

async function find(qs: string) {
  const { GET } = await import('../src/app/api/players/search/route.ts');
  const body = (await (await GET(new Request(`http://localhost/api/players/search?${qs}`))).json()) as { results: { rsn: string; type: string; boardId: number | null }[] };
  return body.results.map((r) => [r.rsn, r.type, r.boardId]);
}

test('no board is shown until somebody turns it on', async () => {
  assert.deepEqual(await ids(), []);
  assert.equal((await lib.listedBoardOfAccounts([claimed.accountId, prepared.accountId])).size, 0);
});

test('the owner shows theirs, staff one nobody has claimed, each with its progress', async () => {
  await lib.setBoardListed(claimed.eventId, ownerUser);
  await lib.setBoardListed(prepared.eventId, staffUser);
  const tile = await db.query.tiles.findFirst({ where: eq(s.tiles.eventId, claimed.eventId) });
  const team = await db.query.teams.findFirst({ where: eq(s.teams.eventId, claimed.eventId) });
  await db.insert(s.completions).values({ tileId: tile!.id, teamId: team!.id });
  const boards = await lib.readListed();
  assert.deepEqual(
    boards.map((b) => [b.rsn, b.type, b.done, b.goals, b.live]).sort(),
    [
      ['Hcw Star', 'hardcore_worlds', 0, 2, false],
      ['Iron One', 'ironman', 1, 2, false],
    ],
  );
  assert.ok(boards.every((b) => b.lastAt > 0));
  assert.equal((await lib.listedBoardOfAccounts([claimed.accountId])).get(claimed.accountId), claimed.eventId);
  // Nobody has claimed this one, so only its shown board makes it findable.
  assert.deepEqual(await find('q=hcw'), [['Hcw Star', 'hardcore_worlds', prepared.eventId]]);
  await lib.setBoardListed(prepared.eventId, null);
  assert.deepEqual(await find('q=hcw'), []);
  await lib.setBoardListed(prepared.eventId, staffUser);
});

test('staff never put a claimed character’s board up, whoever wrote the row', async () => {
  await lib.setBoardListed(claimed.eventId, staffUser);
  assert.ok(!(await ids()).includes(claimed.eventId));
  assert.equal(await lib.isBoardListed(claimed.eventId), false);
  await lib.setBoardListed(claimed.eventId, ownerUser);
  assert.equal(await lib.isBoardListed(claimed.eventId), true);
});

test('a prepared board drops out when its character is claimed, until they choose', async () => {
  await db.update(s.accounts).set({ claimedAt: now(), playerId: ownerPlayer }).where(eq(s.accounts.id, prepared.accountId));
  assert.ok(!(await ids()).includes(prepared.eventId));
  await lib.setBoardListed(prepared.eventId, ownerUser);
  assert.ok((await ids()).includes(prepared.eventId));
});

test('a banned owner, a finished board and a head to head are left out', async () => {
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, ownerPlayer));
  assert.deepEqual(await ids(), []);
  await db.update(s.players).set({ banned: false }).where(eq(s.players.id, ownerPlayer));

  await db.update(s.events).set({ endDate: '2026-01-01T00:00:00.000Z' }).where(eq(s.events.id, claimed.eventId));
  assert.ok(!(await ids()).includes(claimed.eventId));
  assert.equal((await lib.listedBoardOfAccounts([claimed.accountId])).size, 0);
  await db.update(s.events).set({ endDate: null }).where(eq(s.events.id, claimed.eventId));

  await db.insert(s.teams).values({ eventId: claimed.eventId, name: 'Rival', color: '#fff' });
  assert.ok(!(await ids()).includes(claimed.eventId));
  await db.delete(s.teams).where(eq(s.teams.name, 'Rival'));
  assert.ok((await ids()).includes(claimed.eventId));
});

test('live streamers come first, then the latest progress', () => {
  const b = (id: number, live: boolean, lastAt: number) => ({ id, live, lastAt });
  assert.deepEqual([b(1, false, 9), b(2, true, 1), b(3, false, 5), b(4, true, 7)].sort(lib.byWatchable).map((x) => x.id), [4, 2, 1, 3]);
});

test('a player search narrows to one account type, and says each one’s type and board', async () => {
  assert.deepEqual(await find('q=iron'), [['Iron One', 'ironman', claimed.eventId]]);
  assert.deepEqual(await find('q=iron&type=ironman'), [['Iron One', 'ironman', claimed.eventId]]);
  assert.deepEqual(await find('q=iron&type=main'), []);
  assert.deepEqual(await find('q=hcw&type=hardcore_worlds'), [['Hcw Star', 'hardcore_worlds', prepared.eventId]]);
  // Playing Hardcore Worlds, it isn't listed as a main.
  assert.deepEqual(await find('q=hcw&type=main'), []);
});

test('support reads goal boards but does not run them; staff changes are written down', async () => {
  const { editableGoalBoard, noteStaffEdit } = await import('../src/lib/goalEditor.ts');
  const support = await person('Support', '10000000000008883', 'support');
  assert.equal(await editableGoalBoard(claimed.eventId, support), null);
  const mine = await editableGoalBoard(claimed.eventId, { userId: ownerUser, playerId: ownerPlayer });
  assert.equal(mine?.byStaff, false);
  await noteStaffEdit(mine!, 'renamed');
  assert.equal((await db.select().from(s.staffAccessLog)).length, 0);
  const theirs = await editableGoalBoard(claimed.eventId, { userId: staffUser, playerId: null });
  assert.equal(theirs?.byStaff, true);
  await noteStaffEdit(theirs!, 'renamed');
  const [row] = await db.select().from(s.staffAccessLog);
  assert.deepEqual([row.kind, row.term, row.actorUserId], ['goal_board_edit', 'Iron One, Road to max: renamed', staffUser]);
});

test('staff see every clan’s competitions, and which clans they can open', async () => {
  const [clan] = await addHosts([{ slug: 'real', name: 'Real' }]);
  await db.insert(s.weeklyCompetitions).values([
    { clanId: clan.id, type: 'skill', metric: 'mining', title: 'Old one', startDate: '2026-01-01T00:00:00.000Z', endDate: '2026-01-08T00:00:00.000Z', status: 'completed' },
    { clanId: clan.id, type: 'boss', metric: 'zulrah', title: 'Zulrah week', startDate: '2026-01-01T00:00:00.000Z', endDate: '2099-01-08T00:00:00.000Z', status: 'active' },
  ]);
  const { staffCompetitions, competitionCount, clansWithCompetitions } = await import('../src/lib/staffCompetitions.ts');
  const all = await staffCompetitions({});
  assert.deepEqual(all.rows.map((r) => [r.name, r.status, r.clan.name]), [['Zulrah week', 'running', 'Real'], ['Old one', 'finished', 'Real']]);
  assert.equal((await staffCompetitions({ status: 'finished' })).total, 1);
  assert.equal((await staffCompetitions({ q: 'mining' })).total, 1);
  assert.equal(await competitionCount(), 2);
  assert.deepEqual((await clansWithCompetitions()).map((c) => c.name), ['Real']);

  const { clansOpenTo, clansToRunFor } = await import('../src/lib/staffStepIn.ts');
  assert.deepEqual((await clansToRunFor()).map((c) => c.name), ['Real']);
  assert.equal((await clansOpenTo(staffUser)).has(clan.id), false);
  const { grantActAs } = await import('../src/lib/actAs.ts');
  await grantActAs({ clanId: clan.id, userId: staffUser, reason: 'Helping the clan run this event', hours: 1, actorRole: 'staff' });
  assert.equal((await clansOpenTo(staffUser)).has(clan.id), true);
});

test('a person’s page sends each goal board to where it is run', async () => {
  const { staffPersonExtras } = await import('../src/lib/staffPersonView.ts');
  const x = await staffPersonExtras(ownerPlayer, ownerUser);
  assert.ok(x.events.some((e) => e.href === `/goals/${claimed.eventId}`));
});
