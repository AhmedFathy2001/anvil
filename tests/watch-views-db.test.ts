// View counting and Watch's trending clips against a real database (lib/contentViews, /api/views,
// lib/watchBrowse): a view counts once per viewer per item per day (signed in by user, signed out by a
// daily hash), never the owner's own, never a bot or a quick bounce, never without a ticket the server
// signed. Trending lists only clips this viewer may see listed: a public stream's clips to anyone, a clan
// stream's to people inside that clan, never a link-only clip or one kept on a profile, however viewed.
//
// Run: npx tsx --test --test-concurrency=1 tests/watch-views-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { codeLengthFor, shareCodeFrom } from '../src/lib/liveViewerRules.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('watch-views-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let cv: typeof import('../src/lib/contentViews.ts');
let wb: typeof import('../src/lib/watchBrowse.ts');
let auth: typeof import('../src/lib/auth.ts');

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

let n = 0;
async function person() {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `W${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Wat${n}`, playerId: pl.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Wrsn${n}`, rsnNormalized: `wrsn${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

/** A clip cut from a stream, shared as `visibility`, with its scene replay in. */
async function streamClip(who: { userId: number; accountId: number }, visibility: 'public' | 'clan' | 'link', clanId: number | null, extra: Partial<typeof s.clips.$inferInsert> = {}) {
  const len = codeLengthFor(visibility);
  const [c] = await db
    .insert(s.clips)
    .values({
      userId: who.userId,
      accountId: who.accountId,
      clanId,
      moments: [{ key: `live:${n}:${Math.random()}`, kind: 'manual', text: 'Live, 1:00', at: Date.now(), eventId: null }],
      saveAt: new Date(),
      status: 'live',
      shareCode: shareCodeFrom(randomBytes(len), len),
      visibility,
      ...extra,
    })
    .returning();
  await db.insert(s.clipReplays).values({ clipId: c.id, tokenHash: randomBytes(16).toString('hex'), data: Buffer.from('x'), bytes: 1, ticks: 50, uploadedAt: new Date() });
  return c.id;
}

async function postView(body: unknown, opts: { userId?: number | null; ip?: string; ua?: string | null } = {}): Promise<number> {
  const { POST } = await import('../src/app/api/views/route.ts');
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const headers = new Headers({ 'x-forwarded-for': opts.ip ?? '10.0.2.1', 'content-type': 'application/json' });
  if (opts.ua !== null) headers.set('user-agent', opts.ua ?? CHROME);
  if (opts.userId != null) headers.set('cookie', `admin_session=${auth.signUserToken(opts.userId, `u${opts.userId}`, 'member')}`);
  const req = new Request('https://example.test/api/views', { method: 'POST', body: JSON.stringify(body), headers });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const res = await workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, () => POST(req)));
  return res.status;
}

const rowsOf = (kind: 'clip' | 'recording' | 'live', id: number) => db.select().from(s.contentViews).where(and(eq(s.contentViews.kind, kind), eq(s.contentViews.itemId, id)));

