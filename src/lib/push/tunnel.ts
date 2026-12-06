// ─────────────────────────────────────────────────────────────────────────────────────────────────
// Requests over a direct plugin socket (capability 'push-tunnel'). The plugin sends what it would have
// sent over HTTP as one message, {"t":"q", i, m, p, h, b, a}; the push server makes that request to the
// site ON THE BOX (SITE_INTERNAL_URL) and answers {"t":"r", i, s, h, b|b64}. Nothing crosses
// Cloudflare but the frame, so a plugin's polls and writes stop costing a request each.
//
// The site still decides everything, exactly as over HTTP: the request carries the plugin's own
// headers. Authorization is the one the socket was opened with, and only when the message asks for it
// ("a":1): a public read the plugin sends without its token stays without it. Only the plugin API is
// reachable, never the sign-in routes or the push routes themselves.
//
// s:0 means NOT SENT: the push server never made the request (stopping, too many at once, a malformed
// message, a read whose answer is too big to send). The plugin then sends it over HTTP, which can never
// double a write. Once a write has been made, its answer is always the site's own (or a 502/504 when
// the site didn't answer, as a proxy would), never s:0.
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The plugin API, with or without a clan in front; not the sign-in or push routes. */
const TUNNEL_PATH = /^(\/c\/[a-z0-9][a-z0-9-]{0,62})?\/api\/plugin\/(?!auth\/|push\/)[A-Za-z0-9_~%.\/-]{1,200}(\?[^#\s]{0,2048})?$/;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
/**
 * What a message may set itself. Authorization, the address and the user agent come from the socket.
 *
 * Every header the plugin sends on an HTTP request belongs here, or the same request over the socket
 * is answered as if by an older plugin. The panel's drawing flags (images, glyphs, Feed tab, tab
 * links, bank filter, text input) were missing at first: tunnelled views came back without the clan's
 * logo and banner, which is what a plugin that can't draw pictures gets.
 */
export const MESSAGE_HEADERS = new Set([
  'x-rsn', 'x-rsn-hint', 'x-account-hash', 'x-world-types', 'x-world-activity', 'x-anvil-boards',
  'x-anvil-plugin-version', 'x-anvil-panel-images', 'x-anvil-glyphs', 'x-anvil-feed-tab', 'x-anvil-tab-links',
  'x-anvil-bank-filter', 'x-anvil-text-input', 'if-none-match', 'x-anvil-inm', 'content-type', 'accept',
]);
/** What goes back: enough for the plugin's ETag cache, retries and body parsing. */
const REPLY_HEADERS = ['etag', 'content-type', 'retry-after'];
/** A request body, as text. Files stay on HTTP (multipart is never tunnelled). */
export const TUNNEL_BODY_MAX = 192 * 1024;
/** A read whose answer is bigger goes back as s:0 (the plugin fetches it over HTTP). */
export const TUNNEL_READ_REPLY_MAX = 512 * 1024;
export const TUNNEL_TIMEOUT_MS = 60_000;

export type TunnelAsk = {
  i: number;
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string | undefined;
  /** With the socket's own Authorization. */
  authed: boolean;
};

export type TunnelReply = { t: 'r'; i: number; s: number; h?: Record<string, string>; b?: string; b64?: string };

/** A request message, or null when it isn't one this server would make (answered s:0 when it has an id). */
export function parseAsk(m: unknown): TunnelAsk | { bad: number } | null {
  if (!m || typeof m !== 'object' || (m as { t?: unknown }).t !== 'q') return null;
  const o = m as Record<string, unknown>;
  const i = o.i;
  if (typeof i !== 'number' || !Number.isSafeInteger(i)) return null;
  const method = typeof o.m === 'string' ? o.m.toUpperCase() : '';
  const path = typeof o.p === 'string' ? o.p : '';
  // Only a path the URL parser leaves exactly as written: it folds '.', '..' and their encoded forms
  // (a step out of the plugin API, or /api/plugin/./push/ past the check below), and '//' is refused too.
  if (!METHODS.has(method) || !TUNNEL_PATH.test(path) || !asParsed(path) || /\/\/|%2e/i.test(path)) return { bad: i };
  const headers: Record<string, string> = {};
  if (o.h && typeof o.h === 'object') {
    for (const [k, v] of Object.entries(o.h as Record<string, unknown>)) {
      const name = k.toLowerCase();
      if (MESSAGE_HEADERS.has(name) && typeof v === 'string' && v.length <= 512 && !/[\r\n]/.test(v)) headers[name] = v;
    }
  }
  const body = typeof o.b === 'string' ? o.b : undefined;
  if (body != null && (method === 'GET' || body.length > TUNNEL_BODY_MAX)) return { bad: i };
  return { i, method, path, headers, body, authed: o.a === 1 };
}

function asParsed(path: string): boolean {
  try {
    const u = new URL(path, 'http://site');
    return u.pathname + u.search === path;
  } catch {
    return false;
  }
}

/** Makes one request to the site. `socketHeaders` are the ones the socket was opened with. */
export async function runAsk(
  site: string,
  ask: TunnelAsk,
  socketHeaders: Record<string, string>,
  doFetch: typeof fetch = fetch,
): Promise<TunnelReply> {
  const headers: Record<string, string> = { ...ask.headers };
  for (const h of ['user-agent', 'cf-connecting-ip']) if (socketHeaders[h]) headers[h] = socketHeaders[h];
  if (ask.authed && socketHeaders.authorization) headers.authorization = socketHeaders.authorization;
  const read = ask.method === 'GET';
  let res: Response;
  try {
    res = await doFetch(`${site}${ask.path}`, {
      method: ask.method,
      headers,
      body: ask.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TUNNEL_TIMEOUT_MS),
    });
  } catch (err) {
    // A read that never got an answer is safe to make again over HTTP; a write may have landed.
    if (read) return { t: 'r', i: ask.i, s: 0 };
    return { t: 'r', i: ask.i, s: (err as Error)?.name === 'TimeoutError' ? 504 : 502 };
  }
  const h: Record<string, string> = {};
  for (const name of REPLY_HEADERS) {
    const v = res.headers.get(name);
    if (v) h[name] = v;
  }
  const bytes = Buffer.from(await res.arrayBuffer().catch(() => new ArrayBuffer(0)));
  if (read && bytes.length > TUNNEL_READ_REPLY_MAX) return { t: 'r', i: ask.i, s: 0 };
  const type = h['content-type'] ?? '';
  const text = bytes.length === 0 || /^(application\/(json|[a-z.+-]*\+json)|text\/)/.test(type);
  return text
    ? { t: 'r', i: ask.i, s: res.status, h, b: bytes.toString('utf8') }
    : { t: 'r', i: ask.i, s: res.status, h, b64: bytes.toString('base64') };
}
