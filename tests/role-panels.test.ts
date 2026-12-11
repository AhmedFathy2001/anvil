// Role panels (lib/rolePanels): what a click adds and removes, the custom_id round trip, and input
// that can't be trusted.
//
// Run: npx tsx --test tests/role-panels.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buttonId,
  clickReply,
  MAX_ITEMS,
  menuId,
  panelMessage,
  parsePanel,
  parsePanelCustomId,
  parseRolePanels,
  planClick,
  type RolePanel,
} from '../src/lib/rolePanels.ts';

const many = parsePanel({
  id: 'pings',
  title: 'Pick your pings',
  items: [
    { id: 'ev', label: 'Events', roleId: '100001' },
    { id: 'sotw', label: 'SOTW', roleId: '100002' },
    { id: 'mass', label: 'Mass trips', roleId: '100003', membersOnly: true },
  ],
}) as RolePanel;
const one: RolePanel = { ...many, id: 'region', pick: 'one' };
const all = new Set(['ev', 'sotw', 'mass']);
const guest = new Set(['ev', 'sotw']);

test('a button toggles its role', () => {
  assert.deepEqual(planClick(many, { itemId: 'ev' }, [], all), { add: ['100001'], remove: [] });
  assert.deepEqual(planClick(many, { itemId: 'ev' }, ['100001'], all), { add: [], remove: ['100001'] });
});

test('pick one swaps the panel’s other roles out', () => {
  assert.deepEqual(planClick(one, { itemId: 'sotw' }, ['100001', '999'], all), { add: ['100002'], remove: ['100001'] });
  // Clicking the one you hold drops it.
  assert.deepEqual(planClick(one, { itemId: 'sotw' }, ['100002'], all), { add: [], remove: ['100002'] });
});

test('a guest cannot take a members-only role, but can drop one they hold', () => {
  assert.deepEqual(planClick(many, { itemId: 'mass' }, [], guest), { add: [], remove: [] });
  assert.deepEqual(planClick(many, { itemId: 'mass' }, ['100003'], guest), { add: [], remove: ['100003'] });
});

test('a dropdown holds exactly what was picked, among the panel’s roles only', () => {
  const menu = { ...many, style: 'menu' as const };
  assert.deepEqual(planClick(menu, { itemId: null, values: ['sotw'] }, ['100001', '555'], all), { add: ['100002'], remove: ['100001'] });
  assert.deepEqual(planClick(menu, { itemId: null, values: [] }, ['100001', '100002'], all), { add: [], remove: ['100001', '100002'] });
  // Unknown values are ignored; pick-one keeps only the first.
  assert.deepEqual(planClick({ ...menu, pick: 'one' }, { itemId: null, values: ['ev', 'sotw', 'zzz'] }, [], all), { add: ['100001'], remove: [] });
});

test('an unknown item changes nothing', () => {
  assert.deepEqual(planClick(many, { itemId: 'gone' }, ['100001'], all), { add: [], remove: [] });
});

test('custom_id round trip', () => {
  assert.deepEqual(parsePanelCustomId(buttonId('pings', 'ev')), { panelId: 'pings', itemId: 'ev' });
  assert.deepEqual(parsePanelCustomId(menuId('pings')), { panelId: 'pings', itemId: null });
  assert.equal(parsePanelCustomId('cx:something'), null);
  assert.equal(parsePanelCustomId('rp:BAD!:x'), null);
});

test('parsing drops bad items, duplicate roles, and caps the count', () => {
  const p = parsePanel({
    title: '  Region  ',
    style: 'nonsense',
    items: [
      { label: 'Europe', roleId: '200001' },
      { label: '', roleId: '200002' },
      { label: 'No role', roleId: 'abc' },
      { label: 'Europe again', roleId: '200001' },
    ],
  });
  assert.ok(p);
  assert.equal(p.title, 'Region');
  assert.equal(p.style, 'buttons');
  assert.deepEqual(p.items.map((i) => i.label), ['Europe']);
  const big = parsePanel({ title: 'x', items: Array.from({ length: 40 }, (_, i) => ({ label: `r${i}`, roleId: String(300000 + i) })) });
  assert.equal(big?.items.length, MAX_ITEMS);
  assert.equal(parsePanel({ title: '   ' }), null);
});

test('saved panels never share an id', () => {
  const panels = parseRolePanels(JSON.stringify([{ id: 'a', title: 'One' }, { id: 'a', title: 'Two' }]));
  assert.equal(panels.length, 2);
  assert.notEqual(panels[0].id, panels[1].id);
  assert.deepEqual(parseRolePanels('not json'), []);
});

test('the message: rows of five buttons, or one dropdown', () => {
  const big = parsePanel({ title: 't', items: Array.from({ length: 7 }, (_, i) => ({ id: `i${i}`, label: `r${i}`, roleId: String(400000 + i) })) }) as RolePanel;
  const msg = panelMessage(big);
  assert.equal(msg.components.length, 2);
  const menu = panelMessage({ ...big, style: 'menu', pick: 'one' });
  const select = (menu.components[0] as { components: { max_values: number; options: unknown[] }[] }).components[0];
  assert.equal(select.max_values, 1);
  assert.equal(select.options.length, 7);
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
});

test('the reply says what changed and what they hold', () => {
  const text = clickReply(many, { add: ['100002'], remove: [] }, ['100001'], []);
  assert.match(text, /Added <@&100002>/);
  assert.match(text, /you have: <@&100001>, <@&100002>/);
  assert.match(clickReply(many, { add: [], remove: [] }, [], ['Mass trips']), /Mass trips is for clan members/);
});
