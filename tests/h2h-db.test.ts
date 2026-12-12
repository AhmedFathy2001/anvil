// Head-to-head challenges against a real database (lib/h2h): create → accept → progress → win for a
// kill race, a drop race called on the first landing (and nothing before the start), ties, expiry,
// the per-tier caps on both sides, no self / alt challenges, blocks, and cancelling.
//
// Run: npm run test:h2h   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';

const DB = useTestDatabase('h2h');
delete process.env.DISCORD_BOT_TOKEN;
delete process.env.ANVIL_SHARED_BOT_TOKEN;

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let H: typeof import('../src/lib/h2h.ts');
let R: typeof import('../src/lib/h2hRules.ts');

const HOUR = 3_600_000;
// "Now", so calls that read the real clock (an answer with no `now`) agree with the explicit ones.
const T0 = new Date();
const at = (ms: number) => new Date(T0.getTime() + ms);

function snap(zulrah: number, slayerXp: number): string {
  return JSON.stringify({
    skills: { overall: { rank: 1, level: 1000, xp: 5_000_000 + slayerXp }, slayer: { rank: 1, level: 80, xp: slayerXp } },
    bosses: { zulrah: { rank: 1, score: zulrah } },
  });
}

interface Person {
  playerId: number;
  userId: number;
  accountId: number;
  rsn: string;
}

async function person(rsn: string, opts: { verified?: boolean; snapshot?: string | null; tier?: string } = {}): Promise<Person> {
  const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [u] = await db.insert(s.users).values({ playerId: p.id, displayName: rsn, discordId: `d-${rsn}` }).returning();
  const [a] = await db
    .insert(s.accounts)
    .values({
      playerId: p.id,
      rsn,
      rsnNormalized: rsn.toLowerCase(),
      verifiedAt: opts.verified === false ? null : '2026-01-01 00:00:00',
      verificationMethod: 'plugin',
    })
    .returning();
  if (opts.snapshot !== null) await db.insert(s.accountStatSnapshots).values({ accountId: a.id, snapshot: opts.snapshot ?? snap(100, 1_000_000) });
  if (opts.tier) {
    await db.insert(s.supporterSubscriptions).values({ userId: u.id, tier: opts.tier, status: 'active', startedAt: '2026-01-01 00:00:00' });
  }
  return { playerId: p.id, userId: u.id, accountId: a.id, rsn };
}

async function alt(of: Person, rsn: string): Promise<number> {
  const [a] = await db
    .insert(s.accounts)
    .values({ playerId: of.playerId, rsn, rsnNormalized: rsn.toLowerCase(), verifiedAt: '2026-01-01 00:00:00' })
    .returning();
  return a.id;
}

function target(kind: 'kc' | 'xp' | 'drop', durationMin = 60) {
  if (kind === 'kc') return { kind, statKey: 'zulrah', itemIds: [], label: 'Zulrah', durationMin } as const;
  if (kind === 'xp') return { kind, statKey: 'slayer', itemIds: [], label: 'Slayer', durationMin } as const;
  return { kind, statKey: null, itemIds: [11920], label: 'Dragon pickaxe', durationMin } as const;
}

async function create(from: Person, to: Person, kind: 'kc' | 'xp' | 'drop', now = T0) {
  return H.createChallenge({
    playerId: from.playerId,
    userId: from.userId,
    accountId: from.accountId,
    opponentRsn: to.rsn,
    target: target(kind) as unknown as Parameters<typeof H.createChallenge>[0]['target'],
    itemNames: new Map([[11920, 'Dragon pickaxe']]),
    now,
  });
}

async function setLive(p: Person, live: Record<string, number>) {
  await db.update(s.accounts).set({ liveStats: JSON.stringify(live) }).where(eq(s.accounts.id, p.accountId));
}

