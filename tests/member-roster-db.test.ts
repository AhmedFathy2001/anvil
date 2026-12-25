// Who the Members page may say is one player, and whose picture it shows, for the clan's own people
// and for everyone else (lib/memberRosterDb).
//
// Run: npx tsx --test tests/member-roster-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('memberroster');

let L: Awaited<ReturnType<typeof loadDb>>;
let clanId: number;
let quiet: number;
let banned: number;

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
  const { db, schema: s } = L;
  clanId = (await db.insert(s.clans).values({ slug: 'here', name: 'Here' }).returning())[0].id;
  const person = async (name: string, v: Record<string, unknown> = {}) => (await db.insert(s.players).values({ displayName: name, ...v }).returning())[0].id;
  const seat = async (playerId: number, rsn: string, claimed: boolean, isPrimary = 0) => {
    const a = (await db.insert(s.accounts).values({ playerId, rsn, rsnNormalized: rsn.toLowerCase(), isPrimary, claimedAt: claimed ? new Date().toISOString() : null }).returning())[0].id;
    await db.insert(s.clanMemberships).values({ clanId, accountId: a, kind: 'member' });
  };
  quiet = await person('Quiet');
  const open = await person('Open', { linkAccountsPublicly: true });
  banned = await person('Banned', { linkAccountsPublicly: true, banned: true });
  await seat(quiet, 'QuietMain', true, 1);
  await seat(quiet, 'QuietAlt', true);
  await seat(open, 'OpenMain', true, 1);
  await seat(open, 'OpenAlt', true);
  await seat(open, 'OpenName', false);
  await seat(banned, 'BanMain', true, 1);
  await seat(banned, 'BanAlt', true);
});

after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

async function words(viewer: { insider: boolean; playerId: number | null }) {
  const { listMembers } = await import('../src/lib/memberProfile.ts');
  const { rosterPeople } = await import('../src/lib/memberRosterDb.ts');
  const rows = await listMembers(clanId);
  const people = await rosterPeople(rows, viewer);
  const name = new Map(rows.map((r) => [r.id, r.rsn]));
  return {
    alts: Object.fromEntries([...people.alts].map(([id, a]) => [name.get(id), a.words])),
    mine: [...people.mine].map((id) => name.get(id)).sort(),
  };
}

test('the clan sees which of its characters belong together', async () => {
  const w = await words({ insider: true, playerId: quiet });
  assert.deepEqual(w.alts, { QuietAlt: 'Alt of QuietMain', OpenAlt: 'Alt of OpenMain', OpenName: 'Alt of OpenMain', BanAlt: 'Alt of BanMain' });
  assert.deepEqual(w.mine, ['QuietAlt', 'QuietMain']);
});

test('anyone else only for a player who links them publicly, is not banned, and claimed both', async () => {
  const w = await words({ insider: false, playerId: null });
  assert.deepEqual(w.alts, { OpenAlt: 'Alt of OpenMain' });
  assert.deepEqual(w.mine, []);
});
