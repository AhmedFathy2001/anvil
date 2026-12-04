import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  canEditClanBoard,
  canViewClanBoard,
  describeStaffChange,
  parseStaffBoardAction,
  REASON_MAX,
  shortValue,
  staffLockDecision,
  staffSignature,
} from '../src/lib/staffBoardEditRules.ts';
import { isStaffWriteKind, normalTerm, storedTerm, WRITE_TERM_MAX } from '../src/lib/staffAccessRules.ts';

// ── Who ───────────────────────────────────────────────────────────────────────────────────────

test('only staff and root change a clan board; support reads it; nobody else sees it', () => {
  assert.equal(canEditClanBoard('root'), true);
  assert.equal(canEditClanBoard('staff'), true);
  assert.equal(canEditClanBoard('support'), false, 'support is read-only');
  assert.equal(canEditClanBoard('none'), false);
  assert.equal(canEditClanBoard(null), false);
  assert.equal(canEditClanBoard('owner'), false, 'a clan role is not a platform role');
  assert.equal(canViewClanBoard('support'), true);
  assert.equal(canViewClanBoard('none'), false);
});

// ── The finished-event lock ───────────────────────────────────────────────────────────────────

test('a finished event is changed only when staff say they mean to override it', () => {
  assert.equal(staffLockDecision(false, undefined), 'open');
  assert.equal(staffLockDecision(false, true), 'open', 'nothing to override on an open event');
  assert.equal(staffLockDecision(true, undefined), 'blocked');
  assert.equal(staffLockDecision(true, false), 'blocked');
  assert.equal(staffLockDecision(true, 'true'), 'blocked', 'only a real true overrides');
  assert.equal(staffLockDecision(true, 1), 'blocked');
  assert.equal(staffLockDecision(true, true), 'overridden');
});

// ── Input ─────────────────────────────────────────────────────────────────────────────────────

test('set-amount takes a credit id and a whole amount of at least one', () => {
  const ok = parseStaffBoardAction({ action: 'set-amount', submissionId: 7, amount: 3, reason: '  counted   twice ' });
  assert.deepEqual(ok, { ok: true, value: { action: 'set-amount', submissionId: 7, amount: 3, reason: 'counted twice', overrideLock: false } });
  for (const amount of [0, -1, 1.5, '3', null, 2_147_483_648, Number.NaN]) {
    assert.equal(parseStaffBoardAction({ action: 'set-amount', submissionId: 7, amount }).ok, false, `amount ${String(amount)}`);
  }
  for (const submissionId of [0, -3, 2.5, '7', null, undefined]) {
    assert.equal(parseStaffBoardAction({ action: 'set-amount', submissionId, amount: 1 }).ok, false, `id ${String(submissionId)}`);
  }
  const empty = parseStaffBoardAction({ action: 'set-amount', submissionId: 7, amount: 1, reason: '   ' });
  assert.ok(empty.ok && empty.value.action === 'set-amount' && empty.value.reason === null, 'a blank reason is no reason');
});

test('a removal must say why, and the reason is capped', () => {
  assert.equal(parseStaffBoardAction({ action: 'remove', submissionId: 4 }).ok, false);
  assert.equal(parseStaffBoardAction({ action: 'remove', submissionId: 4, reason: '  ' }).ok, false);
  assert.equal(parseStaffBoardAction({ action: 'remove', submissionId: 4, reason: 'no' }).ok, false, 'too short to tell the clan anything');
  const long = parseStaffBoardAction({ action: 'remove', submissionId: 4, reason: 'x'.repeat(1000), overrideLock: true });
  assert.ok(long.ok && long.value.action === 'remove');
  if (long.ok && long.value.action === 'remove') {
    assert.equal(long.value.reason.length, REASON_MAX);
    assert.equal(long.value.overrideLock, true);
  }
});

test('set-done needs a tile, a team and a real boolean', () => {
  assert.deepEqual(parseStaffBoardAction({ action: 'set-done', tileId: 2, teamId: 3, done: false }), {
    ok: true,
    value: { action: 'set-done', tileId: 2, teamId: 3, done: false, reason: null, overrideLock: false },
  });
  assert.equal(parseStaffBoardAction({ action: 'set-done', tileId: 2, teamId: 3, done: 'yes' }).ok, false);
  assert.equal(parseStaffBoardAction({ action: 'set-done', tileId: 2, done: true }).ok, false);
  assert.equal(parseStaffBoardAction({ action: 'set-done', teamId: 3, done: true }).ok, false);
});

test('anything else is refused', () => {
  for (const body of [null, undefined, 'set-amount', [], {}, { action: 'delete-event' }, { action: 'clear-flag', submissionId: 1 }]) {
    assert.equal(parseStaffBoardAction(body).ok, false, JSON.stringify(body));
  }
  // overrideLock is only ever the literal true.
  const v = parseStaffBoardAction({ action: 'set-done', tileId: 1, teamId: 1, done: true, overrideLock: 'true' });
  assert.ok(v.ok && v.value.overrideLock === false);
});

// ── The words in both trails ──────────────────────────────────────────────────────────────────

