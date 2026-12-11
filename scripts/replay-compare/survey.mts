/**
 * A session without real captures: renders ours headless across it and checks each render on its
 * own (no ground truth). Every ~20 s of the session plus 2 s after each room change (our tile jumps
 * over 16 tiles, or the instance `it` changes), at the recorded client size.
 *
 *   npx tsx scripts/replay-compare/fetch.mts <session>
 *   nice -n 19 npx tsx scripts/replay-compare/survey.mts <session> [--every 20000] [--pages 1|2]
 *
 * Checks per render: game view mostly black or flat (missing ground), actors near us in the tick
 * data that the renderer doesn't hold, has no model for, or hides; blank minimap; empty side panel;
 * page errors and console errors; the viewer's own problem reports (served the session player's
 * window URL so its watcher reports, and caught here).
 *
 * Writes out/<session>/survey/<epochMs>.jpg, survey.json and rooms.html (a contact sheet per room).
 * Room names come from the NPCs near us (game cache names, OSRS_CACHE_DIR or the sibling checkout's).
 * Same environment as run.mts (REPLAY_COMPARE_PLAYWRIGHT, REPLAY_COMPARE_CHROMIUM, REPLAY_COMPARE_CACHE_ORIGIN).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import path from "node:path";

import sharp from "sharp";

import { assembleWindow, type LooseReplay } from "@/lib/replaySessionRules";
import { serverNpcInfo } from "@/lib/studio/npcNames";

import { buildPage } from "./build.mts";
import { OUT } from "./paths.mts";

const argv = process.argv.slice(2);
const opt = (k: string) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const sid = Number(argv[0]);
if (!Number.isSafeInteger(sid)) {
  console.error("usage: survey.mts <session> [--every ms] [--pages 1|2]");
  process.exit(2);
}
const dir = path.join(OUT, String(sid));
const outDir = path.join(dir, "survey");
fs.mkdirSync(outDir, { recursive: true });
const chunks: LooseReplay[] = JSON.parse(
  fs.readFileSync(path.join(dir, "chunks.json"), "utf8"),
);
const session: { startMs: number; raid: string | null } = JSON.parse(
  fs.readFileSync(path.join(dir, "session.json"), "utf8"),
);
const EVERY = Number(opt("--every") ?? 20_000);
const PAGES = Math.min(2, Math.max(1, Number(opt("--pages") ?? 1)));

// ── the ticks, rooms and samples ────────────────────────────────────────────────────────────

type Frame = unknown[];
type Actor = unknown[];
const ms = (f: Frame) => f[0] as number;
const cyc = (f: Frame) =>
  typeof f[6] === "number" &&
  Number.isSafeInteger(f[6]) &&
  (f[6] as number) >= 0
    ? (f[6] as number)
    : null;
const chunkSpan: { from: number; to: number }[] = [];
const frames: Frame[] = [];
for (const c of chunks) {
  const fs_ = Array.isArray(c.frames) ? (c.frames as Frame[]) : [];
  chunkSpan.push({
    from: fs_.length ? ms(fs_[0]) : Infinity,
    to: fs_.length ? ms(fs_[fs_.length - 1]) : -Infinity,
  });
  frames.push(...fs_);
}
frames.sort((a, b) => ms(a) - ms(b));
const uniq: Frame[] = [];
for (const f of frames)
  if (!uniq.length || ms(f) > ms(uniq[uniq.length - 1])) uniq.push(f);
frames.length = 0;
frames.push(...uniq);
const firstMs = ms(frames[0]);
const lastMs = ms(frames[frames.length - 1]);

const actorsOf = (f: Frame) =>
  ((f[2] as Actor[] | undefined) ?? []).filter(
    (a) => Array.isArray(a) && typeof a[0] === "string",
  );
/** A recorded actor's tile (positions are 1/128 tile; the top bit marks something else). */
const tileOf = (a: Actor): [number, number] | null =>
  typeof a[2] === "number" && typeof a[3] === "number"
    ? [((a[2] as number) & 0x7fffffff) >> 7, (a[3] as number) >> 7]
    : null;
const meOf = (f: Frame) => actorsOf(f).find((a) => a[0] === "me");

