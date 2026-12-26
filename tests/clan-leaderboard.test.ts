// Clans measured against each other.
//
// The first surface that only makes sense because clans share a platform, and the one where being
// quietly wrong is easiest: a leaderboard that double-counts, or counts the wrong people, still
// renders and still looks like a leaderboard. So the tests here are mostly about EXCLUSION.
//
// Two rules do the work:
//
//   an account holds ONE member seat, so "which clan does this XP count for" has one answer. Before
//   S5, a player mid-transfer was claimed by two clans and counted twice.
//
//   a GUEST's gains belong to the clan they are a member of, not the one whose event they visited.
//   Otherwise hosting a popular open event inflates your standing using other clans' members.
//
// Run: npm run test:leaderboard

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-leaderboard');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let L: typeof import('../src/lib/clanLeaderboard.ts');

let verifiedA: number;
let verifiedB: number;
let unverified: number;
let hidden: number;

const today = new Date().toISOString().slice(0, 10);

async function gainer(clanId: number | null, rsn: string, xp: number, opts: { kind?: 'member' | 'guest'; claimed?: boolean } = {}) {
  const { db, schema: s } = await loadDb();
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [acct] = await db
    .insert(s.accounts)
    .values({
      playerId: pl.id,
      rsn,
      rsnNormalized: rsn.toLowerCase(),
      // On Anvil unless said otherwise: a name nobody claimed is not on the player table (lib/hiscoresMembers).
      claimedAt: opts.claimed === false ? null : '2026-11-01T00:00:00.000Z',
    })
    .returning();
  if (clanId != null) {
    await db.insert(s.clanMemberships).values({
      clanId,
      accountId: acct.id,
      kind: opts.kind ?? 'member',
      source: 'roster',
    });
  }
  await db.insert(s.memberDailyStats).values({
    accountId: acct.id,
    day: today,
    overallXp: xp,
    xpGained: xp,
    ehpMilliGained: 1000,
  });
  return acct.id;
}

