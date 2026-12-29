// A webhook deleted in Discord: the plugin is told to let the post go (a 5xx makes it resend for a
// day), and the clan's dashboard learns which channel broke. Discord being down stays retryable.
//
// Run: npx tsx --test tests/dead-webhooks-db.test.ts

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('dead-webhooks');
let l: Awaited<ReturnType<typeof loadDb>>;
let POST: typeof import('../src/app/api/plugin/notify/route.ts')['POST'];
let dead: typeof import('../src/lib/deadWebhooks.ts');
let clanId: number;
let userId: number;
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/first-token';
const OTHER = 'https://discord.com/api/webhooks/223456789012345678/second-token';
const realFetch = globalThis.fetch;
let answers: Record<string, () => Response> = {};

const gone = () => Response.json({ message: 'Unknown Webhook', code: 10015 }, { status: 404 });
const down = () => new Response('upstream', { status: 503 });
const fine = () => Response.json({ id: '1' });

before(async () => {
  await resetDatabase(DB);
  l = await loadDb();
  const { db, schema: s } = l;
  [{ id: clanId }] = await db.insert(s.hosts).values({ slug: 'home', name: 'Home' }).returning({ id: s.hosts.id });
  const [p] = await db.insert(s.players).values({ displayName: 'Realme' }).returning({ id: s.players.id });
  await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Realme', rsnNormalized: 'realme' });
  [{ id: userId }] = await db
    .insert(s.users)
    .values({ displayName: 'Realme', discordId: 'd-dead', pluginTokenHash: tokenHash('tok-dead'), playerId: p.id })
    .returning({ id: s.users.id });
  ({ POST } = await import('../src/app/api/plugin/notify/route.ts'));
  dead = await import('../src/lib/deadWebhooks.ts');
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const hit = Object.keys(answers).find((u) => String(url).startsWith(u));
    return hit ? answers[hit]() : realFetch(url as string, init);
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  await l.pool.end();
  await dropDatabase(DB);
});

beforeEach(async () => {
  await l.db.delete(l.schema.userWebhooks);
  await l.db.delete(l.schema.rateLimits);
});

let n = 0;
async function drop(hooks: Record<string, () => Response>) {
  answers = hooks;
  await l.db.insert(l.schema.userWebhooks).values(Object.keys(hooks).map((url) => ({ userId, url, kinds: JSON.stringify(['rareDrops']) })));
  // A different item each time: the same one twice in two minutes is a duplicate and isn't sent.
  const res = await callRoute(POST as never, {
    slug: 'home',
    headers: { Authorization: 'Bearer tok-dead', 'X-RSN': 'Realme' },
    body: { channel: 'rareDrops', kind: 'drop', facts: { items: [{ name: `Test item ${n++}`, qty: 1, value: 1_000_000_000 }], source: 'Zulrah' } },
  });
  return { status: res.status, ok: res.json.ok };
}

test('every destination deleted: the plugin is told no, and not to retry', async () => {
  const r = await drop({ [HOOK]: gone });
  assert.deepEqual([r.status, r.ok], [200, false]);
});

test('Discord down stays retryable, alone or beside a deleted webhook', async () => {
  assert.equal((await drop({ [HOOK]: down })).status, 502);
  await l.db.delete(l.schema.userWebhooks);
  assert.equal((await drop({ [HOOK]: gone, [OTHER]: down })).status, 502);
});

test('one working destination is a success', async () => {
  const r = await drop({ [HOOK]: gone, [OTHER]: fine });
  assert.deepEqual([r.status, r.ok], [200, true]);
});

test('the clan sees the broken channel until its webhook is replaced', async () => {
  const { setSetting } = await import('../src/lib/settings.ts');
  await setSetting(clanId, 'webhook_rare_drops', HOOK);
  await setSetting(clanId, 'discord_webhook_url', OTHER);
  assert.deepEqual(await dead.clanDeadWebhookChannels(clanId), []);
  await drop({ [HOOK]: gone });
  const named = await dead.clanDeadWebhookChannels(clanId);
  assert.equal(named.length, 1);
  assert.doesNotMatch(named[0], /webhook_/, 'named as the settings page names it');
  // Same webhook id, new token: a different webhook as far as posting goes.
  await setSetting(clanId, 'webhook_rare_drops', HOOK.replace('first-token', 'new-token'));
  assert.deepEqual(await dead.clanDeadWebhookChannels(clanId), []);
});

test('a 404 that is not Discord saying the webhook is gone flags nothing', async () => {
  assert.equal(await dead.saysWebhookGone(new Response('<html>', { status: 404 })), false);
  assert.equal(await dead.saysWebhookGone(gone()), true);
  assert.equal(await dead.saysWebhookGone(Response.json({ code: 50027 }, { status: 401 })), true);
});

test('one process per build writes the slash commands at boot', async () => {
  const { syncCommandsAtBoot } = await import('../src/lib/discordCommandSync.ts');
  delete process.env.DISCORD_BOT_TOKEN;
  delete process.env.ANVIL_SHARED_BOT_TOKEN;
  delete process.env.DISCORD_COMMAND_SYNC;
  const all = await Promise.all(Array.from({ length: 4 }, () => syncCommandsAtBoot('build-a')));
  assert.equal(all.filter((r) => r.reason === 'no-bot-token').length, 1, 'one went on to register');
  assert.equal(all.filter((r) => r.reason === 'another-process').length, 3);
  assert.equal((await syncCommandsAtBoot('build-b')).reason, 'no-bot-token', 'a new build registers again');
});
