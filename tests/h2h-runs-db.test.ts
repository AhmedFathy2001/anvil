// Head-to-head best runs against a real database: two clanless players in a "fastest Inferno, no food"
// challenge get the run rule in their plugin's rule table (a virtual tile id, fights attached), their
// timed clears come in through POST /api/plugin/facts and each side keeps its best (a slower run
// doesn't replace it, a run that ate is refused and says why), and the end calls the lower best. Then
// a cheapest-gear ToA Expert challenge is credited from a `raid` fact, and another mode is not. Also
// proves migration 0317 applies.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/h2h-runs-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';

const DB = useTestDatabase('h2h-runs');
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.ANVIL_SHARED_BOT_TOKEN;
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let H: typeof import('../src/lib/h2h.ts');
let R: typeof import('../src/lib/h2hRules.ts');

const TBOW = 20997;
const VOID_TOP = 8839;
const SHARK = 385;

// No network: the GE price feed answers for the bow and the shark only; everything else is refused.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request) => {
  if (String(url).includes('prices.runescape.wiki')) return new Response(JSON.stringify({ data: { [TBOW]: { high: 1_400_000_000, low: 1_400_000_000 }, [SHARK]: { high: 900, low: 900 } } }), { status: 200 });
  return new Response('{}', { status: 404 });
}) as typeof fetch;

async function inRequest<T>(req: Request, fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(req.headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(new Headers())) };
  return workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, fn));
}

interface Person {
  playerId: number;
  userId: number;
  accountId: number;
  rsn: string;
}
const people = {} as Record<'blue' | 'red', Person>;

const headers = (rsn: string) => ({ Authorization: `Bearer tok-${rsn}`, 'X-RSN': rsn, 'X-Account-Hash': `hash-${rsn}`, 'X-Anvil-Plugin-Version': '1.18.0', 'Content-Type': 'application/json' });

async function facts(rsn: string, list: unknown[]) {
  const { POST } = await import('../src/app/api/plugin/facts/route.ts');
  const req = new Request('https://example.test/api/plugin/facts', { method: 'POST', headers: headers(rsn), body: JSON.stringify({ facts: list }) });
  const res = await inRequest(req, () => POST(req));
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as { credits: unknown[]; notes: string[]; pops?: string[][] };
}

async function rules(rsn: string) {
  const { GET } = await import('../src/app/api/plugin/rules/route.ts');
  const req = new Request('https://example.test/api/plugin/rules', { headers: headers(rsn) });
  const res = await inRequest(req, () => GET(req));
  return { status: res.status, body: res.status === 200 ? ((await res.json()) as { enc?: boolean; events: { t: number; on: string; keys?: string[]; site?: boolean }[] }) : null };
}

async function row(id: number) {
  return (await db.query.h2hChallenges.findFirst({ where: eq(s.h2hChallenges.id, id) }))!;
}

async function challenge(body: Record<string, unknown>): Promise<number> {
  const parsed = R.parseTarget({ kind: 'run', durationMin: 60, ...body }, { nameOf: () => null, isDrop: () => false });
  assert.ok(parsed.ok, JSON.stringify(parsed));
  const made = await H.createChallenge({ playerId: people.blue.playerId, userId: people.blue.userId, accountId: people.blue.accountId, opponentRsn: 'Red', target: parsed.target });
  assert.ok(made.ok, JSON.stringify(made));
  const id = made.ok ? made.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: people.red.playerId, accept: true })).ok);
  return id;
}

const timed = (t: number, sec: number, enc: unknown) => ({ k: 'tile', t, n: 1, sec, enc });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  H = await import('../src/lib/h2h.ts');
  R = await import('../src/lib/h2hRules.ts');
  const now = new Date().toISOString();
  for (const rsn of ['Blue', 'Red'] as const) {
    const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
    const [u] = await db.insert(s.users).values({ displayName: rsn, discordId: `d-${rsn}`, pluginTokenHash: tokenHash(`tok-${rsn}`), playerId: p.id }).returning();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), accountHash: `hash-${rsn}`, claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' }).returning();
    people[rsn.toLowerCase() as 'blue' | 'red'] = { playerId: p.id, userId: u.id, accountId: a.id, rsn };
  }
});

after(async () => {
  await new Promise((r) => setTimeout(r, 300));
  globalThis.fetch = realFetch;
  await pool.end();
  await dropDatabase(DB);
});

