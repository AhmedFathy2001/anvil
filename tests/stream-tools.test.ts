// A streamer's tools on their own platform, the pure half (lib/streamTools/rules, twitchExt,
// lib/push/streamOverlayRoom): game-message parsing, the tally held to a delay, the replies, the
// overlay and panel payloads, the layers a URL may pick, and the Twitch extension token check.
//
// Run: npx tsx --test tests/stream-tools.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  durationLine,
  foldFrames,
  formatCentis,
  formatDiff,
  isStreamOverlayKey,
  killCountLine,
  layersForUrl,
  newStreamOverlayKey,
  overlayPayload,
  panelPayload,
  parseGameTime,
  parseLayers,
  parseStreamCommand,
  pickKillStats,
  readTally,
  replyFor,
  statsAsOf,
  TALLY_MAX_KILLS,
  type StreamStats,
} from '../src/lib/streamTools/rules.ts';
import type { LiveStats } from '../src/lib/liveLayer/stats.ts';
import { signTwitchExtJwt, twitchExtConfig, twitchExtOriginOk, verifyTwitchExtJwt } from '../src/lib/streamTools/twitchExt.ts';
import { StreamOverlayRooms, parseStreamOverlayNotice, STREAM_OVERLAY_NUDGE } from '../src/lib/push/streamOverlayRoom.ts';
import { parseChatCommand, joinTriggerOf } from '../src/lib/twitchBot/wire.ts';

const GAME = 0;
const PUBLIC = 2;
/** A tick with chat lines [type, name, text]. */
const tick = (ms: number, chat: [number, string, string][]) => [ms, 0, [], [], [], { chat }];

test('game times parse and print as the game writes them', () => {
  assert.equal(parseGameTime('1:24'), 8400);
  assert.equal(parseGameTime('1:24.60'), 8460);
  assert.equal(parseGameTime('1:02:03'), 372300);
  assert.equal(parseGameTime('45.6'), 4560);
  assert.equal(parseGameTime('soon'), null);
  assert.equal(formatCentis(8400), '1:24');
  assert.equal(formatCentis(8460), '1:24.60');
  assert.equal(formatCentis(372300), '1:02:03');
  assert.equal(formatCentis(null), '-');
  assert.equal(formatDiff(-400), '-0:04');
  assert.equal(formatDiff(100), '+0:01');
  assert.equal(formatDiff(0), '0:00');
});

test('kill count and duration lines, colour tags and all', () => {
  assert.deepEqual(killCountLine('Your Vorkath kill count is: <col=ff0000>24</col>.'), { boss: 'Vorkath', kc: 24 });
  assert.deepEqual(killCountLine('Your completed Theatre of Blood count is: 1,203.'), { boss: 'Theatre of Blood', kc: 1203 });
  assert.equal(killCountLine('You have a funny feeling like you are being followed.'), null);
  assert.deepEqual(durationLine('Fight duration: <col=ff0000>1:24.60</col> (new personal best)'), { centis: 8460, newPb: true, pb: null });
  assert.deepEqual(durationLine('Fight duration: <col=ff0000>1:31</col>. Personal best: 1:24'), { centis: 9100, newPb: false, pb: 8400 });
  assert.equal(durationLine('Duration is good'), null);
});

test('the tally: a kill counts once however often the chat box redraws it, typed lines never count', () => {
  const a = foldFrames(null, 7, [
    tick(1000, [[GAME, '', 'Fight duration: 1:30'], [GAME, '', 'Your Vorkath kill count is: 23.']]),
    tick(1600, [[GAME, '', 'Fight duration: 1:30'], [GAME, '', 'Your Vorkath kill count is: 23.']]),
    // Somebody typing the same words in public chat is not a kill.
    tick(1700, [[PUBLIC, 'Troll', 'Your Vorkath kill count is: 999.']]),
  ]);
  assert.equal(a.changed, true);
  assert.equal(a.tally.kills.length, 1);
  assert.deepEqual(a.tally.kills[0], { at: 1000, boss: 'Vorkath', kc: 23, centis: 9000, newPb: false });
  const b = foldFrames(a.tally, 7, [tick(90_000, [[GAME, '', 'Fight duration: 1:24 (new personal best)'], [GAME, '', 'Your Vorkath kill count is: 24.']])]);
  assert.equal(b.tally.kills.length, 2);
  assert.equal(b.tally.kills[1].newPb, true);
  const same = foldFrames(b.tally, 7, [tick(90_600, [[GAME, '', 'Your Vorkath kill count is: 24.']])]);
  assert.equal(same.changed, false);
  // A new stream starts a new tally.
  const fresh = foldFrames(b.tally, 8, []);
  assert.equal(fresh.changed, true);
  assert.equal(fresh.tally.kills.length, 0);
  assert.deepEqual(readTally(JSON.parse(JSON.stringify(b.tally))), b.tally);
  assert.equal(readTally({ streamId: 'x' }), null);
});

