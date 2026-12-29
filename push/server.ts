// ─────────────────────────────────────────────────────────────────────────────────────────────────
// anvil-push: the plugin's live channel. Postgres NOTIFY 'anvil_push' (migration 0149's triggers and
// lib/pushNotify) says what moved; src/lib/push/hub asks the site for each affected view ONCE
// (api/internal/push/view → lib/push/views) and sends that same text to every plugin subscribed to it.
// It holds no state worth keeping and does no auth of its own beyond checking the ticket the site
// signed (src/lib/push/ticket), so it can restart at any time: plugins reconnect and get it all again.
//
// Its own container, off the site image (Dockerfile copies push/ and src/lib/push/):
//   node --experimental-strip-types push/server.ts
// so a blue-green site deploy doesn't drop every socket. It is blue-green itself too (Anvil.Infra
// deploy.sh step 7, caddy/site-upstreams.caddy): the new slot starts beside the old, the old one's
// /healthz turns 503 once /tmp/anvil-draining exists (Caddy stops sending it new sockets), then its
// SIGTERM closes the sockets it holds a few at a time over PUSH_DRAIN_MS with 4001, which a plugin
// that has been up a minute answers by reconnecting at once, onto the new slot. Env: DATABASE_URL, PLAYER_SESSION_SECRET
// (the site's own — both keys derive from it), SITE_INTERNAL_URL (http://anvil-site:3000),
// PUSH_PORT (3100), PUSH_MIN_GAP_MS, PUSH_DRAIN_MS (20000). Live watch pages ride here too (?live=<ticket>,
// lib/push/liveRoom): each stream's batches as they pass its delay, instead of every page polling the feed.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

import { existsSync } from 'node:fs';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import pg from 'pg';
import { WebSocketServer, type WebSocket } from 'ws';

import { FlairGather, ViewHub, parseChange, parseFeed, parseFlair, parseNoticePeople, parsePeople, parsePollPeople, parseRows } from '../src/lib/push/hub.ts';
import { GainRelay } from '../src/lib/push/gain.ts';
import { RelayHub, relayKey } from '../src/lib/push/relay.ts';
import { internalSecret, ticketKey, verifyTicket, type PushScope } from '../src/lib/push/ticket.ts';
import { parseReel } from '../src/lib/push/reelWire.ts';
import { parseAsk, runAsk, TUNNEL_BODY_MAX } from '../src/lib/push/tunnel.ts';
import { VoiceHub } from '../src/lib/push/voice.ts';
import { VOICE_SOCKET_MAX_MS, VOICE_TICKET_TTL_MS, verifyVoiceTicket, voiceTicketKey } from '../src/lib/push/voiceTicket.ts';
import { VOICE_FRAME_MAX_BYTES } from '../src/lib/push/voiceWire.ts';
import { edgeClientIp } from '../src/lib/clientIp.ts';
import { LiveHub, type LiveFetched } from '../src/lib/push/liveRoom.ts';
import { parseLiveNext, parseLiveNotice, parseLivePoll, parseLiveRevoke } from '../src/lib/push/liveWire.ts';
import { liveSocketMaxMs, STREAM_TICKET_TTL_MS, streamTicketKey, verifyStreamTicket } from '../src/lib/push/streamTicket.ts';
import { StreamOverlayRooms, parseStreamOverlayNotice } from '../src/lib/push/streamOverlayRoom.ts';

const PATH = '/api/plugin/push/ws';
const CHANNEL = 'anvil_push';
/** Under Cloudflare's 100 s idle cut, with room for a slow pong. */
const HEARTBEAT_MS = 25_000;

const port = Number(process.env.PUSH_PORT || 3100);
const dbUrl = process.env.DATABASE_URL;
const secret = process.env.PLAYER_SESSION_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'dev-player-secret');
if (!dbUrl || !secret) {
  console.error('[push] DATABASE_URL and PLAYER_SESSION_SECRET are required');
  process.exit(1);
}
const key = ticketKey(secret);
const voiceKey = voiceTicketKey(secret);
const streamKey = streamTicketKey(secret);
const site = (process.env.SITE_INTERNAL_URL || 'http://anvil-site:3000').replace(/\/$/, '');
const siteSecret = internalSecret(secret);

