// Anvil Reel's Live and Clips tabs against a real database (lib/reelBrowse browseLive, lib/clipFeed
// browseClips, /api/reel/live, /api/reel/clips, /api/reel/me/live): only what may be listed, a search
// that reads streamers' and owners' names and titles and nothing else, the Live tab's "doing what" held
// to the stream's delay, and sign-in only where the scope needs it.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/reel-browse-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('reel-browse');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let rb: typeof import('../src/lib/reelBrowse.ts');
let feed: typeof import('../src/lib/clipFeed.ts');
let auth: typeof import('../src/lib/auth.ts');
let n = 0;
const now = Date.now();

async function person(name?: string) {
  n += 1;
  const rsn = name ?? `Streamer${n}`;
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [user] = await db.insert(s.users).values({ displayName: rsn, playerId: pl.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id, rsn };
}

async function stream(who: { userId: number; accountId: number }, o: { visibility?: string; clanId?: number | null; delayMs?: number; ended?: boolean; trail?: unknown; startedAgo?: number } = {}) {
  n += 1;
  const started = new Date(now - (o.startedAgo ?? 60_000));
  const [row] = await db
    .insert(s.replayStreams)
    .values({
      key: `k${String(n).padStart(21, '0')}`,
      userId: who.userId,
      accountId: who.accountId,
      clanId: o.clanId ?? null,
      clientKey: started.getTime() + n,
      visibility: o.visibility ?? 'public',
      delayMs: o.delayMs ?? 0,
      startedAt: started,
      endedAt: o.ended ? new Date(now) : null,
      firstMs: started.getTime(),
      lastMs: now,
      lastSeenAt: new Date(now),
      activityTrail: o.trail ?? null,
    })
    .returning();
  return row;
}

const names = (items: { name: string }[]) => items.map((i) => i.name).sort();
const live = (scope: 'everyone' | 'clan', clanIds: number[] = [], q = '') => rb.browseLive({ scope, clanIds, q, cursor: null, limit: 30 }, now);

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  rb = await import('../src/lib/reelBrowse.ts');
  feed = await import('../src/lib/clipFeed.ts');
  auth = await import('../src/lib/auth.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('Live: public streams for everyone; never a link stream, a clan stream outside its clan, a banned streamer or one that ended', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'livers', name: 'Livers' }).returning();
  const pub = await person('Pubby');
  const link = await person('Linky');
  const clanner = await person('Clanny');
  const banned = await person('Banny');
  const done = await person('Donny');
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: clanner.accountId, kind: 'member', source: 'test' });
  await stream(pub);
  await stream(link, { visibility: 'link' });
  await stream(clanner, { visibility: 'clan', clanId: clan.id });
  await stream(banned);
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, banned.playerId));
  await stream(done, { ended: true });

  const everyone = await live('everyone');
  assert.ok(names(everyone.items).includes('Pubby'));
  for (const no of ['Linky', 'Clanny', 'Banny', 'Donny']) assert.ok(!names(everyone.items).includes(no), no);

  assert.deepEqual(names((await live('clan', [clan.id])).items), ['Clanny'], 'the clan stream, to its own clan only');
  assert.deepEqual((await live('clan', [])).items, [], 'no clan, nothing');
  // A streamer who has left the clan drops off its list.
  await db.update(s.clanMemberships).set({ leftAt: new Date().toISOString() }).where(eq(s.clanMemberships.accountId, clanner.accountId));
  assert.deepEqual((await live('clan', [clan.id])).items, []);
});

test('Live: following lists only followed streamers, by the same listing rules', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'followers', name: 'Followers' }).returning();
  const fan = await person('Fan Fiona');
  const pub = await person('Followed Pub');
  const link = await person('Followed Link');
  const clanner = await person('Followed Clan');
  const other = await person('Not Followed');
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: clanner.accountId, kind: 'member', source: 'test' });
  await stream(pub);
  await stream(link, { visibility: 'link' });
  await stream(clanner, { visibility: 'clan', clanId: clan.id });
  await stream(other);
  for (const who of [pub, link, clanner]) await db.insert(s.liveFollows).values({ followerId: fan.userId, streamerId: who.userId });
  const follow = await import('../src/lib/liveFollow.ts');
  const ids = await follow.followedStreamerIds(fan.userId);
  const page = (clanIds: number[]) => rb.browseLive({ scope: 'following', clanIds, q: '', cursor: null, limit: 30, followIds: ids }, now);
  assert.deepEqual(names((await page([])).items), ['Followed Pub'], 'never a link stream, nor a clan stream outside the clan');
  assert.deepEqual(names((await page([clan.id])).items), ['Followed Clan', 'Followed Pub'], 'a clan stream once in its clan');
  assert.deepEqual((await rb.browseLive({ scope: 'following', clanIds: [], q: '', cursor: null, limit: 30, followIds: [] }, now)).items, [], 'following nobody, nothing');
  // Banned: off the list.
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, pub.playerId));
  assert.deepEqual(names((await page([clan.id])).items), ['Followed Clan']);
});

