// Your studio's rules: the bulk request's shape (lib/studioRules), the stats bars (lib/studioStatsRules) and the stored default title.
//
// Run: npx tsx --test tests/studio-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BULK_MAX, bulkSummary, matchesSearch, readBulk, readStudioTab } from '../src/lib/studioRules.ts';
import { peakBars, shortDay } from '../src/lib/studioStatsRules.ts';
import { CLIP_DEFAULTS, normalizeClipPrefs, readLiveTitle } from '../src/lib/clipRules.ts';

test('readBulk takes known actions on whole-number ids and drops repeats', () => {
  const r = readBulk({ action: 'hide', items: [{ kind: 'clip', id: 3 }, { kind: 'clip', id: 3 }, { kind: 'recording', id: 3 }] });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.items, [{ kind: 'clip', id: 3 }, { kind: 'recording', id: 3 }]);
});

test('readBulk refuses unknown actions, kinds, ids, an empty pick and too many', () => {
  const item = { kind: 'clip', id: 1 };
  assert.equal(readBulk(null).ok, false);
  assert.equal(readBulk({ action: 'burn', items: [item] }).ok, false);
  assert.equal(readBulk({ action: 'visibility', visibility: 'clan', items: [item] }).ok, false, 'a clan needs a pick: its own page');
  assert.equal(readBulk({ action: 'visibility', items: [item] }).ok, false);
  assert.equal(readBulk({ action: 'delete', items: [] }).ok, false);
  assert.equal(readBulk({ action: 'delete', items: [{ kind: 'stream', id: 1 }] }).ok, false);
  assert.equal(readBulk({ action: 'delete', items: [{ kind: 'clip', id: 1.5 }] }).ok, false);
  assert.equal(readBulk({ action: 'delete', items: [{ kind: 'clip', id: -2 }] }).ok, false);
  assert.equal(readBulk({ action: 'delete', items: [{ kind: 'clip', id: '4' }] }).ok, false);
  assert.equal(readBulk({ action: 'delete', items: Array.from({ length: BULK_MAX + 1 }, (_, i) => ({ kind: 'clip', id: i + 1 })) }).ok, false);
  assert.ok(readBulk({ action: 'visibility', visibility: 'link', items: [item] }).ok);
});

test('bulkSummary says what was done, skipped and failed', () => {
  assert.equal(bulkSummary([{ result: 'done' }, { result: 'done' }, { result: 'skipped' }]), '2 done, 1 skipped');
  assert.equal(bulkSummary([{ result: 'failed' }]), '1 didn’t work, try again');
  assert.equal(bulkSummary([]), 'Nothing changed.');
});

test('search and tabs', () => {
  assert.ok(matchesSearch('', 'anything'));
  assert.ok(matchesSearch(' ZALC ', 'Zalcano session'));
  assert.ok(!matchesSearch('nex', 'Zalcano', null));
  assert.equal(readStudioTab('clips'), 'clips');
  assert.equal(readStudioTab('nope'), 'all');
});

test('peakBars: oldest first, the newest N, each against the tallest', () => {
  const day = 86_400_000;
  const base = Date.UTC(2026, 11, 19);
  const bars = peakBars([
    { startedAtMs: base, peakViewers: 200 },
    { startedAtMs: base - 2 * day, peakViewers: 50 },
    { startedAtMs: base - day, peakViewers: 100 },
  ]);
  assert.deepEqual(bars.map((b) => b.peak), [50, 100, 200]);
  assert.equal(bars[2].height, 1);
  assert.equal(bars[0].height, 0.25);
  assert.equal(bars[2].label, 'Dec 19');
  assert.equal(peakBars([{ startedAtMs: base, peakViewers: 0 }])[0].height, 0);
  assert.equal(peakBars(Array.from({ length: 30 }, (_, i) => ({ startedAtMs: base + i, peakViewers: i })), 12).length, 12);
  assert.equal(shortDay(Date.UTC(2026, 0, 5)), 'Jan 5');
});

test('the default stream title is stored only as a stream title may be', () => {
  assert.equal(CLIP_DEFAULTS.liveTitle, '');
  assert.equal(readLiveTitle('  Iron Tavi live  '), 'Iron Tavi live');
  assert.equal(readLiveTitle(''), '');
  assert.equal(readLiveTitle(42), '');
  assert.equal(readLiveTitle('ab cd '.repeat(40)), '');
  assert.equal(readLiveTitle('buy gold at https://example.com'), '');
  assert.equal(normalizeClipPrefs({ liveTitle: 'Nex duo' }).liveTitle, 'Nex duo');
  assert.equal(normalizeClipPrefs({}).liveTitle, '');
});