async function row(id: number) {
  return (await db.query.h2hChallenges.findFirst({ where: eq(s.h2hChallenges.id, id) }))!;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  H = await import('../src/lib/h2h.ts');
  R = await import('../src/lib/h2hRules.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('kill race: create → accept → live progress → win, only gains after the start count', async () => {
  const a = await person('Zezima', { snapshot: snap(100, 1_000_000) });
  const b = await person('Lynx', { snapshot: snap(50, 2_000_000) });
  // Kills before acceptance are part of the start line, never the race.
  await setLive(a, { zulrah: 105 });

  const made = await create(a, b, 'kc');
  assert.ok(made.ok);
  const id = made.ok ? made.id : 0;
  assert.equal((await row(id)).status, 'pending');

  // Only the opponent may accept.
  assert.equal((await H.respondToChallenge({ id, playerId: a.playerId, accept: true, now: at(60_000) })).ok, false);
  const ok = await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: at(60_000) });
  assert.ok(ok.ok);
  const started = await row(id);
  assert.equal(started.status, 'active');
  assert.equal(started.endsAt?.toISOString(), at(60_000 + HOUR).toISOString());

  await setLive(a, { zulrah: 117 }); // +12 since the start (105)
  await setLive(b, { zulrah: 59 }); // +9
  const mid = await H.challengesForPlayer(a.playerId, { now: at(30 * 60_000) });
  const v = mid.find((c) => c.id === id)!;
  assert.equal(v.me.score, 12);
  assert.equal(v.them.score, 9);
  assert.equal(v.status, 'active');

  // A lagging hiscores read can't take kills back.
  await setLive(a, {});
  await H.challengesForPlayer(a.playerId, { now: at(40 * 60_000) });
  assert.equal((await row(id)).challengerScore, 12);

  assert.equal(await H.settleDueH2h(at(60_000 + HOUR + 30_000)), 1);
  const done = await row(id);
  assert.equal(done.status, 'finished');
  assert.equal(done.result, 'challenger');
  const recA = await H.recordForPlayer(a.playerId, false);
  assert.deepEqual([recA.wins, recA.losses, recA.ties], [1, 0, 0]);
  assert.equal(recA.lastWin?.rsn, 'Lynx');
  const recB = await H.recordForPlayer(b.playerId, false);
  assert.deepEqual([recB.wins, recB.losses], [0, 1]);
  // Private by default: nothing public until both agree.
  assert.equal((await H.recordForPlayer(a.playerId, true)).wins, 0);
  await H.setChallengePublic({ id, playerId: a.playerId, on: true });
  assert.equal((await H.recordForPlayer(a.playerId, true)).wins, 0, 'one side is not enough');
  await H.setChallengePublic({ id, playerId: b.playerId, on: true });
  assert.equal((await H.recordForPlayer(a.playerId, true)).wins, 1);
});

test('XP race with no gains on either side is a tie', async () => {
  const a = await person('TieA');
  const b = await person('TieB');
  const made = await create(a, b, 'xp');
  assert.ok(made.ok);
  const id = made.ok ? made.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: at(0) })).ok);
  await H.settleDueH2h(at(2 * HOUR));
  const done = await row(id);
  assert.equal(done.status, 'finished');
  assert.equal(done.result, 'tie');
  assert.equal((await H.recordForPlayer(a.playerId, false)).ties, 1);
});

test('a start line that could not be read counts from the first snapshot, never from zero', async () => {
  const a = await person('NoSnapA', { snapshot: null });
  const b = await person('NoSnapB');
  const made = await create(a, b, 'xp');
  const id = made.ok ? made.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: at(0) })).ok);
  assert.equal((await row(id)).challengerBaseline, null);
  await db.insert(s.accountStatSnapshots).values({ accountId: a.accountId, snapshot: snap(0, 50_000_000) });
  await H.challengesForPlayer(a.playerId, { now: at(10 * 60_000) });
  const r = await row(id);
  assert.ok(r.challengerBaseline, 'captured late');
  assert.equal(r.challengerScore, 0, 'a whole account is not a gain');
});

