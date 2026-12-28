// "Clear credits" on a tile, end to end against a real database (lib/tileCreditClear through
// POST /api/events/<id>/tiles/<tileId>/credits): the tile's credits go (one team's, all teams', or
// all but the kept ones), the completions they no longer hold go with them, other tiles' and teams'
// rows stay, non-admins are refused, and the clear is in the clan audit log with the removed rows.
//
// Run: npx tsx --test tests/tile-credit-clear-db.test.ts (needs the test Postgres, see helpers/testDb).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('tile-credit-clear');
// Nothing here talks to the outside (Discord, the item list): answered with a 404.
globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let route: typeof import('../src/app/api/events/[eventId]/tiles/[tileId]/credits/route.ts');

const ids = {} as Record<string, number>;
const credit: Record<string, number> = {};

async function person(name: string, n: number): Promise<number> {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, discordUsername: `${name}#d`, discordId: `3000000000000${String(n).padStart(5, '0')}`, playerId: p.id }).returning();
  return u.id;
}

async function file(key: string, tileId: number, teamId: number, amount: number, extra: Record<string, unknown> = {}) {
  const [row] = await db
    .insert(s.submissions)
    .values({ tileId, teamId, playerId: ids.zezima, creditPlayerId: ids.zezima, amount, imageUrl: 'https://cdn.example/p.png', source: 'plugin', ...extra } as never)
    .returning();
  credit[key] = row.id;
}

const done = (tileId: number, teamId: number) =>
  db.query.completions.findFirst({ where: and(eq(s.completions.tileId, tileId), eq(s.completions.teamId, teamId)) });
const creditsOn = (tileId: number, teamId?: number) =>
  db.select({ id: s.submissions.id }).from(s.submissions).where(teamId ? and(eq(s.submissions.tileId, tileId), eq(s.submissions.teamId, teamId)) : eq(s.submissions.tileId, tileId));

function clear(userId: number | undefined, body: Record<string, unknown>, tileId = ids.yama) {
  return callRoute(route.POST, { userId, slug: 'ember', body, params: { eventId: String(ids.event), tileId: String(tileId) } });
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  route = await import('../src/app/api/events/[eventId]/tiles/[tileId]/credits/route.ts');

  ids.clan = (await addHosts({ slug: 'ember', name: 'Emberfall', inGameName: 'Ember' }))[0].id;
  ids.admin = await person('Admin', 1);
  ids.mod = await person('Mod', 2);
  await db.insert(s.clanStaff).values({ clanId: ids.clan, userId: ids.admin, role: 'admin', canEditTiles: true });
  await db.insert(s.clanStaff).values({ clanId: ids.clan, userId: ids.mod, role: 'moderator', canEditTiles: true });

  ids.event = (await db
    .insert(s.events)
    .values({ clanId: ids.clan, name: 'Winter bingo', startDate: '2020-01-01 00:00:00', endDate: '2099-01-01 00:00:00', boardSize: 2, tilesRevealed: 1, startNotified: 1 })
    .returning())[0].id;
  ids.red = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Reds', color: '#f00' }).returning())[0].id;
  ids.blue = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Blues', color: '#00f' }).returning())[0].id;
  ids.zezima = (await db.insert(s.eventParticipants).values({ eventId: ids.event, name: 'Zezima', teamId: ids.red }).returning())[0].id;
  // Once a gathering tile, now meant to be a Yama unique: its old gain credits are still on it.
  ids.yama = (await db.insert(s.tiles).values({ eventId: ids.event, position: 0, label: 'Yama Unique', tileType: 'gain', requiredAmount: 5 } as never).returning())[0].id;
  ids.other = (await db.insert(s.tiles).values({ eventId: ids.event, position: 1, label: 'Logs', tileType: 'gain', requiredAmount: 1 } as never).returning())[0].id;

  await file('red1', ids.yama, ids.red, 3);
  await file('red2', ids.yama, ids.red, 2);
  await file('red3', ids.yama, ids.red, 1, { itemId: 30750 });
  await file('blue1', ids.yama, ids.blue, 4);
  await file('blue2', ids.yama, ids.blue, 4);
  await file('otherRed', ids.other, ids.red, 1);

  const { syncDropTileCompletion } = await import('../src/lib/submissions.ts');
  for (const [tile, team] of [[ids.yama, ids.red], [ids.yama, ids.blue], [ids.other, ids.red]]) {
    await syncDropTileCompletion(tile, team, { notifyCompletion: false, silent: true });
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('the board starts with both teams done on the tile', async () => {
  assert.ok(await done(ids.yama, ids.red));
  assert.ok(await done(ids.yama, ids.blue));
  assert.ok(await done(ids.other, ids.red));
});

test('a moderator, a signed-out caller and a wrong keep list are refused, and nothing moves', async () => {
  const mod = await clear(ids.mod, {});
  assert.equal(mod.status, 403, JSON.stringify(mod.json));
  const out = await clear(undefined, {});
  assert.equal(out.status, 401);
  const wrongTeam = await clear(ids.admin, { teamId: 999999 });
  assert.equal(wrongTeam.status, 404);
  // Keeping another tile's credit is not a pick on this one.
  const foreign = await clear(ids.admin, { keepIds: [credit.otherRed] });
  assert.equal(foreign.status, 400);
  assert.equal((await creditsOn(ids.yama)).length, 5, 'every credit still there');
  const audits = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'tile_credits_cleared'));
  assert.equal(audits.length, 0);
});

