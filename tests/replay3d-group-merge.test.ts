// Group view's engine (lib/replay3d/groupMerge): several live tapes lined up on the game tick, who is who,
// one scene merged for the chosen POV, and a teammate taken out entirely. The tapes are simulated from one
// "server" so the right answer is known: every client gets its own clock offset, jitter, game-cycle origin,
// missed ticks and view range.
//
// Run: npx tsx --test tests/replay3d-group-merge.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { alignPair, alignTapes, keyByName, keysByName, mergeForPov, orbsOf, sceneEdge, selfKeys, stripPlayer, tickNumbers, type GroupTape } from '../src/lib/replay3d/groupMerge.ts';

/** mulberry32: a seeded random, so every run is the same. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ServerActor {
  key: string;
  npc: number;
  x: number[];
  y: number[];
  hp: number[];
}

interface World {
  ticks: number;
  actors: ServerActor[];
  players: string[];
  names: Map<string, string>;
}

/** A raid room: `nPlayers` players (p10, p11, ...) and a few NPCs wandering for `ticks` ticks. */
function world(seed: number, ticks = 160, nPlayers = 5, nNpcs = 6, still = false): World {
  const r = rng(seed);
  const actors: ServerActor[] = [];
  const players: string[] = [];
  const names = new Map<string, string>();
  const make = (key: string, npc: number) => {
    const a: ServerActor = { key, npc, x: [3170 + Math.floor(r() * 12)], y: [4420 + Math.floor(r() * 12)], hp: [30] };
    for (let t = 1; t < ticks; t++) {
      const move = !still && r() < 0.55;
      a.x.push(a.x[t - 1] + (move ? Math.floor(r() * 3) - 1 : 0));
      a.y.push(a.y[t - 1] + (move ? Math.floor(r() * 3) - 1 : 0));
      a.hp.push(!still && r() < 0.1 ? Math.max(0, a.hp[t - 1] - 1) : a.hp[t - 1]);
    }
    actors.push(a);
  };
  for (let i = 0; i < nPlayers; i++) {
    const key = `p${10 + i}`;
    players.push(key);
    names.set(key, ['Moys', 'Iron Tavi', 'Saltmarsh', 'Kettle', 'Rune Pike', 'Gilded Oak', 'Lynx Ash', 'Mossbeard'][i]);
    make(key, -1);
  }
  for (let i = 0; i < nNpcs; i++) make(`n${200 + i}`, 8360 + i);
  return { ticks, actors, players, names };
}

interface ClientOpts {
  clockMs: number;
  gcOrigin: number;
  skip: number;
  trueTiles: boolean;
  names: boolean;
  /** Server tick the tape starts at. */
  from: number;
  to: number;
  range: number;
}

/** What one player's client records of the world: a tape, with the server tick behind each frame. */
function client(w: World, who: string, seed: number, o: Partial<ClientOpts> = {}): { tape: GroupTape; server: number[] } {
  const r = rng(seed);
  const opt: ClientOpts = { clockMs: 1_765_500_000_000 + Math.round((r() - 0.5) * 8000), gcOrigin: Math.floor(r() * 1e6), skip: 0.03, trueTiles: true, names: true, from: 0, to: w.ticks - 1, range: 30, ...o };
  const frames: unknown[][] = [];
  const server: number[] = [];
  const me = w.actors.find((a) => a.key === who)!;
  for (let t = opt.from; t <= opt.to; t++) {
    if (t > opt.from && r() < opt.skip) continue;
    const ms = opt.clockMs + t * 600 + Math.round((r() - 0.5) * 80);
    const gc = opt.gcOrigin + t * 30 + Math.round((r() - 0.5) * 6);
    const actors: unknown[][] = [];
    for (const a of w.actors) {
      const near = Math.max(Math.abs(a.x[t] - me.x[t]), Math.abs(a.y[t] - me.y[t])) <= opt.range;
      if (!near) continue;
      // The drawn spot: where the client has it part way along this tick's step.
      const f = r();
      const px = t > 0 ? a.x[t - 1] + (a.x[t] - a.x[t - 1]) * f : a.x[t];
      const py = t > 0 ? a.y[t - 1] + (a.y[t] - a.y[t - 1]) * f : a.y[t];
      const row: unknown[] = [a === me ? 'me' : a.key, a.npc, Math.round(px * 128 + 64), Math.round(py * 128 + 64), 0, -1, 808, -1, a.hp[t], 30, null];
      if (opt.trueTiles) row.push(((a.x[t] & 0xffff) << 16) | (a.y[t] & 0xffff));
      actors.push(row);
    }
    const ui: Record<string, unknown> = { orbs: [99 - (t % 7), 99, 70 - (t % 5), 70, 100, 100] };
    if (opt.names && t % 10 === 0) ui.pi = Object.fromEntries(w.players.filter((p) => p !== who).map((p) => [p, `4,0,-1,-1,${w.names.get(p)}`]));
    frames.push([ms, 0, actors, [], [], ui, gc]);
    server.push(t);
  }
  return { tape: { id: `s-${who}`, name: w.names.get(who)!, frames, ticks: tickNumbers(frames), looks: { me: [1, 2, 3], ...Object.fromEntries(w.players.map((p) => [p, [p]])) } }, server };
}

