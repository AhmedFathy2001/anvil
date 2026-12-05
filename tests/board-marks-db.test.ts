// A clan admin marking a team's progress by hand from a tile's window, end to end against a real
// database (POST/GET /api/events/<id>/tiles/<tileId>/marks, lib/boardMarks): who may, what is
// checked against the event, "Mark got" filing one staff credit that ticks the piece and completes
// the tile when the list is full, a second "Mark got" filing nothing, and "Mark done" / "Mark not
// done" through the shared toggle. Every change is one row in the clan audit log.
//
// Run: npx tsx --test tests/board-marks-db.test.ts (needs the test Postgres, see helpers/testDb).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('board-marks');
// Nothing here talks to the outside (Discord): answered with a 404.
globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let route: typeof import('../src/app/api/events/[eventId]/tiles/[tileId]/marks/route.ts');

const ids = {} as Record<string, number>;
const FAYRG = 4830;
const RAURG = 4832;
const OURG = 4834;

async function person(name: string, n: number): Promise<number> {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, discordUsername: `${name}#d`, discordId: `3100000000000${String(n).padStart(5, '0')}`, playerId: p.id }).returning();
  return u.id;
}

function mark(userId: number | undefined, body: Record<string, unknown>, opts: { tileId?: number; eventId?: number; slug?: string } = {}) {
  return callRoute(route.POST, {
    userId,
    slug: opts.slug ?? 'ember',
    body,
    params: { eventId: String(opts.eventId ?? ids.event), tileId: String(opts.tileId ?? ids.bones) },
  });
}

const creditsOf = (tileId: number, teamId: number) =>
  db.select().from(s.submissions).where(and(eq(s.submissions.tileId, tileId), eq(s.submissions.teamId, teamId)));
const done = (tileId: number, teamId: number) =>
  db.query.completions.findFirst({ where: and(eq(s.completions.tileId, tileId), eq(s.completions.teamId, teamId)) });
const audits = () => db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'board_marked'));

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  route = await import('../src/app/api/events/[eventId]/tiles/[tileId]/marks/route.ts');

  ids.clan = (await db.insert(s.clans).values({ slug: 'ember', name: 'Emberfall', inGameName: 'Ember' }).returning())[0].id;
  ids.otherClan = (await db.insert(s.clans).values({ slug: 'frost', name: 'Frostfall', inGameName: 'Frost' }).returning())[0].id;
  ids.admin = await person('Admin', 1);
  ids.mod = await person('Mod', 2);
  ids.otherAdmin = await person('Other', 3);
  await db.insert(s.clanStaff).values({ clanId: ids.clan, userId: ids.admin, role: 'admin' });
  await db.insert(s.clanStaff).values({ clanId: ids.clan, userId: ids.mod, role: 'moderator' });
  await db.insert(s.clanStaff).values({ clanId: ids.otherClan, userId: ids.otherAdmin, role: 'admin' });

  const live = { startDate: '2020-01-01 00:00:00', endDate: '2099-01-01 00:00:00', boardSize: 2, tilesRevealed: 1, startNotified: 1 };
  ids.event = (await db.insert(s.events).values({ clanId: ids.clan, name: 'Winter bingo', ...live }).returning())[0].id;
  ids.otherEvent = (await db.insert(s.events).values({ clanId: ids.clan, name: 'Other bingo', ...live }).returning())[0].id;
  ids.ended = (await db.insert(s.events).values({ clanId: ids.clan, name: 'Old bingo', ...live, endDate: '2021-01-01 00:00:00' }).returning())[0].id;
  ids.red = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Reds', color: '#f00' }).returning())[0].id;
  ids.blue = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Blues', color: '#00f' }).returning())[0].id;
  ids.foreignTeam = (await db.insert(s.teams).values({ eventId: ids.otherEvent, name: 'Greens', color: '#0f0' }).returning())[0].id;
  ids.endedTeam = (await db.insert(s.teams).values({ eventId: ids.ended, name: 'Golds', color: '#fd0' }).returning())[0].id;
  ids.zezima = (await db.insert(s.eventParticipants).values({ eventId: ids.event, name: 'Zezima', teamId: ids.red }).returning())[0].id;

  const reqs = JSON.stringify([
    { itemId: FAYRG, name: 'Fayrg bones', requiredAmount: 1 },
    { itemId: RAURG, name: 'Raurg bones', requiredAmount: 1 },
    { itemId: OURG, name: 'Ourg bones', requiredAmount: 2 },
  ]);
  ids.bones = (await db.insert(s.tiles).values({ eventId: ids.event, position: 0, label: 'Rag and Bone Man IV', tileType: 'drop', requiredAmount: 1, itemRequirements: reqs } as never).returning())[0].id;
  ids.manual = (await db.insert(s.tiles).values({ eventId: ids.event, position: 1, label: 'Fire cape' } as never).returning())[0].id;
  ids.foreignTile = (await db.insert(s.tiles).values({ eventId: ids.otherEvent, position: 0, label: 'Elsewhere' } as never).returning())[0].id;
  ids.endedTile = (await db.insert(s.tiles).values({ eventId: ids.ended, position: 0, label: 'Done long ago' } as never).returning())[0].id;

  // The Reds already have one Ourg bones from the plugin, with its screenshot.
  await db.insert(s.submissions).values({ tileId: ids.bones, teamId: ids.red, playerId: ids.zezima, creditPlayerId: ids.zezima, amount: 1, itemId: OURG, imageUrl: 'https://cdn.example/o.png', source: 'plugin' } as never);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('only the host clan’s admins may mark: signed out, a moderator and another clan’s admin are refused', async () => {
  const body = { action: 'item', teamId: ids.red, itemId: FAYRG };
  assert.equal((await mark(undefined, body)).status, 401);
  const mod = await mark(ids.mod, body);
  assert.equal(mod.status, 403, JSON.stringify(mod.json));
  // Another clan's admin, on their own address: the event is not theirs (and on ours they are nobody).
  assert.equal((await mark(ids.otherAdmin, body, { slug: 'frost' })).status, 404);
  assert.equal((await mark(ids.otherAdmin, body)).status, 403);
  const get = await callRoute(route.GET, { userId: ids.mod, slug: 'ember', method: 'GET', params: { eventId: String(ids.event), tileId: String(ids.bones) } });
  assert.equal(get.status, 403, 'the controls stay hidden for a moderator');
  assert.equal((await creditsOf(ids.bones, ids.red)).length, 1, 'nothing filed');
  assert.equal((await audits()).length, 0);
});

