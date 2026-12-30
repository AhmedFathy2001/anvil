// What "Can change event settings" covers (lib/eventSettingsAccess), which pages it opens
// (lib/adminAccess) and what its Settings page lists (lib/eventSettingsTabs). No database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { redirectFor, type AdminAccess } from '../src/lib/adminAccess.ts';
import { settingsChangeFor, type SettingsTarget } from '../src/lib/eventSettingsAccess.ts';
import { holderTabsFor, searchSettings, type SettingsKind } from '../src/lib/eventSettingsTabs.ts';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const before: SettingsTarget = { startDate: '2027-02-01T12:00:00.000Z', endDate: '2027-02-08T12:00:00.000Z', forceEndedAt: null, rules: null };
const running = { ...before, startDate: '2027-01-05T12:00:00.000Z', endDate: '2027-01-20T12:00:00.000Z' };
const over = { ...before, startDate: '2027-01-01T12:00:00.000Z', endDate: '2027-01-08T12:00:00.000Z' };
const ok = (body: unknown, event = before) => settingsChangeFor(body, event, NOW).ok;

test('the look, dates, sign-ups, teams, rules and reveal are theirs', () => {
  for (const body of [
    { name: 'New name' },
    { iconUrl: null, bannerUrl: '/x.png', bannerPosition: 40 },
    { startDate: '2027-02-02T12:00:00.000Z', endDate: null },
    { signupsEnabled: true, signupsAutoApprove: false, signupOpensAt: null, signupDeadline: null, captainSelectionDeadline: null },
    { teamPlacement: 'auto', teamCount: 4 },
    { teamPlacement: 'pick', teamCap: null, rules: { teamChoice: true } },
    { maxAccountsPerPerson: 2, accountSlotMode: 'per-person' },
    { tilesRevealed: true },
    { rules: { standings: { visibility: 'at-end' }, tierBonus: { easy: 5 }, raceBank: true } },
  ]) assert.ok(ok(body), JSON.stringify(body));
});

test('money, co-hosts, the type, and starting or ending it stay with an admin', () => {
  for (const body of [
    { signupFee: 0 }, { guestSignupFee: 1 }, { addedPrizePool: 1 }, { paymentDeadline: null }, { feeMode: 'per-account' },
    { placementSplitPct: '[100]' }, { cashPolicy: 'host-holds' }, { visibility: 'public' }, { teamFormation: 'per_clan' },
    { ownerUserId: 1 }, { somethingNew: 1 },
    { action: 'force-end' }, { action: 'start' }, { action: 'change-type', format: 'tilerace' }, { action: 'unlock-editing' },
    { startDate: '2027-01-10T11:00:00.000Z' }, { endDate: '2027-01-10T11:00:00.000Z' },
    { rules: { monthlyAward: { announce: true, roleId: '1' } } }, { rules: { mission: {} } }, { rules: { challenge: 'bounty' } },
    { rules: { battleship: { fleet: [3] } } }, { rules: { unheardOf: 1 } }, { rules: 'x' }, { rules: null }, null, [],
  ]) assert.equal(ok(body), false, JSON.stringify(body));
  // Saying "start it anyway" does nothing for them.
  const forced = settingsChangeFor({ name: 'x', force: true }, before, NOW);
  assert.deepEqual(forced, { ok: true, body: { name: 'x' } });
});

test('a date is saved as the instant that was checked, and one that cannot be read is refused', () => {
  for (const key of ['startDate', 'endDate', 'tilesRevealAt', 'signupOpensAt', 'signupDeadline', 'captainSelectionDeadline']) {
    for (const bad of ['Tue, 05 Jan 2027 12:00:00 GMT', 'soon', '+010000-01-01T00:00:00Z', '-000001-01-01T00:00:00Z', '', 0, 1767960000000, true, ['2027-01-05'], {}]) {
      assert.equal(ok({ [key]: bad }), false, `${key} ${JSON.stringify(bad)}`);
    }
  }
  assert.deepEqual(settingsChangeFor({ startDate: '2027-02-02T14:00:00+02:00' }, before, NOW), { ok: true, body: { startDate: '2027-02-02T12:00:00.000Z' } });
  // Loosely written but readable: judged, then saved, as an exact time.
  assert.deepEqual(settingsChangeFor({ signupOpensAt: 'Jan 5 2027' }, before, NOW), { ok: true, body: { signupOpensAt: '2027-01-05T00:00:00.000Z' } });
  for (const past of ['2027-01-10T13:30:00+02:00', 'Jan 5 2027', '1/5/2027']) for (const key of ['startDate', 'endDate']) assert.equal(ok({ [key]: past }), false, `${key} ${past}`);
});

