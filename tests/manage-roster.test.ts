import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  altsOf,
  anySeen,
  batches,
  bulkActions,
  bulkResultText,
  filterInactive,
  filterRoster,
  mergeBulk,
  nextSort,
  onAnvil,
  pageButtons,
  pluginUse,
  rosterNote,
  rowActions,
  sortRoster,
  type RosterFilters,
  type RosterMember,
  type RosterSort,
} from '../src/lib/manageRoster.ts';
import { memberActivity } from '../src/lib/rosterActivity.ts';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
let nextId = 1;
const row = (rsn: string, p: Partial<RosterMember> = {}): RosterMember => ({
  id: nextId++,
  rsn,
  discordId: null,
  rank: null,
  isGuest: 0,
  source: 'roster',
  joinedAt: ago(100),
  leftAt: null,
  liveStatsAt: null,
  notes: null,
  userId: null,
  isPrimary: 0,
  provisional: 0,
  pendingRole: null,
  playerId: null,
  ...p,
});
const ALL: RosterFilters = { view: 'all', guestSub: 'all', search: '', rank: 'any', role: 'any', use: 'any' };
const names = (rows: RosterMember[]) => rows.map((r) => r.rsn);
const list = (rows: RosterMember[], f: Partial<RosterFilters>) => names(filterRoster(rows, { ...ALL, ...f }, altsOf(rows), NOW));

// ── Alts ────────────────────────────────────────────────────────────────────────────────────────

test('every character but the main is an alt of it, member or guest', () => {
  const main = row('Main', { playerId: 7, isPrimary: 1, joinedAt: ago(5) });
  const alt = row('Alt', { playerId: 7, joinedAt: ago(90) });
  const guest = row('Guest alt', { playerId: 7, isGuest: 1 });
  const alts = altsOf([alt, main, guest, row('Stranger'), row('Stranger 2'), row('Alone', { playerId: 9 })]);
  assert.deepEqual([...alts], [[alt.id, 'Main'], [guest.id, 'Main']]);
});

test('with the picked main elsewhere, the first member character here stands for it', () => {
  const guest = row('Old guest', { playerId: 7, isGuest: 1, joinedAt: ago(300) });
  const late = row('Late', { playerId: 7, joinedAt: ago(10) });
  const early = row('Early', { playerId: 7, joinedAt: ago(200) });
  assert.deepEqual([...altsOf([guest, late, early]).values()], ['Early', 'Early']);
});

test('a character that left is never the main of one still here', () => {
  const gone = row('Gone main', { playerId: 7, isPrimary: 1, leftAt: ago(1) });
  const here = row('Here', { playerId: 7 });
  assert.deepEqual([...altsOf([gone, here])], [[gone.id, 'Here']]);
  assert.equal(altsOf([gone, row('Also gone', { playerId: 7, leftAt: ago(1) })]).size, 0);
});

// ── Filters ─────────────────────────────────────────────────────────────────────────────────────

const people = [
  row('Owner', { userId: 1, playerId: 1, isPrimary: 1, userRole: 'owner', rank: 'Owner', liveStatsAt: ago(1) }),
  row('Second', { userId: 1, playerId: 1, userRole: 'owner' }),
  row('Plain', { userId: 2, playerId: 2, userRole: 'member', rank: 'Captain', statsChangedAt: ago(40) }),
  row('Queued', { pendingRole: 'admin', rank: 'captain ' }),
  row('Visitor', { isGuest: 1, userId: 3, playerId: 3, userRole: 'member' }),
  row('Visitor alt', { isGuest: 1, userId: 2, playerId: 2, memberAlt: true, userRole: 'member' }),
  row('Waiting', { isGuest: 1, userId: 4, playerId: 4, path: 'manual' }),
  row('Gone', { leftAt: ago(3) }),
];

