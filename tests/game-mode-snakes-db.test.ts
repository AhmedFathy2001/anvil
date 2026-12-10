// Shortcuts and skulls against a real database (lib/gameModes/snakesDb): the tick seats teams at the
// start and rolls them on, the completion gate only lets the tile on a team's step count, a skull
// knocks a team back (or a Ring of life saves it), the captain's Roll, a stuck swap, the first team
// over the line ending the event, and the end order. Also proves migration 0340 applies.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/game-mode-snakes-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('game-mode-snakes');
let loaded: Awaited<ReturnType<typeof loadDb>>;
const ids = { clan: 0, event: 0, teamA: 0, teamB: 0, tiles: [] as number[] };
const HOUR = 3_600_000;

// No network: Discord posts are fire-and-forget and must not reach out.
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;

before(async () => {
  await resetDatabase(DB);
  loaded = await loadDb();
  const { db, schema: s } = loaded;
  ids.clan = (await db.insert(s.clans).values({ slug: 'alpha', name: 'Alpha', status: 'active' }).returning())[0].id;
  // Steps 10 to 15 are all skulls, back to 2 to 7, so any roll from 9 meets one.
  const rules = {
    snakes: {
      jumps: [10, 11, 12, 13, 14, 15].map((from, i) => ({ from, to: 2 + i, kind: 'pker' })),
      ring: 'off', skullUse: 'any', skullCap: 0, roll: 'auto', stuckHours: 3,
    },
  };
  ids.event = (await db.insert(s.events).values({
    clanId: ids.clan, name: 'The road', boardSize: 20, startDate: new Date(Date.now() + 2 * HOUR).toISOString(), endDate: new Date(Date.now() + 72 * HOUR).toISOString(),
    rules: JSON.stringify(rules), tilesRevealed: 1,
  }).returning())[0].id;
  ids.teamA = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Red Dragons', color: '#c94f3d' }).returning())[0].id;
  ids.teamB = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Blue Wyverns', color: '#3f8fc4' }).returning())[0].id;
  for (let i = 0; i < 20; i++) {
    ids.tiles.push((await db.insert(s.tiles).values({ eventId: ids.event, position: i, label: `Tile ${i + 1}`, tileType: 'drop', trackedItemIds: `[${4000 + i}]`, requiredAmount: 1 }).returning())[0].id);
  }
});

after(async () => {
  await new Promise((r) => setTimeout(r, 300));
  globalThis.fetch = realFetch;
  await loaded.pool.end();
  await dropDatabase(DB);
});

async function event() {
  const { db, schema: s } = loaded;
  const { eq } = await import('drizzle-orm');
  return (await db.select().from(s.events).where(eq(s.events.id, ids.event)))[0];
}
async function rulesOf() {
  const { parseEventRules } = await import('../src/lib/eventRules.ts');
  return parseEventRules((await event()).rules).snakes!;
}
async function row(teamId: number) {
  const { db, schema: s } = loaded;
  const { eq } = await import('drizzle-orm');
  return (await db.select().from(s.snakesTeams).where(eq(s.snakesTeams.teamId, teamId)))[0];
}
async function complete(teamId: number, step: number) {
  const { db, schema: s } = loaded;
  await db.insert(s.completions).values({ teamId, tileId: ids.tiles[step - 1] }).onConflictDoNothing();
}
async function gate(teamId: number, step: number) {
  const { evaluateCompletionGate } = await import('../src/lib/completionGate.ts');
  const { db, schema: s } = loaded;
  const { eq } = await import('drizzle-orm');
  const tile = (await db.select().from(s.tiles).where(eq(s.tiles.id, ids.tiles[step - 1])))[0];
  return evaluateCompletionGate({ event: await event(), tile, teamId });
}
async function startNow() {
  const { db, schema: s } = loaded;
  const { eq } = await import('drizzle-orm');
  await db.update(s.events).set({ startDate: new Date(Date.now() - 60_000).toISOString() }).where(eq(s.events.id, ids.event));
}

test('before the start nothing moves; at the start every team rolls off the start', async () => {
  const { snakesTick } = await import('../src/lib/gameModes/snakesDb.ts');
  await snakesTick(await event(), await rulesOf(), Date.now());
  assert.equal(await row(ids.teamA), undefined, 'no team seated before the start');
  await startNow();
  await snakesTick(await event(), await rulesOf(), Date.now());
  for (const t of [ids.teamA, ids.teamB]) {
    const r = await row(t);
    assert.ok(r.step >= 1 && r.step <= 6, `rolled off the start onto 1 to 6, got ${r.step}`);
    assert.equal(r.lastFrom, 0);
    assert.ok(r.lastRoll! >= 1 && r.lastRoll! <= 6);
  }
  // A second tick on the same minute rolls nobody: their tiles aren't done.
  const before = (await row(ids.teamA)).step;
  await snakesTick(await event(), await rulesOf(), Date.now());
  assert.equal((await row(ids.teamA)).step, before);
});

