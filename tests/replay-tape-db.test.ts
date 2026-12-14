// Recorded session tape in the private bucket (lib/replayTape, drizzle/0357), against a real database
// with an in-memory store: the upload writes the bucket first and the row names it; retries and
// refusals leave no stray object; every reader takes a chunk from the bucket or from the row's own
// `data` (rows from before the switch); the owner check comes before any read; deleting a session, the
// 90-day sweep, eviction and erasing the person delete the objects too.
//
// Needs the test database (tests/helpers/testDb.ts). Run: npm run test:replaytape-db

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { readTape, writeTape } from '../src/lib/tapeCodec.ts';

const DB = useTestDatabase('replay-tape');
// No game cache here: NPC and item names read as unknown, which the moments allow.
process.env.OSRS_CACHE_DIR = '/nonexistent-osrs-cache';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let rs: typeof import('../src/lib/replaySession.ts');
let tape: typeof import('../src/lib/replayTape.ts');
let rules: typeof import('../src/lib/replaySessionRules.ts');
let erasePerson: typeof import('../src/lib/erasePerson.ts')['erasePerson'];

/** The in-memory bucket, with a switch to make it fail and a record of what was asked of it. */
const objects = new Map<string, Buffer>();
const calls = { put: 0, get: 0, del: [] as string[] };
let failPut = false;
const memStore = {
  put: async (key: string, gz: Buffer) => {
    calls.put++;
    if (failPut) throw new Error('store down');
    objects.set(key, Buffer.from(gz));
  },
  get: async (key: string) => {
    calls.get++;
    return objects.get(key) ?? null;
  },
  del: async (keys: string[]) => {
    calls.del.push(...keys);
    for (const k of keys) objects.delete(k);
  },
};

const NOW = Date.now();
const actor = (key: string) => [key, -1, 0, 3200, 3200, -1, -1, -1, 30, 30];
/** One chunk, as the recorder sends it (a v2 tape, lib/reelTape): three ticks starting `at` ms after `start`. */
const chunk = (start: number, at: number, ui: Record<string, unknown> | null = null) =>
  writeTape({ v: 1, frames: [0, 600, 1200].map((d, i) => [start + at + d, 0, [actor('me')], [], [], i === 0 ? ui : null, 0]) });

let userId: number;
let accountId: number;
let otherUserId: number;

async function person(name: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, playerId: p.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
  return { userId: u.id, accountId: a.id };
}

const rowOf = async (sessionId: number, seq: number) =>
  (await db.select().from(s.replaySessionChunks).where(and(eq(s.replaySessionChunks.sessionId, sessionId), eq(s.replaySessionChunks.seq, seq))))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  rs = await import('../src/lib/replaySession.ts');
  tape = await import('../src/lib/replayTape.ts');
  rules = await import('../src/lib/replaySessionRules.ts');
  ({ erasePerson } = await import('../src/lib/erasePerson.ts'));
  tape.setTapeStoreForTests(memStore);
  ({ userId, accountId } = await person('Taper'));
  ({ userId: otherUserId } = await person('Nosy'));
});

beforeEach(() => {
  failPut = false;
  calls.put = 0;
  calls.get = 0;
  calls.del = [];
  tape.setTapeStoreForTests(memStore);
});

after(async () => {
  tape.setTapeStoreForTests(undefined);
  await pool.end();
  await dropDatabase(DB);
});

test('upload: the bucket first, then a row that names it and holds no bytes; a retry writes nothing', async () => {
  const start = NOW - 120_000;
  const gz = chunk(start, 0);
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
  assert.ok(r.ok && !r.dup);
  const key = rules.tapeKey(userId, start, 0);
  assert.deepEqual(objects.get(key), gz);
  const row = await rowOf(r.sessionId, 0);
  assert.equal(row.data, null);
  assert.equal(row.dataKey, key);
  assert.equal(row.bytes, gz.length, 'bytes stays the stored gzip size (the storage quota counts it)');
  const [sess] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId));
  assert.equal(sess.bytes, gz.length);

  const again = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
  assert.ok(again.ok && again.dup && again.sessionId === r.sessionId);
  assert.equal(calls.put, 1, 'a retry of a held chunk answers before writing');
  assert.equal(calls.del.length, 0);
});