test('the views: members, guests, alts, no account, awaiting vouch, left, all', () => {
  assert.deepEqual(list(people, { view: 'active' }), ['Owner', 'Second', 'Plain', 'Queued']);
  assert.deepEqual(list(people, { view: 'guests' }), ['Visitor', 'Visitor alt', 'Waiting']);
  assert.deepEqual(list(people, { view: 'alts' }), ['Second', 'Visitor alt']);
  assert.deepEqual(list(people, { view: 'unlinked' }), ['Queued']);
  assert.deepEqual(list(people, { view: 'vouch' }), ['Waiting']);
  assert.deepEqual(list(people, { view: 'left' }), ['Gone']);
  assert.equal(list(people, {}).length, people.length);
});

test('guests narrow by account and by alt, and only inside Guests', () => {
  assert.deepEqual(list(people, { view: 'guests', guestSub: 'alt' }), ['Visitor alt']);
  assert.deepEqual(list(people, { view: 'guests', guestSub: 'notalt' }), ['Visitor', 'Waiting']);
  assert.deepEqual(list(people, { view: 'guests', guestSub: 'noaccount' }), []);
  assert.equal(list(people, { view: 'active', guestSub: 'alt' }).length, 4);
});

test('search reads the name, the rank and the main an alt belongs to', () => {
  assert.deepEqual(list(people, { search: ' CAPT ' }), ['Plain', 'Queued']);
  assert.deepEqual(list(people, { search: 'owner' }), ['Owner', 'Second']);
});

test('rank ignores case and spaces, and finds those without one', () => {
  assert.deepEqual(list(people, { rank: 'captain' }), ['Plain', 'Queued']);
  assert.deepEqual(list(people, { view: 'active', rank: 'none' }), ['Second']);
});

test('role matches the one held or the one saved, and the owner is staff', () => {
  assert.deepEqual(list(people, { role: 'staff' }), ['Owner', 'Second', 'Queued']);
  assert.deepEqual(list(people, { role: 'admin' }), ['Queued']);
  assert.deepEqual(list(people, { view: 'active', role: 'member' }), ['Plain']);
  assert.deepEqual(list(people, { role: 'none' }), ['Queued', 'Gone']);
});

test('plugin use over the last 14 days', () => {
  assert.equal(pluginUse(row('a', { liveStatsAt: ago(1) }), NOW), 'plugin');
  assert.equal(pluginUse(row('a', { liveStatsAt: ago(1), unseenPlayAt: ago(2) }), NOW), 'both');
  assert.equal(pluginUse(row('a', { statsChangedAt: ago(2) }), NOW), 'without');
  assert.equal(pluginUse(row('a', { liveStatsAt: ago(60), unseenPlayAt: ago(2) }), NOW), 'stopped');
  assert.equal(pluginUse(row('a', { liveStatsAt: ago(60) }), NOW), null);
  assert.deepEqual(list(people, { use: 'plugin' }), ['Owner']);
  assert.ok(!list(people, { use: 'none' }).includes('Owner'));
});

test('a last played filter lists members only; anyone keeps everybody', () => {
  const act = memberActivity(people);
  assert.deepEqual(names(filterInactive(people, '30', act, NOW)), ['Plain']);
  assert.deepEqual(names(filterInactive(people, 'never', act, NOW)), ['Queued']);
  assert.equal(filterInactive(people, 'any', act, NOW).length, people.length);
});

// ── Sorting ─────────────────────────────────────────────────────────────────────────────────────

const sorted = (rows: RosterMember[], s: RosterSort, order: string[] = []) => names(sortRoster(rows, s, memberActivity(rows), order));

test('rank sorts by seniority, unknown titles under known ones, no rank last both ways', () => {
  const rows = [row('None'), row('Rec', { rank: 'Recruit' }), row('Odd', { rank: 'Bard' }), row('Cap', { rank: 'Captain' })];
  assert.deepEqual(sorted(rows, { key: 'rank', dir: 1 }, ['captain', 'recruit']), ['Cap', 'Rec', 'Odd', 'None']);
  assert.deepEqual(sorted(rows, { key: 'rank', dir: -1 }, ['captain', 'recruit']), ['Odd', 'Rec', 'Cap', 'None']);
});