test('Live: a search reads the streamer’s name only', async () => {
  await stream(await person('Searchable Sam'));
  assert.deepEqual(names((await live('everyone', [], 'searchable')).items), ['Searchable Sam']);
  assert.deepEqual((await live('everyone', [], '%')).items.filter((i) => i.name === 'Searchable Sam'), [], 'LIKE characters are literal');
});

test('Live: "doing what" never runs ahead of the stream’s delay, and says nothing while hidden', async () => {
  const delayed = await person('Delayed Dan');
  // Lumbridge two minutes ago, Edgeville ten seconds ago; a minute's delay: viewers are still in Lumbridge.
  await stream(delayed, { delayMs: 60_000, trail: [[12850, now - 120_000], [12342, now - 10_000]] });
  const fresh = await person('Fresh Fay');
  // Only a report newer than the delay: nothing may be said yet.
  await stream(fresh, { delayMs: 60_000, trail: [[12342, now - 10_000]] });
  const hidden = await person('Hidden Hal');
  await stream(hidden, { delayMs: 0, trail: [[12850, now - 30_000], [-1, now - 5_000]] });
  const none = await person('Plain Pat');
  await stream(none, { delayMs: 0, trail: [[12342, now - 5_000]] });
  const by = new Map((await live('everyone')).items.map((i) => [i.name, i.activity]));
  assert.equal(by.get('Delayed Dan'), 'Lumbridge');
  assert.equal(by.get('Fresh Fay'), null);
  assert.equal(by.get('Hidden Hal'), null, 'Be right back: nothing');
  assert.equal(by.get('Plain Pat'), 'Edgeville', 'no delay: as reported');
});

test('Live: pages follow the cursor without skipping or repeating', async () => {
  const seen = new Set<string>();
  let cursor: { ms: number; id: number } | null = null;
  for (let i = 0; i < 20; i++) {
    const page: Awaited<ReturnType<typeof rb.browseLive>> = await rb.browseLive({ scope: 'everyone', clanIds: [], q: '', cursor, limit: 2 }, now);
    for (const it of page.items) {
      assert.ok(!seen.has(it.key), 'no repeats');
      seen.add(it.key);
    }
    if (!page.next) break;
    const [ms, id] = page.next.split('.').map(Number);
    cursor = { ms, id };
  }
  assert.equal(seen.size, (await live('everyone')).items.length);
});

async function clip(who: { userId: number; accountId: number }, clanId: number, o: { title?: string; caption?: string; visibility?: string | null; hidden?: boolean; ago?: number } = {}) {
  const [row] = await db
    .insert(s.clips)
    .values({
      userId: who.userId,
      accountId: who.accountId,
      clanId,
      moments: [{ key: `m${n++}`, kind: 'drop', text: o.caption ?? 'a drop', at: new Date(now).toISOString() }],
      saveAt: new Date(now - (o.ago ?? 1000)),
      status: 'posted',
      destKind: 'clan',
      messageId: `msg${n}`,
      title: o.title ?? null,
      visibility: o.visibility ?? null,
      hiddenAt: o.hidden ? new Date() : null,
    })
    .returning();
  return row;
}

