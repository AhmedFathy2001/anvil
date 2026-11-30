// /events' pure half (lib/discordEventsPick): keys, custom_ids, the menu and buttons, the words.
//
// Run: npx tsx --test tests/discord-events.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BOARD_VIEWS,
  PICK_ID,
  defaultView,
  endsInWords,
  eventKey,
  orderActive,
  parseEventKey,
  parseEventsComponent,
  pickRow,
  shareEventId,
  suggestActive,
  viewId,
  viewRows,
  type ActiveItem,
} from '../src/lib/discordEventsPick.ts';
import { parseCommandsOff, storeCommandsOff } from '../src/lib/discordCommandToggles.ts';

const item = (kind: 'e' | 'w', id: number, label: string, detail = ''): ActiveItem => ({ key: eventKey(kind, id), kind, id, label, detail });

test('keys round-trip, and nothing else parses as one', () => {
  assert.deepEqual(parseEventKey(eventKey('w', 12)), { kind: 'w', id: 12 });
  assert.deepEqual(parseEventKey(' e:34 '), { kind: 'e', id: 34 });
  for (const bad of ['', 'x:1', 'e:', 'e:0', 'e:-3', 'e:1:2', 'SOTW: Woodcutting', null, undefined]) {
    assert.equal(parseEventKey(bad), null, String(bad));
  }
});

test('view and share ids round-trip; a view the kind does not have is refused', () => {
  assert.deepEqual(parseEventsComponent(PICK_ID), { action: 'pick' });
  assert.deepEqual(parseEventsComponent(viewId('e:34', 'rules')), { action: 'view', kind: 'e', id: 34, key: 'e:34', view: 'rules' });
  assert.deepEqual(parseEventsComponent(shareEventId('w:12', 'standings')), { action: 'share', kind: 'w', id: 12, key: 'w:12', view: 'standings' });
  // A weekly has no board; a board has no 'standings' view; unknown prefixes aren't ours.
  assert.equal(parseEventsComponent(viewId('w:12', 'board')), null);
  assert.equal(parseEventsComponent(viewId('e:34', 'standings')), null);
  assert.equal(parseEventsComponent('share:board'), null);
  assert.equal(parseEventsComponent('ev:x:e:1:board'), null);
  for (const v of BOARD_VIEWS) assert.ok(viewId('e:9999999999', v).length <= 100);
  assert.equal(defaultView('e'), 'leaderboard');
  assert.equal(defaultView('w'), 'standings');
});

test('the menu: only when there is a choice, at most 25, the open one chosen, text clamped', () => {
  assert.equal(pickRow([item('e', 1, 'Bingo: A')], 'Pick'), null);
  const many = Array.from({ length: 30 }, (_, i) => item('w', i + 1, `SOTW: ${'x'.repeat(120)}`, 'ends in 2 days'));
  const row = pickRow(many, 'Pick an event', 'w:3')!;
  const select = row.components[0];
  assert.equal(select.type, 3);
  assert.equal(select.custom_id, PICK_ID);
  assert.equal(select.options.length, 25);
  assert.ok(select.options.every((o) => o.label.length <= 100));
  assert.deepEqual(select.options.filter((o) => 'default' in o).map((o) => o.value), ['w:3']);
});

test('a board card has every view as a button, the open one highlighted, five to a row', () => {
  const rows = viewRows('e:7', 'rules', { leaderboard: 'Standings', board: 'Board', me: 'Me', rules: 'Rules', next: 'Next', apply: 'Join' });
  assert.deepEqual(rows.map((r) => r.components.length), [5, 1]);
  const buttons = rows.flatMap((r) => r.components);
  assert.deepEqual(buttons.map((b) => b.label), ['Standings', 'Board', 'Me', 'Rules', 'Next', 'Join']);
  assert.deepEqual(buttons.filter((b) => b.style === 1).map((b) => b.custom_id), [viewId('e:7', 'rules')]);
});

test('menu words: rounded down, plain, never a separator dot', () => {
  const now = Date.UTC(2026, 10, 30, 12);
  assert.equal(endsInWords(now + 2.5 * 86_400_000, now), 'ends in 2 days');
  assert.equal(endsInWords(now + 47 * 3_600_000, now), 'ends in 1 day');
  assert.equal(endsInWords(now + 5.5 * 3_600_000, now), 'ends in 5 hours');
  assert.equal(endsInWords(now + 20 * 60_000, now), 'ends within the hour');
  assert.equal(endsInWords(now - 1, now), 'ending now');
  assert.equal(endsInWords(null, now), '');
  const s = suggestActive([item('e', 1, 'Bingo: Winter', '6 teams, ends in 2 days')], '');
  assert.equal(s[0].name, 'Bingo: Winter, 6 teams, ends in 2 days');
  assert.ok(!s[0].name.includes(' · '));
});

test('type-ahead matches the label and hands back the key', () => {
  const items = [item('e', 1, 'Bingo: Winter Board'), item('w', 2, 'SOTW: Woodcutting'), item('w', 3, 'BOTW: Vorkath')];
  assert.deepEqual(suggestActive(items, 'wood').map((c) => c.value), ['w:2']);
  assert.deepEqual(suggestActive(items, 'W').map((c) => c.value), ['e:1', 'w:2', 'w:3']);
  assert.equal(suggestActive(Array.from({ length: 40 }, (_, i) => item('w', i + 1, `Hunt ${i}`)), '').length, 25);
});

test('boards first, then weeklies ending soonest', () => {
  const order = orderActive(
    [item('e', 9, 'Bingo: B')],
    [
      { ...item('w', 1, 'SOTW: late'), endMs: 3000 },
      { ...item('w', 2, 'BOTW: soon'), endMs: 1000 },
      { ...item('w', 3, 'Hunt: open'), endMs: null },
    ],
  );
  assert.deepEqual(order.map((i) => i.key), ['e:9', 'w:2', 'w:1', 'w:3']);
  assert.ok(order.every((i) => !('endMs' in i)));
});

test('a clan that switched off /bingo, /sotw and /botw starts with /events off, and can turn it on', () => {
  assert.ok(parseCommandsOff(JSON.stringify(['bingo', 'sotw', 'botw'])).has('events'));
  assert.ok(!parseCommandsOff(JSON.stringify(['bingo', 'sotw'])).has('events'));
  // Turned on despite the other three: remembered.
  const on = new Set(['bingo', 'sotw', 'botw']);
  const stored = storeCommandsOff(on);
  assert.ok(stored.includes('+events'));
  assert.ok(!parseCommandsOff(stored).has('events'));
  assert.ok(!parseCommandsOff(stored).has('+events'));
  // Off again: no marker, off.
  const off = new Set(['bingo', 'sotw', 'botw', 'events']);
  assert.ok(parseCommandsOff(storeCommandsOff(off)).has('events'));
  assert.ok(!storeCommandsOff(off).includes('+events'));
});
