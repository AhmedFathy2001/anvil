import { test } from 'node:test';
import assert from 'node:assert/strict';

import { captionParts, clipAgo } from '../src/lib/clipCaptionParts';

test('a drop line splits into kind, kicker, item and coins, without the name', () => {
  const p = captionParts('✨ Lcl Member received a drop: Twisted bow (1,402,887,221 coins)', 'Lcl Member');
  assert.deepEqual([p.kind, p.kicker, p.title, p.coins], ['Drop', 'Received a drop', 'Twisted bow', 1402887221]);
});

test('a line without a colon is the title', () => {
  const p = captionParts('📈 Lcl Member reached 99 Ranged', 'Lcl Member');
  assert.deepEqual([p.kind, p.kicker, p.title, p.coins], ['Level', null, 'Reached 99 Ranged', null]);
});

test('someone else named in the line is kept', () => {
  assert.equal(captionParts('🪦 Zezima died', 'Lcl Member').title, 'Zezima died');
});

test('ago reads in plain words', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(clipAgo('2026-12-08T09:00:00Z', now), '3 hours ago');
  assert.equal(clipAgo('2026-12-07T10:00:00Z', now), 'yesterday');
  assert.equal(clipAgo('2026-11-01T10:00:00Z', now), '1 Nov');
  assert.equal(clipAgo('2025-11-01T10:00:00Z', now), '1 Nov 2025');
});
