/**
 * Frame times of the live watch page on a slow machine: the real client half of /live/<key> (entry.tsx)
 * in headless Chromium, fed a recorded stream's batches as the live feed and push socket hand them,
 * at a CPU throttle, measured over a stretch of play.
 *
 *   nice -n 19 npx tsx scripts/live-perf/run.mts --tape <batches.json> --from <seq> [--seconds 25] [--warm 12]
 *     [--throttle 1|4|6] [--dpr 1] [--size 1280x720] [--gpu] [--profile out.cpuprofile] [--json out.json]
 *
 * --tape     the stream's batches, decoded: [{seq, key, frames, looks}] in seq order
 * --from     the batch the stream is joined at (its picture is ~8 s after it)
 * --throttle CDP CPU throttling (the page's main thread; a weak laptop is about 4-6x)
 * --gpu      the machine's GPU; otherwise SwiftShader (software GL: a weak integrated GPU's stand-in)
 * --profile  a CPU profile of the measured stretch, and its top functions by self time printed
 * --quality  the viewer's picture choice: auto (the default), full or plain
 * --cores    the cores the page is told it has (navigator.hardwareConcurrency): 4 starts Auto at Light, as on a weak laptop
 * --shots    a folder: a screenshot of the page every --shot-every ms (default 1000) over the measured stretch,
 *            named by the picture's game time (a scene change's first frames, checked by eye)
 * --lead     seconds of ticks before the join handed with it as its lead (the plugin redraws' warm-up, lib/replaySessionRules
 *            assembleWindow `leadMs`; the site's LIVE_LEAD_MS); default 0, as before leads
 * --budget   fail (exit 1) when the drawn frames' p95 is over this many ms: a regression check, e.g.
 *            --throttle 4 --budget 70 on the Royal Titans tape (beta at 97b11b1: p95 about 117 ms there, this branch 67)
 *
 * Game files come from REPLAY_COMPARE_CACHE_ORIGIN (default https://127.0.0.1:8443, scripts/replay-compare's
 * local cache server). Needs playwright-core (REPLAY_COMPARE_PLAYWRIGHT) and a Chromium (REPLAY_COMPARE_CHROMIUM).
 * Prints median, p95 and p99 frame times, frames over 50 ms, long tasks, and the picture's jumps and uneven frames
 * (drawn frames that held it still or moved it on by much more than their time: lib/liveBuffer frameMotion).
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire, SourceMap } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import { Deflate } from "fflate";
import { WebSocketServer } from "ws";

import { encodeLiveBatch } from "@/lib/push/liveWire";
import { assembleWindow, type LooseReplay } from "@/lib/replaySessionRules";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The site whose page is measured (LIVE_PERF_ROOT: another checkout, measured with this harness). */
const ROOT = process.env.LIVE_PERF_ROOT ? path.resolve(process.env.LIVE_PERF_ROOT) : path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
const opt = (k: string, d?: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const tapeFile = opt("--tape");
if (!tapeFile) {
  console.error("usage: run.mts --tape <batches.json> --from <seq> [...]");
  process.exit(2);
}
type Batch = { seq: number; key: boolean; frames: unknown[][]; looks?: Record<string, unknown> };
const tape: Batch[] = (JSON.parse(fs.readFileSync(tapeFile, "utf8")) as Batch[]).filter((b) => b.frames?.length);
const fromSeq = Number(opt("--from", String(tape[0].seq)));
const SECONDS = Number(opt("--seconds", "25"));
const WARM = Number(opt("--warm", "12"));
const THROTTLE = Number(opt("--throttle", "1"));
const DPR = Number(opt("--dpr", "1"));
const [W, H] = (opt("--size", "1280x720") ?? "1280x720").split("x").map(Number);
const GPU = argv.includes("--gpu");
const PROFILE = opt("--profile");
const JSON_OUT = opt("--json");
const SHOTS = opt("--shots");
const SHOT_EVERY = Number(opt("--shot-every", "1000"));
const BUDGET = opt("--budget") ? Number(opt("--budget")) : null;
const LEAD_MS = Number(opt("--lead", "0")) * 1000;
/** The join answer's JSON size (bytes), and when the page asked for it. */
let joinBytes = 0;
/** The viewer's picture choice (auto, full or plain: what this browser keeps) and the cores the page says it has (Auto starts at Light on 4 or fewer). */
const QUALITY = opt("--quality");
const CORES = opt("--cores") ? Number(opt("--cores")) : null;
const ORIGIN = process.env.REPLAY_COMPARE_CACHE_ORIGIN ?? "https://127.0.0.1:8443";
process.env.NODE_TLS_REJECT_UNAUTHORIZED ??= "0";

const msOf = (f: unknown[]) => f[0] as number;
const first = (b: Batch) => msOf(b.frames[0]);
const lastOf = (b: Batch) => msOf(b.frames[b.frames.length - 1]);
const start = tape.find((b) => b.seq >= fromSeq) ?? tape[0];
/** The stream's delayed edge (tape ms): joined 10 s after `--from`, then real time. */
let clockAt = 0;
const gate = () => first(start) + 10_000 + (clockAt ? Date.now() - clockAt : 0);

// ── the page ────────────────────────────────────────────────────────────────────────────────

const OUT = path.join(process.env.TMPDIR ?? "/tmp", "live-perf-page");
fs.mkdirSync(OUT, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(HERE, "entry.tsx")],
  bundle: true,
  outfile: path.join(OUT, "bundle.js"),
  format: "esm",
  jsx: "automatic",
  sourcemap: "external",
  banner: { js: "globalThis.process ??= { env: {} };" },
  define: { "process.env.NODE_ENV": '"production"' },
  nodePaths: [path.join(ROOT, "node_modules")],
  logLevel: "warning",
  plugins: [
    {
      name: "site",
      setup(b) {
        b.onResolve({ filter: /^next\/(link|image)$/ }, () => ({ path: path.join(HERE, "link.tsx") }));
        b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(ROOT, "scripts/replay-compare/nav.ts") }));
        // One React: the measured site's (the entry sits in this checkout, which may not be it).
        b.onResolve({ filter: /^react(-dom)?(\/|$)/ }, (a) =>
          a.resolveDir.startsWith(ROOT) ? undefined : b.resolve(a.path, { resolveDir: ROOT, kind: a.kind }),
        );
        b.onResolve({ filter: /^@\// }, (a) => b.resolve("./" + a.path.slice(2), { resolveDir: path.join(ROOT, "src"), kind: a.kind }));
      },
    },
  ],
});
const css = process.env.LIVE_PERF_CSS && fs.existsSync(process.env.LIVE_PERF_CSS) ? fs.readFileSync(process.env.LIVE_PERF_CSS) : Buffer.alloc(0);
const html = `<!doctype html><html class="dark"><head><meta charset="utf-8"><title>live-perf</title><link rel="stylesheet" href="/site.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`;

