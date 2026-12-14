# Live layer

The Anvil game layer that sits next to a streamer's own video on `/live/<name>`. Anvil does not host the
video: it embeds the streamer's player (Twitch, Kick, or a YouTube video they name) and adds what only the
tick tape knows. That means stats, an inspect view, and a catch-up summary. Everything here is behind the
"Recording and live (beta)" switch (lib/recordingSwitch), the same as the rest of the live page.

## Rules every piece keeps

- **Never ahead of the picture.** The layer's playhead is `layerHeadMs`, the smallest of three values:
  - the 3D picture's playhead,
  - the video's game time (now minus the video's latency, `videoGameMs`),
  - the newest tick held.

  Stats count only ticks at or before it (`framesUpTo`). The server's history pages stop at the stream's
  delay gate and before the viewer's own ring (`historyCut`).
- **Only the streamer's own data.** Kills count only NPCs the streamer hit (their own hitsplat types).
  Loot that a raid line credits to someone else is dropped (`ownLootLabel`). Other players are shown only
  as drawn, by their worn looks, numbered ("Another player 2"). They are never named and never indexed.
- **The stream's gate** (`app/api/live/[key]/gate.ts`) applies to every route: visibility, bans and the
  link key. A jump past the ring opens the stored recording only when "keep a public replay" lets this
  viewer open it (`replayFor`).

## Pure modules (client and server; `index.ts` re-exports them)

