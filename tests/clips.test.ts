// OBS clips (lib/clipRules): which moments make a clip, how close ones fold, the allowance, and where
// a clip posts. Pure: no database.
//
// Run: npx tsx --test tests/clips.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIP_DEFAULTS,
  CLIP_FOLD_MS,
  CLIP_LIMITS,
  CLIP_MAX_AGE_MS,
  CLIP_PENDING_GRACE_MS,
  CLIP_REFILL_MS,
  CLIP_TOP_TIER,
  CLIP_WAIT_MS,
  CLIP_WINDOW_MS,
  clipAllowance,
  clipBoardsOf,
  clipCaption,
  clipLabel,
  CLIP_LABEL_MAX,
  clipDestination,
  clipLimitsFor,
  clipsPerWindow,
  countsTowardLimit,
  newClipStatus,
  normalizeClipPrefs,
  readReplaySoundMode,
  replayWindow,
  observedClipCandidates,
  parseClipMoments,
  pkCandidates,
  planClips,
  type ClipLimits,
  type ClipMoment,
  type ClipPrefs,
  type ObservedForClip,
} from '../src/lib/clipRules.ts';
import { DEFAULT_CLAN_SCOPE, type Observation } from '../src/lib/moments.ts';
import { normalizeNotifyPrefs, NOTIFY_DEFAULTS, pluginMe, NO_CLAN_DROPS } from '../src/lib/notifyPrefs.ts';
import { HOOK_KINDS } from '../src/lib/webhookKinds.ts';

const NOW = 1_800_000_000_000;
const ON: ClipPrefs = { ...CLIP_DEFAULTS, on: true };
const m = (key: string, kind: ClipMoment['kind'], at: number): ClipMoment => ({ key, kind, text: `did ${key}`, at, eventId: null });

test('clip prefs: on by default (scene replays), OBS and voice off, pet/drop/clog/ca ticked, sharing on', () => {
  const fresh = { on: true, obs: false, voice: false, kinds: ['pet', 'drop', 'clog', 'ca'], share: true, perWindow: false, before: 25, after: 5, session: false, raids: false, sound: 'full', liveVis: 'public', liveDelay: 60, liveTitle: '', liveWithRec: false, liveKeep: false, liveLowLatency: false, longSessions: false, liveHide: [], liveChat: {}, recChat: {} };
  assert.deepEqual(normalizeClipPrefs(null), fresh);
  assert.deepEqual(normalizeClipPrefs({}), fresh);
  assert.deepEqual(NOTIFY_DEFAULTS.clips, CLIP_DEFAULTS);
  assert.deepEqual(normalizeNotifyPrefs(null).clips, CLIP_DEFAULTS);
  // Stored prefs with no clips at all (saved before clips existed) take the new default.
  assert.deepEqual(normalizeNotifyPrefs({ pets: true }).clips, CLIP_DEFAULTS);
  // Junk kinds are dropped; an empty list stays empty (nothing ticked).
  assert.deepEqual(normalizeClipPrefs({ on: true, kinds: ['pet', 'nope', 'death'], share: false }), {
    on: true,
    obs: true,
    voice: false,
    kinds: ['pet', 'death'],
    share: false,
    perWindow: false,
    before: 25,
    after: 5,
    session: false,
    raids: false,
    sound: 'full',
    liveVis: 'public',
    liveDelay: 60, liveTitle: '',
    liveWithRec: false,
    liveKeep: false,
    liveLowLatency: false,
    longSessions: false,
    liveHide: [],
    liveChat: {},
    recChat: {},
  });
  assert.deepEqual(normalizeClipPrefs({ kinds: [] }).kinds, []);
});

test('clip prefs: replay sound is all game sound unless "as I heard it" was picked', () => {
  assert.equal(normalizeClipPrefs({}).sound, 'full');
  assert.equal(normalizeClipPrefs({ sound: 'heard' }).sound, 'heard');
  assert.equal(normalizeClipPrefs({ sound: 'full' }).sound, 'full');
  for (const junk of ['HEARD', 1, true, null, { a: 1 }]) assert.equal(normalizeClipPrefs({ sound: junk }).sound, 'full');
  assert.equal(normalizeNotifyPrefs({ clips: { sound: 'heard' } }).clips.sound, 'heard');
  assert.equal(readReplaySoundMode('heard'), 'heard');
  assert.equal(readReplaySoundMode('x'), 'full');
});

