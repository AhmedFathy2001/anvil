import pkg from '../../package.json';

/**
 * Deployment identity + plugin-API contract, in one place.
 *
 * Self-hosted instances can lag many releases behind the always-latest hub plugin, and one plugin
 * multi-homes across several sites on different versions at once — so the plugin gates features on
 * the CAPABILITIES a site advertises, never on version-number comparison. The full contract and
 * change rules live in docs/PLUGIN_WIRE.md; the short form:
 *
 *  - Plugin-facing responses are additive-only: new fields/endpoints may appear, existing ones
 *    never change meaning or disappear within an api level.
 *  - Shipping a new plugin-facing feature family? Add its capability string here so newer plugins
 *    can detect it on older sites that lack it.
 *  - A breaking change (remove/rename/repurpose) requires bumping PLUGIN_API_LEVEL and a
 *    release-note callout — old plugins compare it to decide "this site is too new/old for me".
 */
export const APP_VERSION: string = pkg.version;

/** Immutable git SHA baked in by CI (Dockerfile ARG). 'dev' outside a CI-built image. */
export const GIT_SHA: string = process.env.GIT_SHA || 'dev';

// Deliberately still 1 after federation was removed. The contract calls a capability removal a
// breaking change, but the plugin treats an out-of-range apiLevel as "this clan's site needs an
// update" — bumping would fire that warning on every client in the wild over a surface they can
// already detect. Dropping the capability string IS the negotiated degradation: plugins gate the
// Connect-clans UI on supports("federation"), so they hide it on their own with no update.
export const PLUGIN_API_LEVEL = 1;