test('the tile, the team and the item must all be this event’s', async () => {
  assert.equal((await mark(ids.admin, { action: 'item', teamId: ids.foreignTeam, itemId: FAYRG })).status, 404, 'another event’s team');
  assert.equal((await mark(ids.admin, { action: 'done', teamId: ids.red }, { tileId: ids.foreignTile })).status, 404, 'another event’s tile');
  const notInList = await mark(ids.admin, { action: 'item', teamId: ids.red, itemId: 995 });
  assert.equal(notInList.status, 400);
  assert.match(String(notInList.json.error), /not part of this tile/);
  assert.equal((await mark(ids.admin, { action: 'item', teamId: ids.red, itemId: FAYRG }, { tileId: ids.manual })).status, 400, 'a tile with no item list');
  assert.equal((await mark(ids.admin, { action: 'wipe', teamId: ids.red })).status, 400);
  // A finished event is read-only unless the clan unlocked it.
  assert.equal((await mark(ids.admin, { action: 'done', teamId: ids.endedTeam }, { eventId: ids.ended, tileId: ids.endedTile })).status, 409);
  assert.equal((await creditsOf(ids.bones, ids.red)).length, 1);
  assert.equal((await audits()).length, 0);
});

test('the admin sees every team with what it has of the list', async () => {
  const res = await callRoute(route.GET, { userId: ids.admin, slug: 'ember', method: 'GET', params: { eventId: String(ids.event), tileId: String(ids.bones) } });
  assert.equal(res.status, 200);
  const items = res.json.items as { itemId: number; requiredAmount: number }[];
  assert.deepEqual(items.map((i) => [i.itemId, i.requiredAmount]), [[FAYRG, 1], [RAURG, 1], [OURG, 2]]);
  const teams = res.json.teams as { id: number; done: boolean; items: { itemId: number; current: number }[] }[];
  assert.deepEqual(teams.map((t) => t.id), [ids.red, ids.blue]);
  const red = teams.find((t) => t.id === ids.red)!;
  assert.equal(red.done, false);
  assert.equal(red.items.find((i) => i.itemId === OURG)?.current, 1);
});

