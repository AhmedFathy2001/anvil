// Client-IP resolution for coarse per-IP throttling.
//
// DESIGN: deliberately free of any `@/` import (no DB, Next, or config) so it stays unit-testable
// under Node's native TS type-stripping (`node --test`) with no bundler.

/**
 * The real client IP, from the one header a client cannot choose.
 *
 * Every public request reaches us through Cloudflare (tunnel-only; the box firewall drops 80/443),
 * and Cloudflare sets `CF-Connecting-IP` to the address that connected to IT, overwriting anything
 * the client sent. That is the only trustworthy answer on this path:
 *
 *   - `X-Real-IP` used to come first, on the belief that Caddy set it. It does not — nothing in our
 *     Caddyfiles writes it — so it passed through from the client untouched, and any caller could
 *     name a fresh rate-limit bucket on every request by sending a random one.
 *   - The rightmost `X-Forwarded-For` hop is whatever connected to Caddy, which behind the tunnel is
 *     cloudflared — the same address for every visitor, so every visitor shared ONE bucket and a
 *     single abuser could throttle everybody out of login.
 *
 * Without Cloudflare in front (local dev, a direct internal call) the rightmost XFF hop — appended by
 * whatever proxy is there — is the fallback; the leftmost is client-written and never used. Returns
 * 'unknown' when no proxy header is present, which simply shares one bucket.
 */
export function getClientIp(request: { headers: { get(name: string): string | null } }): string {
  // Bunny in front of Cloudflare: Cloudflare's header then names a Bunny server, the same for every
  // visitor behind it. Bunny's edge rule writes the visitor's own address into X-Anvil-Edge-Ip and
  // the shared secret into X-Anvil-Edge, both overwriting whatever the client sent. Without the
  // secret the address header is a client's own words and is ignored.
  const edge = edgeClientIp(request.headers.get('x-anvil-edge'), request.headers.get('x-anvil-edge-ip'));
  if (edge) return bucketOf(edge);
  // ONLY WHEN TOLD. The header is only Cloudflare's when Cloudflare is the sole way in. A self-host
  // with Caddy straight on the internet (docs/SELF_HOSTING.md) passes a client's own CF-Connecting-IP
  // through, and a fresh random one per request never hits a limit. So it is opt-in per deployment:
  // TRUST_CF_CONNECTING_IP=1 on ours (tunnel-only). Read per call so tests can toggle it.
  // DEPLOY ORDER: the env var must be live on prod/beta before this code is — without it, behind the
  // tunnel, everyone falls back to cloudflared's one XFF address and shares a single bucket.
  if (process.env.TRUST_CF_CONNECTING_IP === '1') {
    const cf = request.headers.get('cf-connecting-ip');
    if (cf && cf.trim()) return bucketOf(cf.trim());
  }
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const parts = fwd
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) return bucketOf(parts[parts.length - 1]!); // proxy-APPENDED (rightmost) — trusted
  }
  return 'unknown';
}

/**
 * The visitor's address as Bunny's edge saw it, or null when the request did not come through it.
 *
 * BUNNY_EDGE_SECRET is set on deployments behind Bunny (and the same value in the pull zone's edge
 * rule). Unset, this is always null. The compare runs over the whole secret so its timing says
 * nothing about how much of a guess was right.
 */
export function edgeClientIp(secretHeader: string | null | undefined, ipHeader: string | null | undefined): string | null {
  const secret = process.env.BUNNY_EDGE_SECRET ?? '';
  const ip = (ipHeader ?? '').trim();
  if (secret.length < 16 || !secretHeader || !ip || !sameSecret(secretHeader, secret)) return null;
  return /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null;
}

function sameSecret(given: string, secret: string): boolean {
  let diff = given.length ^ secret.length;
  for (let i = 0; i < secret.length; i++) diff |= (given.charCodeAt(i) || 0) ^ secret.charCodeAt(i);
  return diff === 0;
}

/**
 * The unit a throttle should count: an IPv4 address as is, an IPv6 address by its /64.
 *
 * One household or server is handed a whole /64 — eighteen quintillion addresses — so per-address
 * IPv6 limits are no limit at all: rotate the last half and every request is a stranger. The /64 is
 * the smallest block one subscriber reliably holds, and the conventional unit for exactly this.
 */
export function bucketOf(ip: string): string {
  if (!ip.includes(':')) return ip; // IPv4 (or an IPv4-mapped form already reduced by the proxy)
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  // Expand `::` so the first four hextets are where they belong, then keep them.
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '') || '0').join(':')}::/64`;
}
