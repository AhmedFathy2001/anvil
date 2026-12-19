/**
 * Scene replay vs the real client: renders our replay of a recorded session at each frame the
 * dev-only AnvilVerifyPlugin captured from the real client, compares them region by region, and
 * ranks what differs (report.mts).
 *
 *   npx tsx scripts/replay-compare/fetch.mts <session>          (chunks from the database, read only)
 *   nice -n 19 npx tsx scripts/replay-compare/run.mts <session> [--frames <capture folder>] [--stride N] [--pages 1|2] [--limit N] [--only <epochMs,..>]
 *
 * --frames   the capture folder (~/.runelite/anvil-verify/<start>); default: the newest one overlapping the session
 * --stride   compare every Nth capture (default: so about 300 are compared), plus every capture
 *            within 6 s of a kill, death or room change
 * --pages    headless pages rendering at once (default 1, at most 2)
 *
 * Writes out/<session>/: ours/<epochMs>.png, sbs/<epochMs>.jpg (real | ours | difference),
 * frames.json (per-frame scores), then results.json and report.html.
 *
 * Needs playwright-core (REPLAY_COMPARE_PLAYWRIGHT: its folder, else resolved from here) and a
 * Chromium (REPLAY_COMPARE_CHROMIUM, else playwright's own). Game files come from
 * REPLAY_COMPARE_CACHE_ORIGIN (default https://beta.anvilosrs.com), kept under out/.netcache, and so
 * do the info box images a tape names by hash (/api/replays/img/<hash>).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import sharp from "sharp";

import {
  assembleWindow,
  chunkSummary,
  sessionAreas,
  sessionMoments,
  WINDOW_LEAD_MS,
  type LooseReplay,
} from "@/lib/replaySessionRules";

import { clientFrames } from "@/lib/replay3d/gameView";

import { buildPage } from "./build.mts";
import {
  compareFrame,
  regionsOf,
  sideBySide,
  type Sidecar,
} from "./compare.mts";
import { OUT } from "./paths.mts";
import { writeReport } from "./report.mts";

// ── arguments ───────────────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const opt = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const sid = Number(argv[0]);
if (!Number.isSafeInteger(sid)) {
  console.error(
    "usage: run.mts <session> [--frames dir] [--stride N] [--pages 1|2] [--limit N] [--only ms,ms]",
  );
  process.exit(2);
}
const dir = path.join(OUT, String(sid));
const chunks: LooseReplay[] = JSON.parse(
  fs.readFileSync(path.join(dir, "chunks.json"), "utf8"),
);
const session: { startMs: number } = JSON.parse(
  fs.readFileSync(path.join(dir, "session.json"), "utf8"),
);
/** --probe <file>: a JS expression evaluated in the page after each still (window.__rcAt: scene, renderer, ms), its result logged. */
const probe = opt("--probe")
  ? fs.readFileSync(opt("--probe")!, "utf8")
  : null;
const PAGES = Math.min(2, Math.max(1, Number(opt("--pages") ?? 1)));

// ── the session's ticks ─────────────────────────────────────────────────────────────────────

type Frame = unknown[];
const ms = (f: Frame) => f[0] as number;
const cyc = (f: Frame) =>
  typeof f[6] === "number" &&
  Number.isSafeInteger(f[6]) &&
  (f[6] as number) >= 0
    ? (f[6] as number)
    : null;
const frames: Frame[] = [];
const chunkSpan: { from: number; to: number }[] = [];
for (const c of chunks) {
  const fs_ = Array.isArray(c.frames) ? (c.frames as Frame[]) : [];
  chunkSpan.push({
    from: fs_.length ? ms(fs_[0]) : Infinity,
    to: fs_.length ? ms(fs_[fs_.length - 1]) : -Infinity,
  });
  for (const f of fs_)
    if (!frames.length || ms(f) > ms(frames[frames.length - 1])) frames.push(f);
}
frames.sort((a, b) => ms(a) - ms(b));
if (!frames.length) throw new Error("session has no ticks");
const firstMs = ms(frames[0]);
const lastMs = ms(frames[frames.length - 1]);

