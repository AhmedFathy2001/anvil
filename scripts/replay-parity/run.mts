/**
 * Runs the whole parity corpus (corpus.mts) against a site checkout and writes a scored report.
 *
 *   npx tsx scripts/replay-parity/run.mts [--site <checkout>] [--label beta] [--out DIR]
 *        [--workers 2] [--max-frames N] [--cases <substr,substr>] [--corpus DIR]
 *   npx tsx scripts/replay-parity/run.mts --report <runDir>        (rewrite a run's report only)
 *
 * Each case (one tape with the captures it covers) is drawn by the checkout's own
 * scripts/replay-compare/run.mts (its renderer, headless, one page) at the corpus frames only, then
 * scored here by this checkout's scorer (score.mts), so runs of different checkouts compare fairly.
 * --workers: cases drawn at once (each one headless Chromium), at most 4. Everything runs at nice 19.
 *
 * Writes <runDir>/results.json (per frame and region), report.html and summary.md, under
 * <corpus>/runs/<label>-<time> unless --out is given. Compare two runs with compare.mts.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { argOf, CORPUS_DEFAULT, HERE, SETTINGS_FILE, withSettings, type Manifest } from "./common.mts";
import { writeReport } from "./report.mts";
import { mouseSpots, scoreFrame, type FrameResult } from "./score.mts";

const argv = process.argv.slice(2);
const CORPUS = path.resolve(argOf(argv, "--corpus") ?? CORPUS_DEFAULT);

if (argOf(argv, "--report")) {
  const dir = path.resolve(argOf(argv, "--report")!);
  await writeReport(dir, CORPUS);
  process.exit(0);
}

const SITE = path.resolve(argOf(argv, "--site") ?? path.resolve(HERE, "../.."));
const LABEL = argOf(argv, "--label") ?? path.basename(SITE);
const WORKERS = Math.min(4, Math.max(1, Number(argOf(argv, "--workers") ?? 2)));
const MAX_FRAMES = Number(argOf(argv, "--max-frames") ?? Infinity);
const ONLY = argOf(argv, "--cases")?.split(",").filter(Boolean);
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUTDIR = path.resolve(argOf(argv, "--out") ?? path.join(CORPUS, "runs", `${LABEL}-${stamp}`));
const CASE_TIMEOUT_MS = Number(argOf(argv, "--case-timeout") ?? 30 * 60_000);

if (!fs.existsSync(path.join(SITE, "scripts/replay-compare/run.mts"))) {
  console.error(`${SITE} has no scripts/replay-compare/run.mts`);
  process.exit(2);
}
const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(CORPUS, "manifest.json"), "utf8"));
const settingsFile = path.join(CORPUS, SETTINGS_FILE);
const settings: Record<string, unknown> = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, "utf8")) : {};
const cases = manifest.cases.filter((c) => !ONLY || ONLY.some((o) => c.id.includes(o)));
fs.mkdirSync(path.join(OUTDIR, "cases"), { recursive: true });

const sha = await new Promise<string>((resolve) => {
  const p = spawn("git", ["-C", SITE, "rev-parse", "--short", "HEAD"]);
  let s = "";
  p.stdout.on("data", (d) => (s += d));
  p.on("close", () => resolve(s.trim() || "unknown"));
});
const env = {
  ...process.env,
  REPLAY_COMPARE_PLAYWRIGHT: process.env.REPLAY_COMPARE_PLAYWRIGHT ?? path.resolve(HERE, "../../../replay-verify/node_modules/playwright-core"),
  REPLAY_COMPARE_CHROMIUM:
    process.env.REPLAY_COMPARE_CHROMIUM ?? path.join(os.homedir(), ".cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell"),
};
console.log(`site ${SITE} (${sha}), ${cases.length} cases, ${WORKERS} at once -> ${OUTDIR}`);

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_.-]+/g, "_");
const results: FrameResult[] = [];
const failures: { case: string; error: string }[] = [];

async function runCase(c: Manifest["cases"][number]) {
  const caseOut = path.join(OUTDIR, "cases", safe(c.id));
  const sdir = path.join(caseOut, String(c.tapeNum));
  fs.mkdirSync(sdir, { recursive: true });
  const tapeDir = path.join(CORPUS, "tapes", c.tape);
  const tape = JSON.parse(fs.readFileSync(path.join(tapeDir, "chunks.json"), "utf8")) as { frames?: unknown }[];
  // The settings the tape names by hash put in, as the site's player does (else every plugin setting is its default).
  const resolved = withSettings(tape, settings);
  for (const f of ["chunks.json", "session.json"]) {
    const to = path.join(sdir, f);
    if (f === "chunks.json" && resolved) {
      // Never through a link left by an older run (it would write into the corpus's own tape).
      fs.rmSync(to, { force: true });
      fs.writeFileSync(to, JSON.stringify(resolved));
    }
    else if (!fs.existsSync(to)) fs.symlinkSync(path.join(tapeDir, f), to);
  }
  const nc = path.join(caseOut, ".netcache");
  if (!fs.existsSync(nc)) fs.symlinkSync(path.join(CORPUS, ".netcache"), nc);
  const frames = c.frames.slice(0, MAX_FRAMES);
  const capDir = path.join(CORPUS, "captures", c.captureDir);
  const log = fs.createWriteStream(path.join(caseOut, "log.txt"));
  const t0 = Date.now();
  const code = await new Promise<number | string>((resolve) => {
    const p = spawn(
      "nice",
      ["-n", "19", "npx", "tsx", "scripts/replay-compare/run.mts", String(c.tapeNum), "--frames", capDir, "--only", frames.map((f) => f.epochMs).join(","), "--pages", "1", "--fresh"],
      { cwd: SITE, env: { ...env, REPLAY_COMPARE_OUT: caseOut }, stdio: ["ignore", "pipe", "pipe"] },
    );
    p.stdout.pipe(log, { end: false });
    p.stderr.pipe(log, { end: false });
    const kill = setTimeout(() => {
      p.kill("SIGTERM");
      resolve("timeout");
    }, CASE_TIMEOUT_MS);
    p.on("close", (k) => {
      clearTimeout(kill);
      resolve(k ?? -1);
    });
  });
  log.end();
  const drawn: { epochMs: number; sceneMs: number }[] = fs.existsSync(path.join(sdir, "frames.json")) ? JSON.parse(fs.readFileSync(path.join(sdir, "frames.json"), "utf8")) : [];
  if (code !== 0) failures.push({ case: c.id, error: `renderer exited ${code} (${drawn.length} frames drawn), see ${path.join(caseOut, "log.txt")}` });
  const spots = mouseSpots(tape as Parameters<typeof mouseSpots>[0]);
  const byEpoch = new Map(drawn.map((d) => [d.epochMs, d]));
  let n = 0;
  for (const f of frames) {
    const d = byEpoch.get(f.epochMs);
    const ours = path.join(sdir, "ours", `${f.epochMs}.png`);
    if (!d || !fs.existsSync(ours)) continue;
    const s = await scoreFrame(path.join(capDir, `${f.epochMs}.png`), path.join(capDir, `${f.epochMs}.json`), ours, spots);
    results.push({ case: c.id, kind: c.kind, tape: c.tape, area: f.area, epochMs: f.epochMs, sceneMs: d.sceneMs, ...s });
    n++;
  }
  // The renderer's own side-by-sides are large: the report makes its own for the worst frames.
  fs.rmSync(path.join(sdir, "sbs"), { recursive: true, force: true });
  console.log(`  ${c.id}: ${n}/${frames.length} frames scored in ${((Date.now() - t0) / 1000).toFixed(0)} s${code !== 0 ? ` (exit ${code})` : ""}`);
}

const queue = [...cases];
await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) await runCase(c);
  }),
);
results.sort((a, b) => a.case.localeCompare(b.case) || a.epochMs - b.epochMs);
fs.writeFileSync(
  path.join(OUTDIR, "results.json"),
  JSON.stringify({ meta: { label: LABEL, site: SITE, sha, at: new Date().toISOString(), corpus: CORPUS, manifestBuiltAt: manifest.builtAt, cases: cases.length, failures }, frames: results }),
);
await writeReport(OUTDIR, CORPUS);
console.log(`${results.length} frames scored; report: ${path.join(OUTDIR, "report.html")}`);
if (failures.length) console.log(`failures:\n  ${failures.map((f) => `${f.case}: ${f.error}`).join("\n  ")}`);
