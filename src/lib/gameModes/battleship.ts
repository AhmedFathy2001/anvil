// Battleship (rules.battleship): the pure half. Grid maths, fleet placement and validation, shot
// resolution, sinking, repairs, power-ups, the auto-call fallback, bonus points and the end awards.
// No database here, so the tick (lib/gameModes/battleshipDb), the API and the tests share one rulebook.
//
// THE RULES, PRECISELY
// - The grid is N×N, N = floor(sqrt(board squares)). Square i is the i-th board tile in position
//   order (board tiles only: no combo parts, no missions). Tiles past N×N score but are not squares.
// - A fleet is straight ships, inside the grid, never sharing a square with its own team's ships.
//   Rival fleets may sit on the same squares; nobody is told.
// - A ship's square is DAMAGED while some rival's hit on it (via a shot or a strike) is not repaired.
//   A ship is SUNK when every one of its squares is damaged. A sunk ship stays sunk: it can't be
//   repaired and a wreck takes no more hits (a shot on it reads as a miss and scores nothing).
// - The hit that damages a ship's last undamaged square is the 'sunk' result: it earns hitPoints +
//   sinkPoints. Every other hit earns hitPoints. Two teams can both hit the same square of a third
//   team's ship: each finds it for itself, each scores. Points are frozen on the shot row, so a later
//   repair never takes them back.
// - Finishing a square under your own damaged ship repairs it: every rival hit there that fired
//   before your completion is patched (repairedAt). Not on a sunk ship.
// - Strike: the four orthogonal neighbours are fired at too (via 'strike'). Sonar: for each rival,
//   is any square of a ship still afloat inside the 3×3 around the square (via 'sonar', hit = yes)?
//   Sonar never says which square, and never scores.
// - Auto-call (targeting 'team'): an empty call slot takes the most-backed suggestion once it has
//   waited `autoCallMinutes`, measured from the LATEST of: the event start, the suggestion's first
//   backer, and the team's last call that fired (when a slot last came free). Dropped calls leave no
//   trace, so they don't restart the clock.

import type { BattleshipRules } from '@/lib/gameModes/rules';

/** The one-line "what to do" for players (gold bar, Discord). */
export const BATTLESHIP_HOW_TO_PLAY = "Do your team's called tiles, each one fires. Suggest the next target on the board.";

export interface Ship {
  len: number;
  /** Top-left square, row * N + col. */
  cell: number;
  vertical: boolean;
}

export type ShotResult = 'hit' | 'miss' | 'sunk';
export type ShotVia = 'shot' | 'strike' | 'sonar';

export interface ShotRow {
  id?: number;
  shooterTeamId: number;
  targetTeamId: number;
  tileId: number;
  cell: number;
  result: ShotResult;
  via: ShotVia;
  firedAt: string;
  repairedAt: string | null;
}

// ── Grid ────────────────────────────────────────────────────────────────────────────────────────

/** The grid side for a board of this many squares: floor(sqrt). 0 when it is too small to play (under 2×2). */
export function gridSide(squareCount: number): number {
  const n = Math.floor(Math.sqrt(Math.max(0, squareCount)));
  return n >= 2 ? n : 0;
}

/** "E5": column letter, row number, as the mockup and the Discord lines say it. */
export function cellName(cell: number, n: number): string {
  const r = Math.floor(cell / n);
  const c = cell % n;
  return `${String.fromCharCode(65 + c)}${r + 1}`;
}

export function shipCells(ship: Ship, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ship.len; i++) out.push(ship.vertical ? ship.cell + i * n : ship.cell + i);
  return out;
}

/** Up, down, left, right, inside the grid. */
export function orthogonalNeighbours(cell: number, n: number): number[] {
  const r = Math.floor(cell / n);
  const c = cell % n;
  const out: number[] = [];
  if (r > 0) out.push(cell - n);
  if (r < n - 1) out.push(cell + n);
  if (c > 0) out.push(cell - 1);
  if (c < n - 1) out.push(cell + 1);
  return out;
}

/** The 3×3 around a square (itself included), inside the grid. */
export function areaAround(cell: number, n: number): number[] {
  const r = Math.floor(cell / n);
  const c = cell % n;
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    const rr = r + dr;
    const cc = c + dc;
    if (rr >= 0 && rr < n && cc >= 0 && cc < n) out.push(rr * n + cc);
  }
  return out;
}