/** Our own tile on a tick, for spotting teleports (the next raid room). */
const meTile = (f: Frame): [number, number] | null => {
  const me = (f[2] as unknown[][] | undefined)?.find(
    (a) => Array.isArray(a) && a[0] === "me",
  );
  // Fine units: 1/128 tile.
  return me && typeof me[2] === "number" && typeof me[3] === "number"
    ? [((me[2] as number) & 0x7fffffff) >> 7, (me[3] as number) >> 7]
    : null;
};
/** Where the stretch a window may cover breaks: a teleport (over 40 tiles in a tick), a plane change, or a game cycle jump. */
const breaks: number[] = [];
{
  let prevTile: [number, number] | null = null;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const t: [number, number] | null = meTile(b) ?? prevTile;
    const c0 = cyc(a);
    const c1 = cyc(b);
    const jump =
      prevTile && t
        ? Math.max(Math.abs(t[0] - prevTile[0]), Math.abs(t[1] - prevTile[1]))
        : 0;
    const cycleBreak = c0 == null || c1 == null || c1 <= c0 || c1 - c0 > 3000;
    if (jump > 40 || cycleBreak || ms(b) - ms(a) > 60_000) breaks.push(ms(b));
    prevTile = t ?? prevTile;
  }
}
const segmentStart = (t: number) =>
  breaks.reduce((s, b) => (b <= t ? b : s), firstMs);
const segmentEnd = (t: number) => breaks.find((b) => b > t) ?? Infinity;

