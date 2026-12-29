// The plugin's live push end to end: migration 0149's triggers announce writes on NOTIFY
// 'anvil_push'; lib/push/views builds what moved ONCE (the team's share of the config route's own
// reading); push/server.ts sends that to every subscribed plugin over a ticketed WebSocket.
//
// Run: npx tsx --test tests/plugin-push-notify.test.ts   (needs the test Postgres, see helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import WebSocket from 'ws';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';
import { internalSecret, signTicket, ticketKey } from '../src/lib/push/ticket.ts';

const DB = useTestDatabase('plugin-push-notify');
const PORT = 31_000 + Math.floor(Math.random() * 1_000);

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let views: typeof import('../src/lib/push/views.ts');
let enrolled: typeof import('../src/lib/pluginConfigEnrolled.ts');
let clanCtx: typeof import('../src/lib/clanContext.ts');
let listener: pg.Client;
let site: http.Server;
let server: ChildProcess;
const heard: { k: string; e: number; t: number | null; i: number | null; x?: number | null; p?: number[] | null }[] = [];
const ticketAsks: { url: string; auth: string; rsn: string }[] = [];
let ticketAnswer: () => { status: number; body?: string } = () => ({ status: 404 });
let ids: { clan: number; event: number; red: number; blue: number; teamTile: number; soloTile: number; soloKill: number; me: number; mate: number };

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  views = await import('../src/lib/push/views.ts');
  enrolled = await import('../src/lib/pluginConfigEnrolled.ts');
  clanCtx = await import('../src/lib/clanContext.ts');
  listener = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await listener.connect();
  listener.on('notification', (n) => heard.push(JSON.parse(n.payload!)));
  await listener.query('LISTEN anvil_push');

  const [clan] = await addHosts({ slug: 'push', name: 'Push Clan', inGameName: 'Push' });
  const [event] = await db.insert(s.events).values({ clanId: clan.id, name: 'Live Bingo', boardSize: 3, tilesRevealed: 1 }).returning();
  const [red] = await db.insert(s.teams).values({ eventId: event.id, name: 'Red', color: '#f00' }).returning();
  const [blue] = await db.insert(s.teams).values({ eventId: event.id, name: 'Blue', color: '#00f' }).returning();
  const [teamTile] = await db.insert(s.tiles).values({
    eventId: event.id, position: 0, label: 'Zulrah uniques', tileType: 'drop', trackedItemIds: '[12922,12932]', requiredAmount: 5,
  }).returning();
  const [soloTile] = await db.insert(s.tiles).values({
    eventId: event.id, position: 1, label: 'Solo scales', tileType: 'drop', trackedItemIds: '[12934]', requiredAmount: 3, trackingMode: 'solo',
  }).returning();
  const [soloKill] = await db.insert(s.tiles).values({
    eventId: event.id, position: 2, label: 'Solo Vorkath', tileType: 'kill', requiredAmount: 10, trackingMode: 'solo',
  }).returning();
  const [me] = await db.insert(s.eventParticipants).values({ eventId: event.id, teamId: red.id, name: 'Redman' }).returning();
  const [mate] = await db.insert(s.eventParticipants).values({ eventId: event.id, teamId: red.id, name: 'Redmate' }).returning();
  ids = { clan: clan.id, event: event.id, red: red.id, blue: blue.id, teamTile: teamTile.id, soloTile: soloTile.id, soloKill: soloKill.id, me: me.id, mate: mate.id };

  // The site, as far as the push server sees it: the internal view route, behind its secret.
  const secret = internalSecret('test-secret');
  site = http.createServer(async (req, res) => {
    // The ticket route, as a direct socket's push server asks it (acceptDirect): the test decides.
    if ((req.url ?? '').includes('/api/plugin/push/ticket')) {
      ticketAsks.push({ url: req.url ?? '', auth: String(req.headers.authorization ?? ''), rsn: String(req.headers['x-rsn'] ?? '') });
      const a = ticketAnswer();
      res.writeHead(a.status, { 'content-type': 'application/json' });
      res.end(a.body ?? '');
      return;
    }
    // Any plugin API route, as a tunnelled request reaches it (lib/push/tunnel): says what it was sent.
    if ((req.url ?? '').includes('/api/plugin/echo')) {
      let body = '';
      for await (const c of req) body += c;
      const h = req.headers;
      res.writeHead(req.url!.includes('status=201') ? 201 : 200, { 'content-type': 'application/json', etag: '"e1"' });
      res.end(JSON.stringify({ method: req.method, url: req.url, auth: h.authorization ?? null, rsn: h['x-rsn'] ?? null, world: h['x-world-types'] ?? null, secret: h['x-secret-thing'] ?? null, body }));
      return;
    }
    const key = new URL(req.url ?? '/', 'http://site').searchParams.get('key') ?? '';
    const view = req.headers['x-push-secret'] === secret ? await views.pushView(key) : null;
    res.writeHead(view ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(view ?? { error: 'Not found' }));
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));

  server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'push/server.ts'], {
    env: {
      ...process.env,
      PUSH_PORT: String(PORT),
      PLAYER_SESSION_SECRET: 'test-secret',
      SITE_INTERNAL_URL: `http://127.0.0.1:${(site.address() as AddressInfo).port}`,
      PUSH_MIN_GAP_MS: '200',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve) => server.stdout!.on('data', (d) => String(d).includes('push.db-listening') && resolve()));
});