/** Room changes: our tile jumps over 16 tiles in a tick, or the instance changes. */
const changes: number[] = [];
{
  let tile: [number, number] | null = null;
  let it: string | null = null;
  for (const f of frames) {
    const me = meOf(f);
    const t = me ? tileOf(me) : null;
    const ui = f[5] as { it?: unknown } | null;
    const nextIt: string | null =
      ui && typeof ui === "object" && "it" in ui
        ? JSON.stringify(ui.it).slice(0, 200)
        : it;
    if (
      (t &&
        tile &&
        Math.max(Math.abs(t[0] - tile[0]), Math.abs(t[1] - tile[1])) > 16) ||
      (nextIt !== it && it !== null)
    )
      changes.push(ms(f));
    if (t) tile = t;
    it = nextIt;
  }
}
const roomOfMs = (t: number) => changes.filter((c) => c <= t).length;
const roomStart = (r: number) => (r === 0 ? firstMs : changes[r - 1]);
const roomEnd = (r: number) => (r < changes.length ? changes[r] - 1 : lastMs);

const sampleSet = new Set<number>();
for (let t = firstMs + 2000; t <= lastMs; t += EVERY) sampleSet.add(t);
for (const c of changes) if (c + 2000 <= lastMs) sampleSet.add(c + 2000);
const samples = [...sampleSet].sort((a, b) => a - b);
console.log(
  `session ${sid}: ${frames.length} ticks, ${((lastMs - firstMs) / 60000).toFixed(1)} min, ${changes.length} room changes, ${samples.length} samples`,
);

// ── room names from the NPCs near us ────────────────────────────────────────────────────────

if (!process.env.OSRS_CACHE_DIR) {
  const sib = path.resolve(
    path.dirname(fileURLToPathSafe()),
    "../../../Anvil.Site-replay/.osrs-cache",
  );
  if (fs.existsSync(sib)) process.env.OSRS_CACHE_DIR = sib;
}
function fileURLToPathSafe(): string {
  return new URL(import.meta.url).pathname;
}
const npcInfo = await serverNpcInfo();
/** Names without the client's colour tags ("<col=00ffff>Guardian</col>" → "Guardian"). */
const npcName = (id: number) =>
  npcInfo(id)?.name?.replace(/<[^>]*>/g, "") ?? null;
const ROOMS: [RegExp, string][] = [
  [/^Great Olm/, "Olm"],
  [/^Tekton/, "Tekton"],
  [/^Vasa/, "Vasa"],
  [/^(Vespula|Lux grub|Vespine soldier|Abyssal portal)/, "Vespula"],
  [/^Muttadile/, "Muttadiles"],
  [/^Lizardman shaman/, "Shamans"],
  [/^Skeletal Mystic/, "Mystics"],
  [/^Vanguard/, "Vanguards"],
  [/^(Ice demon|Icefiend)/i, "Ice Demon"],
  [/^(Deathly ranger|Deathly mage)/, "Tightrope"],
  [/^Guardian$/, "Guardians"],
  [/^(Jewelled Crab|Energy focus)/, "Crabs"],
  [/^Scavenger (beast|runt)/, "Scavengers"],
  [
    /^(Murng|Psykk|Guanic|Prael|Giral|Phluxia|Kryket) bat/,
    "Hunter resource room (bats)",
  ],
];
/** NPC names seen within 20 tiles of us over a room's ticks, with counts. */
function roomNpcs(r: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of frames) {
    if (ms(f) < roomStart(r) || ms(f) > roomEnd(r)) continue;
    const me = meOf(f);
    const mt = me && tileOf(me);
    if (!mt) continue;
    for (const a of actorsOf(f)) {
      if (!String(a[0]).startsWith("n") || typeof a[1] !== "number" || a[1] < 0)
        continue;
      const t = tileOf(a);
      if (!t || Math.max(Math.abs(t[0] - mt[0]), Math.abs(t[1] - mt[1])) > 20)
        continue;
      const n = npcName(a[1] as number);
      if (n) out.set(n, (out.get(n) ?? 0) + 1);
    }
  }
  return out;
}
function roomName(r: number): { name: string; npcs: string } {
  const npcs = roomNpcs(r);
  const score = new Map<string, number>();
  for (const [n, k] of npcs)
    for (const [re, room] of ROOMS)
      if (re.test(n)) score.set(room, (score.get(room) ?? 0) + k);
  const ranked = [...score].sort((a, b) => b[1] - a[1]);
  // A stretch with no jump between two rooms (scavengers then ice demon) names both.
  const best = ranked.length
    ? [
        ranked
          .filter(([, k]) => k >= ranked[0][1] * 0.3)
          .map(([n]) => n)
          .join(" + "),
      ]
    : undefined;
  const list = [...npcs]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([n, k]) => `${n} (${k})`)
    .join(", ");
  if (best) return { name: best[0], npcs: list };
  const tile = (() => {
    const f = frames.find((x) => ms(x) >= roomStart(r));
    const me = f && meOf(f);
    return me && tileOf(me);
  })();
  return {
    name: `no boss NPCs${tile ? ` (tile ${tile[0]},${tile[1]})` : ""}`,
    npcs: list,
  };
}

