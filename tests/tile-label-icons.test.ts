// Run: npx tsx --test tests/tile-label-icons.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelIcon, labelIcons } from '@/lib/tileLabelIcons';

test('a label naming an item gets that item, whatever leads it', () => {
  const whip = labelIcon('Abyssal whip');
  assert.match(whip ?? '', /4151/);
  assert.equal(labelIcon('Start: Abyssal whip'), whip);
  assert.equal(labelIcon('Any abyssal whip'), whip);
});

test('a label naming a boss gets the boss; anything else gets nothing', () => {
  assert.ok(labelIcon('50 Vorkath kills'));
  assert.equal(labelIcon('Any pet'), null);
  assert.equal(labelIcon(''), null);
});

test('a tile with its own picture is left alone', () => {
  assert.deepEqual(Object.keys(labelIcons([
    { id: 1, label: 'Abyssal whip', icon: 'https://example.com/a.png' },
    { id: 2, label: 'Abyssal whip' },
  ])), ['2']);
});
