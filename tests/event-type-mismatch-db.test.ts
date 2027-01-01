// "Offered, but not working as it says" (2026-12-23), against a real database: templates and copies keep
// the event's type, contests are refused where they stall a board, a ladder gives each sign-up a spot,
// feature switches hold, a hunt's clan points go to its winners, and a practice board plays its mode.
//
// Run: npx tsx --test tests/event-type-mismatch-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('event-type-mismatch');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const HOUR = 3_600_000;
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;

let clanId: number;
let admin: number;
const seats: number[] = [];

const event = async (id: number) => (await db.select().from(s.events).where(eq(s.events.id, id)))[0];
const tilesOf = (id: number) => db.select().from(s.tiles).where(eq(s.tiles.eventId, id)).orderBy(s.tiles.position, s.tiles.id);
const call = async (path: string, method: 'POST' | 'PUT' | 'PATCH', body: unknown, params: Record<string, string> = {}) => {
  const mod = (await import(`../src/app/api/${path}/route.ts`)) as Record<string, Parameters<typeof callRoute>[0]>;
  return callRoute(mod[method], { userId: admin, slug: 'alpha', method, body, params });
};
const newBoard = async (rules: Record<string, unknown> | null, over: Partial<typeof s.events.$inferInsert> = {}) =>
  (await db.insert(s.events).values({ clanId, name: 'Board', boardSize: 4, scoringMode: 'points', rules: rules ? JSON.stringify(rules) : null, ...over }).returning())[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  clanId = (await db.insert(s.hosts).values({ slug: 'alpha', name: 'Alpha', status: 'active' }).returning())[0].id;
  for (const [i, name] of ['Boss', 'Bree', 'Cato'].entries()) {
    const [p] = await db.insert(s.players).values({ displayName: name }).returning();
    const [u] = await db.insert(s.users).values({ displayName: name, discordId: `d${i}`, playerId: p.id }).returning();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
    seats.push((await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member' }).returning())[0].id);
    if (i === 0) {
      admin = u.id;
      await db.insert(s.clanStaff).values({ clanId, userId: u.id, role: 'admin' });
    }
  }
});

after(async () => {
  await new Promise((r) => setTimeout(r, 300));
  globalThis.fetch = realFetch;
  await pool.end();
  await dropDatabase(DB);
});

/** A solo territory war: a scored contest, a combo with a part, a mission, a region and a pool. */
async function war() {
  const ev = await newBoard({ territory: { rotateHours: 24 } }, { teamPlacement: 'solo', boardSize: 3, name: 'War' });
  const [a, b, c] = await db
    .insert(s.tiles)
    .values([
      { eventId: ev.id, position: 0, label: 'Fast ToB', tileType: 'timed', timedActivity: 'Theatre of Blood', compete: 'score', scoring: '{"gear":0.6,"ties":["gear","first"]}', places: '[5,3,1]' },
      { eventId: ev.id, position: 1, label: 'Either one', tileType: 'combo', comboRule: '{"mode":"any"}' },
      { eventId: ev.id, position: 2, label: 'Secret', tileType: 'standard', mission: 1, rules: '{"lockout":true,"multiplier":2,"prizeMultiplier":2,"reward":{"places":[{"points":5,"gp":20000000}]}}', revealedAt: new Date().toISOString() },
    ])
    .returning();
  await db.insert(s.tiles).values({ eventId: ev.id, position: 1, label: 'Part', tileType: 'kill', targetNpcs: '["Zulrah"]', requiredAmount: 5, parentTileId: b.id });
  await db.update(s.events).set({ rules: JSON.stringify({ territory: { rotateHours: 24, regions: { misthalin: a.id }, pools: { misthalin: [a.id, b.id] } } }) }).where(eq(s.events.id, ev.id));
  return { id: ev.id, a, b, c };
}

async function sameWar(id: number) {
  const made = await event(id);
  const rows = await tilesOf(id);
  const by = new Map(rows.map((t) => [t.label, t]));
  assert.equal(made.teamPlacement, 'solo');
  const t = JSON.parse(made.rules!).territory;
  assert.equal(t.rotateHours, 24);
  assert.equal(t.regions.misthalin, by.get('Fast ToB')!.id, 'the region names the new tile');
  assert.deepEqual(t.pools.misthalin, [by.get('Fast ToB')!.id, by.get('Either one')!.id]);
  assert.equal(by.get('Fast ToB')!.compete, 'score');
  assert.ok(by.get('Fast ToB')!.scoring);
  assert.equal(by.get('Part')!.parentTileId, by.get('Either one')!.id);
  const mission = by.get('Secret')!;
  assert.equal(mission.mission, 1, 'a mission stays one');
  assert.equal(mission.revealedAt, null, 'and is hidden again');
  const mr = JSON.parse(mission.rules!);
  assert.equal(mr.lockout, true);
  assert.equal(mr.multiplier ?? 1, 1, 'without the weekend it was announced in');
  assert.equal(mr.prizeMultiplier ?? 1, 1);
  assert.equal(mr.reward.places[0].points, 5, 'its points stay');
  const { missionGpTerms } = await import('../src/lib/eventRules.ts');
  assert.equal(missionGpTerms(mission), '', 'its coin prize does not: a treasurer sets that again');
}

test('a copied event keeps its type, its teams and its missions', async () => {
  const w = await war();
  const r = await call('events/[eventId]/clone', 'POST', {}, { eventId: String(w.id) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await sameWar(r.json.id as number);
});

test('a template comes back as the event it was saved from', async () => {
  const w = await war();
  const saved = await call('admin/events/[eventId]/save-preset', 'POST', { name: 'Our war' }, { eventId: String(w.id) });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const presetId = (saved.json.preset as { id: number }).id;
  const body = { name: 'War 2', boardSize: 3, format: 'bingo', scoringMode: 'points', teamPlacement: 'solo', presetId, useTemplateTiles: true };
  const r = await call('events', 'POST', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  await sameWar(r.json.id as number);
  const gone = await call('events', 'POST', { ...body, presetId: 999_999 });
  assert.equal(gone.status, 404);
});

test('a contest is refused where it would stall the board, and kept where it already is', async () => {
  for (const mode of ['battleship', 'elimination', 'snakes']) {
    const ev = await newBoard({ [mode]: {}, ...(mode === 'elimination' ? { revealPolicy: 'scheduled' } : {}) });
    const [plain, old] = await db
      .insert(s.tiles)
      .values([
        { eventId: ev.id, position: 0, label: 'Plain', tileType: 'kill', targetNpcs: '["Zulrah"]', requiredAmount: 5 },
        { eventId: ev.id, position: 1, label: 'Old contest', tileType: 'kill', targetNpcs: '["Zulrah"]', compete: 'most' },
      ])
      .returning();
    const put = (tileId: number, set: Record<string, unknown>) => call('events/[eventId]/tiles', 'PUT', { tileId, ...set }, { eventId: String(ev.id) });
    const no = await put(plain.id, { compete: 'most' });
    assert.equal(no.status, 400, mode);
    assert.match(String(no.json.error), /only decided when the event ends/);
    assert.equal((await put(old.id, { compete: 'most', label: 'Renamed' })).status, 200, `${mode}: an old one still saves`);
    const imp = await call('events/[eventId]/tiles/import', 'POST', { rows: [{ label: 'X', tileType: 'kill', targetNpcs: ['Zulrah'], compete: 'most' }] }, { eventId: String(ev.id) });
    assert.equal(imp.status, 400, mode);
  }
  const hunt = await newBoard(null);
  const [t] = await db.insert(s.tiles).values({ eventId: hunt.id, position: 0, label: 'Plain', tileType: 'kill', targetNpcs: '["Zulrah"]', requiredAmount: 5 }).returning();
  assert.equal((await call('events/[eventId]/tiles', 'PUT', { tileId: t.id, compete: 'most' }, { eventId: String(hunt.id) })).status, 200);
});

test('a new ladder gives each sign-up a spot, and so does turning a board into one', async () => {
  const made = await call('events', 'POST', { name: 'Ladder', boardSize: 3, format: 'ladder', scoringMode: 'points' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.equal((await event(made.json.id as number)).teamPlacement, 'solo');
  const ev = await newBoard(null, { teamPlacement: 'draft' });
  const change = (format: string) => call('events/[eventId]', 'PATCH', { action: 'change-mode', format, scoringMode: 'points', boardSize: 3 }, { eventId: String(ev.id) });
  assert.equal((await change('ladder')).status, 200);
  assert.equal((await event(ev.id)).teamPlacement, 'solo');
  assert.equal((await change('bingo')).status, 200);
  assert.equal((await event(ev.id)).teamPlacement, 'auto');
});

test('a type switched off under Features can’t be created, and nothing else is affected', async () => {
  const { setSetting } = await import('../src/lib/settings.ts');
  await setSetting(clanId, 'features_off', '["poolFormats","weekly"]');
  try {
    const no = await call('events', 'POST', { name: 'Ladder', boardSize: 3, format: 'ladder', scoringMode: 'points' });
    assert.equal(no.status, 403);
    assert.match(String(no.json.error), /Ladder is switched off for this clan/);
    assert.equal((await call('events', 'POST', { name: 'Hunt', boardSize: 3, format: 'bingo', scoringMode: 'points' })).status, 201);
    assert.equal((await call('admin/polls', 'POST', { question: 'Next?', options: ['a', 'b'], hours: 24 })).status, 403);
  } finally {
    await setSetting(clanId, 'features_off', '[]');
  }
});

test('a contest can’t be marked by hand while it runs', async () => {
  const ev = await newBoard(null, { startDate: new Date(Date.now() - HOUR).toISOString(), endDate: new Date(Date.now() + HOUR).toISOString() });
  const [tile] = await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Most kills', tileType: 'kill', targetNpcs: '["Zulrah"]', compete: 'most' }).returning();
  const [team] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Red', color: '#c00' }).returning();
  const { toggleCompletion } = await import('../src/lib/completionToggle.ts');
  const mark = () => toggleCompletion({ eId: ev.id, event: ev, team, tile, isAdmin: true, clanId });
  const res = await mark();
  assert.equal(res.status, 400);
  await db.insert(s.completions).values({ teamId: team.id, tileId: tile.id });
  assert.equal((await mark()).status, 200, 'one made before this can still be taken off');
});

test('Shortcuts and skulls: a step another team finished is still open to the next', async () => {
  const ev = await newBoard({ snakes: {}, lockout: true }, { startDate: new Date(Date.now() - HOUR).toISOString(), endDate: new Date(Date.now() + HOUR).toISOString() });
  const [tile] = await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Step 1', tileType: 'kill', targetNpcs: '["Zulrah"]', requiredAmount: 1, firstOnly: 1 }).returning();
  const [red, blue] = await db.insert(s.teams).values([{ eventId: ev.id, name: 'Red', color: '#c00' }, { eventId: ev.id, name: 'Blue', color: '#00c' }]).returning();
  const at = new Date().toISOString();
  await db.insert(s.snakesTeams).values([red, blue].map((t) => ({ eventId: ev.id, teamId: t.id, step: 1, arrivedAt: at })));
  await db.insert(s.completions).values({ teamId: red.id, tileId: tile.id });
  const { evaluateCompletionGate } = await import('../src/lib/completionGate.ts');
  const g = await evaluateCompletionGate({ event: await event(ev.id), tile, teamId: blue.id });
  assert.equal(g.allowed, true, g.reason);
});

test('a hunt’s clan points go to who won it, not to the most kills', async () => {
  const P = await import('../src/lib/clanPointsDb.ts');
  const { parsePointsSetting } = await import('../src/lib/clanPoints.ts');
  const [comp] = await db
    .insert(s.weeklyCompetitions)
    .values({
      clanId, type: 'hunt', metric: 'Fang', title: 'Fang hunt', status: 'completed', includeGuests: 0,
      startDate: new Date(Date.now() - 48 * HOUR).toISOString(), endDate: new Date(Date.now() - HOUR).toISOString(), resultsPostedAt: new Date().toISOString(),
      hunt: JSON.stringify({ v: 1, target: 'items', items: [{ id: 12922, name: 'Tanzanite fang', sources: ['Zulrah'], count: 'drops' }], petGroup: null, rule: 'most', ends: { kind: 'date' }, confirm: 'staff', killsOf: null, xpSkill: null }),
    })
    .returning();
  // Bree has all the kills; Cato has the drop.
  await db.insert(s.weeklyParticipants).values([
    { competitionId: comp.id, clanMemberId: seats[1], rsn: 'Bree', rsnNormalized: 'bree', baselineValue: 0, currentValue: 900 },
    { competitionId: comp.id, clanMemberId: seats[2], rsn: 'Cato', rsnNormalized: 'cato', baselineValue: 5, currentValue: 5 },
  ]);
  await db.insert(s.huntDrops).values({
    competitionId: comp.id, clanMemberId: seats[2], rsn: 'Cato', rsnNormalized: 'cato', itemId: 12922, itemName: 'Tanzanite fang', source: 'Zulrah',
    origin: 'plugin', status: 'counted', occurredAt: new Date(Date.now() - 5 * HOUR).toISOString(), dedupKey: 'x',
  });
  const cfg = parsePointsSetting(null);
  cfg.on = true;
  cfg.auto = { ...cfg.auto, event: 0, top3: 0, week: 0, weekly: 7 };
  await P.sweepAutoPoints(clanId, cfg);
  const got = await db.select().from(s.clanPoints).where(and(eq(s.clanPoints.clanId, clanId), eq(s.clanPoints.ref, `w${comp.id}`)));
  assert.deepEqual(got.map((g) => g.seatId), [seats[2]]);
});

test('a practice copy of a game mode plays the mode', async () => {
  const src = await newBoard({ snakes: { jumps: [], ring: 'off', roll: 'auto' } }, { boardSize: 8, tilesRevealed: 1 });
  const made = await db.insert(s.tiles).values(Array.from({ length: 8 }, (_, i) => ({ eventId: src.id, position: i, label: `Kill ${i + 1}`, tileType: 'kill', targetNpcs: '["Zulrah"]', requiredAmount: 1 }))).returning();
  const { createPracticeBoard } = await import('../src/lib/practice.ts');
  const { id } = await createPracticeBoard(admin, clanId, { tiles: { mode: 'copy', eventId: src.id, tileIds: made.map((t) => t.id) }, seats: seats.slice(0, 2), sides: 2, webhookUrl: null, hours: 1 });
  const { processGameModes } = await import('../src/lib/gameModes/engine.ts');
  await processGameModes(Date.now());
  const rows = await db.select().from(s.snakesTeams).where(eq(s.snakesTeams.eventId, id));
  assert.equal(rows.length, 2, 'both teams are on the road');
  assert.ok(rows.every((r) => r.step >= 1), 'and rolled off the start');
  await db.update(s.events).set({ endDate: new Date(Date.now() - 1000).toISOString() }).where(eq(s.events.id, id));
  const before = JSON.stringify(rows);
  await processGameModes(Date.now());
  assert.equal(JSON.stringify(await db.select().from(s.snakesTeams).where(eq(s.snakesTeams.eventId, id))), before, 'nothing moves once it is over');
  assert.equal((await db.select().from(s.playerEventFacts).where(eq(s.playerEventFacts.eventId, id))).length, 0);
});

test('an imported set scored piece by piece keeps what each piece is worth; any other combo keeps none', async () => {
  const parts = [{ label: 'Zulrah', tileType: 'kill', targetNpcs: ['Zulrah'], points: 30 }, { label: 'Vorkath', tileType: 'kill', targetNpcs: ['Vorkath'], points: 45 }];
  for (const [pieces, want] of [[true, [30, 45]], [false, [0, 0]]] as const) {
    const ev = await newBoard(null);
    await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Tile 1' });
    const res = await call('events/[eventId]/tiles/import', 'POST', { rows: [{ label: 'Set', tileType: 'combo', points: 20, comboRule: { mode: 'all', ...(pieces ? { pieces } : {}) }, parts }] }, { eventId: String(ev.id) });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const saved = await tilesOf(ev.id);
    assert.deepEqual(saved.filter((t) => t.parentTileId != null).map((t) => t.points), want);
    assert.equal(saved.find((t) => t.parentTileId == null)!.points, 20);
  }
});
