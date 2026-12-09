import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  areaAround,
  autoCallPicks,
  battleshipAwards,
  bonusFromShots,
  cellName,
  doneKey,
  effectiveFleet,
  fleetState,
  gridSide,
  layoutKey,
  orthogonalNeighbours,
  parseShips,
  planTick,
  publicWrecks,
  randomFleet,
  repairable,
  resolveShot,
  shipCells,
  shotsForViewer,
  shouldEndWhenSunk,
  sonarPing,
  spreadScore,
  validateFleet,
  type Ship,
  type ShotRow,
  type TickInput,
} from '../src/lib/gameModes/battleship.ts';
import { DEFAULT_BATTLESHIP, type BattleshipRules } from '../src/lib/gameModes/rules.ts';

const N = 7;
const stamp = (s: string) => {
  const ms = Date.parse(/[zZ]$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(ms) ? ms : null;
};

function shot(p: Partial<ShotRow> & { shooterTeamId: number; targetTeamId: number; cell: number }): ShotRow {
  return { tileId: p.cell + 100, result: 'hit', via: 'shot', firedAt: '2026-12-01T10:00:00.000Z', repairedAt: null, ...p };
}

test('grid side is the floor of the square root; under 2×2 is unplayable', () => {
  assert.equal(gridSide(49), 7);
  assert.equal(gridSide(50), 7);
  assert.equal(gridSide(48), 6);
  assert.equal(gridSide(4), 2);
  assert.equal(gridSide(3), 0);
  assert.equal(gridSide(0), 0);
});

test('cell names, ship cells, neighbours and the 3×3', () => {
  assert.equal(cellName(0, N), 'A1');
  assert.equal(cellName(4 * 7 + 4, N), 'E5');
  assert.deepEqual(shipCells({ len: 3, cell: 8, vertical: false }, N), [8, 9, 10]);
  assert.deepEqual(shipCells({ len: 3, cell: 8, vertical: true }, N), [8, 15, 22]);
  assert.deepEqual(orthogonalNeighbours(0, N).sort((a, b) => a - b), [1, 7]);
  assert.equal(orthogonalNeighbours(24, N).length, 4);
  assert.equal(areaAround(0, N).length, 4);
  assert.equal(areaAround(24, N).length, 9);
});

test('effective fleet fits the grid', () => {
  assert.deepEqual(effectiveFleet([5, 4, 3, 2], 7), [5, 4, 3, 2]);
  assert.deepEqual(effectiveFleet([5, 4, 3, 2], 3), [3]);
  assert.deepEqual(effectiveFleet([5, 4, 3, 2], 4), [4, 4]);
  assert.deepEqual(effectiveFleet([5], 0), []);
});

test('fleet validation: lengths, bounds, edges and overlap', () => {
  const fleet = [3, 2];
  assert.equal(validateFleet([{ len: 3, cell: 0, vertical: false }, { len: 2, cell: 14, vertical: true }], fleet, N), null);
  assert.match(validateFleet([{ len: 3, cell: 0, vertical: false }], fleet, N)!, /ships of 3, 2/);
  assert.match(validateFleet([{ len: 3, cell: 5, vertical: false }, { len: 2, cell: 14, vertical: true }], fleet, N)!, /edge/);
  assert.match(validateFleet([{ len: 3, cell: 35, vertical: true }, { len: 2, cell: 0, vertical: true }], fleet, N)!, /edge/);
  assert.match(validateFleet([{ len: 3, cell: 0, vertical: false }, { len: 2, cell: 1, vertical: true }], fleet, N)!, /share/);
  assert.match(validateFleet([{ len: 3, cell: 99, vertical: false }, { len: 2, cell: 1, vertical: true }], fleet, N)!, /off the board/);
  assert.match(validateFleet([], fleet, 0)!, /square grid/);
});

test('parseShips refuses junk', () => {
  assert.deepEqual(parseShips([{ len: 2, cell: 3, vertical: true }]), [{ len: 2, cell: 3, vertical: true }]);
  assert.equal(parseShips('x'), null);
  assert.equal(parseShips([{ len: '2', cell: 3, vertical: true }]), null);
  assert.equal(parseShips([{ len: 2, cell: 3 }]), null);
});

test('layoutKey ignores ship order', () => {
  const a: Ship[] = [{ len: 2, cell: 3, vertical: true }, { len: 3, cell: 10, vertical: false }];
  assert.equal(layoutKey(a), layoutKey([...a].reverse()));
});

test('random fleets are valid, repeatable, spread out, and differ by seed', () => {
  const fleet = DEFAULT_BATTLESHIP.fleet;
  for (let seed = 1; seed <= 40; seed++) {
    const ships = randomFleet(fleet, N, seed)!;
    assert.ok(ships, `seed ${seed}`);
    assert.equal(validateFleet(ships, fleet, N), null);
    // Reaches at least three quarters of the grid.
    assert.ok(spreadScore(ships, N) >= 3 * N, `seed ${seed} spread ${spreadScore(ships, N)}`);
  }
  assert.deepEqual(randomFleet(fleet, N, 7), randomFleet(fleet, N, 7));
  assert.notDeepEqual(randomFleet(fleet, N, 7), randomFleet(fleet, N, 8));
  assert.equal(randomFleet([5], 3, 1), null);
  const small = randomFleet(effectiveFleet(fleet, 4), 4, 3)!;
  assert.equal(validateFleet(small, effectiveFleet(fleet, 4), 4), null);
});

const fleetA: Ship[] = [{ len: 3, cell: 0, vertical: false }, { len: 2, cell: 14, vertical: true }]; // 0,1,2 and 14,21

test('resolveShot: miss, hit, then sunk on the last square; a wreck takes no more hits', () => {
  const shots: ShotRow[] = [];
  assert.equal(resolveShot(fleetA, N, shots, 30), 'miss');
  assert.equal(resolveShot(fleetA, N, shots, 14), 'hit');
  shots.push(shot({ shooterTeamId: 2, targetTeamId: 1, cell: 14 }));
  assert.equal(resolveShot(fleetA, N, shots, 21), 'sunk');
  shots.push(shot({ shooterTeamId: 3, targetTeamId: 1, cell: 21, result: 'sunk' }));
  assert.equal(resolveShot(fleetA, N, shots, 14), 'miss', 'a wreck');
  const st = fleetState(fleetA, N, shots);
  assert.equal(st[1].sunk, true);
  assert.equal(st[1].sunkBy, 3);
  assert.equal(st[0].sunk, false);
  assert.deepEqual(publicWrecks(fleetA, N, shots), [fleetA[1]]);
});

test('a repaired square must be hit again before the ship sinks', () => {
  const shots = [shot({ shooterTeamId: 2, targetTeamId: 1, cell: 14, repairedAt: '2026-12-01T11:00:00.000Z' })];
  assert.equal(resolveShot(fleetA, N, shots, 21), 'hit');
  const st = fleetState(fleetA, N, shots);
  assert.ok(st[1].patched.has(14));
});

test('repairable: earlier unrepaired hits on a ship still afloat', () => {
  const shots = [
    shot({ shooterTeamId: 2, targetTeamId: 1, cell: 0, firedAt: '2026-12-01T10:00:00.000Z' }),
    shot({ shooterTeamId: 3, targetTeamId: 1, cell: 0, firedAt: '2026-12-01T12:00:00.000Z' }),
    shot({ shooterTeamId: 3, targetTeamId: 1, cell: 30, result: 'miss' }),
  ];
  const at = Date.parse('2026-12-01T11:00:00.000Z');
  const r = repairable(fleetA, N, shots, 0, at, stamp);
  assert.equal(r.length, 1);
  assert.equal(r[0].shooterTeamId, 2);
  // Sunk ships don't repair.
  const sunk = [shot({ shooterTeamId: 2, targetTeamId: 1, cell: 14 }), shot({ shooterTeamId: 2, targetTeamId: 1, cell: 21, result: 'sunk' })];
  assert.equal(repairable(fleetA, N, sunk, 14, Date.parse('2026-12-02T00:00:00Z'), stamp).length, 0);
});

test('sonar pings ships afloat in the 3×3 only', () => {
  assert.equal(sonarPing(fleetA, N, [], 8), true); // next to 0,1,2
  assert.equal(sonarPing(fleetA, N, [], 40), false);
  const sunk = [shot({ shooterTeamId: 2, targetTeamId: 1, cell: 14 }), shot({ shooterTeamId: 2, targetTeamId: 1, cell: 21, result: 'sunk' })];
  assert.equal(sonarPing(fleetA, N, sunk, 28), false, 'only the wreck is near');
});

function input(over: Omit<Partial<TickInput>, 'rules'> & { rules?: Partial<BattleshipRules> } = {}): TickInput {
  const cellOfTile = new Map<number, number>();
  for (let i = 0; i < 49; i++) cellOfTile.set(100 + i, i);
  return {
    n: N,
    cellOfTile,
    tileLabel: (id) => `Tile ${id}`,
    teamName: (id) => `Team ${id}`,
    fleets: new Map<number, Ship[]>([
      [1, fleetA],
      [2, [{ len: 3, cell: 42, vertical: false }, { len: 2, cell: 6, vertical: true }]], // 42,43,44 and 6,13
      [3, [{ len: 3, cell: 0, vertical: true }, { len: 2, cell: 47, vertical: false }]], // 0,7,14 and 47,48
    ]),
    shots: [],
    completions: [],
    done: new Set(),
    openCalls: [],
    stampMs: stamp,
    nowIso: '2026-12-01T12:00:00.000Z',
    ...over,
    rules: { ...DEFAULT_BATTLESHIP, ...(over.rules ?? {}) },
  } as TickInput;
}

const done = (teamId: number, tileId: number, iso: string) => ({ teamId, tileId, completedAt: iso, ms: Date.parse(iso) });

test('planTick: an uncalled square does not fire in team targeting; a called one fires at every rival', () => {
  const inp = input({
    completions: [done(2, 100, '2026-12-01T10:00:00.000Z'), done(2, 114, '2026-12-01T10:05:00.000Z')],
    openCalls: [{ id: 9, teamId: 2, subject: '114' }],
  });
  const plan = planTick(inp);
  assert.deepEqual(plan.resolveCallIds, [9]);
  // Cell 14: team 1's sloop (hit) and team 3's frigate (hit).
  assert.equal(plan.newShots.length, 2);
  assert.deepEqual(plan.newShots.map((s) => [s.targetTeamId, s.result]).sort(), [[1, 'hit'], [3, 'hit']]);
  assert.ok(plan.logs.some((l) => l.kind === 'shot' && /hit Team 1 and Team 3/.test(l.text)));
  assert.ok(inp.done.has(doneKey('shot', 2, 114)));
  // Running again changes nothing.
  const again = planTick({ ...inp, openCalls: [] });
  assert.equal(again.newShots.length, 0);
  assert.equal(again.logs.length, 0);
});

test('planTick: every-tile targeting fires each completion, sinks, fleet out and the end check', () => {
  const inp = input({
    rules: { targeting: 'every' },
    completions: [
      done(2, 114, '2026-12-01T10:00:00.000Z'),
      done(2, 121, '2026-12-01T10:01:00.000Z'),
      done(2, 100, '2026-12-01T10:02:00.000Z'),
      done(2, 101, '2026-12-01T10:03:00.000Z'),
      done(2, 102, '2026-12-01T10:04:00.000Z'),
    ],
  });
  const plan = planTick(inp);
  const onOne = plan.newShots.filter((s) => s.targetTeamId === 1);
  assert.deepEqual(onOne.map((s) => s.result), ['hit', 'sunk', 'hit', 'hit', 'sunk']);
  assert.deepEqual(plan.fleetsOut, [1]);
  assert.equal(plan.sinks.filter((s) => s.targetTeamId === 1).length, 2);
  assert.ok(plan.logs.some((l) => l.kind === 'fleet-out' && l.teamId === 1));
  // Team 3 is still afloat, team 2 untouched: no end yet.
  assert.equal(shouldEndWhenSunk(inp.rules, inp.fleets, N, inp.shots), false);
});

test('shouldEndWhenSunk needs two fleets and at most one afloat', () => {
  const rules = DEFAULT_BATTLESHIP;
  const fleets = new Map<number, Ship[]>([[1, fleetA], [2, fleetA]]);
  const allOnOne = [0, 1, 2, 14, 21].map((cell) => shot({ shooterTeamId: 2, targetTeamId: 1, cell }));
  assert.equal(shouldEndWhenSunk(rules, fleets, N, allOnOne), true);
  assert.equal(shouldEndWhenSunk({ ...rules, endWhenSunk: false }, fleets, N, allOnOne), false);
  assert.equal(shouldEndWhenSunk(rules, new Map([[1, fleetA]]), N, allOnOne), false);
  assert.equal(shouldEndWhenSunk(rules, fleets, N, []), false);
});

test('planTick: repairs patch earlier hits on your own ship, later hits stay', () => {
  const inp = input({
    rules: { targeting: 'every' },
    shots: [{ ...shot({ shooterTeamId: 2, targetTeamId: 1, cell: 0, firedAt: '2026-12-01T09:00:00.000Z' }), id: 50 }],
    completions: [done(1, 100, '2026-12-01T10:00:00.000Z')],
  });
  const plan = planTick(inp);
  assert.deepEqual(plan.repairs, [{ id: 50, at: '2026-12-01T10:00:00.000Z' }]);
  assert.ok(plan.logs.some((l) => l.kind === 'repair' && l.teamId === 1));
  // Team 1 also fired at 0 ('every'): team 3's frigate is there.
  assert.ok(plan.newShots.some((s) => s.targetTeamId === 3 && s.cell === 0 && s.result === 'hit'));
  // Turning repairs off leaves it.
  const off = input({
    rules: { targeting: 'every', repairs: false },
    shots: [{ ...shot({ shooterTeamId: 2, targetTeamId: 1, cell: 0, firedAt: '2026-12-01T09:00:00.000Z' }), id: 50 }],
    completions: [done(1, 100, '2026-12-01T10:00:00.000Z')],
  });
  assert.equal(planTick(off).repairs.length, 0);
});

test('planTick: a hit and a repair in the same tick, in completion order', () => {
  const inp = input({
    rules: { targeting: 'every' },
    completions: [done(2, 100, '2026-12-01T10:00:00.000Z'), done(1, 100, '2026-12-01T10:30:00.000Z')],
  });
  const plan = planTick(inp);
  const hit = plan.newShots.find((s) => s.shooterTeamId === 2 && s.targetTeamId === 1)!;
  assert.equal(hit.result, 'hit');
  assert.equal(hit.repairedAt, '2026-12-01T10:30:00.000Z');
  assert.equal(plan.repairs.length, 0, 'new rows carry their repair instead');
});

test('planTick: strike fires at the four neighbours, sonar pings without scoring', () => {
  const inp = input({
    rules: { targeting: 'every', powerUps: { '108': 'strike', '140': 'sonar' } },
    completions: [done(2, 108, '2026-12-01T10:00:00.000Z'), done(2, 140, '2026-12-01T10:10:00.000Z')],
  });
  const plan = planTick(inp);
  const strikes = plan.newShots.filter((s) => s.via === 'strike' && s.targetTeamId === 1);
  assert.deepEqual(strikes.map((s) => s.cell).sort((a, b) => a - b), [1, 7, 9, 15]);
  assert.equal(strikes.find((s) => s.cell === 1)!.result, 'hit');
  const sonar = plan.newShots.filter((s) => s.via === 'sonar');
  assert.equal(sonar.length, 2);
  assert.equal(sonar.find((s) => s.targetTeamId === 3)!.result, 'hit', '47,48 are near 40');
  assert.equal(sonar.find((s) => s.targetTeamId === 1)!.result, 'miss');
  assert.ok(inp.done.has(doneKey('strike', 2, 108)) && inp.done.has(doneKey('sonar', 2, 140)));
  const bonus = bonusFromShots(plan.newShots, { hitPoints: 2, sinkPoints: 5 });
  const scoring = plan.newShots.filter((s) => s.via !== 'sonar' && s.result !== 'miss');
  assert.equal(bonus[2], scoring.reduce((p, s) => p + 2 + (s.result === 'sunk' ? 5 : 0), 0));
});

test('planTick: a square already burning from a strike is not hit twice by the shot', () => {
  const inp = input({
    rules: { targeting: 'every', powerUps: { '108': 'strike' } },
    completions: [done(2, 108, '2026-12-01T10:00:00.000Z'), done(2, 101, '2026-12-01T10:10:00.000Z')],
  });
  const plan = planTick(inp);
  assert.equal(plan.newShots.filter((s) => s.targetTeamId === 1 && s.cell === 1).length, 1);
});

test('bonus: hit points per hit, sink points on top, misses and sonar nothing', () => {
  const b = bonusFromShots(
    [
      { shooterTeamId: 1, result: 'hit', via: 'shot' },
      { shooterTeamId: 1, result: 'sunk', via: 'strike' },
      { shooterTeamId: 1, result: 'miss', via: 'shot' },
      { shooterTeamId: 2, result: 'hit', via: 'sonar' },
    ],
    { hitPoints: 2, sinkPoints: 5 },
  );
  assert.deepEqual(b, { 1: 9 });
});

test('auto-call waits from the later of the slot freeing and the first backer', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const base = {
    callsAtOnce: 3,
    autoCallMinutes: 60,
    openCount: 2,
    blocked: new Set<string>(),
    freeSinceMs: Date.parse('2026-12-01T10:00:00Z'),
    nowMs: now,
    stampMs: stamp,
  };
  const tallies = [
    { subject: '110', backers: 1, firstAt: '2026-12-01T10:00:00.000Z' },
    { subject: '120', backers: 3, firstAt: '2026-12-01T11:30:00.000Z' },
    { subject: '130', backers: 2, firstAt: '2026-12-01T10:30:00.000Z' },
  ];
  // 120 is most backed but only 30 minutes old; 130 is next and old enough.
  assert.deepEqual(autoCallPicks({ ...base, tallies }), ['130']);
  assert.deepEqual(autoCallPicks({ ...base, openCount: 0, tallies }), ['130', '110']);
  assert.deepEqual(autoCallPicks({ ...base, openCount: 3, tallies }), []);
  assert.deepEqual(autoCallPicks({ ...base, autoCallMinutes: 0, tallies }), []);
  assert.deepEqual(autoCallPicks({ ...base, freeSinceMs: Date.parse('2026-12-01T11:30:00Z'), tallies }), []);
  assert.deepEqual(autoCallPicks({ ...base, blocked: new Set(['130']), tallies }), ['110']);
});