after(async () => {
  server?.kill('SIGTERM');
  site?.close();
  await listener?.end();
  await pool.end();
  await dropDatabase(DB);
});

/** Wait for the listener to catch up, then take what it heard. */
async function drain(): Promise<typeof heard> {
  await new Promise((r) => setTimeout(r, 100));
  return heard.splice(0).map(({ x, p, ...rest }) => ({ ...rest, ...(x != null ? { x } : {}), ...(p != null ? { p } : {}) }));
}

test('a submission announces its event, team and tile', async () => {
  await drain();
  await db.insert(s.submissions).values({ tileId: ids.teamTile, teamId: ids.red, playerId: ids.me, amount: 2 });
  assert.deepEqual(await drain(), [{ k: 'submissions', e: ids.event, t: ids.red, i: ids.teamTile }]);
});

test('a tile edit is event-wide; an update that changes nothing is silent', async () => {
  await drain();
  await db.update(s.tiles).set({ label: 'Zulrah uniques!' }).where(eq(s.tiles.id, ids.teamTile));
  await db.update(s.tiles).set({ label: 'Zulrah uniques!' }).where(eq(s.tiles.id, ids.teamTile));
  assert.deepEqual(await drain(), [{ k: 'tiles', e: ids.event, t: null, i: null }]);
});

test("a participant's stats refresh speaks to their team only; bookkeeping columns stay quiet", async () => {
  await drain();
  await db.update(s.eventParticipants).set({ cachedStats: '{"zulrah":5}' }).where(eq(s.eventParticipants.id, ids.mate));
  await db.update(s.eventParticipants).set({ lastStatsFetch: new Date().toISOString() }).where(eq(s.eventParticipants.id, ids.mate));
  assert.deepEqual(await drain(), [{ k: 'event_participants', e: ids.event, t: ids.red, i: null }]);
});

test('leaving a team names it (x) so its listeners re-ticket; a pick from the pool names none', async () => {
  const [temp] = await db.insert(s.eventParticipants).values({ eventId: ids.event, name: 'Mover' }).returning();
  await drain();
  await db.update(s.eventParticipants).set({ teamId: ids.blue }).where(eq(s.eventParticipants.id, temp.id));
  await db.update(s.eventParticipants).set({ teamId: ids.red }).where(eq(s.eventParticipants.id, temp.id));
  await db.delete(s.eventParticipants).where(eq(s.eventParticipants.id, temp.id));
  assert.deepEqual(await drain(), [
    { k: 'event_participants', e: ids.event, t: null, i: null },
    { k: 'event_participants', e: ids.event, t: null, i: null, x: ids.blue },
    { k: 'event_participants', e: ids.event, t: null, i: null, x: ids.red },
  ]);
});

