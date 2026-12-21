// OBS clips against a real database (lib/clipStore clipsForPush): a retried push orders nothing
// again, the allowance counts only real clips, and a clanless player gets clips of their own.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/clips-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS, type ClipMoment, type ClipPrefs } from '../src/lib/clipRules.ts';

const DB = useTestDatabase('clips-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let store: typeof import('../src/lib/clipStore.ts');

const ON: ClipPrefs = { ...CLIP_DEFAULTS, on: true, obs: true, kinds: ['pet', 'drop', 'death'] };
let n = 0;

async function person(): Promise<{ userId: number; accountId: number }> {
  n += 1;
  const [user] = await db.insert(s.users).values({ displayName: `Clipper${n}` }).returning();
  const [pl] = await db.insert(s.players).values({ displayName: `Clipper${n}` }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Clipper${n}`, rsnNormalized: `clipper${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const moment = (key: string, at: number): ClipMoment => ({ key, kind: 'pet', text: `got ${key}`, at, eventId: null });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  store = await import('../src/lib/clipStore.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('clanless: a clip with nowhere to post gets an upload token when the site keeps clips', async () => {
  const was = process.env.S3_CLIPS_BUCKET;
  process.env.S3_CLIPS_BUCKET = 'clips-test';
  try {
    const who = await person();
    const now = Date.now();
    const first = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('k1', now - 1000)], now });
    assert.equal(first.clips.length, 1);
    assert.equal(typeof first.clips[0].token, 'string', 'kept on their profile: the video comes up');
    const [row] = await db.select().from(s.clips).where(eq(s.clips.userId, who.userId));
    assert.equal(row.status, 'pending');
  } finally {
    if (was == null) delete process.env.S3_CLIPS_BUCKET;
    else process.env.S3_CLIPS_BUCKET = was;
  }
});

test('clanless with no clip storage: a clip with nowhere to post is kept local; a retried push orders nothing again', async (t) => {
  const was = process.env.S3_CLIPS_BUCKET;
  const env = process.env as Record<string, string | undefined>;
  const node = env.NODE_ENV;
  delete process.env.S3_CLIPS_BUCKET;
  env.NODE_ENV = 'production';
  t.after(() => {
    if (was != null) process.env.S3_CLIPS_BUCKET = was;
    env.NODE_ENV = node;
  });
  const who = await person();
  const now = Date.now();
  const first = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('p1', now - 1000)], now });
  assert.equal(first.clips.length, 1);
  assert.equal(first.clips[0].key, 'p1');
  assert.equal(first.clips[0].token, null, 'no clan, no webhook: local');
  assert.equal(first.clips[0].label, 'got p1');
  assert.deepEqual(first.clipSkips, []);
  const [row] = await db.select().from(s.clips).where(eq(s.clips.userId, who.userId));
  assert.equal(row.clanId, null);
  assert.equal(row.status, 'local');

  // The same push again: the key is on a clip already.
  const again = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('p1', now - 1000)], now: now + 500 });
  assert.deepEqual(again, { clips: [], replays: [], clipSkips: [{ key: 'p1', why: 'joined' }] });
  assert.equal((await db.select().from(s.clips).where(eq(s.clips.userId, who.userId))).length, 1);
});

