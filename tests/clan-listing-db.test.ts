// A clan made only to be listed, against a real database: it is in the directory taking members, and
// a request to join reaches its owner although it has no Discord channel.
//
// Run: npm run test:clanlistingdb

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-listing');
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.ANVIL_SHARED_BOT_TOKEN;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let owner: number;
let clanId: number;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [u] = await db.insert(s.users).values({ displayName: 'Owner', discordId: '970000000000000011' }).returning();
  owner = u.id;
  const { createClan } = await import('../src/lib/clanCreate.ts');
  const { parseClanListing } = await import('../src/lib/clanListingStart.ts');
  const parsed = parseClanListing({ tagline: 'Learners welcome.', focus: ['raids'], inviteUrl: 'https://discord.gg/abc', requirements: { minTotal: 1500 } });
  assert.ok(parsed.ok);
  const made = await createClan({ slug: 'listed', name: '', inGameName: 'Listed Clan', ownerUserId: owner, listing: parsed.listing });
  assert.ok(made.ok);
  clanId = made.clanId;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('it is in the directory, taking members, with its line and invite', async () => {
  const { directoryClans } = await import('../src/lib/apexDirectory.ts');
  const row = (await directoryClans()).find((c) => c.id === clanId);
  assert.equal(row?.recruiting, true);
  assert.equal(row?.tagline, 'Learners welcome.');
  assert.deepEqual(row?.focus, ['raids']);
  const { getDiscordInviteUrl } = await import('../src/lib/pluginConfig.ts');
  assert.equal(await getDiscordInviteUrl(clanId), 'https://discord.gg/abc');
});

test('the owner is not sent to the setup wizard', async () => {
  const { getSetupStatus } = await import('../src/lib/setupStatus.ts');
  assert.equal((await getSetupStatus(clanId)).wizardShown, true);
});

test('a request to join reaches the owner, and its notice opens the Joining page', async () => {
  const R = await import('../src/lib/recruit.ts');
  const dms: { userId: number; path: string; clanId: number }[] = [];
  R.recruitDeps.dm = async (userId, _msg, path, forClan) => {
    dms.push({ userId, path, clanId: forClan });
    return true;
  };
  const [p] = await db.insert(s.players).values({ displayName: 'Hopeful' }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Hopeful', rsnNormalized: 'hopeful' }).returning();
  await R.pingStaff(clanId, a.id);

  const rows = await db.select().from(s.userNotices).where(eq(s.userNotices.userId, owner));
  assert.equal(rows.length, 1);
  assert.match(rows[0].title, /^Hopeful.* asked to join Listed Clan$/);
  assert.deepEqual(dms, [{ userId: owner, path: '/c/listed/admin/people/joining#recruits', clanId }]);

  const N = await import('../src/lib/notices.ts');
  const seen = (await N.inboxFor(owner)).notices.find((n) => n.title === rows[0].title);
  assert.equal(seen?.linkUrl, '/c/listed/admin/people/joining#recruits');

  // Asking over and over while the owner hasn't looked: still one notice, still one DM.
  for (let i = 0; i < 3; i++) await R.pingStaff(clanId, a.id);
  const unread = () => db.select().from(s.userNotices).where(eq(s.userNotices.userId, owner));
  assert.equal((await unread()).length, 1);
  assert.equal(dms.length, 1);

  // Once they have read it, the next request is news again.
  await N.markRead(owner, 'all');
  await R.pingStaff(clanId, a.id);
  assert.equal((await unread()).length, 2);
  assert.equal(dms.length, 2);
});
