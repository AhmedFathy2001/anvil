// "Hide the tiles from other staff" (lib/boardOwner keptOffBoard), against a real database: only the
// organizer, the clan owner and this board's own tile editors see the tiles; a treasurer grant on the
// board doesn't count, and with the switch off nobody is kept off.
//
// Run: npx tsx --test tests/board-owner-db.test.ts   (needs TEST_DATABASE_URL, default the local dev container)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('board-owner-db');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let O: typeof import('../src/lib/boardOwner.ts');
let board: { id: number; clanId: number; ownerUserId: number | null; ownerOnly: boolean };
const ids: Record<string, number> = {};

before(async () => {
  await resetDatabase(DB);
  let db: Awaited<ReturnType<typeof loadDb>>['db'];
  let s: Awaited<ReturnType<typeof loadDb>>['schema'];
  ({ db, pool, schema: s } = await loadDb());
  O = await import('../src/lib/boardOwner.ts');

  const [clan] = await db.insert(s.clans).values({ slug: 'host', name: 'Host' }).returning();
  for (const name of ['organizer', 'admin', 'editor', 'treasurer']) {
    const [u] = await db.insert(s.users).values({ displayName: name }).returning();
    ids[name] = u.id;
  }
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: clan.id, name: 'Board', boardSize: 25, ownerUserId: ids.organizer, ownerOnly: true })
    .returning();
  board = { id: ev.id, clanId: clan.id, ownerUserId: ids.organizer, ownerOnly: true };
  await db.insert(s.eventEditors).values({ eventId: ev.id, userId: ids.editor, role: 'editor' });
  await db.insert(s.eventEditors).values({ eventId: ev.id, userId: ids.treasurer, role: 'treasurer' });
});

after(async () => {
  await pool?.end();
  await dropDatabase(DB);
});

test('the organizer, the clan owner and its tile editors see the tiles', async () => {
  assert.equal(await O.keptOffBoard({ userId: ids.organizer, role: 'admin' }, board), false);
  assert.equal(await O.keptOffBoard({ userId: 999, role: 'owner' }, board), false);
  assert.equal(await O.keptOffBoard({ userId: ids.editor, role: 'moderator' }, board), false);
});

test('other staff are kept off, a treasurer grant included', async () => {
  assert.equal(await O.keptOffBoard({ userId: ids.admin, role: 'admin' }, board), true);
  assert.equal(await O.keptOffBoard({ userId: ids.treasurer, role: 'treasurer' }, board), true);
});

test('with the switch off nobody is kept off', async () => {
  assert.equal(await O.keptOffBoard({ userId: ids.admin, role: 'admin' }, { ...board, ownerOnly: false }), false);
});
