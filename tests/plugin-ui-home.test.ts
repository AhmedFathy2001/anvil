import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

import { NO_MODULES } from '../src/lib/clanEventModules';
import type { ActivityEntry } from '../src/lib/pluginActivity';
import type { ScheduleBingo } from '../src/lib/pluginConfig';
import {
  type HomeConfig,
  type HomeData,
  eventUi,
  feedLine,
  foldFeed,
  homeUi,
  liveValue,
  otherBoards,
  revealNote,
  sizeLabel,
  weeklyKind,
  workersLine,
} from '../src/lib/pluginUi/homeUi';
import { raceBoard } from './plugin-ui-race.test';
import type { Node } from '../src/lib/pluginUi/nodes';

// The plugin's Clan tab, built on the site (lib/pluginUi/homeUi). Several of these rules were the
// plugin's own tests before the tab moved here (SidebarEventsTest, RevealModeTest, ActiveTaskLabelTest).

const NOW = Date.parse('2026-10-26T12:00:00Z');

function walk(n: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) {
    n.forEach((x) => walk(x, out));
    return out;
  }
  const o = n as Record<string, unknown>;
  if (typeof o.t === 'string') out.push(o);
  Object.values(o).forEach((v) => walk(v, out));
  return out;
}
const texts = (n: Node) => walk(n).flatMap((x) => (x.t === 'text' && typeof x.s === 'string' ? [x.s] : x.t === 'button' ? [x.label as string] : []));

const tile = (id: number, current: number, goal: number, extra = {}) => ({ tileId: id, label: `Tile ${id}`, current, goal, points: 1, complete: current >= goal, position: id, description: null, ...extra });

const base = (cfg: HomeConfig, extra: Partial<HomeData> = {}): HomeData => ({
  cfg,
  live: true,
  inGame: true,
  feed: [],
  standings: [],
  weekly: new Map(),
  pins: [],
  chosen: false,
  ownClan: null,
  boardPath: '/c/afk/events/5',
  clanPath: '/c/afk',
  now: NOW,
  ...extra,
});

const liveCfg = (extra: Partial<HomeConfig> = {}): HomeConfig => ({
  clanName: 'The AFK Spot',
  activeClan: { slug: 'afk' },
  event: { id: 5, name: 'Summer Bingo', format: 'bingo', scoringMode: 'tiles' },
  board: { tilesComplete: 3, tilesTotal: 25, pointsScored: false },
  panel: { tiles: [tile(1, 40, 50), tile(2, 1, 100), tile(3, 5, 5)], activeNow: [], scheduled: [], weeklies: [] },
  ...extra,
});

test('the list: the board, a weekly and a scheduled bingo each drill in', () => {
  const ui = homeUi(
    base(liveCfg({
      panel: {
        tiles: [],
        weeklies: [{ id: 9, title: '', type: 'skill', metric: 'slayer', metricLabel: 'Slayer', status: 'active', startDate: '2026-10-20T00:00:00Z', endDate: '2026-10-27T00:00:00Z' }],
        scheduled: [{ id: 12, title: 'Winter Bingo', startDate: '2026-11-01T00:00:00Z', endDate: null, status: 'upcoming', boardSize: 5, tileCount: 25, format: 'bingo', scoringMode: 'tiles' }],
      },
    }), { weekly: new Map([[9, { total: 30, top: [{ rank: 4, rsn: 'Me', gained: 1_200_000, self: true }], you: { rank: 4, rsn: 'Me', gained: 1_200_000, self: true } }]]) }),
  );
  const all = texts(ui);
  assert.ok(all.includes('Summer Bingo'));
  assert.ok(all.includes('3 / 25 tiles'));
  assert.ok(all.includes('Skill of the Week'));
  assert.ok(all.includes('You: #4, +1.2M xp'));
  assert.ok(all.includes('Winter Bingo'));
  assert.ok(all.includes('Bingo, 5×5, 25 tiles'));
  const opens = walk(ui).flatMap((x) => (x.on && (x.on as { a: string }).a === 'load' ? [(x.on as { args?: { open?: string } }).args?.open] : []));
  assert.deepEqual(opens, ['board', 'weekly:9', 'event:12']);
});

test('the board page: standings, pins with a way to drop them, active now, nearest tiles, all tiles', () => {
  const ui = eventUi(
    base(liveCfg({ panel: { tiles: [tile(1, 40, 50), tile(2, 1, 100), tile(3, 5, 5)], activeNow: [{ tileId: 1, workers: ['You', 'Mate'], self: true, gains: { You: 30, Mate: 10 } }] } }), {
      pins: [2],
      standings: [
        { teamId: 1, name: 'Red', color: '#ff0000', rank: 1, score: '9 tiles', members: 5, yours: false },
        { teamId: 2, name: 'Blue', color: '#0000ff', rank: 2, score: '7 tiles', members: 5, yours: false },
        { teamId: 3, name: 'Green', color: '#00ff00', rank: 3, score: '6 tiles', members: 5, yours: false },
        { teamId: 4, name: 'Mine', color: '#ffff00', rank: 4, score: '3 tiles', members: 5, yours: true },
        { teamId: 5, name: 'Last', color: '#ffffff', rank: 5, score: '1 tile', members: 5, yours: false },
      ],
    }),
    'board',
  )!;
  const all = texts(ui);
  assert.ok(all.includes('4  Mine, you'), 'your team shows even below the cut');
  // Compact: the top three and yours; the rest open in place on "View all 5".
  assert.ok(all.includes('View all 5'));
  const tog = walk(ui).find((x) => x.t === 'toggle') as unknown as { off: Node; lit: Node };
  assert.ok(!texts(tog.off).includes('5  Last') && texts(tog.lit).includes('5  Last'));
  assert.ok(all.includes('Tracked on screen'));
  assert.ok(walk(ui).some((x) => x.on && (x.on as { a: string; tile?: number; on?: boolean }).a === 'pin' && (x.on as { tile: number }).tile === 2));
  assert.ok(all.includes('You 30, Mate 10'));
  // Closest to done: tile 1 (80%) before tile 2 (1%); the done tile isn't there.
  const nearest = all.slice(all.indexOf('Closest to done'), all.indexOf('Feed'));
  assert.ok(nearest.indexOf('Tile 1') < nearest.indexOf('Tile 2'));
  assert.ok(!nearest.includes('Tile 3'));
  assert.ok(all.includes('View all 25 tiles'));
  assert.ok(walk(ui).some((x) => (x.on as { open?: { pane: string } } | undefined)?.open?.pane === 't:1'), 'a row opens its tile on the tiles page');
  const warm = walk(ui).find((x) => x.t === 'warm') as { on: { a: string; v: string; args: Record<string, string> } } | undefined;
  assert.deepEqual(warm?.on.args, { event: '0', back: 'board', backLabel: 'Summer Bingo' }, 'the tiles page every row opens is fetched ahead');
  const live = walk(ui).filter((x) => x.live && (x.live as { tile: number }).tile === 1).map((x) => [x.t, (x.live as { fmt?: string }).fmt ?? '']);
  assert.deepEqual(live, [['text', 'raw'], ['bar', ''], ['text', 'of'], ['bar', '']], 'its gold-card row and its active-now row move in the plugin');
  assert.ok(!walk(ui).some((x) => x.live && (x.live as { tile: number }).tile === 3), 'a done tile has nothing to move');
});

