// Discover tips (lib/discoverRules): which tip the plugin panel shows for who has Reel and who
// doesn't, hidden and switched-off tips, the once-a-day nudge, staff edits, and the card it draws.
// Pure: no database.
//
// Run: npx tsx --test tests/discover-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DISCOVER_TIPS,
  NO_PREFS,
  NUDGE_EVERY_MS,
  NUDGE_WINDOW_MS,
  mergeTips,
  nudgeOpen,
  pickTip,
  tipEditFrom,
  withHidden,
  type DiscoverSignals,
  type DiscoverTip,
} from '../src/lib/discoverRules';
import { discoverCard } from '../src/lib/pluginUi/discoverUi';

const NOW = Date.UTC(2026, 11, 13, 12);
const NONE: DiscoverSignals = { hasReel: false, wentLive: false, hasClips: false, usedVoice: false, hasGoals: false, joinedEvent: false, readGuides: false, recentMoment: false };
const ALL_USED: DiscoverSignals = { hasReel: true, wentLive: true, hasClips: false, usedVoice: true, hasGoals: true, joinedEvent: true, readGuides: true, recentMoment: false };

/** Every key the rotation can land on for these signals, over a month of days. */
function reachable(tips: readonly DiscoverTip[], s: DiscoverSignals, prefs = NO_PREFS, userId = 1): Set<string> {
  const seen = new Set<string>();
  for (let d = 0; d < 30; d++) {
    const p = pickTip(tips, s, prefs, userId, NOW + d * 86_400_000);
    if (p) seen.add(p.tip.key);
  }
  return seen;
}

test('no Reel: the Get Anvil Reel tip is in the rotation, the Reel-owner tips are not', () => {
  const keys = reachable(DISCOVER_TIPS, NONE);
  assert.ok(keys.has('reel-get'));
  assert.ok(!keys.has('reel-live'));
  assert.ok(!keys.has('reel-voice'));
  assert.ok(!keys.has('reel-clips'));
  // Site tips for what they haven't used.
  for (const k of ['goals', 'events', 'guides', 'live', 'profile', 'hiscores']) assert.ok(keys.has(k), k);
});

test('the Reel tip tells them where to find it in words, and links only to a page here', () => {
  const t = DISCOVER_TIPS.find((x) => x.key === 'reel-get')!;
  assert.equal(t.body, 'Save replays of your best moments and go live without OBS.');
  assert.match(t.how, /Search Anvil Reel in the Plugin Hub/);
  assert.ok(t.path?.startsWith('/') && !t.path.startsWith('//'));
});

test('has Reel, never live: Go live shows, Get Anvil Reel does not', () => {
  const keys = reachable(DISCOVER_TIPS, { ...NONE, hasReel: true });
  assert.ok(keys.has('reel-live'));
  assert.ok(!keys.has('reel-get'));
  assert.ok(!keys.has('reel-voice'));
});

test('went live without voice: no voice tip (voice is dropped); with clips: Your clips', () => {
  const keys = reachable(DISCOVER_TIPS, { ...NONE, hasReel: true, wentLive: true, hasClips: true });
  assert.ok(!keys.has('reel-voice'), 'voice is dropped (lib/voice/voiceDropped)');
  assert.ok(keys.has('reel-clips'));
  assert.ok(!keys.has('reel-live'));
  assert.ok(!keys.has('live'));
});

test('used everything: only the always-true tips are left', () => {
  assert.deepEqual([...reachable(DISCOVER_TIPS, ALL_USED)].sort(), ['hiscores', 'profile']);
});

test('tips off: nothing at all', () => {
  assert.equal(pickTip(DISCOVER_TIPS, NONE, { ...NO_PREFS, off: true }, 1, NOW), null);
});

test('a hidden tip never comes back; hiding them all leaves nothing', () => {
  const keys = reachable(DISCOVER_TIPS, NONE, { ...NO_PREFS, hidden: ['reel-get'] });
  assert.ok(!keys.has('reel-get'));
  const everything = DISCOVER_TIPS.map((t) => t.key);
  assert.equal(pickTip(DISCOVER_TIPS, NONE, { ...NO_PREFS, hidden: everything }, 1, NOW), null);
});

test('a tip staff switched off never shows', () => {
  const tips = mergeTips([{ key: 'reel-get', title: 'x', body: 'y', how: '', enabled: false }]);
  assert.ok(!reachable(tips, NONE).has('reel-get'));
});

test('one tip a day, the same all day; Next tip moves it on', () => {
  const a = pickTip(DISCOVER_TIPS, NONE, NO_PREFS, 7, NOW)!;
  const b = pickTip(DISCOVER_TIPS, NONE, NO_PREFS, 7, NOW + 3 * 3_600_000)!;
  assert.equal(a.tip.key, b.tip.key);
  const next = pickTip(DISCOVER_TIPS, NONE, { ...NO_PREFS, shift: 1 }, 7, NOW)!;
  assert.notEqual(next.tip.key, a.tip.key);
  assert.ok(a.of > 1);
});