test('upload: a store that fails keeps the chunk in the row; no store at all does too', async () => {
  const start = NOW - 240_000;
  failPut = true;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok && !r.dup);
  const row = await rowOf(r.sessionId, 0);
  assert.ok(row.data && row.data.length > 0);
  assert.equal(row.dataKey, null);

  tape.setTapeStoreForTests(null);
  const r2 = await rs.storeSessionChunk({ startMs: start, seq: 1, end: false, raid: null }, userId, accountId, chunk(start, 45_000));
  assert.ok(r2.ok);
  assert.equal((await rowOf(r2.sessionId, 1)).dataKey, null);
});

test('upload: a refused chunk (after the plugin’s last) leaves no object behind; size limits hold', async () => {
  const start = NOW - 360_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: true, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  const late = await rs.storeSessionChunk({ startMs: start, seq: 1, end: false, raid: null }, userId, accountId, chunk(start, 45_000));
  assert.ok(!late.ok && late.status === 409);
  assert.equal(objects.has(rules.tapeKey(userId, start, 1)), false);
  assert.deepEqual(calls.del, [rules.tapeKey(userId, start, 1)]);

  const big = Buffer.alloc(rules.SESSION_CHUNK_MAX_BYTES + 1);
  const tooBig = await rs.storeSessionChunk({ startMs: start, seq: 2, end: false, raid: null }, userId, accountId, big);
  assert.ok(!tooBig.ok && tooBig.status === 413);
  assert.equal(calls.put, 2, 'the first chunk and the refused late one; nothing for a refused size');
});

test('read: chunks come from the bucket or the row, joined the same; only after the owner check', async () => {
  const start = NOW - 600_000;
  const a = chunk(start, 0);
  const b = chunk(start, 45_000);
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, a);
  assert.ok(r.ok);
  // A row from before the switch: its bytes in `data`.
  await db.insert(s.replaySessionChunks).values({ sessionId: r.sessionId, seq: 1, fromMs: start + 45_000, toMs: start + 46_200, ticks: 3, bytes: b.length, data: b, moments: [] });
  await db.update(s.replaySessions).set({ lastMs: start + 46_200 }).where(eq(s.replaySessions.id, r.sessionId));

  assert.deepEqual(await rs.sessionChunk(userId, r.sessionId, 0), a);
  assert.deepEqual(await rs.sessionChunk(userId, r.sessionId, 1), b);
  assert.equal(await rs.sessionChunk(userId, r.sessionId, 7), null);

  calls.get = 0;
  assert.equal(await rs.sessionChunk(otherUserId, r.sessionId, 0), null, 'not theirs');
  assert.equal(await rs.sessionWindow(otherUserId, r.sessionId, 0, 60_000), null);
  assert.equal(calls.get, 0, 'nothing is read from the bucket for someone else');

  const w = await rs.sessionWindow(userId, r.sessionId, 0, 50_000);
  assert.ok(w && w !== 'too-big');
  assert.equal(w.replay.frames.length, 6, 'both chunks, one from each place');

  // A key whose object is missing reads as no chunk.
  objects.delete(rules.tapeKey(userId, start, 0));
  assert.equal(await rs.sessionChunk(userId, r.sessionId, 0), null);
});

test('moments: stale chunks are read again from the bucket', async () => {
  const start = NOW - 900_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  await db.update(s.replaySessionChunks).set({ moments: [] }).where(eq(s.replaySessionChunks.sessionId, r.sessionId));
  calls.get = 0;
  const o = await rs.sessionOverview(userId, r.sessionId);
  assert.ok(o);
  assert.equal(calls.get, 1);
  assert.equal(rules.momentsCurrent((await rowOf(r.sessionId, 0)).moments), true);
});