test('drop race: nothing before the start; the first landing after it wins at once', async () => {
  const a = await person('DropA');
  const b = await person('DropB');
  const made = await create(a, b, 'drop', at(0));
  const id = made.ok ? made.id : 0;
  assert.deepEqual(await H.h2hDropItemIdsForAccount(b.accountId), [], 'not reported before it runs');
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: at(10 * 60_000) })).ok);
  assert.deepEqual(await H.h2hDropItemIdsForAccount(b.accountId), [11920]);
  assert.deepEqual(await H.h2hDropItemIdsForAccount(a.accountId), [11920]);

  // A drop from before acceptance, and an unrelated item, do nothing.
  assert.equal(await H.recordH2hDrops(b.accountId, [{ itemId: 11920, itemName: null, occurredAt: at(5 * 60_000).toISOString() }], at(11 * 60_000)), 0);
  assert.equal(await H.recordH2hDrops(b.accountId, [{ itemId: 4151, itemName: null, occurredAt: at(12 * 60_000).toISOString() }], at(12 * 60_000)), 0);
  assert.equal((await row(id)).status, 'active');

  // A live log unlock by name counts too.
  assert.equal(await H.recordH2hDrops(b.accountId, [{ itemId: null, itemName: 'Dragon pickaxe', occurredAt: at(20 * 60_000).toISOString() }], at(20 * 60_000)), 1);
  const done = await row(id);
  assert.equal(done.status, 'finished');
  assert.equal(done.result, 'opponent');
  assert.deepEqual(await H.h2hDropItemIdsForAccount(b.accountId), [], 'finished races leave the watch list');
  const list = await H.challengesForPlayer(b.playerId, { now: at(21 * 60_000) });
  assert.equal(list.find((c) => c.id === id)?.outcome, 'won');
  assert.equal(list.find((c) => c.id === id)?.resultLine, 'DropB beat DropA to a Dragon pickaxe');
});

test('drop race with no clan: the plugin gets a config carrying the race, and its drop report calls it', async () => {
  // Neither side is in a clan. Their plugins used to get a 404 config, so no `luckItemIds` and no
  // moments at all: the race could only ever end in a draw (lib/pluginConfigClanless).
  const a = await person('SoloA');
  const b = await person('SoloB');
  for (const p of [a, b]) {
    await db.update(s.users).set({ pluginTokenHash: tokenHash(`tok-${p.rsn}`) }).where(eq(s.users.id, p.userId));
    await db.update(s.accounts).set({ claimedAt: '2026-01-01 00:00:00' }).where(eq(s.accounts.id, p.accountId));
  }
  const headers = (p: Person, version = '1.14.0') => ({
    Authorization: `Bearer tok-${p.rsn}`,
    'X-RSN': p.rsn,
    'X-Anvil-Plugin-Version': version,
    'Content-Type': 'application/json',
  });
  const { GET: config } = await import('../src/app/api/plugin/config/route.ts');
  const { POST: moments } = await import('../src/app/api/plugin/moments/route.ts');
  const cfg = (p: Person, version?: string) => config(new Request('https://anvilosrs.com/api/plugin/config', { headers: headers(p, version) }));

  assert.equal((await cfg(b)).status, 404, 'no race running: the ordinary no-clan answer');
  const made = await create(a, b, 'drop', new Date());
  const id = made.ok ? made.id : 0;
  assert.equal((await cfg(b)).status, 404, 'an invitation is not a race yet');
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: new Date() })).ok);

  const res = await cfg(b);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown> & { server: { capabilities: string[] } };
  assert.deepEqual(body.luckItemIds, [11920]);
  assert.equal(body.event, null);
  assert.equal(body.activeClan, null);
  assert.equal(body.clanless, true);
  assert.equal(body.noActiveEvent, true);
  assert.ok(body.server.capabilities.includes('moments') && body.server.capabilities.includes('luck-drops'));
  assert.ok(Object.values(body.notify as Record<string, boolean>).every((v) => v === false), 'no Discord to post to');
  assert.equal((await cfg(b, '1.13.3')).status, 404, 'an older jar draws its own clan card: it keeps the 404');
  // Somebody else's character on this token is not answered for.
  const other = await config(new Request('https://anvilosrs.com/api/plugin/config', { headers: { ...headers(b), 'X-RSN': a.rsn } }));
  assert.equal(other.status, 404);

  // The plugin reports the drop as a moment; the route runs it through the race with no seat anywhere.
  const posted = await moments(
    new Request('https://anvilosrs.com/api/plugin/moments', {
      method: 'POST',
      headers: headers(b),
      body: JSON.stringify({ moments: [{ kind: 'drop', itemId: 11920, itemName: 'Dragon pickaxe', quantity: 1, valueGp: 0, key: 'k-solo-1', at: new Date(Date.now() + 1000).toISOString() }] }),
    }),
  );
  assert.equal(posted.status, 200);
  assert.equal(((await posted.json()) as { stored: number }).stored, 0, 'nothing stored: h2h only');
  const done = await row(id);
  assert.equal(done.status, 'finished');
  assert.equal(done.result, 'opponent');
  assert.equal((await cfg(b)).status, 404, 'race over: back to the no-clan answer');
  // The chat-feed relay runs off the request's path; let it settle before the pool closes.
  await new Promise((r) => setTimeout(r, 300));
});

