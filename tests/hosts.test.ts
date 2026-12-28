// Boards hang off a host, not a clan (drizzle/0406): a clan, a creator space, a character's goals
// boards or a Supporter's friends events.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/hosts.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('hosts');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];

const hostOf = async (id: number) => (await db.select().from(s.hosts).where(eq(s.hosts.id, id)))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a clans row makes its host, with the same id and kind, and keeps the kind in step', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'one', name: 'One' }).returning();
  assert.equal((await hostOf(clan.id)).kind, 'clan');
  await db.update(s.clans).set({ kind: 'friends' }).where(eq(s.clans.id, clan.id));
  assert.equal((await hostOf(clan.id)).kind, 'friends');
});

test('an insert that hits a conflict leaves no host behind', async () => {
  const before = (await db.select().from(s.hosts)).length;
  const made = await db.insert(s.clans).values({ slug: 'one', name: 'Again' }).onConflictDoNothing().returning();
  assert.equal(made.length, 0);
  assert.equal((await db.select().from(s.hosts)).length, before);
});

test('deleting a clan takes its host, and with it the board, the sign-ups and the seats', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'two', name: 'Two' }).returning();
  const [person] = await db.insert(s.players).values({ displayName: 'P' }).returning();
  const [account] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'P', rsnNormalized: 'p' }).returning();
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: account.id, kind: 'member', source: 'admin' }).returning();
  const [event] = await db.insert(s.events).values({ clanId: clan.id, name: 'Board', boardSize: 25 }).returning();
  // RESTRICT from the sign-up to the seat: this works only while events cascade before seats.
  await db.insert(s.eventSignups).values({ eventId: event.id, clanMemberId: seat.id });
  await db.delete(s.clans).where(eq(s.clans.id, clan.id));
  assert.equal(await hostOf(clan.id), undefined);
  assert.equal((await db.select().from(s.events).where(eq(s.events.id, event.id))).length, 0);
  assert.equal((await db.select().from(s.accounts).where(eq(s.accounts.id, account.id))).length, 1, 'the character stays');
});

test('a host that is not a clan can hold a board', async () => {
  const [host] = await db.insert(s.hosts).values({ kind: 'goals' }).returning();
  assert.equal((await db.select().from(s.clans).where(eq(s.clans.id, host.id))).length, 0);
  const [event] = await db.insert(s.events).values({ clanId: host.id, name: 'Goals', boardSize: 25 }).returning();
  assert.equal(event.clanId, host.id);
  const [next] = await db.insert(s.clans).values({ slug: 'three', name: 'Three' }).returning();
  assert.ok(next.id > host.id, 'one sequence, so a clan never lands on a host id');
});

// A new table with a clan_id: can a creator space, a goals board or a friends event have a row in it?
// Then it references hosts. Only when it is about a real in-game clan does it belong in this list.
const CLAN_ONLY = [
  'banned_discord_ids', 'clan_bans', 'clan_blocks', 'clan_boost_state', 'clan_boosts', 'clan_coffer_broadcasts',
  'clan_coffer_sync_events', 'clan_coffer_sync_state', 'clan_event_payouts', 'clan_event_questions', 'clan_event_signups',
  'clan_event_survey_responses', 'clan_events', 'clan_extra_memberships', 'clan_fund_pledges', 'clan_points', 'clan_polls',
  'clan_recruit_requests', 'clan_splits', 'clan_trials', 'guide_bulk_runs', 'guide_categories', 'guide_contributions',
  'guide_piece_overrides', 'guide_piece_revisions', 'guide_posts', 'guide_tips', 'guides', 'library_boards', 'library_proposals',
  'rank_marks', 'rank_reviews', 'weekly_competition_clans', 'weekly_competitions', 'weekly_participants',
];

test('only tables about a real clan point at clans', async () => {
  const { rows } = await pool.query(
    `select distinct conrelid::regclass::text as t from pg_constraint where contype = 'f' and confrelid = 'clans'::regclass`,
  );
  assert.deepEqual(rows.map((r: { t: string }) => r.t).sort(), CLAN_ONLY);
});
