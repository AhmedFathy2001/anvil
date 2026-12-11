import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireSecret } from '@/lib/env';
import { clanBasePath, isPlatformPath, kindOfSegment, loginHref } from '@/lib/clanScopedPaths';
import {
  CLAN_PREFIX_HEADER,
  CLAN_PROOF_HEADER,
  CLAN_KIND_HEADER,
  CLAN_SLUG_HEADER,
  PATHNAME_HEADER,
  PATH_HEADERS,
  PATH_PROOF_HEADER,
  SEARCH_HEADER,
  constantTimeEqual,
  pathHeaderProof,
  provenClan,
  setProvenClan,
} from '@/lib/requestHeaderProof';

const ADMIN_SESSION_SECRET = requireSecret('ADMIN_SESSION_SECRET', 'dev-admin-secret');
const CAPTAIN_SESSION_SECRET = requireSecret('CAPTAIN_SESSION_SECRET', 'dev-captain-secret');
const PLAYER_SESSION_SECRET = requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret');

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSign(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

async function verifyToken(token: string, secret: string): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  let payload: string;
  try {
    payload = atob(encodedPayload);
  } catch {
    return null;
  }
  const expectedSignature = await hmacSign(payload, secret);
  if (!constantTimeEqual(signature, expectedSignature)) {
    return null;
  }
  return payload;
}

// ── Telling our own clan header apart from a forged one ─────────────────────────────────────
//
// `x-anvil-clan-slug` decides which clan a request is for, and lib/clanContext prefers it over the
// Host. A client can put any header on a request, so an unstripped one lets anybody resolve any
// clan on a host that is not theirs — exactly the property the Host-as-allowlist-key design exists
// to hold. It has to be stripped.
//
// But it cannot be stripped unconditionally, which is what it did before, because MIDDLEWARE RUNS
// TWICE on a rewritten path:
//
//     pass 1   /c/bravo/api/plugin/config   no slug in  →  sets slug=bravo, rewrites to /api/…
//     pass 2   /api/plugin/config           slug=bravo in →  deleted, and the path no longer says
//                                                            which clan it was
//
// So every clan-prefixed request silently lost its clan and fell back to the Host or the token —
// `/c/bravo/…` answering for alpha, and the routes that resolve a clan only from the address
// (submissions, start-proof, upload) resolving nothing at all on the apex.
//
// The fix is to make the header self-proving. Pass 1 attaches an HMAC over the slug; the strip keeps
// a slug that carries a valid one and drops everything else. A caller cannot forge it without the
// secret, and never sees a valid one either — these headers travel inward to the route handler, not
// outward to the client. The proof itself lives in lib/requestHeaderProof, which every reader of
// these headers checks against: a path this middleware's matcher skips arrives with whatever the
// caller wrote, so stripping here alone was never enough.

/**
 * Drop clan headers unless they are ours from an earlier pass over the same request.
 *
 * Fails closed: anything unproven is removed, so a forged header is worth nothing and the worst a
 * broken proof can do is send the request back to resolving its clan from the address.
 */
async function stripForeignClanHeaders(request: NextRequest, downstream: Headers): Promise<void> {
  const proven = await provenClan(request.headers);
  if (proven) {
    // Re-derive the prefix rather than trusting the one that arrived: only the slug and kind are
    // proven, and one signed value should not vouch for a second unsigned one travelling beside it.
    downstream.set(CLAN_PREFIX_HEADER, clanBasePath(proven));
    return;
  }
  downstream.delete(CLAN_SLUG_HEADER);
  downstream.delete(CLAN_KIND_HEADER);
  downstream.delete(CLAN_PREFIX_HEADER);
  downstream.delete(CLAN_PROOF_HEADER);
}

/**
 * The path and query this request is forwarded inward with, signed so layouts can tell it from one a
 * caller wrote. EVERY branch that forwards a request calls this — a branch that forgot used to leave
 * the caller's own x-anvil-pathname in place.
 */
