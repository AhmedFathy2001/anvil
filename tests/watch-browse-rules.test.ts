// Watch's Browse tab and view counting: the pure rules (lib/watchBrowseRules, lib/contentViewRules).
// Which activity a stream or clip is filed under, how trending clips rank, the filters, the followed list,
// and what counts as a view: once per viewer per item per day, never the owner, never a bot, never a
// quick bounce, only with a ticket the server signed for that item.
//
// Run: npx tsx --test tests/watch-browse-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  activityCategory,
  browseShown,
  clipBadge,
  clipCategory,
  followedFeed,
  initialsOf,
  pickFeatured,
  rankTrending,
  readBrowseShow,
  streamTitle,
  type TrendCandidate,
} from '../src/lib/watchBrowseRules.ts';
import { compactCount, dayBefore, isBotAgent, readViewToken, signViewToken, VIEW_MIN_WATCH_MS, viewCounts, viewDay, viewerKey, viewsLabel, ipBucket } from '../src/lib/contentViewRules.ts';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 19, 12);

test('places are filed under an activity, raids and the Wilderness before bosses', () => {
  assert.equal(activityCategory('The ToA lobby'), 'raids');
  assert.equal(activityCategory('Ver Sinhaza'), 'raids');
  assert.equal(activityCategory('Mount Quidamortem'), 'raids');
  assert.equal(activityCategory('Ungael'), 'bosses');
  assert.equal(activityCategory('The Barrows'), 'bosses');
  assert.equal(activityCategory('Wilderness, Callisto'), 'pvp');
  assert.equal(activityCategory('Fishing Trawler'), 'skilling');
  assert.equal(activityCategory('The Inferno'), 'minigames');
  assert.equal(activityCategory('Lumbridge'), null);
  assert.equal(activityCategory(null), null);
});

test('clips are filed by their first moment', () => {
  assert.equal(clipCategory('chest'), 'raids');
  assert.equal(clipCategory('lootkey'), 'pvp');
  assert.equal(clipCategory('pb'), 'bosses');
  assert.equal(clipCategory('level'), 'skilling');
  assert.equal(clipCategory('manual'), null);
  assert.deepEqual(clipBadge('pet'), { label: 'Pet', color: '#e0aa1e' });
  assert.equal(clipBadge('nonsense').label, 'Clip');
});

test('a stream with no title shows the default one', () => {
  assert.equal(streamTitle(null, 'Iron Tavi'), 'Iron Tavi live on Anvil');
  assert.equal(streamTitle('   ', 'Iron Tavi'), 'Iron Tavi live on Anvil');
  assert.equal(streamTitle('Nex duo', 'Iron Tavi'), 'Nex duo');
});

test('trending: most viewed in the window first, then newest, and never an empty row while views are few', () => {
  const c = (id: number, ageDays: number, today: number, week: number, all: number): TrendCandidate => ({ id, atMs: NOW - ageDays * DAY, views: { today, week, all } });
  const list = [c(1, 0.1, 0, 0, 0), c(2, 3, 5, 9, 9), c(3, 30, 1, 2, 500), c(4, 0.2, 2, 2, 2), c(5, 10, 0, 0, 40)];
  assert.deepEqual(
    rankTrending(list, 'today', NOW, 10).map((x) => x.id),
    [2, 4, 3, 1, 5],
  );
  assert.deepEqual(
    rankTrending(list, 'week', NOW, 10).map((x) => x.id),
    // 3 and 4 tie on 2 this week: 4 was made this week, 3 a month ago.
    [2, 4, 3, 1, 5],
  );
  assert.deepEqual(
    rankTrending(list, 'all', NOW, 3).map((x) => x.id),
    [3, 5, 2],
  );
  // Nobody has viewed anything yet: newest first, clips made inside the window ahead of older ones.
  const fresh = [c(7, 9, 0, 0, 0), c(8, 0.5, 0, 0, 0), c(9, 2, 0, 0, 0)];
  assert.deepEqual(
    rankTrending(fresh, 'today', NOW, 10).map((x) => x.id),
    [8, 9, 7],
  );
});

test('filters: following, my clans, activity and search narrow the list', () => {
  const card = { following: true, myClan: false, cat: 'bosses' as const, words: ['Iron Tavi', 'Nex duo', 'Ember Clan'] };
  assert.equal(browseShown(card, { show: 'everyone', cat: null, q: '' }), true);
  assert.equal(browseShown(card, { show: 'following', cat: null, q: '' }), true);
  assert.equal(browseShown(card, { show: 'clan', cat: null, q: '' }), false);
  assert.equal(browseShown(card, { show: 'everyone', cat: 'raids', q: '' }), false);
  assert.equal(browseShown(card, { show: 'everyone', cat: 'bosses', q: 'ember' }), true);
  assert.equal(browseShown(card, { show: 'everyone', cat: null, q: 'zulrah' }), false);
  assert.equal(readBrowseShow('following'), 'following');
  assert.equal(readBrowseShow('nonsense'), 'everyone');
});

