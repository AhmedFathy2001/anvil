# Tape format: versioning rules

Recordings, clips and live batches are kept as the recorder sent them (after the privacy scrub). A fix or a
new feature must never need them deleted or recorded again. Old recordings keep playing after every change.

## The version

- Every container names its version in `v`. Each session chunk and each live batch is its own container, so
  each carries its own `v`. Clips and the earliest recordings are `v: 1` (plain frames).
- The current version is `TAPE_VERSION` in `reelTape.ts`. Anvil Reel writes the same number (`TapeWriter.V`).
- Raise it only for a change that the current decoder cannot read. New data is never a reason to raise it.

## Adding data (the normal case)

- Put new data in a new optional field: a new HUD field in `u`, a new top-level key, or a new element at the
  end of a list. Never change what an existing field means or how it is laid out.
- Readers treat a missing field as absent and fall back to what they did before it existed. For example:
  - no `ph`: kill splits by HP (`liveLayer/stats`);
  - no `eq` in a key frame: the last `eq` seen, then the drawn look (`liveLayer/inspect`);
  - no `pi`: the group view finds a player by their tile (`replay3d/groupMerge`);
  - no `grp`: no "Join group with X" offer (`liveGroupRules`);
  - no `ov`: no "plugins on screen aren't shown here yet" note and no staff count (`overlayGaps`);
  - no sub-menus in an `ix` sample (its 7th element): the menu as its text sizes it, no arrows, no second
    box (`replay3d/hud/interact`);
  - no `pz`: a tick with `brb` 1 is Be right back. With `pz` (1 logged out, 2 hopping worlds) it is a live
    stream's pause tick: the stream stays live and the viewer shows "Logged out, back soon" over the last
    picture (`overlays/hub` pauseAt). It always comes with `brb` 1, so a site without `pz` shows Be right back;
  - no `fps`: no FPS Control number in the corner; no varbit 5963 in `vb`: the Wilderness from the
    player's tile; no `sc` (live viewers): Wilderness Lines take a scene round the player;
  - no varp 43 (`~43`, the attack style) in `vb`: Attack Timer Metronome never takes rapid's tick off; no
    interacting actor on the rows (17th field): it counts from known attack animations alone;
  - no varp 1683 (`~1683`, the health hud's NPC) in `vb`: Opponent Information hides its box while the boss
    hud's text names its opponent (`overlays/health` hudShowsNpc); with it (and varbit 12389, the hud's switch),
    by NPC id as the plugin does;
  - a plugin's settings not recorded (older tapes): its redraw is off (`overlays/hubx`, `drawn` and
    `installedOn`).
  - no `cp` or `ci` (older tapes, or no plugin painting chat): chat names and lines draw as recorded, and a
    chat icon number past the cache's mod icons and RuneLite's rank icons draws nothing (`hud/state` applyDrawn,
    `hud/pluginSprites`). The site never paints Anvil flair itself: only what the streamer's chat box drew.
  - no `ich` (older tapes, or Item Charges Improved off): that plugin's own charges aren't drawn, only its potion doses
    (`overlays/chargesImproved`). `ich` is [config key, charges, ...] of the keys that changed (all of them on a
    recording's first tick): readers fold it by key, never replace it (Reel's key frames, `assembleWindow`, the HUD).
  - no `ehv` (older tapes, or Entity Hider off): every actor, projectile and graphic shows (`replay3d/entityHider`).
    Reel sends Entity Hider's verdicts only, never the friend, clan, party or ignore facts behind them; an `eh`
    field (raw facts) is dropped by `scrubPrivate` and never reaches viewers.
  - no 7th element on a `snd` entry (older tapes, or a sound the player heard): it plays. A 1 there means a
    RuneLite plugin muted it for the player (the Music plugin's mutes); played as the player heard it (and while
    a viewer follows the player's sound) it stays silent, with every game sound on it plays (`replay3d/audio/cues`).
  - no last element on an interface item (`[2, x, y, id, qty, qmode]` or with its 4-number clip, 6 or 10 long): it
    draws opaque. A 7th or 11th is the widget's opacity (0 opaque to 255 clear), sent only when it isn't 0: the
    collection log fades the items not yet obtained (`replay3d/hud/state` parseUiItems, `hud/draw` drawItem).
  - no `cxt` (older tapes, or no CoX QoL timer message since Reel started): CoX QoL's instance timer starts only on
    a message the tape itself holds. `cxt` is [ms, running]: the frame time of the last message that starts (1,
    "Inviting party...") or stops (0, "The raid has begun!" and the like) it, never the line. Sent on change, so key
    frames carry it; read on a tape's first tick as that message, timed (`overlays/hubx/coxQol` timerFact).
  - no `tca` on a window's first tick (a stored tape never has it: `assembleWindow` adds it): Timers CA starts from
    nothing at the window's start. With it, the plugin's memory as the ticks held before the window left it
    (`overlays/hubx/timersCaState` timersCaLead), so a fight already on keeps its start. Derived, never stored by Reel.
  - no `lead` beside a window's `frames` (a stored tape, a clip, an older server): every plugin redraw's memory starts at
    the window's first tick. `lead` is top-level and derived, never stored or recorded: a viewer's window, live join or
    live stretch (`assembleWindow` `leadMs`, a minute) hands the ticks before its first, oldest first, the first of them
    carrying the interface like a window's first tick (and its `tca`, `xpb`, chat), the last the window's first tick as
    it came, without the between-tick fields (`mv`, `af`, `wf`, `ix`, `click`, `snd`, `la`). The viewer only works the
    plugin redraws' memory out over them (`overlays/index` warmFrames; times count from the window's first tick,
    `overlays/warmOrigin`); a lead that doesn't end on the first tick is ignored. Never before a shared range's start.
  - no `gsn` (older tapes): the plugins that forget on a game state step don't, except on a live stream's pause
    tick (`pz`). `gsn` is [left LOGGED_IN, HOPPING, LOGIN_SCREEN]: how often the game state stepped to each since
    Reel started (counts, never a world), sent when it changes so key frames carry it; a count up between two
    ticks is a step (`overlays/hubx/gameStates`). Collection Log Luck forgets on a hop or logout, Timers CA stops
    Vardorvis on any step and every boss on the login screen, Agility reads its shortcut gates at a map load.
  - no `pan` (older tapes): Timers CA splits the Hueycoatl's head when a Hueycoatl starts animation 11700. `pan`
    counts the client making animation 11700 (PostAnimation), which is what the plugin splits on.
  - no `ad` (older tapes): Timers CA takes Vorkath's health bar at 0 as his isDead. `ad` is a tick's own (never in a
    key frame): the NPC keys that died that tick (ActorDeath).
  - no `agq` (older tapes, or Agility off): Agility leaves out the shortcuts gated on a quest or varbit. `agq` is
    [Garden of Tranquillity done, Sins of the Father done, varbits 15720, 15445, 4441, 5023], only those values.
  - no `mus` (older tapes): nothing to follow, so a replay or stream opens at the viewer's own sound settings;
    with it, it opens at the player's in-game volumes and muted while their effects and area sounds (or master)
    were at 0, until the viewer touches a sound control (`replay3d/audio/prefs` follow).
