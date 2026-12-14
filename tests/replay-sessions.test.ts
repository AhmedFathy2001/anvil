// Run: npx tsx --test tests/replay-sessions.test.ts (pure: no database, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MOMENTS_VERSION,
  SESSION_EXTENDED_MS,
  SESSION_IDLE_STOP_MS,
  SESSION_LOGGED_OUT_MS,
  SESSION_PART_MS,
  chunkActiveAt,
  partVerdict,
  sessionPartChunks,
  bossNpc,
  foldedKills,
  SESSION_MAX_CHUNKS,
  SESSION_MAX_MS,
  SESSION_RETENTION_MS,
  SESSION_WINDOW_MAX_MS,
  assembleWindow,
  WINDOW_CHAT_LINES,
  chunkAllowed,
  chunkAreas,
  chunkSummary,
  chunkToaLevel,
  hasAreas,
  momentsCurrent,
  notableNpc,
  sessionAreas,
  clampWindow,
  isSessionToken,
  parseSessionToken,
  sessionLength,
  sessionLive,
  sessionMoments,
  sessionName,
  sessionRaidOf,
  sessionsToEvict,
  toaRaidOf,
  type LooseReplay,
} from '../src/lib/replaySessionRules.ts';

const NOW = 1_800_000_000_000;
const actor = (key: string, npc: number, hp = 30, look: string | null = null) => {
  const a: unknown[] = [key, npc, 0, 0, 0, -1, -1, -1, hp, 30];
  if (look) a.push(look);
  return a;
};

test('token: the plugin’s session token parses; a clip token never reads as one', () => {
  const start = NOW - 60_000;
  assert.deepEqual(parseSessionToken(`s${start}.0.0.`, NOW), { startMs: start, seq: 0, end: false, raid: null });
  assert.deepEqual(parseSessionToken(`s${start}.12.1.toa-entry`, NOW), { startMs: start, seq: 12, end: true, raid: 'toa-entry' });
  assert.equal(parseSessionToken(`s${start}.0.0.barrows`, NOW), null, 'only the raids the plugin names');
  assert.equal(parseSessionToken(`s${start}.${SESSION_MAX_CHUNKS}.0.`, NOW), null, 'past the chunk count');
  assert.equal(parseSessionToken(`s${NOW + 2 * 86_400_000}.0.0.`, NOW), null, 'from the future');
  assert.equal(parseSessionToken(`s${NOW - SESSION_RETENTION_MS - 1}.0.0.`, NOW), null, 'older than retention');
  assert.equal(parseSessionToken(`s${start}.0.0.cox; drop`, NOW), null);
  // A clip's token is 24 random bytes as base64url: no dot, ever.
  assert.equal(isSessionToken('sAbC_-xyz0123456789abcdefABCDEF01'), false);
  assert.equal(isSessionToken(`s${start}.0.0.`), true);
});

test('chunk: its span and big moments are read; out-of-order or out-of-session ticks are refused', () => {
  const start = NOW;
  const r: LooseReplay = {
    v: 1,
    frames: [
      [start + 600, 0, [actor('me', -1), actor('n1', 50)], [], []],
      [start + 1200, 0, [actor('me', -1), actor('n1', 50, 10)], [['n1', 55, 1]], []],
      [start + 1800, 0, [actor('me', -1), actor('n1', 50, 0)], [['n1', 3, 1]], []],
    ],
  };
  const s = chunkSummary(r, start);
  assert.ok(typeof s !== 'string');
  assert.equal(s.fromMs, start + 600);
  assert.equal(s.toMs, start + 1800);
  assert.equal(s.ticks, 3);
  // The 55 hit and the kill; the 3 hit is too small for the overview.
  assert.deepEqual(
    s.moments.map((m) => [m[0], m[1]]),
    [
      [start + 1200, 'hit'],
      [start + 1800, 'kill'],
      // Where the player stood at the first tick (the test actor's tile).
      [start + 600, 'area'],
      // How the moments were read (chunks read by an older version are read again).
      [start + 600, 'v'],
    ],
  );
  assert.equal(momentsCurrent(s.moments), true);
  assert.equal(momentsCurrent([[1, 'kill', 'x', null], [1, 'area', '', 5]]), false);
  assert.equal(momentsCurrent([[1, 'v', '', MOMENTS_VERSION - 1]]), false);
  assert.equal(chunkSummary({ v: 1, frames: [[start + 5], [start + 1]] }, start), 'Ticks out of order');
  assert.equal(chunkSummary({ v: 1, frames: [[start + SESSION_MAX_MS + 1]] }, start), 'Outside the session');
  assert.equal(chunkSummary({ v: 1, frames: [['x']] }, start), 'Ticks out of order');
  assert.equal(chunkSummary({ v: 1, frames: [] }, start), 'No ticks');
});