test('clip prefs from before OBS was its own switch: Clips on meant OBS; a stored off was the old default, so replays come on', () => {
  // Stored before `obs` existed: on was "connect to OBS".
  assert.equal(normalizeClipPrefs({ on: true, kinds: ['pet'], share: true, perWindow: true }).obs, true);
  assert.equal(normalizeClipPrefs({ on: false, kinds: ['pet'], share: true, perWindow: false }).obs, false);
  // Stored OFF before `obs` existed was the old default, not a choice: replays come on, OBS stays off.
  assert.equal(normalizeClipPrefs({ on: false, kinds: ['pet'], share: true, perWindow: false }).on, true);
  assert.equal(normalizeClipPrefs({ on: true, kinds: ['pet'] }).on, true);
  // Saved after: an explicit off sticks.
  assert.equal(normalizeClipPrefs({ on: false, obs: false }).on, false);
  // Once stored, the obs choice wins over the back-compat rule, both ways.
  assert.equal(normalizeClipPrefs({ on: true, obs: false }).obs, false);
  assert.equal(normalizeClipPrefs({ on: false, obs: true }).obs, true);
  assert.equal(normalizeClipPrefs({ voice: true }).voice, true);
  assert.equal(normalizeClipPrefs({ voice: 'yes' }).voice, false);
  // A round trip through the stored shape keeps every choice.
  const mine = normalizeClipPrefs({ on: true, obs: false, voice: true, kinds: ['pk'], share: false, perWindow: false });
  assert.deepEqual(normalizeClipPrefs(JSON.parse(JSON.stringify(mine))), mine);
  assert.deepEqual(normalizeNotifyPrefs(JSON.parse(JSON.stringify({ ...NOTIFY_DEFAULTS, clips: mine }))).clips, mine);
});

test('pluginMe: clips means OBS video (what old plugins read), replays means the Clips switch', () => {
  const me = (clips: Partial<ClipPrefs>) => pluginMe({ ...NOTIFY_DEFAULTS, clips: { ...CLIP_DEFAULTS, ...clips } }, null, NO_CLAN_DROPS, null);
  // A new member: replays on, no OBS, so an old plugin never looks for OBS.
  assert.deepEqual(pick(pluginMe(NOTIFY_DEFAULTS, null, NO_CLAN_DROPS, null)), { clips: false, replays: true, clipsPerWindow: false });
  assert.deepEqual(pick(me({ on: true, obs: true })), { clips: true, replays: true, clipsPerWindow: false });
  assert.deepEqual(pick(me({ on: true, obs: true, perWindow: true })), { clips: true, replays: true, clipsPerWindow: true });
  assert.deepEqual(pick(me({ on: true, obs: false, perWindow: true })), { clips: false, replays: true, clipsPerWindow: false });
  assert.deepEqual(pick(me({ on: false, obs: true, perWindow: true })), { clips: false, replays: false, clipsPerWindow: false });
  // Someone who had Clips on before keeps OBS clips.
  const old = normalizeNotifyPrefs({ clips: { on: true, kinds: ['pet'], share: true, perWindow: false } });
  assert.deepEqual(pick(pluginMe(old, null, NO_CLAN_DROPS, null)), { clips: true, replays: true, clipsPerWindow: false });
});

test('Record session and Record raids: off by default, sent to the plugin only with Clips on', () => {
  assert.equal(normalizeClipPrefs({}).session, false);
  assert.equal(normalizeClipPrefs({ obs: false, raids: 'yes' }).raids, false);
  const me = (clips: Partial<ClipPrefs>) => pluginMe({ ...NOTIFY_DEFAULTS, clips: { ...CLIP_DEFAULTS, ...clips } }, null, NO_CLAN_DROPS, null);
  const rec = (m: { recordSession: boolean; recordRaids: boolean }) => [m.recordSession, m.recordRaids];
  assert.deepEqual(rec(pluginMe(NOTIFY_DEFAULTS, null, NO_CLAN_DROPS, null)), [false, false]);
  assert.deepEqual(rec(me({ session: true, raids: true })), [true, true]);
  assert.deepEqual(rec(me({ on: false, session: true, raids: true })), [false, false]);
  const kept = normalizeClipPrefs({ obs: false, session: true, raids: true });
  assert.deepEqual([kept.session, kept.raids], [true, true]);
});