test('cut: a kept stretch is its own copy and outlives the session and its objects', async () => {
  const start = NOW - 1_200_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  const cut = await rs.cutSession(userId, r.sessionId, 0, 2_000, 'keep');
  assert.ok(cut.ok);
  assert.equal(await rs.deleteSession(userId, r.sessionId), true);
  assert.deepEqual(calls.del, [rules.tapeKey(userId, start, 0)]);
  const [kept] = await db.select().from(s.clipReplays).where(eq(s.clipReplays.clipId, cut.clipId));
  assert.ok(kept.data && kept.data.length > 0);
});

test('delete: only the owner deletes, and the objects go with the rows', async () => {
  const start = NOW - 1_500_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  assert.equal(await rs.deleteSession(otherUserId, r.sessionId), false);
  assert.equal(calls.del.length, 0);
  assert.equal(await rs.deleteSession(userId, r.sessionId), true);
  assert.equal(objects.has(rules.tapeKey(userId, start, 0)), false);
});

test('sweep: sessions past 90 days go with their objects; a dry run touches nothing', async () => {
  const start = NOW - 1_800_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  const later = new Date(start + rules.SESSION_RETENTION_MS + 60_000);
  const dry = await rs.purgeOldSessions(later, { dryRun: true });
  assert.ok(dry.sessions >= 1);
  assert.equal(calls.del.length, 0);
  await rs.purgeOldSessions(later);
  assert.ok(calls.del.includes(rules.tapeKey(userId, start, 0)));
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId))).length, 0);
});

test('erase: deleting the person deletes their tape objects too', async () => {
  const p = await person('Leaver');
  const start = NOW - 60_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, p.userId, p.accountId, chunk(start, 0));
  assert.ok(r.ok);
  const deleted: string[] = [];
  const e = await erasePerson({ userId: p.userId, delClipKeys: async (keys) => void deleted.push(...keys) });
  assert.ok(e.ok && !e.alreadyGone);
  assert.ok(deleted.includes(rules.tapeKey(p.userId, start, 0)));
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, p.userId))).length, 0);
});

test('the database refuses a chunk that holds its tape nowhere', async () => {
  const start = NOW - 30_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  await assert.rejects(db.insert(s.replaySessionChunks).values({ sessionId: r.sessionId, seq: 5, fromMs: start, toMs: start, ticks: 1, bytes: 1, moments: [] }));
});

test('merge: a merged-away character takes its sessions’ tape objects with it', async () => {
  const { mergeSeats } = await import('../src/lib/mergeSeats.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'tape', name: 'Tape Clan' }).returning();
  const [p1] = await db.insert(s.players).values({ displayName: 'Old Tape' }).returning();
  const [u1] = await db.insert(s.users).values({ displayName: 'Old Tape', playerId: p1.id }).returning();
  const [oldAcct] = await db.insert(s.accounts).values({ playerId: p1.id, rsn: 'Old Tape', rsnNormalized: 'old tape', accountHash: 'hash-old-tape' }).returning();
  const [oldSeat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: oldAcct.id, kind: 'member', source: 'roster', leftAt: '2026-09-27 10:00:00' }).returning();
  const [p2] = await db.insert(s.players).values({ displayName: 'New Tape' }).returning();
  const [newAcct] = await db.insert(s.accounts).values({ playerId: p2.id, rsn: 'New Tape', rsnNormalized: 'new tape' }).returning();
  const [newSeat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: newAcct.id, kind: 'member', source: 'roster', rank: 'general' }).returning();

  const start = NOW - 90_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u1.id, oldAcct.id, chunk(start, 0));
  assert.ok(r.ok);
  const key = rules.tapeKey(u1.id, start, 0);
  assert.deepEqual(await tape.tapeKeysOfAccounts(db, [oldAcct.id]), [key]);
  assert.deepEqual(await tape.tapeKeysOfAccounts(db, [newAcct.id]), []);

  const m = await mergeSeats({ clanId: clan.id, sourceId: oldSeat.id, targetId: newSeat.id, actorUserId: null });
  assert.ok(m.ok, JSON.stringify(m));
  assert.equal((await db.select().from(s.accounts).where(eq(s.accounts.id, oldAcct.id))).length, 0, 'the source account went');
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId))).length, 0);
  assert.ok(calls.del.includes(key));
  assert.equal(objects.has(key), false);
});

