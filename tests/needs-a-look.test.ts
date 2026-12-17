import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsALookItems, stuckRaceTeams } from '../src/lib/needsALook.ts';

const none = { eventId: 7, flaggedProofs: 0, pendingSignups: 0, playersWithoutTeam: 0, stuckTeams: [], belowLine: null };

test('nothing to look at: no items, so the bar draws nothing', () => {
  assert.deepEqual(needsALookItems(none), []);
});

test('each count words itself and links to where it is dealt with', () => {
  const items = needsALookItems({ ...none, flaggedProofs: 4, pendingSignups: 1, playersWithoutTeam: 2 });
  assert.deepEqual(
    items.map((i) => [i.label, i.href]),
    [
      ['4 proofs to check', '/admin/events/7/proofs'],
      ['2 players not on a team', '/admin/events/7/players'],
      ['1 sign-up waiting', '/admin/events/7/signups'],
    ],
  );
});

test('an elimination cut close by comes first, in red, naming the teams', () => {
  const [first] = needsALookItems({ ...none, flaggedProofs: 1, belowLine: { names: ['Reds', 'Blues'], hoursLeft: 2.2 } });
  assert.equal(first.key, 'below-line');
  assert.equal(first.label, '2 teams below the red line, cut in 3 hours');
  assert.equal(first.detail, 'Reds, Blues');
  assert.equal(first.urgent, true);
});

test('a race team is stuck after 20 hours without a tile, counted from the start; a finished team never is', () => {
  const h = 3_600_000;
  const stuck = stuckRaceTeams({
    teams: [
      { id: 1, name: 'Slow' },
      { id: 2, name: 'Moving' },
      { id: 3, name: 'Done' },
      { id: 4, name: 'Never started' },
    ],
    completions: [
      { teamId: 1, at: 5 * h, finish: false },
      { teamId: 2, at: 30 * h, finish: false },
      { teamId: 3, at: 6 * h, finish: true },
    ],
    startMs: 0,
    nowMs: 40 * h,
  });
  assert.deepEqual(stuck.map((t) => [t.name, t.hours]), [['Never started', 40], ['Slow', 35]]);
  const [item] = needsALookItems({ ...none, stuckTeams: stuck });
  assert.equal(item.label, '2 teams with no new tile in 40h');
  assert.equal(item.detail, 'Never started (40h), Slow (35h)');
  // Past two days it counts days.
  assert.equal(needsALookItems({ ...none, stuckTeams: [{ name: 'Gone', hours: 767 }] })[0].label, '1 team with no new tile in 31 days');
});