const pick = (m: { clips: boolean; replays: boolean; clipsPerWindow: boolean }) => ({ clips: m.clips, replays: m.replays, clipsPerWindow: m.clipsPerWindow });

test('a new clip: replay-only with OBS off, else an upload when it has somewhere to post', () => {
  assert.equal(newClipStatus({ obs: false }, true), 'replay');
  assert.equal(newClipStatus({ obs: false }, false), 'replay');
  assert.equal(newClipStatus({ obs: true }, true), 'pending');
  // Nowhere to post: still an upload, kept on the site on their profile ('kept' once it comes).
  assert.equal(newClipStatus({ obs: true }, false), 'pending');
  assert.equal(newClipStatus({ obs: true }, false, true), 'pending');
  // Only a site with no clip storage leaves it on the player's PC.
  assert.equal(newClipStatus({ obs: true }, false, false), 'local');
  assert.equal(newClipStatus({ obs: true }, true, false), 'pending');
  // Replay-only clips count toward the allowance like any other.
  assert.equal(countsTowardLimit({ status: 'replay', createdAt: NOW - CLIP_WINDOW_MS + 1 }, NOW), true);
});

test('personal webhooks can take clips', () => {
  assert.ok((HOOK_KINDS as string[]).includes('clips'));
});

test('plan: Clips off orders nothing; unticked kinds order nothing', () => {
  assert.deepEqual(planClips([m('a', 'pet', NOW)], [], { ...CLIP_DEFAULTS, on: false }, NOW), { fresh: [], folds: [], skips: [] });
  assert.equal(planClips([m('a', 'death', NOW)], [], ON, NOW).fresh.length, 0);
});

test('plan: saveAt is the moment plus the wait', () => {
  const plan = planClips([m('a', 'pet', NOW - 500)], [], ON, NOW);
  assert.deepEqual(plan.fresh.map((c) => [c.key, c.saveAt]), [['a', NOW - 500 + CLIP_WAIT_MS]]);
});

test('plan: a moment too old for the replay buffer, or from the future, is skipped', () => {
  assert.equal(planClips([m('a', 'pet', NOW - CLIP_MAX_AGE_MS - 1)], [], ON, NOW).fresh.length, 0);
  assert.equal(planClips([m('a', 'pet', NOW + 60_000)], [], ON, NOW).fresh.length, 0);
  assert.equal(planClips([m('a', 'pet', NaN)], [], ON, NOW).fresh.length, 0);
});

test('plan: moments within the fold window share one clip, in time order', () => {
  const plan = planClips([m('b', 'drop', NOW - 2000), m('a', 'pet', NOW - 10_000), m('c', 'clog', NOW - 10_000 - CLIP_FOLD_MS - 5000)], [], ON, NOW);
  assert.equal(plan.fresh.length, 2);
  assert.deepEqual(plan.fresh[0].moments.map((x) => x.key), ['c']);
  assert.deepEqual(plan.fresh[1].moments.map((x) => x.key), ['a', 'b']);
  assert.equal(plan.fresh[1].key, 'a');
});

test('plan: a moment near a clip already held folds into it and orders nothing new', () => {
  const held = [{ id: 9, saveAt: NOW - 5000, createdAt: NOW - 8000 }];
  const plan = planClips([m('a', 'pet', NOW - 1000)], held, ON, NOW);
  assert.deepEqual(plan.fresh, []);
  assert.deepEqual(plan.folds, [{ clipId: 9, moments: [m('a', 'pet', NOW - 1000)] }]);
});