// ── windows ─────────────────────────────────────────────────────────────────────────────────

const WINDOW_MS = 4 * 60_000;
const LEAD_MS = 15_000;
interface Win {
  from: number;
  to: number;
  room: number;
  samples: number[];
}
const windows: Win[] = [];
for (const t of samples) {
  const r = roomOfMs(t);
  const w = windows[windows.length - 1];
  if (w && w.room === r && t - w.from <= WINDOW_MS) {
    w.samples.push(t);
    w.to = Math.min(roomEnd(r), t + 1500);
  } else
    windows.push({
      from: Math.max(roomStart(r), t - LEAD_MS),
      to: Math.min(roomEnd(r), t + 1500),
      room: r,
      samples: [t],
    });
}
const replayOf = (from: number, to: number) =>
  assembleWindow(
    chunks.filter((_, i) => chunkSpan[i].to >= from && chunkSpan[i].from <= to),
    from,
    to,
  );

function sceneMsOf(rep: LooseReplay, t: number): number {
  const fs_ = rep.frames as Frame[];
  let i = 0;
  while (i + 1 < fs_.length && ms(fs_[i + 1]) <= t) i++;
  const into = Math.min(600, Math.max(0, t - ms(fs_[i])));
  const cs = fs_.map(cyc);
  const byCycle = cs.every(
    (x, k) =>
      x != null && (k === 0 || (x > cs[k - 1]! && x - cs[k - 1]! <= 3000)),
  );
  return byCycle ? (cs[i]! - cs[0]!) * 20 + into : i * 600 + into;
}

// ── server ──────────────────────────────────────────────────────────────────────────────────

const pageDir = await buildPage();
const ORIGIN =
  process.env.REPLAY_COMPARE_CACHE_ORIGIN ?? "https://beta.anvilosrs.com";
