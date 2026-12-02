// Competitive tiles against a real database: kill facts carrying their fight credit a "most kills, no
// food" tile through POST /api/plugin/facts (a fight that ate is refused, and says why), the reply says
// where the team stands, the tile never completes mid-event, and the event's end hands it to the
// leader alone (a hand-made completion for another team goes). Also proves migration 0315 applies.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/competitive-tiles-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('competitive-tiles');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
const ids = {} as Record<string, number>;
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const TBOW = 20997;
const VOID_TOP = 8839;
const SHARK = 385;

// No network: the GE price feed answers for the bow only; everything else is refused.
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

const headers = (rsn: string) => ({ Authorization: `Bearer tok-${rsn}`, 'X-RSN': rsn, 'X-Account-Hash': `hash-${rsn}`, 'X-Anvil-Plugin-Version': '1.18.0', ...clanHeaders('alpha'), 'Content-Type': 'application/json' });

async function facts(rsn: string, list: unknown[]) {
  const { POST } = await import('../src/app/api/plugin/facts/route.ts');
  const req = new Request('https://example.test/api/plugin/facts', { method: 'POST', headers: headers(rsn), body: JSON.stringify({ facts: list }) });
  const res = await inRequest(req, () => POST(req));
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as { credits: { t: number; ok?: boolean; completed?: boolean }[]; notes: string[]; pops?: string[][] };
}

const kill = (n: number, enc: unknown) => ({ k: 'kill', n: { "Phosani's Nightmare": n }, enc });

before(async () => {
  await resetDatabase(DB);
  const loaded = await loadDb();
  pool = loaded.pool;
  const { db, schema: s } = loaded;
  const clanId = (await db.insert(s.clans).values({ slug: 'alpha', name: 'Alpha', status: 'active' }).returning())[0].id;
  const now = new Date().toISOString();
  ids.event = (await db.insert(s.events).values({ clanId, name: 'Board', boardSize: 3, startDate: day(-1), endDate: day(5), tilesRevealed: 1, startNotified: 1 }).returning())[0].id;
  for (const [i, rsn] of ['Blue', 'Red'].entries()) {
    const team = (await db.insert(s.teams).values({ eventId: ids.event, name: `Team ${rsn}`, color: '#fff' }).returning())[0].id;
    const person = (await db.insert(s.players).values({ displayName: rsn }).returning())[0].id;
    await db.insert(s.users).values({ displayName: rsn, discordId: `d-${rsn}`, pluginTokenHash: tokenHash(`tok-${rsn}`), playerId: person });
    const [acct] = await db.insert(s.accounts).values({ playerId: person, rsn, rsnNormalized: rsn.toLowerCase(), accountHash: `hash-${rsn}`, claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' }).returning();
    const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: acct.id, kind: 'member', source: 'roster' }).returning();
    await db.insert(s.eventParticipants).values({ eventId: ids.event, clanMemberId: m.id, accountId: acct.id, name: rsn, teamId: team });
    ids[`team${i}`] = team;
  }
  ids.tile = (await db.insert(s.tiles).values({
    eventId: ids.event, position: 0, label: 'Phosani no food', tileType: 'kill', requiredAmount: 1,
    targetNpcs: JSON.stringify(["Phosani's Nightmare"]), compete: 'most', conditions: JSON.stringify({ v: 1, gear: { noFood: true } }),
  }).returning())[0].id;
});

after(async () => {
  await new Promise((r) => setTimeout(r, 300));
  globalThis.fetch = realFetch;
  await pool.end();
  await dropDatabase(DB);
});

test('a kill that kept to the rules counts and says where the team stands; one that ate is refused', async () => {
  const good = await facts('Blue', [kill(1, { g: [VOID_TOP], s: [SHARK] })]);
  assert.equal(good.credits.find((c) => c.t === ids.tile)?.ok, true, JSON.stringify(good));
  assert.equal(good.credits.find((c) => c.t === ids.tile)?.completed, false, 'a held tile never completes mid-event');
  assert.ok(good.notes.includes('Phosani no food: your team leads with 1 kill.'), JSON.stringify(good.notes));
  assert.deepEqual(good.pops, [['Anvil Bingo', 'Your team leads!', 'Phosani no food: 1 kill']]);

  const ate = await facts('Blue', [kill(1, { g: [VOID_TOP], e: [SHARK] })]);
  assert.deepEqual(ate.credits, []);
  assert.ok(ate.notes.some((n) => /^Not counted: Phosani no food: you ate (a .+|item #385) \(no food is allowed\)\.$/.test(n)), JSON.stringify(ate.notes));

  const old = await facts('Blue', [kill(1, undefined)]);
  assert.ok(old.notes.some((n) => n.includes('update the Anvil plugin')), JSON.stringify(old.notes));
});

test('the other team overtakes, and the end of the event hands the tile to the leader alone', async () => {
  const red = await facts('Red', [kill(2, { g: [TBOW] })]);
  assert.ok(red.notes.includes('Phosani no food: your team leads with 2 kills.'), JSON.stringify(red.notes));
  assert.deepEqual(red.pops, [['Anvil Bingo', 'You took the lead!', 'Phosani no food: 2 kills']]);
  const blue = await facts('Blue', [kill(1, { g: [VOID_TOP] })]);
  // Blue reaches 2 later than Red did: a tie goes to whoever got there first.
  assert.ok(blue.notes.includes('Phosani no food: Team Red leads with 2 kills; yours is 2 kills.'), JSON.stringify(blue.notes));
  assert.equal(blue.pops, undefined, 'a count that ties but does not lead: no popup (a count has no PB)');

  const { db, schema: s } = await loadDb();
  const { eq } = await import('drizzle-orm');
  assert.equal((await db.select().from(s.completions).where(eq(s.completions.tileId, ids.tile))).length, 0);
  // A completion made by hand for the trailing team does not survive the settle.
  await db.insert(s.completions).values({ teamId: ids.team0, tileId: ids.tile });
  const { settleCompeteTiles } = await import('../src/lib/competeSettle.ts');
  assert.equal(await settleCompeteTiles(ids.event), 1);
  const done = await db.select().from(s.completions).where(eq(s.completions.tileId, ids.tile));
  assert.deepEqual(done.map((c) => c.teamId), [ids.team1]);
  assert.equal(await settleCompeteTiles(ids.event), 0, 'settling twice adds nothing');
});

test('a points board can pay by place: each placed team scores its place', async () => {
  const { db, schema: s } = await loadDb();
  const { eq } = await import('drizzle-orm');
  const { settleCompeteTiles, unsettleCompeteTiles } = await import('../src/lib/competeSettle.ts');
  await unsettleCompeteTiles(ids.event);
  await db.update(s.events).set({ scoringMode: 'points' }).where(eq(s.events.id, ids.event));
  await db.update(s.tiles).set({ places: JSON.stringify([5, 3]) }).where(eq(s.tiles.id, ids.tile));
  await settleCompeteTiles(ids.event);
  const done = await db.select().from(s.completions).where(eq(s.completions.tileId, ids.tile));
  assert.deepEqual(done.map((c) => [c.teamId, c.awardedPoints]).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)), [[ids.team1, 5], [ids.team0, 3]]);
});