test('chunks: none after the plugin’s last; late ones before it still land', () => {
  assert.equal(chunkAllowed(5, null), true);
  assert.equal(chunkAllowed(5, 7), true);
  assert.equal(chunkAllowed(7, 7), true);
  assert.equal(chunkAllowed(8, 7), false);
  assert.equal(chunkAllowed(-1, null), false);
  assert.equal(chunkAllowed(SESSION_MAX_CHUNKS, null), false);
});

test('window: kept inside the session and at most 5 minutes', () => {
  assert.deepEqual(clampWindow(-50, 1000, 60_000), { from: 0, to: 1000 });
  assert.deepEqual(clampWindow(0, 3_600_000, 3_600_000), { from: 0, to: SESSION_WINDOW_MAX_MS });
  assert.deepEqual(clampWindow(50_000, 90_000, 60_000), { from: 50_000, to: 60_000 });
  assert.equal(clampWindow(60_000, 70_000, 60_000), null);
  assert.equal(clampWindow(NaN, 10, 60_000), null);
});

test('assemble: the window’s first tick carries the interface built up before it, minus one-tick entries', () => {
  const a: LooseReplay = {
    v: 1,
    frames: [
      [1000, 0, [actor('me', -1)], [], [], { inv: [1, 1], orbs: [99], chat: [[0, '', 'hi']], wo: [548] }],
      [1600, 0, [actor('me', -1)], [], [], { orbs: [98], xp: [0, 40] }],
      [2200, 0, [actor('me', -1)], [], []],
    ],
    looks: { me: [0, 1, 2] },
  };
  const b: LooseReplay = {
    v: 1,
    // A keyframe of its own, and a repeat of a's last tick (kept once).
    frames: [
      [2200, 0, [actor('me', -1)], [], [], { inv: [1, 1], orbs: [98], wo: [548] }],
      [2800, 0, [actor('me', -1)], [], [], { orbs: [97] }],
    ],
    looks: { me: [0, 1, 2] },
  };
  const r = assembleWindow([a, b], 2000, 3000);
  assert.ok(r);
  assert.deepEqual(
    r.frames.map((f) => f[0]),
    [2200, 2800],
  );
  // The chat lines before the window come along (the chatbox showed them); xp stays with its tick, its drops
  // just before the window carried as `xpb` with the tick's time (still floating up there).
  assert.deepEqual(r.frames[0][5], { inv: [1, 1], orbs: [98], wo: [548], chat: [[0, '', 'hi', 1000]], xpb: [[1600, 0, 40]] }, 'each carried line with the time it came');
  assert.deepEqual(r.frames[1][5], { orbs: [97] });
  assert.deepEqual(r.looks, { me: [0, 1, 2] });
  assert.equal(assembleWindow([a], 5000, 6000), null);
});

