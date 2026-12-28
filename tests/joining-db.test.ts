// Getting into a clan against a real database (lib/joining): ask, trial, get them in, in. One clan's
// staff can't touch another's, and only the in-game list ends it.
//
// Run: TEST_DATABASE_URL=postgres://… npx tsx --test tests/joining-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('joining');
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let J: typeof import('../src/lib/joining.ts');
let T: typeof import('../src/lib/clanTrialsDb.ts');
let R: typeof import('../src/lib/recruit.ts');
let N: typeof import('../src/lib/applicantNotice.ts');
let S: typeof import('../src/lib/settings.ts');
let W: typeof import('../src/lib/joiningWaiting.ts');
type Clan = { id: number; name: string; slug: string; kind: string | null };
let clan: Clan;
let other: Clan;
let staff: number;
const dms: { userId: number; content: string }[] = [];
const staffPosts: string[] = [];
const sheet = { on: true, title: 'Raider trial', intro: '', general: [], raids: [{ id: 'cox', name: 'Chambers of Xeric', required: true, sections: [{ id: 'olm', name: 'Olm', items: [{ id: 'o1', text: 'Clean Olm', tag: null }] }] }] };

let n = 0;
async function person(rsn: string, extra: object = {}) {
  n += 1;
  const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [u] = await db.insert(s.users).values({ playerId: p.id, displayName: rsn, discordId: `8800000000000${n}` }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), verifiedAt: '2026-12-01T00:00:00.000Z', verificationMethod: 'plugin', ...extra } as never).returning();
  return { playerId: p.id, userId: u.id, accountId: a.id };
}
async function ask(p: Awaited<ReturnType<typeof person>>) {
  const out = await R.askToJoin({ clan, ...p, questions: ['When do you play?'], answers: ['Evenings'] });
  assert.ok(out.ok);
  return out.id;
}
const accept = (id: number) => R.answerRequest({ clan, id, action: 'accept', text: null, staffUserId: staff });
const act = (accountId: number, action: Parameters<typeof J.joiningAction>[0]['action'], text: string | null = null, c = clan) => J.joiningAction({ clan: c, accountId, action, text, userId: staff });
const trialOf = async (accountId: number) => (await T.staffList(clan.id)).find((t) => t.accountId === accountId);
const step = async (p: { playerId: number }) => (await J.applicantStep(clan.id, p.playerId)).step;
const lastDm = (userId: number) => dms.filter((d) => d.userId === userId).at(-1)?.content ?? '';

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  J = await import('../src/lib/joining.ts');
  T = await import('../src/lib/clanTrialsDb.ts');
  R = await import('../src/lib/recruit.ts');
  N = await import('../src/lib/applicantNotice.ts');
  S = await import('../src/lib/settings.ts');
  W = await import('../src/lib/joiningWaiting.ts');
  N.applicantDeps.dm = async (_c, userId, content) => { dms.push({ userId, content }); return true; };
  N.applicantDeps.staff = async (_c, content) => { staffPosts.push(content); return true; };
  const [a, b] = await db.insert(s.hosts).values([{ slug: 'afk', name: 'AFK' }, { slug: 'other', name: 'Other' }]).returning();
  await db.insert(s.clans).values([{ id: a.id }, { id: b.id }] as never).onConflictDoNothing();
  clan = { id: a.id, name: a.name, slug: a.slug, kind: a.kind };
  other = { id: b.id, name: b.name, slug: b.slug, kind: b.kind };
  staff = (await person('Brass Heron')).userId;
  await S.setSetting(clan.id, 'discord_invite_url', 'https://discord.gg/afk');
  await T.saveSheet(clan.id, sheet);
});
after(async () => {
  await new Promise((r) => setTimeout(r, 200));
  await pool.end();
  await dropDatabase(DB);
});