test('a starting shot owed puts the plugin’s own card in; an alt watching gets the board read-only', () => {
  const owed = eventUi(base(liveCfg({ startProof: { status: 'pending' } })), 'board')!;
  assert.ok(walk(owed).some((x) => x.t === 'native' && x.name === 'start-proof'));
  const alt = eventUi(base({ clanName: 'A', homeBoard: { eventId: 5, eventName: 'Summer Bingo', tilesComplete: 3, tilesTotal: 25, pointsScored: false } }, { live: false, inGame: true }), 'board')!;
  assert.ok(texts(alt).includes('This character isn’t on a team in this event.'));
  assert.ok(texts(alt).includes('View the board'));
});

test('a ladder: the countdown ticks in the plugin, and missions show their value now', () => {
  const ui = eventUi(base(liveCfg({
    event: { id: 5, name: 'Ladder', format: 'ladder', nextRevealAt: '2026-10-26T12:30:00Z', decay: { hours: 10, targetPct: 50 }, missions: [{ tileId: 1, label: 'Kill 5', points: 100, revealedAt: '2026-10-26T07:00:00Z', expiresAt: '2026-10-26T14:00:00Z' }], monthlyStandings: { yourRank: 2, yourPoints: 340 } },
  })), 'board')!;
  const countdowns = walk(ui).filter((x) => x.t === 'countdown');
  assert.deepEqual(countdowns.map((c) => c.prefix), ['Expires in ', 'Next in ', 'Live, 40/50, ends in ']);
  assert.ok(texts(ui).includes('100 → 75'), 'half way down a 50% decay over 10h');
  assert.equal(liveValue(100, '2026-10-26T12:00:00Z', null, NOW), 100);
  assert.ok(texts(ui).includes('#2 this month') && texts(ui).includes('340 pts'));
});

test('the weekly page: you below the cut still show, gains in the comp’s unit', () => {
  const top = Array.from({ length: 12 }, (_, i) => ({ rank: i + 1, rsn: `P${i + 1}`, gained: 5000 * (12 - i), self: i === 11 }));
  const ui = eventUi(base(liveCfg({ panel: { weeklies: [{ id: 3, title: 'EHB week', type: 'efficiency', metric: 'ehb', metricLabel: 'EHB', status: 'active', startDate: '2026-10-20T00:00:00Z', endDate: '2026-10-27T00:00:00Z' }] } }), {
    weekly: new Map([[3, { total: 12, top, you: top[11] }]]),
  }), 'weekly:3')!;
  const all = texts(ui);
  // Compact: the top ten, · · ·, and you; the rest open in place.
  const tog = walk(ui).find((x) => x.t === 'toggle') as unknown as { off: Node; lit: Node };
  const off = texts(tog.off);
  assert.ok(off.includes('P10') && !off.includes('P11') && off.includes('P12') && off.includes('· · ·'));
  assert.ok(texts(tog.lit).includes('P11'));
  assert.ok(all.includes('+5.00 hrs'), 'efficiency comps travel in milli-hours');
  assert.equal(weeklyKind('efficiency'), 'Efficiency of the Week');
});

test('the weekly page: past the 50 the route sends, your own row still closes the list', () => {
  const top = Array.from({ length: 50 }, (_, i) => ({ rank: i + 1, rsn: `P${i + 1}`, gained: 0, self: false }));
  const ui = eventUi(base(liveCfg({ panel: { weeklies: [{ id: 4, title: 'BOTW', type: 'boss', metric: 'phosanisNightmare', metricLabel: 'Phosani’s Nightmare', status: 'active', startDate: '2026-10-20T00:00:00Z', endDate: '2026-10-27T00:00:00Z' }] } }), {
    weekly: new Map([[4, { total: 171, top, you: { rank: 87, rsn: 'Drenvox', gained: 0, self: true } }]]),
  }), 'weekly:4')!;
  const all = texts(ui);
  assert.ok(all.includes('Drenvox'), 'your row, though you rank 87th');
  assert.ok(!all.some((t) => t.includes('not on the board')));
  assert.ok(all.some((t) => t.startsWith('+0') && t.endsWith('so far')), 'no rank among a tie on +0');
});

test('sizes: a list is never a grid, a grid keeps its shape, an old site is judged on geometry', () => {
  const b = (tileCount: number, boardSize: number, format: string, scoringMode = 'tiles') =>
    ({ id: 1, title: 'x', startDate: '', endDate: null, status: 'upcoming', tileCount, boardSize, format, scoringMode }) as ScheduleBingo;
  assert.equal(sizeLabel(b(240, 240, 'bingo', 'points')), '240 tiles');
  assert.equal(sizeLabel(b(0, 240, 'bingo', 'points')), '240 tiles');
  assert.equal(sizeLabel(b(8, 8, 'tilerace')), '8 tiles');
  assert.equal(sizeLabel(b(1, 1, 'bingo', 'points')), '1 tile');
  assert.equal(sizeLabel(b(12, 5, 'bingo')), '5×5, 12 tiles');
  assert.equal(sizeLabel(b(0, 5, 'bingo')), '5×5');
  assert.equal(sizeLabel(b(25, 5, '')), '5×5, 25 tiles');
  assert.equal(sizeLabel(b(240, 240, '')), '240 tiles');
});

test('also live: other clans’ boards, a co-hosted board once, never the board on screen', () => {
  const ref = (slug: string, eventId: number, kind = 'bingo') => ({ slug, name: slug, live: { kind, eventId, eventName: `${slug} event`, tilesComplete: 1, tilesTotal: 9, pointsScored: false } });
  const slugs = (cfg: HomeConfig) => otherBoards(cfg).map((c) => c.slug);
  assert.deepEqual(slugs({ activeClan: { slug: 'a' }, clans: [ref('a', 1), ref('b', 2), ref('c', 3)] }), ['b', 'c']);
  assert.deepEqual(slugs({ activeClan: { slug: 'a' }, clans: [ref('a', 7), ref('b', 7)] }), [], 'the same co-hosted board');
  assert.deepEqual(slugs({ activeClan: { slug: 'a' }, clans: [ref('a', 1), ref('b', 7), ref('c', 7)] }), ['b'], 'listed once');
  assert.deepEqual(slugs({ activeClan: { slug: 'a' }, event: { id: 7, name: 'Cup' }, clans: [ref('a', 3, 'weekly'), ref('b', 7)] }), [], 'the board on screen');
  assert.deepEqual(slugs({ activeClan: { slug: 'a' }, event: { id: 7, name: 'Cup' }, clans: [ref('b', 7, 'weekly')] }), ['b'], 'a weekly sharing the id is elsewhere');
  assert.deepEqual(slugs({ activeClan: { slug: 'A' }, clans: [ref('a', 1), ref('b', 2)] }), ['b']);
  assert.deepEqual(slugs({ clans: [ref('a', 1), ref('b', 2)] }), ['a', 'b'], 'nothing addressed yet');
  const chosen = homeUi(base({ activeClan: { slug: 'a' }, clans: [ref('a', 1), ref('b', 2)] }, { live: false, chosen: true }));
  assert.ok(!texts(chosen).includes('Also live'), 'a picked clan is a filter');
});