test('assemble: the chatbox starts with the last lines before the window, each once, then the first tick own', () => {
  const line = (n: number) => [0, '', `line ${n}`];
  const a: LooseReplay = {
    v: 1,
    frames: [
      [1000, 0, [], [], [], { chat: Array.from({ length: 40 }, (_, i) => line(i)) }],
      [1600, 0, [], [], [], { chat: [line(40)] }],
    ],
  };
  // b repeats a's last tick (its lines kept once), then more lines before the window and on its first tick.
  const b: LooseReplay = {
    v: 1,
    frames: [
      [1600, 0, [], [], [], { chat: [line(40)] }],
      [2200, 0, [], [], [], { chat: Array.from({ length: 15 }, (_, i) => line(41 + i)) }],
      [2800, 0, [], [], [], { chat: [line(56)] }],
      [3400, 0, [], [], [], { chat: [line(57)] }],
    ],
  };
  const r = assembleWindow([a, b], 2500, 4000);
  assert.ok(r);
  const chat = (r.frames[0][5] as { chat: unknown[][] }).chat;
  assert.equal(chat.length, WINDOW_CHAT_LINES);
  assert.deepEqual(chat.at(-1), line(56), "the first tick's own line last");
  assert.deepEqual(
    chat.map((l) => l[2]),
    Array.from({ length: WINDOW_CHAT_LINES }, (_, i) => `line ${57 - WINDOW_CHAT_LINES + i}`),
    'in order, none twice',
  );
  // Later ticks keep only their own.
  assert.deepEqual(r.frames[1][5], { chat: [line(57)] });
  // From the first tick: only its own lines. Nothing said before: no chat added.
  assert.equal((assembleWindow([a], 0, 5000)!.frames[0][5] as { chat: unknown[] }).chat.length, 40);
  const quiet: LooseReplay = { v: 1, frames: [[1000, 0, [], [], [], { orbs: [99] }], [1600, 0, [], [], [], { orbs: [98] }]] };
  assert.deepEqual(assembleWindow([quiet], 1500, 5000)!.frames[0][5], { orbs: [98] });
});

test('assemble: a look key reused for someone else after a tape restart is renamed, its actors pointing at the new name', () => {
  const a: LooseReplay = { v: 1, frames: [[1000, 0, [actor('p7', -1)], [], []]], looks: { p7: [1, 10] } };
  const b: LooseReplay = { v: 1, frames: [[1600, 0, [actor('p7', -1), actor('p9', -1, 30, 'p9~3')], [], []]], looks: { p7: [0, 20], 'p9~3': [1, 5] } };
  const r = assembleWindow([a, b], 0, 5000);
  assert.ok(r);
  assert.deepEqual(r.looks, { p7: [1, 10], 'p7~s1': [0, 20], 'p9~3': [1, 5] });
  const second = r.frames[1][2] as unknown[][];
  assert.equal(second[0][0], 'p7', 'the actor keeps its key');
  assert.equal(second[0][10], 'p7~s1', 'and wears the renamed look');
  assert.equal(second[1][10], 'p9~3');
  // The first chunk's actors are untouched.
  assert.equal((r.frames[0][2] as unknown[][])[0].length, 10);
});

test('storage: the oldest sessions go first, never the one being written', () => {
  const s = [
    { id: 3, startedAt: 300, bytes: 50 },
    { id: 1, startedAt: 100, bytes: 50 },
    { id: 2, startedAt: 200, bytes: 50 },
  ];
  assert.deepEqual(sessionsToEvict(s, 3, 200), []);
  assert.deepEqual(sessionsToEvict(s, 3, 100), [1]);
  assert.deepEqual(sessionsToEvict(s, 1, 60), [2, 3]);
  assert.deepEqual(sessionsToEvict(s, 1, 0), [2, 3]);
});

test('overview: chunk moments joined as offsets, odd entries skipped; names, lengths and liveness', () => {
  const m = sessionMoments(
    [
      [[1_500, 'kill', 'An NPC went down', null]],
      [[1_200, 'level', 'Attack level 70', 70], ['bad'], [5, 3, 'x', null]],
      'nope',
    ],
    1_000,
  );
  assert.deepEqual(m, [
    { at: 200, kind: 'level', label: 'Attack level 70', amount: 70 },
    { at: 500, kind: 'kill', label: 'An NPC went down', amount: null },
  ]);
  assert.equal(sessionName('toa'), 'Tombs of Amascut');
  assert.equal(sessionName(null), 'Session');
  assert.equal(sessionName('constructor'), 'Session');
  assert.equal(sessionLength(40_000), '40 s');
  assert.equal(sessionLength(14 * 60_000), '14 min');
  assert.equal(sessionLength(72 * 60_000), '1 h 12 min');
  assert.equal(sessionLength(120 * 60_000), '2 h');
  assert.equal(sessionLive(null, NOW - 60_000, NOW), true);
  assert.equal(sessionLive(4, NOW - 60_000, NOW), false);
  assert.equal(sessionLive(null, NOW - 11 * 60_000, NOW), false);
});

