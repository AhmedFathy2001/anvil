/**
 * The render worker: draws clips' replay videos (lib/clipRenders) away from the site's own box.
 *
 * One job at a time, low priority: claim a job from the site (POST /api/render/claim with the worker
 * secret), fetch its tape and voice, serve them with the render page (build.mts, entry.tsx) on
 * 127.0.0.1 only, let headless Chromium draw and encode it there (SwiftShader, no GPU), re-encode the
 * browser's file to H.264/AAC under Discord's limit with ffmpeg (two threads), and hand the MP4 and a
 * poster back (POST /api/render/jobs/:id/done). Anything that goes wrong is reported (…/fail) and the
 * site tries the job again later.
 *
 * The secret never reaches the browser: the page talks only to this process, which talks to the site.
 * The page may not reach anything else (every other request is aborted).
 *
 *   npx tsx scripts/render-worker/worker.mts                    the loop (env below)
 *   npx tsx scripts/render-worker/worker.mts --local <tape.json[.gz]> [--from ms] [--to ms] [--size WxH (most pixels)] [--vertical] [--out file.mp4]
 *                                                               one tape from disk, timed, no site (measuring)
 *
 * Env: RENDER_SITE_URL (https://anvilosrs.com), RENDER_WORKER_SECRET (as the site's), RENDER_CHROMIUM
 * (a Chromium binary; else playwright's own), RENDER_PLAYWRIGHT (where playwright-core is; else resolved
 * from here), RENDER_CACHE_DIR (game files kept on disk), RENDER_CACHE_ORIGIN (where game files come
 * from; default the site), RENDER_POLL_MS (15000), RENDER_THREADS (ffmpeg threads, at most 2),
 * RENDER_NO_SANDBOX=1 (Chromium without its sandbox: containers without the user namespaces it needs).
 * Pin the whole process to two cores (taskset -c 0,1, or docker --cpuset-cpus) to keep SwiftShader to two.
 */
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { CLIP_FIT_BYTES, CLIP_SEND_AS_IS_BYTES } from "../../src/lib/clipArchiveRules.ts";
import { fitClip, posterArgs } from "../../src/lib/clipFit.ts";
import { renderEncodeArgs, renderVideoKbps, renderWindow, RENDER_FPS, RENDER_HEIGHT, RENDER_WIDTH } from "../../src/lib/clipRenderRules.ts";

import { buildPage, HERE } from "./build.mts";

const argv = process.argv.slice(2);
const opt = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const LOCAL = opt("--local");
const SITE = (process.env.RENDER_SITE_URL ?? "").replace(/\/+$/, "");
const SECRET = process.env.RENDER_WORKER_SECRET ?? "";
const CACHE_ORIGIN = (process.env.RENDER_CACHE_ORIGIN ?? (SITE || "https://beta.anvilosrs.com")).replace(/\/+$/, "");
const CACHE_DIR = path.resolve(process.env.RENDER_CACHE_DIR ?? path.join(HERE, "out", ".netcache"));
const POLL_MS = Math.max(2000, Number(process.env.RENDER_POLL_MS ?? 15_000));
const THREADS = Math.max(1, Math.min(2, Number(process.env.RENDER_THREADS ?? 2)));
/** One job may take this long in the page before it is given up (under the site's claim TTL of 25 minutes). */
const JOB_TIMEOUT_MS = 20 * 60_000;
/** A fresh browser every so many jobs, so a slow leak never builds up. */
const JOBS_PER_BROWSER = 20;
const MAX_RESULT = 64 * 1024 * 1024;

const say = (event: string, meta: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...meta }));

if (!LOCAL && (!SITE || SECRET.length < 32)) {
  console.error("RENDER_SITE_URL and RENDER_WORKER_SECRET (32+ characters) are required (or --local <tape>).");
  process.exit(2);
}

// ── Talking to the site ─────────────────────────────────────────────────────────────────────────

interface Job {
  id: number;
  claim: string;
  fromMs: number;
  toMs: number;
  width: number;
  height: number;
  fps: number;
  filename: string;
}

const siteHeaders = (job?: Job): Record<string, string> => ({ Authorization: `Bearer ${SECRET}`, ...(job ? { "X-Render-Claim": job.claim } : {}) });

