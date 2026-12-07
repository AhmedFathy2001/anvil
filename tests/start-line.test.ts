// The start line at the start (lib/startLineRules): a pre-start hiscores read, the plugin overlay as it
// stood at the start, per key max of the two. Pure, no database.
//
// Run: npx tsx --test tests/start-line.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FREEZE_WINDOW_MS,
  PRESTART_LEAD_MS,
  PRESTART_MAX_AGE_MS,
  decideStartLine,
  freezeEligible,
  freezeWindowOpen,
  overlayAtStart,
  pickPreStartRead,
  preStartBatchSize,
  preStartWindowOpen,
} from '../src/lib/startLineRules.ts';
import { computeGain } from '../src/lib/statTracking.ts';
import type { HiscoresSnapshot } from '../src/lib/hiscores.ts';

const START = Date.parse('2026-12-05T18:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const event = { startDate: iso(START), endDate: iso(START + 7 * 86_400_000), forceEndedAt: null };
const onTeam = { teamId: 1, frozenAt: null, statsSnapshot: null, snapshotAt: null, pickedAt: iso(START - 86_400_000) };

function snap(attack: number, zulrah = 40, overall = attack): HiscoresSnapshot {
  return {
    skills: { overall: { rank: 1, level: 100, xp: overall }, attack: { rank: 1, level: 90, xp: attack } },
    bosses: { zulrah: { rank: 1, score: zulrah } },
  };
}
const lineOf = (d: ReturnType<typeof decideStartLine>) => {
  assert.equal(d.kind, 'line');
  return JSON.parse((d as { statsSnapshot: string }).statsSnapshot) as HiscoresSnapshot;
};

test('a push after the start is not absorbed: the overlay is taken as it stood at the start', () => {
  const read = { snapshot: snap(1000, 40), at: iso(START - 5 * 60_000) };
  // attack's session was running at the start (2000 then, the hiscores still said 1000); zulrah's last
  // kill was before the start too. This is the overlay the freeze sees.
  const live = { attack: 2000, zulrah: 45 };
  const times = { attack: iso(START - 60_000), zulrah: iso(START - 10 * 60_000) };
  const line = lineOf(decideStartLine(event, onTeam, read, live, times));
  assert.equal(line.skills.attack.xp, 2000, 'the session running at the start is in the line');
  assert.equal(line.bosses.zulrah.score, 45);

  // The push that came after the start (attack 2600 at start+30s), applied only after the freeze took
  // the line, scores in full.
  const gain = computeGain(line, snap(1000, 45), { attack: 2600 }, ['attack'], 'skill');
  assert.equal(gain, 600, 'post-start XP counts');
});

test('overlayAtStart: keys that last rose before the start are exact, after it are flagged, stale ones dropped', () => {
  const live = { attack: 2000, strength: 900, magic: 50 };
  const times = {
    attack: iso(START - 1000),
    strength: iso(START + 20_000),
    magic: iso(START - 7 * 3_600_000), // older than the 6.5h stale window
  };
  const { overlay, roseAfterStart } = overlayAtStart(live, times, START);
  assert.deepEqual(overlay, { attack: 2000, strength: 900 });
  assert.deepEqual(roseAfterStart, ['strength']);
  // No stamp at all: stale, as the sweep treats it.
  assert.deepEqual(overlayAtStart({ attack: 5 }, {}, START).overlay, {});
});

test('a hiscores read taken after the start is never used when a pre-start one exists', () => {
  const pre = { snapshot: snap(1000), at: iso(START - 3 * 60_000) };
  const post = { snapshot: snap(1800), at: iso(START + 21_000) }; // logged out after the start: carries play
  const picked = pickPreStartRead([post, pre], START);
  assert.equal(picked, pre);
  const line = lineOf(decideStartLine(event, onTeam, picked, {}, {}));
  assert.equal(line.skills.attack.xp, 1000);
  assert.equal(computeGain(line, snap(1800), {}, ['attack'], 'skill'), 800, 'what was played after the start counts');
});

test('the latest pre-start read wins; one older than the max age, or exactly at the start, is not pre-start', () => {
  const old = { snapshot: snap(900), at: iso(START - PRESTART_MAX_AGE_MS - 1000) };
  const a = { snapshot: snap(950), at: iso(START - 8 * 60_000) };
  const b = { snapshot: snap(1000), at: iso(START - 2 * 60_000) };
  const atStart = { snapshot: snap(1100), at: iso(START) };
  assert.equal(pickPreStartRead([old, a, b, atStart], START), b);
  assert.equal(pickPreStartRead([old, atStart], START), null);
});

test("a pre-start read with less XP than an earlier reading of the account is somebody else's name", () => {
  const theirs = { snapshot: snap(500, 40, 500), at: iso(START - 60_000) };
  const known = { snapshot: snap(1000, 40, 1000), at: iso(START - 10 * 60_000) };
  assert.equal(pickPreStartRead([theirs], START, known), null);
  // A LATER reading with more XP is just play after the read: not evidence of anything.
  const later = { snapshot: snap(1000, 40, 1000), at: iso(START + 60_000) };
  assert.equal(pickPreStartRead([theirs], START, later), theirs);
});

test('no usable pre-start read and nothing from the plugin: fall back to the sweep, as before', () => {
  assert.deepEqual(decideStartLine(event, onTeam, null, {}, {}), { kind: 'fallback' });
  const post = { snapshot: snap(1000), at: iso(START + 5000) };
  assert.deepEqual(decideStartLine(event, onTeam, post, {}, {}), { kind: 'fallback' });
});

test('no usable pre-start read but the plugin has numbers: a partial line from the plugin at the start', () => {
  const times = { attack: iso(START - 1000), zulrah: iso(START - 1000) };
  // Never on the client's word alone: with no reading of ours to hold it up to, the sweep takes it.
  assert.deepEqual(decideStartLine(event, onTeam, null, { attack: 2000, zulrah: 7 }, times), { kind: 'fallback' });
  const d = decideStartLine(event, onTeam, null, { attack: 2000, zulrah: 7 }, times, snap(1500));
  assert.equal(d.kind, 'line');
  const line = JSON.parse((d as { statsSnapshot: string }).statsSnapshot);
  assert.equal(line.partial, true);
  assert.equal(line.skills.attack.xp, 2000);
  assert.equal(line.bosses.zulrah.score, 40, 'held up to our last reading');
  // A number that rose after the start isn't the start: dropped as stale only past 6.5h, else kept and reported.
  const stale = decideStartLine(event, onTeam, null, { attack: 2000 }, { attack: iso(START - 7 * 3_600_000) }, snap(1500));
  // A doctored low push is held up to the last reading.
  const low = decideStartLine(event, onTeam, null, { attack: 900 }, { attack: iso(START - 1000) }, snap(1500));
  assert.equal(JSON.parse((low as { statsSnapshot: string }).statsSnapshot).skills.attack.xp, 1500);
  assert.deepEqual(stale, { kind: 'fallback' });
});

test('a late joiner is left to lib/startingStats; a full line from at or after the start is never retaken', () => {
  const late = { ...onTeam, pickedAt: iso(START + 60_000) };
  assert.equal(freezeEligible(event, late), false);
  const taken = { ...onTeam, statsSnapshot: JSON.stringify(snap(1000)), snapshotAt: iso(START + 21_000) };
  assert.equal(freezeEligible(event, taken), false);
  // A line taken before the start (an early pull, a moved-up start) is retaken, as the sweep would.
  const early = { ...onTeam, statsSnapshot: JSON.stringify(snap(1000)), snapshotAt: iso(START - 3_600_000) };
  assert.equal(freezeEligible(event, early), true);
  // Benched or in the pool: nothing.
  assert.equal(freezeEligible(event, { ...onTeam, frozenAt: iso(START - 1) }), false);
  assert.equal(freezeEligible(event, { ...onTeam, teamId: null }), false);
  // Placed exactly at (or with no pick time, before) the start: on the board at the whistle.
  assert.equal(freezeEligible(event, { ...onTeam, pickedAt: iso(START) }), true);
  assert.equal(freezeEligible(event, { ...onTeam, pickedAt: null }), true);
});

test('a starting-shot partial line is filled from the pre-start read, not a read after the start', () => {
  const partial = { skills: { overall: { rank: 1, level: 100, xp: 2000 }, attack: { rank: 1, level: 90, xp: 2000 } }, bosses: {}, partial: true };
  const p = { ...onTeam, statsSnapshot: JSON.stringify(partial), snapshotAt: iso(START + 5000) };
  assert.equal(freezeEligible(event, p), true);
  const d = decideStartLine(event, p, { snapshot: snap(1000, 40), at: iso(START - 60_000) }, {}, {});
  assert.equal(d.kind, 'fill-partial');
  const line = JSON.parse((d as { statsSnapshot: string }).statsSnapshot) as HiscoresSnapshot;
  assert.equal(line.skills.attack.xp, 2000, 'what the starting shot saw stays');
  assert.equal(line.bosses.zulrah.score, 40, 'what it did not see comes from the pre-start read');
  assert.equal(line.partial, undefined);
});

test('windows: reads only in the lead before the start, the freeze only just after it', () => {
  assert.equal(preStartWindowOpen(event, START - PRESTART_LEAD_MS - 1), false);
  assert.equal(preStartWindowOpen(event, START - PRESTART_LEAD_MS + 1), true);
  assert.equal(preStartWindowOpen(event, START), false);
  assert.equal(freezeWindowOpen(event, START - 1), false);
  assert.equal(freezeWindowOpen(event, START), true);
  assert.equal(freezeWindowOpen(event, START + FREEZE_WINDOW_MS + 1), false, 'an event already running is never touched');
  assert.equal(freezeWindowOpen({ ...event, forceEndedAt: iso(START) }, START + 1), false);
});

test('pre-start reads are spread over the minutes left, finishing a minute early', () => {
  assert.equal(preStartBatchSize(90, START, START - 10 * 60_000, 40), 10); // 9 ticks left
  assert.equal(preStartBatchSize(90, START, START - 90_000, 40), 40, 'capped');
  assert.equal(preStartBatchSize(5, START, START - 30_000, 40), 5, 'last tick takes the rest');
  assert.equal(preStartBatchSize(0, START, START - 5 * 60_000, 40), 0);
});