test('a chunk claiming more than 90 s is refused', () => {
  const frames = [[1_000_000, 0, [], [], [], null, 0], [1_000_000 + 120_000, 0, [], [], [], null, 0]];
  assert.equal(chunkSummary({ frames } as never, 1_000_000), 'Chunk too long');
});

test("areas: the region at a chunk's first tick and at each change; a session's joined without repeats", () => {
  // The ToA lobby (3357, 9119) is region 13454; Ver Sinhaza (3650, 3206) is 14642. Units are 1/128 tile.
  const at = (x: number, y: number) => ['me', -1, x * 128, y * 128, 0, -1];
  const frames = [
    [1_000, 0, [at(3357, 9119)]],
    [1_600, 0, [at(3358, 9119)]],
    [2_200, 0, [at(3650, 3206)]],
    [2_800, 0, []],
  ];
  assert.deepEqual(chunkAreas(frames), [
    [1_000, 'area', '', 13454],
    [2_200, 'area', '', 14642],
    [2_800, 'area', '', -1],
  ]);
  assert.equal(hasAreas(chunkAreas(frames)), true);
  assert.equal(hasAreas([[1, 'kill', 'x', null]]), false);
  assert.deepEqual(
    sessionAreas([[[1_000, 'area', '', 13454], [1_500, 'kill', 'x', null]], [[3_000, 'area', '', 13454], [4_000, 'area', '', 14642]], 'odd'], 500),
    [
      { at: 500, region: 13454 },
      { at: 3_500, region: 14642 },
    ],
  );
  // Area marks never show up as moments.
  assert.deepEqual(sessionMoments([[[1_000, 'area', '', 13454]]], 0), []);
});

test("deaths: one on a chunk's edge is one moment, the named reading winning; a death on a chunk's first tick was the last chunk's", () => {
  const m = sessionMoments(
    [
      [[10_000, 'death', 'A player died', null], [10_500, 'death', 'A player died', null]],
      [[11_800, 'death', 'Clanmate Bob died', null], [30_000, 'death', 'A player died', null]],
    ],
    0,
  );
  // The first chunk's two (two players) stay; the second chunk's Bob names the nearer; 30 s on is another death.
  assert.deepEqual(
    m.map((x) => [x.at, x.label]),
    [
      [10_000, 'A player died'],
      [10_500, 'Clanmate Bob died'],
      [30_000, 'A player died'],
    ],
  );
  // Inside one chunk, two deaths with the same words are two deaths.
  assert.equal(sessionMoments([[[1_000, 'kill', 'Zebak went down', null], [2_000, 'kill', 'Zebak went down', null]]], 0).length, 2);

  const start = NOW;
  const dead = (ms: number, hp: number) => [ms, 0, [actor('me', -1), actor('p1', -1, hp)], [], []];
  const carried = chunkSummary({ v: 1, frames: [dead(start + 600, 0), dead(start + 1200, 0)] }, start);
  assert.ok(typeof carried !== 'string');
  assert.equal(carried.moments.filter((x) => x[1] === 'death').length, 0);
  const fresh = chunkSummary({ v: 1, frames: [dead(start + 600, 20), dead(start + 1200, 0)] }, start);
  assert.ok(typeof fresh !== 'string');
  assert.deepEqual(fresh.moments.filter((x) => x[1] === 'death').map((x) => x[2]), ['A player died']);
});