- Readers ignore fields they don't know. `decodeTapeV2` keeps unknown HUD fields and drops unknown top-level
  keys, and the viewer draws only what it knows.
- Reel never assumes the site reads a field newer than this site. A field the site doesn't know does nothing.
- A field that viewers may see must be added to `LIVE_FIELDS` in `replay3d/privacy.ts`. Until it is, live
  viewers never get it.

## Overlays seen but not drawn (`ov`)

`ov` lists the RuneLite overlays the client drew ("plugin name/overlay name", names only, at most 60). At
upload, `replay3d/overlays/overlayMap.ts` sorts them into drawn and not drawn; the not-drawn ones become the
streamer's own note and the staff counts (`/staff/overlays`). To add a redraw, build the renderer, list it in
the overlays catalog, then add one line to `OVERLAY_RENDERERS` mapping its overlay ids to the catalog id (the
file's header has the steps). The note and the counts follow from the map with nothing else to change; a
recording already stored keeps the list it was given at upload.

## A breaking change (rare)

1. Add `decodeTapeV<n>` beside the others and register it in `TAPE_DECODERS`. It returns the same frames
   shape (`FramesReplay`) every reader downstream takes. A small upgrader that turns version n into what the
   current readers expect is fine too.
2. Keep every older decoder. Stored tapes are converted when they are read (`decodeTape(version, tape)`, or
   `readTape` in `tapeCodec.ts` for gzipped bytes). Nothing on disk is rewritten or deleted.
3. Add it to `decodeTapeSource()` so the session player's worker reads it too.
4. Raise `TAPE_VERSION` here and `TapeWriter.V` in Reel only once the site that reads it is live.
5. Add a golden fixture for the new version under `tests/fixtures/tape-golden/`. Never edit the existing
   fixtures. `tests/tape-format.test.ts` must keep passing as it is.

## Derived data

Anything worked out from tapes can be worked out again from the stored tape:
- Marked moments are stored per chunk with `MOMENTS_VERSION` (`replaySessionRules`). A chunk read by an
  older version is read again when its session is opened.
- Live stats, splits, inspect and catch-up are computed from the ticks each time. History pages are only
  cached in memory.
- The privacy scrub runs before anything is stored, because raw private data must never be kept. It is the
  one change made to what is stored, and it only removes data.
- A live stream kept with "Keep a replay" (`liveKeep.ts`) is stored as a recording made from what Reel sent, by
  the recording rules (`scrubPrivate`, the recording chat switches), never from the viewers' copy (except
  batches from before the switch went on, which only the viewers' copy holds). Its chunks are whole key spans
  of live batches, v2 tapes like any chunk, numbered from `KEEP_SEQ_BASE` (3000) so they never clash with
  Reel's own chunk numbers. With Reel's Record session on too, both write ONE recording: chunks are read in
  time order (`fromMs`, then `seq`), and a stretch already held is cut away before storing.
- The reply to a live batch may carry `keep: true`: the site is saving this stream as the recording right now.
  Reel then skips uploading its recording chunks for that stretch (never the end chunk). Old Reel builds that
  ignore it still upload; the site drops what it already holds. Sites that don't send it change nothing.