test('awards: sharpshooter and last ship afloat', () => {
  const fleets = new Map<number, Ship[]>([[1, fleetA], [2, fleetA], [3, fleetA]]);
  const shots: ShotRow[] = [
    ...[0, 1, 2, 14, 21].map((cell, i) => shot({ shooterTeamId: 2, targetTeamId: 1, cell, firedAt: `2026-12-01T10:0${i}:00.000Z`, result: cell === 2 || cell === 21 ? 'sunk' : 'hit' })),
    shot({ shooterTeamId: 3, targetTeamId: 2, cell: 0 }),
    shot({ shooterTeamId: 3, targetTeamId: 2, cell: 40, result: 'miss' }),
  ];
  const a = battleshipAwards(shots, fleets, N);
  assert.equal(a.sharpshooter?.teamId, 2);
  assert.equal(a.sharpshooter?.hits, 5);
  assert.equal(a.lastAfloat?.teamId, 3, 'team 3 is untouched');
  // Everyone sunk: whoever went down last.
  const all = [1, 2, 3].flatMap((t) => [0, 1, 2, 14, 21].map((cell) => shot({ shooterTeamId: t === 1 ? 2 : 1, targetTeamId: t, cell, firedAt: `2026-12-0${t}T10:00:00.000Z`, result: cell === 21 ? 'sunk' : 'hit' })));
  assert.equal(battleshipAwards(all, fleets, N).lastAfloat?.teamId, 3);
  assert.deepEqual(battleshipAwards([], new Map(), N), { sharpshooter: null, lastAfloat: null });
});

