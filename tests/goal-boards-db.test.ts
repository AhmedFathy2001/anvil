// Goals boards against a real database: staff prepare one for a character nobody has claimed, it is
// theirs to edit until the character is claimed, then the character's owner is its only staff; the
// board is a live one-player board the plugin's other-boards fold finds; and it never shows up in
// the clan listings friends hosts are kept out of.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/goal-boards-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, sql } from 'drizzle-orm';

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

  const [host] = await db.select().from(s.hosts).where(eq(s.hosts.id, ids.host));
  assert.equal(host.kind, 'goals');
  assert.equal(await db.query.clans.findFirst({ where: eq(s.clans.id, ids.host) }), undefined, 'a goals host is not a clan');
  assert.equal((await db.query.goalsHosts.findFirst({ where: eq(s.goalsHosts.hostId, ids.host) }))?.accountId, ids.account);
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

test('its one-player team is not a "My team" for the owner', async () => {
  const { countLiveTeamInvolvements } = await import('../src/lib/myTeamNav.ts');
  const [owner] = await db.select().from(s.users).where(eq(s.users.discordId, 'd-oda'));
  // The board seats the character on a team so it tracks; the nav must not count it.
  const seated = await db.select({ teamId: s.eventParticipants.teamId }).from(s.eventParticipants).where(eq(s.eventParticipants.eventId, ids.event));
  assert.ok(seated[0]?.teamId != null, 'the board does seat a team');
  assert.equal(await countLiveTeamInvolvements(owner.id), 0);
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

test('simple goals live on the character’s "My goals" board, and old ones move there once', async () => {
  const goals = await import('../src/lib/goals.ts');
  const [person] = await db.insert(s.players).values({ displayName: 'Quick' }).returning();
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Quick', rsnNormalized: 'quick', claimedAt: new Date().toISOString() }).returning();
  await db.insert(s.users).values({ displayName: 'Quick', discordId: 'd-quick', playerId: person.id });
  // Two goals from before boards existed.
  await db.insert(s.playerGoals).values([
    { accountId: acct.id, kind: 'skill', metric: 'slayer', target: 99, dueOn: '2027-06-01', createdAt: new Date().toISOString() },
    { accountId: acct.id, kind: 'boss', metric: 'vorkath', target: 500, createdAt: new Date().toISOString() },
  ]);
  const [a, b] = await Promise.all([goals.listGoals(acct.id), goals.listGoals(acct.id)]);
  assert.deepEqual(a.map((g) => [g.kind, g.metric, g.target, g.dueOn]), [['skill', 'slayer', 99, '2027-06-01'], ['boss', 'vorkath', 500, null]]);
  assert.equal(b.length, 2, 'two reads at once move them once');
  assert.equal((await db.select().from(s.playerGoals).where(eq(s.playerGoals.accountId, acct.id))).length, 0);

  assert.equal(await goals.saveGoal(acct.id, { kind: 'skill', metric: 'slayer', target: 95 }), null);
  assert.equal(await goals.saveGoal(acct.id, { kind: 'clog', metric: 'Barrows Chests' }), null);
  const now = await goals.listGoals(acct.id);
  assert.deepEqual(now.map((g) => [g.kind, g.metric, g.target]), [['skill', 'slayer', 95], ['boss', 'vorkath', 500], ['clog', 'Barrows Chests', 0]]);

  const { goalBoardsOf } = await import('../src/lib/goalBoards.ts');
  const boards = await goalBoardsOf(acct.id);
  assert.deepEqual(boards.map((x) => x.name), ['My goals']);
  const cells = await db.select().from(s.tiles).where(eq(s.tiles.eventId, boards[0].id));
  assert.equal(cells.find((c) => c.trackedStat === 'level:slayer')?.label, '95 Slayer');

  await goals.deleteGoal(acct.id, now[1].id);
  await goals.deleteGoal(acct.id, ids.host); // not one of its goals: nothing happens
  assert.deepEqual((await goals.listGoals(acct.id)).map((g) => g.metric), ['slayer', 'Barrows Chests']);
});

test('deleting the "My goals" board just means the next quick-add makes a new one', async () => {
  const goals = await import('../src/lib/goals.ts');
  const { defaultGoalBoard } = await import('../src/lib/goalBoards.ts');
  const [acct] = await db.select().from(s.accounts).where(eq(s.accounts.rsn, 'Quick'));
  const first = await defaultGoalBoard(acct.id, false);
  await db.delete(s.events).where(eq(s.events.id, first!));
  assert.deepEqual(await goals.listGoals(acct.id), []);
  assert.equal(await goals.saveGoal(acct.id, { kind: 'boss', metric: 'Zulrah', target: 100 }), null);
  const second = await defaultGoalBoard(acct.id, false);
  assert.ok(second && second !== first);
  assert.deepEqual((await goals.listGoals(acct.id)).map((g) => g.metric), ['zulrah']);
});

test('head to head: a copy with an invite, one opponent, both start together', async () => {
  const V = await import('../src/lib/goalVersus.ts');
  const { goalBoardPage } = await import('../src/lib/goalBoardView.ts');
  const made = await V.createVersusBoard({ sourceEventId: ids.event, endDate: null });
  assert.ok(made.ok);
  const [ev] = await db.select().from(s.events).where(eq(s.events.id, made.eventId));
  assert.equal(ev.startDate, null, 'waits for the opponent');
  assert.ok(ev.inviteToken);
  assert.equal((await db.select().from(s.tiles).where(eq(s.tiles.eventId, made.eventId))).length, 2, 'the same goals');
  const waiting = await goalBoardPage(made.eventId, { live: false });
  assert.equal(waiting?.waiting, true);

  // A copy of a head-to-head board is refused.
  assert.equal((await V.createVersusBoard({ sourceEventId: made.eventId, endDate: null })).ok, false);
  // The challenger's own character can't take the other side.
  assert.equal((await V.joinVersusBoard(ev.inviteToken!, ids.account)).ok, false);

  const [person] = await db.insert(s.players).values({ displayName: 'Rival' }).returning();
  const [rival] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Rival', rsnNormalized: 'rival', claimedAt: new Date().toISOString() }).returning();
  const [third] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Third', rsnNormalized: 'third', claimedAt: new Date().toISOString() }).returning();
  const [a, b] = await Promise.all([V.joinVersusBoard(ev.inviteToken!, rival.id), V.joinVersusBoard(ev.inviteToken!, third.id)]);
  assert.equal([a, b].filter((r) => r.ok).length, 1, 'one opponent only');
  const winner = a.ok ? rival : third;

  const [started] = await db.select().from(s.events).where(eq(s.events.id, made.eventId));
  assert.ok(started.startDate);
  assert.equal(started.inviteToken, null);
  const page = await goalBoardPage(made.eventId, { live: false });
  assert.deepEqual(page?.versus.map((v) => v.name), ['Hc Oda', winner.rsn], 'the board’s character first');
  assert.equal(page?.goals[0].sides.length, 2);
  assert.equal(page?.waiting, false);

  const { liveBoardsForCharacter } = await import('../src/lib/pluginBoards.ts');
  assert.ok((await liveBoardsForCharacter(new Request('https://example.test/'), winner.id)).some((x) => x.eventId === made.eventId), 'the plugin tracks it for the opponent');
  assert.deepEqual((await V.versusBoardsJoined([winner.id])).map((x) => x.id), [made.eventId]);
  assert.equal(await V.versusInvite(ev.inviteToken!), null, 'the link is spent');
});

test('the goals page editor: add, tick, remove; a started race keeps its goals', async () => {
  const E = await import('../src/lib/goalEditor.ts');
  const { checkGoalAdd } = await import('../src/lib/goalEditorRules.ts');
  const { goalBoardPage } = await import('../src/lib/goalBoardView.ts');
  const [owner] = await db.select().from(s.users).where(eq(s.users.discordId, 'd-buyer'));
  const board = await E.editableGoalBoard(ids.event, { userId: owner.id, playerId: owner.playerId });
  assert.ok(board, 'the character’s owner edits it');
  assert.equal(await E.editableGoalBoard(ids.event, { userId: 999999, playerId: 999999 }), null, 'a stranger does not');

  const hair = checkGoalAdd({ kind: 'custom', label: 'Hair' });
  assert.ok(hair.ok);
  assert.equal(await E.addGoal(ids.event, hair.tile), null);
  const page = await goalBoardPage(ids.event, { live: false });
  const line = page!.goals.find((g) => g.label === 'Hair')!;
  assert.equal(line.manual, true);
  assert.equal(await E.setManualGoalDone(board!, line.tileId, true), null);
  assert.equal((await goalBoardPage(ids.event, { live: false }))!.goals.find((g) => g.label === 'Hair')!.done, true);
  assert.ok(await E.setManualGoalDone(board!, page!.goals.find((g) => g.label === 'Infernal cape')!.tileId, true), 'a tracked goal is not ticked by hand');
  assert.equal(await E.removeGoal(ids.event, line.tileId), true);

  await E.updateGoalBoard(ids.event, { name: 'Renamed', endDate: '2027-01-01T23:59:59.000Z' });
  const [ev] = await db.select().from(s.events).where(eq(s.events.id, ids.event));
  assert.deepEqual([ev.name, ev.endDate], ['Renamed', '2027-01-01T23:59:59.000Z']);

  // The head-to-head race from the earlier test has started: its goals are fixed.
  const [race] = await db.select().from(s.events).where(and(eq(s.events.clanId, ids.host), eq(s.events.name, 'HCW goals')));
  const raceBoard = await E.editableGoalBoard(race.id, { userId: owner.id, playerId: owner.playerId });
  assert.ok(raceBoard && E.goalsLocked(raceBoard));
});

test('the goals page edits a goal in place', async () => {
  const E = await import('../src/lib/goalEditor.ts');
  const { checkGoalAdd } = await import('../src/lib/goalEditorRules.ts');
  const pk = checkGoalAdd({ kind: 'pk', target: '10m' });
  assert.ok(pk.ok);
  assert.equal(await E.addGoal(ids.event, pk.tile), null);
  const [tile] = await db.select().from(s.tiles).where(and(eq(s.tiles.eventId, ids.event), eq(s.tiles.label, '10m PK')));
  assert.equal(await E.editGoal(ids.event, tile.id, { label: '25m PK', amount: '25m' }), null);
  const [after] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.deepEqual([after.label, after.requiredAmount], ['25m PK', 25_000_000]);
  assert.ok(await E.editGoal(ids.event, tile.id, { amount: 'lots' }), 'a nonsense amount is refused');
  assert.ok(await E.editGoal(ids.event, 999_999, { label: 'x' }), 'a goal on another board is not found');
});

test('viewers call, follow and cheer; a finish settles the calls once', async () => {
  const V = await import('../src/lib/goalViewers.ts');
  const E = await import('../src/lib/goalEditor.ts');
  const { checkGoalAdd } = await import('../src/lib/goalEditorRules.ts');
  const [owner] = await db.select().from(s.users).where(eq(s.users.discordId, 'd-buyer'));
  const [v1] = await db.insert(s.users).values({ displayName: 'Viewer One', discordId: 'd-v1' }).returning();
  const [v2] = await db.insert(s.users).values({ displayName: 'Viewer Two', discordId: 'd-v2' }).returning();
  const board = await E.editableGoalBoard(ids.event, { userId: owner.id, playerId: owner.playerId });
  assert.ok(board);
  for (const label of ['Cape', 'Quiver']) {
    const t = checkGoalAdd({ kind: 'custom', label });
    assert.ok(t.ok);
    await E.addGoal(ids.event, t.tile);
  }
  const tileOf = async (label: string) => (await db.select().from(s.tiles).where(and(eq(s.tiles.eventId, ids.event), eq(s.tiles.label, label))))[0].id;
  const cape = await tileOf('Cape');
  const quiver = await tileOf('Quiver');

  assert.equal(await V.viewerAct(ids.event, v1.id, { action: 'call', tileId: cape }, false), null);
  assert.equal(await V.viewerAct(ids.event, v2.id, { action: 'call', tileId: quiver }, false), null);
  assert.equal(await V.viewerAct(ids.event, v2.id, { action: 'call', tileId: cape }, false), null, 'a new call replaces the open one');
  const st0 = await V.viewerState(ids.event, v2.id, false);
  assert.deepEqual([st0.calls[cape], st0.calls[quiver] ?? 0, st0.pick, st0.mine?.call], [2, 0, { tileId: cape, calls: 2 }, cape]);
  assert.equal(await V.viewerAct(ids.event, v2.id, { action: 'call', tileId: quiver }, false), null);
  assert.equal(await V.viewerAct(ids.event, v1.id, { action: 'follow' }, false), null);
  assert.ok(await V.viewerAct(ids.event, v1.id, { action: 'cheer', tileId: cape, body: 'gz' }, false), 'no cheering an unfinished goal');
  let st = await V.viewerState(ids.event, v1.id, false);
  assert.deepEqual([st.calls[cape], st.calls[quiver], st.followers, st.mine?.call], [1, 1, 1, cape]);

  // v1's call is old enough; the finish lands now.
  await db.execute(sql`update goal_calls set created_at = to_char(now() at time zone 'utc' - interval '1 hour', 'YYYY-MM-DD HH24:MI:SS') where user_id = ${v1.id}`);
  assert.equal(await E.setManualGoalDone(board!, cape, true), null);
  assert.equal(await V.goalViewersTick(), 1);
  assert.equal(await V.goalViewersTick(), 0, 'a finish is handled once');
  st = await V.viewerState(ids.event, v1.id, false);
  assert.deepEqual(st.callers, [{ name: 'Viewer One', right: 1 }]);
  assert.equal(st.calledRight[cape], 1);
  assert.equal(st.calls[quiver] ?? 0, 0, 'a finish settles every open call, the wrong ones too');
  assert.equal(st.mine?.call, null, 'the call is settled');

  assert.ok(await V.viewerAct(ids.event, v2.id, { action: 'call', tileId: cape }, false), 'no calling a done goal');
  assert.equal(await V.viewerAct(ids.event, v2.id, { action: 'cheer', tileId: cape, body: 'huge' }, false), null);
  const cheer = (await V.viewerState(ids.event, null, false)).cheers[0];
  assert.equal(cheer.body, 'huge');
  assert.ok(await V.viewerAct(ids.event, v1.id, { action: 'hide-cheer', cheerId: cheer.id }, false), 'only the owner hides');
  assert.equal(await V.viewerAct(ids.event, owner.id, { action: 'hide-cheer', cheerId: cheer.id }, true), null);
  assert.equal((await V.viewerState(ids.event, null, false)).cheers.length, 0, 'a hidden cheer is gone for viewers');
  assert.equal((await V.viewerState(ids.event, owner.id, true)).cheers[0].hidden, true, 'the owner still sees it, marked');
});

test('a goal takes a description and only a picture uploaded here', async () => {
  const E = await import('../src/lib/goalEditor.ts');
  const [tile] = await db.select().from(s.tiles).where(and(eq(s.tiles.eventId, ids.event), eq(s.tiles.label, 'Quiver')));
  assert.equal(await E.editGoal(ids.event, tile.id, { description: '  for the hair  ' }), null);
  assert.ok(await E.editGoal(ids.event, tile.id, { icon: 'https://evil.example/x.png' }), 'a picture from elsewhere is refused');
  assert.equal(await E.editGoal(ids.event, tile.id, { icon: '/img/item/995.png' }), null);
  let [after] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.deepEqual([after.description, after.icon], ['for the hair', '/img/item/995.png']);
  assert.equal(await E.editGoal(ids.event, tile.id, { icon: null, description: '' }), null);
  [after] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.deepEqual([after.description, after.icon], [null, null]);
});

test('a goal takes its own finish-by date', async () => {
  const E = await import('../src/lib/goalEditor.ts');
  const { goalBoardPage } = await import('../src/lib/goalBoardView.ts');
  const [tile] = await db.select().from(s.tiles).where(eq(s.tiles.eventId, ids.event)).limit(1);
  assert.equal(await E.editGoal(ids.event, tile.id, { due: '2099-03-04' }), null);
  const line = (await goalBoardPage(ids.event, { live: false }))!.goals.find((g) => g.tileId === tile.id)!;
  assert.equal(line.due, '2099-03-04');
  assert.ok(await E.editGoal(ids.event, tile.id, { due: 'soon' }), 'not a date');
  assert.equal(await E.editGoal(ids.event, tile.id, { due: null }), null);
  const [after] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.equal(after.goalDue, null);
});

test('a goal changes what it counts: any item, all items, or another kind; it starts over', async () => {
  const E = await import('../src/lib/goalEditor.ts');
  const { checkGoalAdd } = await import('../src/lib/goalEditorRules.ts');
  const { goalBoardPage } = await import('../src/lib/goalBoardView.ts');
  const add = checkGoalAdd({ kind: 'item', itemIds: [21079], itemNames: ['Arcane prayer scroll'], label: 'Augury / Dex' });
  assert.ok(add.ok);
  assert.equal(await E.addGoal(ids.event, add.tile), null);
  const [tile] = await db.select().from(s.tiles).where(and(eq(s.tiles.eventId, ids.event), eq(s.tiles.label, 'Augury / Dex')));
  const line = async () => (await goalBoardPage(ids.event, { live: false }))!.goals.find((g) => g.tileId === tile.id)!;
  // The scroll brings the levels Augury needs, shown under the goal (lib/goalLevelReqs).
  assert.deepEqual(JSON.parse(tile.goalReqs!), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 77 }]);
  assert.deepEqual((await line()).reqs.map((r) => [r.skill, r.level]), [['defence', 70], ['prayer', 77]]);

  // Both scrolls, each needed.
  const both = { kind: 'item', itemIds: [21079, 21034], itemNames: ['Arcane prayer scroll', 'Dexterous prayer scroll'], match: 'all', label: 'Augury / Dex' };
  assert.equal(await E.editGoal(ids.event, tile.id, { retrack: both, due: '2099-01-01' }), null);
  let [row] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.equal(row.trackedItemIds, null);
  assert.deepEqual(JSON.parse(row.itemRequirements!).map((r: { itemId: number; requiredAmount: number }) => [r.itemId, r.requiredAmount]), [[21079, 1], [21034, 1]]);
  assert.equal(row.label, 'Augury / Dex', 'the name it was given stays');
  const l = await line();
  assert.equal(l.itemMatch, 'all');
  assert.deepEqual(l.items!.map((i) => i.name), ['Arcane prayer scroll', 'Dexterous prayer scroll']);
  assert.match(l.tracks, /every one of Arcane prayer scroll and Dexterous prayer scroll/);
  assert.deepEqual(l.reqs.map((r) => [r.skill, r.level]), [['defence', 70], ['prayer', 77]], 'all of them: the higher level per skill');
  // By hand: a line added, one removed; nonsense refused.
  assert.equal(await E.editGoal(ids.event, tile.id, { reqs: [{ skill: 'prayer', level: 77 }, { skill: 'magic', level: 75 }] }), null);
  assert.deepEqual((await line()).reqs.map((r) => r.text.replace(/\d+ \/ |— \/ /, '')), ['Prayer 77', 'Magic 75']);
  assert.ok(await E.editGoal(ids.event, tile.id, { reqs: [{ skill: 'prayer', level: 120 }] }), 'a level past 99 is refused');

  // Back to either one.
  assert.equal(await E.editGoal(ids.event, tile.id, { retrack: { ...both, match: 'any' } }), null);
  [row] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.deepEqual([JSON.parse(row.trackedItemIds!), row.itemRequirements, row.requiredAmount], [[21079, 21034], null, 1]);
  assert.deepEqual(JSON.parse(row.goalReqs!), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 74 }], 'either one: what gets you one of them');

  // Another kind altogether: a level. A hand-ticked finish of the old goal doesn't carry over.
  await db.update(s.tiles).set({ tileType: 'standard', trackedItemIds: null, requiredAmount: null }).where(eq(s.tiles.id, tile.id));
  const [team] = await db.select().from(s.teams).where(eq(s.teams.eventId, ids.event)).limit(1);
  await db.insert(s.completions).values({ tileId: tile.id, teamId: team.id }).onConflictDoNothing();
  assert.equal(await E.editGoal(ids.event, tile.id, { retrack: { kind: 'level', metric: 'prayer', target: '77', label: '' } }), null);
  [row] = await db.select().from(s.tiles).where(eq(s.tiles.id, tile.id));
  assert.deepEqual([row.tileType, row.trackedStat, row.statGoal, row.label, row.goalDue], ['standard', 'level:prayer', 77, '77 Prayer', '2099-01-01']);
  assert.equal((await db.select().from(s.completions).where(eq(s.completions.tileId, tile.id))).length, 0, 'it starts over');
  assert.ok(await E.editGoal(ids.event, tile.id, { retrack: { kind: 'item', itemIds: [] } }), 'a goal with no items is refused');
});