test('the tally keeps its recent end on a long grind', () => {
  const frames = Array.from({ length: TALLY_MAX_KILLS + 20 }, (_, i) => tick(i * 1000, [[GAME, '', `Your Zulrah kill count is: ${i + 1}.`]]));
  const t = foldFrames(null, 1, frames).tally;
  assert.equal(t.kills.length, TALLY_MAX_KILLS);
  assert.equal(t.kills[t.kills.length - 1].kc, TALLY_MAX_KILLS + 20);
});

test('statsAsOf never counts a kill after the delayed edge', () => {
  const t = foldFrames(null, 1, [
    tick(1000, [[GAME, '', 'Fight duration: 1:30'], [GAME, '', 'Your Vorkath kill count is: 1.']]),
    tick(100_000, [[GAME, '', 'Fight duration: 1:20'], [GAME, '', 'Your Vorkath kill count is: 2.']]),
  ]).tally;
  const now = statsAsOf(t, 100_000)!;
  assert.equal(now.kills, 2);
  assert.equal(now.bestCentis, 8000);
  assert.equal(now.avgCentis, 8500);
  const delayed = statsAsOf(t, 100_000 - 30_000)!;
  assert.equal(delayed.kills, 1, 'the second kill is not shown before the picture shows it');
  assert.equal(delayed.lastCentis, 9000);
  assert.equal(statsAsOf(t, 500), null);
  assert.equal(statsAsOf(null, 1e15), null);
});

const STATS: StreamStats = {
  name: 'Moys',
  live: true,
  kills: { boss: 'Vorkath', kills: 23, avgCentis: 10100, bestCentis: 8600, lastCentis: 8400, lastKc: 24 },
  pbCentis: 8800,
  drops: [{ name: 'Draconic visage', itemId: 11286, valueGp: 3_000_000, at: 5 }],
  board: { event: 'Winter Bingo', team: 'Team Ember', color: '#e3b38a', done: 10, total: 25, cells: [{ label: 'Visage', icon: '/img/items/11286.png', done: true }], cols: 5, url: 'https://anvil.test/c/x/events/1' },
  pageUrl: 'https://anvil.test/p/Moys',
  watchUrl: 'https://anvil.test/live/abc',
};

test('replies: one line each, only from the summary', () => {
  assert.equal(replyFor('stats', STATS), 'Moys: 23 Vorkath kills this stream, average 1:41, best 1:26. Last kill -0:04 against PB.');
  assert.equal(replyFor('board', STATS), 'Team Ember has 10 of 25 in Winter Bingo. Board: https://anvil.test/c/x/events/1');
  assert.equal(replyFor('pb', STATS), 'Moys’s Vorkath personal best: 1:28.');
  assert.equal(replyFor('anvil', STATS), 'Watch Moys in 3D on Anvil: https://anvil.test/live/abc');
  assert.equal(replyFor('anvil', { ...STATS, watchUrl: null }), 'Moys on Anvil: https://anvil.test/p/Moys');
  assert.match(replyFor('stats', { ...STATS, live: false }), /isn’t live on Anvil/);
  assert.match(replyFor('board', { ...STATS, board: null }), /isn’t on a public event board/);
  for (const c of ['stats', 'board', 'pb', 'anvil'] as const) {
    const r = replyFor(c, { ...STATS, name: 'x'.repeat(900) });
    assert.ok(r.length <= 480, c);
    assert.ok(!/ · /.test(r));
  }
});