/** One view from the site, or null (unknown/hidden key, or the site didn't answer in time). */
async function fetchView(viewKey: string): Promise<string | null> {
  try {
    const res = await fetch(`${site}/api/internal/push/view?key=${encodeURIComponent(viewKey)}`, {
      headers: { 'x-push-secret': siteSecret },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      if (res.status !== 404) log('push.view-failed', { key: viewKey, status: res.status });
      return null;
    }
    return await res.text();
  } catch (err) {
    log('push.view-failed', { key: viewKey, message: (err as Error).message });
    return null;
  }
}

/**
 * The event an overlay key opens; 'unknown' when the site says no such key (a 404: unknown, reset,
 * removed), 'error' when it didn't answer properly. Only 'unknown' may be remembered as refused.
 */
async function overlayEvent(overlayKey: string): Promise<number | 'unknown' | 'error'> {
  try {
    const res = await fetch(`${site}/api/internal/push/overlay?key=${encodeURIComponent(overlayKey)}`, {
      headers: { 'x-push-secret': siteSecret },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return 'unknown';
    if (!res.ok) return 'error';
    const body = (await res.json()) as { eventId?: unknown };
    return Number.isInteger(body.eventId) ? (body.eventId as number) : 'error';
  } catch {
    return 'error';
  }
}

/**
 * The streamer a stream-tools overlay key opens (lib/streamTools, api/internal/push/stream-overlay), as
 * overlayEvent: 'unknown' only on the site's 404 (unknown key, replaced, or the tools closed to them).
 */
async function streamOverlayOwner(overlayKey: string): Promise<number | 'unknown' | 'error'> {
  try {
    const res = await fetch(`${site}/api/internal/push/stream-overlay?key=${encodeURIComponent(overlayKey)}`, {
      headers: { 'x-push-secret': siteSecret },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return 'unknown';
    if (!res.ok) return 'error';
    const body = (await res.json()) as { userId?: unknown };
    return Number.isInteger(body.userId) ? (body.userId as number) : 'error';
  } catch {
    return 'error';
  }
}

/**
 * People and names whose Supporter colours may have moved: the site works out what did and, if
 * anything, stores a version whose delta comes back as a 'flairv' NOTIFY (lib/chatFlairFeed).
 */
async function refreshFlair(players: number[], names: string[]): Promise<void> {
  try {
    const res = await fetch(`${site}/api/internal/push/flair`, {
      method: 'POST',
      headers: { 'x-push-secret': siteSecret, 'content-type': 'application/json' },
      body: JSON.stringify({ players, names }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) log('push.flair-failed', { status: res.status });
  } catch (err) {
    log('push.flair-failed', { message: (err as Error).message });
  }
}
/**
 * A team's TEAM gain tiles its plugins may relay picks for (lib/push/gain); [] when the site has no such
 * team, null when it didn't answer properly (asked again in a few seconds).
 */
async function gainTiles(eventId: number, teamId: number): Promise<number[] | null> {
  try {
    const res = await fetch(`${site}/api/internal/push/gain-tiles?event=${eventId}&team=${teamId}`, {
      headers: { 'x-push-secret': siteSecret },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      log('push.gain-tiles-failed', { eventId, teamId, status: res.status });
      return null;
    }
    const body = (await res.json()) as { tiles?: unknown };
    return Array.isArray(body.tiles) ? body.tiles.filter((t): t is number => Number.isInteger(t)) : null;
  } catch (err) {
    log('push.gain-tiles-failed', { eventId, teamId, message: (err as Error).message });
    return null;
  }
}

const flairGather = new FlairGather((p, n) => void refreshFlair(p, n));

const hub = new ViewHub({ fetchView, minGapMs: Number(process.env.PUSH_MIN_GAP_MS) || undefined });
/** Streamers' own OBS overlays (lib/push/streamOverlayRoom): a nudge per tally change. */
const streamOverlays = new StreamOverlayRooms();
/** Chat relay rooms (lib/push/relay): in memory only, from each ticket; a restart empties them and plugins reconnect into them. */
const relay = new RelayHub(relayKey(secret));
/** Live gains (lib/push/gain): each pick to the rest of the team at once, nothing written. */
const gains = new GainRelay({ tiles: gainTiles });
/** Live voice rooms (lib/push/voice): a streamer's mic and PC audio, held back by the stream's delay. */
const voice = new VoiceHub();
const voicePump = setInterval(() => voice.pump(), 100);

/**
 * One kept live batch from the site (its JSON, and whether its streamer is now hidden), for lib/push/liveRoom:
 * 'gone' when the site no longer holds it, null when it didn't answer properly (asked again).
 */
async function fetchLiveBatch(streamId: number, seq: number): Promise<LiveFetched | 'gone' | null> {
  try {
    const res = await fetch(`${site}/api/internal/push/live?s=${streamId}&q=${seq}`, {
      headers: { 'x-push-secret': siteSecret },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return 'gone';
    if (!res.ok) {
      log('push.live-failed', { streamId, seq, status: res.status });
      return null;
    }
    return { json: new Uint8Array(await res.arrayBuffer()), hidden: res.headers.get('x-live-hidden') === '1' };
  } catch (err) {
    log('push.live-failed', { streamId, seq, message: (err as Error).message });
    return null;
  }
}
/** Live stream rooms (lib/push/liveRoom): each kept batch to every watch page once the delay allows, in order. */
const live = new LiveHub({ fetch: fetchLiveBatch });
const livePump = setInterval(() => void live.pump(), 100);

function log(event: string, fields: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
}

// ── Sockets ──────────────────────────────────────────────────────────────────────────────────────

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
// Direct plugin sockets carry requests too (lib/push/tunnel): a write's body is bigger than a chat line.
const wssDirect = new WebSocketServer({ noServer: true, maxPayload: TUNNEL_BODY_MAX + 4096 });
// Voice sockets carry binary audio frames (lib/push/voiceWire), a few KB each.
const wssVoice = new WebSocketServer({ noServer: true, maxPayload: VOICE_FRAME_MAX_BYTES + 1024 });
// Live watch pages only listen: anything they send closes them.
const wssLive = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const allSockets = () => [...wss.clients, ...wssDirect.clients, ...wssVoice.clients, ...wssLive.clients];
/** Requests made for sockets, all at once and per socket; past either the plugin is told to use HTTP. */
const TUNNEL_MAX = 256;
const TUNNEL_PER_SOCKET = 8;
let tunnelling = 0;
/** Per socket: its requests in flight, and who waits for them to finish (a drain closes after). */
const inFlight = new WeakMap<WebSocket, { n: number; idle: (() => void)[] }>();
// A reader that stops reading gets nothing more queued past 1 MB; the heartbeat drops it soon after.
const SEND_BUFFER_MAX = 1 << 20;
const alive = new WeakSet<WebSocket>();

/** deploy.sh's mark (the site slots use the same file): out of rotation, about to be stopped. */
const DRAIN_FILE = '/tmp/anvil-draining';
let stopping = false;

const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    // 503 while draining or stopping: Caddy's active check takes this slot out before its SIGTERM.
    res.writeHead(stopping || existsSync(DRAIN_FILE) ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, clients: hub.size, overlays: hub.watching, streamOverlays: streamOverlays.size, relay: relay.size, gains: gains.size, voice: voice.size, voiceBytes: voice.bytes, live: live.size, liveViewers: live.viewers, liveSent: live.sent, liveBytes: live.sentBytes, db: listening }));
    return;
  }
  res.writeHead(404).end();
});

server.on('upgrade', (req, socket, head) => {
  // Stopping: a socket opened now would only be closed again; the other slot takes it (Caddy retries).
  if (stopping) {
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    return;
  }
  const url = new URL(req.url ?? '/', 'http://push');
  // A live voice socket (a browser: its ticket in the address, under its own key).
  const voiceTicket = url.searchParams.get('voice');
  if (url.pathname === PATH && voiceTicket != null) {
    acceptVoice(req, socket, head, voiceTicket);
    return;
  }
  // A live watch page (a browser: its ticket in the address, under its own key).
  const liveTicket = url.searchParams.get('live');
  if (url.pathname === PATH && liveTicket != null) {
    acceptLive(req, socket, head, liveTicket);
    return;
  }
  // A plugin that lets this server fetch its ticket (acceptDirect): its Authorization is its token.
  const directPath = req.headers['x-anvil-ticket-path'];
  if (url.pathname === PATH && typeof directPath === 'string') {
    void acceptDirect(req, socket, head, directPath);
    return;
  }
  const auth = req.headers.authorization ?? '';
  const headerTicket = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  // The website's Feed & chat page (a browser: no headers on a WebSocket) brings its ticket in the
  // address instead. Only a web ticket may come that way; the header, the plugin's, wins when both are.
  const queryTicket = headerTicket ? '' : (url.searchParams.get('ticket') ?? '').trim();
  const ticket = headerTicket || queryTicket;
  // A stream overlay (a browser: it can't send the plugin's Authorization header) on the same path.
  const overlayKey = url.searchParams.get('overlay');
  if (url.pathname === PATH && !ticket && overlayKey != null) {
    void acceptOverlay(req, socket, head, overlayKey, 'event');
    return;
  }
  // A streamer's own overlay (lib/streamTools): the same caps, its own key and room.
  const streamOverlayKey = url.searchParams.get('streamOverlay');
  if (url.pathname === PATH && !ticket && streamOverlayKey != null) {
    void acceptOverlay(req, socket, head, streamOverlayKey, 'stream');
    return;
  }
  const verified = url.pathname === PATH && ticket ? verifyTicket(ticket, key, Date.now()) : null;
  const scope = verified && (headerTicket || verified.web) ? verified : null;
  if (!scope) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => attach(ws, scope, ticket, null, null));
});

/**
 * One socket, from its first scope to its close. `renew`: a direct socket's way to ask the site again
 * (acceptDirect); with it, the ticket's end and a seat change re-check the scope IN PLACE (no close,
 * no reconnect, nothing through Cloudflare). Without it (a ticket the plugin fetched, a web page) both
 * close with 4001 and the client asks for a new ticket itself.
 */
function attach(
  ws: WebSocket,
  first: PushScope,
  firstTicket: string,
  renew: (() => Promise<Asked>) | null,
  tunnel: Record<string, string> | null,
) {
  alive.add(ws);
  ws.on('pong', () => alive.add(ws));
  const sendWs = (m: string) => ws.readyState === ws.OPEN && ws.bufferedAmount < SEND_BUFFER_MAX && ws.send(m);
  let scope = first;
  let ticket = firstTicket;
  let relayClient: { userId: number; who: NonNullable<PushScope['relay']>; send: typeof sendWs } | null = null;
  let gainClient: { scope: PushScope; send: typeof sendWs } | null = null;
  let leave = () => {};
  // Into the hub, the relay rooms and the gains with a scope; `leave` undoes exactly that.
  const join = (sc: PushScope) => {
    const who = sc.relay && !sc.web ? sc.relay : null;
    relayClient = who ? { userId: sc.userId, who, send: sendWs } : null;
    // A Reel socket only listens: it sends no gains (lib/push/gain).
    gainClient = sc.web || sc.reel != null ? null : { scope: sc, send: sendWs };
    const unrelay = relayClient ? relay.add(relayClient) : null;
    const ungain = gainClient ? gains.add(gainClient) : null;
    const remove = hub.add({
      scope: sc,
      send: sendWs,
      rescope: renew ? () => void refresh() : () => ws.close(4001, 'roster changed'),
    });
    leave = () => {
      remove();
      unrelay?.();
      ungain?.();
    };
  };
  // Nothing comes the other way, except a plugin's live gains (lib/push/gain, any plugin socket) and
  // a relay ticket's own chat lines (lib/push/relay). Anything else closes the socket.
  // A bad frame (too big, bad UTF-8) emits 'error'; with no listener Node throws and the server dies.
  ws.on('error', () => ws.terminate());
  ws.on('message', (data) => {
    if (!relayClient && !gainClient && !tunnel) return ws.close(1003, 'listen only');
    let m: unknown;
    try {
      m = JSON.parse(String(data));
    } catch {
      // Unreadable: a relay socket's was always just dropped; any other is listen-only past gains.
      if (!relayClient) ws.close(1003, 'listen only');
      return;
    }
    if (tunnel && (m as { t?: unknown } | null)?.t === 'q') return void ask(m);
    if (gainClient && (m as { t?: unknown } | null)?.t === 'gain') {
      // Dropped without a word back (bad, wrong board, not a team gain tile, too fast).
      void gains.receive(gainClient, m).catch(() => {});
      return;
    }
    if (!relayClient) return ws.close(1003, 'listen only');
    // Why a line went nowhere (never its words), for checking a report of "it doesn't arrive".
    const why = relay.receive(relayClient, m);
    if (why) log('push.relay-dropped', { why, c: (m as { c?: unknown })?.c });
  });
  /** One request for the plugin (lib/push/tunnel), answered on this socket whatever happens to the scope. */
  async function ask(m: unknown) {
    const parsed = parseAsk(m);
    if (!parsed) return;
    const reply = (r: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(r));
    const mine = inFlight.get(ws) ?? { n: 0, idle: [] };
    // Not made: the plugin sends it over HTTP instead.
    if ('bad' in parsed || stopping || tunnelling >= TUNNEL_MAX || mine.n >= TUNNEL_PER_SOCKET) {
      return reply({ t: 'r', i: 'bad' in parsed ? parsed.bad : parsed.i, s: 0 });
    }
    tunnelling++;
    mine.n++;
    inFlight.set(ws, mine);
    try {
      reply(await runAsk(site, parsed, tunnel!));
    } finally {
      tunnelling--;
      if (--mine.n === 0) mine.idle.splice(0).forEach((f) => f());
    }
  }
  // Hello first: the views follow, the cached ones straight away. `relay`: this socket may send its lines.
  ws.send(JSON.stringify(first.relay && !first.web ? { t: 'hello', relay: 1 } : { t: 'hello' }));
  // Into the relay rooms only AFTER the hello: joining sends this socket who is already there
  // ({"t":"here"}), and the plugin empties its list on hello, so sent first that list was thrown away
  // (everyone connected before you read as "disconnected").
  join(scope);

  // The ticket's scope was true when it was signed. A direct socket asks again a minute before it ends;
  // any other closes at its end and the client reconnects with a fresh one, so a seat that changed
  // (event over, team moved) re-scopes within the ticket's lifetime either way.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => (renew ? void refresh() : ws.close(4001, 'ticket expired')), Math.max(1_000, ms));
  };
  arm(ticketExpiry(ticket) - Date.now() - (renew ? RENEW_AHEAD_MS : 0));
  let refreshing = false;
  let again = false;
  async function refresh(): Promise<void> {
    if (refreshing) {
      again = true;
      return;
    }
    refreshing = true;
    try {
      do {
        again = false;
        const got = await renew!();
        if (ws.readyState !== ws.OPEN) return;
        if ('scope' in got) {
          // Who it speaks as in the relay is told in the hello: a change there is a reconnect.
          if (JSON.stringify(scope.relay ?? null) !== JSON.stringify(got.scope.relay ?? null)) return ws.close(4001, 'roster changed');
          if (JSON.stringify(scope) !== JSON.stringify(got.scope)) {
            leave();
            scope = got.scope;
            join(scope);
            // Its board or team moved under it: the plugin reads its config to match.
            if (scope.me) sendWs(ME);
          }
          ticket = got.ticket;
          arm(ticketExpiry(ticket) - Date.now() - RENEW_AHEAD_MS);
        } else if (got.status === 401 || got.status === 403 || got.status === 204) {
          // Signed out, token revoked, or nothing left to hear: let it go (the plugin's reconnect is told why).
          return ws.close(4001, 'refused');
        } else if (Date.now() >= ticketExpiry(ticket) + RENEW_GRACE_MS) {
          return ws.close(4001, 'ticket expired');
        } else {
          // The site didn't answer: keep what it had and ask again shortly.
          arm(30_000);
        }
      } while (again);
    } finally {
      refreshing = false;
    }
  }
  ws.on('close', () => {
    clearTimeout(timer);
    leave();
  });
}

// ── Direct plugin sockets ────────────────────────────────────────────────────────────────────────
//
// A plugin that says so (X-Anvil-Ticket-Path, capability 'push-direct') opens the socket with its own
// Authorization and identity headers instead of a ticket it fetched first. This server asks the site
// for that ticket itself, on the box (SITE_INTERNAL_URL, never through Cloudflare), with exactly those
// headers, so who hears what is still decided by the ticket route alone. The headers are kept for the
// socket's life: its renewals ask the same question again. They live in memory only, and this server
// already holds the secret every ticket is signed with.

/** A ticket route path, with or without a clan in front; nothing else is ever asked for. */
const TICKET_PATH = /^(\/c\/[a-z0-9][a-z0-9-]{0,62})?\/api\/plugin\/push\/ticket(\?[A-Za-z0-9=&_~+%.-]{0,512})?$/;
/** What the ticket route reads of a request (lib/auth, lib/pluginAccount, lib/chatRelay, rate limits). */
const FORWARD = ['authorization', 'x-rsn', 'x-rsn-hint', 'x-account-hash', 'x-anvil-plugin-version', 'x-anvil-boards', 'x-world-types', 'x-world-activity', 'user-agent', 'cf-connecting-ip'];
/** A direct socket's ticket is asked for again this long before it runs out. */
const RENEW_AHEAD_MS = 60_000;
/** A site that doesn't answer keeps a socket on its old scope this long past the ticket's end. */
const RENEW_GRACE_MS = 5 * 60_000;
const DIRECT_LOOKUPS_MAX = 64;
let directLookups = 0;
const ME = JSON.stringify({ t: 'me' });

type Asked = { scope: PushScope; ticket: string } | { status: number };

async function askTicket(path: string, headers: Record<string, string>): Promise<Asked> {
  try {
    const res = await fetch(`${site}${path}`, { headers, signal: AbortSignal.timeout(10_000) });
    if (res.status !== 200) return { status: res.status };
    const body = (await res.json()) as { ticket?: unknown };
    const scope = typeof body.ticket === 'string' ? verifyTicket(body.ticket, key, Date.now()) : null;
    return scope && !scope.web ? { scope, ticket: body.ticket as string } : { status: 502 };
  } catch {
    return { status: 503 };
  }
}

const STATUS_LINE: Record<number, string> = { 401: '401 Unauthorized', 403: '403 Forbidden', 204: '403 Forbidden', 429: '429 Too Many Requests' };

async function acceptDirect(req: http.IncomingMessage, socket: Duplex, head: Buffer, path: string) {
  socket.on('error', () => socket.destroy());
  const refuse = (status: number) => {
    if (!socket.destroyed) socket.end(`HTTP/1.1 ${STATUS_LINE[status] ?? '503 Service Unavailable'}\r\nConnection: close\r\n\r\n`);
  };
  if (!TICKET_PATH.test(path) || !(req.headers.authorization ?? '').startsWith('Bearer ')) return refuse(401);
  if (directLookups >= DIRECT_LOOKUPS_MAX) return refuse(429);
  const headers: Record<string, string> = {};
  for (const h of FORWARD) {
    const v = req.headers[h];
    if (typeof v === 'string') headers[h] = v;
  }
  // The caller's own address, always: the site's per-address limits would otherwise see this server's
  // for every request a socket carries (clientIp: Cloudflare's header, else the proxy's own XFF hop).
  headers['cf-connecting-ip'] = clientIp(req);
  directLookups++;
  let got: Asked;
  try {
    got = await askTicket(path, headers);
  } finally {
    directLookups--;
  }
  if (socket.destroyed) return;
  if (!('scope' in got)) return refuse(got.status);
  const first = got;
  wssDirect.handleUpgrade(req, socket, head, (ws) => attach(ws, first.scope, first.ticket, () => askTicket(path, headers), headers));
}

// ── Stream overlays ──────────────────────────────────────────────────────────────────────────────
//
// The overlay key is the overlay's whole permission and it only ever earns a nudge (lib/push/hub,
// watchers), so the worst a stolen key does here is learn WHEN a board moves — which its public
// overlay already shows. Each socket is capped in lifetime so a reset key's sockets drop within
// hours even if the page never fetches; the page reconnects and is checked again.

const OVERLAY_KEY = /^[A-Za-z0-9_-]{32}$/;
const OVERLAY_MAX_MS = 6 * 60 * 60_000;
/** Sockets per address: a scene has a handful of overlays, not hundreds. */
const OVERLAYS_PER_IP = 20;
/** Every overlay socket on this server, and key checks running at once against the site. */
const OVERLAYS_MAX = 5_000;
const LOOKUPS_MAX = 32;
/** A refused key stays refused this long without asking the site again. */
const REFUSED_TTL_MS = 60_000;
const overlaysByIp = new Map<string, number>();
const refused = new Map<string, number>();
let overlaysOpen = 0;
let lookups = 0;

/**
 * The caller's address. Every public request reaches the box through the Cloudflare tunnel, and
 * Cloudflare SETS CF-Connecting-IP at its edge (a client's own value is replaced), so that is the
 * one header trusted. X-Forwarded-For's leftmost entry is whatever the client wrote; only the
 * rightmost — added by the proxy in front of this server — is used when CF's is missing.
 */
function clientIp(req: http.IncomingMessage): string {
  // Through Bunny, Cloudflare's header names a Bunny server; the edge rule's signed one names the caller.
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
  const edge = edgeClientIp(one(req.headers['x-anvil-edge']), one(req.headers['x-anvil-edge-ip']));
  if (edge) return edge;
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf) return cf.trim();
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd) {
    const parts = fwd.split(',');
    return parts[parts.length - 1].trim();
  }
  return req.socket.remoteAddress ?? '?';
}

function isRefused(overlayKey: string): boolean {
  const until = refused.get(overlayKey);
  if (until == null) return false;
  if (until > Date.now()) return true;
  refused.delete(overlayKey);
  return false;
}

function refuse(overlayKey: string): void {
  // Bounded: an attacker cycling random keys can't grow this past a few thousand entries.
  if (refused.size >= 5_000) refused.delete(refused.keys().next().value as string);
  refused.set(overlayKey, Date.now() + REFUSED_TTL_MS);
}

async function acceptOverlay(req: http.IncomingMessage, socket: Duplex, head: Buffer, overlayKey: string, kind: 'event' | 'stream') {
  const ip = clientIp(req);
  const open = overlaysByIp.get(ip) ?? 0;
  if (!OVERLAY_KEY.test(overlayKey) || isRefused(overlayKey)) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return;
  }
  if (open >= OVERLAYS_PER_IP || overlaysOpen >= OVERLAYS_MAX || lookups >= LOOKUPS_MAX) {
    socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
    return;
  }
  overlaysByIp.set(ip, open + 1);
  overlaysOpen++;
  // Released once, by whichever comes first: the raw socket closing (before, during or after the
  // upgrade, errors included) or the websocket closing. Counting on the ws callback alone leaked a
  // slot for every socket that died before its upgrade finished.
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    overlaysOpen--;
    const n = (overlaysByIp.get(ip) ?? 1) - 1;
    if (n <= 0) overlaysByIp.delete(ip);
    else overlaysByIp.set(ip, n);
  };
  socket.once('close', release);
  socket.once('error', release);
  lookups++;
  let found: number | 'unknown' | 'error';
  try {
    found = kind === 'event' ? await overlayEvent(overlayKey) : await streamOverlayOwner(overlayKey);
  } finally {
    lookups--;
  }
  // A timeout or a 5xx is not a verdict on the key: refuse this socket (the page retries later) but
  // never remember it, or a slow site would lock valid overlays out.
  if (found === 'unknown') refuse(overlayKey);
  const eventId = typeof found === 'number' ? found : null;
  if (eventId == null || socket.destroyed) {
    release();
    if (!socket.destroyed) socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    ws.on('message', () => ws.close(1003, 'listen only'));
    ws.send(JSON.stringify({ t: 'hello' }));
    const send = (m: string) => ws.readyState === ws.OPEN && ws.send(m);
    // eventId is the streamer's user id for a stream overlay.
    const stop = kind === 'event' ? hub.watch(eventId, { send }) : streamOverlays.join(eventId, send);
    const expiry = setTimeout(() => ws.close(4001, 'reconnect'), OVERLAY_MAX_MS);
    ws.on('close', () => {
      clearTimeout(expiry);
      stop();
      release();
    });
  });
}

