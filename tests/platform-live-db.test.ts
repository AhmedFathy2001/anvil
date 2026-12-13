// Live now's "Streaming" list (lib/platformLiveNow) against a real database, Twitch and Kick mocked at
// fetch: only a linked channel the person shows on their profile, of a public person who is not banned,
// and only while live. The name is their main character's; the card opens /live/<name>.
//
// Run: npx tsx --test --test-concurrency=1 tests/platform-live-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('platform-live');

process.env.TWITCH_CLIENT_ID = 'cid';
process.env.TWITCH_CLIENT_SECRET = 'csecret';
process.env.KICK_CLIENT_ID = 'kcid';
process.env.KICK_CLIENT_SECRET = 'kcsecret';

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let LIVE: typeof import('../src/lib/connectedLive.ts');
let P: typeof import('../src/lib/platformLiveNow.ts');

/** Twitch ids and Kick ids live right now. */
const liveTw = new Set<string>();
const liveKick = new Set<string>();
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

let n = 0;
async function person(name: string, opts: { publicly?: boolean; banned?: boolean; twitch?: string; kick?: string; hideTwitch?: boolean; alt?: string } = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: name, linkAccountsPublicly: opts.publicly ?? true, banned: opts.banned ?? false }).returning();
  await db.insert(s.accounts).values({ playerId: pl.id, rsn: name, rsnNormalized: name.toLowerCase(), isPrimary: 1 });
  if (opts.alt) await db.insert(s.accounts).values({ playerId: pl.id, rsn: opts.alt, rsnNormalized: opts.alt.toLowerCase(), isPrimary: 0 });
  const [u] = await db.insert(s.users).values({ playerId: pl.id, displayName: name, discordId: `99700000000000${String(n).padStart(4, '0')}` }).returning();
  if (opts.twitch) await db.insert(s.userTwitchLinks).values({ userId: u.id, twitchUserId: opts.twitch, twitchLogin: `${name.toLowerCase().replace(/\s/g, '')}_tv` });
  if (opts.kick) await db.insert(s.userKickLinks).values({ userId: u.id, kickUserId: opts.kick, kickUsername: `${name.toLowerCase().replace(/\s/g, '')}_k`, linkedAt: new Date().toISOString() });
  if (opts.hideTwitch) await db.insert(s.userConnectedPrefs).values({ userId: u.id, platform: 'twitch', showOnProfile: false, updatedAt: new Date().toISOString() });
  return u.id;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  LIVE = await import('../src/lib/connectedLive.ts');
  P = await import('../src/lib/platformLiveNow.ts');
  LIVE.setLiveFetchForTests(async (input) => {
    const u = new URL(typeof input === 'string' ? input : String((input as { url?: string }).url ?? input));
    if (u.hostname === 'id.twitch.tv' || u.hostname === 'id.kick.com') return reply({ access_token: 'app', expires_in: 3600 });
    if (u.hostname === 'api.twitch.tv') return reply({ data: u.searchParams.getAll('user_id').filter((id) => liveTw.has(id)).map((id) => ({ user_id: id, type: 'live' })) });
    if (u.hostname === 'api.kick.com') {
      const ids = u.searchParams.getAll('broadcaster_user_id');
      return reply({ data: ids.map((id) => ({ broadcaster_user_id: Number(id), slug: `slug${id}`, stream: { is_live: liveKick.has(id) } })) });
    }
    return new Response('{}', { status: 404 });
  });
});

after(async () => {
  LIVE.setLiveFetchForTests(null);
  await pool.end();
  await dropDatabase(DB);
});

test('only public, shown, live channels; one card a person, named for their main', async () => {
  await person('Iron Tavi', { twitch: '101', kick: '201', alt: 'Tavi Alt' });
  await person('Private Pete', { publicly: false, twitch: '102' });
  await person('Banned Bo', { banned: true, twitch: '103' });
  await person('Hidden Hal', { twitch: '104', hideTwitch: true });
  await person('Offline Olly', { twitch: '105' });
  for (const id of ['101', '102', '103', '104']) liveTw.add(id);
  liveKick.add('201');
  const cards = await P.platformLiveNow(1_000);
  assert.deepEqual(cards.map((c) => c.rsn), ['Iron Tavi'], JSON.stringify(cards));
  assert.equal(cards[0].path, '/live/iron-tavi');
  assert.deepEqual(cards[0].platforms.map((p) => p.platform), ['twitch', 'kick']);
  // Kept a minute: the same list without asking again.
  liveTw.clear();
  assert.equal((await P.platformLiveNow(30_000)).length, 1);
});