test('shotsForViewer: sonar stays with its team, the curtain hides rivals but keeps damage to you', () => {
  const rows = [
    { ...shot({ shooterTeamId: 1, targetTeamId: 2, cell: 1 }), id: 1 },
    { ...shot({ shooterTeamId: 2, targetTeamId: 1, cell: 2 }), id: 2 },
    { ...shot({ shooterTeamId: 2, targetTeamId: 3, cell: 3 }), id: 3 },
    { ...shot({ shooterTeamId: 2, targetTeamId: 1, cell: 4, via: 'sonar' }), id: 4 },
  ];
  const open = shotsForViewer(rows, { teamId: 1, staff: false, canSee: () => true });
  assert.deepEqual(open.map((s) => s.id), [1, 2, 3]);
  const curtain = shotsForViewer(rows, { teamId: 1, staff: false, canSee: (t) => t === 1 });
  assert.deepEqual(curtain.map((s) => [s.id, s.shooterTeamId]), [[1, 1], [2, null]]);
  const spectator = shotsForViewer(rows, { teamId: null, staff: false, canSee: () => true });
  assert.deepEqual(spectator.map((s) => s.id), [1, 2, 3]);
  const staff = shotsForViewer(rows, { teamId: null, staff: true, canSee: () => true });
  assert.equal(staff.length, 4);
});