/** A PNG (made by sharp) of `w` x `h` pixels, and its pixel hash as lib/reelTape says a recorder computes it. */
async function icon(w: number, h: number, seed: number) {
  const sharp = (await import('sharp')).default;
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 31 + seed * 17) & 255;
  const png = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  const argb = Buffer.alloc(8 + rgba.length);
  argb.writeUInt32BE(w, 0);
  argb.writeUInt32BE(h, 4);
  for (let i = 0; i < rgba.length; i += 4) argb.set([rgba[i + 3], rgba[i], rgba[i + 1], rgba[i + 2]], 8 + i);
  return { png, hash: createHash('sha256').update(argb).digest('hex') };
}

test('v2 assets: kept as sent, asked for after the chunk is kept, only what was asked taken, bytes as stored', async () => {
  const imgStore = await import('../src/lib/replayImageStore.ts');
  const assets = await import('../src/lib/replayAssets.ts');
  const images = new Map<string, Buffer>();
  imgStore.setImageStoreForTests({ put: async (k, b) => void images.set(k, Buffer.from(b)), get: async (k) => images.get(k) ?? null, del: async (ks) => ks.forEach((k) => images.delete(k)) });
  try {
    const a = await icon(32, 32, 1);
    const settings = Buffer.from(JSON.stringify({ worldhider: '', 'runelite.externalPlugins': 'world-hider' }));
    const rlHash = createHash('sha256').update(settings).digest('hex');
    const start = NOW - 3_000_000;
    const ui = { ib: [['X', '', 'null', '11']], ibi: { '11': { $img: a.hash } }, rl: { $rl: rlHash }, chat: [[0, '', 'public']] };

    // Refused: nothing asked, nothing taken.
    assert.deepEqual(await assets.takeImage(userId, a.hash, a.png), { ok: false, status: 409, error: 'Not asked for' });

    const gz = chunk(start, 0, ui);
    const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
    assert.ok(r.ok && !r.dup);
    assert.deepEqual(r.need, { img: [a.hash], rl: [rlHash] });
    // Stored as sent (nothing to scrub), and the quota counts exactly that.
    const key = rules.tapeKey(userId, start, 0);
    assert.deepEqual(objects.get(key), gz);
    const row = await rowOf(r.sessionId, 0);
    assert.equal(row.bytes, gz.length);
    const [sess] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId));
    assert.equal(sess.bytes, gz.length, 'the shared image and the settings are not charged to the session');
    // A repeat answers the same asks.
    const again = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
    assert.ok(again.ok && again.dup);
    assert.deepEqual(again.need, r.need);

    // Someone else can't answer an ask made of this person; a wrong hash or a big image is refused.
    assert.equal((await assets.takeImage(otherUserId, a.hash, a.png)).ok, false);
    const b = await icon(32, 32, 2);
    assert.deepEqual(await assets.takeImage(userId, a.hash, b.png), { ok: false, status: 400, error: 'Hash mismatch' });
    assert.deepEqual(await assets.takeSettings(userId, rlHash, Buffer.from('{"other":1}')), { ok: false, status: 400, error: 'Not those settings' });
    assert.deepEqual(await assets.takeImage(userId, a.hash, a.png), { ok: true });
    assert.deepEqual(await assets.takeSettings(userId, rlHash, settings), { ok: true });
    // Stored once, as the site encoded it; asked no more.
    assert.equal(images.size, 1);
    assert.deepEqual(await assets.takeImage(userId, a.hash, a.png), { ok: false, status: 409, error: 'Not asked for' });
    const next = await rs.storeSessionChunk({ startMs: start, seq: 1, end: false, raid: null }, userId, accountId, chunk(start, 45_000, ui));
    assert.ok(next.ok);
    assert.deepEqual(next.need, { img: [], rl: [] });

    // The window (studio, cuts) has the settings put back in; a cut keeps the image from the sweep.
    const w = await rs.sessionWindow(userId, r.sessionId, 0, 2_000);
    assert.ok(w && w !== 'too-big');
    assert.deepEqual(w.replay.frames[0][5] && (w.replay.frames[0][5] as Record<string, unknown>).rl, JSON.parse(settings.toString()));
    const cut = await rs.cutSession(userId, r.sessionId, 0, 2_000, 'kept');
    assert.ok(cut.ok);
    const [im] = await db.select().from(s.replayImages).where(eq(s.replayImages.hash, a.hash));
    assert.equal(im.kept, true);
    // The session player's settings read: only the owner's.
    assert.deepEqual(await rs.sessionSettings(userId, r.sessionId, [rlHash]), { [rlHash]: JSON.parse(settings.toString()) });
    assert.equal(await rs.sessionSettings(otherUserId, r.sessionId, [rlHash]), null);
  } finally {
    imgStore.setImageStoreForTests(undefined);
  }
});