test('kills: bosses are session moments of their own, the rest fold; deaths always are', () => {
  assert.equal(notableNpc({ name: 'Baboon Brawler', combatLevel: 56, hitpoints: 25 }), false);
  assert.equal(notableNpc({ name: 'Abyssal demon', combatLevel: 124, hitpoints: 150 }), false);
  assert.equal(notableNpc({ name: 'Kephri', combatLevel: 341, hitpoints: 150 }), true);
  assert.equal(notableNpc({ name: 'Scurrius', combatLevel: 60, hitpoints: 500 }), true);
  assert.equal(notableNpc(null), true);
  const start = NOW;
  // A baboon (11709) and a boss (11778) both empty their bars; the player too.
  const tick = (ms: number, hp: number) => [ms, 0, [actor('me', -1, hp), actor('n1', 11709, hp), actor('n2', 11778, hp)], [], []];
  const frames = [tick(start + 600, 20), tick(start + 1200, 0)];
  const info = (id: number) => (id === 11709 ? { name: 'Baboon Brawler', combatLevel: 56, hitpoints: 25 } : id === 11778 ? { name: 'Ba-Ba', combatLevel: 359, hitpoints: 380 } : null);
  const name = (id: number) => info(id)?.name ?? null;
  const s = chunkSummary({ v: 1, frames }, start, { npcName: name, npcInfo: info });
  assert.ok(typeof s !== 'string');
  // The boss stands alone; the baboon is folded (lib/replaySessionRules foldedKills, from version 8).
  assert.deepEqual(s.moments.filter((x) => x[1] === 'kill').map((x) => [x[2], x[3]]), [['Ba-Ba went down', null], ['Baboon Brawler killed', 1]]);
  assert.equal(s.moments.filter((x) => x[1] === 'death').length, 1);
});

test('kills: Chambers of Xeric room bosses count though the cache gives them no strength; their crowd folds', () => {
  // The game scales CoX NPCs to the party: the cache says combat level 0, 1 hitpoint.
  const scaled = (name: string) => ({ name, combatLevel: 0, hitpoints: 1 });
  assert.equal(notableNpc(scaled('Tekton'), 7540), true);
  assert.equal(notableNpc(scaled('Vasa Nistirio'), 7566), true);
  assert.equal(notableNpc(scaled('Skeletal Mystic'), 7605), true);
  assert.equal(notableNpc(scaled('Scavenger beast'), 7548), false);
  assert.equal(notableNpc(scaled('Ice demon'), 7584), false, 'the frozen Ice demon only thaws');
  assert.equal(notableNpc(scaled('Ice demon'), 7585), true);
  // Not by name: a Lizardman shaman in the canyon is a slayer monster, not a room boss.
  assert.equal(notableNpc({ name: 'Lizardman shaman', combatLevel: 150, hitpoints: 150 }, 6766), false);
  const start = NOW;
  const ids: Record<number, string> = { 7540: 'Tekton', 7573: 'Lizardman shaman', 7548: 'Scavenger beast', 7584: 'Ice demon' };
  const keys = Object.keys(ids).map(Number);
  const tick = (ms: number, hp: number) => [ms, 0, [actor('me', -1), ...keys.map((id) => actor(`n${id}`, id, hp))], [], []];
  const info = (id: number) => (ids[id] ? scaled(ids[id]) : null);
  const s = chunkSummary({ v: 1, frames: [tick(start + 600, 20), tick(start + 1200, 0)] }, start, { npcName: (id) => info(id)?.name ?? null, npcInfo: info });
  assert.ok(typeof s !== 'string');
  // The room bosses stand; the scavenger is folded; the frozen Ice demon thawing is no fall at all.
  assert.deepEqual(s.moments.filter((x) => x[1] === 'kill').map((x) => x[2]).sort(), ['Lizardman shaman went down', 'Scavenger beast killed', 'Tekton went down']);
  // Chunks read before this rule are read again.
  assert.ok(MOMENTS_VERSION >= 5);
});

