// Recordings uploaded from a file (lib/replayFileImport), against a real database with an in-memory bucket: a file
// of the uploader's own character goes in through the recorder's own path and is marked 'file'; forged files (a
// character not theirs, a wrong hash, a tape showing someone else) and malformed ones (not gzip, not a tape, a
// newer version, ticks that disagree with the name, a gzip bomb) are refused; the same recording twice is one copy.
//
// Needs the test database (tests/helpers/testDb.ts). Run: npx tsx --test --test-concurrency=1 tests/replay-file-import-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

const DB = useTestDatabase('replay-file-import');
process.env.OSRS_CACHE_DIR = '/nonexistent-osrs-cache';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let imp: typeof import('../src/lib/replayFileImport.ts');
let rs: typeof import('../src/lib/replaySession.ts');
let tape: typeof import('../src/lib/replayTape.ts');

const objects = new Map<string, Buffer>();
const memStore = {
  put: async (key: string, gz: Buffer) => void objects.set(key, Buffer.from(gz)),
  get: async (key: string) => objects.get(key) ?? null,
  del: async (keys: string[]) => keys.forEach((k) => objects.delete(k)),
};

const NOW = Date.now();
const actor = (key: string) => [key, -1, 0, 3200, 3200, -1, -1, -1, 30, 30];
/** A chunk as Reel writes it: three ticks from `from`; `ui` on the first. */
const chunk = (from: number, ui: Record<string, unknown> | null = null) =>
  writeTape({ v: 1, frames: [0, 600, 1200].map((d, i) => [from + d, 0, [actor('me')], [], [], i === 0 ? ui : null, 0]) });
const nameOf = (seq: number, from: number, last = false) => `${seq}.${last ? 1 : 0}._${from}_${from + 1200}.tape`;

let me: { userId: number; accountId: number };
let other: { userId: number; accountId: number };

async function person(name: string, hash: string | null) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, playerId: p.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase(), accountHash: hash, claimedAt: new Date().toISOString() }).returning();
  return { userId: u.id, accountId: a.id };
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  imp = await import('../src/lib/replayFileImport.ts');
  rs = await import('../src/lib/replaySession.ts');
  tape = await import('../src/lib/replayTape.ts');
  tape.setTapeStoreForTests(memStore);
  me = await person('Filer', '111');
  other = await person('Someone', '222');
});

after(async () => {
  tape.setTapeStoreForTests(undefined);
  await pool.end();
  await dropDatabase(DB);
});

const WHO = { rsn: 'Filer', accountHash: '111' };

test('a recording of your own character goes in, marked as from a file; uploading it again is one copy', async () => {
  const rec = NOW - 3_600_000;
  const a = await imp.importChunk({ userId: me.userId, recAt: rec, name: nameOf(0, rec), end: false, who: WHO, gz: chunk(rec), now: NOW });
  assert.ok(a.ok && !a.dup, JSON.stringify(a));
  const b = await imp.importChunk({ userId: me.userId, recAt: rec, name: nameOf(1, rec + 45_000, true), end: true, who: WHO, gz: chunk(rec + 45_000), now: NOW });
  assert.ok(b.ok && !b.dup && b.sessionId === a.sessionId);
  const [row] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, a.sessionId));
  assert.equal(row.source, 'file');
  assert.equal(row.accountId, me.accountId);
  assert.equal(row.chunks, 2);
  assert.equal(row.endSeq, 1);
  const mine = await rs.mySessions(me.userId);
  assert.equal(mine.find((x) => x.id === a.sessionId)?.fromFile, true);

  // Again: the same chunks answer dup, nothing new is written.
  const again = await imp.importChunk({ userId: me.userId, recAt: rec, name: nameOf(0, rec), end: false, who: WHO, gz: chunk(rec), now: NOW });
  assert.ok(again.ok && again.dup && again.sessionId === a.sessionId);
  const held = await imp.importedAs(me.userId, rec);
  assert.deepEqual(held?.held.sort(), [0, 1]);
  assert.equal(held?.sessionId, a.sessionId);

  // Without its folder (another start), the same stretch is still already on Anvil.
  const loose = await imp.importChunk({ userId: me.userId, recAt: rec + 1, name: nameOf(0, rec), end: false, who: WHO, gz: chunk(rec), now: NOW });
  assert.ok(loose.ok && loose.dup && loose.sessionId === a.sessionId);
  const all = await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, me.userId));
  assert.equal(all.length, 1, 'no second copy');
});