/** The tick index at or before game cycle `c` (frames with cycles only), with the epoch the cycle falls at. */
function tickOfCycle(c: number): { i: number; epoch: number } | null {
  let lo = 0;
  let hi = frames.length - 1;
  let at = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const fc = cyc(frames[m]);
    if (fc == null) return null;
    if (fc <= c) {
      at = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (at < 0) return null;
  const a = frames[at];
  const b = frames[at + 1];
  const ca = cyc(a)!;
  const cb = b ? cyc(b) : null;
  const epoch =
    cb != null && cb > ca
      ? ms(a) + ((c - ca) / (cb - ca)) * (ms(b) - ms(a))
      : ms(a) + (c - ca) * 20;
  return { i: at, epoch };
}

/** Client-frame samples between ticks (ui.mv): camera and mouse, with the epoch they were seen at. */
interface MvSample {
  epoch: number;
  yaw: number;
  pitch: number;
  scale: number;
  camX: number;
  camY: number;
  camZ: number;
  mx: number;
  my: number;
}
const mv: MvSample[] = [];
// The tick's client frames, either tape format (flat version 2 or the older list of lists): the site's own reader.
const fine = frames.some((f) =>
  clientFrames((f[5] as { mv?: unknown } | null)?.mv).some(
    ({ s }) => s[0] > 2047 || s[1] > 511,
  ),
);
frames.forEach((f, i) => {
  const ui = f[5] as { mv?: unknown } | null;
  if (!ui || i === 0) return;
  for (const { s } of clientFrames(ui.mv))
    mv.push({
      epoch: ms(frames[i - 1]) + s[8],
      // In the client's 2048 a turn (fine recordings send 1/8 units).
      yaw: fine ? s[0] / 8 : s[0],
      pitch: fine ? s[1] / 8 : s[1],
      scale: s[2],
      camX: s[3],
      camY: s[4],
      camZ: s[5],
      mx: s[6],
      my: s[7],
    });
});
mv.sort((a, b) => a.epoch - b.epoch);
const mvNear = (epoch: number, within: number) =>
  mv.filter((s) => Math.abs(s.epoch - epoch) <= within);

// ── the captures ────────────────────────────────────────────────────────────────────────────

function captureDir(): string {
  const given = opt("--frames");
  if (given) return given;
  const root = path.join(os.homedir(), ".runelite", "anvil-verify");
  const dirs = fs
    .readdirSync(root)
    .filter((d) => /^\d+$/.test(d))
    .map(Number)
    .filter((d) => d <= lastMs)
    .sort((a, b) => b - a);
  if (!dirs.length) throw new Error("no capture folder");
  return path.join(root, String(dirs[0]));
}
const capDir = captureDir();
interface Capture {
  side: Sidecar;
  png: string;
  tick: { i: number; epoch: number } | null;
}
const caps: Capture[] = fs
  .readdirSync(capDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({
    side: JSON.parse(fs.readFileSync(path.join(capDir, f), "utf8")) as Sidecar,
    png: path.join(capDir, f.replace(/\.json$/, ".png")),
  }))
  .filter(
    (c) =>
      fs.existsSync(c.png) &&
      c.side.epochMs >= firstMs &&
      c.side.epochMs <= lastMs,
  )
  .sort((a, b) => a.side.epochMs - b.side.epochMs)
  .map((c) => ({ ...c, tick: tickOfCycle(c.side.gameCycle) }));
console.log(
  `${caps.length} captures in ${capDir} fall inside session ${sid} (${frames.length} ticks)`,
);

// Clock check: the epoch the session's ticks put each capture's game cycle at, against the capture's own.
const offsets = caps
  .filter((c) => c.tick && Math.abs(c.side.epochMs - c.tick.epoch) < 5000)
  .map((c) => c.side.epochMs - c.tick!.epoch);
const median = (a: number[]) =>
  a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
const clockOffset = median(offsets);
console.log(
  `clock: capture epoch minus tick epoch at the same game cycle, median ${clockOffset.toFixed(0)} ms over ${offsets.length} (${caps.length - offsets.length} captures without a matching cycle)`,
);

// ── which captures to compare ───────────────────────────────────────────────────────────────

const summaries = chunks.map((c) => chunkSummary(c, session.startMs));
const okSums = summaries.filter(
  (s): s is Exclude<typeof s, string> => typeof s !== "string",
);
const moments = sessionMoments(
  okSums.map((s) => s.moments),
  session.startMs,
).filter((m) => m.kind === "kill" || m.kind === "death");
const areas = sessionAreas(
  okSums.map((s) => s.moments),
  session.startMs,
);
const hot = [
  ...moments.map((m) => ({
    at: session.startMs + m.at,
    within: m.kind === "death" ? 6000 : 3000,
  })),
  ...[...areas.map((a) => session.startMs + a.at), ...breaks].map((at) => ({
    at,
    within: 6000,
  })),
];
const only = opt("--only")?.split(",").map(Number);
const stride = Number(
  opt("--stride") ?? Math.max(1, Math.ceil(caps.length / 300)),
);
let picked = caps.filter(
  (c, i) =>
    c.tick &&
    (only
      ? only.includes(c.side.epochMs)
      : i % stride === 0 ||
        hot.some((h) => Math.abs(h.at - c.side.epochMs) <= h.within)),
);
if (opt("--limit")) picked = picked.slice(0, Number(opt("--limit")));
console.log(
  `comparing ${picked.length} (every ${stride}th, plus around ${moments.length} kills/deaths and ${areas.length + breaks.length} room changes)`,
);

// ── windows: stretches of the session the page loads, each within one room ─────────────────

const WINDOW_MS = 4 * 60_000;
const LEAD_MS = 20_000;
interface Win {
  from: number;
  to: number;
  caps: Capture[];
}
const windows: Win[] = [];
for (const c of picked) {
  const t = c.side.epochMs;
  const w = windows[windows.length - 1];
  if (
    w &&
    t - w.from <= WINDOW_MS &&
    segmentStart(t) <= w.from &&
    t < segmentEnd(w.from)
  ) {
    w.caps.push(c);
    w.to = Math.max(w.to, t + 1500);
  } else
    windows.push({
      from: Math.max(segmentStart(t), t - LEAD_MS),
      to: Math.min(t + 1500, segmentEnd(t) - 1),
      caps: [c],
    });
}
// As the site's window read (/api/replays/sessions/:id/replay): with the minute before it as its lead (the plugin
// redraws' memory, never drawn), the chunks that reach it read too.
const replayOf = (w: Win) =>
  assembleWindow(
    chunks.filter(
      (_, i) =>
        chunkSpan[i].to >= w.from - WINDOW_LEAD_MS && chunkSpan[i].from <= w.to,
    ),
    w.from,
    w.to,
    -Infinity,
    false,
    WINDOW_LEAD_MS,
  );

// ── the server: the page, the windows, game files ───────────────────────────────────────────

const pageDir = await buildPage();
const ORIGIN =
  process.env.REPLAY_COMPARE_CACHE_ORIGIN ?? "https://beta.anvilosrs.com";
const netcache = path.join(OUT, ".netcache");
fs.mkdirSync(netcache, { recursive: true });
const agent = new https.Agent({ keepAlive: true, maxSockets: 8 });
const fetchCached = (
  url: string,
): Promise<{ status: number; type: string; body: Buffer }> => {
  const key = crypto.createHash("sha1").update(url).digest("hex");
  const f = path.join(netcache, key);
  if (fs.existsSync(f)) {
    const raw = fs.readFileSync(f);
    const nl = raw.indexOf(10);
    return Promise.resolve({
      status: 200,
      type: raw.subarray(0, nl).toString(),
      body: raw.subarray(nl + 1),
    });
  }
  return new Promise((resolve) => {
    const req = https.get(ORIGIN + url, { agent }, (r) => {
      const parts: Buffer[] = [];
      r.on("data", (d) => parts.push(d));
      r.on("end", () => {
        const body = Buffer.concat(parts);
        const type = String(
          r.headers["content-type"] ?? "application/octet-stream",
        );
        // versions.json moves with new builds: never kept.
        if (r.statusCode === 200 && !url.includes("versions"))
          fs.writeFileSync(f, Buffer.concat([Buffer.from(type + "\n"), body]));
        resolve({ status: r.statusCode ?? 502, type, body });
      });
    });
    req.on("error", () =>
      resolve({ status: 502, type: "text/plain", body: Buffer.alloc(0) }),
    );
  });
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url!, "http://x");
  const u = url.pathname;
  try {
    // Game files, and the info box and plugin sprite images v2 tapes name by hash (lib/reelTape
    // `{"$img": hash}`, public and immutable on the site): without them every info box draws empty.
    if (u.startsWith("/api/osrs-cache/") || /^\/api\/replays\/img\/[0-9a-f]{64}$/.test(u)) {
      const a = await fetchCached(req.url!);
      res.writeHead(a.status, { "Content-Type": a.type });
      res.end(a.body);
      return;
    }
    if (u === "/win") {
      const rep = replayOf({
        from: Number(url.searchParams.get("from")),
        to: Number(url.searchParams.get("to")),
        caps: [],
      });
      res.writeHead(rep ? 200 : 404, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(rep ? JSON.stringify({ ...rep, sound: "off" }) : "{}");
      return;
    }
    const f =
      u === "/" ? "index.html" : u === "/bundle.js" ? "bundle.js" : null;
    if (!f) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": f.endsWith(".js") ? "text/javascript" : "text/html",
    });
    fs.createReadStream(path.join(pageDir, f)).pipe(res);
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;

// ── rendering and comparing ─────────────────────────────────────────────────────────────────

const require = createRequire(import.meta.url);
/** What this uses of playwright-core (not a dependency of the site: point REPLAY_COMPARE_PLAYWRIGHT at one). */
interface Page {
  on(event: "pageerror", f: (e: Error) => void): void;
  goto(url: string): Promise<unknown>;
  waitForFunction(
    f: () => unknown,
    arg: null,
    o: { timeout: number },
  ): Promise<unknown>;
  evaluate<R, A>(f: ((a: A) => R | Promise<R>) | string, arg: A): Promise<R>;
  waitForTimeout(ms: number): Promise<void>;
  close(): Promise<void>;
  context(): {
    newCDPSession(p: Page): Promise<{ send(m: string, a?: object): Promise<unknown> }>;
  };
}
interface Browser {
  newPage(o: { viewport: { width: number; height: number } }): Promise<Page>;
  close(): Promise<void>;
}
const pw = require(
  process.env.REPLAY_COMPARE_PLAYWRIGHT ?? "playwright-core",
) as {
  chromium: {
    launch(o: { executablePath?: string; args: string[] }): Promise<Browser>;
  };
};
const browser = await pw.chromium.launch({
  executablePath: process.env.REPLAY_COMPARE_CHROMIUM || undefined,
  args: [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--renderer-process-limit=2",
  ],
});
for (const d of ["ours", "sbs"])
  fs.mkdirSync(path.join(dir, d), { recursive: true });
const framesFile = path.join(dir, "frames.json");
const results: Record<string, unknown>[] =
  fs.existsSync(framesFile) && !argv.includes("--fresh")
    ? JSON.parse(fs.readFileSync(framesFile, "utf8"))
    : [];
const done = new Set(results.map((r) => r.epochMs as number));

/** The scene ms of a capture in a window's replay: by game cycle (the timeline's own clock) when every tick has one. */
function sceneMsOf(rep: LooseReplay, c: Capture): number | null {
  const fs_ = rep.frames as Frame[];
  const cs = fs_.map(cyc);
  const byCycle = cs.every(
    (x, i) =>
      x != null && (i === 0 || (x > cs[i - 1]! && x - cs[i - 1]! <= 3000)),
  );
  if (byCycle) return (c.side.gameCycle - cs[0]!) * 20;
  const e = c.side.epochMs - clockOffset;
  let i = 0;
  while (i + 1 < fs_.length && ms(fs_[i + 1]) <= e) i++;
  return i * 600 + Math.min(600, Math.max(0, e - ms(fs_[i])));
}

/** The cursor's box (ours draws it, the real frame has none): every recorded mouse spot within 120 ms. */
function cursorMask(c: Capture, W: number, H: number): Uint8Array {
  const m = new Uint8Array(W * H);
  const e = c.side.epochMs - clockOffset;
  for (const s of mvNear(e, 120)) {
    if (s.mx < 0 || s.my < 0) continue;
    for (let y = Math.max(0, s.my - 4); y < Math.min(H, s.my + 34); y++)
      for (let x = Math.max(0, s.mx - 4); x < Math.min(W, s.mx + 26); x++)
        m[y * W + x] = 1;
  }
  return m;
}

/** The recorded camera nearest the capture against the one the client drew it with. */
function cameraCheck(c: Capture) {
  const e = c.side.epochMs - clockOffset;
  let best: MvSample | null = null;
  for (const s of mvNear(e, 400))
    if (!best || Math.abs(s.epoch - e) < Math.abs(best.epoch - e)) best = s;
  if (!best) return null;
  const cam = c.side.camera;
  // The sidecar has the client's own angles: fine (16384 a turn) on newer clients.
  const k = cam.yaw > 2047 || cam.pitch > 511 ? 8 : 1;
  let dyaw = (((best.yaw - cam.yaw / k) % 2048) + 2048) % 2048;
  if (dyaw > 1024) dyaw -= 2048;
  return {
    dtMs: Math.round(best.epoch - e),
    dYaw: (dyaw / 2048) * 360,
    dPitch: best.pitch - cam.pitch / k,
    dScale: best.scale - cam.scale,
    dPosTiles:
      cam.worldX != null && cam.worldY != null
        ? Math.hypot(best.camX - cam.worldX, best.camY - cam.worldY) / 128
        : null,
    dZ: best.camZ - cam.z,
  };
}

async function compareOne(
  c: Capture,
  oursPng: Buffer,
  sceneMs: number,
  win: number,
) {
  const [W, H] = c.side.canvas;
  const real = await sharp(c.png)
    .resize(W, H, { kernel: "lanczos3", fit: "fill" })
    .removeAlpha()
    .ensureAlpha()
    .raw()
    .toBuffer();
  const ours = await sharp(oursPng)
    .resize(W, H, { kernel: "lanczos3", fit: "fill" })
    .removeAlpha()
    .ensureAlpha()
    .raw()
    .toBuffer();
  const regions = regionsOf(c.side);
  const mask = cursorMask(c, W, H);
  const { score, delta } = compareFrame(real, ours, W, H, regions, mask);
  const name = String(c.side.epochMs);
  await sideBySide(
    real,
    ours,
    delta,
    mask,
    W,
    H,
    regions,
    path.join(dir, "sbs", name + ".jpg"),
    `${name}  scene ${(sceneMs / 1000).toFixed(2)} s  session ${((c.side.epochMs - session.startMs) / 1000).toFixed(1)} s`,
  );
  return {
    epochMs: c.side.epochMs,
    sessionS: (c.side.epochMs - session.startMs) / 1000,
    gameCycle: c.side.gameCycle,
    window: win,
    sceneMs,
    real: c.png,
    ours: `ours/${name}.png`,
    sbs: `sbs/${name}.jpg`,
    boxes: regions
      .filter((r) => r.rect)
      .map((r) => ({ name: r.name, ...r.rect })),
    camera: cameraCheck(c),
    ...score,
  };
}

const pending = windows
  .map((w, i) => ({ w, i }))
  .filter(({ w }) => w.caps.some((c) => !done.has(c.side.epochMs)));
console.log(
  `${windows.length} windows, ${pending.length} to render; ${done.size} frames already done`,
);
let saved = Date.now();
const save = () => fs.writeFileSync(framesFile, JSON.stringify(results));

async function worker(k: number) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 640 },
  });
  const cdp = await page.context().newCDPSession(page);
  const heapMb = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const h = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number };
    return Math.round(h.usedSize / 1048576);
  };
  page.on("pageerror", (e) =>
    console.log(`[page ${k}] error`, e.message.slice(0, 200)),
  );
  await page.goto(`http://127.0.0.1:${port}/`);
  if (probe)
    await page.evaluate("window.__rcKeep = true", null);
  await page.waitForFunction(
    () => (window as unknown as { __rc?: unknown }).__rc,
    null,
    { timeout: 60_000 },
  );
  for (;;) {
    const job = pending.shift();
    if (!job) break;
    const { w, i } = job;
    const rep = replayOf(w);
    if (!rep) continue;
    const [W, H] = w.caps[0].side.canvas;
    const t0 = Date.now();
    const loaded = await page.evaluate(
      ([u, W, H]) =>
        (
          window as unknown as {
            __rc: {
              load: (u: string, w: number, h: number) => Promise<unknown>;
            };
          }
        ).__rc.load(u as string, W as number, H as number),
      [`/win?from=${w.from}&to=${w.to}`, W, H] as const,
    );
    // One still to warm the renderer (textures, shaders), then a breath.
    const firstMs = sceneMsOf(rep, w.caps[0]) ?? 0;
    await page.evaluate(
      ([W, H, m]) =>
        (
          window as unknown as {
            __rc: {
              still: (w: number, h: number, m: number) => Promise<string>;
            };
          }
        ).__rc.still(W, H, m),
      [W, H, firstMs],
    );
    await page.waitForTimeout(1500);
    console.log(
      `[page ${k}] window ${i + 1}/${windows.length} (${w.caps.length} frames, ${((w.to - w.from) / 1000).toFixed(0)} s) loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
      JSON.stringify(loaded),
      // The page's JS heap (exact, over the devtools protocol), to see a page wear out over many windows.
      `heap ${await heapMb()} MB`,
    );
    for (const c of w.caps) {
      if (done.has(c.side.epochMs)) continue;
      const sceneMs = sceneMsOf(rep, c);
      if (sceneMs == null || sceneMs < 0) continue;
      // --hires: drawn at the capture's own pixel size (the client draws its scene at the screen's
      // pixels, then the capture is scaled to the canvas), so both go through the same downscale.
      const [cw, ch] = argv.includes("--hires") ? c.side.image : c.side.canvas;
      const url = await page.evaluate(
        ([W, H, m]) =>
          (
            window as unknown as {
              __rc: {
                still: (
                  w: number,
                  h: number,
                  m: number,
                ) => Promise<string | null>;
              };
            }
          ).__rc.still(W, H, m),
        [cw, ch, sceneMs],
      );
      if (!url) continue;
      if (probe)
        console.log(
          `[probe ${c.side.epochMs}]`,
          JSON.stringify(await page.evaluate(probe, null)),
        );
      const png = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
      fs.writeFileSync(path.join(dir, "ours", `${c.side.epochMs}.png`), png);
      results.push(await compareOne(c, png, sceneMs, i));
      done.add(c.side.epochMs);
      if (Date.now() - saved > 20_000) {
        save();
        saved = Date.now();
      }
    }
    save();
  }
  await page.close();
}

try {
  await Promise.all(Array.from({ length: PAGES }, (_, k) => worker(k)));
} finally {
  save();
  await browser.close();
  server.close();
}
results.sort((a, b) => (a.epochMs as number) - (b.epochMs as number));
save();
writeReport(
  dir,
  {
    session: sid,
    captureDir: capDir,
    clockOffsetMs: clockOffset,
    clockSamples: offsets.length,
    captures: caps.length,
    compared: results.length,
    stride,
    moments: moments.length,
    areas: areas.length,
  },
  results,
);
console.log(`report: ${path.join(dir, "report.html")}`);