test('the gate: only the tile on the team\'s step counts', async () => {
  const a = await row(ids.teamA);
  assert.equal((await gate(ids.teamA, a.step)).allowed, true);
  const other = a.step === 1 ? 2 : 1;
  const refused = await gate(ids.teamA, other);
  assert.equal(refused.allowed, false);
  assert.match(refused.reason ?? '', /Only the tile on your team/);
});

test('the plugin only watches the tile on the team\'s step', async () => {
  const enrolled = await import('../src/lib/pluginConfigEnrolled.ts');
  const clan = (await (await import('../src/lib/clanContext.ts')).resolveClanById(ids.clan))!;
  const cfg = await enrolled.buildEnrolledConfig({ eventId: ids.event, teamId: ids.teamA, clan, viewer: null });
  assert.ok(cfg.ok);
  const watched = new Set(((cfg.body as { trackedDrops?: { tileId?: number }[] }).trackedDrops ?? []).map((d) => d.tileId));
  const a = await row(ids.teamA);
  assert.deepEqual([...watched], [ids.tiles[a.step - 1]], 'only the step\'s tile is watched');
});

test('a done tile rolls the team on; a skull knocks it back and the log says "rolled onto"', async () => {
  const { snakesTick, staffPlace } = await import('../src/lib/gameModes/snakesDb.ts');
  assert.equal((await staffPlace(await event(), await rulesOf(), ids.teamA, 9, Date.now(), 'Staff')).ok, true);
  await complete(ids.teamA, 9);
  await snakesTick(await event(), await rulesOf(), Date.now());
  const r = await row(ids.teamA);
  assert.ok(r.lastLanded! >= 10 && r.lastLanded! <= 15, `landed on a skull square, got ${r.lastLanded}`);
  assert.equal(r.step, r.lastLanded! - 8, 'knocked back 8 steps');
  assert.equal(r.lastJumpFrom, r.lastLanded);
  const { db, schema: s } = loaded;
  const { eq, and } = await import('drizzle-orm');
  const log = await db.select().from(s.gameModeLog).where(and(eq(s.gameModeLog.eventId, ids.event), eq(s.gameModeLog.kind, 'knocked')));
  assert.equal(log.length, 1);
  assert.match(log[0].text, /^Red Dragons rolled a \d onto a PKer at \d+ and were knocked back to \d\.$/);
  assert.equal(log[0].subject, String(r.lastLanded));
  assert.equal(log[0].tileId, ids.tiles[8], 'the move remembers the tile whose finish sent it');
});

test('a Ring of life saves the team: it stays on the skull square and plays the tile under it', async () => {
  const { db, schema: s } = loaded;
  const { eq } = await import('drizzle-orm');
  const { snakesTick, staffPlace } = await import('../src/lib/gameModes/snakesDb.ts');
  await staffPlace(await event(), await rulesOf(), ids.teamA, 9, Date.now(), 'Staff');
  await db.update(s.snakesTeams).set({ rings: 1 }).where(eq(s.snakesTeams.teamId, ids.teamA));
  await snakesTick(await event(), await rulesOf(), Date.now() + 1000);
  const r = await row(ids.teamA);
  assert.equal(r.rings, 0);
  assert.equal(r.step, r.lastLanded, 'saved on the square');
  assert.ok(r.step >= 10 && r.step <= 15);
  assert.equal((await gate(ids.teamA, r.step)).allowed, true, 'the tile under the skull is the one to play');
});

test('stuck: no swap before the time, the captain can after it, and it swaps itself an hour later', async () => {
  const { snakesTick, staffPlace, swapNow } = await import('../src/lib/gameModes/snakesDb.ts');
  await staffPlace(await event(), await rulesOf(), ids.teamB, 5, Date.now(), 'Staff');
  const early = await swapNow(await event(), await rulesOf(), ids.teamB, 1, Date.now());
  assert.equal(early.ok, false);
  const later = await swapNow(await event(), await rulesOf(), ids.teamB, 1, Date.now() + 3 * HOUR + 1000);
  assert.equal(later.ok, true);
  assert.equal((await row(ids.teamB)).step, 4);
  await snakesTick(await event(), await rulesOf(), Date.now() + 7 * HOUR + 2000);
  assert.equal((await row(ids.teamB)).step, 3, 'swapped itself after 3h + 1h on step 4');
});

