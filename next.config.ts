import type { NextConfig } from "next";

// Response headers every page and API answer carries.
//
// FRAMING is the one that matters most. Nothing stopped another site putting any Anvil page in an
// invisible iframe, and some pages act on one click — /link-device?code=… pre-fills a code and
// "Approve" binds that RuneLite client to whoever is signed in. Framed under a decoy button, that is
// an account takeover. So nothing may be framed except the two things made to be: the Discord card
// and badge, which set their own CSP (frame-ancestors *) in their route.
//
// The CSP here is deliberately narrow — framing, <base> and plugins — because a script policy needs
// nonces threaded through Next's inline bootstrap, and a wrong one breaks every page at once.
//
// The one other framer is Discord itself: the Discord Activity (app/activity, lib/discordActivity) is
// this site served through Discord's proxy inside the Discord client, and its viewer shows site pages
// in its own frame ('self'). Only Discord's own app origins are named, never *.discordsays.com: that is
// every Activity's host, and another app's Activity must not be able to frame ours. X-Frame-Options
// can't name an origin, so it goes; every browser that matters reads frame-ancestors instead. Outside
// Discord the session cookie is SameSite=Lax, so a page framed anywhere cross-site is signed out.
const FRAME_ANCESTORS = "'self' https://discord.com https://ptb.discord.com https://canary.discord.com";
const BASE_CSP = `frame-ancestors ${FRAME_ANCESTORS}; base-uri 'self'; object-src 'none'`;
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: BASE_CSP },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // The microphone is allowed for the site's OWN pages only (never an embedded frame): the tile
  // quick-add's "Speak the list" uses the browser's speech recognition. The browser still asks the person.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=(), payment=()' },
  // Two years, every subdomain (every clan host is HTTPS behind Cloudflare). Not `preload`: that is
  // a one-way submission to the browsers' lists and wants deciding on its own.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

/**
 * The live watch pages: the same policy, plus frames from the streamer's own players. Must equal
 * LIVE_FRAME_SRC in src/lib/liveLayer/embed.ts (tests/live-layer.test.ts checks; the config can't import it).
 */
const LIVE_FRAME_SRC = "frame-src 'self' https://player.twitch.tv https://embed.twitch.tv https://www.youtube-nocookie.com https://www.youtube.com https://player.kick.com";
const LIVE_HEADERS = [{ key: 'Content-Security-Policy', value: `${BASE_CSP}; ${LIVE_FRAME_SRC}` }];

// Which build this is. A tab opened before a deploy keeps running the old client, and its next
// client-side navigation sends the new server a router-state header in the old shape — Next 16.4
// rejects that ("The router state header was sent but could not be parsed"). With a deploymentId,
// a client from another build is told to do a full page load instead: one reload after each
// deploy, no error. Unset for local/dev builds, where there is no skew to protect against.
const DEPLOYMENT_ID = process.env.GIT_SHA && process.env.GIT_SHA !== 'dev' ? process.env.GIT_SHA : undefined;

const nextConfig: NextConfig = {
  deploymentId: DEPLOYMENT_ID,

  // Emit a self-contained server bundle (.next/standalone) so the Docker image can run the app
  // with just Node — no node_modules, no `next start`. Required for the per-clan container deploy.
  output: 'standalone',

  // The middleware buffers request bodies up to this (default 10 MB). OBS clips upload bigger and are
  // cut and shrunk on the box (api/plugin/clip, lib/clipFit); every other route checks its own size.
  experimental: { proxyClientMaxBodySize: 30 * 1024 * 1024 },

  async headers() {
    return [
      {
        // Everything except the embeddable Discord card and badge, at the apex or under a clan prefix,
        // and the stream overlay page (app/overlay), which sends its own stricter CSP and lets the
        // host's dashboard preview it in an iframe (frame-ancestors 'self').
        source: '/:path((?!(?:c/[^/]+/)?(?:api/discord/(?:embed|badge)|overlay/)).*)',
        headers: SECURITY_HEADERS,
      },
      {
        // The live watch pages embed the streamer's own player (lib/liveLayer/embed): the same policy,
        // plus frames from those players only (Twitch, YouTube's no-cookie and plain hosts, Kick) and our
        // own pages. These and the broadcast pages below are the only ones with a frame-src: everywhere else frames stay as they were.
        source: '/live/:path*',
        headers: LIVE_HEADERS,
      },
      { source: '/c/:slug/live/:path*', headers: LIVE_HEADERS },
      // An event's or a week's broadcast page plays the streamer's own player too (components/broadcast
      // Stage, liveLayer EmbedPlayer) and the framed watch page: the same frames only.
      { source: '/events/:eventId/broadcast', headers: LIVE_HEADERS },
      { source: '/c/:slug/events/:eventId/broadcast', headers: LIVE_HEADERS },
      { source: '/weekly/:id/broadcast', headers: LIVE_HEADERS },
      { source: '/c/:slug/weekly/:id/broadcast', headers: LIVE_HEADERS },
    ];
  },
};

export default nextConfig;