test('longest ago first puts never seen on top; a tie goes by name', () => {
  const rows = [row('New', { liveStatsAt: ago(1) }), row('Zed'), row('Old', { liveStatsAt: ago(50) }), row('Abe')];
  assert.deepEqual(sorted(rows, { key: 'played', dir: 1 }), ['Abe', 'Zed', 'Old', 'New']);
  assert.deepEqual(sorted(rows, { key: 'plugin', dir: -1 }), ['New', 'Old', 'Abe', 'Zed']);
});

test('joined uses the earlier of the in-game date and the first time seen', () => {
  const rows = [row('A', { joinedAt: ago(10), ingameJoinedOn: '2020-01-01' }), row('B', { joinedAt: ago(50) }), row('C', { joinedAt: ago(2) })];
  assert.deepEqual(sorted(rows, { key: 'joined', dir: -1 }), ['C', 'B', 'A']);
});

test('sorting leaves the list it was given alone', () => {
  const rows = [row('B'), row('A')];
  sorted(rows, { key: 'rsn', dir: 1 });
  assert.deepEqual(names(rows), ['B', 'A']);
});

test('a column head: its usual way, then the other, then back to by name', () => {
  let s: RosterSort | null = nextSort(null, 'joined');
  assert.deepEqual(s, { key: 'joined', dir: -1 });
  s = nextSort(s, 'joined');
  assert.deepEqual(s, { key: 'joined', dir: 1 });
  assert.equal(nextSort(s, 'joined'), null);
  // By name is where it starts, so its first click turns it round.
  assert.deepEqual(nextSort(null, 'rsn'), { key: 'rsn', dir: -1 });
});

// ── What each role may do ───────────────────────────────────────────────────────────────────────

test('a moderator keeps roster work: no roles, no bans', () => {
  assert.deepEqual(rowActions(row('a'), false), ['rename', 'demote', 'remove', 'report-merge', 'report-other']);
  assert.deepEqual(rowActions(row('a', { userId: 5, isGuest: 1 }), false), ['promote', 'remove', 'report-owner', 'report-rename', 'report-merge', 'report-other']);
});

test('an admin also sets roles, and bans a character with a login behind it', () => {
  assert.deepEqual(rowActions(row('a'), true), ['rename', 'role', 'demote', 'remove', 'report-merge', 'report-other']);
  assert.ok(rowActions(row('a', { userId: 5 }), true).includes('ban'));
  const banned = rowActions(row('a', { userId: 5, userBanned: true }), true);
  assert.ok(banned.includes('unban') && !banned.includes('ban'));
});

test('someone who left can be re-added, and unbanned by an admin only', () => {
  const m = row('a', { leftAt: ago(1), userId: 5, userBanned: true });
  assert.deepEqual(rowActions(m, false), ['rejoin']);
  assert.deepEqual(rowActions(m, true), ['rejoin', 'unban']);
});

test('bulk: a moderator gets only what the route lets a moderator do', () => {
  const rows = [row('a', { playerId: 1 }), row('b', { isGuest: 1 }), row('c', { leftAt: ago(1), userBanned: true, playerId: 2 })];
  assert.deepEqual(bulkActions(rows, false), ['remove', 'rejoin']);
  assert.deepEqual(bulkActions(rows, true), ['demote', 'promote', 'remove', 'ban', 'set-role', 'rejoin', 'unban']);
});

test('bulk: an action that would change none of the ticked rows is not offered', () => {
  assert.deepEqual(bulkActions([row('a')], true), ['demote', 'remove', 'set-role']);
  assert.deepEqual(bulkActions([row('a', { leftAt: ago(1) })], false), ['rejoin']);
  assert.deepEqual(bulkActions([], true), []);
});

// ── Bulk results ────────────────────────────────────────────────────────────────────────────────