test('"Mark got" files one staff credit for exactly that item, and the piece counts', async () => {
  const res = await mark(ids.admin, { action: 'item', teamId: ids.red, itemId: FAYRG, reason: 'Jiggig coffin' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.changed, true);
  assert.equal(res.json.amount, 1);
  const filed = (await creditsOf(ids.bones, ids.red)).filter((c) => c.itemId === FAYRG);
  assert.equal(filed.length, 1);
  assert.equal(filed[0].source, 'staff');
  assert.equal(filed[0].imageUrl, null);
  assert.equal(filed[0].amount, 1);
  assert.equal(filed[0].note, '[Staff] Marked got: Fayrg bones, by Admin. Reason: Jiggig coffin');
  assert.equal(await done(ids.bones, ids.red), undefined, 'two pieces still missing');

  const [row] = await audits();
  assert.equal(row.clanId, ids.clan);
  assert.equal(row.actorUserId, ids.admin);
  assert.match(row.notes ?? '', /^Admin: marked Fayrg bones got for Reds on Rag and Bone Man IV\. Reason: Jiggig coffin$/);
  const detail = JSON.parse(row.newValue ?? '{}');
  assert.equal(detail.change, 'item_marked_got');
  assert.equal(detail.submissionId, filed[0].id);

  // Only the Reds: the Blues have nothing.
  assert.equal((await creditsOf(ids.bones, ids.blue)).length, 0);
});

test('marking the same item twice files nothing the second time', async () => {
  const again = await mark(ids.admin, { action: 'item', teamId: ids.red, itemId: FAYRG });
  assert.equal(again.status, 200);
  assert.equal(again.json.changed, false);
  assert.equal((await creditsOf(ids.bones, ids.red)).filter((c) => c.itemId === FAYRG).length, 1);
  assert.equal((await audits()).length, 1, 'no second audit row');

  // Two clicks at once still file one credit (the lock on tile and team).
  const both = await Promise.all([
    mark(ids.admin, { action: 'item', teamId: ids.blue, itemId: RAURG }),
    mark(ids.admin, { action: 'item', teamId: ids.blue, itemId: RAURG }),
  ]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.equal((await creditsOf(ids.bones, ids.blue)).length, 1);
});

test('an item needing two files what is still missing, and a full list completes the tile', async () => {
  const ourg = await mark(ids.admin, { action: 'item', teamId: ids.red, itemId: OURG });
  assert.equal(ourg.json.amount, 1, 'one of two was already in from the plugin');
  assert.equal(ourg.json.completed, false);
  const last = await mark(ids.admin, { action: 'item', teamId: ids.red, itemId: RAURG });
  assert.equal(last.json.changed, true);
  assert.equal(last.json.completed, true);
  assert.ok(await done(ids.bones, ids.red), 'every piece in: the tile is done');
  const state = await callRoute(route.GET, { userId: ids.admin, slug: 'ember', method: 'GET', params: { eventId: String(ids.event), tileId: String(ids.bones) } });
  assert.equal((state.json.teams as { id: number; done: boolean }[]).find((t) => t.id === ids.red)?.done, true);
});

test('"Mark done" and "Mark not done" flip the whole tile through the shared toggle', async () => {
  const before = (await audits()).length;
  const on = await mark(ids.admin, { action: 'done', teamId: ids.blue, reason: 'checked in chat' }, { tileId: ids.manual });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(on.json.action, 'added');
  assert.ok(await done(ids.manual, ids.blue));
  const again = await mark(ids.admin, { action: 'done', teamId: ids.blue }, { tileId: ids.manual });
  assert.equal(again.json.changed, false, 'already done: nothing changes');
  const off = await mark(ids.admin, { action: 'not-done', teamId: ids.blue }, { tileId: ids.manual });
  assert.equal(off.json.action, 'removed');
  assert.equal(await done(ids.manual, ids.blue), undefined);
  const rows = (await audits()).slice(before);
  assert.deepEqual(rows.map((r) => r.notes), ['Admin: marked Fire cape done for Blues. Reason: checked in chat', 'Admin: marked Fire cape not done for Blues']);
});
