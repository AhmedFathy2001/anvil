/**
 * How well a window's lead (lib/replaySessionRules assembleWindow `leadMs`) warms the plugin redraws up, measured on the
 * parity corpus's tapes without drawing anything:
 *
 *   npx tsx scripts/replay-parity/warmup.mts [--corpus DIR] [--leads 0,15,30,60,120] [--tapes s33,ring-]
 *
 * For windows starting at every room change (a teleport or plane change, as the harness cuts them) and every 90 s, the
 * plugin redraws' memory (overlays/index pluginOverlays: each hub plugin's timeline, Opponent Information's box,
 * the opponent followed) on the window's first 10 ticks is compared against the same ticks worked out from 10 minutes
 * before (a 10-minute lead). Per lead length: the share of (tick, plugin) states that match, the lead's size (JSON and gzip), and the time
 * the timelines take with it.
 */
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { assembleWindow, type LooseReplay } from "../../src/lib/replaySessionRules";
import { pluginOverlays } from "../../src/lib/replay3d/overlays";
import { HUBX_PLUGINS } from "../../src/lib/replay3d/overlays/hubx/registry";
import { withSettings } from "../../src/lib/studio/sessionLoader";

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const HERE = path.dirname(new URL(import.meta.url).pathname);
const CORPUS = opt("--corpus") ?? process.env.REPLAY_PARITY_CORPUS ?? path.resolve(HERE, "../../../replay-parity-corpus");
const LEADS = (opt("--leads") ?? "0,15,30,60,120").split(",").map((s) => Number(s) * 1000);
const only = opt("--tapes")?.split(",");
const REF_MS = 10 * 60_000;
const TICKS = 10;

const settingsFile = path.join(CORPUS, "settings.json");
const settings = new Map(Object.entries(fs.existsSync(settingsFile) ? (JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>) : {}));

/**
 * What two runs may differ in without drawing differently: XP Globes' estimate of a skill's xp the tape never read off the
 * counter (worked out from every tick it is given: more ticks, a closer estimate), Spell Reminder's running order number.
 */
function norm(id: string, v: unknown): unknown {
  if (id === "xpGlobes" && v && typeof v === "object") return { ...v, globes: ((v as { globes: { known: boolean; xp: number }[] }).globes ?? []).map((g) => (g.known ? g : { ...g, xp: null })) };
  if (id === "spellReminder" && v && typeof v === "object") return { ...v, boxes: ((v as { boxes: Record<string, unknown>[] }).boxes ?? []).map((b) => ({ ...b, added: null })) };
  return v;
}

/** Every plugin redraw's memory on window tick `i`, one string per plugin (the same string: the same state). */
function states(o: NonNullable<ReturnType<typeof pluginOverlays>>, i: number): Map<string, string> {
  const out = new Map<string, string>();
  const ser = (v: unknown) => {
    try {
      return JSON.stringify(v, (_k, x) => (x instanceof Map ? [...x] : x instanceof Set ? [...x] : typeof x === "number" && !Number.isFinite(x) ? String(x) : x)) ?? "u";
    } catch {
      return "?";
    }
  };
  const on = o.at(i).settings.hubx;
  for (const p of HUBX_PLUGINS) if (p.timeline && on[p.id] != null) out.set(p.id, ser(norm(p.id, o.hubxState(p.id, i))));
  if (o.at(i).settings.opponent) {
    const keyAt = (j: number) => o.opponent(j) ?? null;
    out.set("opponentBox", ser(o.opponentBox(i, keyAt)));
  }
  return out;
}

const me = (f: unknown[]): [number, number, number] | null => {
  const a = (f[2] as unknown[][] | undefined)?.find((x) => Array.isArray(x) && x[0] === "me");
  return a ? [Math.floor((a[2] as number) / 128), Math.floor((a[3] as number) / 128), f[1] as number] : null;
};

const rows: Record<number, { same: number; all: number; leadJson: number; leadGz: number; ms: number; maxMs: number; windows: number; byPlugin: Map<string, [number, number]> }> = {};
for (const L of LEADS) rows[L] = { same: 0, all: 0, leadJson: 0, leadGz: 0, ms: 0, maxMs: 0, windows: 0, byPlugin: new Map() };