test('v2 scrub: works on the tape, settings by reference fail closed, a private message never kept', async () => {
  const start = NOW - 3_600_000;
  const unknownRl = 'f'.repeat(64);
  const ui = { rl: { $rl: unknownRl }, chat: [[3, 'Friend', 'a private message'], [0, '', 'on w302 now']] };
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0, ui));
  assert.ok(r.ok);
  const kept = readTape(objects.get(rules.tapeKey(userId, start, 0)));
  assert.ok(kept, 'what is kept is still a v2 tape');
  assert.deepEqual((kept.frames[0][5] as Record<string, unknown>).chat, [[0, '', 'on wXXX now']], 'PM gone; World Hider unknown counts as on');
  assert.deepEqual((kept.frames[0][5] as Record<string, unknown>).rl, { $rl: unknownRl });
});

test('v2 caps: no more than the day’s new images asked of one person', async () => {
  const { NEW_IMAGES_PER_DAY } = await import('../src/lib/replayAssetRules.ts');
  const imgStore = await import('../src/lib/replayImageStore.ts');
  imgStore.setImageStoreForTests({ put: async () => undefined, get: async () => null, del: async () => undefined });
  try {
    const { userId: u, accountId: acc } = await person('Capped');
    await db.insert(s.replayImages).values(Array.from({ length: NEW_IMAGES_PER_DAY - 1 }, (_, i) => ({ hash: createHash('sha256').update(`cap${i}`).digest('hex'), userId: u, bytes: 10 })));
    const fresh = ['a', 'b', 'c'].map((x) => createHash('sha256').update(x).digest('hex'));
    const start = NOW - 4_000_000;
    const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u, acc, chunk(start, 0, { ibi: Object.fromEntries(fresh.map((h, i) => [String(i), { $img: h }])) }));
    assert.ok(r.ok);
    assert.equal(r.need.img.length, 1, 'one left today');
  } finally {
    imgStore.setImageStoreForTests(undefined);
  }
});