test('chat commands: only the four words (and !join) at the start of a line', () => {
  assert.equal(parseStreamCommand('!stats'), 'stats');
  assert.equal(parseStreamCommand('  !PB please'), 'pb');
  assert.equal(parseStreamCommand('!statsplz'), null);
  assert.equal(parseStreamCommand('what are the !stats'), null);
  assert.equal(parseChatCommand('!board'), 'board');
  assert.equal(parseChatCommand('!join'), 'join');
  assert.equal(parseChatCommand('!anvilx'), null);
  const frame = {
    metadata: { message_type: 'notification' },
    payload: { subscription: { type: 'channel.chat.message' }, event: { broadcaster_user_id: '12', chatter_user_id: '5', message_id: 'm1', message: { text: '!stats' } } },
  };
  assert.deepEqual(joinTriggerOf(frame, '999'), { broadcasterId: '12', messageId: 'm1', cmd: 'stats' });
});

test('layers: all on by default, a URL narrows them and can never turn one on', () => {
  const all = parseLayers(null);
  assert.deepEqual(all, { board: true, ticker: true, splits: true, drop: true });
  const some = parseLayers({ board: false });
  assert.deepEqual(layersForUrl(some, 'board,ticker'), { board: false, ticker: true, splits: false, drop: false });
  assert.deepEqual(layersForUrl(some, 'nonsense'), some);
  assert.deepEqual(layersForUrl(some, null), some);
});

test('overlay payload: a switched-off layer sends nothing of its own', () => {
  const p = overlayPayload(STATS, { board: false, ticker: true, splits: false, drop: false }, () => '/img/x.png');
  assert.equal(p.board, undefined);
  assert.equal(p.splits, undefined);
  assert.equal(p.drop, undefined);
  assert.deepEqual(p.ticker, { kills: 23, boss: 'Vorkath', avg: '1:41', best: '1:26', drops: ['Draconic visage'] });
  const all = overlayPayload(STATS, parseLayers({}), (id) => `/img/items/${id}.png`);
  assert.equal(all.splits!.rows[0].diff, '-0:04');
  assert.equal(all.splits!.rows[0].ahead, true);
  assert.equal(all.drop!.icon, '/img/items/11286.png');
  assert.equal(all.board!.done, 10);
});

/** The layer's summary of a stream: three Vorkath kills, the newest with HP splits against the best. */
const LAYER: LiveStats = {
  kills: 3,
  focus: {
    npcId: 8061,
    name: 'Vorkath',
    kills: 3,
    bestMs: 84_000,
    averageMs: 90_400,
    recent: [96_000, 84_000, 91_200],
    pbMs: null,
    splits: [
      { label: 'To 75%', now: 20_000, best: 21_000, diff: -1000 },
      { label: 'To 50%', now: 47_000, best: 44_000, diff: 3000 },
      { label: 'To 25%', now: 70_000, best: 66_000, diff: 4000 },
      { label: 'Kill', now: 91_200, best: 84_000, diff: 7200 },
    ],
  },
  lootGp: 0,
  loot: [],
  deaths: [],
  dps: null,
  accuracy: null,
  trips: 1,
  killsPerTrip: 3,
  xpRates: [],
};

test('the layer gives real kill times and splits; the kill-count line still names raids', () => {
  const tally = { boss: 'Vorkath', kills: 2, avgCentis: 9000, bestCentis: 8000, lastCentis: 9000, lastKc: 812 };
  const k = pickKillStats(LAYER, tally)!;
  assert.equal(k.kills, 3, 'the layer counted the fights');
  assert.equal(k.bestCentis, 8400);
  assert.equal(k.lastCentis, 9120);
  assert.equal(k.avgCentis, 9000, 'whole seconds');
  assert.equal(k.lastKc, 812, 'the game’s own kill count');
  assert.equal(k.splits!.length, 4);
  // A raid: the kill-count line names the activity, the layer only an NPC in it.
  const raid = { boss: 'Chambers of Xeric', kills: 1, avgCentis: null, bestCentis: null, lastCentis: null, lastKc: 40 };
  assert.equal(pickKillStats(LAYER, raid), raid);
  assert.equal(pickKillStats(null, raid), raid);
  assert.equal(pickKillStats({ ...LAYER, focus: null }, null), null);
  assert.equal(pickKillStats(LAYER, null)!.lastKc, 0);
});