test('plan: a repeated key in one push is one moment', () => {
  const plan = planClips([m('a', 'pet', NOW), m('a', 'pet', NOW)], [], ON, NOW);
  assert.equal(plan.fresh.length, 1);
  assert.equal(plan.fresh[0].moments.length, 1);
});

test('destination: shared + clan channel → clan; else own webhooks; else none', () => {
  assert.deepEqual(clipDestination({ share: true, clanId: 3, clanHasChannel: true, personalHookIds: [5] }), { kind: 'clan', clanId: 3 });
  assert.deepEqual(clipDestination({ share: false, clanId: 3, clanHasChannel: true, personalHookIds: [5] }), { kind: 'personal', hookIds: [5] });
  assert.deepEqual(clipDestination({ share: true, clanId: 3, clanHasChannel: false, personalHookIds: [5, 6] }), { kind: 'personal', hookIds: [5, 6] });
  assert.equal(clipDestination({ share: true, clanId: 3, clanHasChannel: false, personalHookIds: [] }), null);
  assert.equal(clipDestination({ share: true, clanId: null, clanHasChannel: true, personalHookIds: [] }), null);
});

test('caption lists every folded moment, anchor first', () => {
  const text = clipCaption('Zezima', [m('a', 'pet', NOW), m('b', 'drop', NOW)]);
  assert.deepEqual(text.split('\n'), ['🐾 Zezima did a', '✨ Zezima did b']);
});

test('stored moments parse back, junk dropped', () => {
  assert.deepEqual(parseClipMoments([m('a', 'pet', 1), { key: 1 }, null, { key: 'x', kind: 'nope', text: 't' }]), [m('a', 'pet', 1)]);
  assert.deepEqual(parseClipMoments('nope'), []);
});

test('player kills become pk clip moments, victim named, junk dropped', async () => {

  const at = '2026-11-29T10:00:00.000Z';
  const got = pkCandidates([
    { kind: 'pk', key: 'pk|zezima|1', source: '<col=ff0000>Zezima</col>', at },
    { kind: 'pk', key: 'pk|x|2', at },
    { kind: 'pk', source: 'NoKey', at },
    { kind: 'drop', key: 'd1', source: 'Zulrah', at },
    null,
  ]);
  assert.deepEqual(got.map((m) => [m.kind, m.text]), [['pk', 'killed Zezima'], ['pk', 'killed a player']]);
  assert.equal(got[0].at, Date.parse(at));
});

test('the clip hotkey is always clipped and captioned with what the player was doing', async () => {
  const { pkCandidates, planClips } = await import('../src/lib/clipRules');
  const at = new Date().toISOString();
  const got = pkCandidates([
    { kind: 'clip', key: 'c1', at, raid: 'tob', raidMode: 'hard', source: 'Verzik Vitur' },
    { kind: 'clip', key: 'c2', at, source: 'Vorkath' },
    { kind: 'clip', key: 'c3', at },
    { kind: 'clip', key: 'c4', at, raid: 'toa-entry' },
  ]);
  assert.deepEqual(got.map((m) => m.text), ['clipped this in the Theatre of Blood (Hard)', 'clipped this fighting Vorkath', 'clipped this', 'clipped this in the Tombs of Amascut (Entry)']);
  assert.ok(got.every((m) => m.kind === 'manual'));
  const plan = planClips(got.slice(0, 1), [], { ...CLIP_DEFAULTS, on: true, kinds: [] }, Date.now());
  assert.equal(plan.fresh.length, 1, 'clipped with no kinds ticked');
  assert.equal(planClips(got.slice(0, 1), [], { ...CLIP_DEFAULTS, on: false, kinds: [] }, Date.now()).fresh.length, 0, 'never with Clips off');
});

// ---- Allowance: a bucket of `capacity`, one back per refill, never more than `ceiling` per window.

const FREE = clipLimitsFor(null);
const ago = (min: number) => NOW - min * 60_000;