// Baseline set as of v1.0.0 — everything the plugin-facing API supported when the handshake first
// shipped. Sites that predate the handshake send nothing; the plugin treats "no server block" as
// exactly this baseline.
export const PLUGIN_CAPABILITIES = [
  // This site resolves the clan from the TOKEN when the address names none, so the bare apex works
  // and a per-clan subdomain is no longer required. Plugins gate the "you can simplify your URL"
  // nudge on this, so they stay quiet against a site that still needs the old address.
  'apex-routing',
  // /api/plugin/config names the clan it answered for (`activeClan`) and lists every clan this
  // person holds a seat in (`clans[]`), so the plugin can show a switcher and then ADDRESS a clan
  // with a `/c/<slug>` prefix instead of leaving the server to re-guess on every request. Gated
  // because a plugin that offered the dropdown against a site without the fields would render it
  // empty and strand anybody who is in two clans.
  'clan-switch',
  'stats-live', // live stat overlay pushes + unified KC/XP tracking
  'drop-tiles',
  'kill-tiles',
  'timed-tiles',
  'lms-tiles',
  'value-tiles',
  'gain-tiles',
  'deathless-tiles',
  'pvp-tiles',
  'diary-tiles',
  'ca-tiles',
  'clog-tiles',
  'weekly', // SOTW/BOTW competitions
  'schedule',
  'notify', // server-forwarded Discord notifications
  'counters',
  'activity-feed',
  'ladder', // ladder format + missions board + standings
  'reveal-modes', // showdown / lucky-draw / bounty / rotating reveal policies
  'config-etag', // conditional GET on /api/plugin/config + /board
  'bingo-missions', // mid-event announced mission tiles on a normal bingo (lockout/bonus/decay/expiry)
  // A mission can pay places: /api/plugin/config carries each open mission's prize ladder (points
  // and gp per finishing position) and the clan coffer's available balance, so the in-game board can
  // say what is actually on the line — including that the pot is dry and the place pays points.
  'mission-prizes',
  // Live push for the hiscores counters that are neither a boss nor a skill. The wire accepts any
  // key in HISCORES_ACTIVITIES; which of them a client can actually read is the plugin's business.
  'activity-stats',
  // Server-relayed OBS clips: POST /api/plugin/clip uploads the video and the server posts it to the
  // clan's clips channel, so members don't each paste a webhook into their plugin config.
  'clip-relay',
  // Site-picked OBS clips (lib/clipRules): /api/plugin/moments replies with `clips: [{ key, saveAt,
  // token, replay }]` (OBS video) and `replays: [{ key, saveAt, replay }]` (scene replay only), POST
  // /api/plugin/clip takes `payload_json: { token }`, and /api/plugin/config's `me` carries `clips`
  // (OBS video on) and `replays` (the Clips switch). The plugin saves its replay buffer when told and uploads.
  'clips',
  // Player card: GET /api/players/<rsn>/card — the plugin's Lookup and You tabs. Read-only; a plugin
  // against a site without it opens the profile in the browser instead.
  'player-card',
  // /api/plugin/config carries `panel`: the side panel's tile rows, "Active now" (the caller included)
  // and the schedule in display order, so the plugin draws them instead of working them out
  // (lib/pluginPanel). A plugin that relies on it needs the site to ship first.
  'panel-view',
  // The same route answers for names with NO Anvil account from the OSRS hiscores (lib/
  // publicHiscoresCard): a card with `source: 'hiscores'` and `fetchedAt`, no clan or log. May 503
  // with Retry-After when the global lookup budget is spent. Without it, such names 404.
  'player-card-hiscores',
  // GET /api/players/<rsn>/cas — the Lookup tab's combat achievements (lib/combatTasks caLookup), fetched
  // when the tab opens. 404 for a name with no synced tasks.
  'player-cas',
  // Goals: GET/POST/DELETE /api/plugin/goals — the You tab's own targets (99 Slayer, 500 Vorkath, a
  // finished log page). Progress is read from the player card, so nothing new is polled.
  'goals',
  // Clan card + lookup: GET /api/clans/<slug>/card and /api/clans/lookup?q= — the Clan tab's own-clan
  // card, clan lookup, and clan compare in the plugin.
  'clan-card',
  // Event rosters: GET /api/plugin/event/<id>/roster — the plugin's Teams page, paged (lib/eventRoster).
  // Without it the plugin shows no Teams row at all.
  'event-roster',
  // GET/POST /api/plugin/ui: the side panel's Lookup and You tabs built here and drawn by the plugin's
  // one renderer (lib/pluginUi): player and clan cards, log pages, CAs, compare, goals. A plugin that
  // draws them this way has none of that code, so it needs the site to ship first.
  'plugin-ui',
  // The panel's `img` node (lib/pluginUi/nodes): a tile's proofs show small thumbnails served by
  // /api/plugin/proof-image. A plugin that draws them sends X-Anvil-Panel-Images: 1 on its UI calls,
  // and only then does a view carry one; older plugins get the same list as text.
  'panel-images',
  // Tile tracker: GET /api/plugin/event/<id>/tile/<tileId>/progress — every team's progress on one
  // tile with its top contributors, for the plugin's pinned in-game widget (lib/tileTracker).
  'tile-tracker',
  // Collection log, personal bests and (later) quests/diaries/CAs pushed from the plugin to a
  // member's profile. Advertised only once the endpoints and tables exist, because the plugin gates
  // ALL of its reading on this: an older site is never polled, and a newer plugin against it does
  // no widget reads, queues nothing and sends nothing.
  'profile-sync',
  // POST /api/plugin/clog accepts `unlocks: [{ name, kcName?, kc? }]` — the in-game unlock line sent
  // as it fires, so the profile's recent unlocks carry the real date and the KC it dropped at instead
  // of whatever the next sync reads (lib/clogUnlock).
  'clog-live-unlock',
  // Seasonal routing: /api/plugin/notify accepts `seasonal: true` and posts to the clan's Leagues
  // channel (falling back to the normal one), marking the embed as seasonal.
  'leagues-channel',
  // Game modes (lib/worldModes): every plugin request may carry X-World-Types / X-World-Activity, and
  // a notification a `world` block. The site maps that to Leagues, Deadman, hardcore, Grid Master or
  // a mode it names itself, routes the post per the clan's Game modes settings, and drops credit
  // (tiles, competitions, profile) from any of them. Informational: the plugin sends the headers
  // regardless, and an older site ignores them.
  'world-modes',
  // Starting shot (lib/startProof): /api/plugin/config carries a `startProof` block and
  // POST /api/events/:id/start-proof accepts the capture, so the plugin can show its button.
  'start-proof',
  // Account progress: POST /api/plugin/progress stores quest points, combat-achievement points and
  // tier, and diary counts per member (lib/memberProgress). Gated so a plugin doesn't push into a
  // 404 on a site that predates the table.
  'progress',
  // Boss stats the game keeps (lib/gameValues): /api/plugin/config carries `gameValues` (vars to read
  // with the progress sample), and /api/plugin/progress takes `runs` (a Colosseum run's cleared waves)
  // to count per-wave clears from now on.
  'game-values',
  // Highlight feed: POST /api/plugin/moments takes pets/drops/deaths as the client saw them and the
  // server decides which competition week or board they belong to (lib/moments). Gated because a
  // plugin that pushed these at a site without the endpoint would just collect 404s.
  'moments',
  // Tile conditions (lib/tileConditions): the rule table carries `on: 'raid'` rules marked `site: true`,
  // and POST /api/plugin/facts takes `raid` facts (time, party, scale, deaths, level, teammates, the
  // count line), kill facts' count line (`c`) and loot's raid level/deaths. The site judges them and
  // says the result in the reply's notes. Gated so a plugin never reports raids to a site that drops them.
  'raid-facts',
  // Drop facts (lib/dropFacts): /api/plugin/config carries `dropFacts`, telling the plugin which
  // monster a pet actually comes from and which items a source hands over every kill. Gated because
  // the plugin's fallbacks differ — without it, a pet is attributed to the last loot event it saw
  // and nothing is known to be guaranteed.
  'drop-facts',
  // /api/plugin/config carries `luckItemIds` on a board: drops the plugin reports as moments whatever
  // their price, so event luck sees untradeable uniques (lib/eventLuck).
  'luck-drops',
  // Physical OSRS Clan Coffer observations. A plugin only reads/posts these when the endpoint is
  // advertised, so older self-hosted sites do not receive a stream of 404s.
  'coffer-sync',
  // The coffer's clan-chat line (POST /api/plugin/coffer/broadcast, lib/cofferBroadcast): every member's
  // plugin reports it, so mobile deposits are seen and credited by name. Gated for the same 404 reason.
  'coffer-chat',
  // Team-private tile claims (lib/tileClaims): the AUTHED /api/plugin/board carries `claims` on each
  // tile the caller's team has called, and POST/DELETE /api/plugin/claims makes or drops your own.
  // Gated so a plugin shows the claim menu only where a click can actually land.
  'tile-claims',
  // Site-built embeds (lib/pluginEmbeds): /api/plugin/notify accepts `{kind, facts}` and composes the
  // Discord embed itself, so a plugin can stop shipping embed wording. A plugin only sends facts where
  // this is advertised; the old `embed` passthrough stays for released plugins.
  'site-embeds',
  // Level milestone rules (lib/levelRules): /api/plugin/config carries `levelRules` {clan, personal}
  // for a signed-in member, and /api/plugin/notify accepts kind `level` (any skill level) and
  // `totalLevel.milestone`, re-checking each destination's rules before posting. Without it the
  // plugin keeps its built-in 99s / every-100-from-1800 / max behaviour.
  'level-rules',
  // Chat-line overrides (lib/chatPatterns): GET /api/plugin/chat-patterns serves staff-edited
  // replacements for the plugin's built-in line regexes, so a Jagex rewording is a site edit rather
  // than a hub release. The plugin re-validates each and keeps its default on anything it rejects.
  'chat-patterns',
  // Tile lab (lib/lab): GET /api/plugin/lab/scenarios hands platform staff's dev client the replay
  // scenarios authored on /staff/lab. Only the test harness reads it; the hub plugin never does.
  'lab-scenarios',
  // Game-mode events (lib/modeLines): on a game-mode world the plugin forwards highlighted game
  // messages to POST /api/plugin/mode-lines, and the site decides which are relics, unlocks or tasks.
  'mode-lines',
  // Optional screenshot on a mode-lines batch. Plugins keep the JSON-only request for older sites.
  'mode-line-screenshots',
  // The in-game chat feed (lib/chatFeed): moments feed other players' chat (and take 'clog', 'diary'
  // and 'quest', which only the feed reads), POST /api/plugin/presence takes the guest channel the
  // character sits in, and push tickets with ?feed=1 hear {"t":"feed"} lines even with no board.
  'chat-feed',
  // Deaths (lib/deathSource): a death moment may name what the player was FIGHTING, marked
  // sourceKind 'fought', when nothing had them targeted; the site keeps it only when it's a boss.
  'death-fought',
  // GET /api/plugin/brief: the login lines and the chat colour palette (lib/chatBrief, lib/chatLook).
  'login-brief',
  // Ghost clans (lib/gameClans): POST /api/plugin/game-clan takes the character's OWN row from the
  // in-game clan settings — clan name, rank, rank title, join date — on login and on change. Never
  // the member list. Works with no Anvil clan; feeds the profile's clan line and the hidden page.
  'game-clan',
  // Game-value counters (lib/gameCounters): /api/plugin/config carries `gameCounters`, the varbits/
  // varps whose changes credit kill tiles by name, and the submissions route accepts the
  // 'unverified_counter' flag for the ones nobody has checked in game yet.
  'game-counters',
  // Live panel lists (lib/panelRows): the plugin UI's `feed` node, push messages {"t":"rows"} /
  // {"t":"rowsdel"} that grow or trim it, push tickets with ?rows=1 for a plugin with no board, and
  // the Feed tab (view 'feed') with its event chat.
  'panel-rows',
  // Supporter flair in normal game chat: GET /api/plugin/chat-flair lists Supporters' character
  // names with their colours (and a Patron's star), for the plugin to paint locally. Public, cached;
  // the plugin sends nothing about who it sees.
  'chat-flair',
  // The same list versioned (lib/chatFlairFeed): GET chat-flair/v?since= for the version and its
  // deltas, chat-flair/v/<v> for the whole compact list (CDN-cached), and {t:'flair'} deltas on the
  // push socket for a ticket that asked (?flair=1).
  'chat-flair-v',
  // The site matches tiles (lib/pluginFacts): GET /api/plugin/rules is what the client decides on
  // the spot (screenshots, instant chat lines, XP/KC step lines); POST /api/plugin/facts takes what
  // it saw (loot, hauls, kills) and credits drop, kill and value tiles through the submissions route.
  'rules',
  // What a person's plugin posts lives on the site (lib/notifyPrefs, /settings): /config carries the
  // resolved `me` block, /rules the rare-drop screenshot gate, and /notify judges a drop candidate
  // (facts.judge, lib/notifyDrops). POST /api/plugin/notify-prefs takes the old RuneLite values once.
  'notify-prefs',
  // In-game chat relay (lib/push/relay, lib/chatRelay): push tickets with ?relay=1&world=(&fc=) may send
  // their own public/clan/friends chat lines ({"t":"say"}) and hear {"t":"relay"};
  // POST /api/plugin/chat-relay/report reports one. Event chat in the chatbox: {"t":"rows"} chat pushes
  // carry `cb`/`cb1`, and GET /api/plugin/chat-chans lists where the chatbox input may post.
  'chat-relay',
  // Guides (lib/pluginUi/guidesView): view 'guides' for the Lookup tab's Guides mode, the `copy` and
  // `tab: 'lookup'` actions, and POST/DELETE /api/plugin/items (what the player holds, owner-only).
  // The plugin offers Guides and pushes items only against a site that lists this.
  'guides-panel',
  // The pre-trip check (lib/tripCheck, pluginUi/tripView): /api/plugin/config (and /api/version) carry
  // `tripRegions`, POST /api/plugin/items takes `state` {book, pouch, pray}, and view 'trip' answers
  // {ui, warn} for the plugin's overlay when the bank closes in one of those regions.
  'trip-check',
  // The pre-trip check's next-trip target (lib/tripTarget): view 'trip' takes `target` (a trip key,
  // a saved setup's, or 'clear') and answers `armed`; POST /api/plugin/items takes `tripEnd` and
  // answers `armed`. While armed, the plugin asks on a bank close at ANY bank, once per trip.
  'trip-target',
  // Look up before typing (lib/pluginUi/recruitUi): view 'lookup-home' (mode players | clans; no mode =
  // Clans for someone in no clan, else Players), and 'clans' with an empty q / 'player' with an empty rsn
  // answer the same lists. A clan's card carries its recruiting block with "Ask to join on Anvil".
  'lookup-home',
] as const;