test('seating, moving and unseating a person names them (p), so their own plugin re-tickets at once', async () => {
  const [pl] = await db.insert(s.players).values({ displayName: 'Denoverse' }).returning();
  const [acct] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: 'Denoverse', rsnNormalized: 'denoverse' }).returning();
  const [person] = await db.insert(s.users).values({ playerId: pl.id, displayName: 'Deno', discordId: '99300000000000001' }).returning();
  await drain();
  const [seat] = await db.insert(s.eventParticipants).values({ eventId: ids.event, name: 'Denoverse', accountId: acct.id, teamId: ids.red }).returning();
  await db.update(s.eventParticipants).set({ cachedStats: '{"zulrah":1}' }).where(eq(s.eventParticipants.id, seat.id));
  await db.update(s.eventParticipants).set({ teamId: ids.blue }).where(eq(s.eventParticipants.id, seat.id));
  await db.delete(s.eventParticipants).where(eq(s.eventParticipants.id, seat.id));
  assert.deepEqual(await drain(), [
    { k: 'event_participants', e: ids.event, t: null, i: null, p: [person.id] },
    { k: 'event_participants', e: ids.event, t: ids.red, i: null },
    { k: 'event_participants', e: ids.event, t: null, i: null, x: ids.red, p: [person.id] },
    { k: 'event_participants', e: ids.event, t: null, i: null, x: ids.blue, p: [person.id] },
  ]);
});

test("the team view plus my own numbers is exactly my config's progress", async () => {
  await db.insert(s.submissions).values([
    { tileId: ids.teamTile, teamId: ids.red, playerId: ids.mate, amount: 1 },
    { tileId: ids.soloTile, teamId: ids.red, playerId: ids.me, amount: 1 },
    { tileId: ids.soloTile, teamId: ids.red, playerId: ids.mate, amount: 2 },
    { tileId: ids.soloKill, teamId: ids.red, playerId: ids.me, amount: 4 },
    { tileId: ids.soloKill, teamId: ids.red, playerId: ids.mate, amount: 7 },
  ]);
  const view = (await views.pushView(`team:${ids.event}:${ids.red}`)) as {
    config: {
      trackedDrops: { tileId: number; currentAmount: number }[];
      trackedKills: { tileId: number; currentAmount: number }[];
      panel?: unknown;
      codeword?: unknown;
    };
    board?: unknown;
    at: string;
    members: Record<number, { c: Record<number, number> }>;
  };
  const amounts = (rows: { tileId: number; currentAmount: number }[]) => Object.fromEntries(rows.map((d) => [d.tileId, d.currentAmount]));
  // A drop pool reads the team's total even on Solo; a Solo kill tile is each member's own count.
  assert.deepEqual(amounts(view.config.trackedDrops), { [ids.teamTile]: 3, [ids.soloTile]: 3 });
  assert.deepEqual(amounts(view.config.trackedKills), { [ids.soloKill]: 0 }, 'left to each member');
  assert.deepEqual(view.members[ids.me].c, { [ids.soloKill]: 4 });
  assert.deepEqual(view.members[ids.mate].c, { [ids.soloKill]: 7 });
  assert.equal(view.config.codeword, undefined, 'nothing of one caller rides a team view');
  assert.equal(view.board, undefined, 'no board: the panel is a site view, fetched when this arrives');
  assert.equal(view.config.panel, undefined);
  assert.ok(view.at, 'stamped, so a rebuild always goes out');

  // What the plugin does with it: its own numbers over the team's, then compared with its own config.
  const overlay = (rows: { tileId: number; currentAmount: number }[]) =>
    rows.map((r) => ({ ...r, currentAmount: view.members[ids.me].c[r.tileId] ?? r.currentAmount }));
  const clan = (await clanCtx.resolveClanById(ids.clan))!;
  const own = await enrolled.buildEnrolledConfig({
    eventId: ids.event,
    teamId: ids.red,
    clan,
    viewer: { playerId: ids.me, userId: null, rsn: 'Redman', request: new Request('http://site/api/plugin/config') },
  });
  assert.ok(own.ok);
  const body = own.body as unknown as typeof view.config;
  assert.deepEqual(amounts(overlay(view.config.trackedDrops)), amounts(body.trackedDrops));
  assert.deepEqual(amounts(overlay(view.config.trackedKills)), amounts(body.trackedKills));
});

