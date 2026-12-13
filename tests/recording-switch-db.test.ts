// The "Recording and live (beta)" switch against a real database (lib/recordingSwitch): the default per
// environment, staff and testers keeping the module while it is off, the gates on pages and site APIs,
// the plugin endpoints backing off quietly, the live routes added since (Reel browse, Discover, moderation,
// follows and go-live alerts), and the /staff switch (root only, audit-logged).
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/recording-switch-db.test.ts

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isValidElement } from 'react';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('recording-switch');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let sw: typeof import('../src/lib/recordingSwitch.ts');
let ps: typeof import('../src/lib/platformSettings.ts');
let auth: typeof import('../src/lib/auth.ts');
let n = 0;

async function person(platformRole: 'none' | 'support' | 'staff' | 'root' = 'none'): Promise<number> {
  n += 1;
  const [u] = await db.insert(s.users).values({ displayName: `Rec${n}`, platformRole }).returning();
  return u.id;
}

/** Set the stored switch straight in the table and forget the cache, as another server would see it. */
async function stored(value: 'true' | 'false' | null, allow: string | null = null) {
  await ps.setPlatformSetting('recording_enabled', value);
  await ps.setPlatformSetting('recording_allow_users', allow);
  sw.forgetRecordingCache();
}

const bearer = (token: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${token}`, ...extra });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  sw = await import('../src/lib/recordingSwitch.ts');
  ps = await import('../src/lib/platformSettings.ts');
  auth = await import('../src/lib/auth.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

beforeEach(() => sw.forgetRecordingCache());

test('never set: off on production, on on beta', async () => {
  await stored(null);
  const env = { NODE_ENV: process.env.NODE_ENV, ANVIL_APEX_DOMAIN: process.env.ANVIL_APEX_DOMAIN };
  const set = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
  try {
    set('NODE_ENV', 'production');
    set('ANVIL_APEX_DOMAIN', 'anvilosrs.com');
    sw.forgetRecordingCache();
    const prod = await sw.recordingSwitch(true);
    assert.equal(prod.on, false);
    assert.equal(prod.stored, null);
    assert.equal(await sw.recordingOn(null), false);

    set('ANVIL_APEX_DOMAIN', 'beta.anvilosrs.com');
    sw.forgetRecordingCache();
    assert.equal((await sw.recordingSwitch(true)).on, true);
    assert.equal(await sw.recordingOn(null), true);

    // Staff's stored choice wins on either.
    await stored('false');
    assert.equal((await sw.recordingSwitch(true)).on, false, 'stored off on beta');
    set('ANVIL_APEX_DOMAIN', 'anvilosrs.com');
    await stored('true');
    assert.equal((await sw.recordingSwitch(true)).on, true, 'stored on on production');
  } finally {
    set('NODE_ENV', env.NODE_ENV);
    set('ANVIL_APEX_DOMAIN', env.ANVIL_APEX_DOMAIN);
    await stored(null);
  }
});

test('while off, platform staff and listed testers keep it; nobody else does', async () => {
  const member = await person();
  const support = await person('support');
  const root = await person('root');
  const tester = await person();
  await stored('false', String(tester));
  assert.equal(await sw.recordingOn(member), false);
  assert.equal(await sw.recordingOn(null), false, 'nobody (a job)');
  assert.equal(await sw.recordingOn(support), true);
  assert.equal(await sw.recordingOn({ userId: root }), true);
  assert.equal(await sw.recordingOn(tester), true);
  assert.equal(await sw.recordingSwitchOn(), false, 'jobs read the switch alone');
  await stored('true');
  assert.equal(await sw.recordingOn(member), true);
});

test('the switch is read once per cache window, not per request', async () => {
  await stored('true');
  assert.equal(await sw.recordingSwitchOn(), true);
  // Another server turns it off: this one keeps its read until the window ends (or a fresh read).
  await ps.setPlatformSetting('recording_enabled', 'false');
  assert.equal(await sw.recordingSwitchOn(), true, 'cached');
  assert.equal((await sw.recordingSwitch(true)).on, false, 'a fresh read sees it');
  await stored(null);
});

test('pages: off, the module 404s and /live and /replays say coming soon; staff see them', async () => {
  const member = await person();
  const staff = await person('staff');
  await stored('false');
  const page = async (userId: number, render: () => Promise<unknown>) =>
    callRoute(
      async () => {
        try {
          const el = await render();
          const type = isValidElement(el) ? (el.type as { name?: string }).name ?? String(el.type) : null;
          return Response.json({ type });
        } catch (e) {
          return Response.json({ thrown: String((e as { digest?: string }).digest ?? e) });
        }
      },
      { userId, method: 'GET' },
    );

  const { default: LiveNow } = await import('../src/app/live/page.tsx');
  const { default: Replays } = await import('../src/app/replays/page.tsx');
  assert.equal((await page(member, () => LiveNow({ searchParams: Promise.resolve({}) }))).json.type, 'RecordingComingSoon');
  assert.equal((await page(member, () => Replays())).json.type, 'RecordingComingSoon');
  assert.notEqual((await page(staff, () => LiveNow({ searchParams: Promise.resolve({}) }))).json.type, 'RecordingComingSoon');

  const off = await page(member, async () => sw.requireRecording());
  assert.match(String(off.json.thrown), /404/);
  const { default: ReplayPage } = await import('../src/app/replay/[id]/page.tsx');
  const r = await page(member, () => ReplayPage({ params: Promise.resolve({ id: '1' }), searchParams: Promise.resolve({}) }));
  assert.match(String(r.json.thrown), /404/, 'the studio is a 404');
  const { default: Obs } = await import('../src/app/reel/obs/page.tsx');
  assert.match(String((await page(member, () => Obs())).json.thrown), /404/, 'the OBS setup page is a 404');
  const on = await page(staff, async () => sw.requireRecording());
  assert.equal(on.json.thrown, undefined);
  await stored(null);
});

test('site APIs: off, 403 { error: "recording_off" } to players; staff get through', async () => {
  const member = await person();
  const staff = await person('staff');
  await stored('false');
  const mine = await import('../src/app/api/replays/mine/route.ts');
  const live = await import('../src/app/api/live/[key]/route.ts');
  const ticket = await import('../src/app/api/voice/live/ticket/route.ts');
  const sessions = await import('../src/app/api/replays/sessions/route.ts');

  for (const [name, call] of [
    ['replays/mine', (u: number) => callRoute(mine.GET as never, { userId: u, method: 'GET' })],
    ['live/[key]', (u: number) => callRoute(live.GET as never, { userId: u, method: 'GET', params: { key: 'abcdefgh' } })],
    ['replays/sessions', (u: number) => callRoute(sessions.GET as never, { userId: u, method: 'GET' })],
  ] as const) {
    const off = await call(member);
    assert.equal(off.status, 403, `${name} for a player`);
    assert.equal(off.json.error, 'recording_off', name);
    const ok = await call(staff);
    assert.notEqual(ok.json.error, 'recording_off', `${name} for staff`);
  }
  // Voice is dropped (lib/voice/voiceDropped): its routes are not there for anyone, switch or no switch.
  for (const u of [member, staff]) assert.equal((await callRoute(ticket.GET as never, { userId: u, method: 'GET' })).status, 404, 'voice/live/ticket');
  await stored(null);
});

test('plugin endpoints back off quietly while off', async () => {
  const member = await person();
  const staff = await person('staff');
  await stored('false');
  const reelToken = await auth.mintDeviceToken(member, 'reel');
  const staffReel = await auth.mintDeviceToken(staff, 'reel');

  const config = await import('../src/app/api/reel/config/route.ts');
  const got = await callRoute(config.GET as never, { method: 'GET', headers: bearer(reelToken) });
  assert.equal(got.status, 200);
  assert.equal(got.json.recording, false, 'Reel is told recording is not open');
  for (const k of ['replays', 'obs', 'session', 'raids', 'liveWithRec', 'liveLowLatency', 'push']) assert.equal(got.json[k], false, k);
  assert.deepEqual(got.json.kinds, []);
  assert.equal(got.json.pushHost, undefined, 'no push socket for clip orders');
  const start = await callRoute(config.POST as never, { headers: bearer(reelToken), body: { session: true } });
  assert.equal(start.status, 409);
  assert.equal(start.json.error, 'recording_off');
  const forStaff = await callRoute(config.GET as never, { method: 'GET', headers: bearer(staffReel) });
  assert.equal(forStaff.json.recording, true, 'staff keep Reel');

  const replay = await import('../src/app/api/plugin/replay/route.ts');
  const liveBatch = await callRoute(replay.POST as never, { headers: bearer(reelToken, { 'X-Replay-Token': `l${Date.now()}.0.0.abcdefgh` }) });
  assert.equal(liveBatch.status, 409, 'a live batch: dropped, never retried (Reel retries 502 to 504 only)');
  assert.equal(liveBatch.json.error, 'recording_off');
  const backlog = await callRoute(replay.POST as never, { headers: bearer(reelToken, { 'X-Replay-Token': `s${Date.now()}.0.0.0`, 'X-Replay-Backlog': '1' }) });
  assert.equal(backlog.status, 429, 'a backlog chunk: kept on the PC, asked again in an hour');
  assert.match(String(backlog.json.error), /today/, "Reel's hour-long wait keys on 'today'");

  const asset = await import('../src/app/api/plugin/replay/asset/route.ts');
  const a = await callRoute(asset.POST as never, { headers: bearer(reelToken), query: 'kind=img&hash=' + 'a'.repeat(64) });
  assert.equal(a.status, 409);

  const missed = await import('../src/app/api/plugin/clips/missed/route.ts');
  const m = await callRoute(missed.GET as never, { method: 'GET', headers: bearer(reelToken) });
  assert.equal(m.status, 200);
  assert.deepEqual(m.json.clips, []);

  const status = await import('../src/app/api/reel/status/route.ts');
  const st = await callRoute(status.POST as never, { headers: bearer(reelToken), body: { obs: 'ready' } });
  assert.equal(st.status, 204, 'OBS status taken and dropped');
  await stored(null);
});

test('the staff switch: root only, audit-logged, and it takes effect', async () => {
  const support = await person('support');
  const root = await person('root');
  const member = await person();
  await stored('true');
  const route = await import('../src/app/api/staff/recording/route.ts');
  const apex = { host: 'anvilosrs.com' };

  const read = await callRoute(route.GET as never, { userId: support, method: 'GET', headers: apex });
  assert.equal(read.status, 200, 'support reads it');
  assert.equal(read.json.on, true);
  const refused = await callRoute(route.PUT as never, { userId: support, method: 'PUT', headers: apex, body: { on: false } });
  assert.equal(refused.status, 404, 'only root changes it');
  assert.equal((await sw.recordingSwitch(true)).on, true);

  const off = await callRoute(route.PUT as never, { userId: root, method: 'PUT', headers: apex, body: { on: false, allow: `${member}, x` } });
  assert.equal(off.status, 200);
  assert.equal(off.json.on, false);
  assert.deepEqual(off.json.allow, [member]);
  assert.equal(await sw.recordingOn(member), true, 'a listed tester keeps it');

  const { eq } = await import('drizzle-orm');
  const logged = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'platform_recording_switch'));
  assert.equal(logged.length, 1);
  assert.equal(logged[0].actorUserId, root);
  assert.equal(logged[0].clanId, null);
  assert.equal(JSON.parse(logged[0].oldValue ?? '{}').on, true);
  assert.equal(JSON.parse(logged[0].newValue ?? '{}').on, false);
  await stored(null);
});

/** A person with a character, as the live and Reel routes need. */
async function streamer(platformRole: 'none' | 'staff' = 'none') {
  n += 1;
  const rsn = `RecLive${n}`;
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [u] = await db.insert(s.users).values({ displayName: rsn, playerId: pl.id, platformRole }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
  return { userId: u.id, accountId: a.id, rsn };
}

/** A public stream running now. */
async function liveNow(who: { userId: number; accountId: number }) {
  n += 1;
  const now = Date.now();
  const [row] = await db
    .insert(s.replayStreams)
    .values({
      key: `r${String(n).padStart(21, '0')}`,
      userId: who.userId,
      accountId: who.accountId,
      clientKey: now - 60_000 + n,
      visibility: 'public',
      delayMs: 0,
      startedAt: new Date(now - 60_000),
      firstMs: now - 60_000,
      lastMs: now,
      lastSeenAt: new Date(now),
    })
    .returning();
  return row;
}

test('Reel browse (#1062): off, empty Live and Clips lists, no thumbnail and no live of my own; staff get through', async () => {
  const member = await streamer();
  const staff = await streamer('staff');
  const other = await streamer();
  await liveNow(member);
  await liveNow(staff);
  await liveNow(other);
  await stored('false');
  const memberReel = await auth.mintDeviceToken(member.userId, 'reel');
  const staffReel = await auth.mintDeviceToken(staff.userId, 'reel');

  const live = await import('../src/app/api/reel/live/route.ts');
  const off = await callRoute(live.GET as never, { method: 'GET', headers: bearer(memberReel), query: 'scope=everyone' });
  assert.equal(off.status, 200, 'Live tab: 200, not an error Reel would show');
  assert.deepEqual(off.json.items, []);
  assert.equal(off.json.next, null);
  const on = await callRoute(live.GET as never, { method: 'GET', headers: bearer(staffReel), query: 'scope=everyone' });
  assert.equal(on.status, 200);
  assert.ok((on.json.items as unknown[]).length >= 1, 'staff see who is live');

  const clips = await import('../src/app/api/reel/clips/route.ts');
  const c = await callRoute(clips.GET as never, { method: 'GET', headers: bearer(memberReel), query: 'scope=explore' });
  assert.equal(c.status, 200);
  assert.deepEqual(c.json.items, []);
  assert.equal(c.json.next, null);
  const cs = await callRoute(clips.GET as never, { method: 'GET', headers: bearer(staffReel), query: 'scope=explore' });
  assert.equal(cs.status, 200);
  assert.ok(Array.isArray(cs.json.items));

  const thumb = await import('../src/app/api/reel/clips/[id]/thumb/route.ts');
  const t = await callRoute(thumb.GET as never, { method: 'GET', headers: bearer(memberReel), params: { id: '1' } });
  assert.equal(t.status, 404, 'no still while off');

  const me = await import('../src/app/api/reel/me/live/route.ts');
  const mine = await callRoute(me.GET as never, { method: 'GET', headers: bearer(memberReel) });
  assert.equal(mine.status, 200);
  assert.equal(mine.json.live, null, 'no live of my own while off, though a stream row exists');
  const staffMine = await callRoute(me.GET as never, { method: 'GET', headers: bearer(staffReel) });
  assert.notEqual(staffMine.json.live, null, 'staff see their own stream');

  // The Discover line in Reel's config: never a live or voice tip while off.
  const config = await import('../src/app/api/reel/config/route.ts');
  const got = await callRoute(config.GET as never, { method: 'GET', headers: bearer(memberReel) });
  assert.equal(got.json.recording, false);
  assert.ok(got.json.tip, 'a Discover line still goes');
  assert.doesNotMatch(String((got.json.tip as { url: string }).url), /^\/live/);
  await stored(null);
});

test('Reel Discover line: no live or voice tip while off, whatever the day', async () => {
  const { discoverTip } = await import('../src/lib/reelBrowseRules.ts');
  const offUrls = new Set<string>();
  const onUrls = new Set<string>();
  for (let day = 0; day < 8; day++) {
    offUrls.add(discoverTip(true, day, false).url);
    onUrls.add(discoverTip(true, day).url);
  }
  assert.ok(![...offUrls].some((u) => u.startsWith('/live')), [...offUrls].join(','));
  assert.ok([...onUrls].some((u) => u.startsWith('/live')), 'on: the live tips are in the rotation');
});

test('Discover tips (#1064): off, no Reel, live or voice tip for players; staff still get them', async () => {
  const member = await person();
  const staff = await person('staff');
  await stored('false');
  const dv = await import('../src/lib/discover.ts');
  const keys = async (userId: number) => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const t = await dv.discoverTipFor(userId);
      if (t) seen.add(t.tip.key);
      await dv.nextDiscoverTip(userId);
    }
    return [...seen];
  };
  const off = await keys(member);
  assert.ok(off.length > 0, 'other tips still show');
  assert.deepEqual(off.filter((k) => sw.isRecordingTip(k)), [], `no recording tip: ${off.join(',')}`);
  const on = await keys(staff);
  assert.ok(on.some((k) => sw.isRecordingTip(k)), `staff keep them: ${on.join(',')}`);
  await stored(null);
});

test('live moderation and viewer routes (#1065, #1066): off, 403 recording_off for players; staff get through', async () => {
  const member = await person();
  const staff = await person('staff');
  await stored('false');
  const end = await import('../src/app/api/live/[key]/end/route.ts');
  const mod = await import('../src/app/api/live/[key]/mod/route.ts');
  const report = await import('../src/app/api/live/[key]/report/route.ts');
  const afterR = await import('../src/app/api/live/[key]/after/route.ts');
  const followKey = await import('../src/app/api/live/[key]/follow/route.ts');
  const alerts = await import('../src/app/api/live/alerts/route.ts');
  const follow = await import('../src/app/api/live/follow/route.ts');
  // The watch page's push socket pass (lib/push/liveRoom): the feed's own checks, the switch first.
  const pushTicket = await import('../src/app/api/live/[key]/push/route.ts');
  const feed = await import('../src/app/api/live/[key]/feed/route.ts');
  // Chat polls (lib/livePolls): read and every act.
  const poll = await import('../src/app/api/live/[key]/poll/route.ts');
  const key = { key: 'abcdefgh' };

  for (const [name, call] of [
    ['live/[key]/end', (u: number) => callRoute(end.POST as never, { userId: u, params: key, body: {} })],
    ['live/[key]/mod GET', (u: number) => callRoute(mod.GET as never, { userId: u, method: 'GET', params: key })],
    ['live/[key]/mod POST', (u: number) => callRoute(mod.POST as never, { userId: u, params: key, body: {} })],
    ['live/[key]/report', (u: number) => callRoute(report.POST as never, { userId: u, params: key, body: {} })],
    ['live/[key]/after', (u: number) => callRoute(afterR.GET as never, { userId: u, method: 'GET', params: key })],
    ['live/[key]/follow', (u: number) => callRoute(followKey.POST as never, { userId: u, params: key, body: {} })],
    ['live/alerts', (u: number) => callRoute(alerts.POST as never, { userId: u, body: { on: false } })],
    ['live/follow', (u: number) => callRoute(follow.POST as never, { userId: u, body: {} })],
    ['live/[key]/push', (u: number) => callRoute(pushTicket.GET as never, { userId: u, method: 'GET', params: key })],
    ['live/[key]/feed', (u: number) => callRoute(feed.GET as never, { userId: u, method: 'GET', params: key })],
    ['live/[key]/poll GET', (u: number) => callRoute(poll.GET as never, { userId: u, method: 'GET', params: key })],
    ['live/[key]/poll POST', (u: number) => callRoute(poll.POST as never, { userId: u, params: key, body: { action: 'vote', pollId: 1, answer: 0 } })],
  ] as const) {
    const off = await call(member);
    assert.equal(off.status, 403, `${name} for a player`);
    assert.equal(off.json.error, 'recording_off', name);
    const ok = await call(staff);
    assert.notEqual(ok.json.error, 'recording_off', `${name} for staff`);
  }
  await stored(null);
});

test('go-live alerts (#1066): none while off, except from a staff streamer to followers who keep the module', async () => {
  const member = await streamer();
  const staff = await streamer('staff');
  const fan = await person();
  const staffFan = await person('support');
  await db.insert(s.liveFollows).values([
    { followerId: fan, streamerId: member.userId },
    { followerId: fan, streamerId: staff.userId },
    { followerId: staffFan, streamerId: staff.userId },
  ]);
  const a = await liveNow(member);
  const b = await liveNow(staff);
  await stored('false');
  const lf = await import('../src/lib/liveFollow.ts');
  assert.equal(await lf.alertFollowers(a.key), 0, 'off: nobody is told');
  assert.equal(await lf.alertFollowers(b.key), 1, 'a staff streamer alerts only the follower who keeps the module');
  const { and, eq } = await import('drizzle-orm');
  const told = await db.select().from(s.userNotices).where(and(eq(s.userNotices.userId, fan)));
  assert.equal(told.length, 0, 'the player following them hears nothing while off');
  await stored(null);
});

// ── No dead references while off ─────────────────────────────────────────────────────────────────
// Anvil Reel isn't on the Plugin Hub until the module opens: with the switch off, the public pages and
// guides a player reads may not name it, nor link to /live, /replays or the clips guide.

/**
 * Server components resolved by hand (async ones awaited), then everything rendered to HTML. A client
 * component is rendered on its own where it can be (hooks work there); one that needs the app router
 * is read through its props instead. notFound() and redirect() pass through.
 */
async function resolveTree(node: unknown): Promise<unknown> {
  const { createElement, isValidElement: isEl } = await import('react');
  if (Array.isArray(node)) return Promise.all(node.map(resolveTree));
  if (!isEl(node)) return node;
  const el = node as React.ReactElement<Record<string, unknown>>;
  const props = el.props ?? {};
  if (typeof el.type === 'function' && !(el.type as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent) {
    let out: unknown;
    try {
      out = (el.type as (p: unknown) => unknown)(props);
    } catch (e) {
      if (String((e as { digest?: string }).digest ?? '').startsWith('NEXT_')) throw e;
      // A client component with hooks: rendered below as it is, its children resolved first.
      return createElement(el.type, { ...props, key: el.key }, ...(props.children === undefined ? [] : [(await resolveTree(props.children)) as React.ReactNode]));
    }
    return resolveTree(await out);
  }
  if (props.children === undefined) return el;
  return createElement(el.type as string, { ...props, key: el.key }, (await resolveTree(props.children)) as React.ReactNode);
}

/** Every string and link in a resolved tree: rendered HTML where React can, the props otherwise. */
async function pageText(node: unknown): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { isValidElement: isEl } = await import('react');
  const resolved = await resolveTree(node);
  const walk = (n: unknown): string => {
    if (n == null || typeof n === 'boolean') return '';
    if (typeof n === 'string' || typeof n === 'number') return String(n);
    if (Array.isArray(n)) return n.map(walk).join(' ');
    if (isEl(n)) {
      try {
        return renderToStaticMarkup(n as React.ReactElement);
      } catch {
        const p = ((n as React.ReactElement).props ?? {}) as Record<string, unknown>;
        return Object.values(p).map(walk).join(' ');
      }
    }
    if (typeof n === 'object') return Object.values(n as Record<string, unknown>).map(walk).join(' ');
    return '';
  };
  return walk(resolved);
}

const DEAD = [/\bReel\b/, /(href="|\()\/(c\/[a-z0-9-]+\/)?live\b/, /(href="|\()\/(c\/[a-z0-9-]+\/)?replays\b/, /\/live\/voice/, /\/guide\/(?:[a-z-]+\/)?clips\b/];

function assertNoDeadRefs(name: string, html: string) {
  for (const re of DEAD) assert.doesNotMatch(html, re, `${name}: ${re} while recording is off`);
}

test('switch off: the public pages and guides name no Anvil Reel and link to no live, replays or clips guide', async () => {
  const member = await person();
  const staff = await person('staff');
  await stored('false');
  const { apexDomain } = await import('../src/lib/clanContext.ts');
  const apex = { host: apexDomain() || 'anvilosrs.com' };
  const [clan] = await db.insert(s.clans).values({ slug: 'recoff', name: 'Rec Off' }).returning();
  const render = async (userId: number | undefined, make: () => Promise<unknown> | unknown, slug?: string) =>
    callRoute(
      async () => {
        try {
          return Response.json({ html: await pageText(await make()) });
        } catch (e) {
          return Response.json({ thrown: String((e as { digest?: string }).digest ?? (e as Error).stack ?? e) });
        }
      },
      { userId, method: 'GET', ...(slug ? { slug } : { headers: apex }) },
    );

  const { default: Home } = await import('../src/app/page.tsx');
  const { default: GuideIndex } = await import('../src/app/guide/_pages/GuideIndex.tsx');
  const { default: PluginGuide } = await import('../src/app/guide/_pages/PluginGuide.tsx');
  const { default: SidePanelGuide } = await import('../src/app/guide/_pages/SidePanelGuide.tsx');
  const { default: ClipsGuide } = await import('../src/app/guide/_pages/ClipsGuide.tsx');
  const { default: InGame } = await import('../src/app/settings/in-game/page.tsx');
  const { NotificationGroups } = await import('../src/app/settings/_parts/notifications.tsx');

  const pages: [string, number | undefined, () => unknown, string?][] = [
    ['home, signed out', undefined, () => Home({ searchParams: Promise.resolve({}) })],
    ['home, signed in', member, () => Home({ searchParams: Promise.resolve({}) })],
    ['clan home', member, () => Home({ searchParams: Promise.resolve({}) }), clan.slug],
    ['guide index', undefined, () => GuideIndex({ lang: 'en' })],
    ['guide index (de)', undefined, () => GuideIndex({ lang: 'de' })],
    ['plugin guide', undefined, () => PluginGuide({ lang: 'en' })],
    ['plugin guide (ja)', undefined, () => PluginGuide({ lang: 'ja' })],
    ['side panel guide', undefined, () => SidePanelGuide({ lang: 'en' })],
    ['side panel guide (fr)', undefined, () => SidePanelGuide({ lang: 'fr' })],
    ['settings, in game', member, () => InGame()],
    ['settings, notifications', member, () => NotificationGroups()],
  ];
  for (const [name, userId, make, slug] of pages) {
    const r = await render(userId, make, slug);
    assert.equal(r.json.thrown, undefined, `${name} rendered: ${String(r.json.thrown).slice(0, 400)}`);
    const html = String(r.json.html);
    assert.ok(html.length > 200, `${name} rendered something`);
    assertNoDeadRefs(name, html);
  }

  // The clips guide is Anvil Reel's: a 404 while off.
  const clips = await render(undefined, () => ClipsGuide({ lang: 'en' }));
  assert.match(String(clips.json.thrown), /404/);

  // Staff keep it: the same pages show Reel again, so the check above is not vacuous.
  const plugin = await render(staff, () => PluginGuide({ lang: 'en' }));
  assert.match(String(plugin.json.html), /Anvil Reel/, 'staff see the Reel paragraph');
  const panel = await render(staff, () => SidePanelGuide({ lang: 'en' }));
  assert.match(String(panel.json.html), /Anvil Reel/, 'staff see the Discover card');
  const index = await render(staff, () => GuideIndex({ lang: 'en' }));
  assert.match(String(index.json.html), /\/guide\/clips/, 'staff see the clips guide card');

  // The sitemap and llms.txt: no module page or guide while off.
  const { default: sitemap } = await import('../src/app/sitemap.ts');
  const urls = (await sitemap()).map((u) => new URL(u.url).pathname);
  assert.ok(urls.some((u) => u.startsWith('/guide/')), 'guides are listed');
  for (const u of urls) assert.ok(!sw.isRecordingSitePath(u), `sitemap lists ${u} while off`);
  const llms = await import('../src/app/llms.txt/route.ts');
  assertNoDeadRefs('llms.txt', await (await llms.GET()).text());

  await stored('true');
  const on = (await sitemap()).map((u) => new URL(u.url).pathname);
  assert.ok(on.includes('/guide/clips'), 'on: the clips guide is in the sitemap');
  await stored(null);
});