// ── the stand-in server: page, game files, the live feed and push socket ──────────────────────

const KEY = "perfperfperfperfperf00";
const agent = new https.Agent({ keepAlive: true, maxSockets: 8 });
const files = new Map<string, { status: number; type: string; body: Buffer }>();
const upstream = (url: string): Promise<{ status: number; type: string; body: Buffer }> => {
  const hit = files.get(url);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve) => {
    https
      .get(ORIGIN + url, { agent }, (r) => {
        const parts: Buffer[] = [];
        r.on("data", (d) => parts.push(d));
        r.on("end", () => {
          const a = { status: r.statusCode ?? 502, type: String(r.headers["content-type"] ?? "application/octet-stream"), body: Buffer.concat(parts) };
          if (a.status === 200) files.set(url, a);
          resolve(a);
        });
      })
      .on("error", () => resolve({ status: 502, type: "text/plain", body: Buffer.alloc(0) }));
  });
};

type Cursor = { seq: number; after: number };
function feed(cursor: Cursor | null) {
  const g = gate();
  const base = { edgeMs: g, firstMs: first(tape[0]), live: true, over: false, delayMs: 0, viewers: 1, now: Date.now() };
  if (!cursor) {
    // The join: from the key batch before (gate - 8 s) to the gate, as one replay.
    const back = g - 8_000;
    // With a lead: read from the key batch before its start too (lib/liveStreamRules leadFromSeq).
    let k = tape.findIndex((b) => first(b) > back - LEAD_MS);
    if (k < 0) k = tape.length - 1;
    while (k > 0 && !tape[k].key) k--;
    const rows = tape.filter((b, i) => i >= k && first(b) <= g);
    const join = LEAD_MS > 0 ? assembleWindow(rows as unknown as LooseReplay[], back, g, -Infinity, false, LEAD_MS) : assembleWindow(rows as unknown as LooseReplay[], back, g);
    joinBytes = JSON.stringify(join).length;
    const lastMs = join ? msOf(join.frames[join.frames.length - 1] as unknown[]) : null;
    let seq = rows[0]?.seq ?? 0;
    for (const r of rows) if (lastMs != null && first(r) <= lastMs) seq = Math.max(seq, r.seq);
    return { ...base, cursor: lastMs != null ? { seq, after: lastMs } : null, join };
  }
  const batches: { seq: number; key: boolean; gap: boolean; frames: unknown[][]; looks?: Record<string, unknown> }[] = [];
  let at = cursor;
  for (const b of tape) {
    if (b.seq < cursor.seq || first(b) > g) continue;
    const frames = b.frames.filter((f) => msOf(f) > at.after && msOf(f) <= g);
    if (!frames.length) continue;
    batches.push({ seq: b.seq, key: b.key, gap: false, frames, ...(b.looks ? { looks: b.looks } : {}) });
    at = { seq: b.seq, after: msOf(frames[frames.length - 1]) };
  }
  return { ...base, cursor: at, batches };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url!, "http://x");
  const u = url.pathname;
  const json = (o: unknown, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(o));
  };
  try {
    if (u.startsWith("/api/osrs-cache/") || u.startsWith("/api/replays/img/")) {
      const a = await upstream(req.url!);
      res.writeHead(a.status, { "Content-Type": a.type });
      res.end(a.body);
      return;
    }
    if (u === "/state") {
      clockAt ||= Date.now();
      return json({ key: KEY, rsn: "Perf", visibility: "public", delayMs: 0, startedAt: new Date().toISOString(), firstMs: first(tape[0]), edgeMs: gate(), live: true, over: false, viewers: 1, sessionId: null, lowLatency: false, now: Date.now() });
    }
    if (u === `/api/live/${KEY}/feed`) {
      const seq = url.searchParams.get("seq");
      return json(feed(seq ? { seq: Number(seq), after: Number(url.searchParams.get("after")) } : null));
    }
    if (u === `/api/live/${KEY}/push`) return json({ url: `ws://127.0.0.1:${port}/ws`, ticket: "t" });
    if (u === `/api/live/${KEY}/chat`) return json({ lines: [], slow: 0, followersOnly: false, open: true });
    if (process.env.LIVE_PERF_DEBUG) console.log("req", req.url);
    if (u.startsWith("/api/")) return json({ error: "not here" }, 404);
    if (u === "/bundle.js" || u === "/bundle.js.map") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      fs.createReadStream(path.join(OUT, u.slice(1))).pipe(res);
      return;
    }
    if (u === "/site.css") {
      res.writeHead(200, { "Content-Type": "text/css" });
      res.end(css);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(html);
  } catch (e) {
    res.writeHead(500);
    res.end(String(e));
  }
});
// The push socket: each batch as it passes the gate, deflated on one compressor (afresh at a key batch).
const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ t: "hello" }));
  let next = tape.findIndex((b) => lastOf(b) > gate());
  let deflate: Deflate | null = null;
  let out: Uint8Array[] = [];
  const t = setInterval(() => {
    while (next >= 0 && next < tape.length && lastOf(tape[next]) <= gate()) {
      const b = tape[next++];
      const reset = !deflate || b.key;
      out = [];
      if (reset) deflate = new Deflate({ level: 6 }, (c) => out.push(c));
      deflate!.push(new TextEncoder().encode(JSON.stringify({ v: 1, frames: b.frames, looks: b.looks })));
      (deflate as unknown as { flush(sync: boolean): void }).flush(true);
      const body = Buffer.concat(out);
      ws.send(encodeLiveBatch({ seq: b.seq, key: b.key, gap: false, reset, end: false }, body));
    }
  }, 40);
  ws.on("close", () => clearInterval(t));
});
const port: number = await new Promise((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));