test('limits: one table, free without a tier, more per paid tier, top tier is Patron', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(CLIP_LIMITS).map(([k, v]) => [k, [v.capacity, v.ceiling]])),
    { free: [5, 9], supporter: [8, 12], champion: [12, 16], patron: [20, 24] },
  );
  assert.deepEqual(FREE, { capacity: 5, ceiling: 9, refillMs: CLIP_REFILL_MS, windowMs: CLIP_WINDOW_MS });
  assert.equal(clipLimitsFor('nope' as never).capacity, 5, 'an unknown tier is free');
  assert.equal(clipLimitsFor('patron').capacity, 20);
  assert.equal(CLIP_TOP_TIER, 'patron');
  assert.equal(CLIP_REFILL_MS, 2 * 60_000);
});

test('allowance: a full burst, then one per refill, with the wait in seconds', () => {
  assert.deepEqual(clipAllowance([], NOW, FREE), { ok: true, retryInSec: 0 });
  const burst = Array(5).fill(NOW);
  assert.equal(clipAllowance(burst.slice(0, 4), NOW, FREE).ok, true);
  assert.deepEqual(clipAllowance(burst, NOW, FREE), { ok: false, retryInSec: 120 });
  // 30s into the refill: 90s to go.
  assert.deepEqual(clipAllowance(Array(5).fill(NOW - 30_000), NOW, FREE), { ok: false, retryInSec: 90 });
  // Two minutes on, one is back.
  assert.equal(clipAllowance(Array(5).fill(ago(2)), NOW, FREE).ok, true);
  // Out of the window: not counted at all.
  assert.equal(clipAllowance(Array(30).fill(NOW - CLIP_WINDOW_MS), NOW, FREE).ok, true);
  // Junk and future times never break it.
  assert.equal(clipAllowance([NaN, NOW + 60_000], NOW, FREE).ok, true);
});

test('allowance: paid tiers burst further', () => {
  for (const [tier, cap] of [['supporter', 8], ['champion', 12], ['patron', 20]] as const) {
    const l = clipLimitsFor(tier);
    assert.equal(clipAllowance(Array(cap - 1).fill(NOW), NOW, l).ok, true, tier);
    assert.deepEqual(clipAllowance(Array(cap).fill(NOW), NOW, l), { ok: false, retryInSec: 120 }, tier);
  }
});

test('allowance: the ceiling holds whatever the bucket says, and says when the oldest leaves', () => {
  const l: ClipLimits = { capacity: 10, ceiling: 3, refillMs: 1000, windowMs: CLIP_WINDOW_MS };
  const times = [ago(9), ago(5), ago(1)];
  assert.deepEqual(clipAllowance(times, NOW, l), { ok: false, retryInSec: 60 });
  assert.equal(clipAllowance(times.slice(1), NOW, l).ok, true);
});

/** Greedy play: start a clip every 10s whenever allowed, and the most any window ever held. */
function busiestWindow(l: ClipLimits): number {
  const times: number[] = [];
  let best = 0;
  for (let t = 0; t <= 60 * 60_000; t += 10_000) {
    if (clipAllowance(times, t, l).ok) times.push(t);
    best = Math.max(best, times.filter((x) => t - x < l.windowMs).length);
  }
  return best;
}

test('"Up to N clips per 10 minutes" is what the allowance really lets through', () => {
  for (const tier of [null, 'supporter', 'champion', 'patron'] as const) {
    const l = clipLimitsFor(tier);
    assert.equal(clipsPerWindow(l), busiestWindow(l), String(tier));
  }
  // A ceiling that binds (fast refill) is the number shown.
  const fast: ClipLimits = { capacity: 5, ceiling: 15, refillMs: 10_000, windowMs: CLIP_WINDOW_MS };
  assert.equal(clipsPerWindow(fast), 15);
  assert.equal(busiestWindow(fast), 15);
});

test('only real clips count: a pending one whose upload never came stops counting', () => {
  assert.equal(countsTowardLimit({ status: 'posted', createdAt: ago(9) }, NOW), true);
  assert.equal(countsTowardLimit({ status: 'posting', createdAt: ago(9) }, NOW), true);
  assert.equal(countsTowardLimit({ status: 'local', createdAt: ago(9) }, NOW), true);
  assert.equal(countsTowardLimit({ status: 'kept', createdAt: ago(9) }, NOW), true);
  assert.equal(countsTowardLimit({ status: 'pending', createdAt: NOW - CLIP_PENDING_GRACE_MS + 1000 }, NOW), true);
  assert.equal(countsTowardLimit({ status: 'pending', createdAt: NOW - CLIP_PENDING_GRACE_MS }, NOW), false);
  assert.equal(countsTowardLimit({ status: 'failed', createdAt: NOW }, NOW), false);
  assert.equal(countsTowardLimit({ createdAt: NOW }, NOW), true, 'no status reads as real');
});

