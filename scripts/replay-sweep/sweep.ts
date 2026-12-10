/**
 * Offline sweep of the game data through the site's replay3d code: every map square, npc, item, seq,
 * spot anim, interface, texture, sound effect and music track, loaded from the split cache on disk.
 * Failures (exceptions, logged loader errors, empty or degenerate output, timing outliers) are grouped
 * into classes and ranked: out/sweep-<stamp>/index.html and results.json. Usage in README.md.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderReport } from './report.ts';
import type { Failure, JobResult, Kind } from './worker.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Cheapest kinds first, so a run cut short (checkpoints every minute) still covers the most. */
const ALL_KINDS: Kind[] = ['texture', 'sound', 'spotanim', 'seq', 'interface', 'item', 'npc', 'loc', 'map', 'music'];
/** Ids a worker takes at a time, per kind (the heavy kinds in small chunks, so the load spreads). */
const CHUNK: Record<Kind, number> = { map: 4, music: 4, loc: 200, npc: 100, item: 200, seq: 200, spotanim: 200, interface: 10, texture: 50, sound: 200 };
/** A time past which an id is slow whatever the rest of its kind takes (ms). */
const SLOW_MS: Record<Kind, number> = { map: 5000, music: 10000, loc: 500, npc: 500, item: 500, seq: 1000, spotanim: 250, interface: 1000, texture: 100, sound: 2000 };
const SYNTH_EVERY = Math.max(1, Number(process.env.SWEEP_SYNTH_EVERY ?? 50));
const CHUNK_TIMEOUT_MS = 10 * 60_000;
const RECYCLE_RSS = 2.5 * 1024 ** 3;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const kinds = (arg('kinds')?.split(',') as Kind[] | undefined) ?? ALL_KINDS;
const every = Math.max(1, Number(arg('every') ?? 1));
const limit = Number(arg('limit') ?? 0);
const WORKERS = Math.min(4, Math.max(1, Number(process.env.WORKERS ?? 4)));
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = path.resolve(arg('out') ?? path.join(HERE, 'out', `sweep-${stamp}`));
if (!process.env.OSRS_CACHE_DIR) process.env.OSRS_CACHE_DIR = path.resolve('.osrs-cache');

interface Chunk {
  kind: Kind;
  ids: number[];
  /** Re-sent one id at a time after a worker died on it. */
  retry?: boolean;
}

interface Slot {
  proc: ChildProcess;
  busy: Chunk | null;
  timer?: NodeJS.Timeout;
  ready: Promise<void>;
}

