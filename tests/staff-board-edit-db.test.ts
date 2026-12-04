// The shared board corrections platform staff make from /staff/boards (and clan admins make through
// their own routes): a credit's amount (lib/submissionAmount), a done/not-done toggle
// (lib/completionToggle). Ids are checked against the event; the amount leaves a note; the tile's
// completion follows the corrected count.
// Run: npx tsx --test tests/staff-board-edit-db.test.ts (needs the test Postgres, see helpers/testDb).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('staff-board-edit');
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];

before(async () => {
  await resetDatabase(DB);
  ({ pool } = await loadDb());
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

async function board(slug: string) {
  const { db, schema: s } = await loadDb();
  const [clan] = await db.insert(s.clans).values({ slug, name: slug.toUpperCase() }).returning();
  const [ev] = await db
    .insert(s.events)
    .values({ clanId: clan.id, name: `${slug} bingo`, startDate: '2020-01-01 00:00:00', endDate: '2099-01-01 00:00:00', boardSize: 2, tilesRevealed: 1 })
    .returning();
  const [team] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Red', color: '#ff0000' }).returning();
  const [p] = await db.insert(s.eventParticipants).values({ eventId: ev.id, name: 'Zezima', teamId: team.id }).returning();
  const [drop] = await db
    .insert(s.tiles)
    .values({ eventId: ev.id, position: 0, label: '3 Zulrah drops', tileType: 'drop', requiredAmount: 3, trackedItemIds: '[12922]' } as never)
    .returning();
  const [manual] = await db.insert(s.tiles).values({ eventId: ev.id, position: 1, label: 'Fire cape' } as never).returning();
  return { clan, ev, team, p, drop, manual };
}

test('a credit is found only on its own event, and its amount carries the correction note', async () => {
  const { db, schema: s } = await loadDb();
  const { eq, and } = await import('drizzle-orm');
  const a = await board('sba');
  const b = await board('sbb');
  const [sub] = await db.insert(s.submissions).values({ tileId: a.drop.id, teamId: a.team.id, playerId: a.p.id, amount: 3, note: 'from the plugin' } as never).returning();

  const { creditInEvent, applyCreditAmount } = await import('../src/lib/submissionAmount.ts');
  assert.equal(await creditInEvent(b.ev.id, sub.id), null, "another event's id reaches nothing");
  const row = await creditInEvent(a.ev.id, sub.id);
  assert.ok(row);

  // 3 of 3 counted: the tile is done once the completion is worked out.
  const { syncDropTileCompletion } = await import('../src/lib/submissions.ts');
  await syncDropTileCompletion(a.drop.id, a.team.id, { notifyCompletion: false });
  const doneRow = () => db.query.completions.findFirst({ where: and(eq(s.completions.tileId, a.drop.id), eq(s.completions.teamId, a.team.id)) });
  assert.ok(await doneRow(), 'three of three is done');

  assert.equal(await applyCreditAmount(row!, 1, 'Mod Ash (Anvil staff)'), true);
  const after1 = await db.query.submissions.findFirst({ where: eq(s.submissions.id, sub.id) });
  assert.equal(after1?.amount, 1);
  assert.equal(after1?.note, 'from the plugin. [Staff] amount 3 → 1 by Mod Ash (Anvil staff)');
  assert.equal(await doneRow(), undefined, 'one of three: back to not done');

  const again = await creditInEvent(a.ev.id, sub.id);
  assert.equal(await applyCreditAmount(again!, 1, 'Mod Ash (Anvil staff)'), false, 'same amount: nothing written');
  assert.equal((await db.query.submissions.findFirst({ where: eq(s.submissions.id, sub.id) }))?.note, after1?.note);
});

test('an admin toggle marks a manual tile done and not done again', async () => {
  const { db, schema: s } = await loadDb();
  const { eq, and } = await import('drizzle-orm');
  const a = await board('sbc');
  const { toggleCompletion } = await import('../src/lib/completionToggle.ts');
  const ev = (await db.query.events.findFirst({ where: eq(s.events.id, a.ev.id) }))!;

  const added = await toggleCompletion({ eId: ev.id, event: ev, team: a.team, tile: a.manual, isAdmin: true, clanId: a.clan.id });
  assert.equal(added.status, 200);
  assert.equal((await added.json()).action, 'added');
  const row = () => db.query.completions.findFirst({ where: and(eq(s.completions.tileId, a.manual.id), eq(s.completions.teamId, a.team.id)) });
  assert.ok(await row());

  const removed = await toggleCompletion({ eId: ev.id, event: ev, team: a.team, tile: a.manual, isAdmin: true, clanId: a.clan.id });
  assert.equal((await removed.json()).action, 'removed');
  assert.equal(await row(), undefined);

  // Not an admin: a drop tile is not toggled by hand.
  const refused = await toggleCompletion({ eId: ev.id, event: ev, team: a.team, tile: a.drop, isAdmin: false, clanId: a.clan.id });
  assert.equal(refused.status, 400);
});
