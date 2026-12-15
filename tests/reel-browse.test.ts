// Anvil Reel's Live and Clips tabs: the pure rules (lib/reelBrowseRules).
//
// Run: npx tsx --test tests/reel-browse.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  activityName,
  batchHidden,
  browseQuery,
  clipScope,
  cursorOf,
  discoverTip,
  likeAny,
  mergeClipPages,
  liveActivity,
  liveScope,
  pageSize,
  readCursor,
  readRegion,
  thumbWidth,
  trailAdd,
  trailAt,
  TRAIL_HIDDEN,
  TRAIL_MAX,
  BROWSE_PAGE,
  BROWSE_PAGE_MAX,
} from '../src/lib/reelBrowseRules.ts';

test('scopes: unknown is refused, missing is the public one', () => {
  assert.equal(liveScope(null), 'everyone');
  assert.equal(liveScope('clan'), 'clan');
  assert.equal(liveScope('following'), 'following');
  assert.equal(liveScope('followers'), null);
  assert.equal(clipScope(null), 'explore');
  assert.equal(clipScope('mine'), 'mine');
  assert.equal(clipScope('all'), null);
});

test('a search is trimmed, capped, and LIKE characters are literal', () => {
  assert.equal(browseQuery('  zulrah   pet '), 'zulrah pet');
  assert.equal(browseQuery('x'.repeat(100)).length, 40);
  assert.equal(likeAny('100%_\\'), '%100\\%\\_\\\\%');
});

test('cursors and page sizes', () => {
  assert.deepEqual(readCursor(cursorOf(1_700_000_000_000, 42)), { ms: 1_700_000_000_000, id: 42 });
  assert.equal(readCursor('abc'), null);
  assert.equal(readCursor('1.2.3'), null);
  assert.equal(pageSize(null), BROWSE_PAGE);
  assert.equal(pageSize('500'), BROWSE_PAGE_MAX);
  assert.equal(pageSize('-1'), BROWSE_PAGE);
  assert.equal(thumbWidth('10'), 64);
  assert.equal(thumbWidth('9999'), 256);
  assert.equal(thumbWidth(null), 128);
});

test('a region header is a region id or nothing', () => {
  assert.equal(readRegion('12850'), 12850);
  assert.equal(readRegion('70000'), null);
  assert.equal(readRegion('-1'), null);
  assert.equal(readRegion('12a'), null);
  assert.equal(readRegion(null), null);
  assert.equal(activityName(12850), 'Lumbridge');
  assert.equal(activityName(1), null, 'a place Anvil does not name says nothing');
  assert.equal(activityName(TRAIL_HIDDEN), null);
});

test('the Live tab never runs ahead of the delay: a region shows only once the picture has reached it', () => {
  const t0 = 1_000_000;
  let trail = trailAdd(null, 12850, t0); // Lumbridge
  trail = trailAdd(trail, 12850, t0 + 5_000); // the same place: not kept again
  assert.equal(trail.length, 1);
  trail = trailAdd(trail, 12342, t0 + 60_000); // Edgeville, a minute in
  const delayMs = 30_000;
  const gate = (now: number) => now - delayMs;
  assert.equal(trailAt(trail, gate(t0 + 10_000)), null, 'nothing before the first report has played');
  assert.equal(trailAt(trail, gate(t0 + 40_000)), 12850);
  assert.equal(trailAt(trail, gate(t0 + 70_000)), 12850, 'Edgeville is reported but not yet shown');
  assert.equal(trailAt(trail, gate(t0 + 90_000)), 12342);
  assert.equal(trailAt(trail, t0 + 90_000), 12342, 'no delay: as reported');
  assert.equal(trailAt('junk', t0), null);
});

test('a hidden stretch (Be right back) says nothing, as of the delay too', () => {
  const t0 = 1_000_000;
  const tick = (ms: number, hud: Record<string, unknown> | null) => [ms, 0, [], [], [], hud, 1];
  assert.equal(batchHidden([tick(1, null), tick(2, { brb: 1 })]), true);
  assert.equal(batchHidden([tick(1, { brb: 1 }), tick(2, { brb: 0 })]), false);
  assert.equal(batchHidden([tick(1, null)]), null);
  let trail = trailAdd(null, 12850, t0);
  trail = trailAdd(trail, TRAIL_HIDDEN, t0 + 10_000);
  assert.equal(activityName(trailAt(trail, t0 + 20_000)), null);
  assert.equal(activityName(trailAt(trail, t0 + 5_000)), 'Lumbridge', 'before the hide, the picture showed it');
});

