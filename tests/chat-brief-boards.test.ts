import { test } from 'node:test';
import assert from 'node:assert/strict';

import { composeBrief, pollBriefLine } from '../src/lib/chatBrief';

const o = (name: string, rank: number | null, of: number, done: number, total: number) => ({ name, rank, of, done, total, points: false });

test('the brief names every live board compactly, with no rank where hidden, and caps with +N more', () => {
  const f = {
    bingo: { name: 'Lab session #12', rank: 185, teams: 201, nearly: [] },
    others: [o('Lab session #11', null, 0, 5, 9), o('Chat Test', null, 0, 1, 9)],
    weeklies: [{ label: 'BOTW Zulrah', unit: 'KC' as const, rank: 47, gained: 0, ahead: null }],
    clanEvents: [], goal: null,
  };
  const lines = composeBrief(['bingo', 'weekly'], f);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].text.startsWith('3 boards live: Lab session #12 185th/201 · Lab session #11 5/9 tiles · Chat Test 1/9 tiles'));
  assert.ok(lines[0].text.includes('BOTW Zulrah: 47th with 0 KC'));
  const many = composeBrief(['bingo'], { ...f, others: [1, 2, 3, 4, 5].map((i) => o(`B${i}`, null, 0, i, 9)) });
  assert.ok(many[0].text.endsWith('+2 more'));
  // One board stays as it was.
  assert.equal(composeBrief(['bingo'], { ...f, others: [] })[0].text, 'Lab session #12 is live: your team is 185th of 201');
});

test('an open clan vote is named until they have voted, on one line', () => {
  const now = Date.parse('2026-12-28T13:45:00Z');
  const poll = (question: string, closesAt: string, mine: string[] = []) => ({ question, closesAt, mine });
  const ends = '2026-12-31T09:38:00Z';
  assert.equal(pollBriefLine([poll('What should the next competition be?', ends)], now)?.text, 'Clan vote: What should the next competition be? Closes in 2d 19h. Vote in the Anvil panel’s Clan tab.');
  assert.equal(pollBriefLine([poll('Next?', ends, ['1'])], now), null, 'voted: nothing');
  assert.equal(pollBriefLine([poll('Next?', '2026-12-28T13:00:00Z')], now), null, 'closed: nothing');
  assert.equal(pollBriefLine([], now), null);
  assert.match(pollBriefLine([poll('Pick a boss', '2026-12-28T14:15:00Z'), poll('Next?', ends)], now)!.text, /^Clan vote: Pick a boss\. \(and 1 more\) Closes in 30m\./);
  const long = pollBriefLine([poll('x'.repeat(300), ends), poll('Next?', ends)], now)!.text;
  assert.ok(long.length <= 150, String(long.length));
});