test('the nudge is off until staff turn it on', () => {
  const p = pickTip(DISCOVER_TIPS, { ...NONE, recentMoment: true }, NO_PREFS, 1, NOW)!;
  assert.notEqual(p.tip.key, 'reel-nudge');
  assert.equal(p.stampNudge, false);
});

test('nudge on: right after a moment, no Reel, it goes first and is stamped once', () => {
  const tips = mergeTips([{ key: 'reel-nudge', title: 'Save moments like this', body: 'b', how: '', enabled: true }]);
  const p = pickTip(tips, { ...NONE, recentMoment: true }, NO_PREFS, 1, NOW)!;
  assert.equal(p.tip.key, 'reel-nudge');
  assert.equal(p.stampNudge, true);
  // Has Reel: never.
  assert.notEqual(pickTip(tips, { ...NONE, hasReel: true, recentMoment: true }, NO_PREFS, 1, NOW)!.tip.key, 'reel-nudge');
  // No moment: never.
  assert.notEqual(pickTip(tips, NONE, NO_PREFS, 1, NOW)!.tip.key, 'reel-nudge');
});

test('nudge rate limit: kept while it shows, then not again for a day', () => {
  const s = { ...NONE, recentMoment: true };
  assert.deepEqual(nudgeOpen(s, null, NOW), { open: true, stamp: true });
  // The panel refreshes a minute later: the same nudge, not stamped again.
  assert.deepEqual(nudgeOpen(s, new Date(NOW - 60_000), NOW), { open: true, stamp: false });
  // Another drop two hours later: nothing.
  assert.deepEqual(nudgeOpen(s, new Date(NOW - 2 * 3_600_000), NOW), { open: false, stamp: false });
  assert.deepEqual(nudgeOpen(s, new Date(NOW - NUDGE_WINDOW_MS), NOW), { open: false, stamp: false });
  // A day on: again.
  assert.deepEqual(nudgeOpen(s, new Date(NOW - NUDGE_EVERY_MS), NOW), { open: true, stamp: true });
  const tips = mergeTips([{ key: 'reel-nudge', title: 't', body: 'b', how: '', enabled: true }]);
  const p = pickTip(tips, s, { ...NO_PREFS, lastNudgeAt: new Date(NOW - 2 * 3_600_000) }, 1, NOW)!;
  assert.notEqual(p.tip.key, 'reel-nudge');
});

test('hiding: known keys only, no repeats', () => {
  assert.deepEqual(withHidden([], 'reel-get'), ['reel-get']);
  assert.deepEqual(withHidden(['reel-get'], 'reel-get'), ['reel-get']);
  assert.deepEqual(withHidden([], 'nope'), []);
});

test('staff edits: words checked, no links typed in, unknown keys refused', () => {
  assert.equal(tipEditFrom({ key: 'nope', title: 'a', body: 'b' }).ok, false);
  assert.equal(tipEditFrom({ key: 'reel-get', title: '', body: 'b' }).ok, false);
  assert.equal(tipEditFrom({ key: 'reel-get', title: 'a', body: 'see https://example.com' }).ok, false);
  const ok = tipEditFrom({ key: 'reel-get', title: '  Get  Reel ', body: 'b', how: 'h', enabled: false });
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual(ok.edit, { key: 'reel-get', title: 'Get Reel', body: 'b', how: 'h', enabled: false });
});

test('copy: plain words, no middle dots, not a "clan events platform"', () => {
  for (const t of DISCOVER_TIPS) {
    for (const s of [t.title, t.body, t.how, t.linkLabel ?? '']) {
      assert.ok(!s.includes('·'), `${t.key}: ${s}`);
      assert.ok(!/clan events platform/i.test(s), `${t.key}: ${s}`);
    }
  }
});

test('the card: title, text, how-to, a site link, Hide, Next tip, and a menu to turn tips off', () => {
  const tip = DISCOVER_TIPS.find((t) => t.key === 'reel-get')!;
  const node = discoverCard({ tip, of: 3 }, { clan: 'abc' });
  const json = JSON.stringify(node);
  assert.ok(json.includes('Get Anvil Reel'));
  assert.ok(json.includes('Search Anvil Reel in the Plugin Hub.'));
  assert.ok(json.includes('"act":"discover-hide"'));
  assert.ok(json.includes('"act":"discover-next"'));
  assert.ok(json.includes('"act":"discover-off"'));
  assert.ok(json.includes('"clan":"abc"'));
  assert.ok(json.includes('"a":"site","path":"/settings/in-game#get-more"'));
  // Never a URL.
  assert.ok(!/https?:\/\//.test(json));
  // One tip left: no Next tip.
  assert.ok(!JSON.stringify(discoverCard({ tip, of: 1 }, {})).includes('discover-next'));
});
