import crypto from 'crypto';

/**
 * Answer a plugin GET with a weak ETag so an unchanged poll/fetch costs no body. The plugin caches
 * the last ETag and sends it back as `If-None-Match`; a match returns **304 with no body**, otherwise
 * the full JSON plus a fresh `ETag`. Used by the high-traffic `/api/plugin/config` (30s poll) and
 * `/api/plugin/board` (clog tab) so egress stays flat as installs grow.
 *
 * The payload MUST be deterministic for the same underlying data — no per-request timestamps or
 * random key ordering — or the ETag churns and never matches. (The config codeword rotates daily,
 * which is fine: it changes the ETag once a day.)
 */
/**
 * The ETag the caller already has. Bunny (in front of the site) strips If-None-Match before it reaches
 * the origin, so the plugin also sends the same value as X-Anvil-Inm, which Bunny passes through.
 * Either one counts; a caller can only ever turn its OWN response into a 304 with it.
 */
export function ifNoneMatch(request: Request): string | null {
  return request.headers.get('if-none-match') ?? request.headers.get('x-anvil-inm');
}

// Per-caller answers, and a 304 can come from X-Anvil-Inm, which no shared cache keys on: never store them there.
const NO_SHARED_CACHE = 'private, no-cache';

export function jsonWithEtag(request: Request, payload: unknown): Response {
  const body = JSON.stringify(payload);
  const etag = 'W/"' + crypto.createHash('sha1').update(body).digest('base64') + '"';
  if (ifNoneMatch(request) === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': NO_SHARED_CACHE } });
  }
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', ETag: etag, 'Cache-Control': NO_SHARED_CACHE } });
}
