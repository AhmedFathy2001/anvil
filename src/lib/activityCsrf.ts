// Which writes the site refuses as cross-site forgeries (middleware). Pure: no database, edge-safe.
//
// The site's own session cookie is SameSite=Lax, so a browser never attaches it to another site's
// POST. The Discord Activity's copy (lib/discord-login, `activity`) is SameSite=None + Partitioned:
// it has to be, to live in Discord's frame, and so the browser WILL attach it to a write from any page
// framed under discord.com (another app's Activity on discordsays.com, a page nested in one, a
// sandboxed frame posting with `Origin: null`). Refusing only other discordsays.com origins left the
// rest open, so the check is an allowlist:
//
//   - a write for the Activity (from our Activity origin, or addressed to a discordsays.com host)
//     must come from our Activity origin, same-origin where the browser says so;
//   - any write carrying a session cookie must not be cross-site, and never from `Origin: null`;
//   - another app's Activity origin is refused outright.
//
// Requests with no session cookie and no Activity marks (webhooks, the plugin, the bot) are left to
// their routes, as before.

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The cookies that carry a signed-in person (lib/auth). */
export const SESSION_COOKIES = ['admin_session', 'captain_session', 'player_session'] as const;

const DISCORDSAYS_ORIGIN = /^https:\/\/[^/]+\.discordsays\.com$/i;
const DISCORDSAYS_HOST = /(^|\.)discordsays\.com(:\d+)?$/i;

/** This app's Activity origin, or 'none' when no valid client id is set (no Activity may write). */
export function activityOriginFor(clientId: string | null | undefined): string {
  const id = (clientId ?? '').trim();
  return /^\d{5,25}$/.test(id) ? `https://${id}.discordsays.com` : 'none';
}

export interface WriteRequest {
  method: string;
  /** The Origin header, or null when absent. */
  origin: string | null;
  /** Sec-Fetch-Site, or null when absent (non-browser clients, older browsers). */
  secFetchSite: string | null;
  host: string | null;
  forwardedHost: string | null;
  /** Any of SESSION_COOKIES is present. */
  hasSessionCookie: boolean;
  /** activityOriginFor(DISCORD_CLIENT_ID). */
  ownActivityOrigin: string;
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Why this write is refused, or null to let it through. */
export function writeRefusal(r: WriteRequest): string | null {
  if (SAFE_METHODS.has(r.method.toUpperCase())) return null;

  const origin = r.origin?.trim().toLowerCase() || null;
  const site = r.secFetchSite?.trim().toLowerCase() || null;
  const own = r.ownActivityOrigin.toLowerCase();
  const fromDiscordsays = origin != null && DISCORDSAYS_ORIGIN.test(origin);
  const toActivityHost = [r.host, r.forwardedHost].some((h) => h != null && DISCORDSAYS_HOST.test(h.trim()));

  // Another app's Activity: never, cookie or not.
  if (fromDiscordsays && origin !== own) return 'Not allowed from another app.';

  // A write for our Activity: only from our Activity's own page.
  if (fromDiscordsays || toActivityHost) {
    if (origin !== own) return 'Not allowed from another app.';
    if (site != null && site !== 'same-origin') return 'Not allowed from another app.';
    return null;
  }

  if (!r.hasSessionCookie) return null;

  // A signed-in write from anywhere else: never cross-site, never from an opaque origin.
  if (origin === 'null') return 'Not allowed from another site.';
  if (site === 'cross-site') return 'Not allowed from another site.';
  if (site == null && origin != null) {
    // No Fetch Metadata (an older browser): the Origin has to be this host.
    const from = originHost(origin);
    const hosts = [r.host, r.forwardedHost].filter((h): h is string => !!h).map((h) => h.trim().toLowerCase());
    if (from == null || !hosts.includes(from)) return 'Not allowed from another site.';
  }
  return null;
}
