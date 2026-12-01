// Challenge events (lib/eventModes 'challenge'): stored as a points board with rules.challenge, resolved
// back to the mode, and kept through rules validation. No database.
//
// Run: npx tsx --test tests/challenge-event.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EVENT_MODES, modeKeyFor } from '@/lib/eventModes';
import { parseEventRules, validateEventRules } from '@/lib/eventRules';

test('a challenge event round-trips: rules, validation and the mode key', () => {
  const v = validateEventRules({ challenge: true });
  assert.ok(!('error' in v) && v.rules, 'the flag is stored, not dropped as a default');
  assert.equal(parseEventRules(v.rules).challenge, true);
  assert.equal(modeKeyFor('bingo', 'points', v.rules), 'challenge');
  assert.equal(modeKeyFor('bingo', 'points', null), 'leagues');
  const meta = EVENT_MODES.find((m) => m.key === 'challenge')!;
  assert.equal(meta.scoringMode, 'points');
});