test('a running event keeps its start and its tiles showing; the end can still move', () => {
  assert.equal(ok({ startDate: '2027-01-12T12:00:00.000Z' }, running), false);
  assert.equal(ok({ startDate: null }, running), false);
  assert.equal(ok({ tilesRevealed: false }, running), false);
  assert.equal(ok({ rules: { raceBank: true } }, running), false);
  // The dates form sends both: the start as it was is not a change.
  const moved = settingsChangeFor({ startDate: running.startDate, endDate: '2027-01-25T12:00:00.000Z' }, running, NOW);
  assert.deepEqual(moved, { ok: true, body: { endDate: '2027-01-25T12:00:00.000Z' } });
});

test('a finished event only takes a new look', () => {
  for (const event of [over, { ...running, forceEndedAt: '2027-01-09T12:00:00.000Z' }]) {
    assert.ok(ok({ name: 'x' }, event));
    for (const body of [{ endDate: '2027-03-01T12:00:00.000Z' }, { endDate: null }, { teamCount: 3 }, { rules: { firstBonus: null } }]) assert.equal(ok(body, event), false);
  }
});

test('a game mode’s rules are theirs; turning one on or off is not', () => {
  const ship = { ...before, rules: JSON.stringify({ battleship: { fleet: [3, 2] } }) };
  assert.ok(ok({ rules: { battleship: { fleet: [4, 2] } } }, ship));
  assert.equal(ok({ rules: { battleship: null } }, ship), false);
  assert.equal(ok({ rules: { territory: {} } }, ship), false);
});

const base: AdminAccess = { role: 'member', canEditTiles: false, editorScope: 'all', canEditGuides: false, treasurerScope: 'all' };

test('it opens the events list and an event’s Settings, and no other page', () => {
  for (const settingsScope of ['all', 'assigned']) {
    const who = { ...base, settingsScope };
    assert.equal(redirectFor('/admin/events', who), null);
    assert.equal(redirectFor('/admin/events/12/settings', who), null);
    assert.equal(redirectFor('/admin/events/12', who), '/admin/events/12/settings');
    for (const sub of ['tiles', 'signups', 'payouts', 'players', 'discord']) assert.equal(redirectFor(`/admin/events/12/${sub}`, who), '/admin/events/12/settings', sub);
    for (const p of ['/admin/dashboard', '/admin/people/staff', '/admin/events/new', '/admin/coffer', '/admin/weekly']) assert.equal(redirectFor(p, who), '/admin/events', p);
  }
  assert.equal(redirectFor('/admin/events/12/settings', { ...base, settingsScope: 'none' }), '/');
});

test('beside tiles both open; a moderator keeps their own pages', () => {
  const both = { ...base, canEditTiles: true, settingsScope: 'all' };
  assert.equal(redirectFor('/admin/events/12/tiles', both), null);
  assert.equal(redirectFor('/admin/events/12/settings', both), null);
  const tilesOnly = { ...base, canEditTiles: true, settingsScope: 'none' };
  assert.equal(redirectFor('/admin/events/12/settings', tilesOnly), '/admin/events/12/tiles');
  const mod = { ...base, role: 'moderator', settingsScope: 'all' };
  assert.equal(redirectFor('/admin/dashboard', mod), null);
  assert.equal(redirectFor('/admin/events/12/settings', mod), null);
  assert.equal(redirectFor('/admin/events/12/payouts', mod), '/admin/events/12/settings');
});

test('their Settings lists only what they can change, all on that page', () => {
  const clan: SettingsKind = { creator: false, streams: true, mode: 'battleship' };
  assert.deepEqual(holderTabsFor(clan).map((t) => t.key), ['event', 'mode', 'board', 'signups', 'joining', 'rules', 'chat']);
  const find = (q: string) => searchSettings(q, 7, clan, 50, true);
  for (const q of ['fee', 'prizes', 'co-host', 'delete', 'treasurer', 'gear', 'house rules', 'payouts', 'overlay']) {
    for (const h of find(q)) assert.ok(!['fee', 'prizes', 'cohosts', 'delete', 'staff', 'gear-prices', 'overlay'].includes(h.id), `${q}: ${h.id}`);
  }
  assert.equal(find('reveal')[0]?.href, '/admin/events/7/settings#reveal');
  for (const q of ['reveal', 'dates', 'rules', 'chat', 'teams']) for (const h of find(q)) assert.match(h.href, /^\/admin\/events\/7\/settings#/);
});