test('the push server sends my team its view, then just the count when a teammate scores', async () => {
  const url = `ws://127.0.0.1:${PORT}/api/plugin/push/ws`;
  const refused = await new Promise<number>((resolve) => {
    const ws = new WebSocket(url);
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => resolve(101));
  });
  assert.equal(refused, 401);

  const connect = (teamId: number) => {
    const { ticket } = signTicket({ userId: 1, eventIds: [ids.event], teamId }, ticketKey('test-secret'), Date.now());
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${ticket}` } });
    const got: { t: string; teamId?: number; tileId?: number; c?: Record<string, number>; config?: { trackedDrops: { tileId: number; currentAmount: number }[] } }[] = [];
    ws.on('message', (m) => got.push(JSON.parse(String(m))));
    return { ws, got };
  };
  const red = connect(ids.red);
  const blue = connect(ids.blue);
  await waitFor(() => red.got.length >= 2 && blue.got.length >= 2);
  assert.deepEqual(red.got.map((m) => m.t), ['hello', 'team']);
  assert.equal(red.got[1].teamId, ids.red);
  assert.equal(blue.got[1].teamId, ids.blue);
  const teamTile = (m: (typeof red.got)[number]) => m.config!.trackedDrops.find((d) => d.tileId === ids.teamTile)!.currentAmount;
  assert.equal(teamTile(red.got[1]), 3);

  await db.insert(s.submissions).values({ tileId: ids.teamTile, teamId: ids.red, playerId: ids.mate, amount: 1 });
  // Only a count moved, so red gets just that count, not its whole view again.
  await waitFor(() => red.got.some((m) => m.t === 'counts' && m.c?.[ids.teamTile] === 4) && blue.got.some((m) => m.t === 'tile'));
  assert.equal(red.got.filter((m) => m.t === 'team').length, 1, 'the whole view went out once, on connect');
  assert.ok(red.got.some((m) => m.t === 'tile' && m.tileId === ids.teamTile), 'the tracker moves too');
  assert.equal(blue.got.filter((m) => m.t === 'team').length, 1, "the other team's view didn't change, so it wasn't resent");
  red.ws.close();
  blue.ws.close();
});

test('a browser brings a web ticket in the address and hears rows, no views; a plugin ticket may not come that way', async () => {
  const url = `ws://127.0.0.1:${PORT}/api/plugin/push/ws`;
  const k = ticketKey('test-secret');
  const status = (target: string, headers?: Record<string, string>) =>
    new Promise<number>((resolve) => {
      const ws = new WebSocket(target, headers ? { headers } : undefined);
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => {
        resolve(101);
        ws.close();
      });
    });
  const plugin = signTicket({ userId: 1, eventIds: [ids.event], teamId: ids.red, rows: true }, k, Date.now()).ticket;
  assert.equal(await status(`${url}?ticket=${encodeURIComponent(plugin)}`), 401, 'a plugin ticket only in the header');
  assert.equal(await status(url, { Authorization: `Bearer ${plugin}` }), 101, 'the plugin path as before');
  assert.equal(await status(`${url}?ticket=not.valid`), 401);

  const web = signTicket({ userId: 77, eventIds: [ids.event], teamId: null, rows: true, web: true, teamIds: [ids.blue] }, k, Date.now()).ticket;
  const ws = new WebSocket(`${url}?ticket=${encodeURIComponent(web)}`);
  const got: { t: string; n?: string }[] = [];
  ws.on('message', (m) => got.push(JSON.parse(String(m))));
  await waitFor(() => got.length >= 1);
  assert.deepEqual(got, [{ t: 'hello' }]);
  await pool.query(`select pg_notify('anvil_push', $1)`, [JSON.stringify({ k: 'rows', e: ids.event, t: ids.red, m: { t: 'rows', n: 'red' } })]);
  await pool.query(`select pg_notify('anvil_push', $1)`, [JSON.stringify({ k: 'rows', e: ids.event, t: ids.blue, m: { t: 'rows', n: 'blue' } })]);
  await pool.query(`select pg_notify('anvil_push', $1)`, [JSON.stringify({ k: 'rows', e: ids.event, m: { t: 'rows', n: 'board' } })]);
  await db.insert(s.submissions).values({ tileId: ids.teamTile, teamId: ids.red, playerId: ids.mate, amount: 1 });
  await waitFor(() => got.length >= 3);
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(got.map((m) => m.n ?? m.t), ['hello', 'blue', 'board'], 'its granted team and the board; no other team, no views');
  ws.close();
});