before(async () => {
  await resetDatabase(DB);
  const { db, pool: p, schema: s } = await loadDb();
  pool = p;
  L = await import('../src/lib/clanLeaderboard.ts');

  const stamp = new Date().toISOString();
  const rows = await db
    .insert(s.clans)
    .values([
      { slug: 'alpha', name: 'Alpha', inGameName: 'Alpha CC', ingameNameVerifiedAt: stamp },
      { slug: 'bravo', name: 'Bravo', inGameName: 'Bravo CC', ingameNameVerifiedAt: stamp },
      { slug: 'nobadge', name: 'No Badge', inGameName: 'Unproven' },
      { slug: 'shy', name: 'Shy Clan', inGameName: 'Shy CC', ingameNameVerifiedAt: stamp },
    ])
    .returning();
  [verifiedA, verifiedB, unverified, hidden] = rows.map((c) => c.id);

  // The shy clan opted out of being listed — the same switch the directory reads.
  await db.insert(s.settings).values({ clanId: hidden, key: 'public_showcase', value: 'off' });

  await gainer(verifiedA, 'Alpha One', 1_000_000);
  await gainer(verifiedA, 'Alpha Two', 500_000);
  await gainer(verifiedB, 'Bravo One', 400_000);
  await gainer(unverified, 'Ghost', 9_000_000);
  await gainer(hidden, 'Shy One', 8_000_000);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

// ── Who appears ───────────────────────────────────────────────────────────────────────────────

test('only verified clans are ranked', async () => {
  // The badge is load-bearing here, not decorative: an unverified clan can claim any name, and a
  // leaderboard is exactly where a claimed name would do damage.
  const table = await L.clanStandings('7d');
  const slugs = table.map((r) => r.slug);
  assert.ok(slugs.includes('alpha'));
  assert.equal(slugs.includes('nobadge'), false, 'unverified, despite having the most XP');
});

test('a clan that opted out of being listed is not ranked either', async () => {
  const table = await L.clanStandings('7d');
  assert.equal(table.some((r) => r.slug === 'shy'), false);
});

test('the table is ordered by what it claims to measure', async () => {
  const table = await L.clanStandings('7d');
  assert.deepEqual(table.map((r) => r.slug), ['alpha', 'bravo']);
  assert.equal(table[0].xpGained, 1_500_000, 'both of alpha’s members');
});

// ── What counts ───────────────────────────────────────────────────────────────────────────────

test('a guest’s gains belong to their own clan, not the one hosting them', async () => {
  // Otherwise hosting a popular open event inflates your standing with other clans' members.
  const { db, schema: s } = await loadDb();
  const before = (await L.clanStandings('7d')).find((r) => r.slug === 'bravo')!.xpGained;

  const acct = await db
    .select({ id: s.accounts.id })
    .from(s.accounts)
    .where(eq(s.accounts.rsnNormalized, 'alpha one'));
  await db
    .insert(s.clanMemberships)
    .values({ clanId: verifiedB, accountId: acct[0].id, kind: 'guest', source: 'application' });

  const after = (await L.clanStandings('7d')).find((r) => r.slug === 'bravo')!.xpGained;
  assert.equal(after, before, 'a visitor adds nothing to the host');
});

test('and the same person is still counted exactly once, for their own clan', async () => {
  const table = await L.clanStandings('7d');
  const alpha = table.find((r) => r.slug === 'alpha')!;
  assert.equal(alpha.xpGained, 1_500_000, 'not doubled by the guest seat elsewhere');
});

test('a departed member stops counting', async () => {
  const { db, schema: s } = await loadDb();
  const acct = await db
    .select({ id: s.accounts.id })
    .from(s.accounts)
    .where(eq(s.accounts.rsnNormalized, 'alpha two'));
  await db
    .update(s.clanMemberships)
    .set({ leftAt: new Date().toISOString() })
    .where(eq(s.clanMemberships.accountId, acct[0].id));

  const alpha = (await L.clanStandings('7d')).find((r) => r.slug === 'alpha')!;
  assert.equal(alpha.xpGained, 1_000_000, 'their gains left with them');

  await db
    .update(s.clanMemberships)
    .set({ leftAt: null })
    .where(eq(s.clanMemberships.accountId, acct[0].id));
});

test('roster size is not multiplied by the number of daily rows', async () => {
  // The classic way to get a plausible wrong number: fold the count into the same aggregate as the
  // joined stat rows. Alpha has two members and two stat rows; a broken version says four.
  const alpha = (await L.clanStandings('7d')).find((r) => r.slug === 'alpha')!;
  assert.equal(alpha.members, 2);
  assert.equal(alpha.actives, 2);
});

test('a clan with members but no gains still appears, at zero', async () => {
  // A quiet clan is not an absent one — dropping it would make the table look like a list of who is
  // playing rather than who is here.
  const { db, schema: s } = await loadDb();
  const stamp = new Date().toISOString();
  const [quiet] = await db
    .insert(s.clans)
    .values({ slug: 'quiet', name: 'Quiet', inGameName: 'Quiet CC', ingameNameVerifiedAt: stamp })
    .returning();
  const [pl] = await db.insert(s.players).values({ displayName: 'Idle' }).returning();
  const [acct] = await db
    .insert(s.accounts)
    .values({ playerId: pl.id, rsn: 'Idle', rsnNormalized: 'idle' })
    .returning();
  await db
    .insert(s.clanMemberships)
    .values({ clanId: quiet.id, accountId: acct.id, kind: 'member', source: 'roster' });

  const row = (await L.clanStandings('7d')).find((r) => r.slug === 'quiet');
  assert.ok(row, 'listed');
  assert.equal(row!.xpGained, 0);
  assert.equal(row!.actives, 0);
  assert.equal(row!.members, 1);
});

// ── Players ───────────────────────────────────────────────────────────────────────────────────

test('every character is named in the player table', async () => {
  const players = await L.topPlayers('7d');
  const names = players.map((p) => p.rsn);
  assert.ok(names.includes('Alpha One'));
  assert.ok(names.includes('Alpha Two'));
});

test('a roster name not on Anvil counts in its clan total but is not named on the player table', async () => {
  const { db, schema: s } = await loadDb();
  const [c] = await db.insert(s.clans).values({ slug: 'hsonly', name: 'Hs Only', inGameName: 'Hs Only CC', ingameNameVerifiedAt: new Date().toISOString() }).returning();
  await gainer(c.id, 'Hiscores Only', 900_000, { claimed: false });
  const names = (await L.topPlayers('7d', 100)).map((p) => p.rsn);
  assert.equal(names.includes('Hiscores Only'), false);
});

test('the Hall of Records ranks roster names not on Anvil, but only where they may be named', async () => {
  const { db, schema: s } = await loadDb();
  const stamp = new Date().toISOString();
  const clan = async (slug: string, over: Partial<typeof s.clans.$inferInsert> = {}, setting?: [string, string]) => {
    const [c] = await db.insert(s.clans).values({ slug, name: slug, inGameName: `${slug} CC`, ingameNameVerifiedAt: stamp, ...over }).returning();
    if (setting) await db.insert(s.settings).values({ clanId: c.id, key: setting[0], value: setting[1] });
    return c.id;
  };
  const open = await clan('hall-open');
  await gainer(open, 'Hall Roster', 700_000, { claimed: false });
  await gainer(open, 'Hall Idle', 0, { claimed: false });
  await gainer(open, 'Hall Guest', 700_000, { claimed: false, kind: 'guest' });
  await gainer(null, 'Hall Clanless', 700_000, { claimed: false });
  const asked = await gainer(open, 'Hall Asked Out', 700_000, { claimed: false });
  await db.update(s.accounts).set({ hiscoresOptOutAt: stamp }).where(eq(s.accounts.id, asked));
  const gone = await gainer(open, 'Hall Left', 700_000, { claimed: false });
  await db.update(s.clanMemberships).set({ leftAt: stamp }).where(eq(s.clanMemberships.accountId, gone));
  await gainer(await clan('hall-off', {}, ['hiscores_members', 'false']), 'Hall Switched Off', 700_000, { claimed: false });
  await gainer(await clan('hall-unlisted', {}, ['public_showcase', 'off']), 'Hall Unlisted', 700_000, { claimed: false });
  await gainer(await clan('hall-private', { visibility: 'members' }), 'Hall Private', 700_000, { claimed: false });
  await gainer(await clan('hall-hidden', { platformHidden: true }), 'Hall Hidden', 700_000, { claimed: false });
  await gainer(await clan('hall-unproven', { ingameNameVerifiedAt: null }), 'Hall Unproven', 700_000, { claimed: false });

  const hall = await L.topPlayers('7d', 100, null, 0, 'all', true);
  assert.deepEqual(hall.filter((p) => p.rsn.startsWith('Hall ')).map((p) => [p.rsn, p.onAnvil, p.clanSlug]), [['Hall Roster', false, 'hall-open']]);
  assert.ok(hall.find((p) => p.rsn === 'Alpha One')?.onAnvil);

  // "You are #N" counts exactly the people on the list.
  const [me] = await db.select({ id: s.accounts.id }).from(s.accounts).where(eq(s.accounts.rsnNormalized, 'bravo one'));
  const standing = await L.standingFor([me.id], '7d');
  assert.equal(standing!.field, hall.length);
  assert.equal(standing!.rank, hall.findIndex((p) => p.rsn === 'Bravo One') + 1);
  // The people beside them are off that same list, never somebody it leaves out.
  assert.equal(standing!.near.find((n) => n.you)?.rsn, 'Bravo One');
  for (const n of standing!.near) assert.equal(hall.find((p) => p.rsn === n.rsn)?.xpGained, n.gained, n.rsn);
});

test('a clan total counts every member', async () => {
  const alpha = (await L.clanStandings('7d')).find((r) => r.slug === 'alpha')!;
  assert.equal(alpha.xpGained, 1_500_000);
});

test('a player in an unlisted clan is named without their clan being ranked', async () => {
  // Listing is the clan's decision; it does not take the player off the table.
  const players = await L.topPlayers('7d');
  const ghost = players.find((p) => p.rsn === 'Ghost');
  assert.ok(ghost, 'the player stands');
  assert.equal((await L.clanStandings('7d')).some((r) => r.slug === 'nobadge'), false);
});