test('drop race nobody wins by the end is a draw', async () => {
  const a = await person('DryA');
  const b = await person('DryB');
  const made = await create(a, b, 'drop');
  const id = made.ok ? made.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: at(0) })).ok);
  await H.settleDueH2h(at(HOUR + 1000));
  assert.equal((await row(id)).result, 'tie');
});

test('an unanswered invitation expires after 24 hours', async () => {
  const a = await person('ExpA');
  const b = await person('ExpB');
  const made = await create(a, b, 'kc', at(0));
  const id = made.ok ? made.id : 0;
  await H.settleDueH2h(at(23 * HOUR));
  assert.equal((await row(id)).status, 'pending');
  await H.settleDueH2h(at(24 * HOUR + 1000));
  assert.equal((await row(id)).status, 'expired');
  const late = await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: at(25 * HOUR) });
  assert.equal(late.ok, false);
});

test('caps: Free holds 1 open, Supporter 5, Champion unlimited — on both sides', async () => {
  const free = await person('FreeOne');
  const sup = await person('SupFive', { tier: 'supporter' });
  const champ = await person('ChampX', { tier: 'champion' });
  const others = await Promise.all(Array.from({ length: 7 }, (_, i) => person(`Rival${i}`)));

  assert.ok((await create(free, others[0], 'kc')).ok);
  const second = await create(free, others[1], 'kc');
  assert.equal(second.ok, false);
  assert.equal(second.ok ? 0 : second.status, 403);

  for (let i = 0; i < 5; i++) assert.ok((await create(sup, others[i + 1], 'xp')).ok, `supporter #${i + 1}`);
  assert.equal((await create(sup, others[6], 'xp')).ok, false, 'supporter #6');

  for (let i = 0; i < 6; i++) {
    const p = await person(`ChampRival${i}`);
    assert.ok((await create(champ, p, 'xp')).ok, `champion #${i + 1}`);
  }
  assert.equal(await H.capForPlayer(champ.playerId), null);
  assert.equal(await H.capForPlayer(sup.playerId), 5);
  assert.equal(await H.capForPlayer(free.playerId), 1);

  // The opponent's cap bites at acceptance: others[1] (Free) already holds the Supporter's invite,
  // so it is at its one slot once it accepts that; a second acceptance is refused.
  const c1 = (await H.challengesForPlayer(others[1].playerId)).find((c) => c.status === 'pending')!;
  assert.ok((await H.respondToChallenge({ id: c1.id, playerId: others[1].playerId, accept: true })).ok);
  const c2 = await create(champ, others[1], 'kc');
  assert.ok(c2.ok, 'an invitation can wait');
  const refused = await H.respondToChallenge({ id: c2.ok ? c2.id : 0, playerId: others[1].playerId, accept: true });
  assert.equal(refused.ok, false);
  assert.equal(refused.ok ? 0 : refused.status, 403);
});

test('no self, no own alts, no unverified characters', async () => {
  const me = await person('SelfMain');
  const altId = await alt(me, 'SelfAlt');
  const self = await H.createChallenge({ playerId: me.playerId, userId: me.userId, accountId: me.accountId, opponentRsn: 'SelfAlt', target: target('kc') as never });
  assert.equal(self.ok, false);
  const same = await H.createChallenge({ playerId: me.playerId, userId: me.userId, accountId: altId, opponentRsn: 'SelfMain', target: target('kc') as never });
  assert.equal(same.ok, false);
  const ghost = await person('NotProven', { verified: false });
  assert.equal((await create(me, ghost, 'kc')).ok, false);
  // Playing as somebody else's character is refused too.
  const other = await person('OtherGuy');
  const asOther = await H.createChallenge({ playerId: me.playerId, userId: me.userId, accountId: other.accountId, opponentRsn: 'NotProven', target: target('kc') as never });
  assert.equal(asOther.ok, false);
});