const netcache = path.join(OUT, ".netcache");
fs.mkdirSync(netcache, { recursive: true });
const agent = new https.Agent({ keepAlive: true, maxSockets: 8 });
function fetchCached(
  url: string,
): Promise<{ status: number; type: string; body: Buffer }> {
  const f = path.join(
    netcache,
    crypto.createHash("sha1").update(url).digest("hex"),
  );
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
        if (r.statusCode === 200 && !url.includes("versions"))
          fs.writeFileSync(f, Buffer.concat([Buffer.from(type + "\n"), body]));
        resolve({ status: r.statusCode ?? 502, type, body });
      });
    });
    req.on("error", () =>
      resolve({ status: 502, type: "text/plain", body: Buffer.alloc(0) }),
    );
  });
}
/** The viewer's problem reports, as posted. */
const problems: { window: number; body: unknown }[] = [];
let currentWindow = -1;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url!, "http://x");
  const u = url.pathname;
  try {
    if (u.startsWith("/api/osrs-cache/")) {
      const a = await fetchCached(req.url!);
      res.writeHead(a.status, { "Content-Type": a.type });
      res.end(a.body);
      return;
    }
    if (u === "/api/replays/problems" && req.method === "POST") {
      const parts: Buffer[] = [];
      for await (const d of req) parts.push(d as Buffer);
      let body: unknown = Buffer.concat(parts).toString();
      try {
        body = JSON.parse(body as string);
      } catch {
        /* kept as text */
      }
      // Timings (load_time, seek_time) aren't problems: kept out.
      const items = (body as { items?: { c?: string }[] })?.items;
      if (Array.isArray(items))
        (body as { items: unknown[] }).items = items.filter(
          (x) => x.c !== "load_time" && x.c !== "seek_time",
        );
      if (!Array.isArray(items) || (body as { items: unknown[] }).items.length)
        problems.push({ window: currentWindow, body });
      res.writeHead(204);
      res.end();
      return;
    }
    // The session player's own URL (so the viewer's problem watcher runs): ms from the session start.
    const m = /^\/api\/replays\/sessions\/\d+\/replay$/.exec(u);
    if (m) {
      const from = session.startMs + Number(url.searchParams.get("from"));
      const to = session.startMs + Number(url.searchParams.get("to"));
      const rep = replayOf(from, to);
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

// ── checks ──────────────────────────────────────────────────────────────────────────────────

interface Shot {
  epochMs: number;
  sessionS: number;
  room: number;
  window: number;
  sceneMs: number;
  file: string;
  size: [number, number];
  flags: string[];
  stats: Record<string, number>;
  near: number;
  missingActors: string[];
  errors: string[];
}
const luma = (b: Buffer, o: number) =>
  b[o] * 0.299 + b[o + 1] * 0.587 + b[o + 2] * 0.114;
/** Share of near-black pixels and the luma spread inside a box (RGBA, W wide). */
function boxStats(
  b: Buffer,
  W: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  circle = false,
) {
  let n = 0;
  let black = 0;
  let s = 0;
  let ss = 0;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const r2 = ((x1 - x0) / 2) ** 2;
  for (let y = Math.max(0, y0); y < y1; y += 2)
    for (let x = Math.max(0, x0); x < x1; x += 2) {
      if (circle && (x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
      const l = luma(b, (y * W + x) * 4);
      n++;
      if (l < 14) black++;
      s += l;
      ss += l * l;
    }
  const m = n ? s / n : 0;
  return {
    black: n ? black / n : 1,
    std: n ? Math.sqrt(Math.max(0, ss / n - m * m)) : 0,
  };
}
function pixelChecks(rgba: Buffer, W: number, H: number) {
  const flags: string[] = [];
  // Resizable layout: the game view's middle, clear of the chatbox, side panel and top-left overlays.
  const game = boxStats(rgba, W, 200, 40, W - 260, H - 175);
  // The ground band under the player (the lower middle of the view).
  const ground = boxStats(
    rgba,
    W,
    Math.round(W * 0.3),
    Math.round(H * 0.45),
    W - 260,
    H - 175,
  );
  const minimap = boxStats(rgba, W, W - 150, 12, W - 12, 150, true);
  const side = boxStats(rgba, W, W - 205, H - 300, W - 30, H - 45);
  if (game.black > 0.85) flags.push("game view black");
  else if (game.std < 6) flags.push("game view flat");
  else if (ground.black > 0.7) flags.push("ground missing (lower view black)");
  if (minimap.std < 5 || minimap.black > 0.9) flags.push("minimap blank");
  if (side.std < 5) flags.push("side panel empty");
  return {
    flags,
    stats: {
      gameBlack: game.black,
      gameStd: game.std,
      groundBlack: ground.black,
      minimapBlack: minimap.black,
      minimapStd: minimap.std,
      sideStd: side.std,
    },
  };
}
/** Actors within 10 tiles of us on the tick at `t` (keys as the tape names them, ourselves excluded). */
function nearActors(t: number): { key: string; label: string }[] {
  let f = frames[0];
  for (const x of frames) {
    if (ms(x) > t) break;
    f = x;
  }
  const me = meOf(f);
  const mt = me && tileOf(me);
  if (!mt) return [];
  return actorsOf(f)
    .filter((a) => a[0] !== "me")
    .filter((a) => {
      const tl = tileOf(a);
      return (
        tl && Math.max(Math.abs(tl[0] - mt[0]), Math.abs(tl[1] - mt[1])) <= 10
      );
    })
    .map((a) => {
      const id = typeof a[1] === "number" ? (a[1] as number) : -1;
      const name = id >= 0 ? npcName(id) : "player";
      // No pose and no animation on the tape: the client may draw nothing for it either.
      const still = a[5] === -1 && a[6] === -1;
      return {
        key: String(a[0]),
        label: `${a[0]} ${name ?? id}${still ? " (no pose/anim recorded)" : ""}`,
      };
    });
}

// ── render ──────────────────────────────────────────────────────────────────────────────────

interface Page {
  on(event: "pageerror", f: (e: Error) => void): void;
  on(
    event: "console",
    f: (m: { type(): string; text(): string }) => void,
  ): void;
  goto(url: string): Promise<unknown>;
  waitForFunction(
    f: () => unknown,
    arg: null,
    o: { timeout: number },
  ): Promise<unknown>;
  evaluate<R, A>(f: (a: A) => R | Promise<R>, arg: A): Promise<R>;
  waitForTimeout(ms: number): Promise<void>;
  close(): Promise<void>;
}
interface Browser {
  newPage(o: { viewport: { width: number; height: number } }): Promise<Page>;
  close(): Promise<void>;
}
type RC = {
  __rc: {
    load: (u: string, w: number, h: number) => Promise<unknown>;
    still: (w: number, h: number, m: number) => Promise<string | null>;
    unload: () => Promise<void>;
    clientOf: () => readonly [number, number] | null;
    actors: () => [string, boolean, boolean][];
  };
};
const require = createRequire(import.meta.url);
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
const shots: Shot[] = [];
const loadErrors: { window: number; error: string }[] = [];
const pending = windows
  .map((w, i) => ({ w, i }))
  .slice(0, Number(opt("--windows") ?? Infinity));

async function worker(k: number) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 640 },
  });
  let errs: string[] = [];
  page.on("pageerror", (e) =>
    errs.push(`pageerror: ${e.message.slice(0, 300)}`),
  );
  page.on("console", (m) => {
    if (m.type() === "error") errs.push(`console: ${m.text().slice(0, 300)}`);
  });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(
    () => (window as unknown as { __rc?: unknown }).__rc,
    null,
    { timeout: 60_000 },
  );
  for (;;) {
    const job = pending.shift();
    if (!job) break;
    const { w, i } = job;
    const rep = replayOf(w.from, w.to);
    if (!rep) continue;
    currentWindow = i;
    errs = [];
    const t0 = Date.now();
    const url = `/api/replays/sessions/${sid}/replay?from=${w.from - session.startMs}&to=${w.to - session.startMs}`;
    let size: readonly [number, number] = [914, 539];
    try {
      await Promise.race([
        page.evaluate(
          ([u]) => (window as unknown as RC).__rc.load(u, 1000, 640),
          [url] as const,
        ),
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error("load timed out (180 s)")), 180_000),
        ),
      ]);
      size =
        (await page.evaluate(
          () => (window as unknown as RC).__rc.clientOf(),
          null,
        )) ?? size;
      await page.evaluate(
        ([W, H, m]) => (window as unknown as RC).__rc.still(W, H, m),
        [size[0], size[1], sceneMsOf(rep, w.samples[0])] as const,
      );
      await page.waitForTimeout(1200);
    } catch (e) {
      loadErrors.push({ window: i, error: String(e) });
      console.log(`[page ${k}] window ${i + 1}/${windows.length} failed: ${e}`);
      continue;
    }
    console.log(
      `[page ${k}] window ${i + 1}/${windows.length} room ${w.room} (${w.samples.length} samples) loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s at ${size.join("x")}`,
    );
    const loadErrs = errs.slice();
    for (const t of w.samples) {
      errs = [];
      const sceneMs = sceneMsOf(rep, t);
      const data = await page.evaluate(
        ([W, H, m]) => (window as unknown as RC).__rc.still(W, H, m),
        [size[0], size[1], sceneMs] as const,
      );
      if (!data) continue;
      const png = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
      const held = await page.evaluate(
        () => (window as unknown as RC).__rc.actors(),
        null,
      );
      const [W, H] = size;
      const rgba = await sharp(png).ensureAlpha().raw().toBuffer();
      const { flags, stats } = pixelChecks(rgba, W, H);
      const near = nearActors(t);
      const byKey = new Map(held.map((a) => [a[0], a]));
      const missing = near.filter(({ key }) => {
        const a = byKey.get(key);
        return !a || !a[1] || !a[2];
      });
      if (near.length && missing.length)
        flags.push(`actors missing ${missing.length}/${near.length}`);
      const meHeld = byKey.get("me");
      if (!meHeld || !meHeld[1] || !meHeld[2]) flags.push("own player missing");
      const errors = [...(t === w.samples[0] ? loadErrs : []), ...errs];
      if (errors.length) flags.push(`${errors.length} errors`);
      const file = `survey/${t}.jpg`;
      await sharp(png).jpeg({ quality: 80 }).toFile(path.join(dir, file));
      shots.push({
        epochMs: t,
        sessionS: (t - session.startMs) / 1000,
        room: w.room,
        window: i,
        sceneMs,
        file,
        size: [W, H],
        flags,
        stats,
        near: near.length,
        missingActors: missing.slice(0, 20).map((m) => m.label),
        errors,
      });
    }
    await page.evaluate(() => (window as unknown as RC).__rc.unload(), null);
  }
  await page.close();
}
try {
  await Promise.all(Array.from({ length: PAGES }, (_, k) => worker(k)));
} finally {
  await browser.close();
  await new Promise((r) => setTimeout(r, 500));
  server.close();
}
shots.sort((a, b) => a.epochMs - b.epochMs);