let clanId = 0;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  cv = await import('../src/lib/contentViews.ts');
  wb = await import('../src/lib/watchBrowse.ts');
  auth = await import('../src/lib/auth.ts');
  const [c] = await db.insert(s.clans).values({ slug: 'watchclan', name: 'Watch Clan', kind: 'clan', plan: 'free' }).returning();
  clanId = c.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('POST /api/views: once per viewer per day, never the owner, a bot, a bounce or a forged ticket', async () => {
  const owner = await person();
  const fan = await person();
  const id = await streamClip(owner, 'public', null);
  const t = cv.viewTicket('clip', id, owner.userId);
  const watched = { t, ms: 8_000 };

  assert.equal(await postView(watched, { userId: fan.userId }), 204);
  await postView(watched, { userId: fan.userId, ip: '10.0.2.2' });
  assert.equal((await rowsOf('clip', id)).length, 1, 'the same person twice in a day is one view');
  assert.equal((await rowsOf('clip', id))[0].viewer, `u${fan.userId}`);

  await postView(watched, { ip: '10.0.3.1' });
  await postView(watched, { ip: '10.0.3.1' });
  await postView(watched, { ip: '10.0.5.1' });
  const anon = (await rowsOf('clip', id)).filter((r) => r.viewer.startsWith('a'));
  assert.equal(anon.length, 2, 'two networks, two views; one network twice, one');
  assert.ok(anon.every((r) => !r.viewer.includes('10.0.3')), 'no address is stored');

  await postView(watched, { userId: owner.userId, ip: '10.0.4.1' });
  await postView(watched, { ip: '10.0.4.2', ua: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' });
  await postView(watched, { ip: '10.0.4.3', ua: null });
  await postView({ t, ms: 1_500 }, { ip: '10.0.4.4' });
  await postView({ t: t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), ms: 8_000 }, { ip: '10.0.4.5' });
  await postView({ t: cv.viewTicket('clip', id, owner.userId, Date.now() - 13 * 60 * 60_000), ms: 8_000 }, { ip: '10.0.4.6' });
  assert.equal((await rowsOf('clip', id)).length, 3, 'owner, bot, no browser, bounce, forged and stale tickets add nothing');
  assert.equal(await cv.viewTotal('clip', id), 3);
});

test('one network rotating its browser name counts once; people signed in behind it each count', async () => {
  const owner = await person();
  const id = await streamClip(owner, 'public', null);
  const watched = { t: cv.viewTicket('clip', id, owner.userId), ms: 8_000 };
  for (let i = 0; i < 6; i++) {
    await postView(watched, { ip: '10.0.7.1', ua: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${120 + i}.0 Safari/537.36` });
  }
  assert.equal((await rowsOf('clip', id)).length, 1, 'six browser names from one IP are one view');
  await postView(watched, { ip: '10.0.7.200', ua: CHROME });
  assert.equal((await rowsOf('clip', id)).length, 1, 'another address in the same /24 is the same network: still one view');
  const a = await person();
  const b = await person();
  await postView(watched, { userId: a.userId, ip: '10.0.7.1' });
  await postView(watched, { userId: b.userId, ip: '10.0.7.1' });
  assert.equal((await rowsOf('clip', id)).length, 3, 'two people signed in on the same network are two more');
  assert.equal(await cv.viewTotal('clip', id), 3);
});

test('views of each kind are kept apart, and totals match the rows', async () => {
  await cv.recordView('live', 501, 'u1');
  await cv.recordView('live', 501, 'u1');
  await cv.recordView('live', 501, 'u2');
  await cv.recordView('recording', 501, 'u1');
  assert.equal(await cv.viewTotal('live', 501), 2);
  assert.equal(await cv.viewTotal('recording', 501), 1);
  // Yesterday's view of the same person is another day's view.
  assert.equal(await cv.recordView('live', 501, 'u1', Date.now() - 86_400_000), true);
  assert.equal(await cv.viewTotal('live', 501), 3);
});

test('trending lists only what the viewer may see listed, ranked by views', async () => {
  const streamer = await person();
  const pub = await streamClip(streamer, 'public', null);
  const pub2 = await streamClip(streamer, 'public', null);
  const clan = await streamClip(streamer, 'clan', clanId);
  const link = await streamClip(streamer, 'link', null);
  const hidden = await streamClip(streamer, 'public', null, { hiddenAt: new Date() });
  // A clip kept on the player's profile (PR #1157): its owner's alone, wherever its code points.
  const kept = await streamClip(streamer, 'public', null, { status: 'kept' });
  for (const [id, views] of [
    [link, 9],
    [hidden, 8],
    [kept, 7],
    [pub2, 3],
    [pub, 1],
    [clan, 5],
  ] as const) {
    for (let i = 0; i < views; i++) await cv.recordView('clip', id, `u${9000 + i}`);
  }

  const stranger = await wb.trendingClips({ userId: null, playerId: null, clanIds: [] }, async () => false);
  const strangerIds = stranger.today.map((c) => c.id);
  assert.ok(strangerIds.includes(pub) && strangerIds.includes(pub2));
  for (const no of [clan, link, hidden, kept]) assert.ok(!strangerIds.includes(no), `clip ${no} is not listed to a stranger`);
  assert.ok(strangerIds.indexOf(pub2) < strangerIds.indexOf(pub), 'more views today ranks first');
  assert.equal(stranger.today.find((c) => c.id === pub2)?.views, 3);

  const member = await person();
  const inside = await wb.trendingClips({ userId: member.userId, playerId: null, clanIds: [clanId] }, async (c) => c === clanId);
  const insideIds = inside.week.map((c) => c.id);
  assert.ok(insideIds.includes(clan), 'the clan stream’s clip is listed to someone inside the clan');
  assert.ok(insideIds.indexOf(clan) < insideIds.indexOf(pub2));
  for (const no of [link, hidden, kept]) assert.ok(!insideIds.includes(no), `clip ${no} is never listed`);
  const card = inside.week.find((c) => c.id === clan)!;
  assert.equal(card.media, 'replay');
  assert.equal(card.badge.label, 'Live');
  assert.equal(card.seconds, 30);
});
