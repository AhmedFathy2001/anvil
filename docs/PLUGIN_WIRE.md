# Plugin ↔ Site wire contract

How the Anvil RuneLite plugin and an Anvil site stay compatible while shipping on
completely different schedules.

## The problem this solves

- The **plugin** installs from the RuneLite Plugin Hub, so effectively every player runs
  the **latest** plugin.
- A **site** is one deployment per clan. Hosted clans track our release channels, but
  **self-hosted instances can lag by months**.
  sites at once, each potentially on a different version.

So "check the version number" doesn't work as a compat strategy — the plugin instead asks
each site **what it can do** and gates features per-site.

## The handshake

Every response from `GET /api/plugin/config` (all shapes, enrolled or not) carries:

```json
"server": {
  "version": "1.4.2",          // the site's semver (package.json)
  "sha": "ab12cd…",            // exact commit the image was built from
  "apiLevel": 1,               // breaking-change counter, see below
  "capabilities": ["ladder", "clog-tiles", …]
}
```

The same object is public at `GET /api/version` (plus `"name": "anvil"`) for humans and
tooling.

The plugin sends `X-Anvil-Plugin-Version: <its version>` on every request, so a site can
log which plugin versions its members run and reason about dropping legacy tolerances.

### Legacy sites

Sites older than v1.0.0 send no `server` block. The plugin must treat a missing block as
exactly the **v1.0.0 baseline capability set** (the list in `src/lib/serverInfo.ts` as of
v1.0.0) — never as "supports nothing", which would break every not-yet-updated site.

## Rules of change

1. **Plugin-facing API changes are additive-only.** New fields and endpoints may appear at
   any time; existing fields never change meaning, type, or disappear within an api level.
   Both sides already tolerate the other's unknowns: GSON drops unknown JSON fields in the
   plugin; the site treats absent request fields as optional.
2. **New feature family ⇒ new capability string.** When the site grows a new plugin-facing
   surface, add a string to `PLUGIN_CAPABILITIES` in `src/lib/serverInfo.ts`, and gate the
   plugin's use of it on that string (`supports("thing")`). On sites that predate the
   feature the plugin then hides the surface instead of 404ing.
3. **Breaking changes bump `apiLevel`** (and get a loud release-note callout). The plugin
   carries a `MIN_SUPPORTED_API_LEVEL`/known-max; a site outside that range gets a clear
   "this clan's site needs an update" notice instead of mysterious failures. Treat an
   apiLevel bump as a last resort — in practice almost everything can be additive.
4. **Deprecation window.** The plugin keeps working against sites up to **two minor
   versions / ~6 months** old. Dropping tolerance for older sites is a plugin release-note
   item, not a silent change.

## Capability registry

