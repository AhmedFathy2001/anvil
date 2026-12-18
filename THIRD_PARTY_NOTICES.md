# Third-party notices

Anvil bundles or derives from third-party work whose licences require attribution. Those notices are
collected here, in one place, so the rest of the codebase can stay about Anvil.

---

## Game data (drop tables, kill rates, XP rates)

Drop-rate tables (`src/data/npcDrops.json`), the rate tables in `src/data/hourRates.json` and
`src/data/activityRates.json`, and related game datasets are derived from the Old School RuneScape
Wiki (via its Bucket API, money-making guides and skill training guides). Each rate in
`hourRates.json` names the wiki page it came from.

- **Source:** Old School RuneScape Wiki — <https://oldschool.runescape.wiki>
- **Licence:** CC BY-SA 3.0

The item sprites in `public/og/sprites/` (the art on the platform's link card) come from the same
wiki, enlarged without smoothing.

---

## Fonts on the link cards

`public/og/fonts/` holds the Latin subsets of Fraunces and Geist / Geist Mono, the faces the site
already loads from Google Fonts, bundled so the server can draw them onto link cards.

- **Fraunces:** © The Fraunces Project Authors — <https://github.com/undercasetype/Fraunces>
- **Geist, Geist Mono:** © Vercel — <https://github.com/vercel/geist-font>
- **Licence:** SIL Open Font License 1.1 — <https://openfontlicense.org>

---

## 3D replay viewer: OSRS cache decoders

`src/lib/replay3d/rs/` and `src/lib/replay3d/util/` are adapted from rs-map-viewer (the cache,
config, model, animation, texture, map and scene-building code), trimmed to what the replay viewer
needs. Each adapted file names its upstream in a header comment.

- **Source:** rs-map-viewer by dennisdev — <https://github.com/dennisdev/rs-map-viewer>, read at
  commit `d3c569b1cde38aac6182dd141fc4c84beaf06798`
- **Licence:** BSD-2-Clause

```
BSD 2-Clause License

Copyright (c) 2022-2023, dennisdev
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## 3D replay viewer: hitsplat config decoder

`decodeHitsplat` in `src/lib/replay3d/effects.ts` is a port of the opcode reader in RuneLite's cache
library (`HitSplatLoader`).

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `cache/src/main/java/net/runelite/cache/definitions/loaders/HitSplatLoader.java`
- **Licence:** BSD-2-Clause, Copyright (c) 2020, Hexagon <hexagon@fking.work> (same text as above, with
  that copyright line)

## 3D replay viewer: item icon rasteriser

`src/lib/replay3d/hud/iconRaster.ts` (flat, Gouraud and textured triangle fills) is a port of
RuneLite's cache item renderer (`Graphics3D`), and the item sprite composition, model projection,
depth/priority face order and integer lighting in `src/lib/replay3d/hud/itemIcon.ts` follow its
`ItemSpriteFactory` and `Model`, so item icons come out as the game client draws them.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `cache/src/main/java/net/runelite/cache/item/`
- **Licence:** BSD-2-Clause, Copyright (c) 2018, Adam <Adam@sigterm.info> (same text as above, with
  that copyright line)

## 3D replay viewer: instanced maps

`src/lib/replay3d/instance.ts` reads instance template chunks with the bit packing documented for
RuneLite's `WorldView.getInstanceTemplateChunks` and turns tiles within a chunk the way RuneLite's
`WorldPoint.fromLocalInstance` / `rotate` do.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `runelite-api/src/main/java/net/runelite/api/WorldView.java` and `runelite-api/src/main/java/net/runelite/api/coords/WorldPoint.java`
- **Licence:** BSD-2-Clause, Copyright (c) 2016-2017, Adam <Adam@sigterm.info> (same text as above, with
  that copyright line)

## 3D replay viewer: minimap dots

`minimapSpot` in `src/lib/replay3d/hud/modern.ts` places minimap dots with the integer sums of RuneLite's
`Perspective.localToMinimap` (distance scaled to the zoom and cut to whole pixels, then turned in 16.16).

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `runelite-api/src/main/java/net/runelite/api/Perspective.java`
- **Licence:** BSD-2-Clause, Copyright (c) 2017, Adam <Adam@sigterm.info> (same text as above, with
  that copyright line)

## 3D replay viewer: Entity Hider

`src/lib/replay3d/entityHider.ts` draws the verdicts of RuneLite's Entity Hider (worked out by Anvil Reel) and holds the
Nylocas death graphic ids of `EntityHiderPlugin`.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `runelite-client/src/main/java/net/runelite/client/plugins/entityhider/`
- **Licence:** BSD-2-Clause, Copyright (c) 2018, Lotto <https://github.com/devLotto> (same text as above, with
  that copyright line)

## 3D replay viewer: plugin overlays and health bars

`src/lib/replay3d/overlays/` draws RuneLite's plugin overlays the way the plugins do, with logic ported
from their sources:

- `npcs.ts`: NPC Indicators' scene overlay (`NpcOverlay`: hull, tiles, outline, names, draw order),
  `NpcUtil.isDying` and the outline of `ModelOutlineRenderer` (width and feather).
- `health.ts`: the health bar config decoder (`HealthBarLoader`), Opponent Information's panel and
  hitpoints text (`OpponentInfoOverlay`, `OpponentInfoPlugin`).
- `radius.ts`: NPC Aggression Timer's lines (`NpcAggroAreaPlugin`, `NpcAggroAreaOverlay`).
- `paint.ts`: Ground Markers' tiles and labels (`GroundMarkerOverlay`), placed through an instance as
  `WorldPoint.toLocalInstance` places them.
- `panels.ts`: the corner stacking of `OverlayRenderer` and `OverlayUtil` (snap corners, priorities,
  padding, `WidgetOverlay`'s game interfaces), the info boxes (`InfoBoxOverlay`, `InfoBoxManager`,
  `ui/overlay/components/InfoBoxComponent`, `PanelComponent`, `BackgroundComponent`).
- `regen.ts`: Regeneration Meter's arcs (`RegenMeterPlugin`, `RegenMeterOverlay`).
- `tooltip.ts`: Mouse Tooltips (`MouseHighlightOverlay`) drawn as `TooltipOverlay` and `TooltipComponent` draw them.
- `groundItems.ts`: Ground Items' entries, lists, value colours and text (`GroundItemsPlugin`, `GroundItemsOverlay`,
  `GroundItemsConfig`, `ItemThreshold`, `ItemList`) and `QuantityFormatter.quantityToStackSize`.
- `npcHealthData.json`: the NPC hitpoints RuneLite's `NpcManager` reads (static.runelite.net `npcs/npcs.min.json`,
  id and hitpoints only), for Opponent Information's hitpoints text.
- `itemEquipStats.ts`, `itemEquipStats.data.json`: Item Stats' equipment tooltip (`ItemStatOverlay.buildStatBonusString`)
  and the item weights and equipment bonuses it reads (`ItemManager.getItemStats`: static.runelite.net
  `item/stats.ids.min.json`, compacted).
- `players.ts`: Player Indicators' colours, names, rank icons, tiles and minimap names (`PlayerIndicatorsService`,
  `PlayerIndicatorsOverlay`, `PlayerIndicatorsTileOverlay`, `PlayerIndicatorsMinimapOverlay`), the rank icons as
  `ChatIconManager` and `ImageUtil` make them, and the enum reader of `EnumLoader`.
- **Source:** RuneLite — <https://github.com/runelite/runelite>, `runelite-client/src/main/java/net/runelite/client/`
  (`game/npcoverlay`, `game/NpcUtil.java`, `ui/overlay/outline`, `plugins/opponentinfo`, `plugins/grounditems`, `util/QuantityFormatter.java`,
  `plugins/npcunaggroarea`, `plugins/groundmarkers`, `plugins/mousehighlight`, `plugins/regenmeter`,
  `plugins/playerindicators`, `game/ChatIconManager.java`, `util/ImageUtil.java`, `ui/overlay`,
  `ui/overlay/infobox`, `ui/overlay/tooltip`, `ui/overlay/components`) and `cache/src/main/java/net/runelite/cache/definitions/loaders/` (`HealthBarLoader.java`, `EnumLoader.java`)
- **Licence:** BSD-2-Clause, Copyright (c) 2016-2018, Adam <Adam@sigterm.info>; (c) 2018, Jordan Atwood;
  (c) 2018-2021, Woox; (c) 2020, Trevor; (c) 2022, Jordan Atwood; (c) 2018, Kamiel; (c) 2018, Tomas Slusny;
  (c) 2019, Jordan Atwood (same text as above, with those
  copyright lines)

`radius.ts` also ports the marker squares and their colours from the Radius Markers plugin on the
RuneLite plugin hub, and `health.ts` the health text, colours and rules of the Monster HP Percentage
plugin, so a replay draws them as the player saw them.

- **Source:** Radius Markers by Skretzo — <https://github.com/Skretzo/runelite-plugins> (branch `radius-markers`); Monster HP
  Percentage by lejeffe — <https://github.com/lejeffe/MonsterHP>
- **Licence:** BSD-2-Clause, Copyright (c) 2021, Skretzo; Copyright (c) 2022, Le Jeffe (same text as above, with
  those copyright lines)

`hub.ts` and `hubPaint.ts` port the settings, memory and drawing of four more Plugin Hub plugins, so a
replay draws them in the player's own colours: Target True Tile (its target's true tile and corner
mark), Better NPC Highlight (its per-style name and number lists, presets and line styles), CoX
Vanguards from dey0's CoX Additions (role hulls and health text), and Tile Packs, whose built-in
packs (`tilePacksData.json`) are its `tilePacks.jsonc` turned into world tiles.

- **Source:** Target True Tile by Notloc — <https://github.com/Notloc/runelite-target-true-tile>; Better NPC Highlight
  by Buchus — <https://github.com/riktenx/better-npc-highlight>; CoX Additions by dey0 —
  <https://github.com/dey0/pluginhub-plugins>; Tile Packs by TrevorMDev — <https://github.com/TrevorMDev/tile-packs>
- **Licence:** BSD-2-Clause, Copyright (c) 2024, Colton Campbell; Copyright (c) 2022, Buchus; Copyright (c) 2021,
  dey0; Copyright (c) 2022, TrevorMDev (same text as above, with those copyright lines)

---

## 3D replay viewer: map element decoder

`decodeMapElementSprite` in `src/lib/replay3d/hud/minimap.ts` reads map element configs (config group
35) with the opcode layout of RuneLite's cache library (`AreaLoader`); only the icon sprite is kept.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `cache/src/main/java/net/runelite/cache/definitions/loaders/AreaLoader.java`
- **Licence:** BSD-2-Clause, Copyright (c) 2017, Adam <Adam@sigterm.info> (same text as above, with
  that copyright line)

## 3D replay sound: sound effect and music track decoders

The sound effect reader in `src/lib/replay3d/audio/synth.ts` (`SoundEffect`, `Instrument`,
`Envelope`, `Filter` decoding) follows the byte layout of RuneLite's cache loaders
(`SoundEffectLoader`, `SoundEffect1Loader`, `SoundEffect2Loader`, `SoundEffect3Loader`), and
`trackToMidi` in `src/lib/replay3d/audio/track.ts` is a port of RuneLite's `TrackLoader`, which
unpacks the cache's music tracks into standard MIDI files.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `cache/src/main/java/net/runelite/cache/definitions/loaders/sound/` and `cache/src/main/java/net/runelite/cache/definitions/loaders/TrackLoader.java`
- **Licence:** BSD-2-Clause, Copyright (c) 2017, Adam <Adam@sigterm.info> (same text as above, with
  that copyright line)

The synthesis itself (oscillators, envelopes, gating, echo and the pole/zero filter rendered at
22050 Hz) is written from the game client's documented algorithm, not copied from a project. The
music's instruments are a stand-in written for Anvil (`src/lib/replay3d/audio/music.ts`).

Sound effects stored as Vorbis (`src/lib/replay3d/audio/vorbis.ts`) are decoded the way the game
client decodes them: the cut-down setup layout, codebook tree, floor 1, residue, mapping and the
client's inverse MDCT and overlap follow the deobfuscated client's `VorbisSample`, `VorbisCodebook`,
`VorbisFloor`, `VorbisResidue` and `VorbisMapping` classes as published in OpenOSRS, rewritten in
TypeScript. The format and the `floor1_inverse_dB_table` values are Xiph's Vorbis I specification.

- **Source:** OpenOSRS — <https://github.com/open-osrs/runelite>, `runescape-client/src/main/java/Vorbis*.java`
- **Licence:** BSD-2-Clause (the OpenOSRS repository's licence; same text as above); Vorbis I
  specification, Copyright (c) Xiph.Org Foundation, BSD-style

The player body-colour tables in `src/lib/replay3d/playerColours.ts` are numbers the game client
recolours player models with; they were read out of the client (see the file header), not copied from
any project.

The game cache itself (models, maps, textures) is not in this repository. `scripts/osrs-cache/fetch.ts`
downloads a pinned cache from the OpenRS2 Archive (<https://archive.openrs2.org>) to a git-ignored
folder; it is Jagex's game data, archived by OpenRS2, not licensed by it.

## 3D replay clips: MP4 muxer

The clip export (`src/lib/replay3d/export/`) writes MP4 files with the `mp4-muxer` npm package,
used as a dependency (not copied).

- **Source:** mp4-muxer by Vanilagy — <https://github.com/Vanilagy/mp4-muxer>, version 5.2.2
- **Licence:** MIT

```
MIT License

Copyright (c) 2023 Vanilagy

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

Old School RuneScape is a trademark of Jagex Ltd. Anvil is not affiliated with or endorsed by Jagex.

---

## Replay cursors

`src/lib/replay3d/hud/cursorArt.ts` holds the cursor images of RuneLite's Custom Cursor plugin
(`runelite-client`, `plugins/customcursor`), converted from their PNGs to raw pixels, so a scene
replay can draw the cursor the player picked (and the RS3 gold arrow by default).

- **Source:** RuneLite — <https://github.com/runelite/runelite>
- **Copyright:** © 2018, Kruithne; © 2016-2017, Adam
- **Licence:** BSD 2-Clause

```
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## 3D replay viewer: rune pouch overlay icons

`src/lib/replay3d/hud/runeIcons.ts` holds the 11x11 rune icons of RuneLite's Rune Pouch plugin
(`air_rune.png` ... `aether_rune.png`, as RGBA), and `src/lib/replay3d/hud/runelite.ts` places them as its
`RunepouchOverlay` does, so the replay's rune pouch looks as RuneLite drew it.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `runelite-client/src/main/resources/net/runelite/client/plugins/runepouch/` and `runelite-client/src/main/java/net/runelite/client/plugins/runepouch/RunepouchOverlay.java`
- **Licence:** BSD-2-Clause, Copyright (c) 2017, Tyler <https://github.com/tylerthardy>; Copyright (c) 2022, Adam <Adam@sigterm.info> (same text as above, with
  those copyright lines)

## 3D replay viewer: Bank Tags tab sprites

`src/lib/replay3d/hud/bankTagSprites.ts` holds the tab sprites of RuneLite's Bank Tags plugin
(`tag-tab.png`, `tag-tab-active.png`, `up-arrow.png`, `down-arrow.png`, `new-tab.png`, as RGBA), by the
negative sprite ids the plugin gives its widgets (`TabSprites`), so a recorded bank shows its tag tabs, the
open one marked, as RuneLite drew them.

- **Source:** RuneLite — <https://github.com/runelite/runelite>, `runelite-client/src/main/resources/net/runelite/client/plugins/banktags/tabs/` and `runelite-client/src/main/java/net/runelite/client/plugins/banktags/tabs/TabSprites.java`
- **Licence:** BSD-2-Clause, copyright the RuneLite contributors named in those files (same text as above,
  with those copyright lines)

---

## 3D replay viewer: Plugin Hub overlays redrawn

The modules in `src/lib/replay3d/overlays/hubx/` redraw Plugin Hub plugins from their behaviour and settings.
Where a module follows a plugin's code closely (its tables, formulae, layout constants or rules), that
plugin is listed here. Each is BSD-2-Clause, with the same text as RuneLite's above and its own copyright line.

- **Customizable XP Drops** by l2- (<https://github.com/l2-/customizable-xp-drops>, hub repository
  <https://github.com/l2-/template-plugin>): `xpDrops.ts` (skill order, drop layout), `xpHit.ts` (the
  predicted-hit rules from XpDropDamageCalculator and NPCStats, and the Tombs of Amascut NPC stats and
  scaling, which the plugin credits to Koekepan), `xpBonus.ts` (its `npcs.min.json` xp-bonus table,
  repacked). Copyright (c) 2021, l2-
- **Chat Fade** by Danky (<https://github.com/internetter/chat-fade>): `chatFade.ts` (colour tables,
  defaults, wrapping, filters). Copyright (c) 2026, Danky
- **Tombs of Amascut** (<https://github.com/LlemonDuck/tombs-of-amascut>): `toaQol.ts` (Path of Het
  solutions, tile scoring, premove arrows, beam timer). Copyright (c) 2022, LlemonDuck; Copyright (c) 2022,
  TheStonedTurtle
- **ToB QoL** by Damen (hub "tobqol"): `tobQol.ts` (Maiden crab hitpoints table and hitsplat rules).
  Copyright (c) 2022, Damen
- **ToB Utilities** by NCG-RS (<https://github.com/NCG-RS/TobUtilities>): `tobUtilities.ts`,
  `tobMetronome.ts` (Bloat floor bounds and object ids, metronome size). Copyright (c) 2025, NCG-RS
- **Crab Solver** by TheStonedTurtle (<https://github.com/TheStonedTurtle/CrabSolver>): `crabSolver.ts`
  (crab tiles, also credited to TrevorMDev). Copyright (c) 2020, TheStonedTurtle
- **CoX Additions** by dey0 (<https://github.com/dey0/pluginhub-plugins>): `coxAdditions.ts` (CoX
  Thieving chest data and rules; not drawn yet). Copyright (c) 2021, dey0
- **CoX QoL** by Buchus (<https://github.com/MoreBuchus/buchus-plugins>): `coxQol.ts` (behaviour, colours
  and defaults). Copyright (c) 2022, Buchus
- **Custom Vital Bars** (<https://github.com/qt31415926535-femboy/custom-vital-bars>): `vitalBars.ts`
  (bar geometry, ring, label offsets, default colours). Copyright (c) 2024, neur0tox1n_; Copyright (c)
  2019, Jos; Copyright (c) 2019, Rheon; Copyright (c) 2024, Seung
- **Thrall Helper / Spell Reminder** by PortAGuy (<https://github.com/PortAGuy/thrall-helper>):
  `spellReminder.ts` (trackers, texts, defaults, box sizing). Copyright (c) 2021, PortAGuy
- **Vengeance Helper** (<https://github.com/Th3mike/Vengeance-Helper>): `vengeanceHelper.ts` (rules,
  colours, defaults). Copyright (c) 2022, Marcio Lacerda de Oliveira
- **Unpotted Reminder** by Ankou (<https://github.com/AnkouOSRS/unpotted-reminder>): `unpottedReminder.ts`
  (rules and potion id lists). Copyright (c) 2022, Ankou
- **RuneLite** (<https://github.com/runelite/runelite>): `partyStatus.ts` (PartyStatusOverlay placement and
  colours, Copyright (c) 2022, LlemonDuck), `xpGlobes.ts` (XP Globes sizes and skill colours),
  `tobUtilities.ts` (JagexColor.rgbToHSL), `cox.ts` (embedded `skill_icons_small` attack, magic and ranged
  icons), `prayerFlick.ts` (Prayer's `PrayerFlickOverlay` line, Copyright (c) 2017, Adam), `fpsControl.ts`
  (FPS Control's `FpsOverlay` text and place). Copyright (c) the RuneLite authors
- **Wilderness Lines** by Nightfirecat (<https://github.com/Nightfirecat/plugin-hub-plugins>): `wildernessLines.ts`
  (multicombat areas, spear reach, level lines, colours and defaults). Copyright (c) 2022, Jordan
- **Line Markers** by Skretzo (<https://github.com/Skretzo/runelite-plugins>): `lineMarkers.ts` (edges, draw
  distance) and the line rows Reel records. Copyright (c) 2023, Skretzo
- **Amulet Of Bounty Alerter** (<https://github.com/michaelma4/AmuletOfBountyAlerter>): `amuletOfBounty.ts`
  (allotment areas, panel and inventory box). Copyright (c) 2025, michaelma4
- **Protect Item Notify** by cubeee (<https://github.com/cubeee/protect-item-notify>): `protectItemNotify.ts`
  (rules, scaling) and its icon, `public/replay-overlays/protect-item.png`. Copyright (c) 2020, Dalton DelPiano
- **Imbued Heart Notifier** (<https://github.com/JuliusAF/imbued-heart-notifier>): `imbuedHeart.ts` (messages,
  durations, colours and defaults). Copyright (c) 2020, JuliusAF
- **Attack Timer Metronome** by ngraves95 and Lexer747 (<https://github.com/ngraves95/attacktimer>): `attackTimer.ts`
  (the attack state machine, animation, powered staff and weapon tables, speed modifiers, food delays, text
  and place). Copyright (c) 2020, vincent0955; Copyright (c) 2022, Nick Graves; Copyright (c) 2024-2026,
  Lexer747; Copyright (c) 2024-2026, Richardant