test('fastest Inferno, no food: the rule reaches the plugin, each side keeps its best, the lower best wins', async () => {
  assert.equal((await rules('Blue')).status, 404, 'no clan and nothing running: the ordinary no-clan answer');
  const id = await challenge({ activity: 'Inferno', measure: 'fastest', gear: { noFood: true } });
  const virt = R.h2hRunTileId(id);

  const table = await rules('Blue');
  assert.equal(table.status, 200);
  assert.equal(table.body?.enc, true, 'every clear carries its fight');
  const rule = table.body?.events.find((e) => e.t === virt);
  assert.ok(rule, JSON.stringify(table.body?.events));
  assert.equal(rule.on, 'timed');
  assert.deepEqual(rule.keys, ['Inferno']);

  const first = await facts('Blue', [timed(virt, 1400, { g: [VOID_TOP] })]);
  assert.deepEqual(first.notes, ['H2H vs Red: your best 23:20 (theirs none yet)']);
  assert.deepEqual(first.pops, [['Head-to-head', 'You lead!', 'vs Red: 23:20']]);
  assert.equal((await row(id)).challengerBest, 1400);

  const slower = await facts('Blue', [timed(virt, 1500, { g: [VOID_TOP] })]);
  assert.deepEqual(slower.notes, ['H2H vs Red: 25:00, your best stays 23:20 (theirs none yet)']);
  const ate = await facts('Blue', [timed(virt, 1200, { g: [VOID_TOP], e: [SHARK] })]);
  assert.equal(ate.notes.length, 1);
  assert.match(ate.notes[0], /^H2H vs Red: not counted, you ate (a .+|item #385) \(no food is allowed\)\.$/);
  const old = await facts('Blue', [timed(virt, 1200, undefined)]);
  assert.match(old.notes[0], /update the Anvil plugin/);
  assert.equal((await row(id)).challengerBest, 1400, 'refused runs change nothing');

  const red = await facts('Red', [timed(virt, 1361, { g: [TBOW] })]);
  assert.deepEqual(red.notes, ['H2H vs Blue: your best 22:41 (theirs 23:20)']);
  const mid = await row(id);
  assert.equal(mid.opponentBest, 1361);
  assert.ok(JSON.parse(mid.opponentBestFacts!).facts.gp === 1_400_000_000, 'how the best was set is kept');

  // Nothing is settled before the end; at the end the lower best wins.
  assert.equal(await H.settleDueH2h(new Date()), 0);
  assert.equal(await H.settleDueH2h(new Date(mid.endsAt!.getTime() + 1000)), 1);
  const done = await row(id);
  assert.equal(done.status, 'finished');
  assert.equal(done.result, 'opponent');
  const view = (await H.challengesForPlayer(people.blue.playerId)).find((c) => c.id === id)!;
  assert.equal(view.resultLine, 'Red beat Blue on the fastest Inferno (22:41 to 23:20)');
  assert.equal(view.me.bestWords, '23:20');
  assert.equal(view.them.bestWords, '22:41');

  // Over: the virtual id is nobody's now, and says nothing.
  const late = await facts('Blue', [timed(virt, 1000, { g: [VOID_TOP] })]);
  assert.deepEqual(late.notes, []);
});

test('cheapest-gear ToA Expert: credited from a raid fact of that mode only', async () => {
  const id = await challenge({ activity: 'tombs of amascut: expert mode', measure: 'cheapest' });
  const table = await rules('Red');
  const rule = table.body?.events.find((e) => e.t === R.h2hRunTileId(id));
  assert.ok(rule && rule.on === 'raid' && rule.site === true, JSON.stringify(table.body?.events));
  assert.ok(rule.keys?.includes('tombs of amascut') && rule.keys.includes('tombs of amascut: expert mode'), 'every mode, so a Normal clear is not heard as Expert');

  const normal = await facts('Red', [{ k: 'raid', key: 'tombs of amascut', sec: 1800, party: 1, lvl: 200, enc: { g: [VOID_TOP] } }]);
  assert.deepEqual(normal.notes, []);
  const expert = await facts('Red', [{ k: 'raid', key: 'tombs of amascut: expert mode', sec: 2400, party: 1, lvl: 400, enc: { g: [TBOW] } }]);
  assert.deepEqual(expert.notes, ['H2H vs Blue: your best 1.4b gear (theirs none yet)']);
  assert.equal((await row(id)).opponentBest, 1_400_000_000);
  const blue = await facts('Blue', [{ k: 'raid', key: 'tombs of amascut: expert mode', sec: 2700, party: 1, lvl: 400, enc: { g: [VOID_TOP] } }]);
  assert.deepEqual(blue.notes, ['H2H vs Red: your best 0 gear (theirs 1.4b gear)']);

  const r = await row(id);
  assert.equal(await H.settleDueH2h(new Date(r.endsAt!.getTime() + 1000)), 1);
  assert.equal((await row(id)).result, 'challenger');
});