test('v2 sweep: images and settings no tape named for 97 days go, with their objects; kept and recent stay', async () => {
  const imgStore = await import('../src/lib/replayImageStore.ts');
  const assets = await import('../src/lib/replayAssets.ts');
  const gone: string[] = [];
  imgStore.setImageStoreForTests({ put: async () => undefined, get: async () => null, del: async (ks) => void gone.push(...ks) });
  try {
    const h = (x: string) => createHash('sha256').update(`sweep-${x}`).digest('hex');
    const old = new Date(NOW - 100 * 86_400_000);
    await db.insert(s.replayImages).values([
      { hash: h('old'), bytes: 1, lastSeenAt: old },
      { hash: h('kept'), bytes: 1, lastSeenAt: old, kept: true },
      { hash: h('new'), bytes: 1 },
    ]);
    await db.insert(s.replaySettings).values([
      { userId, hash: h('rl-old'), value: Buffer.from('x'), bytes: 1, lastSeenAt: old },
      { userId, hash: h('rl-new'), value: Buffer.from('x'), bytes: 1 },
    ]);
    await db.insert(s.replayAssetWants).values({ userId, kind: 'img', hash: h('want'), createdAt: new Date(NOW - 2 * 86_400_000) });
    const dry = await assets.sweepAssets(new Date(NOW), { dryRun: true });
    assert.ok(dry.images >= 1 && gone.length === 0);
    await assets.sweepAssets(new Date(NOW));
    const left = new Set((await db.select({ h: s.replayImages.hash }).from(s.replayImages)).map((r) => r.h));
    assert.ok(!left.has(h('old')) && left.has(h('kept')) && left.has(h('new')));
    assert.ok(gone.includes(`replays/img/${h('old')}.png`));
    const sets = new Set((await db.select({ h: s.replaySettings.hash }).from(s.replaySettings)).map((r) => r.h));
    assert.ok(!sets.has(h('rl-old')) && sets.has(h('rl-new')));
    assert.equal((await db.select().from(s.replayAssetWants).where(eq(s.replayAssetWants.hash, h('want')))).length, 0);
  } finally {
    imgStore.setImageStoreForTests(undefined);
  }
});

test('v2 amplification: a tape can’t name settings on too many frames, and a window never expands past the cut size', async () => {
  const { gzipSync } = await import('node:zlib');
  const { SETTINGS_REFS_MAX } = await import('../src/lib/replayAssetRules.ts');
  const { userId: u, accountId: acc } = await person('Amplifier');
  // Two big values (stored directly: past what an upload may be, to reach the cap quickly).
  const big = (x: string) => JSON.stringify({ pad: x.repeat(900_000) });
  const hashes = ['a', 'b'].map((x) => createHash('sha256').update(big(x)).digest('hex'));
  await db.insert(s.replaySettings).values(['a', 'b'].map((x, i) => ({ userId: u, hash: hashes[i], value: gzipSync(big(x)), worldHider: false, bytes: 1 })));
  const start = NOW - 5_000_000;
  const ticks = (n: number, at: number) =>
    writeTape({ v: 1, frames: Array.from({ length: n }, (_, i) => [start + at + i * 600, 0, [actor('me')], [], [], { rl: { $rl: hashes[i % 2] } }, 0]) });
  const refused = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u, acc, ticks(SETTINGS_REFS_MAX + 1, 0));
  assert.ok(!refused.ok && refused.status === 400);
  // Within the cap, but alternating two 900 KB values: putting them back in would pass the cut size.
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u, acc, ticks(SETTINGS_REFS_MAX, 0));
  assert.ok(r.ok);
  assert.equal(await rs.sessionWindow(u, r.sessionId, 0, 20_000), 'too-big');
  const cut = await rs.cutSession(u, r.sessionId, 0, 20_000, null);
  assert.ok(!cut.ok && cut.status === 413);
  // The same value named on every frame costs it once: fine.
  const start2 = NOW - 5_500_000;
  const same = writeTape({ v: 1, frames: Array.from({ length: SETTINGS_REFS_MAX }, (_, i) => [start2 + i * 600, 0, [actor('me')], [], [], { rl: { $rl: hashes[0] } }, 0]) });
  const r2 = await rs.storeSessionChunk({ startMs: start2, seq: 0, end: false, raid: null }, u, acc, same);
  assert.ok(r2.ok);
  const w = await rs.sessionWindow(u, r2.sessionId, 0, 20_000);
  assert.ok(w && w !== 'too-big');
  assert.equal(w.replay.frames.filter((f) => f[5] && 'rl' in (f[5] as object)).length, 1);
});