| File | What it gives |
| --- | --- |
| `stats.ts` | `computeStatsPart(frames, {fromMs, toMs, npcName, item, rareName})` returns a `StatsPart` with kills, HP splits, deaths, loot, xp, hits, trips and levels. `mergeParts` joins history pages and the ring. `summarize(part, {startMs, headMs, pbs})` returns `LiveStats`: kill focus with best, average and PB, splits against the best kill (by the boss's real phases when the tape marks them, `ph`; else HP), loot gp, DPS, accuracy, trips and xp per hour. `runningFight(frames, headMs)` gives the fight on screen. |
| `sync.ts` | Per-platform sync (`PLATFORM_SYNC`). Twitch is automatic from the player's latency; Kick and YouTube are set by hand. `videoLatencyMs` never goes below the platform's floor. `layerHeadMs`, `syncReading`, a ±0.5 s nudge (`clampNudge`), and `readNudge`/`writeNudge` (localStorage, per viewer per streamer per platform). |
| `embed.ts` | Player URLs built only from checked ids: `twitchEmbedUrl` (parent = our hosts), `kickEmbedUrl`, `youTubeLiveEmbedUrl` (youtube-nocookie). Also `youTubeVideoIdFrom` (a pasted link to an id), `orderChannels`, `pickChannel`, and `LIVE_FRAME_SRC` (the live pages' CSP frame-src, used by next.config.ts). |
| `catchUp.ts` | `catchUpLines({part, stats})`: up to 5 lines covering kills folded per NPC with PB, rare or big drops, deaths and levels. `jumpWhere(ms, span, recording)` returns buffer, recording or none (never past the playhead). `showCatchUpOnJoin` shows it once the stream is 15 minutes old and not dismissed. |
| `inspect.ts` | `streamerKit(frames, headMs)`: worn gear and inventory at the playhead (every key frame carries `eq` whole, so ammo and ring are there; else the last `eq` seen, then the drawn look). `npcsOnScreen`. `playersOnScreen(frames, looks, headMs)`: other players' drawn gear only, with no key or name. Card types (`ItemCard`, `NpcCard`), `bonusLines`, `weakStyles`, and the wiki-style blurbs. `readIds` for the lookup route. |
| `tape.ts` | `LiveTapeStore`: the live player attaches its tape (`LiveTapeSource`: frames, looks, headMs, seek, npcName). The layer reads it without a second copy of the tape. |

## Server modules

- `channels.ts`: `streamChannels({userId, youtubeVideoId})`. It reuses the connected accounts
  (lib/connectedAccounts, `withLive` for Twitch and Kick live status) and offers only links shown on the
  profile.
  - Twitch and Kick: an embed when live.
  - YouTube: an embed of the video the streamer named; otherwise the channel as an "Open on YouTube"
    link-out. The site does not use the YouTube Data API.
- `history.ts`: `historyPage(stream, n, before)` counts one 10-minute page from the stored ring batches,
  with a 3-minute lead-in so fights that started earlier are counted. The partial last page counts to the
  minute. Whole pages are cached in memory. `streamerPbs(accountId)` gives the streamer's tracked solo PBs.
- `lookup.ts`: `itemCards(ids)` and `npcCards(ids)`. These are public game data only: wiki-derived
  facts, Grand Exchange prices, and images through our own cache (no hotlinking).

## Routes

- `GET /api/live/:key/layer`: `{ firstMs, pageMs, pages, pbs, replay, channels }`. Pass `?page=n&before=<ring start>`
  to get `{ part }`.
- `POST /api/live/:key/layer/youtube { link }`: the streamer only. Names the stream's YouTube video;
  `null` clears it. Stored in `replay_streams.youtube_video_id`.
- `GET /api/live/layer/lookup?items=&npcs=`: the inspect cards' facts, cached privately for an hour.

All three routes answer 403 `{ error: 'recording_off' }` while the switch is off for the caller.

## Components (`src/components/liveLayer/`)

- `LiveWithLayer`: the page wrapper. It wraps `LivePlayer` in `LiveLayerProvider` and fills its `layer`
  slots (`slots.ts`): header, stage, under-stage strip, extra rail tabs, and hiding the footer controls.
- `LiveLayerProvider` / `useLiveLayer()`: the head, the ring part each second, history pages each minute,
  the merged stats, and `jump(ms)`.
- `LiveEmbed`: `EmbedStage` (their player fills the stage, or shrinks to a tile with sound under the 3D
  view, in the same frame so it never reloads), `PlatformSwitcher`, `SyncBar`, and `YouTubeLinkField`.
- Rail tabs: `LiveStatsPanel` (Stats), `LiveInspectPanel` (Inspect) and `LiveCatchUpPanel` (Catch me up).
  On the picture: `LiveStatsOverlay` (off by default) and `LiveCatchUpCard`.

## For other features

- **Is this streamer live, and where?** Call `streamChannels({ userId, youtubeVideoId })` from
  `lib/liveLayer/channels` on the server. It returns `StreamChannel[]`, live and playable first.
  `pickChannel(list)` gives the one to show.
- **Their player in a box:** `EmbedPlayer({ channel, onLatency? })` from `components/liveLayer/LiveEmbed`.
  It fills its parent. Give it a `key` of `platform:embedId`.
- **A streamer's stats:** use `computeStatsPart` and `summarize` (pure) on ticks you hold. On the
  server, `historyPage(stream, n, before)` counts stored pages.
- **Seams** (`components/liveLayer/seams.ts`). `LiveWithLayer` takes two optional props, so either
  branch can merge first:
  - `InstantReplay`: a component taking `{ streamKey, fromMs, toMs, title, onClose }`. On a page with
    their video, a Catch me up moment plays in it. The span ends at the layer's head.
  - `notes`: plain extra Catch me up lines, such as poll results.

  `src/app/live/[key]/page.tsx` passes both: `InstantReplayPopover` and the finished poll results (`pollResults`).

## What the tape can't tell us (yet)

- Boss phase markers (`ph`) come only for the bosses Reel knows by their forms (Maiden, Verzik, the
  Nightmare and Phosani's, Hydra, Kalphite Queen, Muspah, the Wardens, Akkha, the Abyssal Sire). Every other
  fight, and any tape without `ph`, splits at HP thresholds (75/50/25%).
- There is no max hit. There is no examine text, so blurbs are built from wiki stats.
- Kick and YouTube report no latency to an embedding page, so their sync is a default plus the viewer's
  nudge.
- A pasted YouTube video can't be checked as the streamer's own.