// ── report ──────────────────────────────────────────────────────────────────────────────────

const rooms = [...new Set(windows.map((w) => w.room))].map((r) => ({
  room: r,
  from: roomStart(r),
  to: roomEnd(r),
  ...roomName(r),
}));
const problemRows = problems.map((p) => ({
  window: p.window,
  room: windows[p.window]?.room ?? null,
  body: p.body,
}));
fs.writeFileSync(
  path.join(dir, "survey.json"),
  JSON.stringify(
    {
      session: sid,
      raid: session.raid,
      every: EVERY,
      changes: changes.map((c) => (c - session.startMs) / 1000),
      rooms,
      shots,
      problems: problemRows,
      loadErrors,
    },
    null,
    1,
  ),
);
const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
const mmss = (ms: number) =>
  `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Session ${sid} rooms</title>
<style>body{font:14px/1.4 system-ui,sans-serif;background:#141210;color:#e8e2d6;margin:24px}h2{font-size:16px;margin:26px 0 6px;border-left:4px solid #c9a24a;padding-left:8px}
.muted{color:#8f877a}.grid{display:flex;flex-wrap:wrap;gap:8px}.s{width:330px;font-size:12px}.s img{width:330px;border:1px solid #2c2822;display:block}.bad img{border-color:#d0463c}.f{color:#ff8a7a}</style></head><body>
<h1 style="font-size:20px">Session ${sid} (${esc(session.raid ?? "")}): ${shots.length} renders in ${rooms.length} rooms</h1>
<div class="muted">Every ${EVERY / 1000} s plus 2 s after each room change. Red border: a check flagged it. Problem reports caught: ${problems.length}; windows that failed to load: ${loadErrors.length}.</div>
${rooms
  .map((r) => {
    const ss = shots.filter((s) => s.room === r.room);
    const bad = ss.filter((s) => s.flags.length);
    const counts = new Map<string, number>();
    for (const s of ss)
      for (const f of s.flags)
        counts.set(
          f.replace(/ \d+\/\d+$/, "").replace(/^\d+ errors$/, "errors"),
          (counts.get(
            f.replace(/ \d+\/\d+$/, "").replace(/^\d+ errors$/, "errors"),
          ) ?? 0) + 1,
        );
    const le = loadErrors.filter((e) => windows[e.window]?.room === r.room);
    return `<h2>Room ${r.room}: ${esc(r.name)} <span class="muted">${mmss(r.from - session.startMs)} to ${mmss(r.to - session.startMs)}</span></h2>