test('the whole way: asked, on trial, passed, invited, in', async () => {
  const p = await person('Reed Lantern');
  assert.equal(await step(p), 'ask');
  const id = await ask(p);
  assert.equal(await step(p), 'wait');
  assert.deepEqual(await accept(id), { ok: true });
  assert.equal(await step(p), 'trial');
  assert.match(lastDm(p.userId), /discord\.gg\/afk[\s\S]*trial is open/);
  assert.equal((await trialOf(p.accountId))?.status, 'draft');
  const waiting = await W.joiningWaiting(clan.id, true); // a trial they have not sent in waits on them, not on staff
  assert.equal(waiting, 0);

  const t = (await trialOf(p.accountId))!;
  assert.deepEqual(await T.saveDraft(clan.id, t.id, [p.accountId], { entries: {}, note: 'Evenings', submit: true }), { ok: true });
  assert.equal(await W.joiningWaiting(clan.id, true), 1);
  assert.deepEqual(await T.decideTrial(clan, t.id, staff, 'passed', 'Clean Olm.'), true);
  assert.equal(await step(p), 'pass');
  assert.match(lastDm(p.userId), /You passed[\s\S]*Clean Olm\.[\s\S]*discord\.gg/);
  const [g] = await J.gettingIn(clan.id);
  assert.deepEqual([g.rsn, g.passed, g.trialTitle, g.answers[0].a], ['Reed Lantern', true, 'Raider trial', 'Evenings']);
  assert.equal(await W.joiningWaiting(clan.id, true), 1);

  // Online: staff hear it once, however often they press.
  assert.equal(await J.sayOnline(clan, [p.accountId]), true);
  assert.equal(await J.sayOnline(clan, [p.accountId]), true);
  assert.equal(staffPosts.filter((x) => x.startsWith('Reed Lantern')).length, 1);

  assert.deepEqual(await act(p.accountId, 'invited'), { ok: true });
  assert.equal(await W.joiningWaiting(clan.id, true), 0);
  assert.equal((await J.gettingIn(clan.id)).length, 1);
  // The in-game list shows them: off the list, with nobody pressing anything.
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: p.accountId, kind: 'member', source: 'roster' } as never);
  assert.equal((await J.gettingIn(clan.id)).length, 0);
  assert.equal(await step(p), 'in');
});

test('a name only typed in can ask but not be accepted, and its trial can not start', async () => {
  const p = await person('Bog Walker', { verifiedAt: null, verificationMethod: 'manual', provisional: 1 });
  const id = await ask(p);
  const no = await accept(id);
  assert.equal(no.ok, false);
  assert.match((no as { error: string }).error, /link this character/);
  assert.equal((await T.trialCharacters(p.playerId))[0].unproven, true);
  await db.update(s.accounts).set({ verifiedAt: '2026-12-20T00:00:00.000Z', verificationMethod: 'plugin', provisional: 0 }).where(eq(s.accounts.id, p.accountId));
  assert.equal((await accept(id)).ok, true);
  await act(p.accountId, 'stop');
});

test('typing in a member\'s name does not make you a member', async () => {
  const p = await person('Moss Crown', { verifiedAt: null, verificationMethod: 'manual', provisional: 1 });
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: p.accountId, kind: 'member', source: 'roster' } as never);
  assert.equal(await step(p), 'ask');
  // Nor does it hide the character they really play once that one is accepted.
  const [real] = await db.insert(s.accounts).values({ playerId: p.playerId, rsn: 'Fern Hollow', rsnNormalized: 'fern hollow', verifiedAt: '2026-12-01T00:00:00.000Z', verificationMethod: 'plugin' } as never).returning();
  assert.deepEqual(await accept(await ask({ ...p, accountId: real.id })), { ok: true });
  assert.equal((await act(real.id, 'skip')).ok, true);
  assert.deepEqual((await J.gettingIn(clan.id, [real.id])).map((g) => g.rsn), ['Fern Hollow']);
  assert.equal(await step(p), 'pass');
  // Linked for real: in.
  await db.update(s.accounts).set({ verifiedAt: '2026-12-20T00:00:00.000Z', verificationMethod: 'plugin', provisional: 0 }).where(eq(s.accounts.id, p.accountId));
  assert.equal(await step(p), 'in');
});