test('backlog: a chunk from the player’s PC at the cap deletes nothing and is told storage full; a live chunk still makes room', async () => {
  const { userId: u, accountId: a } = await person('Backlogger');
  const room = rules.SESSION_USER_MAX_BYTES;
  // tapeRoom: their quota less their clip videos (none here); held sessions near it, the oldest first.
  const cs = await import('../src/lib/clipStorage.ts');
  const cap = (await cs.tapeRoom(u, NOW)) ?? room;
  // Held sessions filling all but 10 bytes of it (a row holds at most 2 GB), the oldest first.
  const held: number[] = [];
  for (let left = cap - 10, i = 0; left > 0; i++) {
    const bytes = Math.min(left, 2_000_000_000);
    const at = NOW - (20 - i) * 86_400_000;
    const [r] = await db
      .insert(s.replaySessions)
      .values({ userId: u, accountId: a, clientKey: at, startedAt: new Date(at), lastMs: at + 45_000, chunks: 1, bytes })
      .returning({ id: s.replaySessions.id });
    held.push(r.id);
    left -= bytes;
  }
  const start = NOW - 5 * 86_400_000;

  const full = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u, a, chunk(start, 0), NOW, { backlog: true });
  assert.equal(full.ok, false);
  assert.ok(!full.ok && full.status === 507 && full.error === rs.STORAGE_FULL && full.room === 10);
  const ids = async () => (await db.select({ id: s.replaySessions.id }).from(s.replaySessions).where(eq(s.replaySessions.userId, u))).map((r) => r.id).sort((x, y) => x - y);
  assert.deepEqual(await ids(), held, 'nothing deleted, no session opened');
  assert.equal([...objects.keys()].filter((k) => k.startsWith(`replays/${u}/`)).length, 0, 'no stray object kept');

  // The same chunk from a live recording: the oldest session goes to make room.
  const live = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u, a, chunk(start, 0), NOW);
  assert.ok(live.ok);
  assert.deepEqual(await ids(), [...held.slice(1), live.ok ? live.sessionId : -1], 'the oldest went');

  // With room, a backlog chunk is kept like any other.
  const start2 = NOW - 4 * 86_400_000;
  const fits = await rs.storeSessionChunk({ startMs: start2, seq: 0, end: true, raid: null }, u, a, chunk(start2, 0), NOW, { backlog: true });
  assert.ok(fits.ok);
});

test('upload: the drawn overlays (ov) are read for the recorder’s note and the counts, then never kept in the tape', async () => {
  const start = NOW - 600_000;
  const { userId, accountId } = await person('Overlay Taper');
  const ov = ['Quest Helper/QuestHelperOverlay', 'Ground Items/GroundItemsOverlay'];
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0, { ov, grp: ['0123456789abcdef', ''] }));
  assert.ok(r.ok && !r.dup, JSON.stringify(r));
  const stored = readTape(objects.get(rules.tapeKey(userId, start, 0))!)!;
  for (const f of stored.frames) {
    const u = f[5] as Record<string, unknown> | null;
    assert.ok(!u || (!('ov' in u) && !('grp' in u)), 'neither ov nor grp is stored');
  }
  const [sess] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId));
  assert.deepEqual(sess.overlaysMissing, ['Quest Helper/QuestHelperOverlay']);
  const og = await import('../src/lib/overlayGaps.ts');
  assert.deepEqual(await og.ownOverlayNote({ session: r.sessionId }, userId), ['Quest Helper']);
  assert.deepEqual(await og.ownOverlayNote({ session: r.sessionId }, otherUserId), []);
  assert.deepEqual((await og.overlayGaps()).map((g) => [g.overlay, g.users, g.recordings]), [['Quest Helper/QuestHelperOverlay', 1, 1]]);
});