async function waitFor(ok: () => boolean, ms = 5_000) {
  const until = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('a direct plugin socket: the push server fetches its ticket on the box, renews it in place, and lets go when refused', async () => {
  const tkey = ticketKey('test-secret');
  // Ends 61.5s out: the renewal (a minute ahead) comes 1.5s after connecting.
  const answer = (teamId: number) => () => ({
    status: 200,
    body: JSON.stringify({ ticket: signTicket({ userId: 4242, eventIds: [ids.event], teamId, me: true }, tkey, Date.now(), 61_500).ticket }),
  });
  ticketAnswer = answer(ids.red);
  ticketAsks.length = 0;
  const path = '/c/push/api/plugin/push/ticket?flair=1&me=1&rows=1';
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/plugin/push/ws`, {
    headers: { authorization: 'Bearer plugin-token', 'x-anvil-ticket-path': path, 'x-rsn': 'Redman', 'x-secret-thing': 'never forwarded' },
  });
  const got: string[] = [];
  let closed: number | null = null;
  ws.on('message', (m) => got.push(String(m)));
  ws.on('close', (c) => (closed = c));
  await new Promise<void>((r, j) => (ws.once('open', () => r()), ws.once('error', j)));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(JSON.parse(got[0]).t, 'hello');
  assert.deepEqual(ticketAsks, [{ url: path, auth: 'Bearer plugin-token', rsn: 'Redman' }], 'asked the site once, with its own headers');

  // Renewal moves the team: same socket, new scope, and the plugin is told to read its config.
  ticketAnswer = answer(ids.blue);
  got.length = 0;
  await new Promise((r) => setTimeout(r, 2_000));
  assert.equal(ticketAsks.length, 2, 'renewed once');
  assert.equal(closed, null, 'no reconnect');
  assert.ok(got.includes('{"t":"me"}'), `told to read its config: ${got.join(' ')}`);

  // Refused at the next renewal (signed out): the socket is let go with 4001.
  ticketAnswer = () => ({ status: 401, body: '{"error":"Unauthorized"}' });
  await new Promise((r) => setTimeout(r, 2_000));
  assert.equal(closed, 4001);
});

test('a direct socket is refused when the site refuses, or asks for anything but the ticket route', async () => {
  ticketAnswer = () => ({ status: 401, body: '{}' });
  const status = (path: string) =>
    new Promise<number>((r) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/plugin/push/ws`, { headers: { authorization: 'Bearer x', 'x-anvil-ticket-path': path } });
      ws.on('unexpected-response', (_req, res) => r(res.statusCode ?? 0));
      ws.on('open', () => (ws.close(), r(101)));
      ws.on('error', () => {});
    });
  assert.equal(await status('/api/plugin/push/ticket?me=1'), 401);
  ticketAsks.length = 0;
  assert.equal(await status('/api/internal/push/view?key=team:1:1'), 401);
  assert.equal(await status('/api/plugin/push/ticket/../../internal/push/view'), 401);
  assert.equal(ticketAsks.length, 0, 'never forwarded');
});

