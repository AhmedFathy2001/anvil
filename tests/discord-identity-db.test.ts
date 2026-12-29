// Names follow Discord (lib/discordNameSync, lib/discordIdentityRefresh) against a real database.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/discord-identity-db.test.ts

import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('discord-identity');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let I: typeof import('../src/lib/discordNameSync.ts');
let R: typeof import('../src/lib/discordIdentityRefresh.ts');
const realFetch = globalThis.fetch;

async function login(name: string, personName: string | null = name) {
  const [p] = await db.insert(s.players).values({ displayName: personName }).returning();
  const [u] = await db.insert(s.users).values({ playerId: p.id, displayName: name, discordId: `${name}-id`, discordUsername: name }).returning();
  return { id: u.id, playerId: p.id };
}
async function names(l: { id: number; playerId: number }) {
  const u = await db.query.users.findFirst({ where: eq(s.users.id, l.id) });
  const p = await db.query.players.findFirst({ where: eq(s.players.id, l.playerId) });
  return { login: u?.displayName, person: p?.displayName, avatar: u?.discordAvatar, checked: !!u?.discordAvatarCheckedAt };
}
/** Discord answers by id; a number is a bare status. */
function discordSays(byId: Record<string, object | number>) {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    const id = String(url).split('/').pop() as string;
    asked.push(id);
    const a = byId[id] ?? 404;
    return typeof a === 'number' ? new Response('{}', { status: a }) : Response.json(a);
  }) as typeof fetch;
  return asked;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  I = await import('../src/lib/discordNameSync.ts');
  R = await import('../src/lib/discordIdentityRefresh.ts');
});
afterEach(async () => {
  globalThis.fetch = realFetch;
  await db.delete(s.users);
  await db.delete(s.players);
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a rename on Discord renames the login and the person', async () => {
  const l = await login('Old_Full_Name');
  assert.deepEqual(await I.storeDiscordIdentity(l.id, { username: 'cagri_kcs', globalName: 'Cagri', avatar: 'a1' }), { renamed: true });
  const n = await names(l);
  assert.equal(n.login, 'Cagri');
  assert.equal(n.person, 'Cagri');
  assert.equal(n.avatar, 'a1');
});

test('a person named after their RSN keeps it; no display name falls back to the username', async () => {
  const l = await login('Old', 'Zezima');
  await I.storeDiscordIdentity(l.id, { username: 'newname', globalName: null, avatar: null });
  const n = await names(l);
  assert.equal(n.login, 'newname');
  assert.equal(n.person, 'Zezima');
});

test('the daily refresh renames, and leaves deleted and unknown accounts alone', async () => {
  const a = await login('A');
  const gone = await login('Gone');
  const missing = await login('Missing');
  const asked = discordSays({
    'A-id': { username: 'a', global_name: 'A two', avatar: 'h' },
    'Gone-id': { username: 'deleted_user_0a1b2c', global_name: null, avatar: null },
  });
  assert.deepEqual(await R.refreshDiscordIdentities({ token: 't', gapMs: 0 }), { checked: 3, renamed: 1 });
  assert.equal((await names(a)).login, 'A two');
  assert.equal((await names(gone)).login, 'Gone');
  assert.equal((await names(missing)).login, 'Missing');
  // All three were just checked, so a second run asks nothing.
  await R.refreshDiscordIdentities({ token: 't', gapMs: 0 });
  assert.equal(asked.length, 3);
});

test('a refused token ends the run without marking anyone checked', async () => {
  const a = await login('A');
  await login('B');
  const asked = discordSays({ 'A-id': 401, 'B-id': 401 });
  assert.deepEqual(await R.refreshDiscordIdentities({ token: 't', gapMs: 0 }), { checked: 0, renamed: 0 });
  assert.equal(asked.length, 1);
  assert.equal((await names(a)).checked, false);
});
