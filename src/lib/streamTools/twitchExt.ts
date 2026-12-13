import crypto from 'node:crypto';

// The Twitch panel extension's backend (EBS) half: verifying the JWT Twitch's extension helper hands
// the panel (window.Twitch.ext.onAuthorized → token), and which origins may call. Pure: tested in
// tests/stream-tools.test.ts.
//
// Twitch signs each viewer's token with the extension's shared secret (HS256, the secret base64 in the
// developer console, our TWITCH_EXTENSION_SECRET). The token names the CHANNEL the panel sits on
// (channel_id, the broadcaster's Twitch id) and an opaque viewer. The channel is all we use: it is
// matched to the Anvil login that PROVED it owns that Twitch account (user_twitch_links, linked by
// Twitch sign-in), and that person's panel switch.
//
// CONFIGURED = TWITCH_EXTENSION_CLIENT_ID + TWITCH_EXTENSION_SECRET. The extension is its own
// Twitch product with its own secret; the site's Twitch app (TWITCH_CLIENT_ID) is not used here.

export interface TwitchExtConfig {
  clientId: string;
  secret: Buffer;
}

export function twitchExtConfig(env: Record<string, string | undefined> = process.env): TwitchExtConfig | null {
  const clientId = env.TWITCH_EXTENSION_CLIENT_ID?.trim();
  const raw = env.TWITCH_EXTENSION_SECRET?.trim();
  if (!clientId || !raw) return null;
  const secret = Buffer.from(raw, 'base64');
  return secret.length >= 16 ? { clientId, secret } : null;
}

export interface TwitchExtClaims {
  channelId: string;
  role: string;
  opaqueUserId: string | null;
  exp: number;
}

const b64 = (s: string) => Buffer.from(s, 'base64url');

/** The claims of a valid, unexpired HS256 extension token, or null. */
export function verifyTwitchExtJwt(token: string | null | undefined, secret: Buffer, nowMs = Date.now()): TwitchExtClaims | null {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts;
  let header: { alg?: unknown; typ?: unknown };
  try {
    header = JSON.parse(b64(h).toString('utf8'));
  } catch {
    return null;
  }
  // Only HS256: never 'none', never an algorithm the token chose for itself.
  if (header?.alg !== 'HS256') return null;
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const given = b64(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(b64(p).toString('utf8'));
  } catch {
    return null;
  }
  const exp = claims.exp;
  if (typeof exp !== 'number' || exp * 1000 <= nowMs) return null;
  const channelId = claims.channel_id;
  if (typeof channelId !== 'string' || !/^[0-9]{1,20}$/.test(channelId)) return null;
  return {
    channelId,
    role: typeof claims.role === 'string' ? claims.role : 'viewer',
    opaqueUserId: typeof claims.opaque_user_id === 'string' ? claims.opaque_user_id : null,
    exp,
  };
}

/** Tests and local runs: a token as Twitch would sign it. */
export function signTwitchExtJwt(claims: Record<string, unknown>, secret: Buffer): string {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const s = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${s}`;
}

/** An extension's pages are served from https://<client id>.ext-twitch.tv: only that origin may call. */
export function twitchExtOriginOk(origin: string | null, clientId: string): boolean {
  if (!origin) return false;
  return origin === `https://${clientId.toLowerCase()}.ext-twitch.tv`;
}