/** The `server` block returned to the plugin (and /api/version). */
/**
 * The address this deployment would rather be reached at.
 *
 * One site now serves every clan, so a per-clan subdomain is a legacy address that resolves the
 * clan from the Host instead of from the caller's token. Both still work, but the apex is the one
 * that keeps working when someone joins a second clan — so the plugin can compare what a user
 * typed against this and offer to move them.
 *
 * SERVER-ADVERTISED RATHER THAN BAKED INTO THE PLUGIN, because Anvil is self-hostable: a hard-coded
 * anvilosrs.com would tell every self-hoster to point their plugin at somebody else's server. Each
 * deployment names its own, and a plugin that receives nothing simply says nothing.
 */
export function canonicalUrl(): string | null {
  // The APEX is the canonical address, by definition: a clan lives at `<slug>.<apex>`, and the apex
  // itself is the clanless surface that serves every clan. Deriving it from ANVIL_APEX_DOMAIN
  // rather than a second setting means a deployment cannot advertise an address that disagrees
  // with the one it actually answers on — and preview/staging get their own for free.
  //
  // APP_URL still wins when set, for a deployment whose public address is not simply its apex
  // (a custom domain in front, say).
  // Read straight from the environment rather than importing clanContext's apexDomain(): this
  // module is pure metadata, called on every /config response, and clanContext pulls in the whole
  // database module graph. One duplicated env read is a much smaller price than that coupling.
  const raw = (process.env.APP_URL || '').trim()
    || (process.env.ANVIL_APEX_DOMAIN || '').trim().toLowerCase();
  if (!raw) return null;
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/**
 * 'push-tunnel': a direct socket also carries the plugin's API requests (lib/push/tunnel), HTTP the
 *   fallback.
 * 'push-direct': the plugin may open the socket with its own headers and X-Anvil-Ticket-Path, and the
 *   push server fetches (and renews, in place) the ticket on the box (push/server acceptDirect).
 * 'push-ws': GET /api/plugin/push/ticket hands a signed pass onto the live push socket
 * (push/server.ts), which sends the team's progress, the board and pinned-tile numbers as they change
 * (lib/push/views; docs/PLUGIN_WIRE.md). Advertised only
 * where that server runs (PUSH_WS=1), so a plugin never dials a socket nobody answers; without it,
 * plugins poll exactly as before.
 */
export function pushEnabled(): boolean {
  return process.env.PUSH_WS === '1';
}

/**
 * The pre-trip check, its setups and loadouts, while they are being finished: on at a beta (or local)
 * address only. TRIP_CHECK=1 / 0 overrides. Off, the site drops 'trip-check' and 'trip-target' (the
 * plugin then does nothing trip-related) and hides every way in.
 */
export function tripEnabled(): boolean {
  const v = process.env.TRIP_CHECK;
  if (v === '1') return true;
  if (v === '0') return false;
  const host = (canonicalUrl() ?? '').replace(/^https?:\/\//, '');
  return !host || host.startsWith('beta.') || host.startsWith('localhost') || host.startsWith('127.');
}

/** 'trip-auto': the plugin asks on its own at a trip's bank (panel opened, "Checking…"). TRIP_AUTO=1 only. */
export function tripAutoEnabled(): boolean {
  return tripEnabled() && process.env.TRIP_AUTO === '1';
}

export function serverInfo() {
  const trip = tripEnabled();
  return {
    version: APP_VERSION,
    sha: GIT_SHA,
    apiLevel: PLUGIN_API_LEVEL,
    capabilities: [
      ...PLUGIN_CAPABILITIES.filter((c) => trip || (c !== 'trip-check' && c !== 'trip-target')),
      ...(pushEnabled() ? ['push-ws', 'push-direct', 'push-tunnel'] : []),
      ...(tripAutoEnabled() ? ['trip-auto'] : []),
    ],
    // Where this deployment prefers to be called. Additive: older plugins ignore it.
    canonicalUrl: canonicalUrl(),
    // Where the plugin opens the push socket, when not on the site's own host (pushHost()).
    ...(pushEnabled() && pushHost() ? { push: pushHost() } : {}),
  };
}

/**
 * The host the plugin dials for the push socket, when that differs from the site's.
 *
 * Behind Bunny the site's own address is billed per socket-minute, so the socket gets a host that
 * stays on Cloudflare (PUSH_PUBLIC_HOST, e.g. push.anvilosrs.com). A user whose network blocks
 * Cloudflare loses only the socket and polls through Bunny, as every plugin already does without
 * one. The plugin only accepts a subdomain of the site it is calling.
 */
export function pushHost(): string | null {
  const h = (process.env.PUSH_PUBLIC_HOST ?? '').trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
}