// ── Live voice ───────────────────────────────────────────────────────────────────────────────────
//
// The site decides who may send to and hear a stream's voice (api/voice/live/ticket for its streamer,
// api/live/<key>/voice for a viewer, both under the stream's own rules) and signs a short ticket; this
// only checks it. Listening sockets are capped per address like overlays. A socket lives at most
// VOICE_SOCKET_MAX_MS, then reconnects with a fresh ticket, so a stream that turned private or a
// streamer whose voice staff switched off stops being heard soon even without the NOTIFY.

const VOICE_LISTENERS_PER_IP = 8;

/**
 * When the recording switch last went off (lib/recordingSwitch, its NOTIFY), else 0. A voice ticket signed
 * before then is refused: the site signs new ones only for the people who keep the module while it is off.
 */
let recordingOffAt = 0;

const VOICE_SOCKETS_MAX = 20_000;
const voiceByIp = new Map<string, number>();

function acceptVoice(req: http.IncomingMessage, socket: Duplex, head: Buffer, ticket: string) {
  socket.on('error', () => socket.destroy());
  const scope = verifyVoiceTicket(ticket, voiceKey, Date.now());
  if (!scope || (recordingOffAt > 0 && ticketExpiry(ticket) - VOICE_TICKET_TTL_MS < recordingOffAt)) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return;
  }
  const ip = clientIp(req);
  const mine = voiceByIp.get(ip) ?? 0;
  if (wssVoice.clients.size >= VOICE_SOCKETS_MAX || (scope.role === 'listen' && mine >= VOICE_LISTENERS_PER_IP)) {
    socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
    return;
  }
  voiceByIp.set(ip, mine + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (voiceByIp.get(ip) ?? 1) - 1;
    if (n <= 0) voiceByIp.delete(ip);
    else voiceByIp.set(ip, n);
  };
  socket.once('close', release);
  wssVoice.handleUpgrade(req, socket, head, (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    const expiry = setTimeout(() => ws.close(4001, 'reconnect'), VOICE_SOCKET_MAX_MS);
    let leave: (() => void) | null = null;
    if (scope.role === 'send') {
      leave = voice.addSender(scope.streamId, scope.delayMs, { close: (code, why) => ws.close(code, why) });
      let dropped = 0;
      let droppedLogAt = 0;
      // Why, by reason (late: behind the delay's edge; rate: a burst), for the log.
      let reasons: Record<string, number> = {};
      ws.on('message', (data, isBinary) => {
        const ok = isBinary ? voice.receive(scope.streamId, toBytes(data)) : voice.receive(scope.streamId, String(data));
        // Dropped quietly: a clock far off or a burst after a stall loses a frame, never the socket.
        // Logged at most once a minute per socket, with the count since.
        if (!ok) {
          dropped++;
          const why = voice.lastRefused ?? 'other';
          reasons[why] = (reasons[why] ?? 0) + 1;
          const now = Date.now();
          if (now - droppedLogAt >= 60_000) {
            log('push.voice-dropped', { stream: scope.streamId, n: dropped, why: reasons });
            droppedLogAt = now;
            dropped = 0;
            reasons = {};
          }
        }
      });
      ws.send(JSON.stringify({ t: 'hello', delayMs: scope.delayMs }));
    } else {
      const send = (m: Uint8Array | string) => ws.readyState === ws.OPEN && ws.bufferedAmount < SEND_BUFFER_MAX && ws.send(m);
      leave = voice.addListener(scope.streamId, scope.delayMs, { send, pc: scope.pc });
      if (!leave) ws.close(4004, 'full');
      ws.on('message', () => ws.close(1003, 'listen only'));
    }
    ws.on('close', () => {
      clearTimeout(expiry);
      leave?.();
      release();
    });
  });
}