test('words: reveal notes, who is on a tile, and the feed', () => {
  assert.equal(revealNote({ id: 1, name: 'x' }, NOW), null);
  assert.equal(revealNote({ id: 1, name: 'x', revealPolicy: 'bounty', hiddenTileCount: 1 }, NOW), '1 bounty left, next on claim');
  assert.equal(revealNote({ id: 1, name: 'x', revealPolicy: 'interval', hiddenTileCount: 4, nextRevealAt: '2026-10-26T15:10:00Z' }, NOW), '4 tiles hidden, next in 3h 10m');
  assert.equal(workersLine({ tileId: 1, workers: ['A', 'B', 'C', 'D'], self: false, gains: { A: 12_000, B: 3 } }), 'A 12K, B 3, C, +1');
  assert.equal(workersLine({ tileId: 1, workers: ['A', 'B', 'C'], self: false }), 'A + 2 others');
  const e = (id: string, kind: ActivityEntry['kind'], player: string | null, amount: number, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({ id, ts: '', player, tileId: 1, tileLabel: 'Zulrah', kind, amount, isSelf: false, ...extra });
  const folded = foldFeed([e('s1', 'progress', 'Bob', 1), e('s2', 'progress', 'Bob', 2), e('c1', 'complete', null, 0, { participants: ['Ann', 'Cy'] })]);
  assert.deepEqual(folded.map(feedLine), ['Ann & 1 more completed Zulrah', 'Bob +3, Zulrah']);
  assert.equal(feedLine(e('r1', 'reveal', null, 0)), 'New tile revealed: Zulrah');
});

test('a clan event: a card under Events, and its page says "I\'m going" for the clan it was drawn for', () => {
  const ce = {
    id: 4, title: 'Nex mass', description: 'Bring a zcb', location: 'Ancient Prison', world: 330, icon: 'nex', imageUrl: null, channels: null, postChannel: null, host: 'Drenvox',
    repeat: 'weekly' as const, timezone: 'Europe/London', durationMin: 90, startsAt: '2026-10-27T20:00:00.000Z', repeatUntil: null, ping: true,
    occurrence: { start: '2026-10-27T20:00:00.000Z', end: '2026-10-27T21:30:00.000Z' }, phase: 'upcoming' as const, going: 2, goingNames: ['A', 'B'], mine: false,
    modules: NO_MODULES, signup: null, surveyOpen: false,
  };
  const d = base(liveCfg(), { clanEvents: [ce] });
  const list = homeUi(d);
  assert.ok(texts(list).includes('Ancient Prison, W330, 2 going'));
  // Its CTA right on the list row: the same act, answering with the list.
  const tap = walk(list).find((x) => x.t === 'text' && x.s === 'I’m going') as { on: { act: string; args: Record<string, string> } };
  assert.deepEqual(tap.on.args, { id: '4', going: '1', open: '', clan: 'afk' });
  assert.ok(walk(list).some((x) => (x.on as { args?: { open?: string } } | undefined)?.args?.open === 'clan-event:4'));
  const page = eventUi(d, 'clan-event:4')!;
  assert.ok(texts(page).includes('Hosted by Drenvox'));
  const go = walk(page).find((x) => x.t === 'button' && x.label === 'I’m going') as { on: { act: string; args: Record<string, string> } };
  assert.equal(go.on.act, 'clan-event-going');
  assert.deepEqual(go.on.args, { id: '4', going: '1', open: 'clan-event:4', clan: 'afk' });
  assert.ok(walk(page).some((x) => x.t === 'icon' && x.boss === 'nex'), 'its picture is a game key');
});

test('every live board the character is on sits in one card with its own progress, each opening that board', () => {
  const summary = (eventId: number, name: string, clan: string, done: number, total: number) => ({ eventId, name, clan, clanName: clan.toUpperCase(), teamId: eventId * 10, teamName: `Team ${eventId}`, tilesComplete: done, tilesTotal: total, pointsScored: false });
  const ui = homeUi(base(liveCfg(), {
    // Two more boards: one in this same clan, one in another; the active board (5) is not repeated.
    myBoards: [summary(5, 'Summer Bingo', 'afk', 3, 25), summary(7, 'Side Bingo', 'afk', 2, 9), summary(8, 'Clan Wars', 'rivals', 0, 16)],
  }));
  const all = texts(ui);
  assert.ok(all.some((t) => t.startsWith('Your live boards')));
  assert.ok(!all.includes('Your live board'), 'no single “the” board');
  assert.ok(all.includes('Side Bingo') && all.includes('Clan Wars'));
  assert.ok(all.includes('2 / 9 tiles') && all.includes('0 / 16 tiles'));
  const opens = walk(ui).flatMap((n) => {
    const on = n.on as { a?: string; v?: string; args?: { open?: string } } | undefined;
    return on?.a === 'load' && on.v === 'home' && on.args?.open?.startsWith('board:') ? [on.args.open.slice(6)] : [];
  });
  assert.deepEqual(opens, ['7', '8']);
});

test('one live board: the card is singular', () => {
  const all = texts(homeUi(base(liveCfg(), { myBoards: [] })));
  assert.ok(all.includes('Your live board') && !all.includes('Your live boards'));
});

test('a board’s page offers the character’s other live boards (the board switcher)', () => {
  const summary = (eventId: number, name: string, done: number, total: number) => ({ eventId, name, clan: 'afk', clanName: 'AFK', teamId: 1, teamName: 'T', tilesComplete: done, tilesTotal: total, pointsScored: false });
  const d = base(liveCfg({ boards: [summary(5, 'Summer Bingo', 3, 25), summary(8, 'Clan Wars', 4, 16)] }));
  const page = eventUi(d, 'board')!;
  assert.ok(texts(page).includes('Your other live boards'));
  assert.ok(texts(page).includes('Clan Wars, 4 / 16'));
  const opens = walk(page).flatMap((n) => {
    const on = n.on as { v?: string; args?: { open?: string } } | undefined;
    return on?.v === 'home' && on.args?.open?.startsWith('board:') ? [on.args.open.slice(6)] : [];
  });
  assert.deepEqual(opens, ['8'], 'not the board already open');
  assert.ok(!texts(eventUi(base(liveCfg({ boards: [summary(5, 'Summer Bingo', 3, 25)] })), 'board')!).includes('Your other live boards'));
});

test('a clan board you are seated on shows once, under Events, with your team', () => {
  const ui = homeUi(base(liveCfg(), {
    cfg: { ...liveCfg(), panel: { ...liveCfg().panel, scheduled: [{ id: 12, title: 'Winter Bingo', startDate: '2026-11-01T00:00:00Z', endDate: null, status: 'active', boardSize: 5, tileCount: 25, format: 'bingo', scoringMode: 'tiles' }] } },
    myBoards: [{ eventId: 12, name: 'Winter Bingo', clan: 'afk', clanName: 'AFK', teamId: 3, teamName: 'Ruby', tilesComplete: 0, tilesTotal: 0, pointsScored: false }],
  } as never));
  const all = texts(ui);
  assert.ok(all.includes('On Ruby'));
  assert.ok(!all.some((t) => /not in it/.test(t)), 'not "you’re not in it" for a board you are on');
  assert.ok(!all.includes('Your live boards'), 'and not a second card for it');
});

test('a gated event says who may join, in a few words, on its card and its page — not once you are in', async () => {
  const { gateLine } = await import('../src/lib/pluginUi/homeUi');
  const { joinToClaimLine } = await import('../src/lib/pluginUi/boardUi');
  const gated: ScheduleBingo = { id: 12, title: 'Sub Night', startDate: '2026-11-01T00:00:00Z', endDate: null, status: 'upcoming', boardSize: 5, tileCount: 25, format: 'bingo', scoringMode: 'tiles', gate: 'Subs only (Twitch)' };
  const open: ScheduleBingo = { ...gated, id: 13, title: 'Open Night', gate: undefined };
  const cfg = liveCfg({ panel: { tiles: [], weeklies: [], scheduled: [gated, open] } });
  const list = texts(homeUi(base(cfg)));
  assert.equal(list.filter((s) => s === 'Subs only (Twitch)').length, 1, 'on the gated card only');
  assert.ok(texts(eventUi(base(cfg), 'event:12')!).includes('Subs only (Twitch)'), 'and on its page');
  assert.ok(!texts(eventUi(base(cfg), 'event:13')!).some((s) => s.includes('(Twitch)')));
  // Entered: the line has done its job.
  assert.deepEqual(gateLine({ ...gated, yourEntry: 'entered' }), []);
  assert.equal(gateLine({ ...gated, yourEntry: 'pending' }).length, 1);
  // A long role name is clipped to a panel line.
  const long = gateLine({ ...gated, gate: 'Discord role: Extremely Long Role Name Here' });
  assert.ok((long[0] as { s: string }).s.endsWith('…'));
  // A read-only board's claim block names it too.
  assert.equal(joinToClaimLine('Followers (Kick)'), 'Join this event to claim tiles, Followers (Kick)');
  assert.equal(joinToClaimLine(null), 'Join this event to claim tiles.');
});

test('a creator space: the card under the events is headed by the space, not "Your clan"', async () => {
  const { ownHeading } = await import('../src/lib/pluginUi/homeUi');
  const card: Node = { t: 'text', s: 'space card' } as Node;
  const space = texts(homeUi(base(liveCfg({ activeClan: { slug: 'cool', name: 'Cool Streamer', kind: 'creator' } }), { ownClan: card })));
  assert.ok(space.includes('Cool Streamer'), space.join(' | '));
  assert.ok(!space.includes('Your clan'));
  assert.equal(ownHeading({ activeClan: { slug: 'cool', name: '', kind: 'creator' } }), 'This space');
  // A clan keeps its heading; so does a config from before `kind` was sent.
  const clan = texts(homeUi(base(liveCfg({ activeClan: { slug: 'afk', name: 'The AFK Spot', kind: 'clan' } }), { ownClan: card })));
  assert.ok(clan.includes('Your clan'));
  assert.equal(ownHeading({ activeClan: { slug: 'afk' } }), 'Your clan');
});

test('a solo board: the cut standings, your lines picked out, and a way to every player', () => {
  const p = (rank: number, you = false) => ({ name: `P${rank}`, teamId: rank, teamName: `P${rank}`, teamColor: '#fff', rank, score: `${200 - rank} tiles`, captain: false, you });
  const ui = eventUi(
    base(liveCfg(), {
      soloStandings: {
        total: 170,
        complete: false,
        mineMore: 1,
        parts: [
          { kind: 'rows', rows: [p(1), p(2), p(3), p(4), p(5)] },
          { kind: 'gap', skipped: 42 },
          { kind: 'rows', rows: [p(48), p(49), p(50, true), p(51), p(52)] },
          { kind: 'gap', skipped: 118 },
        ],
      },
    }),
    'board',
  )!;
  const all = texts(ui);
  assert.ok(all.includes('170 players'));
  assert.ok(all.includes('50') && all.includes('P50') && all.includes('50th of 170'), 'your line, ranked');
  assert.ok(all.includes('· · ·'));
  assert.ok(!all.includes('P4') && !all.includes('P49'), 'compact: the top three and you, no neighbours');
  assert.ok(all.includes('+1 more of your accounts'));
  assert.ok(all.includes('View all 170 players'));
  assert.ok(!all.some((s) => /teams/i.test(s)), 'no "teams" copy on a players board');
  assert.ok(!all.includes('P6'), 'the default view never ships the whole field');
  const view = walk(ui).find((x) => x.t === 'text' && x.s === 'View all 170 players') as { on: { v: string } };
  assert.equal(view.on.v, 'teams', 'opens the paged, searchable list');
  // A ladder keeps its own standings line.
  const ladder = eventUi(base(liveCfg({ event: { id: 5, name: 'L', format: 'ladder' } }), { soloStandings: { total: 3, complete: true, mineMore: 0, parts: [{ kind: 'rows', rows: [p(1)] }] } }), 'board')!;
  assert.ok(!texts(ladder).includes('3 players'));
});

test('a board of many teams: the cut list worded as teams, your team picked out', () => {
  const t = (rank: number, yours = false) => ({ teamId: rank, name: `Team ${rank}`, color: '#ff0000', rank, score: `${100 - rank} tiles`, members: 3, soleMember: null, yours });
  const ui = eventUi(
    base(liveCfg(), {
      teamStandings: {
        total: 30,
        complete: false,
        mineMore: 0,
        parts: [
          { kind: 'rows', rows: [t(1), t(2), t(3), t(4), t(5)] },
          { kind: 'gap', skipped: 10 },
          { kind: 'rows', rows: [t(16), t(17), t(18, true), t(19), t(20)] },
          { kind: 'gap', skipped: 10 },
        ],
      },
    }),
    'board',
  )!;
  const all = texts(ui);
  assert.ok(all.includes('30 teams'));
  assert.ok(all.includes('18  Team 18, 3 members'));
  assert.ok(all.includes('View all 30 teams'));
  assert.ok(!all.includes('All teams & members'));
  assert.ok(!all.some((s) => /players/.test(s)));
  assert.ok(!all.includes('Team 6'));
  assert.ok(walk(ui).some((x) => (x.on as { args?: { team?: string } } | undefined)?.args?.team === '18'), 'a row opens that team');
});

test('mixed solo standings open a singleton as a player and a shared entry as a team', () => {
  const ui = eventUi(base(liveCfg(), {
    teamStandings: {
      total: 2,
      complete: true,
      mineMore: 0,
      parts: [{ kind: 'rows', rows: [
        { teamId: 1, name: 'Alice', color: '#ff0000', rank: 1, score: '4 tiles', members: 1, soleMember: 'Alice', yours: false },
        { teamId: 2, name: 'The duo', color: '#00ff00', rank: 2, score: '3 tiles', members: 2, soleMember: null, yours: false },
      ] }],
    },
  }), 'board')!;
  const nodes = walk(ui);
  assert.ok(nodes.some((x) => (x.on as { a?: string; rsn?: string } | undefined)?.a === 'lookup' && (x.on as { rsn?: string }).rsn === 'Alice'));
  assert.ok(nodes.some((x) => (x.on as { args?: { team?: string } } | undefined)?.args?.team === '2'));
  assert.ok(texts(ui).includes('2 teams'));
});

test('two live boards with one name: each card says its #id and opens by id, with a way back to the list', () => {
  const lab = { id: 31, title: 'Summer Bingo', startDate: '2026-10-20T00:00:00Z', endDate: null, status: 'active', boardSize: 5, tileCount: 25, format: 'bingo', scoringMode: 'tiles' };
  const d = base(liveCfg(), {
    cfg: { ...liveCfg(), panel: { ...liveCfg().panel, scheduled: [lab as ScheduleBingo] } },
    myBoards: [{ eventId: 31, name: 'Summer Bingo', clan: 'afk', clanName: 'AFK', teamId: 3, teamName: 'Ruby', tilesComplete: 1, tilesTotal: 9, pointsScored: false }],
  } as never);
  const all = texts(homeUi(d));
  assert.ok(all.includes('Summer Bingo #5') && all.includes('Summer Bingo #31'));
  const open = walk(homeUi(d)).map((n) => n.on as { a?: string; v?: string; args?: Record<string, string> } | undefined).find((on) => on?.v === 'board');
  assert.deepEqual(open?.args, { event: '31', back: 'events', backLabel: 'All events', title: 'Summer Bingo #31' });
  assert.ok(eventUi(d, 'events') === null, 'the Back lands on the list');
  assert.ok(texts(eventUi(d, 'board')!).includes('Summer Bingo #5'), 'the live board’s own page says which one it is');
  assert.ok(!texts(homeUi(base(liveCfg()))).some((t) => t.includes('#')), 'no tag while names differ');
});

test('rank moves: a green ▲ or coral ▼ by a rank that changed today, nothing by one that didn’t', () => {
  const team = (teamId: number, rank: number, move: number | null, yours = false) => ({ teamId, name: `T${teamId}`, color: '#ff0000', rank, score: `${10 - rank} tiles`, members: 2, yours, move });
  const ui = eventUi(base(liveCfg(), { standings: [team(1, 1, 2), team(2, 2, -1, true), team(3, 3, null)] }), 'board')!;
  const marks = walk(ui).filter((x) => x.t === 'text' && (x.icon as { glyph?: string } | undefined)?.glyph && ['up', 'down'].includes((x.icon as { glyph: string }).glyph));
  // Standings rows (T1 ▲2, T2 ▼1) and your top card's place (▼1); T3 unchanged shows nothing.
  assert.deepEqual(marks.map((m) => [m.s, (m.icon as { glyph: string }).glyph, m.color]), [['1', 'down', '#ff7a6b'], ['2', 'up', '#6fdc6f'], ['1', 'down', '#ff7a6b']]);
  const none = eventUi(base(liveCfg(), { standings: [team(1, 1, null), team(2, 2, null, true)] }), 'board')!;
  assert.ok(!walk(none).some((x) => (x.icon as { glyph?: string } | undefined)?.glyph === 'up' || (x.icon as { glyph?: string } | undefined)?.glyph === 'down'), 'no baseline: no marks');
});

// RACE_FIXTURES=<dir> also writes the Clan tab's pages as views for the plugin's offscreen render test.
if (process.env.RACE_FIXTURES) {
  const dir = process.env.RACE_FIXTURES;
  const write = (name: string, ui: Node | null) => writeFileSync(`${dir}/${name}.json`, JSON.stringify({ ui }));
  // Relative to when the render runs: the plugin's countdowns tick against its own clock.
  const at0 = Date.now();
  const iso = (mins: number) => new Date(at0 + mins * 60_000).toISOString();
  const ce = (id: number, title: string, mins: number, extra: Record<string, unknown> = {}) => ({
    id, title, description: 'Bring warm clothing and a tinderbox. Crates split by the host at the end.', location: 'Wintertodt', world: 309, icon: 'wintertodt', imageUrl: null, channels: null, postChannel: null, host: 'Lab~Field146',
    repeat: 'weekly' as const, timezone: 'UTC', durationMin: 60, startsAt: iso(mins), repeatUntil: null, ping: false,
    occurrence: { start: iso(mins), end: iso(mins + 60) }, phase: 'upcoming' as const, going: 9, goingNames: ['Lab~Field4', 'Lab~Field7', 'Lab~Field9', 'Lab~Field10', 'Lab~Field17'], mine: false,
    modules: NO_MODULES, signup: null, surveyOpen: false, ...extra,
  });
  const signups = { ...NO_MODULES, signups: { ...NO_MODULES.signups, on: true, cap: 10 }, fee: { on: true, amount: 50_000 } };
  const events = [
    ce(1, 'Wintertodt mass', 320, { mine: true }),
    ce(2, 'GE drop party', 1620, { location: 'Grand Exchange', world: 302, going: 14 }),
    ce(3, 'Barrows boat trip', 2940, { location: 'Barrows', world: 416, going: 6, modules: signups, signup: { open: true, reason: null, cap: 10, hasForm: false, myStatus: null, myFee: null } }),
  ];
  const team = (teamId: number, name: string, color: string, rank: number, score: number, move: number | null, yours = false) => ({ teamId, name, color, rank, score: `${score} tiles`, members: 5, yours, move });
  const tiles25 = Array.from({ length: 25 }, (_, i) => ({ ...tile(i + 1, i < 14 ? 1 : 0, 1), label: ['Kill 5 bosses', 'Raid or Zulrah unique ×3', 'Log 10 Wintertodt crates', 'Vorkath under 2:00', 'Hard Ardougne diary'][i % 5] + (i >= 5 ? ` ${i}` : '') }));
  tiles25[14] = { ...tiles25[14], label: 'Kill 5 bosses', current: 4, goal: 5, complete: false };
  tiles25[15] = { ...tiles25[15], label: 'Raid or Zulrah unique ×3', current: 1, goal: 3, complete: false };
  tiles25[16] = { ...tiles25[16], label: 'Log 10 Wintertodt crates', current: 6, goal: 10, complete: false };
  const bingoCfg = liveCfg({
    clanName: 'Iron Forge',
    activeClan: { slug: 'iron-forge', name: 'Iron Forge' },
    event: { id: 5, name: 'Autumn Bingo', format: 'bingo', scoringMode: 'tiles', endDate: iso(3120) },
    board: { tilesComplete: 14, tilesTotal: 25, pointsScored: false },
    panel: {
      tiles: tiles25,
      activeNow: [{ tileId: 17, workers: ['Lab~Field4', 'You'], self: false, gains: { 'Lab~Field4': 4, You: 2 } }],
      scheduled: [{ id: 12, title: 'Spooky Leagues', startDate: iso(4440), endDate: null, status: 'upcoming', boardSize: 60, tileCount: 60, format: 'bingo', scoringMode: 'points', yourEntry: 'entered' }],
      weeklies: [{ id: 9, title: 'Skill of the Week', type: 'skill', metric: 'runecraft', metricLabel: 'Runecraft', status: 'active', startDate: iso(-7000), endDate: iso(3120) }],
    },
  });
  const weekTop = [
    { rank: 1, rsn: 'Lab~Field146', gained: 1_200_000, self: false, move: null },
    { rank: 2, rsn: 'Lab~Field4', gained: 904_000, self: false, move: 1 },
    { rank: 3, rsn: 'Lab~Field88', gained: 611_000, self: false, move: -1 },
    ...Array.from({ length: 5 }, (_, i) => ({ rank: i + 4, rsn: `Lab~Field${20 + i}`, gained: 500_000 - i * 50_000, self: false, move: null })),
    { rank: 9, rsn: 'Drenvox', gained: 182_000, self: true, move: 3 },
  ];
  const data = base(bingoCfg, {
    now: at0,
    standings: [team(1, 'Iron Lads', '#4aa3ff', 1, 16, null), team(2, 'Jade', '#5fd35f', 2, 15, 1), team(3, 'Ruby', '#e05a5a', 3, 14, -1, true), team(4, 'Amethyst', '#b38cff', 4, 11, null)],
    feed: [
      { id: 'c1', ts: iso(-5), player: 'Lab~Field4', tileId: 3, tileLabel: 'Barrows set', kind: 'complete', amount: 0, isSelf: false },
      { id: 's1', ts: iso(-10), player: 'Drenvox', tileId: 16, tileLabel: 'Raid or Zulrah unique ×3', kind: 'progress', amount: 1, isSelf: true },
      { id: 's2', ts: iso(-20), player: 'Lab~Field7', tileId: 15, tileLabel: 'Kill 5 bosses', kind: 'progress', amount: 2, isSelf: false },
    ] as ActivityEntry[],
    weekly: new Map([[9, { total: 37, top: weekTop, you: weekTop[8] }]]),
    clanEvents: events,
    boardPath: '/c/iron-forge/events/5',
    clanPath: '/c/iron-forge',
    chatOn: true,
    supportCta: true,
  });
  write('clan-list', homeUi(data));
  write('clan-bingo', eventUi(data, 'board'));
  write('clan-weekly', eventUi(data, 'weekly:9'));
  write('clan-event', eventUi({ ...data, clanEvents: [events[2], events[0]] }, 'clan-event:3'));
  write('clan-event-going', eventUi(data, 'clan-event:1'));
  const registered = { ...events[2], mine: true, going: 7, signup: { open: true, reason: null, cap: 10, hasForm: false, myStatus: 'pending', myFee: 'pending' } };
  write('clan-event-registered', eventUi({ ...data, clanEvents: [registered] }, 'clan-event:3'));
  const quiet = base({ clanName: 'Iron Forge', activeClan: { slug: 'iron-forge', name: 'Iron Forge' }, panel: { tiles: [], scheduled: [], weeklies: [] } }, { live: false, now: at0, clanEvents: events, clanPath: '/c/iron-forge', supportCta: true });
  write('clan-home', homeUi(quiet));
}

// A row on "Your live boards" opens the same full event page the followed board gets, for its own board.
test('a second board opens its own event page (home page for bingo, race page for a race), back to the Clan tab', () => {
  const loads = (n: Node) => walk(n).flatMap((x) => (x.on && (x.on as { a: string }).a === 'load' ? [x.on as { v: string; args?: Record<string, string> }] : []));
  // The Clan tab: the second board's row asks for open 'board:9', not the tile list.
  const tab = homeUi(base(liveCfg({ boards: [{ eventId: 5, name: 'Summer', clan: 'afk', clanName: 'AFK', teamId: 1, teamName: 'Red', tilesComplete: 1, tilesTotal: 4, pointsScored: false }, { eventId: 9, name: 'Winter', clan: 'afk', clanName: 'AFK', teamId: 2, teamName: 'Blue', tilesComplete: 2, tilesTotal: 8, pointsScored: false }] as never }), { myBoards: [{ eventId: 9, name: 'Winter', clan: 'afk', clanName: 'AFK', teamId: 2, teamName: 'Blue', tilesComplete: 2, tilesTotal: 8, pointsScored: false }] as never }));
  const row = loads(tab).find((o) => o.args?.open === 'board:9');
  assert.ok(row && row.v === 'home', 'the row loads the home page for board 9');
  assert.ok(!loads(tab).some((o) => o.v === 'board' && o.args?.event === '9'), 'no tile-list link for it');

  // The page itself: board 9's data, links that stay on it, one way back to the Clan tab.
  const cfg9 = liveCfg({ event: { id: 9, name: 'Winter Bingo', endDate: null } as never, panel: { tiles: [tile(1, 2, 8)] } });
  const page = eventUi(base(cfg9, { boardPath: '/c/afk/events/9', standings: [{ teamId: 2, name: 'Blue', color: '#0000ff', rank: 1, score: '2 tiles', members: 3, yours: true }] }), 'board:9')!;
  assert.ok(texts(page).includes('Winter Bingo') && texts(page).some((t) => t.startsWith('Blue')));
  const links = loads(page);
  assert.ok(!links.some((o) => o.args?.event === '0' || o.args?.back === 'board' || o.args?.open === 'board'), 'nothing falls back to the followed board');
  assert.ok(links.some((o) => o.v === 'teams' && o.args?.event === '9' && o.args?.back === 'board:9'));
  const back = links.filter((o) => o.v === 'home' && !o.args?.open);
  assert.ok(back.length >= 1, 'back is the Clan tab');
});

test('a race board opened from the card is the race page, re-pointed at that board', () => {
  const cfg = { event: { id: 9, name: 'Race 9', race: { steps: 4, stepsDone: 1, finished: false, mode: 'achieve', open: [], pickFrom: [], rank: 1, entrants: 5, leaderSteps: 1, atYourStep: 1, ahead: 0 }, endDate: null }, board: { tilesComplete: 1, tilesTotal: 10, pointsScored: false }, panel: { tiles: [tile(1, 1, 5)] } } as unknown as HomeConfig;
  const rc = { eventId: 9, claimBlock: null, pins: [], boardPath: '/events/9', progress: new Map() } as never;
  const page = eventUi(base(cfg, { raceBoard: { board: raceBoard([1]), ctx: rc } as never }), 'board:9')!;
  const json = JSON.stringify(page);
  assert.ok(/Tile race/.test(json), 'the race page');
  assert.ok(!/"event":"0"/.test(json) && !/"home":"board"/.test(json));
  assert.ok(/"open":"board:9"/.test(json) && /"event":"9"/.test(json));
});

test('a long mission run stays short: live always, the latest two finished, the next two locked', () => {
  const gone = Array.from({ length: 6 }, (_, i) => ({ tileId: 100 + i, label: `Old ${i}`, points: 5, revealedAt: '2026-10-26T06:00:00Z', expiresAt: '2026-10-26T07:00:00Z' }));
  const ui = eventUi(base(liveCfg({
    event: { id: 5, name: 'Ladder', format: 'ladder', nextRevealAt: '2026-10-26T12:30:00Z', missions: [...gone, { tileId: 1, label: 'Kill 5', points: 100, revealedAt: '2026-10-26T11:00:00Z', expiresAt: null }], lockedMissions: Array.from({ length: 5 }, (_, i) => ({ label: `Soon ${i}` })), monthlyStandings: { yourRank: 2, yourPoints: 340 } },
  })), 'board')!;
  const all = texts(ui);
  assert.ok(all.includes('4 earlier missions finished') && !all.includes('Old 3') && all.includes('Old 4') && all.includes('Old 5'));
  assert.ok(all.includes('Kill 5') && all.includes('Soon 1') && !all.includes('Soon 2') && all.includes('+3 more locked'));
});

test('the weekly page of a team competition shows your team and the standings', () => {
  const g = (rank: number, name: string, you: boolean) => ({ rank, name, colour: null, total: 1000 * (5 - rank), average: 100, members: 4, you, top: [{ rsn: 'Secret', gained: 1 }] });
  const standings = [g(1, 'Red', false), g(2, 'Blue', true)];
  const groups = { mode: 'teams' as const, noun: 'team' as const, of: 2, you: { ...standings[1], line: '' }, standings };
  const top = [{ rank: 1, rsn: 'P1', gained: 5000, self: false }];
  const ui = eventUi(base(liveCfg({ panel: { weeklies: [{ id: 3, title: 'KC week', type: 'boss', metric: 'zulrah', metricLabel: 'Zulrah', status: 'active', startDate: '2026-10-20T00:00:00Z', endDate: '2026-10-27T00:00:00Z' }] } }), {
    weekly: new Map([[3, { total: 8, top, you: null, groups }]]),
  }), 'weekly:3')!;
  const all = texts(ui);
  assert.ok(all.includes('Team standings') && all.includes('1. Red') && all.includes('2. Blue (you)'));
  assert.ok(all.some((t) => t.startsWith('Your team: 2nd of 2')));
  assert.ok(!all.includes('Secret'), 'standings carry names and totals only');
});

test('a weekly with prizes lists them on its page, and one without has no prize card', async () => {
  const { __weeklyPageForTest } = await import('../src/lib/pluginUi/homeUi.ts');
  const w = { id: 9, title: 'Pet hunt: Pet chaos elemental', type: 'hunt', metric: 'x', metricLabel: 'Pet chaos elemental', status: 'upcoming', startDate: '2026-11-21T20:00:00Z', endDate: '2026-11-28T20:00:00Z' };
  const paid = JSON.stringify(__weeklyPageForTest({ ...w, prizeGp: [10_000_000, 5_000_000] }, Date.parse('2026-11-17T12:00:00Z')));
  assert.match(paid, /"Prizes"/);
  assert.match(paid, /1st/);
  assert.match(paid, /15(\.0)?m in all/i);
  assert.match(paid, /21 Nov 20:00 to 28 Nov 20:00 UTC/);
  assert.match(paid, /"Pet chaos elemental"/, 'the name is whole, not clipped');
  const free = JSON.stringify(__weeklyPageForTest(w, Date.parse('2026-11-17T12:00:00Z')));
  assert.ok(!free.includes('"Prizes"'));
});

test('a weekly paid in Hardcore Worlds gp says so on its prize card, and tags HCW entrants', async () => {
  const { __weeklyPageForTest } = await import('../src/lib/pluginUi/homeUi.ts');
  const w = { id: 9, title: 'SOTW', type: 'skill', metric: 'woodcutting', metricLabel: 'Woodcutting', status: 'upcoming', startDate: '2026-11-21T20:00:00Z', endDate: '2026-11-28T20:00:00Z' };
  const hcw = JSON.stringify(__weeklyPageForTest({ ...w, prizeGp: [4_000_000, 2_000_000], prizeCurrency: 'hcw' }, Date.parse('2026-11-17T12:00:00Z')));
  assert.match(hcw, /6(\.0)?m HCW gp in all/i);
  assert.match(hcw, /4(\.0)?m HCW gp/i);
  assert.match(hcw, /Paid in Hardcore Worlds gp/);
  const gp = JSON.stringify(__weeklyPageForTest({ ...w, prizeGp: [4_000_000] }, Date.parse('2026-11-17T12:00:00Z')));
  assert.ok(!gp.includes('HCW'), 'a main game prize reads as before');

  const live = { ...w, id: 3, status: 'active' };
  const top = [
    { rank: 1, rsn: 'hyperi0n', gained: 5000, self: false },
    { rank: 2, rsn: 'Anvil Plugin', gained: 4000, self: false, tag: 'HCW' },
    { rank: 3, rsn: 'Drenvox', gained: 3000, self: false, tag: 'HCW', stopped: true },
  ];
  const ui = eventUi(base(liveCfg({ panel: { weeklies: [live] } }), { weekly: new Map([[3, { total: 3, top, you: null }]]) }), 'weekly:3')!;
  const all = texts(ui);
  assert.ok(all.includes('HCW') && all.includes('HCW fell'));
  assert.equal(all.filter((t) => t.startsWith('HCW')).length, 2, 'only the Hardcore Worlds characters are tagged');
});

test('a Boss Rush page spells out its rules and scores in points', async () => {
  const { __weeklyPageForTest } = await import('../src/lib/pluginUi/homeUi.ts');
  const { DEFAULT_RUSH, rushRuleLines } = await import('../src/lib/bossRushRules.ts');
  const rushRules = rushRuleLines({ ...DEFAULT_RUSH, targets: ['Chambers of Xeric', 'Theatre of Blood', 'Tombs of Amascut', 'Tombs of Amascut: Expert Mode'] });
  const w = {
    id: 9,
    title: 'Boss Rush: raids',
    type: 'hunt',
    metric: 'x',
    metricLabel: 'Raids, kills + rare drops - deaths',
    status: 'upcoming',
    startDate: '2026-11-21T20:00:00Z',
    endDate: '2026-11-28T20:00:00Z',
    rushRules,
    huntItems: [{ id: 20997, name: 'Twisted bow', pts: 10 }, { id: 13652, name: 'Dragon claws' }],
    prizeGp: [10_000_000, 5_000_000, 2_000_000],
  };
  const page = JSON.stringify(__weeklyPageForTest(w, Date.parse('2026-11-17T12:00:00Z')));
  assert.match(page, /"How it scores, prizes"/);
  assert.match(page, /"Boss Rush"/);
  assert.match(page, /"Kill"/);
  assert.match(page, /"\+1 pt"/);
  assert.match(page, /"Puzzles and mechanics count too\."/);
  assert.match(page, /"Together"/);
  assert.match(page, /"Prizes"/);
  assert.match(page, /"Drops that score"/);
  assert.match(page, /"\+10"/);
  assert.ok(!page.includes('Dragon claws'), 'a drop worth nothing is not listed');
  // Before it starts the section is open; the prizes ride in it, not in a card of their own.
  const toggle = (__weeklyPageForTest(w, Date.parse('2026-11-17T12:00:00Z')) as { t: string; c?: { t: string; off?: unknown }[] }[]).flatMap((n) => (n.c ?? []).filter((c) => c.t === 'toggle'));
  assert.ok(JSON.stringify(toggle[0]?.off).includes('Hide'), 'open before it starts');
  assert.ok(!page.includes('kills + rare drops'), 'the long target line is left to the title');

  // Running, nobody scored: one line and your own row, not ten rows of zeros.
  const live = { ...w, id: 5, status: 'active', startDate: '2026-11-20T00:00:00Z' };
  const top = Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, rsn: `P${i + 1}`, gained: 0, self: false }));
  const ui = eventUi(base(liveCfg({ panel: { weeklies: [live] } }), { weekly: new Map([[5, { total: 156, top, you: { rank: 40, rsn: 'dead person', gained: 0, self: true } }]]) }), 'weekly:5')!;
  const all = texts(ui);
  assert.ok(all.some((t) => t.startsWith('No points yet')));
  assert.ok(!all.includes('P2'), 'no list of zeros');
  assert.ok(all.includes('dead person'));
  // Once it runs the section is shut: "Show" to open it.
  const shut = JSON.stringify(ui);
  assert.match(shut, /"Show"/);
});