async function site(pathname: string, init: RequestInit & { job?: Job } = {}): Promise<Response> {
  const { job, ...rest } = init;
  return fetch(SITE + pathname, { ...rest, headers: { ...siteHeaders(job), ...(rest.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(120_000), redirect: "error" });
}

// ── Game files: from the site (public), kept on disk ────────────────────────────────────────────

fs.mkdirSync(CACHE_DIR, { recursive: true });
const agent = new https.Agent({ keepAlive: true, maxSockets: 6 });
const CACHE_PATH = /^\/api\/osrs-cache\/[A-Za-z0-9._\-/]+(\?[A-Za-z0-9=&._-]*)?$/;

function fetchGameFile(url: string): Promise<{ status: number; type: string; body: Buffer }> {
  // The same key and layout as scripts/replay-compare's cache, so one can seed the other.
  const key = crypto.createHash("sha1").update(url).digest("hex");
  const f = path.join(CACHE_DIR, key);
  if (fs.existsSync(f)) {
    const raw = fs.readFileSync(f);
    const nl = raw.indexOf(10);
    return Promise.resolve({ status: 200, type: raw.subarray(0, nl).toString(), body: raw.subarray(nl + 1) });
  }
  return new Promise((resolve) => {
    const req = https.get(CACHE_ORIGIN + url, { agent, timeout: 60_000 }, (r) => {
      const parts: Buffer[] = [];
      r.on("data", (d) => parts.push(d));
      r.on("end", () => {
        const body = Buffer.concat(parts);
        const type = String(r.headers["content-type"] ?? "application/octet-stream");
        // versions.json moves with new game builds: never kept.
        if (r.statusCode === 200 && !url.includes("versions")) fs.writeFileSync(f, Buffer.concat([Buffer.from(type + "\n"), body]));
        resolve({ status: r.statusCode ?? 502, type, body });
      });
    });
    req.on("error", () => resolve({ status: 502, type: "text/plain", body: Buffer.alloc(0) }));
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

// ── The page's server (127.0.0.1 only) ─────────────────────────────────────────────────────────

interface Current {
  tape: Buffer;
  voice: { tracks: { id: number; segments: { seq: number }[] }[] };
  job: Job | null;
}
let current: Current | null = null;
let resultWaiter: ((b: Buffer) => void) | null = null;

const pageDir = await buildPage(path.join(os.tmpdir(), `anvil-render-page-${process.pid}`));
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const u = url.pathname;
  const send = (status: number, type: string, body: Buffer | string) => {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(body);
  };
  try {
    if (req.method === "POST" && u === "/result") {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_RESULT) return send(413, "text/plain", "too large");
        parts.push(c as Buffer);
      }
      resultWaiter?.(Buffer.concat(parts));
      resultWaiter = null;
      return send(200, "text/plain", "ok");
    }
    if (req.method !== "GET") return send(405, "text/plain", "");
    if (u === "/" || u === "/index.html") return send(200, "text/html", fs.readFileSync(path.join(pageDir, "index.html")));
    if (u === "/bundle.js") return send(200, "text/javascript", fs.readFileSync(path.join(pageDir, "bundle.js")));
    if (u === "/tape.json") return current ? send(200, "application/json", current.tape) : send(404, "text/plain", "");
    if (u === "/voice") return send(200, "application/json", JSON.stringify(current?.voice ?? { tracks: [] }));
    const v = /^\/voice\/(\d{1,10})\/(\d{1,10})$/.exec(u);
    if (v) {
      // Only a segment the job's own track list names, fetched from the site for this job's claim.
      const track = Number(v[1]);
      const seq = Number(v[2]);
      const job = current?.job;
      const named = current?.voice.tracks.some((t) => t.id === track && t.segments.some((s) => s.seq === seq));
      if (!job || !named) return send(404, "text/plain", "");
      const r = await site(`/api/render/jobs/${job.id}/voice/${track}/${seq}`, { job });
      return send(r.ok ? 200 : 404, "application/octet-stream", r.ok ? Buffer.from(await r.arrayBuffer()) : "");
    }
    if (CACHE_PATH.test(req.url ?? "") && !u.includes("..")) {
      const a = await fetchGameFile(req.url!);
      return send(a.status, a.type, a.body);
    }
    return send(404, "text/plain", "");
  } catch (e) {
    send(500, "text/plain", String((e as Error).message ?? e));
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const LOCAL_ORIGIN = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

// ── Chromium ────────────────────────────────────────────────────────────────────────────────────

interface Route {
  request(): { url(): string };
  continue(): Promise<void>;
  abort(): Promise<void>;
}
interface Page {
  on(event: "pageerror" | "console", f: (e: { message?: string; text?: () => string }) => void): void;
  goto(url: string): Promise<unknown>;
  waitForFunction(f: () => unknown, arg: null, o: { timeout: number }): Promise<unknown>;
  evaluate<R, A>(f: (a: A) => R | Promise<R>, arg: A): Promise<R>;
  close(): Promise<void>;
}
interface Context {
  route(url: string, handler: (r: Route) => void): Promise<void>;
  newPage(): Promise<Page>;
  close(): Promise<void>;
}
interface Browser {
  newContext(o: { viewport: { width: number; height: number } }): Promise<Context>;
  close(): Promise<void>;
}
const require = createRequire(import.meta.url);
const pw = require(process.env.RENDER_PLAYWRIGHT ?? "playwright-core") as { chromium: { launch(o: { executablePath?: string; args: string[] }): Promise<Browser> } };

async function launch(): Promise<Browser> {
  return pw.chromium.launch({
    executablePath: process.env.RENDER_CHROMIUM || undefined,
    args: [
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--renderer-process-limit=1",
      "--disable-dev-shm-usage",
      "--autoplay-policy=no-user-gesture-required",
      ...(process.env.RENDER_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
      ...(process.env.RENDER_CHROME_FLAGS ?? "").split(/\s+/).filter(Boolean),
    ],
  });
}

let browser: Browser | null = null;
let jobsOnBrowser = 0;

interface Drawn {
  file: Buffer;
  facts: { bytes: number; ms: number; codec: string; audio: string | null; drawMs: number; frames: number; width?: number; height?: number };
}

/** Draws `cur` in a fresh page: the browser's own file and what the page measured. */
async function draw(cur: Current, w: { fromMs: number; toMs: number; width: number; height: number; fps: number; hud?: boolean; vertical?: boolean }): Promise<Drawn> {
  if (!browser || jobsOnBrowser >= JOBS_PER_BROWSER) {
    await browser?.close().catch(() => undefined);
    browser = await launch();
    jobsOnBrowser = 0;
  }
  jobsOnBrowser++;
  current = cur;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  // The page reaches this worker and nothing else.
  await ctx.route("**/*", (r) => void (r.request().url().startsWith(LOCAL_ORIGIN + "/") ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => say("page.error", { message: String(e.message ?? "").slice(0, 300) }));
  if (process.env.RENDER_DEBUG === "1") page.on("console", (m) => say("page.console", { text: String(m.text?.() ?? "").slice(0, 300) }));
  const got = new Promise<Buffer>((resolve) => (resultWaiter = resolve));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await page.goto(LOCAL_ORIGIN + "/");
    await page.waitForFunction(() => (window as unknown as { __rw?: unknown }).__rw, null, { timeout: 60_000 });
    const facts = await Promise.race([
      page.evaluate((j) => (window as unknown as { __rw: { render: (j: unknown) => Promise<Drawn["facts"]> } }).__rw.render(j), w),
      new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("render timeout")), JOB_TIMEOUT_MS))),
    ]);
    const file = await Promise.race([got, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no result")), 30_000))]);
    return { file, facts };
  } finally {
    clearTimeout(timer);
    resultWaiter = null;
    current = null;
    await page.close().catch(() => undefined);
    await ctx.close().catch(() => undefined);
  }
}

// ── ffmpeg: the file Discord gets ───────────────────────────────────────────────────────────────

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("nice", ["-n", "15", cmd, ...args], { timeout: 180_000, maxBuffer: 1 << 20 }, (err) => (err ? reject(err) : resolve()));
  });
}