// ── Live streams ─────────────────────────────────────────────────────────────────────────────────
//
// The site decides who may watch (api/live/<key>/push, the feed's own checks) and signs a short ticket; this
// only checks it. Pages are capped per address like voice listeners, and a socket lives LIVE_SOCKET_MAX_MS
// at most (a minute on clan and link streams) before the page asks the site again; a change that narrows
// who may watch closes them at once (live-revoke). The streamer banned is read with every batch.

const LIVE_PER_IP = 8;
const LIVE_SOCKETS_MAX = 20_000;
const liveByIp = new Map<string, number>();

function acceptLive(req: http.IncomingMessage, socket: Duplex, head: Buffer, ticket: string) {
  socket.on('error', () => socket.destroy());
  const scope = verifyStreamTicket(ticket, streamKey, Date.now());
  // Signed before the recording switch went off: refused (the site signs new ones only for who keeps it).
  if (!scope || (recordingOffAt > 0 && scope.expiresMs - STREAM_TICKET_TTL_MS < recordingOffAt)) {
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    return;
  }
  const ip = clientIp(req);
  const mine = liveByIp.get(ip) ?? 0;
  if (wssLive.clients.size >= LIVE_SOCKETS_MAX || mine >= LIVE_PER_IP) {
    socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
    return;
  }
  liveByIp.set(ip, mine + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (liveByIp.get(ip) ?? 1) - 1;
    if (n <= 0) liveByIp.delete(ip);
    else liveByIp.set(ip, n);
  };
  socket.once('close', release);
  wssLive.handleUpgrade(req, socket, head, (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    ws.on('message', () => ws.close(1003, 'listen only'));
    // A clan or link stream's socket a minute at most (the backstop to live-revoke), a public one's ten.
    const expiry = setTimeout(() => ws.close(4001, 'reconnect'), liveSocketMaxMs(scope.visibility));
    const leave = live.addViewer(
      scope.streamId,
      {
        // The room watches bufferedAmount itself (skips a page that isn't draining), so nothing is refused here.
        send: (m) => ws.readyState === ws.OPEN && ws.send(m),
        buffered: () => ws.bufferedAmount,
        close: (code, why) => ws.close(code, why),
        owner: scope.owner,
      },
      scope.delayMs,
      scope.visibility === 'clan' ? scope.clanId : null,
    );
    if (!leave) ws.close(4004, 'full');
    ws.on('close', () => {
      clearTimeout(expiry);
      leave?.();
      release();
    });
  });
}

