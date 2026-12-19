# replay-parity

A scored parity test set for the replay/live renderer: real client frames (captured by the dev Reel
client's verify capture, `~/.runelite/anvil-verify/<start>/`) against what the site draws from the
tape at the same tick, scored per screen part, for the whole corpus in one command.

The corpus (captures, tapes, runs) lives outside git, by default `../replay-parity-corpus` beside the
checkouts (`REPLAY_PARITY_CORPUS` or `--corpus` to move it).

## Build the corpus

    npx tsx scripts/replay-parity/corpus.mts [--per-case 24] [--ring FILE|DIR ...] [--no-fetch]

- Pairs every capture session with the tapes that cover it: beta's recorded sessions (read only:
  `SELECT`s over ssh, private-bucket chunks by a signed GET inside the beta site container), live
  ring dumps (`replay_stream_batches` dumps, `[{seq, key, frames, looks}]`, cut at key batches as a
  joining viewer sees them) and saved fixtures (`../replay-fixtures/<name>/NNNN.gz`).
- Keeps at most `--per-case` captures per tape and capture session, spread over the map regions
  visited (at least 2 each), hard linked into `captures/`.
- Keeps the RuneLite settings the session tapes name by hash (`{"$rl": hash}`) in `settings.json`
  (read only, from `replay_settings`); `run.mts` puts them into each case's tape as the site's player
  does. Without them every plugin setting is its default (info box wrap, fonts, overlay places).
- Writes `manifest.json` (cases, frames, area per frame, tapes with no captures, captures with no
  tape) and `regions.jpg`, one capture per map region. Name areas by hand in `labels.json`
  (`"<region>"`, `"<region>:<plane>"` or `"<tape>@<epochMs>"` keys); rerun with `--no-fetch` to apply.

## Run it

    REPLAY_COMPARE_PLAYWRIGHT=.../replay-verify/node_modules/playwright-core \
    REPLAY_COMPARE_CHROMIUM=~/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell \
    npx tsx scripts/replay-parity/run.mts --site <checkout> --label <name> [--workers 2] [--max-frames N] [--cases s33,ring-]

(Both env vars default to those paths.) The info box images a tape names by hash (`/api/replays/img/<hash>`)
come from the cache origin like the game files, kept in `.netcache`; each still waits for them to load
and draws again. Each case is drawn by the checkout's own
`scripts/replay-compare/run.mts` (headless, one page, nice 19), then scored here, so runs of different
checkouts are scored by the same code. `--workers` is cases at once, at most 4. A full run of the
current corpus (368 frames) takes about half an hour at 2 workers.

Output in `<corpus>/runs/<label>-<time>/`:

- `results.json`: per frame, SSIM / mismatch per region and per screen part (scene, chatbox, side
  panel, minimap + orbs, overlays = info boxes + XP drops, top-left = mouseover text + plugin panels);
- `report.html`: area x part table, worst-first list, side-by-side thumbnails (real | ours | difference)
  of the worst frames; `summary.md` the same as text.

Gap = 1 - SSIM + mismatch share, 0 is identical.

## Compare two checkouts

    npx tsx scripts/replay-parity/run.mts --site ../Anvil.Site --label beta
    npx tsx scripts/replay-parity/run.mts --site ../Anvil.Site-mybranch --label mybranch
    npx tsx scripts/replay-parity/compare.mts <corpus>/runs/beta-... <corpus>/runs/mybranch-...

Flags each area x part whose mean gap rose past the noise threshold, and single frames past the frame
threshold; writes `compare.md` / `compare.json` and exits 1 if anything got worse. The thresholds come
from two runs of one checkout:

    npx tsx scripts/replay-parity/compare.mts --calibrate <runA> <runB>     (writes <corpus>/noise.json)

## Plugin warm-up (no drawing)

    npx tsx scripts/replay-parity/warmup.mts [--leads 0,30,60,120] [--tapes s33,ring-]

How much of the plugin redraws' memory (each hub plugin's timeline, Opponent Information's box) a window's lead
(lib/replaySessionRules assembleWindow `leadMs`) brings back at its first ticks, against 10 minutes of history, per
lead length, with the lead's size and the time its timelines take. Windows start at every room change and every 90 s.