test('remind once a day, skip the trial, stop and ask again', async () => {
  const p = await person('Stone Wick');
  await accept(await ask(p));
  assert.equal((await act(p.accountId, 'remind')).ok, true);
  assert.equal((await act(p.accountId, 'remind')).ok, false);
  assert.equal(dms.filter((d) => d.userId === p.userId && /waiting for your trial/.test(d.content)).length, 1);
  assert.equal((await act(p.accountId, 'invited')).ok, false); // on trial, not to be invited yet
  assert.equal((await act(p.accountId, 'skip')).ok, true);
  assert.match(lastDm(p.userId), /without the trial/);
  assert.equal(await step(p), 'pass');
  assert.equal((await act(p.accountId, 'stop', 'Full right now')).ok, true);
  assert.match(lastDm(p.userId), /Full right now/);
  assert.equal((await J.gettingIn(clan.id, [p.accountId])).length, 0);
  assert.equal(await step(p), 'ask');
  await ask(p);
  assert.equal(await step(p), 'wait');
});

test('another clan\'s staff can not reach someone who never came to them', async () => {
  const p = await person('Dune Runner');
  await accept(await ask(p));
  for (const a of J.JOINING_ACTIONS) assert.equal((await act(p.accountId, a, 'x', other)).ok, false, a);
  assert.equal((await trialOf(p.accountId))?.status, 'draft');
  await act(p.accountId, 'take');
  assert.equal((await J.joiningNotes(clan.id, [p.accountId])).get(p.accountId)?.takenBy, 'Brass Heron');
  await act(p.accountId, 'handback');
  assert.equal((await J.joiningNotes(clan.id, [p.accountId])).get(p.accountId)?.takenBy, null);
});

test('the rules: invite held until the pass, trying again, and quiet trials closing', async () => {
  await J.saveJoiningRules(clan.id, { invite: 'pass', retry: 'staff', closeAfter: 14 });
  const p = await person('Iron Maple');
  await accept(await ask(p));
  assert.doesNotMatch(lastDm(p.userId), /discord\.gg/);
  const t = (await trialOf(p.accountId))!;
  await T.saveDraft(clan.id, t.id, [p.accountId], { entries: {}, note: null, submit: true });
  await T.decideTrial(clan, t.id, staff, 'failed', 'Work on crabs');
  assert.equal(await step(p), 'no');
  assert.deepEqual(await J.mayRetry(clan.id, p.accountId), { ok: false, until: null });
  await act(p.accountId, 'retry');
  assert.deepEqual(await J.mayRetry(clan.id, p.accountId), { ok: true });
  await T.startTrial(clan.id, p.accountId, p.userId);

  // Thirteen days: open. Fifteen: closed, told, and free to ask again.
  const day = 86_400_000;
  assert.equal(await J.closeQuietTrials(Date.now() + 13 * day), 0);
  const before = (await T.staffList(clan.id)).filter((x) => x.status === 'draft').length;
  assert.ok(before >= 1);
  assert.equal(await J.closeQuietTrials(Date.now() + 15 * day), before);
  assert.match(lastDm(p.userId), /trial closed[\s\S]*14 days/);
  assert.equal(await step(p), 'ask');
  const open = await db.select().from(s.clanRecruitRequests).where(and(eq(s.clanRecruitRequests.accountId, p.accountId), eq(s.clanRecruitRequests.status, 'accepted')));
  assert.equal(open.length, 0);
});

test('trials off: a yes goes straight to the in-game invite', async () => {
  await T.saveSheet(clan.id, { ...sheet, on: false });
  const p = await person('Far Shore');
  await accept(await ask(p));
  assert.match(lastDm(p.userId), /discord\.gg/);
  assert.equal(await step(p), 'pass');

  // Banned after the yes: off the list, and staff are not told they are online. Lifted: back on it.
  const posts = staffPosts.length;
  const [ban] = await db.insert(s.clanBans).values({ clanId: clan.id, playerId: p.playerId }).returning();
  assert.equal((await J.gettingIn(clan.id, [p.accountId])).length, 0);
  assert.equal(await J.sayOnline(clan, [p.accountId]), false);
  assert.equal(staffPosts.length, posts);
  await db.update(s.clanBans).set({ liftedAt: '2026-12-28 12:00:00' }).where(eq(s.clanBans.id, ban.id));
  assert.equal((await J.gettingIn(clan.id, [p.accountId])).length, 1);
});
