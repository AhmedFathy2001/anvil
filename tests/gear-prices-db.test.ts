// A clan's own gear prices against a real database (lib/gearPricesDb, lib/gearCheck): a run is priced
// on the list that stood when its tile opened, so a price saved mid-event moves nothing already open,
// one event's own price stays in that event, and another clan's list is never read. Also proves
// migration 0412 applies.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/gear-prices-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('gear-prices');
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];

const TBOW = 20997;
const INFERNAL = 21295;

// No network: the price feed knows the bow, and nothing else answers.
globalThis.fetch = (async (url: string | URL | Request) =>
  String(url).includes('prices.runescape.wiki')
    ? new Response(JSON.stringify({ data: { [TBOW]: { high: 1_400_000_000, low: 1_400_000_000 } } }), { status: 200 })
    : new Response('{}', { status: 404 })) as typeof fetch;

const HOUR = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * HOUR);

before(async () => {
  await resetDatabase(DB);
  ({ pool, db, schema: s } = await loadDb());
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('each tile is priced on the list from before it opened', async () => {
  const { gearCheckForTiles, loadGearCheck } = await import('../src/lib/gearCheck.ts');
  const { currentGearPrices, gearPricesShown } = await import('../src/lib/gearPricesDb.ts');
  const { tileOpenTimes } = await import('../src/lib/priceSnapshots.ts');
  const { resolveGearPrice } = await import('../src/lib/gearPricesResolve.ts');
  const { gearValue } = await import('../src/lib/gearRules.ts');
  const { pluginItemId } = await import('../src/lib/bannedGear.ts');

  const host = async (slug: string) => (await db.insert(s.hosts).values({ slug, name: slug } as never).returning({ id: s.hosts.id }))[0].id;
  const mine = await host('mine');
  const other = await host('other');
  const tile = async (clanId: number, startsIn: number) => {
    const [e] = await db.insert(s.events).values({ clanId, name: 'E', boardSize: 5, startDate: at(startsIn).toISOString() } as never).returning({ id: s.events.id });
    const [t] = await db.insert(s.tiles).values({ eventId: e.id, label: 'Solo CoX', position: 0 } as never).returning({ id: s.tiles.id });
    return { event: e.id, id: t.id };
  };
  const save = (clanId: number, eventId: number | null, gp: number, h: number) => db.insert(s.gearPriceLists).values({ clanId, eventId, prices: [resolveGearPrice({ id: INFERNAL, gp })!], createdAt: at(h) });

  const early = await tile(mine, -10);
  const mid = await tile(mine, -4);
  const own = await tile(mine, -4);
  const later = await tile(mine, 24);
  const theirs = await tile(other, -4);
  await save(mine, null, 10e6, -8);
  await save(mine, null, 50e6, -2);
  await save(mine, own.event, 25e6, -5);

  const ids = [early, mid, own, later, theirs].map((t) => t.id);
  const check = await gearCheckForTiles((await loadGearCheck())!, ids);
  const worth = (id: number) => gearValue({ g: [pluginItemId(INFERNAL)] }, check.forTile!(id)!);
  assert.equal(worth(early.id), 0, 'opened before the clan had any prices');
  assert.equal(worth(mid.id), 10e6, 'the price saved after it opened is not used');
  assert.equal(worth(own.id), 25e6, 'its event has its own');
  assert.equal(worth(later.id), 50e6);
  assert.equal(worth(theirs.id), 0, 'another clan’s list');
  assert.equal(gearValue({ g: [TBOW] }, check.forTile!(mid.id)!), 1_400_000_000, 'the market still prices the rest');

  assert.deepEqual((await gearPricesShown(own.id, await tileOpenTimes([own.id]))).map((p) => [p.name, p.gp]), [['Infernal cape', 25e6]]);
  assert.equal((await currentGearPrices(mine, null))[0].gp, 50e6);
  assert.equal((await currentGearPrices(mine, mid.event)).length, 0);
});

test('a team gear cap holds however the tile asks for the raid', async () => {
  const { competeStandings } = await import('../src/lib/competeSettle.ts');
  const [host] = await db.insert(s.hosts).values({ slug: 'caps', name: 'Caps' } as never).returning({ id: s.hosts.id });
  const [e] = await db.insert(s.events).values({ clanId: host.id, name: 'E', boardSize: 5 } as never).returning({ id: s.events.id });
  const [team] = await db.insert(s.teams).values({ eventId: e.id, name: 'Red', color: '#ff0000' } as never).returning({ id: s.teams.id });
  const [player] = await db.insert(s.eventParticipants).values({ eventId: e.id, teamId: team.id, name: 'Ann' } as never).returning({ id: s.eventParticipants.id });
  const kinds = {
    raid: { tileType: 'raid', conditions: JSON.stringify({ v: 1, raids: [{ raid: 'cox', modes: ['normal'] }], gear: { maxTeamGp: 50e6 } }) },
    timed: { tileType: 'timed', timedActivity: 'Chambers of Xeric', conditions: JSON.stringify({ v: 1, gear: { maxTeamGp: 50e6 } }) },
    boss: { tileType: 'kill', targetNpcs: '["Zulrah"]', conditions: JSON.stringify({ v: 1, gear: { maxTeamGp: 50e6 } }) },
  };
  const ids: Record<string, number> = {};
  for (const [i, [name, more]] of Object.entries(kinds).entries()) {
    const [t] = await db.insert(s.tiles).values({ eventId: e.id, label: name, position: i, compete: 'fastest', ...more } as never).returning({ id: s.tiles.id });
    ids[name] = t.id;
    // One member's report, 20m of gear, and the plugin never saw how many were in the party.
    await db.insert(s.submissions).values({ tileId: t.id, teamId: team.id, playerId: player.id, amount: 1, source: 'plugin', imageUrl: '', durationSeconds: 1500, gearValue: 20e6, runFacts: '{}' } as never);
  }
  const all = await competeStandings(e.id);
  const of = (name: string) => all.find((t) => t.tileId === ids[name])!;
  for (const name of ['raid', 'timed']) {
    assert.equal(of(name).standings.length, 0, name);
    assert.match(of(name).out[0].why, /party size wasn't seen/, name);
  }
  assert.equal(of('boss').standings.length, 1, 'a boss outside an instance has no party to see');
});