test('Clips: explore is public clips only; a search reads owners’ names and titles, never captions', async () => {
  const [open] = await db.insert(s.clans).values({ slug: 'open-clips', name: 'Open' }).returning();
  const [closed] = await db.insert(s.clans).values({ slug: 'closed-clips', name: 'Closed', visibility: 'members' }).returning();
  const owner = await person('Clipper Cole');
  const shown = await clip(owner, open.id, { title: 'Tbow at last', caption: 'Zezima watched it' });
  const members = await clip(owner, closed.id, { title: 'Members only' });
  const linkOnly = await clip(owner, open.id, { title: 'Link only', visibility: 'link' });
  const clanOnly = await clip(owner, open.id, { title: 'Clan stream clip', visibility: 'clan' });
  const hidden = await clip(owner, open.id, { title: 'Hid it', hidden: true });

  const explore = await feed.browseClips('explore', null, { q: '', like: '%%', before: null, limit: 30 });
  const ids = explore.items.map((c) => c.id);
  assert.ok(ids.includes(shown.id));
  for (const no of [members, linkOnly, clanOnly, hidden]) assert.ok(!ids.includes(no.id), no.title!);
  const one = explore.items.find((c) => c.id === shown.id)!;
  assert.equal(one.title, 'Tbow at last');
  assert.equal(one.who, 'Clipper Cole');
  assert.equal(one.url, `/replay/${shown.id}`);

  const q = async (text: string) => (await feed.browseClips('explore', null, { q: text, like: `%${text}%`, before: null, limit: 30 })).items.map((c) => c.id);
  assert.deepEqual(await q('tbow'), [shown.id], 'by title');
  assert.ok((await q('clipper')).includes(shown.id), 'by owner name');
  assert.deepEqual(await q('zezima'), [], 'a name in a caption is not searched');

  // Signed in to that members-only clan, the clan scope shows its clip; mine shows the owner's own.
  const clan = await feed.browseClips('clan', { userId: owner.userId, playerId: owner.playerId, clanIds: [closed.id] }, { q: '', like: '%%', before: null, limit: 30 });
  await db.insert(s.clanMemberships).values({ clanId: closed.id, accountId: owner.accountId, kind: 'member', source: 'test' });
  const clanSeated = await feed.browseClips('clan', { userId: owner.userId, playerId: owner.playerId, clanIds: [closed.id] }, { q: '', like: '%%', before: null, limit: 30 });
  assert.ok(clanSeated.items.some((c) => c.id === members.id), 'a seat opens the members-only clan');
  assert.ok(clan.items.every((c) => c.id !== shown.id), 'clan scope stays in that clan');
  const mine = await feed.browseClips('mine', { userId: owner.userId, playerId: owner.playerId, clanIds: [] }, { q: '', like: '%%', before: null, limit: 30 });
  assert.ok(mine.items.some((c) => c.id === shown.id));
  const stranger = await person();
  const theirs = await feed.browseClips('mine', { userId: stranger.userId, playerId: stranger.playerId, clanIds: [] }, { q: '', like: '%%', before: null, limit: 30 });
  assert.deepEqual(theirs.items, [], 'mine is only ever your own');
});