function spawn(): Slot {
  const proc = fork(path.join(HERE, 'worker.ts'), [], { execArgv: ['--import', 'tsx', '--max-old-space-size=4096'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  let ok!: () => void;
  const ready = new Promise<void>((r) => (ok = r));
  proc.once('message', () => ok());
  return { proc, busy: null, ready };
}

function ask<T>(slot: Slot, msg: unknown): Promise<T> {
  return new Promise((resolve) => {
    slot.proc.once('message', (m) => resolve(m as T));
    slot.proc.send(msg as never);
  });
}

async function main(): Promise<void> {
  // A dev tool on a shared machine: lowest priority (nice 19), which the workers inherit.
  try {
    os.setPriority(19);
  } catch {
    /* not allowed here: normal priority */
  }
  mkdirSync(outDir, { recursive: true });
  console.log(`[replay-sweep] cache ${process.env.OSRS_CACHE_DIR}, ${WORKERS} workers, out ${outDir}`);
  const t0 = Date.now();

  // What there is to sweep.
  const lister = spawn();
  await lister.ready;
  const totals: Record<string, number> = {};
  const queue: Chunk[] = [];
  const sampled: Record<string, string> = {};
  for (const kind of kinds) {
    const { list } = await ask<{ list: number[] }>(lister, { kind, list: true });
    totals[kind] = list.length;
    let ids = list.filter((_, i) => i % every === 0);
    if (limit > 0) ids = ids.slice(0, limit);
    if (ids.length < list.length) sampled[kind] = `${ids.length} of ${list.length} (every ${every}${limit ? `, first ${limit}` : ''})`;
    for (let i = 0; i < ids.length; i += CHUNK[kind]) queue.push({ kind, ids: ids.slice(i, i + CHUNK[kind]) });
  }
  lister.proc.kill();
  // Heavy chunks spread through the run rather than all at the start.
  queue.sort((a, b) => ALL_KINDS.indexOf(a.kind) - ALL_KINDS.indexOf(b.kind));
  const planned = queue.reduce((n, c) => n + c.ids.length, 0);
  console.log(`[replay-sweep] ${planned} ids: ${kinds.map((k) => `${k} ${totals[k]}`).join(', ')}`);

  const results: Record<string, JobResult[]> = Object.fromEntries(kinds.map((k) => [k, []]));
  let done = 0;
  let crashes = 0;
  let lastLog = 0;
  let lastSave = Date.now();
  /** Writes the report (also mid-run, as a checkpoint: a killed run still leaves what it found). */
  const save = (partial: boolean) => {
    const copy = Object.fromEntries(Object.entries(results).map(([k, rs]) => [k, rs.map((r) => ({ ...r, f: [...r.f] }))]));
    const report = aggregate(copy, totals, sampled, (Date.now() - t0) / 1000, crashes);
    if (partial) report.partial = `${done} of ${planned} ids swept when written`;
    writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(report, null, 1));
    writeFileSync(path.join(outDir, 'index.html'), renderReport(report));
    return report;
  };
  // Stopped (Ctrl-C, a timeout's SIGTERM): write what there is, then go.
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.once(sig, () => {
      save(true);
      process.exit(130);
    });

  const runSlot = async (slot: Slot): Promise<void> => {
    for (;;) {
      const chunk = queue.shift();
      if (!chunk) {
        slot.proc.kill();
        return;
      }
      await slot.ready;
      slot.busy = chunk;
      const answer = await new Promise<{ results: JobResult[]; rss: number } | { died: string }>((resolve) => {
        const onExit = (code: number | null, sig: string | null) => resolve({ died: sig ?? `exit ${code}` });
        slot.proc.once('exit', onExit);
        slot.timer = setTimeout(() => {
          slot.proc.kill('SIGKILL');
        }, CHUNK_TIMEOUT_MS * (chunk.retry ? 1 : Math.max(1, chunk.ids.length / CHUNK[chunk.kind])));
        slot.proc.once('message', (m) => {
          slot.proc.off('exit', onExit);
          resolve(m as { results: JobResult[]; rss: number });
        });
        slot.proc.send({ kind: chunk.kind, ids: chunk.ids });
      });
      clearTimeout(slot.timer);
      slot.busy = null;
      if ('died' in answer) {
        crashes++;
        if (chunk.ids.length > 1) {
          // Find the id it died on: send each again alone.
          for (const id of chunk.ids) queue.unshift({ kind: chunk.kind, ids: [id], retry: true });
        } else {
          const f: Failure = { c: `worker died or timed out (${answer.died.startsWith('SIG') ? answer.died : 'exit'})`, m: answer.died };
          results[chunk.kind].push({ id: chunk.ids[0], ms: NaN, f: [f] });
          done++;
        }
        Object.assign(slot, spawn());
        continue;
      }
      results[chunk.kind].push(...answer.results);
      done += answer.results.length;
      if (answer.rss > RECYCLE_RSS) {
        slot.proc.kill();
        Object.assign(slot, spawn());
      }
      if (Date.now() - lastSave > 60_000) {
        lastSave = Date.now();
        save(true);
      }
      if (Date.now() - lastLog > 15_000) {
        lastLog = Date.now();
        const s = ((Date.now() - t0) / 1000).toFixed(0);
        console.log(`[replay-sweep] ${done}/${planned} (${((done / planned) * 100).toFixed(1)}%) ${s}s, at ${chunk.kind}, ${crashes} worker deaths`);
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, () => runSlot(spawn())));

  const report = save(false);
  console.log(`[replay-sweep] done in ${report.seconds.toFixed(0)} s: ${path.join(outDir, 'index.html')}`);
  for (const c of report.classes.slice(0, 15)) console.log(`  ${String(c.count).padStart(6)}  ${c.kind} | ${c.cls}  e.g. ${c.examples.slice(0, 5).map((e) => e.label).join(', ')}`);
}

export interface ClassRow {
  kind: Kind;
  cls: string;
  count: number;
  examples: { id: number; label: string; detail: string }[];
}

export interface KindRow {
  kind: Kind;
  inCache: number;
  swept: number;
  passed: number;
  failed: number;
  skipped: Record<string, number>;
  ms: { p50: number; p95: number; p99: number; max: number; total: number };
  sampled?: string;
}

export interface SweepReport {
  at: string;
  seconds: number;
  cacheDir: string;
  workers: number;
  workerDeaths: number;
  kinds: KindRow[];
  classes: ClassRow[];
  /** Set on a checkpoint written mid-run. */
  partial?: string;
  /** What the run left out on purpose. */
  notes: string[];
}

/** A map square's group as its square and world tiles; other kinds as their id. */
export function labelOf(kind: Kind, id: number): string {
  if (kind === 'map') return `${id >> 8}_${id & 0xff} (${(id >> 8) * 64},${(id & 0xff) * 64})`;
  return String(id);
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export function aggregate(results: Record<string, JobResult[]>, totals: Record<string, number>, sampled: Record<string, string>, seconds: number, deaths: number): SweepReport {
  const classes = new Map<string, ClassRow>();
  const add = (kind: Kind, cls: string, id: number, detail: string) => {
    const k = `${kind}\u0000${cls}`;
    let row = classes.get(k);
    if (!row) classes.set(k, (row = { kind, cls, count: 0, examples: [] }));
    row.count++;
    if (row.examples.length < 25) row.examples.push({ id, label: labelOf(kind, id), detail });
  };
  const kinds: KindRow[] = [];
  for (const [kind, rs] of Object.entries(results) as [Kind, JobResult[]][]) {
    const times = rs.map((r) => r.ms).filter(Number.isFinite).sort((a, b) => a - b);
    const ms = { p50: pct(times, 0.5), p95: pct(times, 0.95), p99: pct(times, 0.99), max: times.at(-1) ?? 0, total: times.reduce((a, b) => a + b, 0) };
    const slow = Math.max(ms.p99 * 5, SLOW_MS[kind]);
    const skipped: Record<string, number> = {};
    let passed = 0;
    let failed = 0;
    for (const r of rs) {
      if (r.ms > slow) r.f.push({ c: `slow (> ${Math.round(slow)} ms)`, m: `${Math.round(r.ms)} ms` });
      if (r.f.length) {
        failed++;
        for (const f of r.f) add(kind, f.c, r.id, f.m);
      } else if (r.skip) skipped[r.skip] = (skipped[r.skip] ?? 0) + 1;
      else passed++;
    }
    kinds.push({ kind, inCache: totals[kind] ?? 0, swept: rs.length, passed, failed, skipped, ms, sampled: sampled[kind] });
  }
  for (const row of classes.values()) row.examples.sort((a, b) => a.id - b.id);
  return {
    at: new Date().toISOString(),
    seconds,
    cacheDir: process.env.OSRS_CACHE_DIR ?? '',
    workers: WORKERS,
    workerDeaths: deaths,
    kinds,
    classes: [...classes.values()].sort((a, b) => b.count - a.count),
    notes: [`sound and music: every effect and track decoded; synthesised/rendered for 1 in ${SYNTH_EVERY} ids (SWEEP_SYNTH_EVERY)`],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('[replay-sweep]', e);
    process.exit(1);
  });
}