test('a clip cut from it carries the mark', async () => {
  const [row] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, me.userId));
  const cut = await rs.cutSession(me.userId, row.id, 0, 1200, null);
  assert.ok(cut.ok, JSON.stringify(cut));
  const [cr] = await db.select().from(s.clipReplays).where(eq(s.clipReplays.clipId, cut.clipId));
  assert.equal(cr.source, 'file');
});

test('a file chunk landing in a recording Reel uploaded marks the whole recording', async () => {
  const rec = NOW - 7_200_000;
  const first = await rs.storeSessionChunk({ startMs: rec, seq: 0, end: false, raid: null }, me.userId, me.accountId, chunk(rec), NOW);
  assert.ok(first.ok);
  const [before] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, first.sessionId));
  assert.equal(before.source, null);
  const filled = await imp.importChunk({ userId: me.userId, recAt: rec, name: nameOf(1, rec + 45_000), end: false, who: WHO, gz: chunk(rec + 45_000), now: NOW });
  assert.ok(filled.ok && !filled.dup && filled.sessionId === first.sessionId);
  const [after] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, first.sessionId));
  assert.equal(after.source, 'file');
});

test('forged: a character not yours, a wrong hash, an unlinked name, a tape showing someone else', async () => {
  const rec = NOW - 10_800_000;
  const go = (who: { rsn: string; accountHash: string | null }, gz = chunk(rec)) => imp.importChunk({ userId: me.userId, recAt: rec, name: nameOf(0, rec), end: false, who, gz, now: NOW });
  const theirs = await go({ rsn: 'Someone', accountHash: '222' });
  assert.ok(!theirs.ok && theirs.status === 403 && /isn’t linked to your Anvil account/.test(theirs.error));
  const theirHash = await go({ rsn: 'Filer', accountHash: '222' });
  assert.ok(!theirHash.ok && theirHash.status === 403, 'the hash finds their account first');
  const wrongHash = await go({ rsn: 'Filer', accountHash: '999' });
  assert.ok(!wrongHash.ok && wrongHash.status === 403, 'a hash that disagrees with the one Anvil holds');
  const nobody = await go({ rsn: 'Nobody Here', accountHash: null });
  assert.ok(!nobody.ok && nobody.status === 403);
  const shows = await go(WHO, chunk(rec, { pi: { me: '0,0,-1,-1,Someone' } }));
  assert.ok(!shows.ok && shows.status === 403 && /different player/.test(shows.error));
  const ok = await go(WHO, chunk(rec, { pi: { me: '0,0,-1,-1,Filer' } }));
  assert.ok(ok.ok, 'the tape naming its own player agrees');
  const check = await imp.importCharacter(me.userId, { rsn: 'Someone', accountHash: '222' });
  assert.ok(!check.ok);
  // Nothing of theirs was written for the other person.
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, other.userId))).length, 0);
});

test('malformed: not gzip, not a tape, a newer version, ticks against the name, a gzip bomb, a bad name, too old', async () => {
  const rec = NOW - 14_400_000;
  const go = (gz: Buffer, name = nameOf(0, rec), recAt = rec) => imp.importChunk({ userId: me.userId, recAt, name, end: false, who: WHO, gz, now: NOW });
  const cases: [string, Promise<Awaited<ReturnType<typeof go>>>][] = [
    ['not gzip', go(Buffer.from('hello there, this is not a tape at all'))],
    ['not json', go(gzipSync(Buffer.from('nope')))],
    ['no version', go(gzipSync(Buffer.from(JSON.stringify({ frames: [] }))))],
    ['newer', go(gzipSync(Buffer.from(JSON.stringify({ v: 99 }))))],
    ['v1 plain frames', go(gzipSync(Buffer.from(JSON.stringify({ v: 1, frames: [[rec, 0, [], [], [], null, 0]] }))))],
    ['ticks against name', go(chunk(rec), nameOf(0, rec - 3_000_000))],
    ['bomb', go(gzipSync(Buffer.alloc(20 * 1024 * 1024, 32)))],
    ['bad name', go(chunk(rec), '../../etc/passwd')],
    ['too old', go(chunk(NOW - 100 * 86_400_000), nameOf(0, NOW - 100 * 86_400_000), NOW - 100 * 86_400_000)],
    ['starts before its recording', go(chunk(rec), nameOf(0, rec), rec + 600_000)],
  ];
  for (const [what, p] of cases) {
    const r = await p;
    assert.ok(!r.ok && r.status === 400, `${what}: ${JSON.stringify(r)}`);
  }
  assert.equal((await imp.importedAs(me.userId, rec)), null, 'nothing kept');
});
