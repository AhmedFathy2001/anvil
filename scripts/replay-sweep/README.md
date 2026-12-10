# replay-sweep

Dev tool (not shipped): runs every piece of game data the 3D scene replays use through the site's own
`src/lib/replay3d` code, straight from the split cache on disk, and ranks what breaks. Use it to find
renderer problems by class instead of visiting every area of the game.

```sh
# once: the served cache only holds the HUD's interfaces and fonts; fetch the rest (sweep-only overlay
# in out/extra-cache, CRC-checked against the reference table, never served)
npx tsx scripts/replay-sweep/fetch-extra.ts

# the sweep (from the site root)
OSRS_CACHE_DIR=../Anvil.Site-replay/.osrs-cache WORKERS=4 npx tsx scripts/replay-sweep/sweep.ts
#   --kinds map,loc,npc,item,seq,spotanim,interface,texture,sound,music   (default: all)
#   --every K   sample every Kth id      --limit N   first N ids of each kind
#   --out DIR   (default out/sweep-<stamp>)
#   SWEEP_SYNTH_EVERY=N synthesises 1 in N sound effects and renders 1 in N music tracks (default 50, about 2%;
#   every one is decoded). Runs at nice 19, cheapest kinds first, and rewrites the report every minute.
#   Rendering is seconds a track, so all 899 take ~30 min on 4 workers.
# The report is rewritten every minute as a checkpoint, so a killed run still leaves its findings.
```

Writes `out/sweep-*/index.html` (failure classes ranked by how many ids hit them, with example ids;
per-kind totals, skips and timings) and `results.json` (the same data).

What each kind checks:

- **map**: every map square (index 5) built as the viewer builds it (`buildSceneGeometry`, plane 0,
  64x64 tiles) and its minimap (`minimapImage`): exceptions, no triangles where there is terrain,
  non-finite positions, blank minimap.
- **loc**: every loc type's model for each of its shapes, and two frames of its animation.
- **npc**: every npc's model with its recolours/retextures, and two frames of its idle, walk, run and
  turn animations.
- **item**: worn models (male and female, through `PlayerModelLoader`), the ground model, the icon
  (`renderItemIcon`).
- **seq**: every animation's frames decode (frame-based) or keyframes load (skeletal), and posing a
  player body at two frames doesn't throw.
- **spotanim**: model and two frames of its animation.
- **interface**: every group's components decode, lay out (765x503 root) and draw through the HUD's
  `drawSide` with their cache defaults (scripts don't run, so text is the cache text); missing sprites
  and fonts.
- **texture**, **sound** (synthesised), **music** (every track decoded, every 10th rendered).

Model checks everywhere: no model, zero faces/vertices (and whether the stored model is itself empty),
vertices beyond +-32768, posed models collapsed to a point or blown up 20x, face textures the cache
doesn't define. Loader errors the vendored code catches and logs (`console.error`/`warn`) are recorded
as `logged ...` classes. An id slower than max(5 x p99 of its kind, a per-kind floor) is a `slow` class.

Workers are child processes (max 4), each with its own cache; one that dies or hangs on an id is
replaced and the id is recorded as `worker died or timed out`.