test('batches never pass the limit and lose nobody', () => {
  const parts = batches(Array.from({ length: 1201 }, (_, i) => i), 500);
  assert.deepEqual(parts.map((p) => p.length), [500, 500, 201]);
  assert.equal(new Set(parts.flat()).size, 1201);
});

test('a batch that fails whole is reported row by row beside the ones that went through', () => {
  const a = [{ id: 1, rsn: 'A' }, { id: 2, rsn: 'B' }];
  const b = [{ id: 3, rsn: 'C' }];
  const r = mergeBulk([
    { rows: a, answer: { applied: 1, skipped: [{ id: 2, rsn: 'B', reason: 'clan owner' }] } },
    { rows: b, answer: 'the request failed' },
  ]);
  assert.deepEqual(r, { applied: 1, appliedNow: 0, skipped: [{ id: 2, rsn: 'B', reason: 'clan owner' }, { id: 3, rsn: 'C', reason: 'the request failed' }] });
  assert.equal(bulkResultText('ban', r, 3), '1 banned from this clan. 2 of 3 were not changed:');
});

test('the result in words', () => {
  const none = { applied: 0, appliedNow: 0, skipped: [{ id: 1, rsn: 'A', reason: 'x' }] };
  assert.equal(bulkResultText('ban', none, 1), 'Nothing was changed:');
  assert.equal(bulkResultText('demote', { applied: 1, appliedNow: 0, skipped: [] }, 1), '1 made a guest.');
  assert.equal(bulkResultText('remove', { applied: 2, appliedNow: 0, skipped: [] }, 3), '2 removed from the roster. 1 is no longer on this list.');
  assert.match(bulkResultText('set-role', { applied: 3, appliedNow: 1, skipped: [] }, 3, 'moderator'), /^1 got the role now\. 2 will get it/);
  assert.equal(bulkResultText('set-role', { applied: 3, appliedNow: 0, skipped: [] }, 3), 'Saved role cleared for 3.');
});

// ── The line above, the column and the pages ────────────────────────────────────────────────────

test('the line above says what is true of nearly everyone', () => {
  const quiet = [row('a'), row('b', { userId: 1 })];
  assert.deepEqual(rosterNote(quiet, 'active', memberActivity(quiet), NOW), [
    '1 of 2 has an Anvil account.',
    'Nobody has been seen playing yet, so there is no last played column.',
    'All of them came from the clan sync.',
  ]);
  assert.equal(anySeen(quiet, memberActivity(quiet)), false);

  const mixed = [row('a', { liveStatsAt: ago(1), userId: 1 }), row('b', { statsChangedAt: ago(9), userId: 2 }), row('c', { source: 'admin', userId: 3 })];
  assert.deepEqual(rosterNote(mixed, 'active', memberActivity(mixed), NOW), [
    'Everyone here has an Anvil account.',
    '1 has not played for 7 days or more.',
    '1 has never been seen playing: last played is blank.',
    'They came from the clan sync unless the row says otherwise.',
  ]);
  assert.equal(anySeen(mixed, memberActivity(mixed)), true);
  assert.deepEqual(rosterNote([], 'active', new Map(), NOW), []);
});

test('on Anvil: no account, an account, or one with the plugin', () => {
  assert.equal(onAnvil({ userId: null, liveStatsAt: ago(1) }), 'none');
  assert.equal(onAnvil({ userId: 1, liveStatsAt: null, path: 'xp' }), 'account');
  assert.equal(onAnvil({ userId: 1, liveStatsAt: null, path: 'plugin' }), 'plugin');
  assert.equal(onAnvil({ userId: 1, liveStatsAt: ago(1) }), 'plugin');
});

test('page buttons keep the ends and the neighbours', () => {
  assert.deepEqual(pageButtons(1, 3), [1, 2, 3]);
  assert.deepEqual(pageButtons(1, 20), [1, 2, 0, 20]);
  assert.deepEqual(pageButtons(10, 20), [1, 0, 9, 10, 11, 0, 20]);
});