test('blocks, decline-all, one open invitation per pair', async () => {
  const a = await person('BlockA', { tier: 'patron' });
  const b = await person('BlockB', { tier: 'patron' });
  const first = await create(a, b, 'kc');
  assert.ok(first.ok);
  assert.equal((await create(a, b, 'xp')).ok, false, 'already one pending between them');
  assert.equal((await create(b, a, 'xp')).ok, false, 'either direction');

  await H.blockPlayer(b.playerId, a.playerId);
  assert.equal((await row(first.ok ? first.id : 0)).status, 'declined', 'blocking declines what is waiting');
  const blocked = await create(a, b, 'kc');
  assert.equal(blocked.ok, false);
  assert.match(blocked.ok ? '' : blocked.error, /isn’t taking challenges/);

  const c = await person('ClosedC');
  await H.setH2hPrefs(c.playerId, { closed: true });
  assert.equal((await create(a, c, 'kc')).ok, false);
  await H.setH2hPrefs(c.playerId, { closed: false });
  assert.ok((await create(a, c, 'kc')).ok);
});

test('cancel: the challenger withdraws a pending one; a running one takes both', async () => {
  const a = await person('CanA', { tier: 'patron' });
  const b = await person('CanB', { tier: 'patron' });
  const p = await create(a, b, 'kc');
  assert.equal((await H.cancelChallenge({ id: p.ok ? p.id : 0, playerId: b.playerId })).ok, false, 'the opponent declines instead');
  assert.ok((await H.cancelChallenge({ id: p.ok ? p.id : 0, playerId: a.playerId })).ok);
  assert.equal((await row(p.ok ? p.id : 0)).status, 'cancelled');

  const r = await create(a, b, 'kc');
  const id = r.ok ? r.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true })).ok);
  const ask = await H.cancelChallenge({ id, playerId: a.playerId });
  assert.ok(ask.ok && ask.waiting);
  assert.equal((await row(id)).status, 'active', 'one side asking is not enough');
  assert.ok((await H.cancelChallenge({ id, playerId: b.playerId })).ok);
  assert.equal((await row(id)).status, 'cancelled');
  const stranger = await person('Stranger');
  assert.equal((await H.cancelChallenge({ id, playerId: stranger.playerId })).ok, false);
});

test('the daily creation cap holds however the slots free up', async () => {
  const a = await person('Spammer', { tier: 'patron' });
  for (let i = 0; i < R.MAX_CREATED_PER_DAY; i++) {
    const p = await person(`Target${i}`);
    const made = await create(a, p, 'kc');
    assert.ok(made.ok, `#${i + 1}`);
    await H.cancelChallenge({ id: made.ok ? made.id : 0, playerId: a.playerId });
  }
  const p = await person('TargetLast');
  const over = await create(a, p, 'kc');
  assert.equal(over.ok, false);
  assert.equal(over.ok ? 0 : over.status, 429);
});

test('Anvil Reel: its drop event credits no race, but still gets its clip; the same drop from Anvil does', async () => {
  const a = await person('ReelA');
  const b = await person('ReelB');
  const { CLIP_DEFAULTS } = await import('../src/lib/clipRules.ts');
  const { mintDeviceToken } = await import('../src/lib/auth.ts');
  await db
    .update(s.users)
    .set({ pluginTokenHash: tokenHash(`tok-${b.rsn}`), notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, on: true, obs: false } }) })
    .where(eq(s.users.id, b.userId));
  await db.update(s.accounts).set({ claimedAt: '2026-01-01 00:00:00' }).where(eq(s.accounts.id, b.accountId));
  const reel = await mintDeviceToken(b.userId, 'reel');
  const made = await create(a, b, 'drop', new Date());
  const id = made.ok ? made.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: new Date() })).ok);

  const { POST: event } = await import('../src/app/api/plugin/event/route.ts');
  const at = new Date(Date.now() + 1000).toISOString();
  const res = await event(
    new Request('https://anvilosrs.com/api/plugin/event', {
      method: 'POST',
      headers: { Authorization: `Bearer ${reel}`, 'X-RSN': b.rsn, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          { kind: 'drop', itemId: 11920, itemName: 'Dragon pickaxe', quantity: 1, valueGp: 0, key: 'reel-drop-1', at },
          { kind: 'clip', key: 'reel-clip-1', at },
        ],
      }),
    }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { stored: number; clips: unknown[]; replays: { key: string }[] };
  assert.equal(body.stored, 0);
  assert.equal((await row(id)).status, 'active', 'a Reel event never settles a race');
  assert.ok([...body.clips, ...body.replays].length > 0, 'its clip is still ordered');

  const { POST: moments } = await import('../src/app/api/plugin/moments/route.ts');
  const anvil = await moments(
    new Request('https://anvilosrs.com/api/plugin/moments', {
      method: 'POST',
      headers: { Authorization: `Bearer tok-${b.rsn}`, 'X-RSN': b.rsn, 'X-Anvil-Plugin-Version': '1.14.0', 'Content-Type': 'application/json' },
      body: JSON.stringify({ moments: [{ kind: 'drop', itemId: 11920, itemName: 'Dragon pickaxe', quantity: 1, valueGp: 0, key: 'anvil-drop-1', at: new Date(Date.now() + 90_000).toISOString() }] }),
    }),
  );
  assert.equal(anvil.status, 200);
  assert.equal((await row(id)).status, 'finished', 'the Anvil plugin still credits it');
  await new Promise((r) => setTimeout(r, 300));
});