test('overlay splits: the newest kill against the best this stream, then against the PB', () => {
  const s = { ...STATS, kills: pickKillStats(LAYER, null), pbCentis: 8800 };
  const sp = overlayPayload(s, { board: false, ticker: false, splits: true, drop: false }, () => null).splits!;
  assert.equal(sp.vs, 'Best');
  assert.deepEqual(sp.rows.map((r) => r.label), ['To 75%', 'To 50%', 'To 25%', 'Kill', 'Kill vs PB']);
  assert.equal(sp.rows[0].diff, '-0:01');
  assert.equal(sp.rows[0].ahead, true);
  assert.equal(sp.rows[1].ahead, false);
  assert.equal(sp.rows[4].pb, '1:28');
  // No splits timed (the tally alone): the PB rows as before.
  assert.equal(overlayPayload(STATS, { board: false, ticker: false, splits: true, drop: false }, () => null).splits!.vs, undefined);
});

test('panel payload: splits, board and the one link', () => {
  const p = panelPayload(STATS);
  assert.equal(p.link, 'https://anvil.test/live/abc');
  assert.equal(p.splits!.boss, 'Vorkath');
  assert.equal(panelPayload({ ...STATS, watchUrl: null }).link, 'https://anvil.test/p/Moys');
});

test('overlay keys: 32 url-safe characters', () => {
  const k = newStreamOverlayKey();
  assert.equal(isStreamOverlayKey(k), true);
  assert.notEqual(k, newStreamOverlayKey());
  assert.equal(isStreamOverlayKey('short'), false);
  assert.equal(isStreamOverlayKey(`${'a'.repeat(31)}/`), false);
});

test('Twitch extension tokens: HS256 with the secret, unexpired, naming a channel', () => {
  const secret = Buffer.from('a-sixteen-byte-secret-for-tests!');
  const exp = Math.floor(Date.now() / 1000) + 60;
  const good = signTwitchExtJwt({ exp, channel_id: '1234', role: 'viewer', opaque_user_id: 'A1' }, secret);
  assert.deepEqual(verifyTwitchExtJwt(good, secret), { channelId: '1234', role: 'viewer', opaqueUserId: 'A1', exp });
  assert.equal(verifyTwitchExtJwt(good, Buffer.from('another-secret-of-sixteen-bytes')), null, 'wrong secret');
  assert.equal(verifyTwitchExtJwt(signTwitchExtJwt({ exp: 1, channel_id: '1234' }, secret), secret), null, 'expired');
  assert.equal(verifyTwitchExtJwt(signTwitchExtJwt({ exp, channel_id: '12; drop' }, secret), secret), null, 'bad channel');
  const [, p] = good.split('.');
  const none = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${p}.`;
  assert.equal(verifyTwitchExtJwt(none, secret), null, 'alg none');
  assert.equal(verifyTwitchExtJwt(undefined, secret), null);
  assert.equal(twitchExtConfig({}), null, 'not configured without env');
  assert.ok(twitchExtConfig({ TWITCH_EXTENSION_CLIENT_ID: 'abc', TWITCH_EXTENSION_SECRET: secret.toString('base64') }));
  assert.equal(twitchExtOriginOk('https://abc.ext-twitch.tv', 'abc'), true);
  assert.equal(twitchExtOriginOk('https://evil.example', 'abc'), false);
  assert.equal(twitchExtOriginOk(null, 'abc'), false);
});

test('push: a stream-overlay notice nudges that streamer’s overlays only', () => {
  assert.equal(parseStreamOverlayNotice(JSON.stringify({ k: 'stream-overlay', u: 9 })), 9);
  assert.equal(parseStreamOverlayNotice('{"k":"stream-overlay","u":"9"}'), null);
  assert.equal(parseStreamOverlayNotice('{"k":"live"}'), null);
  const rooms = new StreamOverlayRooms();
  const got: string[] = [];
  const other: string[] = [];
  const leave = rooms.join(9, (m) => got.push(m));
  rooms.join(10, (m) => other.push(m));
  assert.equal(rooms.nudge(9), 1);
  assert.deepEqual(got, [STREAM_OVERLAY_NUDGE]);
  assert.deepEqual(other, []);
  leave();
  assert.equal(rooms.nudge(9), 0);
  assert.equal(rooms.size, 1);
});
