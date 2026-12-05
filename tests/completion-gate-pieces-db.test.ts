// The completion gate's award for a PIECE of a "Score each piece" set (lib/combo ComboRule.pieces):
// a piece scores its own points, so a decay ramp prices it like any tile and the gate freezes that
// award, timed from its set's reveal. The first-finish bonus stays the set's, paid once. A part of an
// ordinary combo never scores, so it never gets an award.
//
// Run: npx tsx --test tests/completion-gate-pieces-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('completion-gate-pieces');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let evaluateCompletionGate: typeof import('../src/lib/completionGate.ts')['evaluateCompletionGate'];

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

let eventId: number;
let teamId: number;
let setId: number;
let pieceId: number;
let wholeId: number;
let wholePartId: number;

/** The gate for one tile under the given scoring setup. */
async function gate(tileId: number, setup: { scoringMode?: string; rules: Record<string, unknown> }) {
  await db.update(s.events).set({ scoringMode: setup.scoringMode ?? 'points', rules: JSON.stringify(setup.rules) }).where(eq(s.events.id, eventId));
  const event = await db.query.events.findFirst({ where: eq(s.events.id, eventId) });
  const tile = await db.query.tiles.findFirst({ where: eq(s.tiles.id, tileId) });
  return evaluateCompletionGate({ event: event!, tile: tile!, teamId });
}

// Every set opened 48h ago: a 24h ramp to 50% has run its course, so the price is exactly half.
const DECAY = { revealPolicy: 'interval', decay: { targetPct: 50, hours: 24 } };

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  ({ evaluateCompletionGate } = await import('../src/lib/completionGate.ts'));

  const [clan] = await db.insert(s.clans).values({ slug: 'pieces', name: 'Pieces Test' }).returning();
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: clan.id, name: 'Point Hunt', boardSize: 0, scoringMode: 'points', startDate: hoursAgo(72), tilesRevealed: 1 })
    .returning();
  eventId = ev.id;
  const [team] = await db.insert(s.teams).values({ eventId, name: 'Red', color: '#ff0000' }).returning();
  teamId = team.id;
  const opened = hoursAgo(48);
  const [set] = await db
    .insert(s.tiles)
    .values({ eventId, position: 0, label: 'Barrows set', tileType: 'combo', comboRule: JSON.stringify({ mode: 'all', pieces: true }), points: 100, revealedAt: opened })
    .returning();
  setId = set.id;
  const [piece] = await db
    .insert(s.tiles)
    .values({ eventId, position: 0, label: "Dharok's helm", parentTileId: setId, points: 40, revealedAt: opened })
    .returning();
  pieceId = piece.id;
  await db.insert(s.tiles).values({ eventId, position: 0, label: "Dharok's axe", parentTileId: setId, points: 60, revealedAt: opened });
  const [whole] = await db
    .insert(s.tiles)
    .values({ eventId, position: 1, label: 'Any CoX pet', tileType: 'combo', comboRule: JSON.stringify({ mode: 'any' }), points: 100, revealedAt: opened })
    .returning();
  wholeId = whole.id;
  const [wholePart] = await db
    .insert(s.tiles)
    .values({ eventId, position: 1, label: 'Olmlet', parentTileId: wholeId, points: 40, revealedAt: opened })
    .returning();
  wholePartId = wholePart.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a piece freezes its own decayed award, timed from its set’s reveal', async () => {
  const g = await gate(pieceId, { rules: DECAY });
  assert.equal(g.allowed, true);
  assert.equal(g.awardedPoints, 20);
});

test('a part of an ordinary combo never scores, so it gets no award', async () => {
  const g = await gate(wholePartId, { rules: DECAY });
  assert.equal(g.allowed, true);
  assert.equal(g.awardedPoints, null);
});

test('the first-finish bonus is the set’s: a piece is never "first", the set’s completion is', async () => {
  const rules = { ...DECAY, firstBonus: 25 };
  const piece = await gate(pieceId, { rules });
  assert.equal(piece.awardedPoints, 20);
  const set = await gate(setId, { rules });
  assert.equal(set.awardedPoints, 50 + 25); // set bonus at half, plus the first-finish bonus
});

test('no rule modifier: a piece scores its live points (no frozen award)', async () => {
  const g = await gate(pieceId, { rules: { revealPolicy: 'interval' } });
  assert.equal(g.allowed, true);
  assert.equal(g.awardedPoints, null);
});

test('a tile-count board never prices a piece', async () => {
  const g = await gate(pieceId, { scoringMode: 'tiles', rules: DECAY });
  assert.equal(g.allowed, true);
  assert.equal(g.awardedPoints, null);
});

test('a piece of a closed set is refused, like its set', async () => {
  await db.update(s.tiles).set({ closedAt: hoursAgo(1) }).where(eq(s.tiles.id, setId));
  const g = await gate(pieceId, { rules: DECAY });
  assert.equal(g.allowed, false);
  assert.equal(g.awardedPoints, null);
  await db.update(s.tiles).set({ closedAt: null }).where(eq(s.tiles.id, setId));
});