/** The browser's file as H.264/AAC under the Discord cap, and a poster from the moment (3 s from the end). */
async function finalize(raw: Buffer, seconds: number): Promise<{ video: Buffer; poster: Buffer | null; encodeMs: number }> {
  const t0 = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anvil-render-"));
  try {
    const input = path.join(dir, "in.mp4");
    fs.writeFileSync(input, raw);
    const out = path.join(dir, "out.mp4");
    const kbps = renderVideoKbps(seconds) ?? 1500;
    await run("ffmpeg", renderEncodeArgs(input, out, kbps, THREADS));
    let video = fs.readFileSync(out);
    // Still over (it shouldn't be at this bitrate): the site's own fitter, as for an OBS clip.
    if (video.byteLength > CLIP_SEND_AS_IS_BYTES) {
      const fitted = await fitClip(video.buffer.slice(video.byteOffset, video.byteOffset + video.byteLength) as ArrayBuffer, "replay.mp4", CLIP_FIT_BYTES, CLIP_SEND_AS_IS_BYTES);
      if (!fitted) throw new Error("could not fit under the cap");
      video = Buffer.from(fitted.bytes);
      fs.writeFileSync(out, video);
    }
    const still = path.join(dir, "poster.jpg");
    const poster = await run("ffmpeg", posterArgs(out, still))
      .then(() => fs.readFileSync(still))
      .catch(() => null);
    return { video, poster: poster && poster.byteLength ? poster : null, encodeMs: Date.now() - t0 };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── One job ─────────────────────────────────────────────────────────────────────────────────────

async function doJob(job: Job): Promise<void> {
  const t0 = Date.now();
  const tapeRes = await site(`/api/render/jobs/${job.id}/tape`, { job });
  if (!tapeRes.ok) throw new Error(`tape ${tapeRes.status}`);
  const tape = Buffer.from(await tapeRes.arrayBuffer());
  const voiceRes = await site(`/api/render/jobs/${job.id}/voice`, { job });
  const voice = voiceRes.ok ? ((await voiceRes.json()) as Current["voice"]) : { tracks: [] };
  const drawn = await draw({ tape, voice, job }, job);
  const done = await finalize(drawn.file, (job.toMs - job.fromMs) / 1000);
  const form = new FormData();
  form.append("video", new Blob([new Uint8Array(done.video)], { type: "video/mp4" }), job.filename);
  if (done.poster) form.append("poster", new Blob([new Uint8Array(done.poster)], { type: "image/jpeg" }), "poster.jpg");
  form.append("renderMs", String(Date.now() - t0));
  const up = await site(`/api/render/jobs/${job.id}/done`, { method: "POST", body: form, job });
  say("job.done", { id: job.id, status: up.status, seconds: (Date.now() - t0) / 1000, drawS: drawn.facts.drawMs / 1000, encodeS: done.encodeMs / 1000, bytes: done.video.byteLength, size: `${drawn.facts.width}x${drawn.facts.height}`, codec: drawn.facts.codec, audio: drawn.facts.audio });
}

async function loop(): Promise<void> {
  say("worker.start", { site: SITE, threads: THREADS, cores: os.cpus().length });
  for (;;) {
    let job: Job | null = null;
    try {
      const r = await site("/api/render/claim", { method: "POST" });
      if (r.status === 200) job = ((await r.json()) as { job: Job }).job;
      else if (r.status !== 204) say("claim.refused", { status: r.status });
    } catch (e) {
      say("claim.error", { error: String((e as Error).message) });
    }
    if (!job) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      continue;
    }
    try {
      await doJob(job);
    } catch (e) {
      const error = String((e as Error).message ?? e).slice(0, 200);
      say("job.failed", { id: job.id, error });
      await site(`/api/render/jobs/${job.id}/fail`, { method: "POST", job, body: JSON.stringify({ error }), headers: { "Content-Type": "application/json" } }).catch(() => undefined);
      // A broken browser is the likeliest cause: start the next job on a fresh one.
      await browser?.close().catch(() => undefined);
      browser = null;
    }
  }
}

/** --local: one tape from disk, timed, nothing sent anywhere. */
async function local(file: string): Promise<void> {
  const raw = fs.readFileSync(file);
  const tape = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
  const frames = (JSON.parse(tape.toString("utf8")) as { frames: [number][] }).frames;
  const tapeMs = frames[frames.length - 1][0] - frames[0][0];
  const win = opt("--from") != null ? { fromMs: Number(opt("--from")), toMs: Number(opt("--to") ?? Number(opt("--from")) + 15_000) } : renderWindow(null, tapeMs);
  const [sw, sh] = (opt("--size") ?? `${RENDER_WIDTH}x${RENDER_HEIGHT}`).split("x").map(Number);
  const w = { ...win, width: sw, height: sh, fps: Number(opt("--fps") ?? RENDER_FPS), hud: opt("--hud") !== "0", vertical: argv.includes("--vertical") };
  const t0 = Date.now();
  const drawn = await draw({ tape, voice: { tracks: [] }, job: null }, w);
  const done = await finalize(drawn.file, (w.toMs - w.fromMs) / 1000);
  const out = path.resolve(opt("--out") ?? path.join(HERE, "out", "local.mp4"));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, done.video);
  say("local.done", {
    out,
    clipS: (w.toMs - w.fromMs) / 1000,
    totalS: (Date.now() - t0) / 1000,
    pageS: drawn.facts.ms / 1000,
    drawEncodeS: drawn.facts.drawMs / 1000,
    ffmpegS: done.encodeMs / 1000,
    frames: drawn.facts.frames,
    size: `${drawn.facts.width}x${drawn.facts.height}`,
    browserBytes: drawn.file.byteLength,
    bytes: done.video.byteLength,
    posterBytes: done.poster?.byteLength ?? 0,
    codec: drawn.facts.codec,
    audio: drawn.facts.audio,
  });
}

try {
  if (LOCAL) await local(LOCAL);
  else await loop();
} finally {
  await (browser as Browser | null)?.close().catch(() => undefined);
  server.close();
}