test('people you follow: one line each, live ones first and most watched first', () => {
  const out = followedFeed(
    [
      { kind: 'clip' as const, userId: 1, atMs: 5 },
      { kind: 'live' as const, userId: 1, atMs: 1, viewers: 3 },
      { kind: 'replay' as const, userId: 2, atMs: 9 },
      { kind: 'live' as const, userId: 3, atMs: 2, viewers: 40 },
      { kind: 'clip' as const, userId: 4, atMs: 4 },
    ],
    3,
  );
  assert.deepEqual(
    out.map((i) => [i.userId, i.kind]),
    [
      [3, 'live'],
      [1, 'live'],
      [2, 'replay'],
    ],
  );
});

test('the featured stream is the most watched, a followed one winning a tie', () => {
  const a = { viewers: 10, following: false, startedAtMs: 5 };
  const b = { viewers: 10, following: true, startedAtMs: 1 };
  const c = { viewers: 4, following: true, startedAtMs: 9 };
  assert.equal(pickFeatured([a, b, c]), b);
  assert.equal(pickFeatured([]), null);
  assert.equal(initialsOf('Iron Tavi'), 'IT');
  assert.equal(initialsOf('Mossvale'), 'MO');
});

// ── Views ─────────────────────────────────────────────────────────────────────────────────────────

const SECRET = 'test-secret';

test('a view ticket holds only with its signature and until it runs out', () => {
  const t = signViewToken(SECRET, { kind: 'clip', id: 42, owner: 7, exp: NOW + 1000 });
  assert.deepEqual(readViewToken(SECRET, t, NOW), { kind: 'clip', id: 42, owner: 7, exp: NOW + 1000 });
  assert.equal(readViewToken('other-secret', t, NOW), null);
  assert.equal(readViewToken(SECRET, t, NOW + 2000), null);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify(['clip', 43, 7, NOW + 1000])).toString('base64url');
  assert.equal(readViewToken(SECRET, `${forged}.${sig}`, NOW), null);
  assert.equal(readViewToken(SECRET, `${body}.${sig}.x`, NOW), null);
  assert.equal(readViewToken(SECRET, 12, NOW), null);
  const badKind = signViewToken(SECRET, { kind: 'profile' as never, id: 1, owner: null, exp: NOW + 1000 });
  assert.equal(readViewToken(SECRET, badKind, NOW), null);
});

test('who a viewer is for the day: their user id, else a hash that changes every day and holds no address', () => {
  assert.equal(viewerKey({ userId: 5, ip: '1.2.3.4', day: '2026-12-19', secret: SECRET }), 'u5');
  const today = viewerKey({ userId: null, ip: '1.2.3.4', day: '2026-12-19', secret: SECRET });
  const again = viewerKey({ userId: null, ip: '1.2.3.4', day: '2026-12-19', secret: SECRET });
  const tomorrow = viewerKey({ userId: null, ip: '1.2.3.4', day: '2026-12-20', secret: SECRET });
  const sameNet = viewerKey({ userId: null, ip: '1.2.3.5', day: '2026-12-19', secret: SECRET });
  const other = viewerKey({ userId: null, ip: '1.2.4.4', day: '2026-12-19', secret: SECRET });
  assert.equal(today, sameNet, 'one /24 is one anonymous viewer');
  assert.equal(ipBucket('::ffff:1.2.3.9'), '1.2.3.0/24');
  assert.equal(ipBucket('2001:db8:aa:bb:1:2:3:4'), '2001:db8:aa:bb::/64');
  assert.equal(ipBucket('2001:db8:aa:bb::9'), ipBucket('[2001:db8:aa:bb:ffff::1]'));
  assert.notEqual(ipBucket('2001:db8:aa:bc::1'), ipBucket('2001:db8:aa:bb::1'));
  assert.equal(ipBucket('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipBucket('nonsense'), 'unknown');
  assert.equal(today, again);
  assert.notEqual(today, tomorrow);
  assert.notEqual(today, other);
  assert.ok(today.startsWith('a') && !today.includes('1.2.3.4'));
  assert.equal(viewDay(NOW), '2026-12-19');
  assert.equal(dayBefore(NOW, 6), '2026-12-13');
});

test('what counts: not the owner, not a bot, not a quick bounce', () => {
  const ticket = { kind: 'live' as const, id: 3, owner: 9, exp: NOW + 1000 };
  assert.equal(viewCounts({ ticket, userId: 1, ua: CHROME, watchedMs: VIEW_MIN_WATCH_MS }), true);
  assert.equal(viewCounts({ ticket, userId: null, ua: CHROME, watchedMs: VIEW_MIN_WATCH_MS + 1 }), true);
  assert.equal(viewCounts({ ticket, userId: 9, ua: CHROME, watchedMs: 60_000 }), false);
  assert.equal(viewCounts({ ticket, userId: 1, ua: CHROME, watchedMs: 1_000 }), false);
  assert.equal(viewCounts({ ticket, userId: 1, ua: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', watchedMs: 60_000 }), false);
  assert.equal(viewCounts({ ticket, userId: 1, ua: null, watchedMs: 60_000 }), false);
  assert.equal(isBotAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0 Safari/537.36'), true);
  assert.equal(isBotAgent(CHROME), false);
});

test('counts read short', () => {
  assert.equal(compactCount(980), '980');
  assert.equal(compactCount(1234), '1.2k');
  assert.equal(compactCount(14_900), '14k');
  assert.equal(compactCount(2_150_000), '2.1M');
  assert.equal(viewsLabel(0), 'No views yet');
  assert.equal(viewsLabel(1), '1 view');
  assert.equal(viewsLabel(1400), '1.4k views');
});
