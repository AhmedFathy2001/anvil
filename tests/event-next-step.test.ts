// The event home's "Next step": one plain thing to do, in the right order.
//
// Run: npm run test:nextstep

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { nextStep, type NextStepInput } from '../src/lib/eventNextStep.ts';

const base: NextStepInput = {
  stage: 'build',
  noun: { one: 'tile', many: 'tiles' },
  startDate: '2026-11-01T00:00:00.000Z',
  endDate: '2026-11-14T00:00:00.000Z',
  tileCount: 25,
  expectedTiles: 25,
  teamCount: 4,
  assignedPlayers: 20,
  signupCount: 20,
  pendingSignups: 0,
  flaggedProofs: 0,
  payoutCount: 0,
  unpaidPayouts: 0,
  blockers: [],
  individual: false,
};

test('build walks tiles → sign-ups → teams → dates → start, in that order', () => {
  assert.equal(nextStep({ ...base, tileCount: 0 }).action.kind === 'link' && (nextStep({ ...base, tileCount: 0 }).action as { tab: string }).tab, 'tiles');
  assert.match(nextStep({ ...base, tileCount: 20 }).title, /Add 5 more tiles/);
  assert.equal((nextStep({ ...base, pendingSignups: 3 }).action as { tab: string }).tab, 'players');
  assert.equal(nextStep({ ...base, signupCount: 0, teamCount: 0, assignedPlayers: 0 }).title, 'Share the sign-up link');
  assert.equal(nextStep({ ...base, teamCount: 0, assignedPlayers: 0 }).title, 'Make the teams');
  assert.equal(nextStep({ ...base, startDate: null }).title, 'Pick the dates');
  assert.equal(nextStep(base).action.kind, 'start');
});

test('an individual board never asks for teams', () => {
  const s = nextStep({ ...base, individual: true, teamCount: 0, assignedPlayers: 0, signupCount: 0 });
  assert.equal(s.action.kind, 'start');
});

test('an individual board with people signed up and nobody seated offers to seat them', () => {
  const s = nextStep({ ...base, individual: true, placement: 'solo', teamCount: 0, assignedPlayers: 0, signupCount: 4 });
  assert.match(JSON.stringify(s), /Team everyone up/);
});

test('running: flagged proofs come first, otherwise nothing needs you', () => {
  assert.equal(nextStep({ ...base, stage: 'run', flaggedProofs: 2 }).title, 'Check 2 proofs');
  assert.equal(nextStep({ ...base, stage: 'run' }).title, 'It’s running');
});

test('wrap: proofs, then set prizes, then pay them, then done', () => {
  assert.match(nextStep({ ...base, stage: 'wrap', flaggedProofs: 1 }).title, /Check 1 proof/);
  assert.equal(nextStep({ ...base, stage: 'wrap' }).title, 'Set the prizes');
  assert.equal(nextStep({ ...base, stage: 'wrap', payoutCount: 3, unpaidPayouts: 2 }).title, 'Pay 2 prizes');
  // Done paying still points at the archive: proof screenshots are purged 90 days after the end.
  assert.equal((nextStep({ ...base, stage: 'wrap', payoutCount: 3 }).action as { tab: string }).tab, '#archive');
  assert.match(nextStep({ ...base, stage: 'wrap', payoutCount: 3, surveyMissing: true }).body, /survey/);
  assert.doesNotMatch(nextStep({ ...base, stage: 'wrap', payoutCount: 3 }).body, /survey/);
});

test('a tile race is built on its map: the next step opens the race map, with the list beside it', () => {
  const empty = nextStep({ ...base, tileCount: 0, race: true });
  assert.equal(empty.title, 'Lay out your race');
  assert.deepEqual(empty.action, { kind: 'link', label: 'Open the race map', tab: 'tiles?view=map' });
  assert.equal(empty.alt?.tab, 'tiles?view=list');
  assert.match(nextStep({ ...base, tileCount: 20, race: true }).title, /Write 5 more tiles/);
  // A finished race board moves on like any other.
  assert.equal(nextStep({ ...base, race: true }).title, nextStep(base).title);
});

test('auto-balance boards are told to share the link, not to make teams', () => {
  const none = { ...base, placement: 'auto', signupCount: 0, teamCount: 0, assignedPlayers: 0 };
  const s = nextStep(none);
  assert.equal(s.key, 'share');
  assert.match(s.body, /teams are made from sign-ups/);
  // Teams may exist (made on demand) with nobody on them yet: still the sign-up link.
  assert.equal(nextStep({ ...none, teamCount: 4 }).key, 'share');
  // A hand-built board keeps the old wording.
  assert.match(nextStep({ ...base, placement: 'draft', signupCount: 0, teamCount: 0, assignedPlayers: 0 }).body, /then make teams/);
});

test('auto-balance with sign-ups but nobody on a team: the action teams them up', () => {
  const s = nextStep({ ...base, placement: 'auto', signupCount: 5, teamCount: 0, assignedPlayers: 0 });
  assert.equal(s.key, 'teams');
  assert.deepEqual(s.action, { kind: 'team-up', label: 'Team everyone up' });
  assert.match(s.body, /5 people have signed up but nobody is on a team yet/);
  assert.match(s.body, /fewest players/);
  assert.doesNotMatch(s.body, /[Oo]pen Teams/, 'never sends the host to a page to hunt for a button');
  // Teams made on demand but empty: the same job.
  assert.equal(nextStep({ ...base, placement: 'auto', signupCount: 5, teamCount: 3, assignedPlayers: 0 }).action.kind, 'team-up');
  // Solo placement: each player gets their own entry.
  assert.match(nextStep({ ...base, placement: 'solo', signupCount: 1, teamCount: 0, assignedPlayers: 0 }).body, /1 person has signed up .* own entry/);
  // A hand-built board still links to the Teams page.
  assert.deepEqual(nextStep({ ...base, placement: 'draft', signupCount: 5, teamCount: 0, assignedPlayers: 0 }).action, { kind: 'link', label: 'Make teams', tab: 'players' });
});