test('helpers: one link from the owner; a helper edits but never owns', async () => {
  const H = await import('../src/lib/goalHelpers.ts');
  const E = await import('../src/lib/goalEditor.ts');
  const [mod] = await db.insert(s.users).values({ displayName: 'KickMod', discordId: 'd-mod' }).returning();
  assert.equal(await E.editableGoalBoard(ids.event, { userId: mod.id, playerId: null }), null, 'not before joining');

  const token = await H.goalHelperToken(ids.event);
  assert.equal(await H.goalHelperToken(ids.event), token, 'the same link until replaced');
  assert.deepEqual(await H.joinGoalHelpers(token, mod.id), { eventId: ids.event });
  assert.deepEqual(await H.joinGoalHelpers(token, mod.id), { eventId: ids.event }, 'joining twice is fine');
  const board = await E.editableGoalBoard(ids.event, { userId: mod.id, playerId: null });
  assert.equal(board?.role, 'helper');
  assert.deepEqual((await H.goalHelpersOf(ids.event)).map((h) => h.name), ['KickMod']);

  const [owner] = await db.select().from(s.users).where(eq(s.users.discordId, 'd-buyer'));
  assert.equal((await E.editableGoalBoard(ids.event, { userId: owner.id, playerId: owner.playerId }))?.role, 'owner');

  const fresh = await H.goalHelperToken(ids.event, true);
  assert.notEqual(fresh, token);
  const [late] = await db.insert(s.users).values({ displayName: 'Late', discordId: 'd-late' }).returning();
  assert.ok('error' in (await H.joinGoalHelpers(token, late.id)), 'the old link stops working');

  await H.removeGoalHelper(ids.event, mod.id);
  assert.equal(await E.editableGoalBoard(ids.event, { userId: mod.id, playerId: null }), null, 'removed: no more editing');
});

