#!/bin/sh
# Game-cache update for the 3D replays: picks up each new game build (Jagex's weekly update, hotfixes)
# with no hand work. Install to /opt/anvil/osrs-cache-update.sh, 0755; scheduled in anvil-cron.
#
# The box has no Node, so the job (scripts/osrs-cache/update.ts, bundled into the site image as
# scripts/osrs-cache/update.mjs) runs in a throwaway container of the live site image, with the cache
# root mounted read-write (the site containers mount it read-only at /osrs-cache):
#
#   1. build     new builds fetched into complete folders, unchanged files hard-linked to the build
#                before (MB, not 200 MB), NOT listed yet
#   2. mirror    (optional) the root copied to the other box's copies, before anything points at it
#   3. publish   the new builds listed in versions.json (atomic rename): from here pages use them;
#                then builds no kept recording uses are removed (each site says which days it holds
#                recordings from: /api/cron/osrs-cache-usage; any site not answering = remove nothing)
#   4. mirror    again (the new list, the removals)
#   5. tell      the ops channel, and start the sweep hook in the background (it never holds up 1-4)
#
# Settings, all optional, in "$BOX/deploy.env":
#   OSRS_CACHE_KEEP=4                  newest builds always kept
#   OSRS_CACHE_MIRROR=root@10.99.0.2:.   (cira: the key is forced to rrsync /opt/anvil-cira/osrs-cache,
#   OSRS_CACHE_MIRROR_KEY=/root/.ssh/osrs-cache-mirror      so "." is that folder; infra RUNBOOK-osrs-cache.md)
#   OSRS_CACHE_SWEEP_CMD=<command>     run after a new build, detached, with OSRS_CACHE_DIR, OSRS_CACHE_ID
#                                      (the new build), OSRS_CACHE_PREV_ID and SWEEP_OUT (a folder) set;
#                                      it should write a short $SWEEP_OUT/summary.txt, which is posted
#   OSRS_CACHE_UPDATE=0                switch the whole job off
set -u
BOX="${ANVIL_DIR:-/opt/anvil}"
ROOT="$BOX/osrs-cache"
LOG="$BOX/cron.log"
STATE="$BOX/.osrs-cache-update"
mkdir -p "$STATE"

conf() { grep -m1 "^$1=" "$BOX/deploy.env" 2>/dev/null | cut -d= -f2- || true; }
envv() { grep -m1 "^$2=" "$1" 2>/dev/null | cut -d= -f2- || true; }
say() { printf "%s job=osrs-cache %s\n" "$(date -u +%FT%TZ)" "$1" >> "$LOG"; }

[ "$(conf OSRS_CACHE_UPDATE)" = 0 ] && exit 0
# One run at a time (the job keeps its own lock in the root too).
exec 9>"$STATE/lock"
flock -n 9 || exit 0

WEBHOOK="$(envv "$BOX/site.env" ANVIL_OPS_WEBHOOK_URL)"
[ -n "$WEBHOOK" ] || WEBHOOK="$(conf DEPLOY_DISCORD_WEBHOOK)"
announce() {
  [ -n "$WEBHOOK" ] || return 0
  body="$(jq -n --arg c "$1" '{content:$c}')"
  curl -sS -m 15 -X POST -H 'Content-Type: application/json' --data "$body" "$WEBHOOK" >/dev/null 2>&1 || true
}
# A failure is posted at most once a day (the next run, two hours on, usually just works).
failed() {
  say "status=fail step=$1"
  stamp="$STATE/failed"
  if [ ! -e "$stamp" ] || [ -n "$(find "$stamp" -mmin +1440 2>/dev/null)" ]; then
    touch "$stamp"
    announce "⚠️ Game-cache update failed at **$1**; 3D replays keep using the builds they have. Details: $STATE/job.log (it tries again every two hours)."
  fi
  exit 1
}

# The image: the newest live site slot that carries the job (stable first; beta has it sooner).
IMAGE=""
for c in anvil-site-blue anvil-site-green anvil-site-beta-blue anvil-site-beta-green; do
  [ "$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null || true)" = true ] || continue
  img="$(docker inspect -f '{{.Config.Image}}' "$c" 2>/dev/null || true)"
  [ -n "$img" ] || continue
  if docker run --rm --entrypoint test "$img" -f /app/scripts/osrs-cache/update.mjs >/dev/null 2>&1; then IMAGE="$img"; break; fi
done
[ -n "$IMAGE" ] || { say "status=skip reason=no-image-with-job"; exit 0; }

# The job's settings go in a private env file, not on the command line (ps shows that).
ENVF="$(mktemp)"
chmod 600 "$ENVF"
trap 'rm -f "$ENVF"' EXIT
usage=""
for pair in "https://anvilosrs.com $BOX/site.env" "https://beta.anvilosrs.com $BOX/beta/site-beta.env"; do
  url="${pair%% *}"; f="${pair#* }"
  s="$(envv "$f" CRON_SECRET)"
  [ -n "$s" ] && usage="${usage:+$usage,}$url/api/cron/osrs-cache-usage $s"