test('the allowance: five at once, then a reason and a wait; stale pending clips stop counting', async () => {
  const who = await person();
  const now = Date.now();
  // Four real clips just made, saved long ago so nothing folds into them.
  const longAgo = new Date(now - 5 * 60_000);
  for (let i = 0; i < 4; i++) {
    await db.insert(s.clips).values({ userId: who.userId, accountId: who.accountId, clanId: null, moments: [], saveAt: longAgo, status: 'posted' });
  }
  const fifth = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('b5', now - 1000)], now });
  assert.equal(fifth.clips.length, 1);
  // Too far from the fifth to fold into it: the burst is spent.
  const refused = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('b6', now - 40_000)], now });
  assert.deepEqual(refused.clips, []);
  assert.equal(refused.clipSkips.length, 1);
  assert.equal(refused.clipSkips[0].why, 'limit');
  const wait = refused.clipSkips[0].retryIn ?? 0;
  assert.ok(wait > 100 && wait <= 120, `retryIn ${wait}`);

  // The same five as pending uploads that never came, three minutes old: room again.
  const other = await person();
  const old = new Date(now - 3 * 60_000);
  for (let i = 0; i < 5; i++) {
    await db.insert(s.clips).values({ userId: other.userId, accountId: other.accountId, clanId: null, moments: [], saveAt: old, status: 'pending', createdAt: old, tokenHash: `t${i}` });
  }
  const fresh = await store.clipsForPush({ ...other, clanId: null, prefs: ON, candidates: [moment('ok', now - 1000)], now });
  assert.equal(fresh.clips.length, 1);
});

// ── Kept clips are public on the profile (lib/clipFeed, lib/clipFeedRules isKeptClip) ──────────────

test('a kept clip is public on its player\'s profile and via publicClipFor, unless hidden or removed', async () => {
  const feed = await import('../src/lib/clipFeed.ts');
  const owner = await person();
  const other = await person();
  const [clan] = await db.insert(s.clans).values({ slug: 'kept-pub', name: 'Kept Pub', visibility: 'members' }).returning();
  const base = { userId: owner.userId, accountId: owner.accountId, moments: [], status: 'kept' };
  const [noClan] = await db.insert(s.clips).values({ ...base, clanId: null, saveAt: new Date() }).returning();
  // A kept clip that has a clan id, in a members-only clan the viewer is outside of: still the player's.
  const [withClan] = await db.insert(s.clips).values({ ...base, clanId: clan.id, saveAt: new Date(Date.now() - 1000) }).returning();
  const [hiddenClip] = await db.insert(s.clips).values({ ...base, clanId: null, saveAt: new Date(Date.now() - 2000), hiddenAt: new Date() }).returning();
  const [removedClip] = await db.insert(s.clips).values({ ...base, clanId: null, saveAt: new Date(Date.now() - 3000), removedAt: new Date() }).returning();
  const [posted] = await db.insert(s.clips).values({ ...base, status: 'local', clanId: null, saveAt: new Date(Date.now() - 4000) }).returning();

  const stranger = { userId: other.userId, playerId: null };
  const mine = { userId: owner.userId, playerId: null };
  const ids = async (v: typeof stranger | null) => (await feed.profileClipIndex(owner.accountId, v)).clips.map((c) => c.id).sort();
  assert.deepEqual(await ids(stranger), [noClan.id, withClan.id].sort(), 'another viewer sees the two visible kept clips');
  assert.deepEqual(await ids(null), [noClan.id, withClan.id].sort(), 'signed out too');
  assert.deepEqual(await ids(mine), [noClan.id, withClan.id, hiddenClip.id].sort(), 'the owner also sees their hidden one');
  assert.equal((await feed.profileClipCount(owner.accountId, stranger)), 2);
  const page = await feed.profileClipPage(owner.accountId, stranger, { q: null, kind: null, before: null, sort: 'latest' });
  assert.deepEqual(page.clips.map((c) => c.id).sort(), [noClan.id, withClan.id].sort());
  assert.ok(page.clips.every((c) => !c.actions), 'a stranger is offered no actions');
  const ownPage = await feed.profileClipPage(owner.accountId, mine, { q: null, kind: null, before: null, sort: 'latest' });
  const own = ownPage.clips.find((c) => c.id === noClan.id)!;
  assert.equal(!!own.actions?.clanHide, false);
  assert.equal(own.actions?.hide, true);
  // A clan's narrowed view of its member shows the clan's clips only.
  assert.deepEqual((await feed.profileClipIndex(owner.accountId, stranger, { clanId: clan.id })).clips, []);

  assert.equal((await feed.publicClipFor(noClan.id, stranger))?.id, noClan.id);
  assert.equal((await feed.publicClipFor(noClan.id, null))?.id, noClan.id);
  assert.equal((await feed.publicClipFor(withClan.id, null))?.id, withClan.id);
  assert.equal(await feed.publicClipFor(hiddenClip.id, stranger), null, 'hidden: invisible to others');
  assert.equal(await feed.publicClipFor(hiddenClip.id, null), null);
  assert.equal((await feed.publicClipFor(hiddenClip.id, mine))?.id, hiddenClip.id, 'hidden: the owner still sees it');
  assert.equal(await feed.publicClipFor(removedClip.id, mine), null, 'removed: never');
  assert.equal(await feed.publicClipFor(removedClip.id, stranger), null);
  assert.equal(await feed.publicClipFor(posted.id, stranger), null, 'a non-kept, non-posted clip stays private');
});