test('the trail keeps the last few changes and never goes back in time', () => {
  let trail: [number, number][] = [];
  for (let i = 0; i < 30; i++) trail = trailAdd(trail, 1000 + i, i * 1000);
  assert.equal(trail.length, TRAIL_MAX);
  assert.equal(trail[trail.length - 1][0], 1029);
  assert.deepEqual(trailAdd(trail, 5, 0), trail, 'an older batch landing late changes nothing');
});

test('the Discover line: Anvil for someone without it, otherwise a site feature', () => {
  assert.match(discoverTip(false, 3).text, /Plugin Hub/);
  const seen = new Set([0, 1, 2, 3].map((d) => discoverTip(true, d).url));
  // Three: the voice tip is gone while voice is dropped (lib/voice/voiceDropped).
  assert.equal(seen.size, 3);
  assert.ok(!seen.has('/live/voice'));
  for (const d of [0, 1, 2, 3]) assert.doesNotMatch(discoverTip(true, d).text, /Plugin Hub/);
});

test('the Live now line: as of the delay, nothing hidden, nothing while recording is closed to the viewer', () => {
  const t0 = 1_000_000;
  let trail = trailAdd(null, 12850, t0); // Lumbridge
  trail = trailAdd(trail, 12342, t0 + 60_000); // Edgeville
  const s = { trail, delayMs: 30_000 };
  assert.equal(liveActivity(s, t0 + 10_000, true), null, 'before the delay window has let anything through');
  assert.equal(liveActivity(s, t0 + 70_000, true), 'Lumbridge', 'Edgeville is reported but the picture is still behind');
  assert.equal(liveActivity(s, t0 + 95_000, true), 'Edgeville');
  assert.equal(liveActivity(s, t0 + 95_000, false), null, 'the recording module is closed to them');
  const hid = { trail: trailAdd(trail, TRAIL_HIDDEN, t0 + 100_000), delayMs: 0 };
  assert.equal(liveActivity(hid, t0 + 100_000, true), null, 'Be right back says nothing');
  assert.equal(liveActivity({ trail: null, delayMs: 0 }, t0, true), null);
});

test('mergeClipPages: two sources in one list, newest first, deduped, never past a source that has not read that far', () => {
  const at = (ms: number) => new Date(ms).toISOString();
  const c = (id: number, ms: number) => ({ id, at: at(ms) });
  // Both read to the end: merged by time then id, one copy of a clip both found.
  const all = mergeClipPages([{ items: [c(5, 500), c(3, 300)], next: null }, { items: [c(4, 400), c(5, 500), c(2, 300)], next: null }], 10);
  assert.deepEqual(all.items.map((i) => i.id), [5, 4, 3, 2]);
  assert.equal(all.next, null);
  // A full page: on from its last item.
  const full = mergeClipPages([{ items: [c(5, 500), c(3, 300)], next: null }, { items: [c(4, 400), c(2, 200)], next: null }], 3);
  assert.deepEqual(full.items.map((i) => i.id), [5, 4, 3]);
  assert.equal(full.next, cursorOf(300, 3));
  // One source read only to 400: nothing older is shown yet, the cursor stops there.
  const held = mergeClipPages([{ items: [c(5, 500)], next: cursorOf(400, 9) }, { items: [c(4, 450), c(2, 200), c(1, 100)], next: null }], 10);
  assert.deepEqual(held.items.map((i) => i.id), [5, 4]);
  assert.equal(held.next, cursorOf(400, 9));
  // A source that read rows but showed none still moves the cursor on.
  assert.deepEqual(mergeClipPages([{ items: [], next: cursorOf(800, 7) }, { items: [], next: null }], 10), { items: [], next: cursorOf(800, 7) });
});

test('mergeClipPages: paging both sources with the merged cursor visits every clip once', () => {
  const at = (ms: number) => new Date(ms).toISOString();
  const a = [9, 7, 6, 3, 1].map((id) => ({ id, at: at(id * 100) }));
  const b = [8, 7, 5, 4, 2].map((id) => ({ id, at: at(id * 100) }));
  const source = (rows: { id: number; at: string }[], before: string | null, limit: number) => {
    const cur = before ? before.split('.').map(Number) : null;
    const after = rows.filter((r) => !cur || Date.parse(r.at) < cur[0] || (Date.parse(r.at) === cur[0] && r.id < cur[1]));
    const page = after.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page, next: after.length > limit && last ? cursorOf(Date.parse(last.at), last.id) : null };
  };
  const seen: number[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const page: { items: { id: number; at: string }[]; next: string | null } = mergeClipPages([source(a, cursor, 2), source(b, cursor, 2)], 2);
    seen.push(...page.items.map((x) => x.id));
    if (!page.next) break;
    cursor = page.next;
  }
  assert.deepEqual(seen, [9, 8, 7, 6, 5, 4, 3, 2, 1]);
});