for (const tape of fs.readdirSync(path.join(CORPUS, "tapes")).sort()) {
  if (only && !only.some((p) => tape.startsWith(p))) continue;
  const raw = JSON.parse(fs.readFileSync(path.join(CORPUS, "tapes", tape, "chunks.json"), "utf8")) as LooseReplay[];
  const chunks = raw.map((c) => withSettings(c, settings) as LooseReplay);
  const ticks = chunks.flatMap((c) => c.frames).filter((f) => Array.isArray(f) && typeof f[0] === "number").sort((a, b) => (a[0] as number) - (b[0] as number));
  if (ticks.length < 200) continue;
  const t0 = ticks[0][0] as number;
  // Window starts: room changes (over 40 tiles in a tick, or a plane change) and every 90 s, a minute in at least.
  const starts = new Set<number>();
  for (let i = 1; i < ticks.length; i++) {
    const a = me(ticks[i - 1]);
    const b = me(ticks[i]);
    if (a && b && (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 40 || a[2] !== b[2])) starts.add(ticks[i][0] as number);
  }
  for (const f of ticks) if (((f[0] as number) - t0) % 90_000 < 600) starts.add(f[0] as number);
  let n = 0;
  for (const T of [...starts].sort((a, b) => a - b)) {
    if (T - t0 < 60_000) continue;
    // The reference: the same window with 10 minutes before it (times count from its first tick either way).
    const ref = assembleWindow(chunks, T, T + 30_000, -Infinity, false, REF_MS);
    const refO = ref && pluginOverlays(ref.frames, ref.lead);
    if (!ref || !refO || (ref.frames[0][0] as number) !== T) continue;
    const k0 = 0;
    n++;
    for (const L of LEADS) {
      const w = assembleWindow(chunks, T, T + 30_000, -Infinity, false, L);
      if (!w) continue;
      const r = rows[L];
      r.windows++;
      if (w.lead) {
        const j = JSON.stringify(w.lead);
        r.leadJson += j.length;
        r.leadGz += gzipSync(j).length;
      }
      // The timelines are worked out the first time a tick is asked for: that is what a window's first frame waits on.
      const t = performance.now();
      const o = pluginOverlays(w.frames, w.lead);
      const first = o && states(o, 0);
      const took = performance.now() - t;
      r.ms += took;
      r.maxMs = Math.max(r.maxMs, took);
      if (!o || !first) continue;
      for (let i = 0; i < TICKS && i < w.frames.length; i++) {
        const a = states(refO, k0 + i);
        const b = i ? states(o, i) : first;
        for (const [id, v] of a) {
          const same = b.get(id) === v ? 1 : 0;
          r.same += same;
          r.all++;
          const e = r.byPlugin.get(id) ?? [0, 0];
          e[0] += same;
          e[1]++;
          r.byPlugin.set(id, e);
        }
      }
    }
  }
  console.log(`${tape}: ${n} windows`);
}

console.log("\nlead s | windows | states same | lead JSON KB | lead gzip KB | timelines ms/window (worst)");
for (const L of LEADS) {
  const r = rows[L];
  console.log(`${L / 1000} | ${r.windows} | ${((100 * r.same) / Math.max(1, r.all)).toFixed(1)}% (${r.same}/${r.all}) | ${(r.leadJson / Math.max(1, r.windows) / 1024).toFixed(0)} | ${(r.leadGz / Math.max(1, r.windows) / 1024).toFixed(0)} | ${(r.ms / Math.max(1, r.windows)).toFixed(1)} (${r.maxMs.toFixed(0)})`);
}
console.log("\nper plugin, share of states the same (by lead s):");
const ids = [...new Set(LEADS.flatMap((L) => [...rows[L].byPlugin.keys()]))].sort();
console.log(`plugin | ${LEADS.map((L) => `${L / 1000}s`).join(" | ")}`);
for (const id of ids) console.log(`${id} | ${LEADS.map((L) => {
  const e = rows[L].byPlugin.get(id);
  return e ? `${((100 * e[0]) / e[1]).toFixed(0)}% of ${e[1]}` : "-";
}).join(" | ")}`);