test('Reel reports a drop first, Anvil the same drop second: Anvil still credits it, and the feed and clips happen once', async () => {
  const a = await person('FirstA');
  const b = await person('FirstB');
  const { CLIP_DEFAULTS } = await import('../src/lib/clipRules.ts');
  const { mintDeviceToken } = await import('../src/lib/auth.ts');
  await db
    .update(s.users)
    .set({ pluginTokenHash: tokenHash(`tok-${b.rsn}`), notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, on: true, obs: false } }) })
    .where(eq(s.users.id, b.userId));
  await db.update(s.accounts).set({ claimedAt: '2026-01-01 00:00:00' }).where(eq(s.accounts.id, b.accountId));
  const reel = await mintDeviceToken(b.userId, 'reel');
  const made = await create(a, b, 'drop', new Date());
  const id = made.ok ? made.id : 0;
  assert.ok((await H.respondToChallenge({ id, playerId: b.playerId, accept: true, now: new Date() })).ok);

  const t = Date.now() + 1000;
  const drop = (key: string, ms: number) => ({ kind: 'drop', itemId: 11920, itemName: 'Dragon pickaxe', quantity: 1, valueGp: 0, key, at: new Date(ms).toISOString() });
  const pet = (key: string, ms: number) => ({ kind: 'pet', itemName: 'Pet snakeling', npc: 'Zulrah', source: 'Zulrah', key, at: new Date(ms).toISOString() });
  type Reply = { clips: { key?: string }[]; replays: { key?: string }[]; duplicates: string[] };
  const keysOf = (r: Reply) => [...r.clips, ...r.replays].map((c) => c.key);

  // 1. Reel first.
  const { POST: event } = await import('../src/app/api/plugin/event/route.ts');
  const first = await event(
    new Request('https://anvilosrs.com/api/plugin/event', {
      method: 'POST',
      headers: { Authorization: `Bearer ${reel}`, 'X-RSN': b.rsn, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [drop('reel-drop', t), pet('reel-pet', t)] }),
    }),
  );
  assert.equal(first.status, 200);
  const r1 = (await first.json()) as Reply;
  assert.deepEqual(r1.duplicates, []);
  assert.ok(keysOf(r1).some((k) => k === 'reel-drop' || k === 'reel-pet'), 'Reel got the clips');
  assert.equal((await row(id)).status, 'active', 'Reel credits nothing');

  // 2. Anvil, the same drop and pet a few seconds later.
  const { POST: moments } = await import('../src/app/api/plugin/moments/route.ts');
  const second = await moments(
    new Request('https://anvilosrs.com/api/plugin/moments', {
      method: 'POST',
      headers: { Authorization: `Bearer tok-${b.rsn}`, 'X-RSN': b.rsn, 'X-Anvil-Plugin-Version': '1.14.0', 'Content-Type': 'application/json' },
      body: JSON.stringify({ moments: [drop('anvil-drop', t + 4000), pet('anvil-pet', t + 4000)] }),
    }),
  );
  assert.equal(second.status, 200);
  const r2 = (await second.json()) as Reply;
  assert.deepEqual([...r2.duplicates].sort(), ['anvil-drop', 'anvil-pet'], 'both seen as what Reel already reported');
  // Credit: Anvil's report settles the race though Reel's claim came first.
  const done = await row(id);
  assert.equal(done.status, 'finished', "a Reel claim never takes an Anvil report's credit");
  assert.equal(done.result, 'opponent');
  // Fan-out once: no second clip, and one chat-feed line for the pet (Reel's).
  assert.ok(!keysOf(r2).some((k) => k === 'anvil-drop' || k === 'anvil-pet'), 'no second clip');
  await new Promise((r) => setTimeout(r, 400));
  const feed = (await db.select().from(s.feedItems).where(eq(s.feedItems.accountId, b.accountId))).map((f) => f.dedupKey);
  assert.equal(feed.filter((k) => k.includes('pet')).length, 1, `one pet line in the feed: ${feed.join(', ')}`);
  assert.ok(!feed.some((k) => k.includes('anvil-')), 'nothing of the duplicate in the feed');
  // Discord: neither route posts (Anvil posts through /api/plugin/notify, Reel never does), so nothing here can post twice.
});

