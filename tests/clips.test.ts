// OBS clips (lib/clipRules): which moments make a clip, how close ones fold, the rate cap, and where
// a clip posts. Pure: no database.
//
// Run: npx tsx --test tests/clips.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CLIP_DEFAULTS,
  CLIP_FOLD_MS,
  CLIP_MAX_AGE_MS,
  CLIP_RATE,
  CLIP_WAIT_MS,
  clipCandidates,
  clipCaption,
  clipDestination,
  clipKindOfMoment,
  normalizeClipPrefs,
  parseClipMoments,
  planClips,
  type ClipMoment,
  type ClipPrefs,
} from '../src/lib/clipRules.ts';
import { DEFAULT_CLAN_SCOPE } from '../src/lib/moments.ts';
import { normalizeNotifyPrefs, NOTIFY_DEFAULTS, pluginMe, NO_CLAN_DROPS } from '../src/lib/notifyPrefs.ts';
import { HOOK_KINDS } from '../src/lib/webhookKinds.ts';

const NOW = 1_800_000_000_000;
const ON: ClipPrefs = { ...CLIP_DEFAULTS, on: true };
const m = (key: string, kind: ClipMoment['kind'], at: number): ClipMoment => ({ key, kind, text: `did ${key}`, at, eventId: null });

test('clip prefs: off by default, pet/drop/clog/ca ticked, sharing on', () => {
  assert.deepEqual(normalizeClipPrefs(null), { on: false, kinds: ['pet', 'drop', 'clog', 'ca'], share: true, perWindow: false });
  assert.deepEqual(NOTIFY_DEFAULTS.clips, CLIP_DEFAULTS);
  assert.deepEqual(normalizeNotifyPrefs(null).clips, CLIP_DEFAULTS);
  // Junk kinds are dropped; an empty list stays empty (nothing ticked).
  assert.deepEqual(normalizeClipPrefs({ on: true, kinds: ['pet', 'nope', 'death'], share: false }), { on: true, kinds: ['pet', 'death'], share: false, perWindow: false });
  assert.deepEqual(normalizeClipPrefs({ kinds: [] }).kinds, []);
});

test('pluginMe carries the Clips switch', () => {
  assert.equal(pluginMe(NOTIFY_DEFAULTS, null, NO_CLAN_DROPS, null).clips, false);
  assert.equal(pluginMe({ ...NOTIFY_DEFAULTS, clips: ON }, null, NO_CLAN_DROPS, null).clips, true);
});

test('personal webhooks can take clips', () => {
  assert.ok((HOOK_KINDS as string[]).includes('clips'));
});

test('a stored moment maps to its clip kind; drops only when the site kept them as notable', () => {
  const base = { itemId: null, itemName: 'x', source: null, sourceKind: null, quantity: 1, valueGp: null, tier: null };
  assert.equal(clipKindOfMoment({ ...base, kind: 'pet' }, DEFAULT_CLAN_SCOPE), 'pet');
  assert.equal(clipKindOfMoment({ ...base, kind: 'unique' }, DEFAULT_CLAN_SCOPE), 'drop');
  // Loot kept for a board but under the clan's floor is not clip-worthy; over it is.
  assert.equal(clipKindOfMoment({ ...base, kind: 'loot', valueGp: 1_200_000 }, DEFAULT_CLAN_SCOPE), null);
  assert.equal(clipKindOfMoment({ ...base, kind: 'loot', valueGp: 50_000_000 }, DEFAULT_CLAN_SCOPE), 'drop');
  assert.equal(clipKindOfMoment({ ...base, kind: 'milestone' }, DEFAULT_CLAN_SCOPE), null);
  assert.equal(clipKindOfMoment({ ...base, kind: 'death' }, DEFAULT_CLAN_SCOPE), 'death');
});

test('candidates map stored rows back to the plugin key, one per moment across scopes', () => {
  const row = { kind: 'pet', itemId: null, itemName: 'Baby mole', quantity: 1, valueGp: null, source: 'Giant Mole', sourceKind: null, tier: null };
  const sent = new Map([['k1', { key: 'k1', at: NOW - 1000 }]]);
  const out = clipCandidates(
    [
      { ...row, eventId: null, dedupKey: 'k1:clan' },
      { ...row, eventId: 7, dedupKey: 'k1:e7' },
      { ...row, eventId: null, dedupKey: 'other:clan' },
    ],
    sent,
    DEFAULT_CLAN_SCOPE,
  );
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { key: 'k1', kind: 'pet', text: 'got Baby mole from Giant Mole', at: NOW - 1000, eventId: 7 });
});

test('plan: Clips off orders nothing; unticked kinds order nothing', () => {
  assert.deepEqual(planClips([m('a', 'pet', NOW)], [], CLIP_DEFAULTS, NOW), { fresh: [], folds: [] });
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

test('plan: the rate cap counts clips made in the window', () => {
  const held = Array.from({ length: CLIP_RATE.limit }, (_, i) => ({ id: i + 1, saveAt: NOW - 120_000 - i * 30_000, createdAt: NOW - 120_000 - i * 30_000 }));
  assert.equal(planClips([m('a', 'pet', NOW)], held, ON, NOW).fresh.length, 0);
  // Older than the window: no longer counted.
  const old = held.map((h) => ({ ...h, createdAt: NOW - CLIP_RATE.windowMs - 1 }));
  assert.equal(planClips([m('a', 'pet', NOW)], old, ON, NOW).fresh.length, 1);
  // Within one push, too.
  // Within one push, too: one slot left, three moments too far apart to fold → one clip.
  const apart = [0, 1, 2].map((i) => m(`k${i}`, 'pet', NOW - i * (CLIP_FOLD_MS + 1000)));
  assert.equal(planClips(apart, held.slice(1), ON, NOW).fresh.length, 1);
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
  const { pkCandidates } = await import('../src/lib/clipRules');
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
  assert.equal(clipKindOfMoment({ kind: 'pk' } as never, DEFAULT_CLAN_SCOPE), null);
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
  const plan = planClips(got.slice(0, 1), [], { on: true, kinds: [], share: true, perWindow: false }, Date.now());
  assert.equal(plan.fresh.length, 1, 'clipped with no kinds ticked');
  assert.equal(planClips(got.slice(0, 1), [], { on: false, kinds: [], share: true, perWindow: false }, Date.now()).fresh.length, 0, 'never with Clips off');
});
