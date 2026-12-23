// A game mode's points and placings (lib/gameModes/scores) in every reader that ranks teams: the
// shared standings (Discord, overlay, recap), the prize payouts, the events list and the Stats page.
// Each used to score teams by finished tiles alone, so a Battleship won on hits could pay the wrong
// team, and an elimination paid by event points instead of who was left standing.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/game-mode-scores-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('game-mode-scores');
const HOUR = 3_600_000;
const START = Date.now() - 48 * HOUR;
const END = Date.now() - 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

let loaded: Awaited<ReturnType<typeof loadDb>>;
let clanId = 0;

before(async () => {
  await resetDatabase(DB);
  loaded = await loadDb();
  clanId = (await loaded.db.insert(loaded.schema.clans).values({ slug: 'alpha', name: 'Alpha', status: 'active' }).returning())[0].id;
});

after(async () => {
  await loaded.pool.end();
  await dropDatabase(DB);
});

/** A finished event where Red did `red` tiles and Blue `blue`, one player on each side. */
async function finished(name: string, rules: Record<string, unknown>, red: number, blue: number) {
  const { db, schema: s } = loaded;
  const [event] = await db
    .insert(s.events)
    .values({ clanId, name, boardSize: 3, startDate: iso(START), endDate: iso(END), startNotified: 1, endNotified: 1, tilesRevealed: 1, rules: JSON.stringify(rules) })
    .returning();
  const [r, b] = await db
    .insert(s.teams)
    .values([{ eventId: event.id, name: 'Red', color: '#c94f3d' }, { eventId: event.id, name: 'Blue', color: '#3f8fc4' }])
    .returning();
  const tiles = await db.insert(s.tiles).values(Array.from({ length: 9 }, (_, i) => ({ eventId: event.id, position: i, label: `Tile ${i}` }))).returning();
  const done = [
    ...Array.from({ length: red }, (_, i) => ({ teamId: r.id, tileId: tiles[i].id, completedAt: iso(START + HOUR) })),
    ...Array.from({ length: blue }, (_, i) => ({ teamId: b.id, tileId: tiles[i].id, completedAt: iso(START + HOUR) })),
  ];
  if (done.length) await db.insert(s.completions).values(done);
  for (const team of [r, b]) {
    const rsn = `${name} ${team.name}`;
    const [player] = await db.insert(s.players).values({ displayName: rsn }).returning();
    const [account] = await db.insert(s.accounts).values({ playerId: player.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
    const [seat] = await db.insert(s.clanMemberships).values({ clanId, accountId: account.id }).returning();
    await db.insert(s.eventParticipants).values({ eventId: event.id, teamId: team.id, name: rsn, clanMemberId: seat.id, accountId: account.id });
  }
  return { event, red: r, blue: b, tiles };
}

/** Who each reader says won: the standings, first place's payout, and the events list. */
async function winners(eventId: number) {
  const { getTeamStandings } = await import('../src/lib/statStandings.ts');
  const { generatePayouts } = await import('../src/lib/payouts.ts');
  const { loadEventCards } = await import('../src/lib/eventCards.ts');
  const { getEventStats } = await import('../src/lib/eventStats.ts');
  const standings = await getTeamStandings(eventId, 'tiles');
  const paid = await generatePayouts(eventId, { placeAmounts: [1000, 100] });
  const card = (await loadEventCards(clanId)).find((c) => c.id === eventId)!;
  const stats = (await getEventStats(eventId, { kind: 'all' }))!;
  return { standings, paid: paid.find((p) => p.amount === 1000)?.rsn, card, stats };
}

test('battleship: hits decide it, everywhere', async () => {
  const { event, red, blue, tiles } = await finished('Sea', { battleship: { hitPoints: 2, sinkPoints: 5 } }, 3, 2);
  // Red finished more tiles; Blue hit twice and sank a ship, late in the event.
  await loaded.db.insert(loaded.schema.battleshipShots).values([
    { eventId: event.id, shooterTeamId: blue.id, targetTeamId: red.id, tileId: tiles[0].id, cell: 0, result: 'hit', firedAt: iso(START + 20 * HOUR) },
    { eventId: event.id, shooterTeamId: blue.id, targetTeamId: red.id, tileId: tiles[1].id, cell: 1, result: 'sunk', firedAt: iso(START + 20 * HOUR) },
    { eventId: event.id, shooterTeamId: red.id, targetTeamId: blue.id, tileId: tiles[2].id, cell: 2, result: 'miss', firedAt: iso(START + 2 * HOUR) },
  ]);
  // A team's page gets its own points and never a rival's: the standings may be hidden.
  const { modeBonusForTeam } = await import('../src/lib/gameModes/scores.ts');
  const { parseEventRules } = await import('../src/lib/eventRules.ts');
  assert.deepEqual((await modeBonusForTeam(event.id, parseEventRules(event.rules), red.id))?.byTeam, { [red.id]: 0 });
  const w = await winners(event.id);
  assert.deepEqual(w.standings.map((t) => [t.name, t.score]), [['Blue', 11], ['Red', 3]]);
  assert.equal(w.paid, 'Sea Blue');
  assert.deepEqual([w.card.top?.name, w.card.top?.score], ['Blue', 11]);
  assert.deepEqual(w.stats.sides.map((t) => [t.name, t.score]), [['Blue', 11], ['Red', 3]]);
  // The chart climbs when the shots landed, not from the start.
  const line = w.stats.pointsTimeline.teams.find((t) => t.teamId === blue.id)!.values;
  assert.equal(line.at(-1), 11);
  assert.ok(line.includes(2), 'Blue stood on its two tiles before the shots');
});

test('territory: the hours a region was held count, everywhere', async () => {
  const { event, blue } = await finished('Map', { territory: { regions: {}, pointsPerHour: 1 } }, 2, 0);
  await loaded.db.insert(loaded.schema.territoryHolds).values({ eventId: event.id, regionKey: 'misthalin', teamId: blue.id, fromAt: iso(START), toAt: iso(START + 10 * HOUR) });
  const w = await winners(event.id);
  assert.deepEqual(w.standings.map((t) => [t.name, t.score]), [['Blue', 10], ['Red', 2]]);
  assert.equal(w.paid, 'Map Blue');
  assert.equal(w.card.top?.name, 'Blue');
  assert.equal(w.stats.sides[0].name, 'Blue');
});

test('shortcuts and skulls: first over the line wins, whatever the tiles say', async () => {
  const { event, red, blue } = await finished('Road', { snakes: { ring: 'off' } }, 5, 2);
  await loaded.db.insert(loaded.schema.snakesTeams).values([
    { eventId: event.id, teamId: red.id, step: 7, arrivedAt: iso(START + 5 * HOUR) },
    { eventId: event.id, teamId: blue.id, step: 9, arrivedAt: iso(START + 6 * HOUR), place: 1 },
  ]);
  const w = await winners(event.id);
  assert.deepEqual(w.standings.map((t) => t.name), ['Blue', 'Red']);
  assert.equal(w.paid, 'Road Blue');
  assert.equal(w.card.top?.name, 'Blue');
  assert.deepEqual(w.card.ranking.scores.map((r) => [r.teamId, r.place]), [[blue.id, 1], [red.id, 2]]);
  assert.equal(w.stats.sides[0].name, 'Blue');
});

test('a plain board is still placed by its tiles', async () => {
  const { event } = await finished('Plain', {}, 4, 1);
  const w = await winners(event.id);
  assert.deepEqual(w.standings.map((t) => [t.name, t.score]), [['Red', 4], ['Blue', 1]]);
  assert.equal(w.paid, 'Plain Red');
  assert.equal(w.card.top?.name, 'Red');
});

test('an event with no end date has stats', async () => {
  const { db, schema: s } = loaded;
  const { event } = await finished('Open', {}, 2, 1);
  const { eq } = await import('drizzle-orm');
  await db.update(s.events).set({ endDate: null, endNotified: 0 }).where(eq(s.events.id, event.id));
  const { getEventStats } = await import('../src/lib/eventStats.ts');
  const stats = await getEventStats(event.id, { kind: 'all' });
  assert.equal(stats?.sides[0].score, 2);
});