// Saved long before these moments, so nothing folds: only the allowance decides.
const held = (n: number, at: (i: number) => number, status = 'posted') =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, saveAt: at(i) - 5 * 60_000, createdAt: at(i), status }));

test('plan: the allowance refuses with a reason and a wait; stale pending clips leave room', () => {
  const full = held(5, () => NOW - 10_000);
  const plan = planClips([m('a', 'pet', NOW)], full, ON, NOW);
  assert.deepEqual(plan.fresh, []);
  assert.deepEqual(plan.skips, [{ key: 'a', why: 'limit', retryIn: 110 }]);
  // The same five, ordered 3 minutes ago and never uploaded: no longer counted. Still too far to fold.
  const stale = held(5, () => ago(3), 'pending');
  assert.equal(planClips([m('a', 'pet', NOW)], stale, ON, NOW).fresh.length, 1);
  // A paid tier has room where free has none.
  assert.equal(planClips([m('a', 'pet', NOW)], full, ON, NOW, { limits: clipLimitsFor('supporter') }).fresh.length, 1);
});

test('plan: a stale pending clip still takes folds', () => {
  const stale = [{ id: 4, saveAt: NOW - 2000, createdAt: ago(3), status: 'pending' }];
  const plan = planClips([m('a', 'pet', NOW - 1000)], stale, ON, NOW);
  assert.deepEqual(plan.folds.map((f) => f.clipId), [4]);
  assert.deepEqual(plan.skips, [{ key: 'a', why: 'joined' }]);
});

test('plan: within one push, the allowance runs out part way and the rest say why', () => {
  const apart = [0, 1, 2].map((i) => m(`k${i}`, 'pet', NOW - (2 - i) * (CLIP_FOLD_MS + 1000)));
  const plan = planClips(apart, held(4, () => ago(1)), ON, NOW);
  assert.deepEqual(plan.fresh.map((c) => c.key), ['k0']);
  assert.deepEqual(plan.skips.map((x) => [x.key, x.why]), [['k1', 'limit'], ['k2', 'limit']]);
  assert.ok(plan.skips.every((x) => typeof x.retryIn === 'number' && x.retryIn > 0));
});

test('plan: moments riding on a new or held clip are reported as joined; the anchor is not', () => {
  const plan = planClips([m('a', 'pet', NOW - 10_000), m('b', 'drop', NOW - 2000)], [], ON, NOW);
  assert.deepEqual(plan.fresh.map((c) => c.key), ['a']);
  assert.deepEqual(plan.skips, [{ key: 'b', why: 'joined' }]);
  const folded = planClips([m('c', 'pet', NOW - 1000)], [{ id: 9, saveAt: NOW - 5000, createdAt: NOW - 8000 }], ON, NOW);
  assert.deepEqual(folded.skips, [{ key: 'c', why: 'joined' }]);
});

test('plan: a key already on a clip (a retried push) orders nothing again', () => {
  const plan = planClips([m('a', 'pet', NOW - 1000), m('b', 'pet', NOW - 60_000 + 1)], [], ON, NOW, { taken: new Set(['a']) });
  assert.deepEqual(plan.fresh.map((c) => c.key), ['b']);
  assert.deepEqual(plan.folds, []);
  assert.deepEqual(plan.skips, [{ key: 'a', why: 'joined' }]);
});

test('plan: unticked or too-old moments are not reported at all', () => {
  assert.deepEqual(planClips([m('a', 'death', NOW), m('b', 'pet', NOW - CLIP_MAX_AGE_MS - 1)], [], ON, NOW).skips, []);
});

// ---- Candidates from what the plugin saw, not what the clan feed kept.