/** Whether every tape's group ticks are the server's ticks plus one constant (exact alignment). */
function exact(tapes: { tape: GroupTape; server: number[] }[], shift: Map<string, number>): boolean {
  let off: number | null = null;
  for (const { tape, server } of tapes)
    for (let i = 0; i < tape.ticks.length; i++) {
      const d = tape.ticks[i] + (shift.get(tape.id) ?? NaN) - server[i];
      if (off == null) off = d;
      else if (d !== off) return false;
    }
  return true;
}

test('tick numbers follow the game cycle, a missed tick leaves a gap, never a shift', () => {
  const f = (ms: number, gc: number) => [ms, 0, [], [], [], null, gc];
  assert.deepEqual(tickNumbers([f(0, 100), f(610, 131), f(1790, 189), f(2400, 221)]), [0, 1, 3, 4]);
  // No cycles: by the clock.
  assert.deepEqual(tickNumbers([[0, 0, []], [590, 0, []], [1830, 0, []]]), [0, 1, 3]);
  // Going on from a held frame.
  assert.deepEqual(tickNumbers([f(1200, 160)], 7, f(600, 130)), [8]);
});

test('alignment: exact on the game tick across 200 simulated raids (clocks up to 8 s apart, jitter, missed ticks)', () => {
  let ok = 0;
  const runs = 200;
  for (let seed = 1; seed <= runs; seed++) {
    const w = world(seed);
    const tapes = w.players.slice(0, 4).map((p, i) => client(w, p, seed * 31 + i));
    const al = alignTapes(tapes.map((t) => t.tape));
    if (exact(tapes, al.shift) && [...al.scene.values()].every((s) => s === 0)) ok++;
  }
  assert.equal(ok, runs, `${ok}/${runs} exact`);
});

test('alignment without true tiles (older tapes): the drawn tile still lines up on the tick', () => {
  let ok = 0;
  const runs = 100;
  for (let seed = 1; seed <= runs; seed++) {
    const w = world(seed + 1000);
    const tapes = w.players.slice(0, 3).map((p, i) => client(w, p, seed * 17 + i, { trueTiles: false }));
    if (exact(tapes, alignTapes(tapes.map((t) => t.tape)).shift)) ok++;
  }
  assert.equal(ok, runs, `${ok}/${runs} exact`);
});

test('alignment: a short join window (20 ticks) is enough', () => {
  let ok = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const w = world(seed + 2000, 40);
    const tapes = [client(w, 'p10', seed, { from: 10, to: 30 }), client(w, 'p11', seed + 9, { from: 12, to: 32 })];
    if (exact(tapes, alignTapes(tapes.map((t) => t.tape)).shift)) ok++;
  }
  assert.equal(ok, 100, `${ok}/100 exact`);
});

test('nothing moving: one place by shared actors on the same tiles, placed by the clocks; a tick shift found earlier is kept', () => {
  const w = world(7, 60, 3, 3, true);
  const a = client(w, 'p10', 1);
  const b = client(w, 'p11', 2);
  const p = alignPair(a.tape, b.tape);
  assert.equal(p.linked, true);
  assert.equal(p.exact, false);
  const al = alignTapes([a.tape, b.tape]);
  assert.equal(al.scene.get(a.tape.id), al.scene.get(b.tape.id), 'one scene');
  // Moving earlier: found on the tick; then a still stretch keeps that shift, not the clocks' guess.
  const mw = world(8);
  const ma = client(mw, 'p10', 3, { clockMs: 1_765_500_000_000 });
  const mb = client(mw, 'p11', 4, { clockMs: 1_765_500_000_000 + 4_100 });
  const first = alignTapes([ma.tape, mb.tape]);
  assert.ok(first.quality.get(first.ref === ma.tape.id ? mb.tape.id : ma.tape.id)!.exact);
  const sa = client(w, 'p10', 5, { clockMs: 1_765_500_000_000 });
  const sb = client(w, 'p11', 6, { clockMs: 1_765_500_000_000 + 4_100 });
  const quiet = alignTapes([{ ...sa.tape, id: ma.tape.id }, { ...sb.tape, id: mb.tape.id }], { ref: first.ref, prior: first });
  const other = first.ref === ma.tape.id ? mb.tape.id : ma.tape.id;
  assert.equal(quiet.shift.get(other), first.shift.get(other));
});