async function setPath(downstream: Headers, pathname: string, search: string): Promise<void> {
  downstream.set(PATHNAME_HEADER, pathname);
  downstream.set(SEARCH_HEADER, search);
  downstream.set(PATH_PROOF_HEADER, await pathHeaderProof(pathname, search));
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** This app's Activity host. Unset client id: no discordsays.com page may write at all. */
function ownActivityOrigin(): string {
  const id = (process.env.DISCORD_CLIENT_ID ?? '').trim();
  return /^\d{5,25}$/.test(id) ? `https://${id}.discordsays.com` : 'none';
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── The Discord Activity's frame (lib/discordActivity) ─────────────────────────────────────
  // Inside Discord the site is served from <app id>.discordsays.com, and its session cookie there is
  // SameSite=None (it has to be, to live in Discord's frame). Every other app's Activity is also on
  // discordsays.com, which browsers count as the same site, so SameSite would not stop one of them
  // writing to Anvil as the person. A write from a discordsays.com page is only taken from ours.
  if (!SAFE_METHODS.has(request.method)) {
    const origin = request.headers.get('origin') ?? '';
    if (/^https:\/\/[^/]+\.discordsays\.com$/i.test(origin) && origin.toLowerCase() !== ownActivityOrigin()) {
      return NextResponse.json({ error: 'Not allowed from another app.' }, { status: 403 });
    }
  }

  // ── Clans are addressed by PATH ────────────────────────────────────────────────────────────
  //
  // `/c/<slug>/anything` is the canonical address of a clan's pages. The clan used to come from the
  // Host, which made every clan a separate site you had to travel to; the point of one platform is
  // that they sit together, so browsing from the directory into a clan and back out never changes
  // hostname.
  //
  // The file tree is untouched. This rewrites the URL back to the route that already exists and
  // hands the slug along in a header, which lib/clanContext reads in preference to the Host. A
  // route group under app/c/[slug] would have meant physically moving thirty page directories and
  // re-addressing every API route with them, for the same result.
  //
  // API calls carry the prefix too — `/c/<slug>/api/...` — so a request is self-describing about
  // which clan it is for, rather than depending on a header the caller might forget to send.
  // THESE HEADERS ARE OURS, NOT THE CALLER'S — but "ours" is the hard half. See
  // stripForeignClanHeaders: this used to strip unconditionally, which was correct about the
  // attacker and wrong about us, because middleware runs a SECOND time on the rewritten path and
  // the second pass threw away what the first had just decided.
  const downstream = new Headers(request.headers);
  // The path headers are never the caller's, on any pass: this pass sets its own below. (A second
  // pass over a rewritten path recomputes the same values from the rewritten URL.)
  for (const name of PATH_HEADERS) downstream.delete(name);
  await stripForeignClanHeaders(request, downstream);

  // `/c/<slug>` is a clan, `/s/<slug>` a creator space (lib/clanScopedPaths clanBasePath).
  const clanPath = /^\/([cs])\/([a-z0-9-]{2,32})(\/.*)?$/.exec(pathname);
  if (clanPath) {
    const [, segment, slug, rest] = clanPath;
    const kind = kindOfSegment(segment);
    const inner = rest && rest !== '/' ? rest : '/';

    // A PLATFORM path underneath a clan prefix is not that clan's page. `/c/theafkspot/leaderboard`
    // rendered the platform leaderboard perfectly happily, which is wrong twice over: every apex
    // page gained a second address that would drift from the first, and — the real hazard — it
    // arrived carrying `x-anvil-clan-slug` for a clan the page never asked about. That is the
    // header-injection shape again, just spelled in the URL instead of a header: anyone could pick
    // the clan a platform route sees by choosing which prefix to walk in through.
    //
    // Split the same way as the old hostnames below, and for the same reason: pages move to the one
    // canonical address, /api keeps answering where it is asked. Redirecting an API call would
    // rewrite a POST body's destination under clients that handle 308 badly, for no gain — nothing
    // legitimate builds these, since every link and fetch goes through withClanPrefix, which does
    // not prefix a platform path in the first place. Dropping the header is the part that matters.
    // The one exception: a clan's own leaderboard is its roster ranking (/members), which exists per
    // clan. Everything else platform-side is global and goes to the apex.
    if (inner === '/leaderboard' && kind === 'clan') {
      const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
      const forwardedHost = request.headers.get('host') ?? request.nextUrl.host;
      return NextResponse.redirect(new URL(`/${segment}/${slug}/members`, `${proto}://${forwardedHost}`), 308);
    }
    if (isPlatformPath(inner)) {
      const url = request.nextUrl.clone();
      url.pathname = inner;
      if (inner.startsWith('/api/')) {
        await setPath(downstream, inner, request.nextUrl.search);
        return NextResponse.rewrite(url, { request: { headers: downstream } });
      }
      // Next parses this Location itself and throws ERR_INVALID_URL on a relative one, so it has to
      // be absolute — but built from the FORWARDED host, never from request.nextUrl. Caddy
      // terminates TLS in front, so the URL that reached this process says `http://…:3000`, and
      // handing that back sends the browser somewhere that does not exist off this machine. The
      // hostname redirect below dodges the same trap by rebuilding from the apex; here the host is
      // already the right one, so echo it. The fallbacks are for `next dev`, where nothing is in
      // front and the scheme really is http.
      const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
      const forwardedHost = request.headers.get('host') ?? request.nextUrl.host;
      const to = new URL(`${inner}${request.nextUrl.search}`, `${proto}://${forwardedHost}`);
      return NextResponse.redirect(to, 308);
    }

    // `/admin` is only a door to the dashboard (app/admin/page.tsx redirects). Doing it here, one hop,
    // spares the browser rendering the admin shell just to be sent on. Built from the forwarded
    // host for the same reason as the platform-path redirect above.
    if (inner === '/admin' || inner === '/admin/') {
      const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
      const forwardedHost = request.headers.get('host') ?? request.nextUrl.host;
      return NextResponse.redirect(new URL(`/${segment}/${slug}/admin/dashboard${request.nextUrl.search}`, `${proto}://${forwardedHost}`), 307);
    }

    const url = request.nextUrl.clone();
    url.pathname = inner;
    // The slug, the prefix (so anything building a link back out can reproduce it without
    // re-parsing), and the proof that this pair came from here, so the second pass over the
    // rewritten path keeps it instead of mistaking it for something a caller sent.
    await setProvenClan(downstream, slug, kind);
    await setPath(downstream, url.pathname, request.nextUrl.search);
    return NextResponse.rewrite(url, { request: { headers: downstream } });
  }

  // ── The old per-clan hostname ──────────────────────────────────────────────────────────────
  //
  // Every installed plugin has `<slug>.anvilosrs.com` stored in it, and a hub release is slow, so
  // /api keeps answering there forever. Pages move: a 301 sends people to the one canonical address
  // instead of leaving two that drift.
  const host = (request.headers.get('host') ?? '').toLowerCase().split(':')[0];
  const apex = (process.env.ANVIL_APEX_DOMAIN || 'anvilosrs.com').toLowerCase();
  if (
    host.endsWith(`.${apex}`) &&
    host !== apex &&
    host !== `www.${apex}` &&
    !pathname.startsWith('/api/') &&
    // Next's own assets resolve relative to whatever host served the page; redirecting them would
    // break the very page doing the redirecting.
    !pathname.startsWith('/_next/')
  ) {
    const slug = host.slice(0, -(apex.length + 1));
    if (/^[a-z0-9-]{2,32}$/.test(slug) && !slug.includes('.')) {
      // Built from the apex rather than cloned from the request: the incoming URL carries the
      // container's own port and http scheme (Caddy terminates TLS in front), and cloning hands
      // both straight back to the browser as `https://apex:3000/...`.
      // A platform page asked for on a clan hostname belongs to the apex, not under that clan's
      // prefix — sending it to /c/<slug>/leaderboard would only bounce off the guard above, so go
      // straight there. Note this reads `pathname`, the ORIGINAL path: on this branch no prefix has
      // been stripped, because there was never one to strip.
      const dest = isPlatformPath(pathname) ? pathname : `/c/${slug}${pathname === '/' ? '' : pathname}`;
      const to = new URL(dest, `https://${apex}`);
      to.search = request.nextUrl.search;
      return NextResponse.redirect(to, 301);
    }
  }


  // Protect admin routes — all auth flows through Discord OAuth at /login now.
  if (pathname.startsWith('/admin')) {
    // Under /c/<slug> this is the second pass, over the path with the prefix taken off: put it back,
    // or signing in lands on the apex instead of the clan page that was asked for.
    const loginUrl = new URL(loginHref(downstream.get(CLAN_PREFIX_HEADER) ?? '', pathname), request.url);
    const token = request.cookies.get('admin_session')?.value;
    if (!token) {
      return NextResponse.redirect(loginUrl);
    }
    const payload = await verifyToken(token, ADMIN_SESSION_SECRET);
    if (!payload) {
      return NextResponse.redirect(loginUrl);
    }
    // Freshness is the last thing this layer can honestly judge. Reject a session older than the
    // cookie's life even with a valid signature, so a replayed token cannot reach admin pages.
    try {
      const data = JSON.parse(payload);
      const iat = typeof data.iat === 'number' ? data.iat : 0;
      if (Date.now() - iat > 30 * 24 * 60 * 60 * 1000) {
        return NextResponse.redirect(loginUrl);
      }
    } catch {
      return NextResponse.redirect(loginUrl);
    }

    // AND NOTHING ELSE. Ninety lines of role-based routing used to live here, decided from the role
    // baked into the token. With one deployment serving many clans that claim is meaningless — a
    // cookie minted on one clan's host says `admin` on every other — and middleware runs at the edge
    // with no database to check it against. The routing moved to the admin layout, which resolves
    // the grant for the clan actually being looked at (lib/adminAccess).
  }

  // Protect captain routes (except the login page itself)
  if (pathname.startsWith('/captain') && pathname !== '/captain') {
    const token = request.cookies.get('captain_session')?.value;
    if (!token) {
      return NextResponse.redirect(new URL('/captain', request.url));
    }
    const payload = await verifyToken(token, CAPTAIN_SESSION_SECRET);
    if (!payload) {
      return NextResponse.redirect(new URL('/captain', request.url));
    }
    try {
      const data = JSON.parse(payload);
      if (data.role !== 'captain' || typeof data.teamId !== 'number') {
        return NextResponse.redirect(new URL('/captain', request.url));
      }
    } catch {
      return NextResponse.redirect(new URL('/captain', request.url));
    }
  }

  // Protect player dashboard (except login page and direct link)
  if (pathname === '/player/dashboard') {
    const token = request.cookies.get('player_session')?.value;
    if (!token) {
      return NextResponse.redirect(new URL('/player', request.url));
    }
    const payload = await verifyToken(token, PLAYER_SESSION_SECRET);
    if (!payload) {
      return NextResponse.redirect(new URL('/player', request.url));
    }
    try {
      const data = JSON.parse(payload);
      if (data.role !== 'player' || typeof data.playerId !== 'number') {
        return NextResponse.redirect(new URL('/player', request.url));
      }
    } catch {
      return NextResponse.redirect(new URL('/player', request.url));
    }
  }

  // Unified "My Team" surface — open to any logged-in Discord user; the page itself
  // resolves captain/player membership per team.
  if (pathname.startsWith('/team')) {
    // Under /c/<slug> this is the second pass, over the path with the prefix taken off: put it back,
    // or signing in lands on the apex instead of the clan page that was asked for.
    const loginUrl = new URL(loginHref(downstream.get(CLAN_PREFIX_HEADER) ?? '', pathname), request.url);
    const token = request.cookies.get('admin_session')?.value;
    if (!token) {
      return NextResponse.redirect(loginUrl);
    }
    const payload = await verifyToken(token, ADMIN_SESSION_SECRET);
    if (!payload) {
      return NextResponse.redirect(loginUrl);
    }
  }

  // Forward the pathname to server components so layouts/pages can make path-aware decisions the
  // token alone can't drive — e.g. the admin shell redirects a board-scoped editor (live editorScope
  // read from the DB) off any non-/admin/events page, even when their session token predates the
  // editorScope field. Middleware here is only the coarse gate.
  // `downstream` above, not a fresh copy of the request: a fresh copy would carry the caller's
  // own x-anvil-clan-slug straight back in, which is the whole bug.
  // The query too — a page redirecting a clanless address keeps ?invite=… intact.
  await setPath(downstream, pathname, request.nextUrl.search);
  return NextResponse.next({ request: { headers: downstream } });
}

export const config = {
  // Everything except Next's own assets and the files it serves verbatim. The clan prefix can
  // appear in front of ANY path, and the subdomain redirect has to see every page request, so the
  // narrow list of gated prefixes this used to carry would miss both.
  // `/img/` is the cached game art (app/img/*): public, clanless, and never under a clan prefix, so
  // it skips this entirely — no auth, no clan rewrite, no legacy-host redirect hop.
  //
  // The file-extension exclusion is for public/ files, but it matches real routes too:
  // `/admin/events/5.png` routes to admin/events/[eventId]. So every prefix whose pages decide access
  // or clan from what middleware forwards is listed again in full; Next ORs the entries. Readers
  // also check lib/requestHeaderProof, so a path this still misses is "unknown", never "trusted".
  matcher: [
    '/((?!_next/static|_next/image|img/|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml|webmanifest)$).*)',
    '/admin/:path*',
    '/staff/:path*',
    '/team/:path*',
    '/captain/:path*',
    '/player/:path*',
    '/events/:path*',
    '/c/:path*',
    '/api/:path*',
  ],
};