const obs = (o: Partial<Observation> & Pick<Observation, 'kind'>, key: string = o.kind): ObservedForClip => ({
  obs: { occurredAt: new Date(NOW).toISOString(), dedupKey: key, quantity: 1, ...o },
  key,
  at: NOW - 1000,
});

test('candidates: every ticked kind, captioned like the feed, whatever the clan keeps', () => {
  const quiet = { ...DEFAULT_CLAN_SCOPE, deaths: false, minCaTier: 'none', levelRules: undefined };
  const got = observedClipCandidates(
    [
      obs({ kind: 'pet', itemName: 'Baby mole', source: 'Giant Mole' }),
      obs({ kind: 'death', source: 'Vorkath' }),
      obs({ kind: 'ca', taskName: 'Not A Real Task', tier: 'Easy' }),
      obs({ kind: 'level', itemName: 'Fishing', quantity: 50, sourceKind: 'skill' }),
      obs({ kind: 'clog', itemName: 'Dragon pickaxe' }),
      obs({ kind: 'diary', itemName: 'Varrock', tier: 'Hard' }),
      obs({ kind: 'quest', itemName: 'Dragon Slayer I' }),
    ],
    quiet,
  );
  assert.deepEqual(
    got.map((c) => [c.key, c.kind, c.text]),
    [
      ['pet', 'pet', 'got Baby mole from Giant Mole'],
      ['death', 'death', 'died to Vorkath'],
      ['ca', 'ca', 'completed the Easy combat task Not A Real Task'],
      ['level', 'level', 'reached level 50 Fishing'],
      ['clog', 'clog', 'filled a new collection log slot: Dragon pickaxe'],
      ['diary', 'diary', 'completed the Hard Varrock Diary'],
      ['quest', 'quest', 'completed Dragon Slayer I'],
    ],
  );
  assert.ok(got.every((c) => c.at === NOW - 1000 && c.eventId === null));
});

test("candidates: a chest's loot is its own kind, off by default; a monster's drop stays a drop", () => {
  const chest = obs({ kind: 'drop', itemName: 'Twisted bow', source: 'Chambers of Xeric', sourceKind: 'event', valueGp: 1_000_000_000 }, 'c1');
  const boss = obs({ kind: 'drop', itemName: 'Dragon pickaxe', source: 'Vet\'ion', sourceKind: 'npc', valueGp: 10_000_000 }, 'n1');
  assert.deepEqual(observedClipCandidates([chest, boss], null).map((c) => [c.key, c.kind]), [['c1', 'chest'], ['n1', 'drop']]);
  assert.ok(!CLIP_DEFAULTS.kinds.includes('chest'));
});

test('candidates: drops are judged, by the clan scope or the site defaults with no clan', () => {
  const big = obs({ kind: 'drop', itemName: 'Twisted bow', source: 'Chambers of Xeric', valueGp: 1_000_000_000 }, 'd1');
  const small = obs({ kind: 'drop', itemName: 'Rune platebody', source: 'Vorkath', valueGp: 2_000_000 }, 'd2');
  // No clan: the site default floor (5m).
  assert.deepEqual(observedClipCandidates([big, small], null).map((c) => [c.key, c.kind, c.text]), [['d1', 'drop', 'looted Twisted bow from Chambers of Xeric']]);
  assert.equal(DEFAULT_CLAN_SCOPE.minLootGp, 5_000_000);
  // A clan with a 1m floor keeps the 2m one too.
  assert.deepEqual(observedClipCandidates([big, small], { ...DEFAULT_CLAN_SCOPE, minLootGp: 1_000_000 }).map((c) => c.key), ['d1', 'd2']);
  // No price, no rarity: nothing.
  assert.deepEqual(observedClipCandidates([obs({ kind: 'drop', itemName: 'Bones', source: 'Goblin' })], null), []);
});