function toBytes(data: unknown): Uint8Array {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data as Buffer[]);
  return new Uint8Array(data as ArrayBuffer);
}

function ticketExpiry(ticket: string): number {
  try {
    return JSON.parse(Buffer.from(ticket.split('.')[0], 'base64url').toString('utf8')).x;
  } catch {
    return Date.now();
  }
}

const heartbeat = setInterval(() => {
  for (const ws of allSockets()) {
    if (!alive.has(ws)) {
      ws.terminate();
      continue;
    }
    alive.delete(ws);
    ws.ping();
  }
}, HEARTBEAT_MS);

// ── Database ─────────────────────────────────────────────────────────────────────────────────────

let listening = false;
let db: pg.Client | null = null;
let retryMs = 1_000;
let everListened = false;

async function listen(): Promise<void> {
  const client = new pg.Client({ connectionString: dbUrl });
  client.on('notification', (n) => {
    if (!n.payload) return;
    // Staff switched a streamer's live voice off (lib/voice/voiceStore staffBlockVoice).
    if (n.payload.startsWith('{"k":"voice-off"')) {
      try {
        const s = JSON.parse(n.payload).s;
        if (Array.isArray(s)) for (const id of s) if (Number.isInteger(id)) voice.closeRoom(id);
      } catch {
        // Not ours to read.
      }
      return;
    }
    // The recording switch (lib/recordingSwitch setRecordingSwitch): off closes every voice room now.
    if (n.payload.startsWith('{"k":"recording"')) {
      const on = n.payload.includes('"on":true');
      recordingOffAt = on ? 0 : Date.now();
      const closed = on ? 0 : voice.closeAll();
      const liveClosed = on ? 0 : live.closeAll();
      log('push.recording', { on, closed, liveClosed });
      return;
    }
    // Who may watch may have narrowed: those rooms' pages re-ticket now (lib/push/liveWire).
    const revoke = parseLiveRevoke(n.payload);
    if (revoke) {
      const closed = live.revoke(revoke);
      if (closed) log('push.live-revoke', { ...revoke, closed });
      return;
    }
    // A streamer went live again: the pages on their earlier streams hear of it (each asks the site whether it may watch).
    const next = parseLiveNext(n.payload);
    if (next) {
      const told = live.next(next);
      if (told) log('push.live-next', { streams: next.length, told });
      return;
    }
    // A live batch kept (lib/liveStream storeLiveBatch): its room releases it once the delay allows.
    const batch = parseLiveNotice(n.payload);
    if (batch) {
      live.notice(batch);
      // At No delay it may go at once, not at the next tick of the pump.
      if (batch.delayMs === 0) void live.pump();
      return;
    }
    // A stream's chat poll changed (lib/livePolls): its room passes the newest tallies on at the next pump.
    const poll = parseLivePoll(n.payload);
    if (poll) {
      live.poll(poll);
      return;
    }
    // A streamer's tally moved (lib/streamTools/db nudgeOverlay): their OBS overlays fetch again.
    const overlayUser = parseStreamOverlayNotice(n.payload);
    if (overlayUser != null) {
      streamOverlays.nudge(overlayUser);
      return;
    }
    // Staff's relay switch (lib/chatRelay setRelayOn).
    if (n.payload.startsWith('{"k":"relay"')) {
      relay.enabled = n.payload.includes('"on":true');
      log('push.relay', { on: relay.enabled });
      return;
    }
    // Clip orders for a character's Anvil Reel (lib/push/reelWire).
    const reel = parseReel(n.payload);
    if (reel) {
      hub.deliverReel(reel.accountId, reel.m);
      return;
    }
    // A notice for these people: their open bells read their count (api/notices/ticket).
    const noticed = parseNoticePeople(n.payload);
    if (noticed) {
      hub.tellNotice(noticed);
      return;
    }
    // A vote landed, or a poll opened or closed: the clan's open pages and panels show it now.
    const polled = parsePollPeople(n.payload);
    if (polled) {
      hub.tellPoll(polled);
      return;
    }
    // One person's clan, role, sign-up or character link moved: their plugins read their config again.
    const people = parsePeople(n.payload);
    if (people) {
      hub.tellPeople(people);
      return;
    }
    const flair = parseFlair(n.payload);
    if (flair) {
      if (flair.kind === 'dirty') flairGather.add(flair.players, flair.names);
      else hub.deliverFlair(flair.m);
      return;
    }
    const rows = parseRows(n.payload);
    if (rows) {
      hub.deliverRows(rows);
      return;
    }
    const feed = parseFeed(n.payload);
    if (feed) {
      hub.deliver(feed);
      return;
    }
    const change = parseChange(n.payload);
    if (change) hub.dispatch(change);
  });
  client.on('error', (err) => log('push.db-error', { message: err.message }));
  client.on('end', () => {
    if (db !== client) return;
    db = null;
    listening = false;
    log('push.db-lost', { retryMs });
    setTimeout(() => void listen(), retryMs);
    retryMs = Math.min(retryMs * 2, 30_000);
  });
  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
  } catch (err) {
    log('push.db-connect-failed', { message: (err as Error).message, retryMs });
    void client.end().catch(() => {});
    setTimeout(() => void listen(), retryMs);
    retryMs = Math.min(retryMs * 2, 30_000);
    return;
  }
  db = client;
  listening = true;
  retryMs = 1_000;
  log('push.db-listening');
  // Changes made while the listener was down were never heard: everyone refetches once.
  if (everListened) {
    hub.refreshAll();
    // A Supporter-list version may have gone unheard too: every plugin checks its version (cheap).
    hub.deliverFlair({ t: 'flair', full: true });
  }
  everListened = true;
}