test('a direct socket carries the plugin\'s requests to the site and back, with its token only when asked', async () => {
  ticketAnswer = () => ({
    status: 200,
    body: JSON.stringify({ ticket: signTicket({ userId: 4243, eventIds: [ids.event], teamId: ids.red, me: true }, ticketKey('test-secret'), Date.now(), 600_000).ticket }),
  });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/plugin/push/ws`, {
    headers: { authorization: 'Bearer plugin-token', 'x-anvil-ticket-path': '/api/plugin/push/ticket?me=1', 'x-rsn': 'Redman' },
  });
  const replies = new Map<number, Record<string, unknown>>();
  ws.on('message', (m) => {
    const o = JSON.parse(String(m));
    if (o.t === 'r') replies.set(o.i, o);
  });
  await new Promise<void>((r, j) => (ws.once('open', () => r()), ws.once('error', j)));
  const ask = async (q: Record<string, unknown>) => {
    ws.send(JSON.stringify({ t: 'q', ...q }));
    for (let n = 0; n < 50 && !replies.has(q.i as number); n++) await new Promise((r) => setTimeout(r, 20));
    return replies.get(q.i as number)!;
  };

  // A read with the token: the message's own identity headers (this world, now), the socket's token.
  const r1 = await ask({ i: 1, m: 'GET', p: '/c/push/api/plugin/echo?x=1', a: 1, h: { 'X-RSN': 'Redman', 'x-world-types': 'SEASONAL', 'x-secret-thing': 'no' } });
  assert.equal(r1.s, 200);
  assert.deepEqual((r1.h as Record<string, string>).etag, '"e1"');
  const b1 = JSON.parse(r1.b as string);
  assert.deepEqual([b1.method, b1.url, b1.auth, b1.rsn, b1.world, b1.secret], ['GET', '/c/push/api/plugin/echo?x=1', 'Bearer plugin-token', 'Redman', 'SEASONAL', null]);

  // Without "a": no token, as a public read over HTTP would go.
  assert.equal(JSON.parse((await ask({ i: 2, m: 'GET', p: '/api/plugin/echo' })).b as string).auth, null);

  // A write: the body and the site's own status come back.
  const r3 = await ask({ i: 3, m: 'POST', p: '/api/plugin/echo?status=201', a: 1, h: { 'content-type': 'application/json' }, b: '{"kills":3}' });
  assert.equal(r3.s, 201);
  assert.equal(JSON.parse(r3.b as string).body, '{"kills":3}');

  // Not the plugin API, the sign-in or push routes, or a step out of it: never made (s:0, use HTTP).
  for (const [i, p] of [[4, '/api/internal/push/view?key=x'], [5, '/api/plugin/auth/poll'], [6, '/api/plugin/push/ticket'], [7, '/api/plugin/%2E%2E/internal/push/view'], [8, '/api/plugin/../admin'], [10, '/api/plugin/./push/ticket'], [11, '/api/plugin//push/ticket'], [12, '/api/plugin/%2e/push/ticket']] as const) {
    assert.equal((await ask({ i, m: 'GET', p, a: 1 })).s, 0, p);
  }
  assert.equal((await ask({ i: 9, m: 'GET', p: '/api/plugin/echo', b: 'x' })).s, 0, 'a read has no body');
  ws.close();
});