test('a kept clip never appears in a clan feed, and clan staff cannot act on it', async () => {
  const feed = await import('../src/lib/clipFeed.ts');
  const rules = await import('../src/lib/clipFeedRules.ts');
  const owner = await person();
  const [clan] = await db.insert(s.clans).values({ slug: 'kept-feed', name: 'Kept Feed', visibility: 'public' }).returning();
  const [kept] = await db.insert(s.clips).values({ userId: owner.userId, accountId: owner.accountId, clanId: clan.id, moments: [], status: 'kept', saveAt: new Date() }).returning();
  const feedClips = await feed.clanFeedClips(clan.id, null, { before: null, from: null, hidden: { names: new Set(), ids: new Set() } as never });
  assert.deepEqual(feedClips.filter((c) => c.id === kept.id), []);
  const explore = await feed.browseClips('clan', { userId: owner.userId, playerId: null, clanIds: [clan.id] }, { q: '', like: '%', before: null, limit: 10 });
  assert.equal(explore.items.some((i) => i.id === kept.id), false, 'not on the clan scope either');
  assert.equal(rules.clanStaffMayAct(kept), false);
  // The owner can still act on it.
  assert.equal((await feed.clipForAction(kept.id))?.id, kept.id);
  const mineList = await feed.browseClips('mine', { userId: owner.userId, playerId: null, clanIds: [] }, { q: '', like: '%', before: null, limit: 10 });
  assert.equal(mineList.items.some((i) => i.id === kept.id), true);
});

test('a kept clip with a moment on a practice board is hidden from others, shown to its owner', async () => {
  const feed = await import('../src/lib/clipFeed.ts');
  const owner = await person();
  const other = await person();
  const [clan] = await db.insert(s.clans).values({ slug: 'kept-board', name: 'Kept Board' }).returning();
  const [ev] = await db.insert(s.events).values({ clanId: clan.id, name: 'Secret Board', boardSize: 25, practice: true }).returning();
  const moments = [{ key: 'b1', kind: 'pet', text: 'got b1', at: Date.now(), eventId: ev.id }];
  const [kept] = await db.insert(s.clips).values({ userId: owner.userId, accountId: owner.accountId, clanId: null, moments, status: 'kept', saveAt: new Date() }).returning();
  const stranger = { userId: other.userId, playerId: null };
  const mine = { userId: owner.userId, playerId: null };
  assert.equal(await feed.publicClipFor(kept.id, stranger), null);
  assert.equal(await feed.publicClipFor(kept.id, null), null);
  assert.equal((await feed.publicClipFor(kept.id, mine))?.id, kept.id);
  assert.equal((await feed.profileClipIndex(owner.accountId, stranger)).clips.length, 0);
  const own = (await feed.profileClipIndex(owner.accountId, mine)).clips;
  assert.equal(own.length, 1);
  assert.equal(own[0].board, null, 'a hidden board is never named');
});