const SHIP_NAMES: Record<number, string> = { 2: 'Sloop', 3: 'Frigate', 4: 'Galleon', 5: "Man-o'-war", 6: 'Flagship' };
export function shipName(len: number): string {
  return SHIP_NAMES[len] ?? `${len}-square ship`;
}

/**
 * The fleet that fits this grid: each ship no longer than the side, and (smallest first) ships
 * dropped until the fleet covers at most half the squares. On a normal 7×7 it is the host's fleet.
 */
export function effectiveFleet(fleet: number[], n: number): number[] {
  if (n < 2) return [];
  const lens = [...fleet].map((l) => Math.max(2, Math.min(l, n))).sort((a, b) => b - a);
  while (lens.length > 1 && lens.reduce((s, l) => s + l, 0) > Math.floor((n * n) / 2)) lens.pop();
  return lens;
}

// ── Fleets ──────────────────────────────────────────────────────────────────────────────────────

/** Read ships from untrusted JSON. Null when it isn't a list of {len, cell, vertical}. */
export function parseShips(raw: unknown): Ship[] | null {
  if (!Array.isArray(raw) || raw.length > 12) return null;
  const out: Ship[] = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') return null;
    const o = s as Record<string, unknown>;
    if (!Number.isInteger(o.len) || !Number.isInteger(o.cell) || typeof o.vertical !== 'boolean') return null;
    out.push({ len: o.len as number, cell: o.cell as number, vertical: o.vertical });
  }
  return out;
}

/** Why a fleet can't stand on this grid, or null when it is fine. */
export function validateFleet(ships: Ship[], fleet: number[], n: number): string | null {
  if (n < 2) return 'This board needs a square grid first.';
  const want = [...fleet].sort((a, b) => b - a);
  const got = ships.map((s) => s.len).sort((a, b) => b - a);
  if (want.length !== got.length || want.some((l, i) => l !== got[i])) return `The fleet must be ships of ${want.join(', ')} squares.`;
  const used = new Set<number>();
  for (const s of ships) {
    if (s.cell < 0 || s.cell >= n * n) return 'A ship is off the board.';
    const r = Math.floor(s.cell / n);
    const c = s.cell % n;
    if (s.vertical ? r + s.len > n : c + s.len > n) return `The ${shipName(s.len)} hangs off the edge.`;
    for (const x of shipCells(s, n)) {
      if (used.has(x)) return 'Two of your ships share a square.';
      used.add(x);
    }
  }
  return null;
}

/** One stable spelling of a layout, so two teammates suggesting the same layout back one suggestion. */
export function layoutKey(ships: Ship[]): string {
  const sorted = [...ships].sort((a, b) => b.len - a.len || a.cell - b.cell || Number(a.vertical) - Number(b.vertical));
  return JSON.stringify(sorted.map((s) => ({ len: s.len, cell: s.cell, vertical: s.vertical })));
}