test('the plugin config marks a goals board and names its banner words (foldOtherBoards)', async () => {
  const goals = await import('../src/lib/goalBoards.ts');
  const editor = await import('../src/lib/goalEditor.ts');
  const boards = await import('../src/lib/pluginBoards.ts');
  const [person] = await db.insert(s.players).values({ displayName: 'Fold Me' }).returning();
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Fold Me', rsnNormalized: 'fold me' }).returning();
  const made = await goals.createGoalBoard({ accountId: acct.id, name: 'My goals', endDate: null, byUserId: ids.staff, byPlatformStaff: true });
  assert.ok(made.ok);
  assert.equal(await editor.addGoal(made.eventId, { label: 'Augury / Dex', tileType: 'drop', trackedItemIds: '[21079,21034]', requiredAmount: 1, points: 1 } as never), null);
  const [tile] = await db.select({ id: s.tiles.id }).from(s.tiles).where(eq(s.tiles.eventId, made.eventId));
  const body: Record<string, unknown> = {};
  await boards.foldOtherBoards(new Request('http://localhost/api/plugin/config'), body, { accountId: acct.id, userId: null, addressedClanId: made.host.id, active: null });
  const rows = body.boards as { eventId: number; goals?: true; openGoals?: string[]; tilesTotal: number; pointsScored: boolean }[];
  const row = rows.find((r) => r.eventId === made.eventId);
  assert.ok(row, JSON.stringify(rows));
  assert.equal(row.goals, true);
  assert.deepEqual(row.openGoals, ['Augury / Dex']);
  assert.equal(row.tilesTotal, 1);
  assert.equal(row.pointsScored, false, 'goals, not points');
  assert.deepEqual(body.tileWords, [{ w: ['Anvil Goals', 'Goal reached!', 'Goal progress:'], t: [tile.id] }]);
  assert.ok(!('tileIds' in row), 'the ids ride tileWords, not the row');
});
