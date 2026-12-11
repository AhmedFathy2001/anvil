#!/usr/bin/env bash
# The whole game sweep, stage by stage, 4 shards at a time at nice 19. From the site root:
#   OSRS_CACHE_DIR=<dir holding <cacheId>/> heavyrun run -- bash scripts/replay-game-sweep/run.sh
# Env: SHARDS (default 4), SCENE_EVERY (sample every Nth map square for the whole-world scene turns,
# default 8; 1 = all), TEMPLATES (folder of recorded `it` template files, default out/templates),
# LEGACY=1 also runs scripts/replay-sweep (loc/npc/item/seq/spotanim models and animations).
set -u
cd "$(dirname "$0")/../.."
S=scripts/replay-game-sweep
OUT=${GAME_SWEEP_OUT:-$S/out}
SHARDS=${SHARDS:-4}
SCENE_EVERY=${SCENE_EVERY:-8}
TEMPLATES=${TEMPLATES:-$OUT/templates}
mkdir -p "$OUT/logs"
run() { nice -n 19 npx tsx "$@"; }
shards() { # name, script, args...
  local name=$1; shift
  echo "== $name ($(date +%T))"
  for ((i = 0; i < SHARDS; i++)); do run "$@" --shard "$i/$SHARDS" > "$OUT/logs/$name-$i.log" 2>&1 & done
  wait
  grep -h "^wrote" "$OUT"/logs/"$name"-*.log
}
shards files   $S/instances.ts --mode files
shards scene   $S/instances.ts --mode scene --squares known
shards sceneall $S/instances.ts --mode scene --squares all --every "$SCENE_EVERY"
shards map     $S/map.ts
shards items   $S/items.ts
echo "== interfaces"; run $S/interfaces.ts > "$OUT/logs/interfaces.log" 2>&1; grep "^wrote" "$OUT/logs/interfaces.log"
echo "== edges (synthetic)"; run $S/instances.ts --mode edges > "$OUT/logs/edges.log" 2>&1; grep "^wrote" "$OUT/logs/edges.log"
if [ -d "$TEMPLATES" ]; then
  for t in "$TEMPLATES"/*.json; do
    n=$(basename "$t" .json)
    echo "== recorded templates: $n"
    run $S/instances.ts --mode files --templates "$t" > "$OUT/logs/recorded-$n.log" 2>&1 && mv "$OUT/instances-files.json" "$OUT/instances-recorded-$n.json"
    run $S/instances.ts --mode edges --templates "$t" > "$OUT/logs/edges-$n.log" 2>&1 && mv "$OUT/instances-edges.json" "$OUT/instances-edges-$n.json"
    run $S/map.ts --templates "$t" > "$OUT/logs/map-$n.log" 2>&1
  done
fi
# PLAN_DIRS: replay-compare out/<session> folders (chunks.json, optional survey.json) for plan.ts.
for d in ${PLAN_DIRS:-}; do
  n=$(basename "$d")
  echo "== plan: session $n"
  sv=""; [ -f "$d/survey.json" ] && sv="--survey $d/survey.json"
  run $S/plan.ts --chunks "$d/chunks.json" $sv --name "session$n" > "$OUT/logs/plan-$n.log" 2>&1; grep "^wrote" "$OUT/logs/plan-$n.log"
done
LEG=""
if [ "${LEGACY:-0}" = 1 ]; then
  echo "== legacy replay-sweep"
  WORKERS=$SHARDS run scripts/replay-sweep/sweep.ts --out "$OUT/legacy" > "$OUT/logs/legacy.log" 2>&1
  LEG="--legacy $OUT/legacy/results.json"
fi
run $S/report.ts $LEG
echo "== done ($(date +%T))"