test('the clan reads who did it, what changed and why', () => {
  assert.equal(staffSignature('Mod Ash'), 'Mod Ash (Anvil staff)');
  assert.equal(staffSignature('  '), 'Anvil staff');
  assert.equal(staffSignature(null), 'Anvil staff');

  assert.equal(
    describeStaffChange({ kind: 'amount', team: 'Red', tile: 'Zulrah uniques', before: 3, after: 1 }, { reason: 'counted twice' }),
    'Red, Zulrah uniques: credit amount 3 → 1. Reason: counted twice',
  );
  assert.equal(
    describeStaffChange({ kind: 'remove', team: 'Red', tile: 'Pet', amount: 1, player: 'Zezima' }, { lockOverridden: true, reason: 'fake' }),
    'Red, Pet: removed a credit of 1 for Zezima (finished event, lock overridden). Reason: fake',
  );
  assert.equal(describeStaffChange({ kind: 'done', team: 'Blue', tile: 'Fire cape', done: false }), 'Blue, Fire cape: marked not done');
  assert.equal(
    describeStaffChange({ kind: 'tile', tile: 'Zulrah', changes: [{ label: 'Required amount', from: 5, to: 3 }, { label: 'Points', from: 1, to: null }] }),
    'Tile Zulrah: Required amount 5 → 3; Points 1 → none',
  );
  assert.equal(shortValue('x'.repeat(100)).length, 40);
  // No middle-dot joins in anything a clan reads.
  assert.ok(!describeStaffChange({ kind: 'tile', tile: 'a', changes: [{ label: 'b', from: 1, to: 2 }, { label: 'c', from: 1, to: 2 }] }).includes(' · '));
});

test('a change is written whole in the staff log; a look is still de-duplicated and normalised', () => {
  assert.equal(isStaffWriteKind('clan_board_edit'), true);
  assert.equal(isStaffWriteKind('clan_board'), false);
  const line = '#12 Summer Bingo: Red, Zulrah: credit amount 3 → 1';
  assert.equal(storedTerm('clan_board_edit', `  ${line}  `), line, 'kept as written, case and all');
  assert.equal(storedTerm('clan_board_edit', 'x'.repeat(2000))?.length, WRITE_TERM_MAX);
  assert.equal(storedTerm('clan_board', '  #12 Summer Bingo '), normalTerm('#12 Summer Bingo'));
  assert.equal(storedTerm('clan_board_edit', '   '), null);
});

// ── Structure: the staff path cannot be reached from a clan's address, and every change is recorded ──

const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

test('the tiles route lets staff in only when the request is not addressed through a clan', () => {
  const route = src('src/app/api/events/[eventId]/tiles/route.ts');
  assert.match(route, /const staff = scoped \? null : await staffBoardEditor\(eId\)/);
  // Staff get the lock gate that asks for an explicit override, never a silent pass.
  assert.match(route, /staffLockGate\(staff\.event, body\.staffLockOverride\)/);
  assert.match(route, /await staffTrail\(ctx, tile, changedFields\)/);
  assert.match(route, /platformStaff: !!ctx\.staff/);
});

test('a staff save that adds or removes combo parts names them in the trail', () => {
  assert.equal(describeStaffChange({ kind: 'parts', tile: 'Raids', added: ['ToA'], removed: [] }), 'Tile Raids: added part ToA');
  assert.equal(describeStaffChange({ kind: 'parts', tile: 'Raids', added: [], removed: ['CoX', 'ToB'] }), 'Tile Raids: removed parts CoX, ToB');
  assert.ok(!describeStaffChange({ kind: 'parts', tile: 'a', added: ['b'], removed: ['c'] }).includes(' · '));
});

test('every combo part delete and add on the tiles route writes the staff trail', () => {
  const route = src('src/app/api/events/[eventId]/tiles/route.ts');
  const combo = route.slice(route.indexOf('async function saveCombo('));
  // Each delete of parts is followed by a parts trail before anything else is written.
  const deletes = [...combo.matchAll(/await db\.delete\(tiles\)/g)].map((m) => m.index!);
  assert.equal(deletes.length, 2);
  for (const at of deletes) assert.match(combo.slice(at, at + 400), /await staffPartsTrail\(ctx, tile, \[\], /);
  // A part created is recorded as it is written.
  const insert = combo.indexOf('await db.insert(tiles)');
  assert.match(combo.slice(insert, insert + 400), /await staffPartsTrail\(ctx, comboRow, \[row\.label\], \[\]\)/);
  // The trail writes only on the staff path.
  assert.match(route, /if \(!ctx\.staff \|\| \(added\.length === 0 && removed\.length === 0\)\) return;/);
});

test('the staff board route asks for the write role live and records every change', () => {
  const route = src('src/app/api/staff/boards/[eventId]/route.ts');
  assert.match(route, /await staffBoardEditor\(/);
  assert.doesNotMatch(route, /requirePlatformApi\('support'\)/);
  assert.equal(route.match(/await recordStaffBoardEdit\(/g)?.length, 3, 'amount, removal, done: each recorded');
  assert.match(route, /deletedByRole: 'platform staff'/);
  const lib = src('src/lib/staffBoardEdit.ts');
  assert.match(lib, /platformActor\(CAN_WRITE\)/);
  assert.match(lib, /isLabClan\(event\.clanId\)/, 'the lab keeps its own controls');
  assert.match(lib, /eventType: 'platform_board_edit'/);
});
