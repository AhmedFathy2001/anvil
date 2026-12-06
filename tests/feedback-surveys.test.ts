// Feedback forms (lib/feedbackForms) and platform surveys (lib/platformSurvey). Pure, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cleanFeedback, similarityTerms } from '../src/lib/feedbackForms.ts';
import {
  aggregate,
  agreeShare,
  cleanAnswers,
  contextTags,
  isSurveyOpen,
  segmentsOf,
  slugify,
  type PlatformQuestion,
  type ResponseRow,
  type RespondentContext,
} from '../src/lib/platformSurvey.ts';

const own = (u: string) => u.startsWith('https://media.example/feedback/');

test('a bug report keeps its steps in order and renders a readable body', () => {
  const r = cleanFeedback(
    {
      kind: 'bug',
      subject: '  Tiles stay grey  ',
      details: { area: 'Bingo board', steps: ['Open board', '', 'Get a drop'], expected: 'Green', actual: 'Grey', frequency: 'Every time' },
      attachments: ['https://media.example/feedback/a.webp', 'https://evil.example/x.png'],
    },
    own,
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.value.subject, 'Tiles stay grey');
  assert.deepEqual(r.value.details.steps, ['Open board', 'Get a drop']);
  assert.deepEqual(r.value.attachments, ['https://media.example/feedback/a.webp'], 'a foreign URL is dropped');
  assert.match(r.value.body, /1\. Open board\n2\. Get a drop/);
  assert.match(r.value.body, /How often: Every time/);
});

test('a bug report needs its one line; unknown choices are dropped, not stored', () => {
  assert.equal(cleanFeedback({ kind: 'bug', subject: ' ' }, own).ok, false);
  const r = cleanFeedback({ kind: 'bug', subject: 'x', details: { area: 'Mars', frequency: 'Always??' } }, own);
  assert.ok(r.ok && r.value.details.area === undefined && r.value.details.frequency === undefined);
});

test('general feedback needs something to read, and writes its own subject', () => {
  assert.equal(cleanFeedback({ kind: 'feedback', details: {} }, own).ok, false);
  const r = cleanFeedback({ kind: 'feedback', details: { mood: 4, topics: ['Speed', 'Nope'] } }, own);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.value.subject, 'Overall: Good');
  assert.deepEqual(r.value.details.topics, ['Speed']);
  const m = cleanFeedback({ kind: 'feedback', details: { mood: 9 } }, own);
  assert.equal(m.ok, false, 'a mood out of range counts as no answer');
});

test('a feature request keeps impact and audience from the lists only', () => {
  const r = cleanFeedback({ kind: 'feature', subject: 'Swap players', details: { impact: 'A lot', audience: ['Event hosts', 'Aliens'] } }, own);
  assert.ok(r.ok && r.value.details.impact === 'A lot');
  assert.ok(r.ok && r.value.details.audience?.join() === 'Event hosts');
  assert.equal(cleanFeedback({ kind: 'feature', subject: '' }, own).ok, false);
});

test('similarity terms skip filler words', () => {
  assert.deepEqual(similarityTerms('I want to be able to swap players between teams'), ['swap', 'players', 'between', 'teams']);
});

const Q: PlatformQuestion[] = [
  { id: 1, type: 'agree', prompt: 'Setup is quick', options: [], maxPicks: null, required: true },
  { id: 2, type: 'multi', prompt: 'Pains', options: ['A', 'B', 'C'], maxPicks: 2, required: false },
  { id: 3, type: 'single', prompt: 'Pick', options: ['Yes', 'No'], maxPicks: null, required: false },
  { id: 4, type: 'text', prompt: 'Change', options: [], maxPicks: null, required: false },
];

test('answers save partially; Done is when required questions must be there', () => {
  const partial = cleanAnswers(Q, { 2: ['A', 'B', 'C', 'Z'], 3: 'Maybe', 4: '  hi ' }, false);
  assert.ok(partial.ok);
  if (!partial.ok) return;
  assert.deepEqual(partial.clean, { 2: ['A', 'B'], 4: 'hi' }, 'over the pick limit is trimmed, a bad choice dropped');
  assert.equal(cleanAnswers(Q, { 2: ['A'] }, true).ok, false);
  assert.ok(cleanAnswers(Q, { 1: 5 }, true).ok);
  assert.ok(cleanAnswers(Q, { 1: 6 }, false).ok && !('1' in (cleanAnswers(Q, { 1: 6 }, false) as { clean: object }).clean));
});

const host: RespondentContext = { clans: [{ id: 1, name: 'Iron Bros', role: 'admin' }], topRole: 'admin', eventsJoined: 12, supporterTier: 'champion', usesPlugin: true, accountAgeDays: 400 };
const player: RespondentContext = { clans: [{ id: 1, name: 'Iron Bros', role: 'member' }, { id: 2, name: 'Lumby', role: 'member' }], topRole: 'member', eventsJoined: 1, supporterTier: 'free', usesPlugin: false, accountAgeDays: 10 };

test('segments: clan puts a person in every clan they belong to', () => {
  assert.deepEqual(segmentsOf(player, 'clan'), ['Iron Bros', 'Lumby']);
  assert.deepEqual(segmentsOf(host, 'role'), ['Admin']);
  assert.deepEqual(segmentsOf(host, 'events'), ['10+ events']);
  assert.deepEqual(segmentsOf(player, 'age'), ['Under a month']);
  assert.deepEqual(segmentsOf(null, 'tier'), ['Unknown']);
});

test('results split agree answers by group', () => {
  const rows: ResponseRow[] = [
    { answers: { 1: 2, 2: ['A'], 4: 'teams' }, context: host, respondent: 'Host' },
    { answers: { 1: 5, 2: ['A', 'B'] }, context: player, respondent: 'P1' },
    { answers: { 1: 4 }, context: player, respondent: 'P2' },
  ];
  const byRole = aggregate(Q, rows, 'role');
  const scale = byRole[0];
  assert.equal(scale.kind, 'scale');
  if (scale.kind !== 'scale') return;
  const member = scale.groups.find((g) => g.label === 'Member')!;
  assert.equal(member.n, 2);
  assert.equal(agreeShare(member), 100);
  assert.equal(scale.groups.find((g) => g.label === 'Admin')!.mean, 2);
  const choice = aggregate(Q, rows, 'everyone')[1];
  assert.ok(choice.kind === 'choice' && choice.groups[0].counts.A === 2 && choice.groups[0].n === 2);
  const text = byRole[3];
  assert.ok(text.kind === 'text' && text.answers[0].tags.includes('Iron Bros (admin)'));
});

test('context tags read as short labels', () => {
  assert.deepEqual(contextTags(player), ['Iron Bros', 'Lumby', 'Joined 1 event', 'Free']);
});

test('slug and open window', () => {
  assert.equal(slugify('Winter Check-in, 2026!'), 'winter-check-in-2026');
  assert.equal(isSurveyOpen({ status: 'open', closesAt: null }), true);
  assert.equal(isSurveyOpen({ status: 'open', closesAt: '2000-01-01T00:00:00Z' }), false);
  assert.equal(isSurveyOpen({ status: 'draft', closesAt: null }), false);
});