test('somewhere else (another world or instance): no shared actors, its own scene', () => {
  const w1 = world(11);
  const w2 = world(12);
  // Same keys, different world: p10 there is someone else.
  const a = client(w1, 'p10', 1);
  const b = client(w2, 'p11', 2);
  const al = alignTapes([a.tape, b.tape]);
  assert.notEqual(al.scene.get(a.tape.id), al.scene.get(b.tape.id));
  const m = mergeForPov([a.tape, b.tape], al, a.tape.id)!;
  // Only a's own world: b's actors never mixed in.
  const keys = new Set(m.frames.flatMap((f) => (f[2] as unknown[][]).map((x) => x[0])));
  assert.ok(!keys.has('me@s-p11'));
});

test('who is who: by Player Indicators name, else by standing on their tile', () => {
  const w = world(21);
  const named = w.players.slice(0, 3).map((p, i) => client(w, p, 50 + i));
  const al = alignTapes(named.map((t) => t.tape));
  assert.deepEqual([...al.self.entries()], named.map((t, i) => [t.tape.id, w.players[i]]));
  assert.equal(keyByName(named[0].tape, 'iron  tavi'), 'p11');
  const nameless = w.players.slice(0, 3).map((p, i) => client(w, p, 60 + i, { names: false }));
  const al2 = alignTapes(nameless.map((t) => t.tape));
  assert.deepEqual([...selfKeys(nameless.map((t) => t.tape), al2).entries()], nameless.map((t, i) => [t.tape.id, w.players[i]]));
});

test('merge for a POV: their HUD and me; everyone the others saw; each streamer from their own tape', () => {
  const w = world(31);
  // p10 sees only what is close; p11 sees everything.
  const a = client(w, 'p10', 1, { range: 3 });
  const b = client(w, 'p11', 2, { range: 40 });
  const tapes = [a.tape, b.tape];
  const al = alignTapes(tapes);
  assert.ok(exact([a, b], al.shift));
  const m = mergeForPov(tapes, al, a.tape.id)!;
  assert.ok(m.frames.length > 100);
  const last = m.frames[m.frames.length - 1];
  const keys = (last[2] as unknown[][]).map((x) => x[0]).sort();
  // Everything b saw is in a's scene: b as p11 (from b's own tape), every NPC, the other players; a is `me`.
  assert.ok(keys.includes('me'));
  assert.ok(keys.includes('p11'));
  assert.ok(!keys.includes('p10'), 'the POV is only ever `me`');
  for (const n of ['n200', 'n201', 'n202', 'n203', 'n204', 'n205']) assert.ok(keys.includes(n), n);
  // p11 drawn where b's own client had itself, wearing b's look under its own name.
  const g = m.ticks[m.ticks.length - 1];
  const bi = b.tape.ticks.findIndex((t) => t + al.shift.get(b.tape.id)! === g);
  const bMe = (b.tape.frames[bi][2] as unknown[][]).find((x) => x[0] === 'me')!;
  const p11 = (last[2] as unknown[][]).find((x) => x[0] === 'p11')!;
  assert.equal(p11[2], bMe[2]);
  assert.equal(p11[3], bMe[3]);
  assert.equal(p11[10], 'g1/me');
  assert.deepEqual(m.looks['g1/me'], [1, 2, 3]);
  // The HUD is a's only: the first frame carries it whole, later ones a's own patches (or none).
  assert.ok((m.frames[0][5] as { orbs?: unknown }).orbs);
  // The clock is the group's: 600 ms a tick, the same whoever is the POV.
  const mb = mergeForPov(tapes, al, b.tape.id)!;
  const at = (r: typeof m, tick: number) => r.frames[r.ticks.indexOf(tick)]?.[0];
  assert.equal(at(m, g), at(mb, g));
  assert.equal(m.frames[1][0] as number, (m.frames[0][0] as number) + 600);
  // In b's POV, a is p10 (from a's own tape) and b is me.
  const bk = (mb.frames[mb.frames.length - 1][2] as unknown[][]).map((x) => x[0]);
  assert.ok(bk.includes('p10') && bk.includes('me') && !bk.includes('p11'));
});