/** A small seeded generator (mulberry32), so random fleets are repeatable in tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed from a few numbers (event id, team id, a nonce). */
export function seedOf(...parts: number[]): number {
  let h = 2166136261;
  for (const p of parts) {
    h ^= p & 0xffffffff;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function tryLayout(lens: number[], n: number, rng: () => number, noTouch: boolean): Ship[] | null {
  const occ = new Set<number>();
  const ships: Ship[] = [];
  for (const len of lens) {
    let placed = false;
    for (let t = 0; t < 200 && !placed; t++) {
      const vertical = rng() < 0.5;
      const maxR = vertical ? n - len : n - 1;
      const maxC = vertical ? n - 1 : n - len;
      if (maxR < 0 || maxC < 0) continue;
      const r = Math.floor(rng() * (maxR + 1));
      const c = Math.floor(rng() * (maxC + 1));
      const ship = { len, cell: r * n + c, vertical };
      const cells = shipCells(ship, n);
      if (cells.some((x) => occ.has(x))) continue;
      if (noTouch && cells.some((x) => orthogonalNeighbours(x, n).some((y) => occ.has(y)))) continue;
      for (const x of cells) occ.add(x);
      ships.push(ship);
      placed = true;
    }
    if (!placed) return null;
  }
  return ships;
}

/** How spread out a layout is: quarters of the grid it reaches, then how far apart the ships sit. Higher is better. */
export function spreadScore(ships: Ship[], n: number): number {
  const half = n / 2;
  const quarters = new Set<number>();
  const centres = ships.map((s) => {
    const cells = shipCells(s, n);
    for (const x of cells) quarters.add((Math.floor(x / n) < half ? 0 : 2) + ((x % n) < half ? 0 : 1));
    const rs = cells.map((x) => Math.floor(x / n));
    const cs = cells.map((x) => x % n);
    return [rs.reduce((a, b) => a + b, 0) / cells.length, cs.reduce((a, b) => a + b, 0) / cells.length];
  });
  let minDist = n * 2;
  for (let i = 0; i < centres.length; i++) for (let j = i + 1; j < centres.length; j++) {
    minDist = Math.min(minDist, Math.abs(centres[i][0] - centres[j][0]) + Math.abs(centres[i][1] - centres[j][1]));
  }
  return quarters.size * n + minDist;
}

/**
 * A random fleet with a good spread: the best of a couple of dozen random layouts, ships kept from
 * touching where they can be. The same seed gives the same fleet. Null only when the fleet can't fit.
 */
export function randomFleet(fleet: number[], n: number, seed: number): Ship[] | null {
  if (n < 2 || !fleet.length) return null;
  const lens = [...fleet].sort((a, b) => b - a);
  const rng = seededRandom(seed);
  let best: Ship[] | null = null;
  let bestScore = -1;
  for (const noTouch of [true, false]) {
    for (let k = 0; k < 24; k++) {
      const layout = tryLayout(lens, n, rng, noTouch);
      if (!layout) continue;
      const score = spreadScore(layout, n);
      if (score > bestScore) {
        best = layout;
        bestScore = score;
      }
    }
    if (best) return best;
  }
  return null;
}

// ── Damage ──────────────────────────────────────────────────────────────────────────────────────

const DAMAGING = (s: ShotRow) => (s.via === 'shot' || s.via === 'strike') && (s.result === 'hit' || s.result === 'sunk');

export interface ShipState {
  ship: Ship;
  index: number;
  cells: number[];
  /** Squares with a hit that is not repaired. */
  damaged: Set<number>;
  /** Squares with a hit that was repaired. */
  patched: Set<number>;
  sunk: boolean;
  /** Who fired the sinking hit, when it is down. */
  sunkBy: number | null;
  sunkAt: string | null;
}

/** Where each of a team's ships stands, from every shot at that team. */
export function fleetState(ships: Ship[], n: number, shotsOnTeam: ShotRow[]): ShipState[] {
  const damaged = new Set<number>();
  const patched = new Set<number>();
  for (const s of shotsOnTeam) {
    if (!DAMAGING(s)) continue;
    if (s.repairedAt) patched.add(s.cell);
    else damaged.add(s.cell);
  }
  return ships.map((ship, index) => {
    const cells = shipCells(ship, n);
    const d = new Set(cells.filter((c) => damaged.has(c)));
    const p = new Set(cells.filter((c) => patched.has(c) && !damaged.has(c)));
    const sunk = cells.length > 0 && d.size === cells.length;
    let sunkBy: number | null = null;
    let sunkAt: string | null = null;
    if (sunk) {
      const sinking = shotsOnTeam.filter((s) => s.result === 'sunk' && DAMAGING(s) && !s.repairedAt && cells.includes(s.cell));
      const last = sinking.sort((a, b) => b.firedAt.localeCompare(a.firedAt))[0];
      if (last) {
        sunkBy = last.shooterTeamId;
        sunkAt = last.firedAt;
      }
    }
    return { ship, index, cells, damaged: d, patched: p, sunk, sunkBy, sunkAt };
  });
}

/** Ships still afloat. */
export function shipsAfloat(ships: Ship[], n: number, shotsOnTeam: ShotRow[]): number {
  return fleetState(ships, n, shotsOnTeam).filter((s) => !s.sunk).length;
}

/** What one shot at one square of one fleet does. A wreck takes no more hits. */
export function resolveShot(ships: Ship[], n: number, shotsOnTeam: ShotRow[], cell: number): ShotResult {
  const states = fleetState(ships, n, shotsOnTeam);
  const st = states.find((s) => s.cells.includes(cell));
  if (!st || st.sunk) return 'miss';
  const after = new Set(st.damaged);
  after.add(cell);
  return after.size === st.cells.length ? 'sunk' : 'hit';
}

/** Is any square of a ship still afloat within the 3×3 around the square? */
export function sonarPing(ships: Ship[], n: number, shotsOnTeam: ShotRow[], cell: number): boolean {
  const area = new Set(areaAround(cell, n));
  return fleetState(ships, n, shotsOnTeam).some((s) => !s.sunk && s.cells.some((c) => area.has(c)));
}

/**
 * The hit rows a completion repairs: rival hits on this square of one of the team's own ships,
 * fired before the completion, not yet repaired, on a ship that isn't sunk.
 */
export function repairable(ships: Ship[], n: number, shotsOnTeam: ShotRow[], cell: number, completedAtMs: number, stampMs: (s: string) => number | null): ShotRow[] {
  const st = fleetState(ships, n, shotsOnTeam).find((s) => s.cells.includes(cell));
  if (!st || st.sunk) return [];
  return shotsOnTeam.filter((s) => s.cell === cell && DAMAGING(s) && !s.repairedAt && (stampMs(s.firedAt) ?? Infinity) < completedAtMs);
}

// ── The tick's plan ─────────────────────────────────────────────────────────────────────────────

export interface TickCompletion {
  teamId: number;
  tileId: number;
  /** As stored (either timestamp format). */
  completedAt: string;
  ms: number;
}

export interface TickLog {
  kind: 'shot' | 'hit' | 'sunk' | 'repair' | 'sonar' | 'fleet-out';
  teamId: number | null;
  otherTeamId?: number | null;
  tileId?: number | null;
  subject?: string | null;
  text: string;
}

export interface TickInput {
  n: number;
  rules: BattleshipRules;
  /** Board square index by tile id (squares only). */
  cellOfTile: Map<number, number>;
  tileLabel: (tileId: number) => string;
  teamName: (teamId: number) => string;
  fleets: Map<number, Ship[]>;
  /** Every shot row of the event so far (with ids). Mutated: the plan's new rows are pushed in. */
  shots: ShotRow[];
  /** Completions of squares made in the event window, oldest first. */
  completions: TickCompletion[];
  /** Done markers: `${subject}:${teamId}:${tileId}` for 'shot' / 'strike' / 'sonar' already handled. */
  done: Set<string>;
  /** Open calls: subject = tile id as text. */
  openCalls: { id: number; teamId: number; subject: string }[];
  stampMs: (s: string) => number | null;
  /** ISO time for repairedAt on rows this plan patches. */
  nowIso: string;
}

/** One volley a completion fired (a shot or a strike), for the messages: who it hit, what it did. */
export interface FiredVolley {
  shooterTeamId: number;
  tileId: number;
  /** The square that was finished (a strike also fires at its neighbours). */
  cell: number;
  via: 'shot' | 'strike';
  /** The call this shot used up, when it fired through one. */
  calledId: number | null;
  /** Per rival fleet: the best it did there ('sunk' over 'hit' over 'miss'). */
  results: { targetTeamId: number; result: ShotResult }[];
  /** Every hit row, with the ship it struck (for "your Frigate was sunk", "repair open"). */
  hits: { targetTeamId: number; cell: number; result: 'hit' | 'sunk'; shipLen: number }[];
}

export interface TickPlan {
  /** Each volley in order, for Discord and the in-game lines. */
  fired: FiredVolley[];
  newShots: ShotRow[];
  repairs: { id: number; at: string }[];
  resolveCallIds: number[];
  logs: TickLog[];
  sinks: { shooterTeamId: number; targetTeamId: number; len: number; cell: number; tileId: number }[];
  fleetsOut: number[];
}

export const doneKey = (subject: 'shot' | 'strike' | 'sonar', teamId: number, tileId: number) => `${subject}:${teamId}:${tileId}`;

function listNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Everything one tick does with the completions it sees, in completion order: repairs first (a
 * team's own damaged square), then the shot if the square was fired (an open call on it, or every
 * tile in 'every'), then a power-up. Idempotent through `done` and the rows already in `shots`.
 */
export function planTick(input: TickInput): TickPlan {
  const { n, rules, fleets, shots } = input;
  const plan: TickPlan = { fired: [], newShots: [], repairs: [], resolveCallIds: [], logs: [], sinks: [], fleetsOut: [] };
  const afloatBefore = new Map<number, number>();
  for (const [teamId, ships] of fleets) afloatBefore.set(teamId, shipsAfloat(ships, n, shots.filter((s) => s.targetTeamId === teamId)));
  const on = (teamId: number) => shots.filter((s) => s.targetTeamId === teamId);
  const callsLeft = [...input.openCalls];

  const fire = (shooter: number, tileId: number, cells: number[], via: 'shot' | 'strike', at: string, centre: number, calledId: number | null) => {
    const volley: FiredVolley = { shooterTeamId: shooter, tileId, cell: centre, via, calledId, results: [], hits: [] };
    plan.fired.push(volley);
    const hitNames: string[] = [];
    const sunkNames: string[] = [];
    const missNames: string[] = [];
    for (const [target, ships] of fleets) {
      if (target === shooter) continue;
      let any: ShotResult | null = null;
      for (const cell of cells) {
        const mine = on(target).filter((s) => s.shooterTeamId === shooter && s.cell === cell);
        // The unique index is per (shooter, target, square, via); a square already burning from this
        // shooter isn't hit twice.
        if (mine.some((s) => s.via === via) || mine.some((s) => DAMAGING(s) && !s.repairedAt)) continue;
        const result = resolveShot(ships, n, on(target), cell);
        const row: ShotRow = { shooterTeamId: shooter, targetTeamId: target, tileId, cell, result, via, firedAt: at, repairedAt: null };
        shots.push(row);
        plan.newShots.push(row);
        if (result !== 'miss') {
          const struck = ships.find((s) => shipCells(s, n).includes(cell));
          volley.hits.push({ targetTeamId: target, cell, result, shipLen: struck?.len ?? 0 });
          plan.logs.push({ kind: 'hit', teamId: shooter, otherTeamId: target, tileId, subject: cellName(cell, n), text: `${input.teamName(shooter)} hit ${input.teamName(target)} at ${cellName(cell, n)}.` });
        }
        if (result === 'sunk') {
          const ship = ships.find((s) => shipCells(s, n).includes(cell));
          const len = ship?.len ?? 0;
          plan.sinks.push({ shooterTeamId: shooter, targetTeamId: target, len, cell, tileId });
          plan.logs.push({ kind: 'sunk', teamId: shooter, otherTeamId: target, tileId, subject: cellName(cell, n), text: `${input.teamName(shooter)} sank ${input.teamName(target)}'s ${shipName(len)} at ${cellName(cell, n)}.` });
        }
        if (any !== 'sunk' && result !== 'miss') any = result;
        else if (any == null) any = result;
      }
      const name = input.teamName(target);
      if (any != null) volley.results.push({ targetTeamId: target, result: any });
      if (any === 'sunk') sunkNames.push(name);
      else if (any === 'hit') hitNames.push(name);
      else if (any === 'miss') missNames.push(name);
    }
    const where = cells.length === 1 ? cellName(cells[0], n) : `${cellName(cells[0], n)} and around`;
    const parts: string[] = [];
    if (sunkNames.length) parts.push(`sank a ship of ${listNames(sunkNames)}`);
    if (hitNames.length) parts.push(`hit ${listNames(hitNames)}`);
    if (missNames.length) parts.push(`splash on ${listNames(missNames)}`);
    const verb = via === 'strike' ? 'struck' : 'fired at';
    plan.logs.push({
      kind: 'shot',
      teamId: shooter,
      tileId,
      subject: via,
      text: `${input.teamName(shooter)} ${verb} ${where} (${input.tileLabel(tileId)}): ${parts.length ? parts.join(', ') : 'no rival fleets to hit'}.`,
    });
  };

  for (const c of input.completions) {
    const cell = input.cellOfTile.get(c.tileId);
    if (cell == null) continue;
    const at = new Date(c.ms).toISOString();

    // 1. Repairs: this square under the team's own damaged ship.
    const own = fleets.get(c.teamId);
    if (rules.repairs && own) {
      for (const row of repairable(own, n, on(c.teamId), cell, c.ms, input.stampMs)) {
        row.repairedAt = at;
        if (row.id != null) plan.repairs.push({ id: row.id, at });
        plan.logs.push({ kind: 'repair', teamId: c.teamId, otherTeamId: row.shooterTeamId, tileId: c.tileId, subject: cellName(cell, n), text: `${input.teamName(c.teamId)} patched ${cellName(cell, n)} (${input.tileLabel(c.tileId)}).` });
      }
    }

    // 2. The shot.
    if (!input.done.has(doneKey('shot', c.teamId, c.tileId))) {
      let fired = rules.targeting === 'every';
      let calledId: number | null = null;
      if (!fired) {
        const i = callsLeft.findIndex((k) => k.teamId === c.teamId && k.subject === String(c.tileId));
        if (i >= 0) {
          fired = true;
          calledId = callsLeft[i].id;
          plan.resolveCallIds.push(callsLeft[i].id);
          callsLeft.splice(i, 1);
        }
      }
      if (fired) {
        fire(c.teamId, c.tileId, [cell], 'shot', at, cell, calledId);
        input.done.add(doneKey('shot', c.teamId, c.tileId));
      }
    }

    // 3. A power-up on the tile, whether or not it was called.
    const power = rules.powerUps[String(c.tileId)];
    if (power === 'strike' && !input.done.has(doneKey('strike', c.teamId, c.tileId))) {
      fire(c.teamId, c.tileId, orthogonalNeighbours(cell, n), 'strike', at, cell, null);
      input.done.add(doneKey('strike', c.teamId, c.tileId));
    }
    if (power === 'sonar' && !input.done.has(doneKey('sonar', c.teamId, c.tileId))) {
      const near: string[] = [];
      const clear: string[] = [];
      for (const [target, ships] of fleets) {
        if (target === c.teamId) continue;
        if (on(target).some((s) => s.shooterTeamId === c.teamId && s.cell === cell && s.via === 'sonar')) continue;
        const ping = sonarPing(ships, n, on(target), cell);
        const row: ShotRow = { shooterTeamId: c.teamId, targetTeamId: target, tileId: c.tileId, cell, result: ping ? 'hit' : 'miss', via: 'sonar', firedAt: at, repairedAt: null };
        shots.push(row);
        plan.newShots.push(row);
        (ping ? near : clear).push(input.teamName(target));
      }
      const bits = [near.length ? `ships near for ${listNames(near)}` : '', clear.length ? `nothing near for ${listNames(clear)}` : ''].filter(Boolean);
      plan.logs.push({ kind: 'sonar', teamId: c.teamId, tileId: c.tileId, subject: 'sonar', text: `Sonar at ${cellName(cell, n)}: ${bits.length ? bits.join(', ') : 'no rival fleets'}.` });
      input.done.add(doneKey('sonar', c.teamId, c.tileId));
    }
  }

  for (const [teamId, ships] of fleets) {
    const before = afloatBefore.get(teamId) ?? 0;
    if (before > 0 && shipsAfloat(ships, n, on(teamId)) === 0) {
      plan.fleetsOut.push(teamId);
      plan.logs.push({ kind: 'fleet-out', teamId, text: `${input.teamName(teamId)} have no ships left afloat.` });
    }
  }
  return plan;
}

/** Teams with at least one ship afloat. */
export function teamsAfloat(fleets: Map<number, Ship[]>, n: number, shots: ShotRow[]): number[] {
  return [...fleets].filter(([teamId, ships]) => shipsAfloat(ships, n, shots.filter((s) => s.targetTeamId === teamId)) > 0).map(([t]) => t);
}

/** End now? Only with 2+ fleets on the water and at most one still afloat. */
export function shouldEndWhenSunk(rules: BattleshipRules, fleets: Map<number, Ship[]>, n: number, shots: ShotRow[]): boolean {
  if (!rules.endWhenSunk || fleets.size < 2) return false;
  return teamsAfloat(fleets, n, shots).length <= 1;
}

// ── Auto-call ───────────────────────────────────────────────────────────────────────────────────

/**
 * The suggestions an empty call slot takes now (targeting 'team'): most-backed first, each one only
 * once it has waited `autoCallMinutes` since the later of its first backer and `freeSinceMs`.
 * `blocked`: subjects that can't be called (done, already called).
 */
export function autoCallPicks(args: {
  callsAtOnce: number;
  autoCallMinutes: number;
  openCount: number;
  tallies: { subject: string; backers: number; firstAt: string }[];
  blocked: Set<string>;
  freeSinceMs: number;
  nowMs: number;
  stampMs: (s: string) => number | null;
}): string[] {
  if (args.autoCallMinutes <= 0) return [];
  const free = args.callsAtOnce - args.openCount;
  if (free <= 0) return [];
  const waitMs = args.autoCallMinutes * 60_000;
  const out: string[] = [];
  const ranked = [...args.tallies].sort((a, b) => b.backers - a.backers || a.firstAt.localeCompare(b.firstAt));
  for (const t of ranked) {
    if (out.length >= free) break;
    if (t.backers < 1 || args.blocked.has(t.subject)) continue;
    const from = Math.max(args.freeSinceMs, args.stampMs(t.firstAt) ?? Infinity);
    if (from + waitMs <= args.nowMs) out.push(t.subject);
  }
  return out;
}

// ── Points and awards ───────────────────────────────────────────────────────────────────────────

/** Bonus points per shooter: hitPoints a hit, + sinkPoints for the sinking hit. Sonar never scores. */
export function bonusFromShots(shots: Pick<ShotRow, 'shooterTeamId' | 'result' | 'via'>[], rules: Pick<BattleshipRules, 'hitPoints' | 'sinkPoints'>): Record<number, number> {
  const out: Record<number, number> = {};
  for (const s of shots) {
    if (s.via === 'sonar' || s.result === 'miss') continue;
    const p = rules.hitPoints + (s.result === 'sunk' ? rules.sinkPoints : 0);
    out[s.shooterTeamId] = (out[s.shooterTeamId] ?? 0) + p;
  }
  for (const k of Object.keys(out)) if (out[Number(k)] === 0) delete out[Number(k)];
  return out;
}

/** Hits (and shots) per team, for the standings strip. */
export function hitCounts(shots: Pick<ShotRow, 'shooterTeamId' | 'result' | 'via'>[]): Map<number, { hits: number; shots: number; sinks: number }> {
  const out = new Map<number, { hits: number; shots: number; sinks: number }>();
  for (const s of shots) {
    if (s.via === 'sonar') continue;
    const r = out.get(s.shooterTeamId) ?? { hits: 0, shots: 0, sinks: 0 };
    r.shots += 1;
    if (s.result !== 'miss') r.hits += 1;
    if (s.result === 'sunk') r.sinks += 1;
    out.set(s.shooterTeamId, r);
  }
  return out;
}

export interface BattleshipAwards {
  /** Most hits; ties go to the better hit rate, then the lower team id. */
  sharpshooter: { teamId: number; hits: number; shots: number } | null;
  /** The one team still afloat; if several, the most squares undamaged; if none, whose last ship went down last. */
  lastAfloat: { teamId: number; afloat: number; teamsAfloat: number } | null;
}

export function battleshipAwards(shots: ShotRow[], fleets: Map<number, Ship[]>, n: number): BattleshipAwards {
  const counts = [...hitCounts(shots)].filter(([, c]) => c.hits > 0);
  counts.sort(([ta, a], [tb, b]) => b.hits - a.hits || b.hits / b.shots - a.hits / a.shots || ta - tb);
  const sharpshooter = counts.length ? { teamId: counts[0][0], hits: counts[0][1].hits, shots: counts[0][1].shots } : null;

  let lastAfloat: BattleshipAwards['lastAfloat'] = null;
  const rows = [...fleets].map(([teamId, ships]) => {
    const st = fleetState(ships, n, shots.filter((s) => s.targetTeamId === teamId));
    const afloat = st.filter((s) => !s.sunk);
    const intact = afloat.reduce((sum, s) => sum + s.cells.length - s.damaged.size, 0);
    const lastSunk = st.map((s) => s.sunkAt ?? '').sort().pop() ?? '';
    return { teamId, afloat: afloat.length, intact, lastSunk };
  });
  const floating = rows.filter((r) => r.afloat > 0).sort((a, b) => b.intact - a.intact || b.afloat - a.afloat || a.teamId - b.teamId);
  if (floating.length) lastAfloat = { teamId: floating[0].teamId, afloat: floating[0].afloat, teamsAfloat: floating.length };
  else if (rows.length) {
    const r = [...rows].sort((a, b) => b.lastSunk.localeCompare(a.lastSunk) || a.teamId - b.teamId)[0];
    lastAfloat = { teamId: r.teamId, afloat: 0, teamsAfloat: 0 };
  }
  return { sharpshooter, lastAfloat };
}

/** One player's part in the battle, for the recap. */
export interface BattleshipCredit {
  /** Hits (and sinks) fired by squares they finished, one per rival fleet struck. */
  hits: number;
  /** Squares of their own team's ships they patched by finishing them. */
  repairs: number;
}

/**
 * Credit the battle to whoever finished the square that did it (`finisherOf` keyed `team:tile`):
 * a hit to the finisher of the shooter's tile, a repair to the finisher of the patched square on the
 * repairing team. Sonar pings credit nobody. One completion patching a square hit by several rivals
 * is one repair. Pure.
 */
export function battleshipCredits(
  shots: Pick<ShotRow, 'shooterTeamId' | 'targetTeamId' | 'tileId' | 'cell' | 'result' | 'via' | 'repairedAt'>[],
  finisherOf: ReadonlyMap<string, number | null>,
  tileOfCell: ReadonlyMap<number, number>,
): Map<number, BattleshipCredit> {
  const out = new Map<number, BattleshipCredit>();
  const credit = (who: number | null | undefined, f: (c: BattleshipCredit) => void) => {
    if (who == null) return;
    const c = out.get(who) ?? { hits: 0, repairs: 0 };
    f(c);
    out.set(who, c);
  };
  const patched = new Set<string>();
  for (const s of shots) {
    if (s.via === 'sonar') continue;
    if (s.result === 'hit' || s.result === 'sunk') credit(finisherOf.get(`${s.shooterTeamId}:${s.tileId}`), (c) => { c.hits += 1; });
    if (DAMAGING(s as ShotRow) && s.repairedAt) {
      const key = `${s.targetTeamId}:${s.cell}:${s.repairedAt}`;
      if (patched.has(key)) continue;
      patched.add(key);
      const tile = tileOfCell.get(s.cell);
      if (tile != null) credit(finisherOf.get(`${s.targetTeamId}:${tile}`), (c) => { c.repairs += 1; });
    }
  }
  return out;
}

// ── What a viewer may see ───────────────────────────────────────────────────────────────────────

export interface ShotView {
  id: number;
  /** Null when the standings curtain hides who fired (a hit on your own fleet). */
  shooterTeamId: number | null;
  targetTeamId: number;
  tileId: number;
  cell: number;
  result: ShotResult;
  via: ShotVia;
  firedAt: string;
  repaired: boolean;
}

/**
 * The shots a viewer may see. Shots and strikes are public (they reveal no more than the board
 * already does); sonar is for the team that pinged and staff. Under the standings curtain a viewer
 * sees their own team's shots, and hits on their own fleet with the shooter left out.
 */
export function shotsForViewer(
  shots: (ShotRow & { id: number })[],
  viewer: { teamId: number | null; staff: boolean; canSee: (teamId: number) => boolean },
): ShotView[] {
  const out: ShotView[] = [];
  for (const s of shots) {
    if (s.via === 'sonar' && !viewer.staff && s.shooterTeamId !== viewer.teamId) continue;
    let shooter: number | null = s.shooterTeamId;
    if (!viewer.canSee(s.shooterTeamId)) {
      if (viewer.teamId == null || s.targetTeamId !== viewer.teamId) continue;
      shooter = null;
    }
    out.push({ id: s.id, shooterTeamId: shooter, targetTeamId: s.targetTeamId, tileId: s.tileId, cell: s.cell, result: s.result, via: s.via, firedAt: s.firedAt, repaired: !!s.repairedAt });
  }
  return out;
}

/** The ships of a rival anyone may see: the sunk ones. */
export function publicWrecks(ships: Ship[], n: number, shotsOnTeam: ShotRow[]): Ship[] {
  return fleetState(ships, n, shotsOnTeam).filter((s) => s.sunk).map((s) => s.ship);
}
