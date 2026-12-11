# replay-game-sweep

Dev tool (not shipped). It sweeps the scene-replay renderer (`src/lib/replay3d`) across the whole game,
straight from the game files, so whole classes of broken content show up without anyone visiting
places in game or recording anything. Everything runs in Node on the site's own code: the map and
instance builds, the model loaders and the HUD layout. Nothing here needs WebGL. Where a check needs a
reference, it uses the client's rules, derived separately in `common.ts`, never the renderer's own
helpers.

It sits beside `scripts/replay-sweep` (PR #939), which already covers loc, npc, worn item, animation,
spotanim, texture, sound and music decoding at fixed size. `run.sh` can run that sweep too and fold its
results into this report.

## Running

Game files: the split cache the site serves, in a folder holding `<cacheId>/` (the id in
`src/lib/replay3d/cachePaths.ts`). Any checkout's `.osrs-cache` works, or `npx tsx scripts/osrs-cache/fetch.ts`.
For every interface, also run `npx tsx scripts/replay-sweep/fetch-extra.ts` once.

```sh
# everything, 4 shards at a time at nice 19 (about 1 hour on 4 cores); writes scripts/replay-game-sweep/out/
OSRS_CACHE_DIR=../Anvil.Site-replay/.osrs-cache LEGACY=1 heavyrun run -- bash scripts/replay-game-sweep/run.sh
#   SHARDS=4  SCENE_EVERY=8 (whole-world scene turns: every 8th square; 1 = all, ~4 h)
#   TEMPLATES=<dir of recorded templates>  (default out/templates, see below)

# one check (each takes --shard i/n)
npx tsx scripts/replay-game-sweep/instances.ts --mode files|scene|edges
npx tsx scripts/replay-game-sweep/map.ts [--only mx,my] [--templates file]
npx tsx scripts/replay-game-sweep/items.ts
npx tsx scripts/replay-game-sweep/interfaces.ts
npx tsx scripts/replay-game-sweep/plan.ts --chunks <replay-compare out/N/chunks.json> [--survey <out/N/survey.json>] --name cox
npx tsx scripts/replay-game-sweep/report.ts [--legacy <replay-sweep results.json>]
```

Results go to `out/` (gitignored): `<check>[-shard].json` per check, `report.md` with every class ranked by
count (with example ids, details and a repro command), `dumps/` with each class's examples, `renders/`
from `render.ts`.

### Recorded templates

The instance checks need no recording. For the `edges` and `map --templates` checks on real raid
layouts, and for `plan.ts`, put the instance templates of a recording in `out/templates/<name>.json`:
a JSON array of `it` values (`[baseX, baseY, [plane 0..3: 169 packed chunks]]`), or a replay-compare
`chunks.json`. `scripts/replay-compare/fetch.mts <session>` (Anvil.Site-compare) reads one from the
database without writing anything.

## Checks

**instances.ts** (instance templates, how replays build raids, bosses and houses):

- `--mode files`: every 8x8 chunk of every map square, on every plane that has something in it, gets
  copied as a template chunk at each of the 4 turns. On the known instance squares (CoX, ToB, ToA,
  Inferno, Colosseum, Gauntlet, POH, Nightmare, Nex and others; `KNOWN_INSTANCE_SQUARES`) it goes to all
  4 planes, elsewhere to one plane per turn. Chunks are packed 169 per plane into templates and built
  through `ReplayCache.setInstance`, the same `InstanceFiles` and map loader a replay uses. The
  instance's terrain and loc files are decoded with this folder's own decoder and compared, tile by tile
  and loc by loc, with the source chunk turned by the client's rules:
  - tiles move by the turn
  - overlay rotation adds the turn
  - an auto-height level-0 tile takes the noise of its scene position
  - locs turn by their footprint, with width and length swapped on odd turns of their own
  - loc rotation adds the turn
  - locs on the scene's outer ring are dropped
- `--mode scene`: whole 13x13-chunk areas (one per map square) copied as an instance turned 0 to 3,
  built as the viewer builds a replay's map (`sceneBoundsFor(instanceArea)`, `buildSceneGeometry`). Each
  is compared with the world scene of the same area, turned: underlays, overlays, shapes, rotations,
  tile settings, heights (set heights exactly, the rest relative to level 0), tile models, and every
  wall, wall decoration, floor decoration and loc (id, shape, rotation, position, wall decoration offset,
  model vertex count). Locs the area's edge cuts are left out. Also flags exceptions and non-finite
  geometry.
- `--mode edges`: heights where a template's chunks meet ones it leaves empty, against the client's
  empty-chunk rule (as `SceneBuilder.loadEmptyTerrain` has it: zeroed, then the west column and south
  row copied from the neighbours). Also flags floor tiles on the instance's outer ring that the viewer
  draws, which the client never draws.
- `--only p,X,Y,r,d` (files) and `--area AX,AY` (scene) rerun a single example and print it.

**map.ts**: every map square built as the viewer builds it (with an 8-tile margin, every level):

- build exceptions, non-finite heights or vertices
- floor ids without a definition, terrain files cut short
- loc ids beyond the config
- every loc the files place, followed into the scene: left out (and why: no model for its shape,
  model file missing), placed without a model, drawn with an empty model (empty in the cache, or made
  empty here), model build throws
- multi-state locs whose default state shows nothing (the replay knows no varbits)
- the draw-distance focus height (`groundY`, the mean of every tile of a plane, void included) more
  than 2 tiles off the plane's floor

`--templates` runs it over recorded instance templates.

**items.ts**: every item, at quantity 1 and at each stack-variant threshold, built as the scene's ground
items are (`iconModel(iconSpec(id, qty))`, with resize, recolours and retextures). Flags throws, missing
or empty models, non-finite vertices, models 2 or more tiles across (or 3 or more tall), undefined
textures, recolour lists that don't line up, and recolours whose source colours aren't on the model.

**interfaces.ts**: every interface group laid out by the HUD's `layoutInterface` at 765x503 (fixed),
1280x720 and 1920x1080, and drawn with `drawSide`. Flags throws, non-finite or out-of-range rectangles,
components more than 4 screens away, root layers that fill the screen at some sizes only, unknown
component types, sprites or fonts that are missing or don't decode, and cache text 1.5 times wider than
its box.

**plan.ts**: the planner (`sceneAreas`) over a recorded replay. Per room (from a replay-compare survey)
or for the whole replay, it flags chunks of the instance in force that lie outside the map built for
those ticks, the player standing outside it, and another instance being shown.

**render.ts**: a top-down picture of one recorded template on one plane: floor shaded by height,
copied chunks in green, steep floor corners in red, and a scene area's bounds in blue.

**common.ts**: the cache (via `../replay-sweep/diskStore.ts`), map-file decoders, the client's rotation
rules as rectangle turns, and the findings collector.