test('Reel backlog: clipped while signed out, sent later; clips only, no chat-feed line, no claim against a live report', async () => {
  const b = await person('BacklogB');
  const { CLIP_DEFAULTS } = await import('../src/lib/clipRules.ts');
  const { mintDeviceToken } = await import('../src/lib/auth.ts');
  await db
    .update(s.users)
    .set({ pluginTokenHash: tokenHash(`tok-${b.rsn}`), notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, on: true, obs: false } }) })
    .where(eq(s.users.id, b.userId));
  await db.update(s.accounts).set({ claimedAt: '2026-01-01 00:00:00' }).where(eq(s.accounts.id, b.accountId));
  const reel = await mintDeviceToken(b.userId, 'reel');
  const t = Date.now() + 1000;
  const pet = (key: string) => ({ kind: 'pet', itemName: 'Pet snakeling', npc: 'Zulrah', source: 'Zulrah', key, at: new Date(t).toISOString() });
  const { POST: event } = await import('../src/app/api/plugin/event/route.ts');
  const res = await event(
    new Request('https://anvilosrs.com/api/plugin/event', {
      method: 'POST',
      headers: { Authorization: `Bearer ${reel}`, 'X-RSN': b.rsn, 'X-Reel-Backlog': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [pet('backlog-pet')] }),
    }),
  );
  assert.equal(res.status, 200);
  const r = (await res.json()) as { clips: { key?: string }[]; replays: { key?: string }[]; duplicates: string[] };
  assert.ok([...r.clips, ...r.replays].some((c) => c.key === 'backlog-pet'), 'its clip is ordered');
  await new Promise((r2) => setTimeout(r2, 400));
  const feed = (await db.select().from(s.feedItems).where(eq(s.feedItems.accountId, b.accountId))).map((f) => f.dedupKey);
  assert.equal(feed.filter((k) => k.includes('pet')).length, 0, 'old news reaches no one’s chat');
  const claimed = await db.select().from(s.pluginEventClaims).where(eq(s.pluginEventClaims.accountId, b.accountId));
  assert.equal(claimed.length, 0, 'nothing claimed against a live report');
});

test('Reel backlog clip: fits whole or is refused with the bytes free, never by expiring older clips', async () => {
  const b = await person('BacklogClip');
  const { clipBacklogFits, clipStorageUsage } = await import('../src/lib/clipStorage.ts');
  const quota = (await clipStorageUsage(b.userId)).quota;
  await db.insert(s.clips).values({ userId: b.userId, accountId: b.accountId, saveAt: new Date(), tokenHash: `backlog-${b.userId}`, videoKey: 'clips/x.mp4', videoBytes: quota - 1000 });
  assert.deepEqual(await clipBacklogFits(b.userId, 500), { ok: true });
  assert.deepEqual(await clipBacklogFits(b.userId, 5000), { ok: false, room: 1000 });
  assert.equal((await db.select().from(s.clips).where(eq(s.clips.userId, b.userId))).length, 1, 'nothing expired');
});