test('a goals board is not a clan event: the Clan tab leaves it out (it lives on the You tab)', () => {
  const goals = { eventId: 54, name: 'My goals', clan: 'g-x', clanName: 'dead person', teamId: 1, teamName: 'dead person', tilesComplete: 0, tilesTotal: 1, pointsScored: false, goals: true as const, openGoals: ['Augury / Dex'] };
  const all = texts(homeUi(base({ clanName: 'AFK' } as HomeConfig, { live: false, myBoards: [goals] })));
  assert.ok(!all.some((t) => /live board|My goals|Augury/.test(t)), all.join(' | '));
});

test('a goals board opened as a board page is its goals: no feed, chat, teams or points', () => {
  const goalRow = { eventId: 5, name: 'My goals', clan: 'g-x', clanName: 'x', teamId: 1, teamName: 'x', tilesComplete: 0, tilesTotal: 2, pointsScored: false, goals: true as const, openGoals: [] };
  const d = base(liveCfg({ boards: [goalRow], panel: { ...liveCfg().panel, tiles: [tile(1, 0, 1, { label: 'Alchemical Hydra log' }), tile(2, 40, 100, { label: '100 Zulrah kills' })] } } as never));
  const page = eventUi(d, 'board')!;
  const all = texts(page);
  assert.ok(all.includes('0 of 2 done') && all.includes('Alchemical Hydra log') && all.includes('40 / 100'));
  assert.ok(!all.some((t) => /pts|Feed|Chat|Teams|Nearest/.test(t)), all.join(' | '));
  assert.ok(walk(page).some((n) => (n.on as { a?: string; path?: string } | undefined)?.path === '/goals/5'));
});