test('candidates: one per plugin key; a board stored this push names the clip', () => {
  const a = obs({ kind: 'pet', itemName: 'Baby mole' }, 'k1');
  assert.equal(observedClipCandidates([a, a], null).length, 1);
  const sent = new Map([['k1', { key: 'k1', at: NOW }]]);
  const boards = clipBoardsOf(
    [
      { eventId: null, dedupKey: 'k1:clan' },
      { eventId: 7, dedupKey: 'k1:e7' },
      { eventId: 8, dedupKey: 'other:e8' },
    ],
    sent,
  );
  assert.deepEqual([...boards], [['k1', 7]]);
  assert.equal(observedClipCandidates([a], null, boards)[0].eventId, 7);
});

test('a clip order is labelled with its anchor moment, no player name, at most 80 chars', () => {
  const at = new Date(NOW).toISOString();
  const [kill, press] = pkCandidates([
    { kind: 'pk', key: 'pk1', source: 'Zezima', at },
    { kind: 'clip', key: 'c1', source: 'Vorkath', at },
  ]);
  assert.equal(clipLabel([kill, m('b', 'drop', NOW)]), 'killed Zezima');
  assert.equal(clipLabel([press]), 'clipped this fighting Vorkath');
  const [pet] = observedClipCandidates([obs({ kind: 'pet', itemName: 'Baby mole', source: 'Giant Mole' })], null);
  assert.equal(clipLabel([{ ...pet, who: 'Zezima' }]), 'got Baby mole from Giant Mole');
  const long = clipLabel([{ ...m('x', 'clog', NOW), text: 'y'.repeat(200) }]);
  assert.equal(long.length, CLIP_LABEL_MAX);
  assert.ok(long.endsWith('…'));
  assert.equal(clipLabel([]), '');
});

test('ally deaths: no name, a wipe is one clip (60 s), and one ally clip per 2 minutes', async () => {
  const { pkCandidates, planClips, ALLY_COOLDOWN_MS } = await import('../src/lib/clipRules');
  const now = Date.parse('2026-11-29T12:00:00Z');
  const iso = (ms: number) => new Date(ms).toISOString();
  const got = pkCandidates([
    { kind: 'ally', key: 'ally|1', at: iso(now - 50_000), sourceKind: 'clan', source: 'Zezima' },
    { kind: 'ally', key: 'ally|2', at: iso(now - 15_000), sourceKind: 'friend' },
  ]);
  assert.deepEqual(got.map((m) => m.text), ['saw a clanmate die', 'saw a friend die']);
  assert.ok(!JSON.stringify(got).includes('Zezima'), 'no name, even if one were sent');
  const prefs: ClipPrefs = { ...CLIP_DEFAULTS, on: true, kinds: ['ally'] };
  const plan = planClips(got, [], prefs, now);
  assert.equal(plan.fresh.length, 1, '35 s apart: one clip');
  assert.equal(plan.fresh[0].moments.length, 2);
  // A minute later another wipe: inside the ally cooldown, refused with the wait.
  const later = planClips([{ key: 'ally|3', kind: 'ally', text: 'saw a clanmate die', at: now + 60_000, eventId: null }],
    [{ id: 1, saveAt: now - 47_000, createdAt: now, status: 'posted', kind: 'ally' }], prefs, now + 70_000);
  assert.equal(later.fresh.length, 0);
  assert.equal(later.skips[0].why, 'limit');
  assert.ok(later.skips[0].retryIn! > 0 && later.skips[0].retryIn! <= ALLY_COOLDOWN_MS / 1000);
  // Unticked: nothing.
  assert.equal(planClips(got, [], { ...prefs, kinds: [] }, now).fresh.length, 0);
});

test('replay window: member before/after for replay-only clips; OBS clips end at their own save time', () => {
  assert.deepEqual(replayWindow({ before: 20, after: 5 }, 100_000, false), { saveAt: 105_000, back: 25_000 });
  assert.deepEqual(replayWindow({ before: 20, after: 5 }, 100_000, true), { saveAt: 103_000, back: 23_000 });
  assert.equal(normalizeClipPrefs({ before: 999, after: -4 }).before, 45);
  assert.equal(normalizeClipPrefs({ before: 999, after: -4 }).after, 0);
  assert.equal(normalizeClipPrefs({}).before, 25);
  assert.equal(normalizeClipPrefs({ after: 'x' }).after, 5);
});