test('the captain rolls when rolling is the captain\'s; the first over the line ends the event', async () => {
  const { db, schema: s } = loaded;
  const { eq } = await import('drizzle-orm');
  const { rollNow, snakesTick, staffPlace, snakesEndOrder } = await import('../src/lib/gameModes/snakesDb.ts');
  const ev = await event();
  const rules = JSON.parse(ev.rules!);
  rules.snakes.roll = 'captain';
  await db.update(s.events).set({ rules: JSON.stringify(rules) }).where(eq(s.events.id, ids.event));
  await staffPlace(await event(), await rulesOf(), ids.teamB, 20, Date.now(), 'Staff');
  assert.equal((await rollNow(await event(), await rulesOf(), ids.teamB, 1, Date.now())).ok, false, 'tile 20 not done yet');
  await complete(ids.teamB, 20);
  // 'captain': the tick leaves a done tile for the captain for an hour.
  await snakesTick(await event(), await rulesOf(), Date.now());
  assert.equal((await row(ids.teamB)).finishedAt, null);
  const r = await rollNow(await event(), await rulesOf(), ids.teamB, 1, Date.now());
  assert.equal(r.ok, true);
  const b = await row(ids.teamB);
  assert.equal(b.place, 1);
  assert.equal(b.step, 21);
  const ended = await event();
  assert.ok(Date.parse(ended.endDate!) <= Date.now() + 1000, 'the event ends with the first finisher');
  assert.deepEqual(await snakesEndOrder(ids.event), [ids.teamB, ids.teamA]);
  assert.equal((await gate(ids.teamB, 20)).allowed, false, 'nothing counts over the line');
});

test('the board view: road, jumps, teams, feed', async () => {
  const { snakesView } = await import('../src/lib/gameModes/snakesDb.ts');
  const v = await snakesView(await event(), await rulesOf(), { userId: null, playerId: null }, { hidden: false }, Date.now());
  assert.equal(v.steps, 20);
  assert.equal(v.road.length, 20);
  assert.deepEqual(v.road.filter((x) => x.jump).map((x) => x.step), [10, 11, 12, 13, 14, 15]);
  assert.ok(v.road.filter((x) => x.jump).every((x) => x.jump!.up === false && x.jump!.art.startsWith('/img/wiki/')));
  assert.equal(v.teams.length, 2);
  assert.ok(v.feed.some((f) => f.kind === 'finish'));
  assert.equal(v.viewer, null);
});

test('after the end nothing moves: no roll, no swap, no hand move', async () => {
  const { rollNow, swapNow, staffPlace } = await import('../src/lib/gameModes/snakesDb.ts');
  // The previous test's finisher ended the event; team A's tile is done, so only the end stops it.
  await complete(ids.teamA, (await row(ids.teamA)).step);
  const later = Date.now() + 1000;
  assert.deepEqual(await rollNow(await event(), await rulesOf(), ids.teamA, 1, later), { ok: false, error: 'The event is over.' });
  assert.equal((await swapNow(await event(), await rulesOf(), ids.teamA, 1, later + 9 * HOUR)).ok, false);
  assert.deepEqual(await staffPlace(await event(), await rulesOf(), ids.teamA, 3, later, 'Staff'), { ok: false, error: 'The event is over.' });
});

test('recap: the skull goes to whoever finished the tile that rolled onto it', async () => {
  const { db, schema: s } = loaded;
  const { eq, and } = await import('drizzle-orm');
  const [p] = await db.insert(s.eventParticipants).values({ eventId: ids.event, name: 'Zezima', teamId: ids.teamA }).returning();
  await db.update(s.completions).set({ creditPlayerId: p.id }).where(and(eq(s.completions.teamId, ids.teamA), eq(s.completions.tileId, ids.tiles[8])));
  const { getEventRecap } = await import('../src/lib/eventRecap.ts');
  const recap = await getEventRecap(ids.event);
  const skull = recap!.awards.find((a) => a.key === 'skull-magnet');
  assert.equal(skull?.winner.name, 'Zezima');
  // Every skull roll sent by that tile, whenever the team stood on it (the ring test sends it again).
  const { inArray } = await import('drizzle-orm');
  const sent = (await db.select().from(s.gameModeLog).where(and(eq(s.gameModeLog.teamId, ids.teamA), eq(s.gameModeLog.tileId, ids.tiles[8]), inArray(s.gameModeLog.kind, ['knocked', 'saved'])))).length;
  assert.ok(sent >= 1);
  assert.equal(skull?.winner.value, sent);
  assert.equal(recap!.awards.find((a) => a.key === 'over-the-line'), undefined, 'nobody credited with a finishing tile');
});