// ── the browser ─────────────────────────────────────────────────────────────────────────────

type CDP = { send(m: string, p?: unknown): Promise<unknown> };
type Page = {
  goto(u: string): Promise<unknown>;
  evaluate<T>(f: string | (() => T)): Promise<T>;
  waitForFunction(f: string, a?: unknown, o?: { timeout: number; polling?: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  on(e: string, f: (x: { text(): string; type(): string }) => void): void;
  context(): { newCDPSession(p: Page): Promise<CDP> };
  addInitScript(f: string): Promise<void>;
};
const pw = createRequire(import.meta.url)(process.env.REPLAY_COMPARE_PLAYWRIGHT ?? "playwright-core") as {
  chromium: { launch(o: unknown): Promise<{ newPage(o: unknown): Promise<Page>; close(): Promise<void> }> };
};
const browser = await pw.chromium.launch({
  executablePath: process.env.REPLAY_COMPARE_CHROMIUM || undefined,
  args: GPU
    ? ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=vulkan", "--enable-features=Vulkan", "--renderer-process-limit=1"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--renderer-process-limit=1"],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
page.on("console", (m) => {
  if (process.env.LIVE_PERF_DEBUG || (m.type() === "error" && !/404|Failed to load resource/.test(m.text()))) console.log("[page]", m.type(), m.text().slice(0, 300));
});
(page as unknown as { on(e: string, f: (e: Error) => void): void }).on("pageerror", (e) => console.log("[page error]", String(e.stack ?? e).slice(0, 600)));
if (QUALITY) await page.addInitScript(`localStorage.setItem("anvil.picture.v1", ${JSON.stringify(JSON.stringify({ quality: QUALITY }))})`);
if (CORES) await page.addInitScript(`Object.defineProperty(navigator, "hardwareConcurrency", { get: () => ${CORES} })`);
const cdp = await page.context().newCDPSession(page);
const opened = Date.now();
await page.goto(`http://127.0.0.1:${port}/`);
// Playing: the player's root carries its readouts once the picture follows the edge.
let playAfterMs = NaN;
try {
  await page.waitForFunction("document.querySelector('[data-fps]') && Number(document.querySelector('[data-fps]').dataset.fps) > 0", undefined, { timeout: Number(process.env.LIVE_PERF_WAIT ?? 180_000), polling: 50 });
  playAfterMs = Date.now() - opened;
} catch (e) {
  const shot = path.join(OUT, "stuck.png");
  await (page as unknown as { screenshot(o: { path: string }): Promise<unknown> }).screenshot({ path: shot });
  console.error("never played; see", shot, await page.evaluate("document.body.innerText.slice(0, 800)"));
  throw e;
}
if (THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
await page.waitForTimeout(WARM * 1000);
if (PROFILE) {
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
  await cdp.send("Profiler.start");
}
// The picture's own counts at the start of the measured stretch (taken off the end's).
const before = await page.evaluate<{ jumps: number; uneven: number }>(
  "(() => { const r = document.querySelector('[data-fps]'); window.__perf.frames.length = 0; window.__perf.ticks.length = 0; window.__perf.long.length = 0; window.__perf.calls = 0; window.__perf.tris = 0; window.__perf.recording = true; return { jumps: Number(r?.dataset.jumps ?? 0), uneven: Number(r?.dataset.uneven ?? 0) }; })()",
);
if (SHOTS) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const until = Date.now() + SECONDS * 1000;
  for (let i = 0; Date.now() < until; i++) {
    const at = await page.evaluate<string>("(() => { const r = document.querySelector('[data-fps]'); return String(r?.dataset.head ?? ''); })()");
    await (page as unknown as { screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown> }).screenshot({ path: path.join(SHOTS, `${String(i).padStart(3, "0")}${at ? `-${at}` : ""}.png`), fullPage: true });
    await page.waitForTimeout(SHOT_EVERY);
  }
} else await page.waitForTimeout(SECONDS * 1000);
const got = await page.evaluate<{ frames: number[]; long: [number, number][]; stalls: string; lag: string; level: string | null }>(
  "(() => { window.__perf.recording = false; const r = document.querySelector('[data-fps]'); const gl = [...document.querySelectorAll('canvas')].find((c) => c.getContext && c.dataset.engine !== undefined || c.width > 300) ; const cs = [...document.querySelectorAll('canvas')].map((c) => c.clientWidth ? +(c.width / c.clientWidth).toFixed(2) + '@' + c.clientWidth : 'x'); return { canvases: cs.join(' '), calls: window.__perf.calls, tris: window.__perf.tris, frames: window.__perf.frames, ticks: window.__perf.ticks, long: window.__perf.long, stalls: r?.dataset.stalls, jumps: r?.dataset.jumps, uneven: r?.dataset.uneven, lag: r?.dataset.lag, level: [...document.querySelectorAll('[aria-label],[title]')].map((e) => (e.getAttribute('aria-label') ?? '') + ' ' + (e.getAttribute('title') ?? '')).find((t) => /(Full|Light|Plain), \\d+p/.test(t)) ?? null }; })()",
);
type CpuProfile = { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }; hitCount?: number; children?: number[] }[]; samples: number[]; timeDeltas: number[] };
const profile: CpuProfile | null = PROFILE ? ((await cdp.send("Profiler.stop")) as { profile: CpuProfile }).profile : null;
await browser.close();
server.close();
wss.close();

// ── the numbers ─────────────────────────────────────────────────────────────────────────────

const f = [...got.frames].sort((a, b) => a - b);
const q = (p: number) => (f.length ? f[Math.min(f.length - 1, Math.floor(p * f.length))] : NaN);
const total = got.frames.reduce((a, b) => a + b, 0);
const out = {
  /** From opening the page to the picture playing (the join, its game files, the scene built, the first frames). */
  playAfterMs,
  joinKB: Math.round(joinBytes / 1024),
  leadS: LEAD_MS / 1000,
  throttle: THROTTLE,
  dpr: DPR,
  gpu: GPU,
  frames: f.length,
  fps: f.length ? Math.round((f.length / total) * 1000 * 10) / 10 : 0,
  medianMs: Math.round(q(0.5) * 10) / 10,
  p95Ms: Math.round(q(0.95) * 10) / 10,
  p99Ms: Math.round(q(0.99) * 10) / 10,
  maxMs: Math.round((f[f.length - 1] ?? 0) * 10) / 10,
  over50: got.frames.filter((x) => x > 50).length,
  over100: got.frames.filter((x) => x > 100).length,
  longTasks: got.long.length,
  longTaskMs: Math.round(got.long.reduce((a, [, d]) => a + d, 0)),
  stalls: Number(got.stalls ?? 0),
  /** Over the measured stretch: the picture moved on by a seek (keeping to the clock or the edge), and drawn frames that held it or jumped it. */
  jumps: Number((got as unknown as { jumps?: string }).jumps ?? 0) - before.jumps,
  uneven: Number((got as unknown as { uneven?: string }).uneven ?? 0) - before.uneven,
  quality: got.level,
  canvases: (got as unknown as { canvases: string }).canvases,
  tickP99Ms: (() => {
    const t = [...(got as unknown as { ticks: number[] }).ticks].sort((a, b) => a - b);
    return t.length ? Math.round(t[Math.min(t.length - 1, Math.floor(0.99 * t.length))] * 10) / 10 : NaN;
  })(),
  tickOver50: (got as unknown as { ticks: number[] }).ticks.filter((x) => x > 50).length,
  /** Per drawn frame: WebGL draw calls and triangles (on the page's thread; a worker's are reported by it). */
  callsPerFrame: f.length ? Math.round((got as unknown as { calls: number }).calls / f.length) : 0,
  trisPerFrame: f.length ? Math.round((got as unknown as { tris: number }).tris / f.length) : 0,
};
console.log(JSON.stringify(out));
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ ...out, raw: got.frames }));