test('loot: a chunk keeps only loot worth the lowest threshold or rare, named, valued and flagged; the overview carries the flag', () => {
  const start = NOW;
  const chat = (lines: string[]) => lines.map((t) => [0, '', t]);
  const frames = [
    [start + 600, 0, [actor('me', -1)], [], [], {}],
    [start + 1200, 0, [actor('me', -1)], [], [], { chat: chat(['Valuable drop: 44 x Grimy torstol (139,964 coins)', 'Valuable drop: Rune dagger (4,000 coins)', 'Untradeable drop: Clue scroll (hard)', 'Untradeable drop: Big banana']) }],
  ];
  const s = chunkSummary({ v: 1, frames }, start);
  assert.ok(typeof s !== 'string');
  const loot = s.moments.filter((m) => m[1] === 'drop');
  // One kill's valuable lines are one moment (lib/studio/loot joinChestLines); the clue stays its own.
  assert.deepEqual(loot, [
    [start + 1200, 'drop', 'Loot: 144k (44 x Grimy torstol, Rune dagger)', 143_964],
    [start + 1200, 'drop', 'Clue scroll (hard)', null, 1],
  ]);
  assert.deepEqual(sessionMoments([s.moments], start).filter((m) => m.kind === 'drop'), [
    { at: 1200, kind: 'drop', label: 'Loot: 144k (44 x Grimy torstol, Rune dagger)', amount: 143_964 },
    { at: 1200, kind: 'drop', label: 'Clue scroll (hard)', amount: null, rare: true },
  ]);
  // Chunks read before loot was (their "drops" were any item landing) are read again.
  assert.ok(MOMENTS_VERSION >= 6);
});

test('hits: a heal is never a big hit; venom is no big hit however large; each splat once', () => {
  const start = NOW;
  const frame = (ms: number, hits: unknown[][]) => [ms, 0, [actor('me', -1), actor('n1', 7563)], hits, []];
  const frames = [
    frame(start + 600, []),
    frame(start + 1200, [['n1', 112, 6, 100, 150]]),
    frame(start + 1800, [['n1', 112, 6, 130, 180]]),
    frame(start + 2400, [['n1', 50, 5, 160, 210]]),
    frame(start + 3000, [['n1', 60, 17, 190, 240]]),
    frame(start + 3600, [['n1', 60, 17, 190, 240]]),
  ];
  const s = chunkSummary({ v: 1, frames }, start, { npcName: () => 'Muttadile' });
  assert.ok(typeof s !== 'string');
  assert.deepEqual(s.moments.filter((m) => m[1] === 'hit').map((m) => m[2]), ['Hit 60 on Muttadile']);
  assert.ok(MOMENTS_VERSION >= 7);
});

test('raid mode: the ToA level its own interface shows names the session (Entry, Normal, Expert)', () => {
  const level = (n: number) => [1, 50, 31, 68, 16, 495, 16777215, 0, 1, 1, `Level: ${n}`];
  const frame = (ms: number, ui: Record<string, unknown> | null) => [ms, 0, [actor('me', -1)], [], [], ui];
  // Shown in the raid's corner panel (group 481); a prayer's "Level 62" tooltip elsewhere is not it.
  const frames = [frame(NOW, { w541: [[1, 0, 0, 100, 20, 495, 0, 0, 0, 0, 'Level 62<br>Deadeye']] }), frame(NOW + 600, { w481: [level(300)] }), frame(NOW + 1200, null)];
  assert.equal(chunkToaLevel(frames), 300);
  assert.equal(chunkToaLevel([frame(NOW, { w481: [[1, 0, 0, 10, 10, 495, 0, 0, 0, 0, 'Level: 9999']] })]), null);
  assert.equal(chunkToaLevel([frame(NOW, null)]), null);
  assert.equal(toaRaidOf(0), 'toa-entry');
  assert.equal(toaRaidOf(149), 'toa-entry');
  assert.equal(toaRaidOf(150), 'toa');
  assert.equal(toaRaidOf(299), 'toa');
  assert.equal(toaRaidOf(300), 'toa-expert');
  assert.equal(sessionName('toa-expert'), 'Tombs of Amascut (Expert)');
  // The chunk's summary carries the mark; the session follows it over the plugin's first guess.
  const r: LooseReplay = { v: 1, frames };
  const s = chunkSummary(r, NOW);
  assert.ok(typeof s !== 'string');
  assert.deepEqual(s.moments.find((m) => m[1] === 'raid'), [NOW, 'raid', 'toa-expert', 300]);
  assert.equal(sessionRaidOf('toa-entry', [s.moments]), 'toa-expert');
  assert.equal(sessionRaidOf('toa-entry', [[[NOW, 'kill', 'x', null]], 'junk']), 'toa-entry', 'no level read: kept');
  assert.equal(sessionRaidOf(null, []), null);
  assert.equal(sessionRaidOf('nonsense', []), null);
  // Moments and areas leave the raid mark out.
  assert.equal(sessionMoments([s.moments], NOW).length, 0);
  assert.equal(momentsCurrent(s.moments), true);
});