const reelReq = (path: string, token?: string) => new Request(`https://anvilosrs.com${path}`, { headers: { 'x-forwarded-for': `10.9.${n++ % 250}.1`, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });

test('routes: every scope needs a Reel token, signed out is 401 (an Anvil token is not one)', async () => {
  const liveRoute = await import('../src/app/api/reel/live/route.ts');
  const clipsRoute = await import('../src/app/api/reel/clips/route.ts');
  const meRoute = await import('../src/app/api/reel/me/live/route.ts');
  assert.equal((await liveRoute.GET(reelReq('/api/reel/live'))).status, 401);
  assert.equal((await liveRoute.GET(reelReq('/api/reel/live?scope=clan'))).status, 401);
  assert.equal((await liveRoute.GET(reelReq('/api/reel/live?scope=following'))).status, 401);
  assert.equal((await liveRoute.GET(reelReq('/api/reel/live?scope=nope'))).status, 400);
  assert.equal((await clipsRoute.GET(reelReq('/api/reel/clips?scope=explore'))).status, 401);
  assert.equal((await clipsRoute.GET(reelReq('/api/reel/clips?scope=mine'))).status, 401);

  const who = await person('Me Live');
  const st = await stream(who, { visibility: 'link' });
  const reel = await auth.mintDeviceToken(who.userId, 'reel');
  const anvil = await auth.mintDeviceToken(who.userId);
  assert.equal((await clipsRoute.GET(reelReq('/api/reel/clips?scope=mine', anvil))).status, 401, 'an Anvil token cannot pose as Reel');
  assert.equal((await clipsRoute.GET(reelReq('/api/reel/clips?scope=mine', reel))).status, 200);
  assert.equal((await clipsRoute.GET(reelReq('/api/reel/clips?scope=explore', reel))).status, 200);
  assert.equal((await liveRoute.GET(reelReq('/api/reel/live', reel))).status, 200);
  assert.equal((await liveRoute.GET(reelReq('/api/reel/live?scope=following', reel))).status, 200);
  const me = await meRoute.GET(reelReq('/api/reel/me/live', reel));
  assert.equal(me.status, 200);
  const body = (await me.json()) as { live: { key: string; url: string } | null };
  assert.equal(body.live?.key, st.key, 'their own stream, even a link one');
  assert.equal(body.live?.url, `/live/${st.key}`);
  assert.equal((await meRoute.GET(reelReq('/api/reel/me/live'))).status, 401);
});

async function replayClip(
  who: { userId: number; accountId: number },
  o: { status?: string; clanId?: number | null; title?: string; caption?: string; ago?: number; uploaded?: boolean; removed?: boolean; visibility?: string | null; code?: string; hidden?: boolean; posted?: boolean } = {},
) {
  n += 1;
  const [row] = await db
    .insert(s.clips)
    .values({
      userId: who.userId,
      accountId: who.accountId,
      clanId: o.clanId ?? null,
      moments: [{ key: `r${n}`, kind: 'death', text: o.caption ?? 'died', at: new Date(now).toISOString() }],
      saveAt: new Date(now - (o.ago ?? 1000)),
      status: o.posted ? 'posted' : (o.status ?? 'replay'),
      destKind: o.posted ? 'clan' : null,
      messageId: o.posted ? `rmsg${n}` : null,
      title: o.title ?? null,
      visibility: o.visibility ?? null,
      shareCode: o.code ?? null,
      removedAt: o.removed ? new Date() : null,
      hiddenAt: o.hidden ? new Date() : null,
    })
    .returning();
  await db.insert(s.clipReplays).values({ clipId: row.id, tokenHash: `rt${n}-${row.id}`, ticks: 50, uploadedAt: o.uploaded === false ? null : new Date() });
  return row;
}

const reelClips = async (scope: 'mine' | 'clan' | 'explore', v: { userId: number; playerId: number }, o: { clanIds?: number[]; q?: string; before?: { ms: number; id: number } | null; limit?: number } = {}) => {
  const lib = await import('../src/lib/reelClips.ts');
  const q = o.q ?? '';
  return lib.browseReelClips(scope, { userId: v.userId, playerId: v.playerId, accountId: null, clanIds: o.clanIds ?? [] }, { q, like: `%${q}%`, before: o.before ?? null, limit: o.limit ?? 30 });
};

test('Clips mine: your own replay clips, shared or not (what /replays lists), beside your posted clips', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'replay-mine', name: 'Replay Mine' }).returning();
  const me = await person('Replay Rae');
  const death = await replayClip(me, { clanId: clan.id, caption: 'died to Verzik Vitur', ago: 3000 });
  const local = await replayClip(me, { status: 'local', clanId: clan.id, caption: 'died to poison (Great Olm)', ago: 4000 });
  const cut = await replayClip(me, { status: 'session', title: 'Session, 1:18:49 to 1:19:19', ago: 5000 });
  const posted = await clip(me, clan.id, { title: 'Posted one', ago: 2000 });
  const notUp = await replayClip(me, { uploaded: false, ago: 1500 });
  const gone = await replayClip(me, { removed: true, ago: 1600 });
  const other = await person('Someone Else');
  const theirs = await replayClip(other, { caption: 'died to Zuk' });

  const page = await reelClips('mine', me);
  assert.deepEqual(page.items.map((c) => c.id), [posted.id, death.id, local.id, cut.id], 'newest first, one list');
  const by = new Map(page.items.map((c) => [c.id, c]));
  assert.equal(by.get(death.id)!.title, 'died to Verzik Vitur');
  assert.equal(by.get(cut.id)!.title, 'Session, 1:18:49 to 1:19:19');
  assert.equal(by.get(death.id)!.url, `/replay/${death.id}`);
  assert.equal(by.get(death.id)!.kind, 'replay');
  assert.equal(by.get(death.id)!.seconds, 30);
  for (const no of [notUp, gone, theirs]) assert.ok(!by.has(no.id), 'never one without a replay, a removed one or someone else’s');

  // Search: titles and what your own clips are named by.
  assert.deepEqual((await reelClips('mine', me, { q: 'verzik' })).items.map((c) => c.id), [death.id]);
  assert.deepEqual((await reelClips('mine', me, { q: '1:18:49' })).items.map((c) => c.id), [cut.id]);
  assert.deepEqual((await reelClips('mine', me, { q: 'zuk' })).items, [], 'never another’s');

  // Unshared replay clips stay out of everyone else's scopes.
  const outsider = await person('Out Sider');
  assert.ok((await reelClips('explore', outsider)).items.every((c) => ![death.id, local.id, cut.id].includes(c.id)));
  assert.ok((await reelClips('clan', outsider, { clanIds: [clan.id] })).items.every((c) => ![death.id, local.id, cut.id].includes(c.id)));

  // Pages of one across both sources: every clip once.
  const seen: number[] = [];
  let before: { ms: number; id: number } | null = null;
  for (let i = 0; i < 10; i++) {
    const p: Awaited<ReturnType<typeof reelClips>> = await reelClips('mine', me, { before, limit: 1 });
    seen.push(...p.items.map((c) => c.id));
    if (!p.next) break;
    const [ms, id] = p.next.split('.').map(Number);
    before = { ms, id };
  }
  assert.deepEqual(seen, [posted.id, death.id, local.id, cut.id]);
});

