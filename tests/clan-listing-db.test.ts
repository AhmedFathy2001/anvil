// A clan made only to be listed, against a real database: it is in the directory taking members, and
// a request to join reaches its owner although it has no Discord channel.
//
// Run: npm run test:clanlistingdb

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';

import { clanHeaders } from './helpers/clanHeader.ts';
import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-listing');
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.ANVIL_SHARED_BOT_TOKEN;
delete process.env.ANVIL_PLAN_TRIAL_DAYS;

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

// ── The free trial waits for the first roster sync ──────────────────────────────────────────────

async function listed(slug: string, name: string, userId: number) {
  const { createClan } = await import('../src/lib/clanCreate.ts');
  const { parseClanListing } = await import('../src/lib/clanListingStart.ts');
  const parsed = parseClanListing({ tagline: 'Hello.' });
  assert.ok(parsed.ok);
  const made = await createClan({ slug, name: '', inGameName: name, ownerUserId: userId, listing: parsed.listing });
  assert.ok(made.ok);
  return made.clanId;
}
const trialsOf = (id: number) => db.select().from(s.ownerTrials).where(eq(s.ownerTrials.clanId, id));

/** Someone signed in to the plugin, on a verified character. */
async function pluginUser(name: string, discordId: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const token = `tok-${discordId}`;
  const [u] = await db.insert(s.users).values({ displayName: name, discordId, playerId: p.id, pluginTokenHash: createHash('sha256').update(token).digest('hex') }).returning();
  const now = new Date().toISOString();
  await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase(), claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' });
  return { id: u.id, token };
}

async function sync(token: string, slug: string, clanName: string, names: string[]) {
  const { POST } = await import('../src/app/api/plugin/clan-sync/route.ts');
  return POST(
    new Request('https://example.test/api/plugin/clan-sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...clanHeaders(slug) },
      body: JSON.stringify({ clanName, members: names.map((rsn) => ({ rsn, rank: 'member' })) }),
    }),
  );
}

test('listing a clan starts no trial, and says one is waiting', async () => {
  const T = await import('../src/lib/planTrials.ts');
  assert.equal((await trialsOf(clanId)).length, 0);
  assert.equal(await T.trialWaitingForSync(clanId), 30);
});

test('a refused sync starts nothing; the first accepted one starts it, with its member cap, once', async () => {
  const T = await import('../src/lib/planTrials.ts');
  const { PLANS } = await import('../src/lib/plans.ts');
  const boss = await pluginUser('Boss Bea', '970000000000000021');
  const id = await listed('bigclan', 'Big Clan', boss.id);

  assert.equal((await sync(boss.token, 'bigclan', 'Big Clan', ['Somebody Else'])).status, 403);
  assert.equal((await trialsOf(id)).length, 0);

  const names = ['Boss Bea', ...Array.from({ length: PLANS.free.memberCap! + 5 }, (_, i) => `Mem ${i}`)];
  const res = await sync(boss.token, 'bigclan', 'Big Clan', names);
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const [t, ...more] = await trialsOf(id);
  assert.equal(more.length, 0);
  assert.equal(t.tier, 'gold');
  assert.ok(Math.abs(t.endsAt.getTime() - Date.now() - 30 * 86_400_000) < 60_000, 'thirty days from the sync');
  const seats = await db.select().from(s.clanMemberships).where(eq(s.clanMemberships.clanId, id));
  assert.equal(seats.length, names.length, 'nobody was left out by the free cap');
  assert.equal(await T.trialWaitingForSync(id), null);

  await sync(boss.token, 'bigclan', 'Big Clan', names);
  assert.equal((await trialsOf(id)).length, 1);
});

test('two syncs at once start one trial', async () => {
  const T = await import('../src/lib/planTrials.ts');
  const id = await listed('twice', 'Twice Clan', owner);
  const got = await Promise.all([T.startTrialAtFirstSync(id), T.startTrialAtFirstSync(id)]);
  assert.deepEqual(got.sort(), [false, true]);
  assert.equal((await trialsOf(id)).length, 1);
});

test('an owner who deleted a trialed clan gets none by listing, and is not promised one', async () => {
  const T = await import('../src/lib/planTrials.ts');
  const [u] = await db.insert(s.users).values({ displayName: 'Again', discordId: '970000000000000031' }).returning();
  await db.insert(s.clanAuditLog).values({ clanId: null, eventType: 'plan_trial_used', actorUserId: u.id, notes: 'owner' });
  const id = await listed('again', 'Again Clan', u.id);
  assert.equal(await T.trialWaitingForSync(id), null);
  assert.equal(await T.startTrialAtFirstSync(id), false);
});

test('an ordinary new clan still starts its trial at creation', async () => {
  const T = await import('../src/lib/planTrials.ts');
  const { createClan } = await import('../src/lib/clanCreate.ts');
  const made = await createClan({ slug: 'ordinary', name: 'Ordinary', inGameName: 'Ordinary', ownerUserId: owner });
  assert.ok(made.ok);
  assert.equal((await trialsOf(made.clanId)).length, 1);
  assert.equal(await T.startTrialAtFirstSync(made.clanId), false);
});