test('a road (Shortcuts and skulls): step of steps, the one tile that counts, the road on the site', () => {
  const road = (snakes: NonNullable<NonNullable<HomeConfig['event']>['snakes']>, tiles = [tile(7, 0, 1)]) =>
    texts(eventUi(base(liveCfg({ event: { id: 5, name: 'The road', format: 'bingo', scoringMode: 'tiles', snakes }, board: { tilesComplete: 3, tilesTotal: 60, pointsScored: false }, panel: { tiles } })), 'board')!);
  const on = road({ steps: 60, step: 23, finished: false, place: null, roll: 'auto', tileId: 7 });
  assert.ok(on.includes('Shortcuts and skulls'));
  assert.ok(on.includes('Step 23 of 60'));
  assert.ok(on.includes('Your step') && on.includes('Tile 7'));
  assert.ok(on.includes('Only this tile counts. Finish it and the die rolls you on.'));
  assert.ok(on.includes('View the road') && !on.some((t) => /^View all/.test(t)));
  assert.ok(road({ steps: 60, step: 23, finished: false, place: null, roll: 'captain', tileId: 7 }).includes('Only this tile counts. Finish it, then your captain rolls.'));
  assert.ok(road({ steps: 60, step: 0, finished: false, place: null, roll: 'auto', tileId: null }, []).includes('The road opens when the event starts.'));
  const done = road({ steps: 60, step: 61, finished: true, place: 2, roll: 'auto', tileId: null }, []);
  assert.ok(done.includes('2nd over the line') && !done.includes('Your step'));
  // The home card counts steps, not tiles.
  const home = texts(homeUi(base(liveCfg({ event: { id: 5, name: 'The road', format: 'bingo', scoringMode: 'tiles', snakes: { steps: 60, step: 23, finished: false, place: null, roll: 'auto', tileId: 7 } }, panel: { tiles: [tile(7, 0, 1)] } }))));
  assert.ok(home.includes('22 / 60 steps'), home.join(' | '));
});