test('tape key: under the owner and the plugin’s own session key, one per seq; nothing else gets through', async () => {
  const { tapeKey } = await import('../src/lib/replaySessionRules.ts');
  assert.equal(tapeKey(12, 1_800_000_000_000, 3), 'replays/12/1800000000000/3.gz');
  assert.throws(() => tapeKey(12, 1.5, 3));
  assert.throws(() => tapeKey(-1, 1, 3));
  assert.throws(() => tapeKey(12, 1, Number.NaN));
});

test('kills: a boss falls as its own moment; a room crowd folds into one count per kind, joined across a minute', () => {
  assert.equal(MOMENTS_VERSION, 8);
  assert.equal(bossNpc('Verzik Vitur'), true);
  assert.equal(bossNpc('Vorkath'), true, 'the hiscores bosses');
  assert.equal(bossNpc('Great Olm (Left claw)'), true);
  assert.equal(bossNpc(null, 7554), true, 'a Chambers room boss by id');
  assert.equal(bossNpc('Nylocas Hagios'), false);
  assert.equal(bossNpc(null), false);
  assert.deepEqual(
    foldedKills([
      { at: 5, name: 'Nylocas Hagios' },
      { at: 6, name: 'Nylocas Ischyros' },
      { at: 7, name: 'Dust devil' },
      { at: 8, name: 'Nylocas Hagios' },
    ]),
    [
      { at: 5, label: '3 Nylocas killed', count: 3 },
      { at: 7, label: 'Dust devil killed', count: 1 },
    ],
  );

  // On a chunk: the bosses' falls stand, the Nylocas fold.
  const start = NOW;
  const frames: unknown[][] = [[start, 0, [actor('me', -1)], [], []]];
  const npcs = [['n1', 101], ['n2', 102], ['n3', 101], ['n4', 900]] as const;
  npcs.forEach(([key, id], i) => {
    frames.push([start + 600 * (2 * i + 1), 0, [actor('me', -1), actor(key, id, 10)], [], []]);
    frames.push([start + 600 * (2 * i + 2), 0, [actor('me', -1), actor(key, id, 0)], [], []]);
  });
  const names: Record<number, string> = { 101: 'Nylocas Hagios', 102: 'Nylocas Toxobolos', 900: 'Verzik Vitur' };
  const s = chunkSummary({ v: 1, frames }, start, { npcName: (id) => names[id] ?? null });
  assert.ok(typeof s !== 'string');
  assert.deepEqual(
    s.moments.filter((m) => m[1] === 'kill').map((m) => [m[2], m[3]]),
    [
      ['3 Nylocas killed', 3],
      ['Verzik Vitur went down', null],
    ],
  );

  // Across chunks: a minute's folds of one kind are one moment; a later one starts anew; bosses untouched.
  const list = sessionMoments(
    [
      [[start + 1_000, 'kill', '3 Nylocas killed', 3]],
      [[start + 46_000, 'kill', 'Nylocas Ischyros killed', 1], [start + 47_000, 'kill', 'Verzik Vitur went down', null]],
      [[start + 120_000, 'kill', '2 Nylocas killed', 2]],
    ],
    start,
  );
  assert.deepEqual(
    list.map((m) => [m.at, m.label, m.amount]),
    [
      [1_000, '4 Nylocas killed', 4],
      [47_000, 'Verzik Vitur went down', null],
      [120_000, '2 Nylocas killed', 2],
    ],
  );
});