<div class="muted">NPCs near: ${esc(r.npcs || "none")}. ${bad.length}/${ss.length} flagged${counts.size ? ": " + esc([...counts].map(([f, k]) => `${f} x${k}`).join(", ")) : ""}${le.length ? `. Load failures: ${esc(le.map((e) => e.error).join("; "))}` : ""}</div>
<div class="grid">${ss.map((s) => `<a class="s ${s.flags.length ? "bad" : ""}" href="${esc(s.file)}"><img loading="lazy" src="${esc(s.file)}"><div>${mmss(s.epochMs - session.startMs)} (${s.epochMs})</div>${s.flags.length ? `<div class="f">${esc(s.flags.join("; "))}</div>` : ""}${s.missingActors.length ? `<div class="f">no mesh: ${esc(s.missingActors.join(", "))}</div>` : ""}${s.errors.length ? `<div class="f">${esc(s.errors.slice(0, 2).join(" | "))}</div>` : ""}</a>`).join("")}</div>`;
  })
  .join("")}
${problems.length ? `<h2>Problem reports</h2><pre style="white-space:pre-wrap;font-size:12px">${esc(JSON.stringify(problemRows, null, 1)).slice(0, 60000)}</pre>` : ""}
</body></html>`;
fs.writeFileSync(path.join(dir, "rooms.html"), html);
console.log(`rooms: ${path.join(dir, "rooms.html")}`);