Defined in `src/lib/serverInfo.ts` (site) — that list is the source of truth. Baseline as
of v1.0.0: `stats-live`, `drop-tiles`, `kill-tiles`, `timed-tiles`, `lms-tiles`,
`value-tiles`, `gain-tiles`, `deathless-tiles`, `pvp-tiles`, `diary-tiles`, `ca-tiles`,
`clog-tiles`, `weekly`, `schedule`, `notify`, `counters`, `activity-feed`,
`ladder`, `reveal-modes`, `config-etag`. Post-baseline additions: `bingo-missions`
(mid-event announced mission tiles on a normal bingo — the plugin gates its mission strip
on this so it isn't confused by a self-hosted site that predates the feature);
`activity-stats` (`POST /api/plugin/stats` accepts an `activities: [{key, value}]` array
alongside `stats` / `skills`, for the hiscores counters that aren't a boss or a skill);
`clip-relay` (`POST /api/plugin/clip` uploads a saved OBS clip and the server posts it to
the clan's clips channel); `leagues-channel` (`POST /api/plugin/notify` accepts
`seasonal: true`); `profile-sync` (a member's collection log + personal bests, pushed to
`POST /api/plugin/clog` and `/api/plugin/pb`); `start-proof` (the anti-stack starting shot
— a `startProof` block on `/api/plugin/config` and `POST /api/events/:id/start-proof`);
`moments` (`POST /api/plugin/moments` — the pets/uniques/deaths highlight feed for a
competition week or a running board); `raid-facts` (site-judged raid tiles and tile conditions —
below); `drop-facts` (a `dropFacts` block on
`/api/plugin/config`, below); `mission-prizes` (what a mission pays, place by place —
below); `coffer-sync` (absolute in-game Clan Coffer observations posted to
`/api/plugin/coffer`, below); `coffer-chat` (the coffer's clan-chat line posted to
`/api/plugin/coffer/broadcast`, below); `tile-claims` (team-private "I'm going for this" on board tiles —
below); `player-card` (`GET /api/players/<rsn>/card` — the side panel's
Lookup and You tabs, below); `clan-card` (`GET /api/clans/<slug>/card` — a clan as the panel shows it: members, this week's
top gainers, top players, average log, highlights, running SOTW/BOTW; public listed clans plus the
caller's own — and `GET /api/clans/lookup?q=` to find a listed clan); `goals` (`GET/POST/DELETE /api/plugin/goals` — the You tab's
own targets: `{kind: 'skill'|'boss'|'clog', metric, target, dueOn?: 'YYYY-MM-DD'}`, for a character the token owns;
progress comes from the player card).

### `tile-claims`

Team-private planning: a teammate marks a tile they intend to go for. On the **authenticated**
`GET /api/plugin/board` (bearer token, no `eventId`), a tile the caller's own team has claimed carries:

```json
"claims": [
  { "name": "AliceRSN", "note": "doing it tonight", "mine": false },
  { "name": "BobRSN", "note": null, "mine": true }
]
```

Oldest claim first. The field is **absent** on tiles nobody claimed, on the anonymous
`?eventId=` preview (always), on hidden tiles, and on tiles the team has completed — so a
board with no claims is unchanged and keeps its ETag.

Making and dropping your own claim:

```
POST   /api/plugin/claims          {"tileId": 123, "note": "optional, ≤ 80 chars"}
DELETE /api/plugin/claims?tileId=123
```

The token decides the event and team; nothing team-related is read from the body. `POST` on a
claimed tile updates your note. Errors: `404` for a tile that isn't on the event or isn't
revealed (same answer for both), `409` once the event ended or your team completed the tile,
`429` past 30 changes a minute. A plugin without the capability shows no claim UI.

### `coffer-sync`

While the Clan Coffer interface is open, the plugin reads the coin stack and posts either a
baseline or a balance transition:

```json
{
  "eventKey": "6604e6a4-29f6-4d17-979f-cfcd752c8178",
  "kind": "deposit",
  "beforeBalance": 12000000,
  "afterBalance": 17000000,
  "actorConfirmed": true
}
```

The first snapshot establishes physical state and never creates a donation. The server serializes
observations per clan and deduplicates both retry keys and distinct clients reporting the same final
balance. A continuous transition creates one approved ledger movement; the authenticated member is
named only when a nearby server-authored coffer message confirms the same direction. A gap between
server state and the client's `beforeBalance` is recorded as an unattributed reconciliation.

This is intentionally an absolute-balance protocol. It recovers after a client was offline or a
request was lost, and no client gets to say “add this amount” repeatedly. Without the capability the
plugin does not read the interface or call the endpoint.

### `coffer-chat`

Every coffer use posts a line to the whole clan chat, the person who did it included:
`Nisbro has deposited 519 coins into the coffer.` / `… has withdrawn one coin from the coffer.`
The plugin posts only its own player's line — never another member's (the hub forbids sending other
players' names) — as it saw it, with the channel's name (the message's sender):

```json
{ "line": "Nisbro has deposited 519 coins into the coffer.", "clanName": "The AFK Spot" }
```

The site parses the line and refuses one naming someone other than the reporter (403) or from a
channel that isn't this clan's in-game name (409). The line files a pending entry named after its
reporter. It books once a coffer reading shows the money: the reporter's own `coffer-sync` reading of
the same movement (attributed to them) within two minutes, either side — which joins the line instead
of filing a second entry — or a different member's reading of the same balance afterwards. Up to
50m; past that, or with no reading, it waits for a treasurer. A line never joins a reading that
isn't its reporter's own. A deposit is credited to the person named (net of coins they took out
earlier and are putting back); a withdrawal is custody. A deposit made where no plugin reports its
line (mobile) is still caught by the readings, unnamed.

### `mission-prizes`

A mission can pay its finishers in gp out of the clan's coffer, and pay different amounts
by finishing position. Two additions to `/api/plugin/config`, both inside `event`:

```
"missions": [
  {
    "tileId": 812, "label": "Any Zuk kill", "points": 400,
    "revealedAt": "2026-09-04T19:00:00.000Z",
    "decay": { "targetPct": 50, "hours": 6 }, "lockout": false,
    "prizes": [ { "place": 1, "gp": 50000000 }, { "place": 2, "gp": 10000000 } ],
    "maxClaims": 3
  }
],
"cofferAvailable": 1240000000
```

A mission dropped on a boosted day also carries `"multiplier": 2` (absent = 1x): the value
the client already computes from `points` and the decay ramp is multiplied by it. The
multiplier is stamped when the mission drops, so it stays true for a Saturday mission
finished on Monday, and `prizes` are already sent multiplied where the host boosted those
too.

`prizes` lists only the places that win gp — a points-only place is omitted rather than
sent as a zero. `maxClaims` is how many finishers the mission accepts before it closes
(absent = unlimited; the older `lockout: true` is the same thing with one place).
`cofferAvailable` is the clan balance those prizes are actually funded from, and is sent
only when a mission on the board promises gp.

**Both may be absent, and the absence means something.** A mission with no `prizes` pays
points alone. `cofferAvailable` below a prize means the pot cannot cover it today: the
mission still drops and still scores, but the winner takes points instead of gp. A client
showing "50m to first" next to an empty pot is showing a promise the site will not keep, so
render the two together or not at all.

Points are NOT duplicated here — a place's points are the tile's own value under the decay
ramp the plugin already mirrors, unless the board says otherwise, and the site freezes the
real number onto the completion at claim time either way.

### `drop-facts`

Two things about a drop the client cannot work out for itself, so the server says them.
Present on both `/api/plugin/config` shapes (enrolled and not) — the drops channel posts
with or without a live board. Built in `src/lib/dropFacts.ts` from the wiki datasets the
repo already ships, so a new boss is `npm run data:drops` rather than a plugin release.

```jsonc
"dropFacts": {
  // pet name (lowercased) -> where it really comes from.
  //   kind "npc"   — killable sources, so the plugin gets a rate and a kill count.
  //                  Several is normal: a Vet'ion jr. is one of two, and the plugin
  //                  disambiguates with what it saw and then with the player's own KC.
  //   kind "event" — raids and minigames, which have no kill table. Names the content.
  //   kind "skill" — no monster at all; `sources` is empty and `skill` is all there is.
  "pets": {
    "baby mole":   { "sources": ["Giant Mole"], "kind": "npc" },
    "vet'ion jr.": { "sources": ["Calvar'ion", "Vet'ion"], "kind": "npc" },
    "olmlet":      { "sources": ["Chambers of Xeric"], "kind": "event" },
    "beaver":      { "sources": [], "kind": "skill", "skill": "woodcutting" }
  },
  // item name (lowercased) -> the sources that drop it EVERY time, lowercased.
  // A single "*" means "wherever it drops" (a clan override that named no sources).
  // The plugin suppresses the lucky-drop reaction line for these: an ornament kit the
  // boss owes you is nobody's spoon.
  "guaranteed": {
    "ancient blood ornament kit": ["duke sucellus", "the leviathan", "the whisperer", "vardorvis"],
    "menaphite ornament kit": ["tombs of amascut"]
  }
}
```

An item counts as guaranteed only when EVERY wiki line under that source is an always-drop,
so a source that both gives and rolls the same item (Yama's Contract vs an ordinary kill)
reads as not guaranteed rather than robbing a real drop of its moment. Raids have no kill
table, so their guarantees come from a seeded supplement plus the clan's `guaranteed_drops`
setting (Admin → Integrations).

Without the capability the plugin keeps its old behaviour: a pet is attributed to the last
loot event it saw, and nothing is known to be guaranteed.

### `leagues-channel`

A league is a separate game mode on separate worlds: the drops are absurd by main-game
standards and the kill counts mean nothing beside them, so mixing both in one channel makes
both unreadable.

The plugin sends `seasonal: true` alongside the normal `channel` when the logged-in world
carries `WorldType.SEASONAL`. It reports only WHERE the player is — the server decides what
that means, so a clan can change the destination without a plugin release:

- Routes to `webhook_leagues` when set, else **falls back to the channel the plugin named**.
  Routing is an improvement, not a precondition; a post is never dropped for an unset webhook.
- Marks the embed server-side — `[Seasonal]` on the title, the league's icon as the thumbnail
  when the embed hasn't set one. Applied after the embed is composed, so every notification
  kind is marked without the plugin knowing about each, and clients already in the wild get
  it on deploy.

The icon is the `leagues_icon_url` setting when set; otherwise the current league's logo is
resolved from the wiki once a day, falling back to the generic Leagues icon.

### `clip-relay`

Clips are the one thing the plugin historically posted to Discord itself, uploading to a
webhook URL each user pasted into their own plugin config — a video is megabytes, and the
plugin may never call a URL a server response handed it. With this capability the plugin
instead uploads to the site it is already authenticated against (its own configured Site
URL, which is not a URL we handed it) and the server resolves `webhook_clips` and posts.

`POST /api/plugin/clip`, `multipart/form-data`, plugin-token auth:

- `file` — the video. Max **10MB** (Discord's non-boosted webhook ceiling); `413` above it.
  Types: `video/mp4`, `video/x-matroska`, `video/quicktime`, `video/webm` (`415` otherwise).
- `payload_json` — optional `{ moment, eventName, seconds }`. `moment` is the plugin's own
  one-line summary of what the clip caught; the server composes the embed around it.

Distinct failures the plugin is expected to surface rather than swallow: `501` (the clan
has no clips channel configured), `413` (too big to post anywhere), `502` (Discord refused).
Rate limit is 6/min per token holder.

Token mode (`payload_json` `{ token }`, a clip the site ordered): with nowhere to post (no clan clips
channel shared to, no webhook of the player's that takes clips), the site keeps the video on the
player's profile (Your clips) and answers `200 { ok: true, posted: false, kept: true }`. `204` only
when there is nowhere to post and the site keeps no clips at all (no clip storage); the plugin keeps
the file. `507`: the player's clip storage is full, the plugin keeps the file.

A plugin keeps both fallbacks: the user-pasted webhook when a site lacks this capability,
and local-only when there is neither.

### `activity-stats`

Boss KC and skill XP are pushed by in-game NAME and mapped server-side. Activities are
pushed by the site's own KEY — the plugin reads each from a named varbit, so it knows
which counter it holds and there is nothing to map. Keys are the `key` field of
`HISCORES_ACTIVITIES` in `src/lib/hiscoresActivities.ts`; unknown keys are dropped.

Only the counters the client can actually read are pushable — currently the six clue tiers
(plus `cluesAll` as their sum), `colosseumGlory` and `collectionsLogged`. Rank-based
entries (LMS, PvP Arena, Bounty Hunter) have no in-game equivalent, GOTR has per-game
varbits but no absolute rifts-closed total, and Soul Wars' varp is a spendable zeal
BALANCE where the hiscores counter is zeal EARNED. Tiles tracking those stay on the
15-minute hiscores sweep — the pre-`activity-stats` behaviour, not a regression.

The site sends every activity key the board tracks and lets the plugin filter down to what
it can read, so growing the readable set is a plugin release rather than a wire change.
Values are absolute and the server keeps `max(hiscores, pushed)`, so a counter the client
hasn't synced yet can never walk a tile backwards.

### `profile-sync`

A member's collection log and personal bests, pushed by the plugin — the hiscores carry a clog slot
COUNT and no best times at all, so the client is the only possible source.

`POST /api/plugin/pb` takes best times. `POST /api/plugin/clog` takes the log, in either of two
shapes, because the game offers two very different ways to read it:

- **`{ pages: [{ name, obtained, total, items: [{id, q}], counts }] }`** — what the player has drawn.
  The client holds ONE page at a time, so this arrives in pieces as they browse. Each page replaces
  independently; a page whose item count disagrees with our catalogue is skipped rather than
  committed, so a game update can't delete someone's page. This is the only route that carries the
  kill-count lines (`counts`).
- **`{ items: [{id, q}] }`** — the WHOLE log at once, with no page names. Opening the collection log
  and toggling its Search makes the server transmit every entry (one `COLLECTION_DELAYED_TRANSMIT`
  script fire per item — the technique is WikiSync's). The site maps ids onto pages from its own
  catalogue, so the plugin never ships one. Authoritative by construction, so it REPLACES the stored
  log; an empty `items[]` is refused rather than treated as "they own nothing", and `unknown` in the
  reply counts ids our catalogue lacks (i.e. `npm run data:clog` is due). Kill-count lines are left
  untouched — they can only come from a drawn page.

Both are idempotent, and `firstSeenAt` survives a re-sync: a resync is not a re-unlock.

### `start-proof`

The anti-stack "starting shot": on an event that requires one, every enrolled player files a
screenshot taken **after** the event went live, at a location drawn in the start transaction.

`/api/plugin/config` (enrolled shape) carries a `startProof` object, or `null` when the event
doesn't require one — which is also what a plugin sees on a site without this capability, so
the button simply never appears:

```json
{ "required": true, "drawn": true, "location": "Edgeville bank",
  "spot": { "x": 3094, "y": 3491, "radius": 25 }, "maxSessionMinutes": 15,
  "keyword": "ANVIL-GRAPE-47", "needsUpload": true, "status": null, "imageUrl": null,
  "autoShot": true, "guide": true }
```

`keyword` is per PLAYER and derived from the event's draw stamp — a value that does not exist
until the event starts — so it cannot be precomputed, by anyone. `location`/`keyword` are null
before the draw. Both are stable for the event's lifetime, so the block never churns the config
ETag.

`spot` is the drawn location as game coordinates, when the host pinned it on the map, and
`null` when they only named a place (older sites omit the field entirely). `radius` is how many
squares from it still counts, measured Chebyshev-style — `max(|dx|, |dy|)`.

`maxSessionMinutes` is how long the game session may have been running when the shot is taken,
`0` when the host isn't asking. The point is the LOGOUT before it: hiscores only flush on
logout, so a player who has been logged in since before the event has a stale start baseline.
A plugin that supports this should refuse to file a session older than the window and say so —
"log out and back in, then take the shot" — rather than filing something staff must chase.

`autoShot` and `guide` are the host's plugin switches for the event (they replace the plugin's
own "Auto starting shot" / "Starting shot guide" settings). `autoShot`: take and file the shot
by itself once the player stands still on the pinned spot with every check green. `guide`:
while a shot is owed, show the on-screen card with the checks, the hint arrow and the world map
pin. Both are `true` unless the host turned them off; a site that predates them omits both,
and a plugin must then treat them as `true`. Older plugins ignore them and keep using their
own settings.

Filing one: upload the PNG through `POST /api/upload` as usual, then
`POST /api/events/:eventId/start-proof` with plugin-token auth and
`{ imageUrl, keyword, capturedAt, x, y, loginAt }`, where `x`/`y` are the account's world
position at capture and `loginAt` is when this session began (both optional; omit what you
can't answer). The server recomputes the keyword, measures the distance and ages the session,
and answers `{ status, keywordOk, positionOk, distance, sessionMinutes, sessionOk }` — each
check `null` when it couldn't run. A plugin capture that passes every check it could run is
accepted outright (the host can turn that off); anything else lands `pending` for staff review,
including a shot filed from the wrong side of the world. `409` means the event hasn't drawn yet
or the player's shot is already accepted.

The gate is on submissions, not on the plugin: a credit from a player with no shot on file is
either flagged for review or refused with `409 { code: "start_proof_required" }`, per the
host's setting. A plugin that sees that code should KEEP the pending submission on disk and
retry after the player files their shot, rather than dropping the drop.

### `progress`

Account progress the hiscores never publish: quest points, combat-achievement points and tier,
achievement diaries per tier. `POST /api/plugin/progress`:

```json
{ "progress": [
  { "key": "questPoints", "value": 302 },
  { "key": "caPoints", "value": 1465 },
  { "key": "caTier", "value": 4 },
  { "key": "diaryElite", "value": 7 }
] }
```

Member-level auth (`Bearer <accountToken>` + `X-RSN`) — this is account state, not event scoring, so
no live event is required and nothing here moves a standing.

Send only the keys whose value **changed** since the last successful push: the server writes only
what moved, so the steady state is no request at all. Values are **max-merged**, because none of
these can go down in a live game — a lower number means a client that read a varbit before the game
populated it, which is what every login looks like for a few ticks. Unknown keys are dropped
individually rather than failing the request, so a newer plugin can add one before the server knows
it. The accepted keys are `questPoints`, `questsCompleted`, `caPoints`, `caTier` (0 = none … 6 =
Grandmaster), `caTiers` (a bitmask, bit 0 Easy … bit 5 Grandmaster, so a profile can light every
cleared tier rather than only the highest), the four counts `diaryEasy` / `diaryMedium` /
`diaryHard` / `diaryElite`, and one mask per region — `diaryArdougne`, `diaryDesert`,
`diaryFalador`, `diaryFremennik`, `diaryKandarin`, `diaryKaramja`, `diaryKourend`,
`diaryLumbridge`, `diaryMorytania`, `diaryVarrock`, `diaryWestern`, `diaryWilderness` — whose value
is `1` easy | `2` medium | `4` hard | `8` elite. Send both the counts and the masks: the counts are
what an older server understands, the masks are what a profile grid draws.

A push may also carry the character's GAME MODE, as the raw value of the in-game `IRONMAN` varbit
(`VarbitID.IRONMAN`, 1777):

```json
{ "accountType": 3 }
```

`0` regular, `1` ironman, `2` ultimate, `3` hardcore, `4` group, `5` hardcore group, `6` unranked
group; anything else is ignored. Unlike the progress keys this is **not** max-merged — a mode goes
down (de-ironing, a hardcore death), so the latest value wins. Read it only once the game has
populated it (a login reads `0` for a few ticks), and send it only when it changed. Servers without
this key ignore it.

A push may also carry item LISTS — the quests themselves, not just how many:

```json
{ "items": [ { "category": "quest", "items": [
  { "id": 26, "name": "Dragon Slayer II", "state": 0 },
  { "id": 12, "name": "Cook's Assistant", "state": 2 }
] } ] }
```

`state` is the game's own three: `0` not started, `1` in progress, `2` finished. Send EVERY quest,
not only the finished ones — "which of these haven't I done" is the question the list exists to
answer, and a list of completions can't answer it. Names travel with the ids so the server needs no
quest dataset of its own, and one released next month lists itself. The list is stored whole and
only when it differs from what's held, so re-sending an unchanged list costs one comparison. The
category `ca` is filled from the varps below rather than from a list the plugin builds.

Combat tasks aren't sent as a list at all. The game bit-packs completion across a set of player
varps — task `i` is bit `i % 32` of the `i / 32`-th varp — so `/api/plugin/config` carries `caVarps`
(the ids, in bit order) and the plugin sends back what it read, alongside the game's own point
total:

```json
{ "caVarps": { "3116": 4294967295, "3117": 131071 }, "caPoints": 1472 }
```

The plugin understands none of it. The server decodes those bits against the task catalogue it
already ships and **discards the entire decode unless the points it implies equal `caPoints`
exactly** — hundreds of tasks reconciling to one authoritative total is not something a shifted bit
layout achieves by accident. A mismatch stores nothing, so an absent list always means "we don't
know", never "none completed". A game update that adds a varp is then a data change on the server
rather than a plugin release.

Diary counts are regions completed at that tier. Karamja's easy, medium and hard have no completion
varbit — the game tracks them as task counts whose totals would have to be hardcoded — so eleven
regions are counted at those three tiers and twelve at elite. The site says so where it shows them.

### `player-card`

`GET /api/players/<rsn>/card` — one character as the side panel shows it: what's notable, nothing
that's zero. Same visibility as `/p/<rsn>`: shared characters are public, an unshared one is visible
only to its owner (send the Account Token as `Authorization: Bearer …`; it is optional and only ever
widens what you see to your own characters). Anything else is `404`, indistinguishable from a name
that isn't on Anvil. Answers with an `ETag`; send it back as `If-None-Match` for a `304`.

```json
{ "rsn": "Drenvox mdps", "accountType": "main", "clan": { "slug": "theafkspot", "name": "The AFK Spot" },
  "totalLevel": 2277, "combatLevel": 126, "overallXp": 512000000, "ehp": 1210.4, "ehb": 830.2,
  "statsAt": "2026-10-12T09:00:00.000Z",
  "clog": { "obtained": 812, "total": 1568,
            "groups": [ { "name": "Bosses", "obtained": 400, "total": 640 } ] },
  "latest": [ { "kind": "item", "label": "Twisted bow", "itemId": 20997, "at": "..." },
              { "kind": "milestone", "label": "99 Slayer", "itemId": null, "at": "..." } ],
  "topBosses": [ { "key": "vorkath", "label": "Vorkath", "kc": 1240 } ] }
```

Behind the summary, the in-panel profile: `skills` (`{key, level, xp}`, overall left out),
`bosses` (every boss with a kill, `{key, label, kc}`, highest first), `activities` (clues, minigames…
with a score: `{key, label, shortLabel, group, score}`) and `clogPages` (`{name, group, obtained,
total, iconItemId}`, in group order, empty until the log is synced), bosses carry `clogPage`, and
`times` holds uploaded personal bests, one entry per boss and mode (`{name, base, mode, best,
variants: [{team, time, activity}]}`). All additive — older plugins ignore them.

`clog` is `null` until the player has synced their log. `latest` is newest first (max 3), `topBosses`
the highest KC first (max 6, zero-KC bosses never appear). `groups` come in a fixed order — Bosses,
Raids, Clues, Minigames, Skilling, Other — and empty ones are left out.

### `plugin-ui`

The side panel, built by the site and drawn by the plugin: the Clan tab (events, the board page, a
weekly, a bingo on the schedule, All tiles, Teams), You and Lookup. The site decides every line,
colour and click; the plugin has one renderer (`UiView`). Only what reads the game stays native:
sign-in, the clan picker, settings and banner sounds, and the starting-shot card.

- `GET /api/plugin/ui?v=<view>&<args>&clan=<slug>` (token and X-RSN optional; X-RSN is "me" for
  Compare and goals): `{ "ui": <node> }`, ETag'd. Views: `player` (rsn), `you`, `cas` (rsn, tier,
  mode, missing), `clog-page` (rsn, page, back, kc), `compare` (rsn), `clan` (slug, own), `clan-compare`
  (slug), `clans` (q), `goals`, `goal-new` (kind), `board` (event — 0 = the live board — pre, q, status,
  page, tile, part, back, backLabel) and `teams` (event, team, page, back, q, part, backLabel), and
  `home` (open: `board` | `weekly:<id>` | `event:<id>` | `clan-event:<id>`) — the Clan tab, built from the answer
  `/api/plugin/config` gives the same caller plus the team feed, standings, live weeklies' boards and
  the clan card. On every call the plugin adds `chosen` (the member picked this clan rather than Auto),
  and `track` and `pins` (whether it can pin trackers on the board, and which tiles it has). Each keeps the visibility of the route it replaces
  (`/api/players/<rsn>/card`, `/api/clans/<slug>/card`). Unknown view: **404**.
- `POST /api/plugin/ui` `{act, args, fields}`: `goal-add` (args.kind; fields metric, target, due in
  days), `goal-remove` (args.id), `claim` (the board args + tile; fields.note), `unclaim`, and
  `clan-event-going` (args.id, going `1`|`0`, clan, open — "I'm going" on a clan event, for a member of
  that clan; lib/clanEvents), answered
  with the view to show next. Claims keep `/api/plugin/claims`' rules (lib/pluginClaimCaller). Unknown
  action: **404**.
- A node is `{ "t": <type>, … }`; types: `col`, `row` (l/c/r), `grid`, `text`, `icon`, `bar`, `tabs`,
  `fold`, `filter`, `slot`, `toggle`, `input`, `button`, `gap`, `countdown` (ticks in the plugin),
  `warm` (draws nothing; fetches its `on` ahead of the click that wants it) and `native` (a part only
  the plugin draws: `start-proof`) (lib/pluginUi/nodes has every field).
  `live: {tile, cur, goal, fmt}` on a bar or a text is a count the plugin moves itself — the higher
  of `cur` and what it knows newer (its own kill at once, a teammate's from the push) — as a fill or
  as `of` ("1,234 / 5K"), `raw`, `pct` or `near`. Colours: `white`, `text` (RuneLite's text grey), `muted`, `brand`, `done`, `progress`, `claim`,
  `error` or `#rrggbb`. Any node may carry `tip` and `on` (a click). A type the plugin doesn't know is left out.
- Pictures are game ids only — `item`, `sprite`, `skill`, `boss` (a hiscores key or name) — drawn with
  RuneLite's managers. **No URL ever travels in a node** (tests/plugin-ui asserts it).
- `on` is one of a fixed set: `site` (a path on this site, opened in the browser), `lookup`, `clan`
  (open in Lookup), `load` (fetch a view into slot `into`, or in place of the view; `open` shows one of the answer's
  panes first), `pane` (show a
  slot's pane already in hand), `flip` (a toggle's key), `post` (send an action with the view's
  inputs; `ask` prompts for a note first), `pin` (this client's in-game tile tracker, then `then`; tile 0
  unpins the event), `switch` (point the plugin at another of the member's clans). Any
  node may carry `menu`, a right-click list of `{label, on}`. The plugin ignores anything else.

### `raid-facts`

Tile conditions (`src/lib/tileConditions.ts`) are judged on the site, never in the client. The rule
table carries, per open raid tile, `{ t, label, have, of, on: "raid", keys, site: true }`: `keys` are
the lower-cased clear-line names of every mode of each raid on the tile, and `site: true` means the
client neither counts it nor says anything for it. On every raid clear whose line names one of them,
the client sends a fact to `POST /api/plugin/facts`:

```json
{ "k": "raid", "key": "chambers of xeric challenge mode", "sec": 1712, "party": 3, "scale": 3,
  "deaths": 0, "mates": 3, "all": true, "kc": 41, "id": "…" }
```

(each number only when seen; `key` the longest key the line names). Kill facts may add
`c: { "<name>": <the count line's number> }`, and loot facts from inside a raid `lvl` (ToA level at the
chest) and `deaths`. The reply's `notes` say the outcome: `Tile progress: <label> (2/5)` or
`Not counted: <label>: <why>.` A plugin older than 1.17.2 (`X-Anvil-Plugin-Version`) gets no raid
rules, and a plugin submission straight to `/api/events/:id/submissions` on a conditioned tile is
refused: only facts the site judged may credit one.

### `moments`

The highlight feed: pets, uniques, big hauls, deaths and combat tasks that happen while a
competition week or a bingo is running. `POST /api/plugin/moments`:

```json
{ "moments": [
  { "kind": "pet", "itemId": 20693, "itemName": "Rift guardian", "source": "Guardians of the Rift",
    "kc": 210, "at": "2026-08-17T10:00:00Z", "key": "pet-1755420000000" },
  { "kind": "drop", "itemId": 12922, "itemName": "Tanzanite fang", "quantity": 1,
    "valueGp": 3100000, "source": "Zulrah", "sourceKind": "npc", "kc": 1204, "at": "...", "key": "..." },
  { "kind": "death", "source": "Great Olm", "at": "...", "key": "death-1755420100000" },
  { "kind": "ca", "taskName": "Perfect Zulrah", "tier": "Master", "at": "...", "key": "ca|perfect zulrah|..." }
] }
```

**The client reports what it saw; the server decides what it meant.** The plugin does not know which
competition is running, what counts as a unique, or which pets belong to which skill — it sends
everything plausible and the server (`src/lib/moments.ts`) keeps what belongs to an active scope:

- a **boss week** keeps uniques off that boss's own collection-log page, and deaths to it (including
  to a raid's rooms — nobody dies to "Chambers of Xeric", they die to Olm);
- a **skill week** keeps the pets that skill produces (`src/data/skillPets.json` — boss pets are
  absent by design, they match through their log page);
- a **bingo** keeps every pet and death, plus any haul the board recognises (a source or item one of
  its tiles names — including when nothing was credited) or that clears `moments_min_loot_gp`.

A `ca` observation carries only the task name and the tier the completion line claimed. Which boss
it belongs to comes from the server's own CA dataset (`src/data/combatAchievements.json`, the same
one the CA tile picker uses), which is what lets a task land on the week racing that boss without
the plugin knowing a week exists. `tier` is a fallback, read only for a task the dataset doesn't
carry yet. Two floors apply, both server-side so a clan can be retuned without a release: **Hard+**
for a task about the boss being raced or a source the board names, **Master+** for anything else
during a bingo. Only FIRST completions should be sent — the in-game "Repeat completion" setting
re-fires the same chat line for tasks cleared years ago, and the plugin tells them apart by whether
the CA points varbit actually rose.

`key` is the client's idempotency key and is **required**: one pet fires three chat lines, one kill
fires two loot events, and a retry after a timeout arrives again on purpose. The server scopes the
key per board, so an observation may legitimately store on both a week and an event. `at` is
clamped — a client clock claiming next week, or more than a day ago, becomes "now".

Rarity is priced server-side from the shipped drop dataset and never read from the request.

**Never scoring.** Nothing here completes a tile, awards a point or moves a standing: no hiscores
read can confirm a drop. It is the colour around the numbers.

### Anvil Reel (a second plugin)

**Clip orders carry the moment's time** (`at`, epoch ms, beside `saveAt`). Reel saves OBS itself the moment it sees one of its own moments; a site order is for what Reel can't see (a tile the site decided), and Reel ignores an order whose moment is older than its expiry (a Reel setting, 5 s by default: OBS's buffer has moved on).
**`GET /api/plugin/clips/missed?ms=5000`** (Reel tokens): back on its push socket, the orders Reel may have missed for the played character, still waiting for a file, from the last `ms` (at most 30 s), each with a new token. Reel skips one it already saved locally.
**Reel's Live and Clips tabs** (read only, 60 a minute; every route needs a Reel token: Reel asks nothing before sign-in):
- `GET /api/reel/live?scope=everyone|clan|following&q=&cursor=&limit=` → `{ items: [{ key, name, activity, viewers, startedAt, url, thumb: null }], next }`. `following` is the streams of people this login follows (lib/liveFollow), under the same rules. Never a link stream, a clan stream outside its clan, or a banned streamer's. `q` reads the streamer's name only. `activity` names the place the stream showed as of its delay (never ahead of the picture), null while hidden or unknown.
- `GET /api/reel/clips?scope=mine|clan|explore&q=&cursor=&limit=` → `{ items: [{ id, title, who, at, seconds, kind: 'replay'|'obs', thumb, url }], next }`. Explore is public clips only (open clans, public or older clips). `q` reads owners' names and titles, never captions.
- `GET /api/reel/clips/:id/thumb?w=128`: a small JPEG still from our own storage, the same gate as playing the clip; 404 when there is none.
- `GET /api/reel/me/live` → `{ live: { key, url, startedAtMs, viewers } | null }`: the person's own stream, for Open my live and Copy link.
- A live batch may carry `X-Reel-Region: <map region id>`; the site keeps the last few with their tick times and names them only as of the stream's delay.
- `GET /api/reel/config` also has `tip: { text, url }`, one Discover line for Reel's Me tab (the site picks it).
**`GET /api/reel/config`** also says `livePublic`: Reel then leaves clan, friends chat and GIM lines out of live unless the player turns them on in Reel.
**`POST /api/reel/status { obs, bufferSec? }`** (Reel tokens): where the person's OBS stands, one of `unreachable`, `badPassword`, `noBuffer`, `badFolder`, `ready` (lib/reelObs), on each change and once a minute. The /reel/obs setup page ticks its steps from it; a report over 2 minutes old means Reel isn't running.
**Live viewer chat to the game** (push, Reel socket): `{"t":"liveChat","lines":[[name,text,at]]}` when a viewer posts in the streamer's live chat and the line is kept (not the streamer's own, not from a banned, timed-out or banned-from-chat person). Text is plain (tags and every lone `<`/`>` stripped, one line, at most 80 chars). Reel shows it in the game's chat box on that computer only and never records it.

Anvil Reel is a separate RuneLite plugin for replays, live and OBS clips. It shares nothing with the
Anvil plugin: it signs in on its own and sends its own headers (`X-Anvil-Reel-Version` and no
`X-Anvil-Plugin-Version`), so it is not part of the capability handshake above.

**Which plugin a token belongs to.** `POST /api/plugin/auth/start` takes an optional
`{ "client": "reel" }`. The device code keeps it and the token minted on approval carries it
(`plugin_links.client`, `'anvil'` by default; the old profile token is `'anvil'`). Every route says
which clients it takes (`acceptPluginClients`, `src/lib/pluginClient.ts`). A route that says nothing
takes Anvil tokens only, so a Reel token never reaches the bingo, roster, notify or facts routes.

| Route | Anvil | Reel |
| --- | --- | --- |
| everything else under `/api/plugin/*` | yes | no |
| `/api/plugin/event`, `/api/plugin/clip`, `/api/plugin/replay`, `/api/plugin/push/ticket` | yes | yes |
| `/api/plugin/auth/signout` | yes | yes (it revokes the presented token, whatever it is) |
| `/api/reel/config` | no | yes |

**`GET /api/reel/config`**: Reel's settings for the played character, all taken from the person's
Clips settings: `{ mine, replays, obs, perWindow, session, raids, liveWithRec, kinds, push, pushHost }`.
`mine` is false for a character that isn't this login's own, and then everything is off.
`POST { "session": true|false }` is Record or Stop pressed in Reel.

**`POST /api/plugin/event`**: one raw event per occurrence, `{ "events": [...] }` with at most 25
(`src/lib/pluginEventRules.ts` documents every field). Kinds the feed already knows (pet, drop, death,
ca, level, clog, diary, quest, pk, ally, clip) go through the same pipeline as `moments`. Reel's own
clip-only kinds (kill, pb, raid, wipe, chest) only make clips. The reply is the `moments` reply, plus
`duplicates`: the keys of events the other plugin already reported (same character, kind and subject
within 30 s, `src/lib/eventClaimRules.ts`). One moment is one chat-feed line and one clip, whichever
plugin reports it first. A retry of the same key is never a duplicate.

**A Reel event never grants competition credit.** No head-to-head race, item hunt, kills-in-a-row
streak, tile, clan-seat moment, panel row or stream highlight comes from a Reel token. A Reel event
can only order clips (the OBS save and the render queue), add moments to the player's own replay
session, and reach other players' chat feed, deduped against Anvil's report of the same occurrence.
Credit stays with the Anvil plugin's reports (`credits` in `src/lib/momentsIngest.ts`), every one of
them: the cross-plugin dedupe drops only the fan-out (chat feed, clips), so an Anvil report Reel beat
to it still credits. Discord posts
from events are not wired yet.

**Clip orders over the push socket.** Reel opens `/api/plugin/push/ws` with
`X-Anvil-Ticket-Path: /api/plugin/push/ticket?reel=1`. Its ticket carries `rv` (the character's
account) and nothing else, so it hears no rooms, flair, feed or notices, only
`{ "t": "clips", "clips": [...], "replays": [...] }` (the clips the site ordered for a moment the Anvil
plugin reported) and `{ "t": "me" }` (settings moved; read the config again). Each order has its own
one-use token, so whichever upload comes first wins.

**Not signed in**, Reel calls nothing on the site. Its OBS clips go to one Discord webhook the
player pastes into its settings.

### `push-ws`

A live channel that SENDS the data a plugin used to poll for: the team's progress and pinned-tile
tracker numbers arrive the moment they change, built once and shared by everyone they belong to. The
side panel itself is a `plugin-ui` view: a team message is the plugin's cue to fetch it again.

- Advertised only where the push server runs (`PUSH_WS=1` on the site). Without it, plugins poll
  exactly as before; every route stays as it is for older plugins.
- `GET /api/plugin/push/ticket` (plugin token): `{ url, ticket, expiresAt }`, or **204** when the
  caller has no board to listen to. The ticket is HMAC-signed by the site (`lib/push/ticket`) and
  carries the scope the config route would resolve: the seat's event and team, else the home board
  with no team. It lives 10 minutes.
- Connect to `url` with `Authorization: Bearer <ticket>` (only ever on the site's own host). A bad or
  expired ticket gets **401** before the upgrade. Messages:
  - `{"t":"hello"}` on connect.
  - `{"t":"team","eventId","teamId","config":{…},"members":{…},"at"}` — straight away, then whenever
    anything on the board changes (`at` stamps each rebuild, so one goes out even when the team's own
    share didn't move: a rival's tile, a claim). `config` is the team's share of `/api/plugin/config`
    (`event`, `team`, `board`, `completedTiles`, every `tracked*` list) built with no caller: merge
    it over the config you hold. Per-member tiles (Solo count tiles, individual and
    milestone stat tiles) read 0 there; `members[<your player id>].c[<tileId>]` is your own number
    for them and `.y[<tileId>]` your own stat gain (`yourGained`). Team 0 (no team) is just
    `{"t":"team","eventId","teamId":0,"at"}`: the board moved. (Until 2026-10-27 it also carried the
    board and the panel's rows, ~28 KB a second per listener that the server-built panel never read.)
  - After that first whole view, a listener gets only what moved: `{"t":"counts","eventId","teamId",
    "c":{<tileId>: <team count>},"m":{<player id>: {"c","y"}}}` when only counts did (lay `c` over
    every `tracked*` row's `currentAmount`, then your own `m` entry as above); `{"t":"moved",…}` when
    nothing of the team's did but the board did (a rival's tile, a claim — fetch the panel's view);
    and the whole `team` view again when anything else changed (a completion, a new mission). A
    newcomer always starts from the whole view (lib/push/hub `teamDelta`).
  - `{"t":"tile","eventId","tileId","progress":{…}}` — the tracker route's answer for a tile that
    moved, to everyone on the board, with no `mine` flags: mark your team by `teamId` and yourself by
    `members[].id`.
- Built by `lib/push/views` from `lib/pluginConfigEnrolled` (the config route's own builder), so the
  two can't disagree (tests/plugin-push-notify asserts it). A view is built once per change, gathered
  for 300 ms and at most once per 2 s, and an unchanged rebuild isn't resent.
  - `{"t":"gain","eventId","teamId","tileId","n"}` — a teammate just gained `n` units on a TEAM gain
    tile (see the live gains below). Add `n` to that tile's count until the next saved count replaces
    it. Sent only to plugins 1.18.0 and later (by `X-Anvil-Plugin-Version` on the ticket request).
- Live gains (lib/push/gain): `{"t":"gain","e":<eventId>,"i":<tileId>,"n":<1..10000>}` from the plugin,
  on any plugin socket, for each pick on a gain tile (the 30-second batch is still posted as before).
  The team is the ticket's, never the message's: `e` must be the ticket's seat board, and the tile one
  of that team's TEAM gain tiles as its tracked list has them (an individual tile is dropped). It goes
  on to every other socket in the team room, nothing written. 10 a second per socket with a burst of
  20; past that, or anything malformed, is dropped without a reply. The server reads the team's gain
  tiles from the site's `GET /api/internal/push/gain-tiles` and keeps them a minute.
- Otherwise listen-only (any other client message closes it). Close **4001** = ticket expired: fetch a new one
  and reconnect, which also re-scopes after a seat change. **1012** = server restart. Reconnect with
  backoff on any close. Keep a slow config poll: per-player and clan settings are not pushed.
- Server: `push/server.ts`, its own container off the site image
  (`node --experimental-strip-types push/server.ts`), reading views from the site's
  `GET /api/internal/push/view` with a derived secret; served on `/api/plugin/push/ws` of the same host.

### `chat-relay`

Anvil chat: an opt-in copy of an Anvil player's own game chat lines, relayed to other signed-in Anvil
players in the same world, clan or channel and shown with the Anvil icon, plus event chat in the game chatbox. The plugin never touches outgoing chat: it reads the
local player's line as its own client shows it and sends a copy. Nothing is stored but a reported line.

- `GET /api/plugin/push/ticket?relay=1&world=<n>` — signed in on a character the token owns (the
  `X-RSN` header must name the account it resolves to), with staff's switch (platform setting
  `chat_relay_enabled`, on unless `'false'`) on, the ticket carries `rl: [name, icon, clanId, world]`
  (lib/chatRelay `relayIdentity`): Anvil's name for the character, its account-type chat icon, the clan
  whose in-game roster lists it, and the world. The socket's hello is then `{"t":"hello","relay":1}`.
  Rooms come only from the ticket: `world:<n>` (public), `clan:<id>` (clan) and, with `&fc=<owner>`,
  `fc:<owner>` (friends chat: self-reported; the receiver shows a line only when the sender is in its own
  friends chat member list), with `&guest=<clan>`, `guest:<clan>` (guest clan, the same way), and
  always `pm:<own name>` so a private message reaches only its recipient's sockets. A world hop or a
  friends chat / guest clan change re-tickets.
  GIM is not relayed in phase 1 (Anvil keeps no GIM groups to bind a room to).
- Plugin → server (only on a relay ticket; any other socket is still closed by a message):
  `{"t":"say","c":"public"|"clan"|"fc"|"guest"|"pm","x":"<the line>"(,"to":"<recipient>" for pm)}` — the local player's own line only, never a `::`
  command. Filtered with event chat's rules (lib/eventChatRules `checkBody`), max 80 chars, 6 lines per
  10 s per socket, the same line twice in 10 s is one (case aside). A clan or guest clan line's first
  letter is capitalised so it reads like the game's own lines (public, friends chat and private the game
  capitalises itself).
- Server → plugin, to the room minus every socket of the sender: `{"t":"relay","c","n":"Name",
  "nm":"<img=2>Name","x","xh","at","u","k"}` — `xh` is `x` escaped for game chat; `k` signs
  `(u, n, c, at, x)`. The receiver shows a clan line only when the sender is in its own clan channel.
- Presence, relay sockets only: `{"t":"here","n":[names]}` on joining (the other relay-connected
  characters in its rooms, standardised) and to each of them; `{"t":"gone","n":name}` once that
  character's last socket leaves. Only people with the relay on are ever named.
- `POST /api/plugin/chat-relay/report` with the line as received (`{c,n,x,at,u,k}`): only a line the
  push server signed is taken, within a day; stored in the report queue as a report of the sender's
  profile, the line as its snapshot.
- Event chat lines (`{"t":"rows"}` pushes for `chat:<event>:<channel>` feeds) carry `cb` (the chatbox
  line with the board's tag: `[Winter Bingo · Team] Name: text`) and `cb1` (without it: `[Team]`, for a
  player on one live board), colours and escapes included, and `ai` (the sender's account-type chat icon
  index) when they have one. The tag is the host's (event rules
  `chatTag`, ≤12 chars, set in the event's chat settings) or derived from the name.
- The login brief's `look` (`GET /api/plugin/brief`, refetched on `{"t":"look"}`) also carries `tag` (the
  [Anvil] tag's colour, a Supporter's own with the custom palette) and `off` (event ids whose event chat
  the person keeps out of the chatbox, set per board on Settings › In-game chat).
- `GET /api/plugin/chat-chans` — `{one, chans:[{l:"Winter Bingo · Team", e:"12", to:"team"|"all"|
  "announce"}]}`: where the chatbox event chat input may post, board by board, in cycle order
  (Announcements only for the board's host/mods; "Only my team's chat" drops All). `one`: print `cb1`.
  Sends go through the Feed tab's own action: `POST /api/plugin/ui` act `chat-send`, args `{e, to}`,
  fields `{msg}`.

### `guides-panel`

Guides in the side panel (lib/pluginUi/guidesView). The plugin offers the Lookup tab's Guides mode and
pushes items only against a site that lists this; the site sends the pieces below only to a plugin at
or past `GUIDES_PANEL_MIN_PLUGIN` (lib/pluginUi/load).

- View `guides` takes `region` (the map region the player stands in) for the "You're at …" card; its
  filter posts carry it back. Actions `{a:'copy', path}` (GET the site path, put `text` on the
  clipboard) and `{a:'tab', tab:'lookup', args:{mode:'players'|'guides'}}`. Icon glyphs
  `quill-bronze|silver|gold|star`.
- `POST /api/plugin/items` `{bank?, inventory?, equipment?, lootingBag?}`, each `{items:[{id,q}], readAt?}`:
  the containers that changed, a few seconds after the change. Only the token owner's own character is
  stored. `DELETE /api/plugin/items` when "Share my bank with Anvil for guides" is turned off (sent once
  per character, at its next login if it could not go at once).
- A boss kill in the stat push, worn (the pushed `equipment`) in one of that boss's guide setups, is an
  automatic "used it" for a plugin-verified character (lib/guideAutoUsed), once a day per setup.

### `trip-check`

The pre-trip check (lib/tripCheck, lib/pluginUi/tripView). Needs `guides-panel` too: the items push
only goes out where that is listed.

- `tripRegions: number[]` on every `/api/plugin/config` shape, and on `/api/version` for a person in
  no clan (lib/tripContent). Compared against `WorldPoint.fromLocalInstance(...).getRegionID()`.
  `tripNames: {region: short}` beside it: the plugin puts "Checking ToA…" (neutral) on screen the
  moment the bank closes there, and replaces it with the answer ("Checking your trip…" elsewhere).
- `POST /api/plugin/items` also takes `state: {book: 0|1|2|3, pouch: [[runeId, qty]], pray: [...]}`,
  alone or beside the containers. `pray` lists only what the plugin read as unlocked (`rigour`,
  `augury`); Piety is never sent and is treated as unknown. `pouch` is trusted only while a rune pouch
  is in the pushed inventory. Stored and deleted with the items, owner-only.
- `state.quiver: [ammoItemId, qty]` (optional): Dizana's quiver's ammo, read off its varps
  (`DIZANAS_QUIVER_TEMP_AMMO` / `_AMOUNT`) and sent always; an id of 0 or -1 is empty. The site reads
  it only while a quiver is worn or carried: a saved setup puts it in the `quiver` slot, the check
  wants the setup's quiver ammo in it (fewer than 50 is a problem). Without it (an older plugin) the
  quiver's ammo is named in `unknown`.
- View `trip` with args `{region, why: 'bank-close'|'manual', content?}` answers `{ui, warn}`:
  `warn` is `{ok, title, lines[], fight?, instance?}` for the overlay (`"ToA · 2 problems"` /
  `"✓ Ready for ToA"`), or null when no trip matches, sharing is off or the items are over 30 minutes
  old. `fight: number[]` (TripContent `fightRegions`, site data) and `instance: true` (raids) say where
  the trip has begun; see Warning lifetime. `content` is a trip
  key or `m:<monster>` from the view's own picker. Actions `trip-save` and `trip-forget` (args
  `{region, content}`) keep or drop the player's own setup for a trip.
- **Fresh items.** A plugin sending `X-Anvil-Bank-Filter: 1` pushes what is worn and carried (and
  `state`, and the bank) on `POST /api/plugin/items` just before a check the player asked for (a bank
  close, or a click on a `trip` load), whether or not it changed, under the same guard as every item
  push, and then loads the view with `held: '1'`, or with why it couldn't (`paused`, `signed-out`,
  `no-character`, `sharing-off`, `no-site`, `failed`), which the card says (with `warn` null). The
  panel's Refresh and "Check again" count as asked. Only such a load with items over 20 seconds old
  (the push hasn't landed) is held back: the card still checks the last items and says they are not
  the newest, and `warn` is null. A load without `held` (a view restored after login) is checked
  as is: items unchanged since their push are current. That push carries `region` too (Precomputed
  while banking, below).
- **The card** draws the setup as the game lays it out (lib/tripLayout): the equipment screen, the
  28 inventory slots (one food or potion a slot, stackables one with a count), the rune pouch and
  quiver; each item green (worn or packed), amber (in the bank) or red (not owned). A slot's click
  loads the view with `alt: <slot>` (what the player owns for it, best first by mean DPS against the
  trip, a bow or crossbow with its best owned ammo); a pick loads it with `swap: "slot:id,…"` (the
  picks over the setup, kept on every load from the card; "Reset" drops them). Either answers
  `warn: null`: adjusting in the panel is no bank-close answer. `trip-save` with `swap` keeps the
  setup with the picks instead of what is worn and carried. Nothing new for the plugin to draw.
- **Warning lifetime.** Green (Ready) stays 5 seconds. Red stays until the first of: the problems are
  fixed (while red is up, each item push re-asks the view quietly and its answer replaces the warning,
  green then fading after 5s), the player stands in a `fight` region or (with `instance`) in any
  instance, combat starts (the first hitsplat the player deals or takes, or their interacting target
  becoming an NPC with a combat level), its right-click "Dismiss" (or "Open" the panel's trip card), the
  bank opening, or 2 minutes. The combat signals only ever take our own warning down:
  nothing is shown, said or suggested in combat.
- **Precomputed while banking.** An items push carrying the bank also carries `region`. In a trip
  region with a bank (or with a next-trip target set), the site works the check out after answering
  the push (tripView `warmTrip`) and keeps it, keyed by the person, character, trip and a hash of
  worn, inventory, bank, looting bag, state, levels, skips and the own setup (10 minutes). The
  bank-close ask then finds it done, or waits on the one already running; anything changed is a new
  key. The calc's per-boss bank bests are kept by the owned pool too (lib/tripCheck bestLoadout), so
  taking items out of the bank (same pool) doesn't redo them. Owner-only: the key starts with the
  person and character the token proves, and nothing else reads it.
- **Bank filter** (header `X-Anvil-Bank-Filter: 1`): failing rows carry the action
  `{a: 'bank', ids: '<id>,<id>'}` (the bank's own ids that count as the missing item, its forms and
  upgrades included), and the card has a "Show missing in bank" button with every such id. The plugin
  opens a transient Bank Tags tag holding exactly those ids (`BankTagsService.openBankTag`):
  display only, nothing is moved or withdrawn. Without the header no such action is sent.
  "Show missing in bank" and "Show my setup in bank" add `layout`: ids by bank position (8 a row,
  -1 empty) from lib/tripCheck `bankLayout`, the worn pieces as a paper doll in the first three
  columns (spec left of the legs), switches to the right, then each supply kind on its own rows by
  dose 4 → 1. The plugin saves it as the tag's Bank Tags layout; a row's own click has no layout.
- **Re-checks.** Once asked away from the trip regions, the plugin asks again at the next bank close
  after the player has been in any trip region and left it (a new attempt), or 10 minutes after it
  asked (own setups, whose region is unknown). Location only, no combat signals. Banking again and
  again while gearing (no region visit, under 10 minutes) asks once.

### `trip-target`

The pre-trip check's next-trip target (lib/tripTarget, lib/tripTargetStore), so regearing at any bank
(the Grand Exchange before a trip) is checked, not only in `tripRegions`. The site decides everything;
the plugin only remembers one flag.

- The target, strongest first: the player's pick (a trip chip in the view, or "Going here next" on a
  guide), a trip item worn or packed in the last push (`TripContent.tripItems`: a Mokhaiotl waystone
  is a Doom trip, "carrying a waystone"), the guide they opened most recently when it maps to a trip, else the trip of their last boss
  kc (the stat push's per-key stamps). Only a trip in `TRIP_CONTENT` or one the player saved a setup
  for (`trip-save`) can be a target. A pick or guide gives way to a kc after it; anything older than
  2 hours, or than the last `tripEnd` / "clear", is gone.
- View `trip` takes `target` (a trip key, a saved setup's key, or `clear`) besides `content` (look at a
  trip without making it the target), and answers `armed: boolean` beside `{ui, warn}`. In a trip
  region the region's trip is checked exactly as before; elsewhere (and at a shared bank that picks
  nothing) the target is.
- `POST /api/plugin/items` takes `tripEnd: true` (the plugin's death, logout or hop) and answers
  `{ok, stored, armed}`.
- The plugin keeps `armed` from the last item push's answer and, while it is set, loads the `trip`
  view (`why: 'bank-close'`) when a bank closes anywhere, once per trip (a kc, death, logout or hop
  starts the next; see Re-checks above). Not armed: no request outside the trip regions.
- Doom of Mokhaiotl's kc (`doomOfMokhaiotl`) is its deep-delve count, so only a delve 9+ makes Doom the
  "last trip"; shallower runs reach it by a pick or a guide.

## Checklist: shipping a new plugin-facing feature

On the site:
- [ ] New response fields / endpoints only — nothing existing removed or repurposed.
- [ ] Add the capability string to `PLUGIN_CAPABILITIES`.

On the plugin:
- [ ] Parse the new fields null-safely (old sites won't send them).
- [ ] Gate the new surface on `supports("<capability>")`; missing block ⇒ baseline set.
- [ ] Degrade to hiding the feature (optionally with a "site is older" hint), never to an
      error state.

## Addressing: one site, every clan

`anvilosrs.com` is the canonical address. It names no clan, and that is deliberate — a person
should not have to know a slug, and should not have to change anything when they join a second
clan.

The clan for a plugin request is resolved in this order:

1. **`/c/<slug>/api/plugin/…`** — someone typed it, so it wins
2. **the `Host`** — the per-clan subdomains installed plugins still have stored
3. **the bearer token** — the canonical path: the token names a person, whose seats name their clans

Steps 1 and 2 exist only for addresses already in the wild; both keep working indefinitely.

When the token has to decide between several clans:

- **their own clan first**, whenever anything is running in it — a board it hosts *or co-hosts*, or
  its SOTW/BOTW. An account holds at most one member seat, so "their clan" is a single unambiguous
  answer; a guest pass is not a home, and a guest clan starting a bingo should not move the panel
- otherwise a **live event**, and between two live events the **latest start** — the same tie-break
  already applied when one clan runs two boards
- with nothing live anywhere, the **most recently joined seat**
- a **roster sync** (`/api/plugin/clan-sync`) instead matches the in-game clan name it carries
  against the person's seats, because that is exact where the others are guesses, and it writes

`/api/plugin/schedule` and `/api/plugin/active-weekly` are unauthenticated, so they have no token to
resolve through and answer empty on the apex. Both are legacy endpoints for older jars; newer builds
read the same data merged into `/config`.

### Which clan answered, and which others there are

**Capability: `clan-switch`.** Both `/config` shapes carry:

```jsonc
{
  "activeClan": { "slug": "theafkspot", "name": "The AFK Spot" },
  "clans": [
    { "slug": "theafkspot", "name": "The AFK Spot", "kind": "member",
      "live": { "eventId": 41, "eventName": "Summer Bingo", "tilesComplete": 12, "tilesTotal": 25, "pointsScored": false } },
    { "slug": "vanguard", "name": "Iron Vanguard", "kind": "guest", "live": null }
  ]
}
```

`activeClan` is the clan this response is about, however it was named. `clans[]` is every clan the
token's owner holds a live seat in — suspended clans excluded, since picking one would 404 — newest
seat first, one row per clan even when they hold a main and an alt there. Built by `lib/pluginClans`;
part of `/config` rather than an endpoint of its own because clients already poll it on a timer.

`live.eventId` is what lets a client tell two clans showing the **same** board from two boards. A
co-hosted event belongs to every host, so somebody seated in two co-hosting clans receives it under
each of them; dedup on the id, never on the name.

That is true even when the seat carrying the enrollment is somewhere else. A cross-clan event seats
its visitors on the **host** clan's roster, so a co-host's own member holds the board on a guest seat
over there — and their own clan still reports it, because the clan is running it. Attributed by seat
alone the co-host looked idle, and a client that dedups "everything else live" against the addressed
clan's row alone then listed the board a second time.

A client should dedup against **the board it is rendering**, which need not be the one the addressed
clan's row names: that row reports whatever is most relevant in that clan, and `/config` resolves the
event the player is actually enrolled in.

### The board's own fraction

Both `/config` shapes carry the tally for the board as a whole, computed server-side by
`lib/boardTally` — the same arithmetic the website header and the `clans[].live` rows use:

```jsonc
{
  // enrolled shape: the board this response resolved an event for
  "board": { "tilesComplete": 5, "tilesTotal": 25, "pointsScored": false },
  // not-enrolled shape: resolved from the token alone, so the panel has a board before login
  "homeBoard": { "eventId": 16, "eventName": "Summer Bingo", "tilesComplete": 5, "tilesTotal": 25,
                 "pointsScored": false }
}
```

Scored by `lib/boardScoring` — the same function the website's scoreboard runs — so optional tiles
are out, a mission stays a bonus outside the denominator, a drip-feed board measures against its
whole pool, and a `points` board counts earned/total **points** and says so.

It exists because a client cannot compute it: the tracked lists carry only tiles the plugin can
DETECT — a drop, a KC, an XP goal — so counting the rows in hand denominated a 25-tile board at 10
and reported 50% where every other surface said 20%. Absent on older sites, and absent while a board
is still unrevealed; then the local count is all there is.

`homeBoard.eventId` is the same identity as `clans[].live.eventId`, for the same dedup.

**A client is expected to echo `activeClan.slug` back as a `/c/<slug>` prefix.** Resolution order 1
then wins, and the clan stops being re-guessed per request. That matters beyond tidiness: the routes
a plugin calls OUTSIDE `/api/plugin` — `POST /api/events/:id/submissions`, `POST
/api/events/:id/start-proof`, `POST /api/upload` — resolve a clan from the **address only**, so on
the canonical address they resolve to nothing unless the caller addresses one. Echoing the slug is
what makes them work there.

The one call that should stay unaddressed while a member has made no explicit choice is `/config`
itself, so the site keeps deciding and a member whose live board moves to their other clan follows
it. `/api/plugin/auth/start` and `/auth/poll` are never addressed — they are about a person who does
not have a clan yet.

### Staff actions: who may push a roster

`GET /api/plugin/me` and `POST /api/plugin/clan-sync` are the two staff surfaces. Authority for both
is **per clan**, read live from `clan_staff`, at `admin` or better. An operator's temporary act-as
grant also passes, exactly as it does for a web session — one authority model, whichever client asks.

The two questions are asked separately, and in this order:

1. **Who** — `pluginTokenPerson` resolves the bearer token to a person. A missing or unknown token is
   a 401 and nothing else happens.
2. **What** — `pluginClanAuthority(clanId, userId, 'admin')`, once the clan is known.

`clan-sync` needs them apart because it resolves its clan from the **in-game clan name in the body**,
so the body has to be parsed before the clan is known, and the caller authenticated before the body
is read. A caller who is not staff of the resolved clan gets `403 { error: 'notClanAdmin' }`.

**A roster push can also be refused as unbelievable, with `422`.** `clan-sync` departs everyone the
payload does not name, so a client that failed to READ the clan and a clan that really lost sixty
people arrive as the same request. Three shapes are refused before anything is written:

| status | `error` | meaning |
| --- | --- | --- |
| 422 | `rosterReadIncomplete` | nothing legible arrived, or more names were unreadable than were resolved |
| 422 | `rosterShrinkRefused` | would depart >50% of an established roster (>= 20 members); re-send with `force: true` to confirm |

Both carry `sent`, `resolved`, `skippedNames`, `activeMembers`, `wouldDepart`, and a `message`
written to be shown verbatim. `retryWithForce: true` marks the one that `force` can answer — an
unreadable roster cannot be confirmed by the caller who could not read it.

> **422 rather than 409, deliberately.** Shipped clients map *every* 409 on this route to a
> clan-name mismatch and read only `serverClanName` from it, so a 409 here reports a wrong cause
> ("clan name doesn't match site config") for a setting that is fine. Jars in the wild cannot be
> corrected, so the status routes around that handler into the generic one, which prints the body.
> Do not reuse 409 on this route.

`GET /api/plugin/me` answers "should I show the sync button?". If the address names a clan, it is
scoped to that clan. If not, it answers whether the caller is staff of **any** clan — the roster push
that follows carries its own clan name and is authorised against that, so the probe only has to say
whether the button could ever do anything.

> **Clients must not cache `isAdmin` across a clan change.** The same token is an owner in one clan
> and a plain member in the next, so the answer belongs to the clan it was asked about.

This replaced a check on `users.role`, a global column the schema marks deprecated. It was wrong in
both directions: a clan created on the platform gets `clan_staff.role = 'owner'` and no global role,
so its owner was refused outright — and anyone who did hold the global role read as an admin of every
clan on the deployment.

### Telling a plugin where to go

`server.canonicalUrl` on every `/config` shape carries the address the deployment prefers, and the
`apex-routing` capability says it can resolve a clan without one. A plugin should suggest moving
only when it sees **both** — a site that cannot do token resolution must keep its per-clan address,
and being moved off it would break tracking.

Server-advertised rather than baked into the plugin, because Anvil is self-hostable: a hard-coded
domain would tell every self-hoster to point at somebody else's server.

`server.push` (only with `push-ws`, only when `PUSH_PUBLIC_HOST` is set) is the bare host the plugin
opens the push socket on instead of the site's own, e.g. `push.anvilosrs.com`. The site's address
can sit behind a CDN that bills per socket-minute while the socket host stays on Cloudflare. The
plugin accepts it only as a subdomain of the host it is calling, and requests tunnelled over that
socket are still the site's own (`push-tunnel` matches on the API host, not the socket's). Absent,
the socket uses the site host as before. A plugin that cannot reach it just polls.