test('Clips clan and explore: stream clips by their own sharing, never a link, clan-outside or hidden one', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'replay-clan', name: 'Replay Clan' }).returning();
  const streamerP = await person('Stream Stu');
  const pub = await replayClip(streamerP, { status: 'live', clanId: clan.id, visibility: 'public', code: 'abcdef', caption: 'Tombs' });
  const clanOnly = await replayClip(streamerP, { status: 'live', clanId: clan.id, visibility: 'clan', code: 'abcdefghjkmnpqrs' });
  const link = await replayClip(streamerP, { status: 'live', clanId: clan.id, visibility: 'link', code: 'bcdefghjkmnpqrst' });
  const hid = await replayClip(streamerP, { status: 'live', clanId: clan.id, visibility: 'public', code: 'bcdefg', hidden: true });
  const viewerP = await person('Watch Wes');

  const explore = (await reelClips('explore', viewerP)).items;
  const ex = explore.find((c) => c.id === pub.id);
  assert.ok(ex, 'a public stream clip');
  assert.equal(ex.url, '/clip/stream-stu/abcdef');
  for (const no of [clanOnly, link, hid]) assert.ok(!explore.some((c) => c.id === no.id));

  const inClan = (await reelClips('clan', viewerP, { clanIds: [clan.id] })).items.map((c) => c.id);
  assert.ok(inClan.includes(pub.id) && inClan.includes(clanOnly.id), 'shared with the clan: to its members');
  assert.ok(!inClan.includes(link.id) && !inClan.includes(hid.id));
  assert.deepEqual((await reelClips('clan', viewerP, { clanIds: [] })).items, [], 'no clan, nothing');

  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, streamerP.playerId));
  assert.ok(!(await reelClips('explore', viewerP)).items.some((c) => c.id === pub.id), 'a banned streamer’s clips leave the list');
  // Their own list still has them.
  assert.ok((await reelClips('mine', streamerP)).items.some((c) => c.id === clanOnly.id));
});

test('route: Reel’s Clips tab, mine, lists your replay clips', async () => {
  const clipsRoute = await import('../src/app/api/reel/clips/route.ts');
  const who = await person('Route Rita');
  const c1 = await replayClip(who, { status: 'session', title: 'Session, 0:10 to 0:40' });
  const reel = await auth.mintDeviceToken(who.userId, 'reel');
  const res = await clipsRoute.GET(reelReq('/api/reel/clips?scope=mine', reel));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { items: { id: number; url: string }[] };
  assert.deepEqual(body.items.map((i) => i.id), [c1.id]);
  assert.equal(body.items[0].url, `/replay/${c1.id}`);
});

test('thumb gate: your own clip, or a stream clip you may watch; never another’s private one', async () => {
  const lib = await import('../src/lib/reelClips.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'thumb-clan', name: 'Thumbs' }).returning();
  const owner = await person('Thumb Tom');
  const other = await person('Thumb Tess');
  const own = await replayClip(owner, { status: 'local' });
  const clanClip = await replayClip(owner, { status: 'live', clanId: clan.id, visibility: 'clan', code: 'cdefghjkmnpqrstu' });
  const pubClip = await replayClip(owner, { status: 'live', clanId: clan.id, visibility: 'public', code: 'cdefgh' });
  for (const c of [own, clanClip, pubClip]) await db.update(s.clips).set({ posterKey: `p/${c.id}.jpg` }).where(eq(s.clips.id, c.id));
  const v = (who: { userId: number; playerId: number }, clanIds: number[] = []) => ({ userId: who.userId, playerId: who.playerId, accountId: null, clanIds });
  assert.equal(await lib.reelOwnPosterKey(own.id, v(owner)), `p/${own.id}.jpg`);
  assert.equal(await lib.reelOwnPosterKey(own.id, v(other)), null);
  assert.equal(await lib.reelOwnPosterKey(pubClip.id, v(other)), `p/${pubClip.id}.jpg`);
  assert.equal(await lib.reelOwnPosterKey(clanClip.id, v(other)), null);
  assert.equal(await lib.reelOwnPosterKey(clanClip.id, v(other, [clan.id])), `p/${clanClip.id}.jpg`);
});