if (profile && PROFILE) {
  fs.writeFileSync(PROFILE, JSON.stringify(profile));
  // Self time by function, mapped back to the site's source through the bundle's source map.
  const map = new SourceMap(JSON.parse(fs.readFileSync(path.join(OUT, "bundle.js.map"), "utf8")));
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map<number, number>();
  for (let i = 0; i < profile.samples.length; i++) self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  const fn = new Map<string, number>();
  const file = new Map<string, number>();
  for (const [id, ms] of self) {
    const n = byId.get(id)!;
    const cf = n.callFrame;
    let where = cf.url ? path.basename(cf.url) : "(native)";
    if (cf.url.endsWith("bundle.js") && cf.lineNumber >= 0) {
      const e = map.findEntry(cf.lineNumber, cf.columnNumber);
      if (e && "originalSource" in e && e.originalSource) where = `${e.originalSource.replace(/^.*?(src|node_modules)\//, "$1/")}:${(e.originalLine ?? 0) + 1}`;
    }
    const k = `${cf.functionName || "(anon)"} ${where}`;
    fn.set(k, (fn.get(k) ?? 0) + ms);
    const fk = where.replace(/:\d+$/, "");
    file.set(fk, (file.get(fk) ?? 0) + ms);
  }
  const top = (m: Map<string, number>, n: number) =>
    [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, v]) => `${v.toFixed(0).padStart(7)} ms  ${k}`)
      .join("\n");
  let idle = 0;
  let all = 0;
  for (const [id, ms] of self) {
    all += ms;
    if (byId.get(id)!.callFrame.functionName === "(idle)") idle += ms;
  }
  console.log(`main thread busy ${((100 * (all - idle)) / Math.max(1, all)).toFixed(1)}% of ${(all / 1000).toFixed(1)} s`);
  console.log(`\n-- self time by function (${SECONDS}s) --\n${top(fn, 45)}\n\n-- by file --\n${top(file, 30)}`);
}

if (BUDGET != null && !(out.p95Ms <= BUDGET)) {
  console.error(`p95 ${out.p95Ms} ms is over the budget of ${BUDGET} ms`);
  process.exit(1);
}