// ── Lifecycle ────────────────────────────────────────────────────────────────────────────────────

/**
 * SIGTERM: every socket closed with 4001 (the plugin's "reconnect now", the one a ticket expiry uses),
 * spread over PUSH_DRAIN_MS so the reconnects (each a ticket from the site) don't land at once. The
 * views keep flowing to the sockets still open meanwhile. A second signal, or SIGINT, closes the rest
 * at once. 1012 ("service restart") is not used: OkHttp 3.14 rejects it as reserved and the plugin
 * counts it a failure, so it backed off instead of reconnecting.
 */
function shutdown(spreadMs: number) {
  if (stopping) spreadMs = 0;
  if (!stopping) log('push.stopping', { clients: hub.size, spreadMs });
  stopping = true;
  const open = allSockets();
  const gap = open.length ? spreadMs / open.length : 0;
  // A socket with requests in flight closes once they are answered (a write's answer never lost to a
  // restart), at the latest when the server exits; new ones are already refused (s:0, over HTTP).
  const close = (ws: WebSocket) => {
    const mine = inFlight.get(ws);
    if (mine && mine.n > 0 && spreadMs) mine.idle.push(() => ws.close(4001, 'reconnect'));
    else ws.close(4001, 'reconnect');
  };
  open.forEach((ws, i) => {
    if (!spreadMs) close(ws);
    else setTimeout(() => close(ws), Math.round(i * gap));
  });
  // Exit once the drain is through and the requests still being made are answered (up to 15 s more:
  // docker stop's grace is 45 s against a 20 s drain).
  const exitBy = Date.now() + spreadMs + 16_000;
  const finish = () => {
    if (tunnelling > 0 && Date.now() < exitBy && spreadMs) return void setTimeout(finish, 250);
    for (const ws of allSockets()) ws.close(4001, 'reconnect');
    clearInterval(heartbeat);
    clearInterval(voicePump);
    clearInterval(livePump);
    server.close();
    const client = db;
    db = null;
    void (client ? client.end() : Promise.resolve()).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  setTimeout(finish, spreadMs + 1_000);
}
const DRAIN_MS = Math.max(0, Number(process.env.PUSH_DRAIN_MS ?? 20_000) || 0);
process.on('SIGTERM', () => shutdown(DRAIN_MS));
process.on('SIGINT', () => shutdown(0));

server.listen(port, () => log('push.started', { port }));
void listen();