test('an open clan vote takes the place of "nothing live", and each option is a press', () => {
  const opt = (id: string, label: string, votes: number) => ({ id, type: 'boss', metric: 'vorkath', label, detail: null, icon: null, art: [], votes });
  const poll = { id: 3, kind: 'vote', status: 'open', question: 'Next?', options: [opt('1', 'DT2 bosses', 4), opt('2', 'Vorkath', 1)], multi: false, closesAt: '2026-10-27T12:00:00Z', pickBy: null, maxPicks: 1, voters: 5, mine: ['2'], result: {}, onDiscord: true, oneVote: true, createdAt: '', runs: '7 days' };
  const idle: HomeConfig = { clanName: 'The AFK Spot', activeClan: { slug: 'afk' }, panel: { tiles: [], activeNow: [], scheduled: [], weeklies: [] } };
  assert.ok(texts(homeUi(base(idle, { live: false }))).includes('Nothing live right now'));
  const ui = homeUi(base(idle, { live: false, polls: { polls: [poll], canVote: true } }));
  assert.ok(!texts(ui).includes('Nothing live right now'));
  assert.ok(texts(ui).includes('DT2 bosses') && texts(ui).includes('5 voted'));
  const acts = walk(ui).flatMap((n) => { const on = n.on as { act?: string; args?: Record<string, string> } | undefined; return on?.act === 'poll-vote' ? [on.args] : []; });
  assert.deepEqual(acts, [{ poll: '3', option: '1', clan: 'afk' }, { poll: '3', option: '2', clan: 'afk' }]);
  const outsider = homeUi(base(idle, { live: false, polls: { polls: [poll], canVote: false } }));
  assert.ok(!JSON.stringify(outsider).includes('poll-vote'));
  // A long poll scrolls inside its card in the order it was written, whatever the votes say, and nothing on it is lost.
  const long = homeUi(base(idle, { live: false, polls: { polls: [{ ...poll, options: Array.from({ length: 30 }, (_, i) => opt(String(i + 1), `Boss ${i + 1}`, i)) }], canVote: true } }));
  assert.equal(JSON.stringify(long).split('"poll-vote"').length - 1, 30);
  const list = walk(long).find((n) => n.t === 'filter') as { h?: number; box?: boolean } | undefined;
  assert.ok(list?.h && !list.box, 'scrolls, with no search box');
  assert.ok(texts(long).includes('30 options, 5 voted'));
  assert.equal(texts(long).find((t) => /^Boss /.test(t)), 'Boss 1');
  // A leader below the rows in sight is named above them, which stay put; one in sight isn't said twice.
  const lead = (...votes: number[]) => texts(homeUi(base(idle, { live: false, polls: { polls: [{ ...poll, options: votes.map((v, i) => opt(String(i + 1), `Boss ${i + 1}`, v)) }], canVote: true } }))).find((x) => /^Leading|^Tied|tied on/.test(x));
  const seen = [0, 0, 0, 0, 0];
  assert.deepEqual([lead(0, ...seen, 1), lead(2, ...seen, 4), lead(2, ...seen, 2), lead(2, ...seen, 2, 2)], ['Leading: Boss 7, 1 vote', 'Leading: Boss 7, 4 votes', 'Tied: Boss 1, Boss 7', '3 tied on 2 votes']);
  assert.deepEqual([lead(0, ...seen, 0), lead(4, ...seen, 1), lead(2, 2, 0, 0, 0, 0, 1), lead(4, 1, 0)], [undefined, undefined, undefined, undefined]);
  // A picture arriving late must not make its row taller than the card was measured for.
  const pics = [...walk(ui), ...walk(long)].filter((n) => n.t === 'icon' && n.boss) as { w?: number; h?: number }[];
  assert.ok(pics.length === 32 && pics.every((n) => n.w && n.h));
});
