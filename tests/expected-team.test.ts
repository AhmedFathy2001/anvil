import test from 'node:test';
import assert from 'node:assert/strict';
import { guessTeamSize, settledTeamSize, type TeamSizeFacts } from '../src/lib/expectedTeam';

const NOW = Date.parse('2026-12-31T08:00:00Z');
// Three clans, five early sign-ups, a month before the start.
const early: TeamSizeFacts = { players: 4, teams: 3, cap: null, signupsEnabled: true, signupDeadline: '2027-01-29T00:00:00.000Z', startDate: '2027-01-29T16:00:00.000Z' };

test('early sign-ups are not the team size', () => {
  assert.equal(settledTeamSize(early, NOW), null);
  assert.equal(guessTeamSize(early, 10), 10);
});

test('the size counts once sign-ups close, the event starts or the draft is done', () => {
  const full = { ...early, players: 90 };
  assert.equal(settledTeamSize(full, Date.parse('2027-01-29T01:00:00Z')), 30);
  assert.equal(settledTeamSize({ ...full, signupDeadline: null }, Date.parse('2027-01-29T17:00:00Z')), 30);
  assert.equal(settledTeamSize({ ...full, draftDone: true }, NOW), 30);
  assert.equal(settledTeamSize({ ...early, players: 0, draftDone: true }, NOW), null);
});

test('the guess: the cap, then a bigger team than usual, then what staff have built', () => {
  assert.equal(guessTeamSize({ ...early, cap: 30 }, 10), 30);
  assert.equal(guessTeamSize({ ...early, players: 60 }, 10), 20);
  assert.equal(guessTeamSize({ ...early, players: 6, signupsEnabled: false }, 10), 2);
  assert.equal(guessTeamSize({ ...early, players: 3, signupsEnabled: false }, 10), 10);
  assert.equal(guessTeamSize({ ...early, teams: 0, players: 0 }, 10), 10);
});