done
{
  echo "OSRS_CACHE_DIR=/osrs-cache"
  echo "OSRS_CACHE_USAGE=$usage"
  keep="$(conf OSRS_CACHE_KEEP)"; [ -n "$keep" ] && echo "OSRS_CACHE_KEEP=$keep"
} > "$ENVF"

# Runs one step; prints its last line (the JSON summary), fails when the step failed.
job() {
  nice -n 10 docker run --rm --user 0:0 --cpus 2 --memory 2g --env-file "$ENVF" -v "$ROOT:/osrs-cache" "$IMAGE" \
    node scripts/osrs-cache/update.mjs "$1" > "$STATE/out" 2>>"$STATE/job.log"
  rc=$?
  tail -n 1 "$STATE/out"
  return $rc
}

MIRROR="$(conf OSRS_CACHE_MIRROR)"
MKEY="$(conf OSRS_CACHE_MIRROR_KEY)"
mirror() {
  [ -n "$MIRROR" ] || return 0
  # -H keeps the hard links between builds (a build costs its changed files there too); versions.json
  # goes only when asked (after the folders it lists), and removals land after the new list.
  rsync -aH --delete-after --exclude '.staging-*' --exclude '.trash-*' --exclude '.update.lock' --exclude '.download' $1 \
    -e "ssh -i ${MKEY:-/root/.ssh/osrs-cache-mirror} -o BatchMode=yes -o ConnectTimeout=10" "$ROOT/" "$MIRROR/"
}

mkdir -p "$ROOT"
: > "$STATE/job.log"
start=$(date +%s)
b="$(job build)" || failed build
built="$(printf '%s' "$b" | jq -r '[.built[]?.id] | join(",")' 2>/dev/null)" || failed build
if [ -n "$built" ]; then
  mirror "--exclude versions.json" || failed mirror
fi
p="$(job publish)" || failed publish
pruned="$(printf '%s' "$p" | jq -r '[.pruned[]?] | join(",")' 2>/dev/null || true)"
published="$(printf '%s' "$p" | jq -r '[.published[]?] | join(",")' 2>/dev/null || true)"
if [ -n "$published$pruned" ]; then
  mirror "" || failed mirror-list
fi
rm -f "$STATE/failed"
say "status=ok built=${built:-none} published=${published:-none} pruned=${pruned:-none} dur=$(( $(date +%s) - start ))s"

if [ -n "$built" ]; then
  msg="$(printf '%s' "$b" | jq -r '.built[] | "🧱 Game build \(.revision) (archive cache \(.id), captured \(.timestamp[0:16])Z) is ready for 3D replays: \(.changed) files changed (\((.addedBytes / 1e5 | floor) / 10) MB), the rest shared with \(.base // "nothing")."')"
  [ -n "$pruned" ] && msg="$msg
Removed builds no kept recording uses: $pruned."
  sweep="$(conf OSRS_CACHE_SWEEP_CMD)"
  latest="$(printf '%s' "$b" | jq -r '.built[-1].id')"
  prev="$(printf '%s' "$b" | jq -r '.built[-1].base // empty')"
  if [ -n "$sweep" ]; then
    msg="$msg
Sweeping it now; the summary follows when it's done."
    out="$STATE/sweeps/$latest"
    mkdir -p "$out"
    # Detached, so it never holds up the next run or keeps cron waiting; not under the lock.
    OSRS_CACHE_DIR="$ROOT" OSRS_CACHE_ID="$latest" OSRS_CACHE_PREV_ID="$prev" SWEEP_OUT="$out" SWEEP_CMD="$sweep" WEBHOOK="$WEBHOOK" \
      setsid sh -c '
        nice -n 15 sh -c "$SWEEP_CMD" > "$SWEEP_OUT/sweep.log" 2>&1; rc=$?
        if [ -s "$SWEEP_OUT/summary.txt" ]; then s="$(head -c 1700 "$SWEEP_OUT/summary.txt")"; else s="(no summary; exit $rc, log: $SWEEP_OUT/sweep.log)"; fi
        [ -n "$WEBHOOK" ] && curl -sS -m 15 -X POST -H "Content-Type: application/json" \
          --data "$(jq -n --arg c "🔎 Replay sweep of build cache $OSRS_CACHE_ID: $s" "{content:\$c}")" "$WEBHOOK" >/dev/null 2>&1
      ' 9>&- </dev/null >/dev/null 2>&1 &
  fi
  announce "$msg"
elif [ -n "$pruned" ]; then
  announce "🧹 Game cache: removed builds no kept recording uses: $pruned."
fi
exit 0