test('limits: a click, an xp drop or a step is activity; standing still with the camera turning is not', () => {
  const me = (x: number) => ['me', -1, x * 128, 3200 * 128];
  const still = [
    [1000, 0, [me(3200)], [], [], { cam: [1, 2], mv: [1, 2, 3] }],
    [1600, 0, [me(3200)], [], [], { cam: [3, 4] }],
  ];
  assert.equal(chunkActiveAt(still), null);
  assert.equal(chunkActiveAt([...still, [2200, 0, [me(3201)], [], [], null]]), 2200, 'a step');
  assert.equal(chunkActiveAt([...still, [2200, 0, [me(3200)], [], [], { click: [[0, 10, 10, 5]] }]]), 2200, 'a click');
  assert.equal(chunkActiveAt([...still, [2200, 0, [me(3200)], [], [], { xp: [3, 0] }]]), null, 'an xp entry of nothing');
  assert.equal(chunkActiveAt([...still, [2200, 0, [me(3200)], [], [], { xp: [3, 40] }]]), 2200, 'an xp drop');
  // chunkSummary carries it for the store.
  const s = chunkSummary({ v: 1, frames: still }, 1000);
  assert.ok(typeof s !== 'string');
  assert.equal(s.activeAt, null);
});

test('limits: logged out 10 min starts a new session; so does the length cap; 25 min idle pauses until play again', () => {
  const H = 3_600_000;
  const part = { startedMs: 0, lastMs: 60_000, activeMs: 30_000, closed: null, chunks: 10 };
  const chunk = (fromMs: number, activeAt: number | null = fromMs) => ({ fromMs, toMs: fromMs + 45_000, activeAt });
  assert.deepEqual(partVerdict(part, chunk(105_000), SESSION_PART_MS), { act: 'join' });
  assert.deepEqual(partVerdict(part, chunk(60_000 + SESSION_LOGGED_OUT_MS + 1), SESSION_PART_MS), { act: 'roll', closed: 'logout' });
  // A world hop or a short disconnect stays one session.
  assert.deepEqual(partVerdict(part, chunk(60_000 + 2 * 60_000), SESSION_PART_MS), { act: 'join' });
  // The cap: 6 hours, or 12 with Long recordings.
  const long = { ...part, lastMs: 6 * H - 30_000 };
  assert.deepEqual(partVerdict(long, chunk(6 * H - 20_000), SESSION_PART_MS), { act: 'roll', closed: 'cap' });
  assert.deepEqual(partVerdict(long, chunk(6 * H - 20_000), SESSION_EXTENDED_MS), { act: 'join' });
  assert.deepEqual(partVerdict({ ...part, chunks: sessionPartChunks(SESSION_PART_MS) }, chunk(105_000), SESSION_PART_MS), { act: 'roll', closed: 'cap' });
  // Idle: chunks keep coming but nothing happens in them.
  const afk = { ...part, lastMs: SESSION_IDLE_STOP_MS };
  assert.deepEqual(partVerdict(afk, chunk(SESSION_IDLE_STOP_MS - 60_000, null), SESSION_PART_MS), { act: 'join' }, 'not yet 25 minutes');
  assert.deepEqual(partVerdict(afk, chunk(SESSION_IDLE_STOP_MS + 10_000, null), SESSION_PART_MS), { act: 'idle' });
  assert.deepEqual(partVerdict(afk, chunk(SESSION_IDLE_STOP_MS + 10_000), SESSION_PART_MS), { act: 'join' }, 'they did something');
  // Paused: idle chunks are refused; the first with activity starts the next session.
  const paused = { ...afk, closed: 'idle' as const };
  assert.deepEqual(partVerdict(paused, chunk(40 * 60_000, null), SESSION_PART_MS), { act: 'idle' });
  assert.deepEqual(partVerdict(paused, chunk(40 * 60_000), SESSION_PART_MS), { act: 'roll', closed: 'idle' });
});