test('merge plays only to the tick every current tape has reached; a stopped one no longer holds it', () => {
  const w = world(41);
  const a = client(w, 'p10', 1, { to: 150 });
  const b = client(w, 'p11', 2, { to: 140 });
  const al = alignTapes([a.tape, b.tape]);
  const m = mergeForPov([a.tape, b.tape], al, a.tape.id)!;
  const lastB = b.tape.ticks[b.tape.ticks.length - 1] + al.shift.get(b.tape.id)!;
  assert.equal(m.ticks[m.ticks.length - 1], lastB, 'held to b');
  const c = client(w, 'p11', 2, { to: 100 });
  const al2 = alignTapes([a.tape, c.tape]);
  const lastA = a.tape.ticks[a.tape.ticks.length - 1] + al2.shift.get(a.tape.id)!;
  assert.equal(sceneEdge([a.tape, c.tape], al2, 0), lastA, 'c stopped 50 ticks back: a plays on');
});

test('a teammate taken out: their actor, name, hits and chat gone; nobody else touched', () => {
  const w = world(51);
  const a = client(w, 'p10', 1);
  const f = a.tape.frames;
  (f[0][5] as Record<string, unknown>).chat = [[2, 'Iron Tavi', 'gl'], [2, 'Kettle', 'hi']];
  (f[0][3] as unknown[]).push(['p11', 5, 1], ['n200', 3, 1]);
  (f[0][4] as unknown[]).push([1, 'p11', 'n200'], [1, 'p12', 'n200']);
  const gone = stripPlayer(f, 'p11', 'Iron Tavi');
  assert.ok(gone > 100);
  for (const fr of f) {
    assert.ok(!(fr[2] as unknown[][]).some((x) => x[0] === 'p11'));
    const pi = (fr[5] as Record<string, Record<string, string>>).pi;
    if (pi) assert.ok(!('p11' in pi) && 'p12' in pi);
  }
  assert.deepEqual((f[0][5] as { chat: unknown[] }).chat, [[2, 'Kettle', 'hi']]);
  assert.deepEqual(f[0][3], [['n200', 3, 1]]);
  assert.deepEqual(f[0][4], [[1, 'p12', 'n200']]);
  // By name alone (no key known): found from the tape's own names.
  const b = client(w, 'p12', 2);
  stripPlayer(b.tape.frames, null, 'Moys');
  assert.ok(b.tape.frames.filter((fr) => (fr[5] as { pi?: unknown })?.pi).every((fr) => !(fr[2] as unknown[][]).some((x) => x[0] === 'p10')));
});

test('a hidden teammate named only in the key frame (`pi`) is stripped from every frame, and from batches that name nobody', () => {
  const w = world(52);
  const b = client(w, 'p12', 2);
  const frames = b.tape.frames;
  // As Reel sends it: `pi` whole on the key frame (the first), never again while nothing changes.
  for (const fr of frames.slice(1)) if (fr[5] && typeof fr[5] === 'object') delete (fr[5] as Record<string, unknown>).pi;
  assert.ok((frames[0][5] as { pi?: Record<string, string> }).pi, 'the key frame names them');
  assert.ok(frames.slice(1).some((fr) => (fr[2] as unknown[][]).some((x) => x[0] === 'p10')), 'they stand in later frames');
  // The join (with the key frame) and a later batch (no names), as the group feed sends them.
  const join = frames.slice(0, 40);
  const batch = frames.slice(40);
  const keys = new Set([...keysByName(join, 'Moys'), ...keysByName(batch, 'Moys')]);
  assert.deepEqual([...keys], ['p10']);
  for (const list of [join, batch]) stripPlayer(list, [...keys], 'Moys');
  for (const fr of frames) {
    assert.ok(!(fr[2] as unknown[][]).some((x) => x[0] === 'p10'));
    assert.ok(!(fr[3] as unknown[][]).some((x) => x[0] === 'p10'));
  }
  // One list alone with the name in its first frame: stripped all through, not only where named.
  const c = client(w, 'p12', 2);
  for (const fr of c.tape.frames.slice(1)) if (fr[5] && typeof fr[5] === 'object') delete (fr[5] as Record<string, unknown>).pi;
  stripPlayer(c.tape.frames, null, 'Moys');
  assert.ok(c.tape.frames.every((fr) => !(fr[2] as unknown[][]).some((x) => x[0] === 'p10')));
});

test('HP and prayer for the POV switcher, from each tape\'s own orbs', () => {
  const w = world(61);
  const a = client(w, 'p10', 1);
  const o = orbsOf(a.tape)!;
  assert.equal(o.maxHp, 99);
  assert.equal(o.maxPrayer, 70);
  assert.equal(orbsOf({ frames: [] }), null);
});
