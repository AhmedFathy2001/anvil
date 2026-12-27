// Run: npx tsx --test tests/team-xp-gained.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { teamXpGained } from '../src/lib/teamXpGained.ts';

const skill = (trackedStat: string, statBasis = 'gain') => ({ trackedStat, statType: 'skill', statBasis });
const players: { gains?: Record<string, number> }[] = [{ gains: { overall: 210_000_000, herblore: 8_000_000, zulrah: 500 } }, { gains: { overall: 124_000_000, herblore: 1_000_000 } }, {}];

test('total XP is what the players gained, whatever the tiles stop at', () => {
  assert.equal(teamXpGained([skill('overall'), skill('overall'), skill('herblore')], players), 334_000_000);
});

test('without a total-XP tile each skill counts once, and kills and milestones never', () => {
  assert.equal(teamXpGained([skill('herblore'), skill('herblore'), { trackedStat: 'zulrah', statType: 'boss' }, skill('overall', 'milestone')], players), 9_000_000);
});
