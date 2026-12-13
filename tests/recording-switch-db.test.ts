// The "Recording and live (beta)" switch against a real database (lib/recordingSwitch): the default per
// environment, staff and testers keeping the module while it is off, the gates on pages and site APIs,
// the plugin endpoints backing off quietly, and the /staff switch (root only, audit-logged).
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
  assert.equal((await page(member, () => LiveNow())).json.type, 'RecordingComingSoon');
  assert.equal((await page(member, () => Replays())).json.type, 'RecordingComingSoon');
  assert.notEqual((await page(staff, () => LiveNow())).json.type, 'RecordingComingSoon');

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
    ['voice/live/ticket', (u: number) => callRoute(ticket.GET as never, { userId: u, method: 'GET' })],
    ['replays/sessions', (u: number) => callRoute(sessions.GET as never, { userId: u, method: 'GET' })],
  ] as const) {
    const off = await call(member);
    assert.equal(off.status, 403, `${name} for a player`);
    assert.equal(off.json.error, 'recording_off', name);
    const ok = await call(staff);
    assert.notEqual(ok.json.error, 'recording_off', `${name} for staff`);
  }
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