test('the picker lists the tile’s credits, and the guard can count them', async () => {
  const list = await callRoute(route.GET, { userId: ids.admin, slug: 'ember', method: 'GET', params: { eventId: String(ids.event), tileId: String(ids.yama) } });
  assert.equal(list.status, 200);
  const credits = list.json.credits as { id: number; playerName: string | null }[];
  assert.equal(credits.length, 5);
  assert.equal(credits[0].playerName, 'Zezima');
  const count = await callRoute(route.GET, { userId: ids.admin, slug: 'ember', method: 'GET', query: 'count=1', params: { eventId: String(ids.event), tileId: String(ids.yama) } });
  assert.equal(count.json.count, 5);
  const refused = await callRoute(route.GET, { userId: ids.mod, slug: 'ember', method: 'GET', params: { eventId: String(ids.event), tileId: String(ids.yama) } });
  assert.equal(refused.status, 403);
});

test('one team, all but one kept: the rest go, the completion that no longer holds goes, the rest stays', async () => {
  const res = await clear(ids.admin, { teamId: ids.red, keepIds: [credit.red3] });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.removed, 2);
  assert.equal(res.json.kept, 1);
  assert.equal(res.json.completionsRemoved, 1);

  assert.deepEqual((await creditsOn(ids.yama, ids.red)).map((r) => r.id), [credit.red3], 'only the kept credit is left for Reds');
  assert.equal(await done(ids.yama, ids.red), undefined, '1 of 5 no longer holds the tile');
  assert.equal((await creditsOn(ids.yama, ids.blue)).length, 2, 'Blues untouched');
  assert.ok(await done(ids.yama, ids.blue), 'Blues still done');
  assert.equal((await creditsOn(ids.other)).length, 1, 'another tile untouched');
  assert.ok(await done(ids.other, ids.red));

  const [audit] = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'tile_credits_cleared'));
  assert.ok(audit, 'written to the clan audit log');
  assert.equal(audit.clanId, ids.clan);
  assert.equal(audit.actorUserId, ids.admin);
  const backup = JSON.parse(audit.oldValue!) as { submissions: { id: number; amount: number }[]; completions: { teamId: number }[] };
  assert.deepEqual(backup.submissions.map((r) => r.id).sort(), [credit.red1, credit.red2].sort(), 'the removed rows are kept whole');
  assert.equal(backup.submissions.find((r) => r.id === credit.red1)?.amount, 3);
  assert.deepEqual(backup.completions.map((c) => c.teamId), [ids.red]);
  const detail = JSON.parse(audit.newValue!) as Record<string, unknown>;
  assert.equal(detail.tileId, ids.yama);
  assert.equal(detail.teamId, ids.red);
  assert.equal(detail.removed, 2);
  assert.equal(detail.kept, 1);
  assert.equal((detail.completionsRemoved as unknown[]).length, 1);
  assert.match(audit.notes!, /Yama Unique: cleared 2 credits for Reds, kept 1, 1 completion removed/);
});

test('every team, nothing kept: the tile is empty and no completion is left on it', async () => {
  const res = await clear(ids.admin, {});
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.removed, 3, 'Blues’ two and Reds’ kept one');
  assert.equal(res.json.completionsRemoved, 1, 'Blues’ completion');
  assert.equal((await creditsOn(ids.yama)).length, 0);
  assert.equal(await done(ids.yama, ids.blue), undefined);
  assert.equal((await creditsOn(ids.other)).length, 1, 'another tile untouched');
  assert.ok(await done(ids.other, ids.red));
  const audits = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'tile_credits_cleared'));
  assert.equal(audits.length, 2);

  const again = await clear(ids.admin, {});
  assert.equal(again.json.removed, 0, 'nothing left to clear');
  assert.equal((await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'tile_credits_cleared'))).length, 2, 'an empty clear writes nothing');
});
