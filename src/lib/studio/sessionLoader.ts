/**
 * The session player's buffer, the running half (lib/studio/sessionBuffer has the rules): fetches a
 * recorded session's stored chunks (/api/replays/sessions/:id/chunks/:seq, gzipped JSON as plain
 * bytes), a few at a time, nearest the playhead first, decodes them off the page's thread (a small
 * worker: gunzip and JSON.parse) and keeps them. Any stretch whose chunks are all held is joined here
 * (lib/replaySessionRules assembleWindow, as the server's window read does), so the player builds it
 * without waiting on the network. A session past WHOLE_MAX_BYTES is held as a window around the
 * playhead instead, the rest let go of. Browser only.
 */
import { decodeTape, decodeTapeSource, tapeVersion } from '@/lib/reelTape';
import { settingsRef } from '@/lib/replay3d/imageRefs';
import { assembleWindow, WINDOW_LEAD_MS, type LooseReplay } from '@/lib/replaySessionRules';
import type { Replay3D } from '@/lib/replay3d';

import { FETCH_AT_ONCE, bufferedRanges, chunksIn, keepRange, readsWhole, stretchHeld, toCancel, toEvict, toFetch, wantedChunks, type BufferChunk } from './sessionBuffer';

/** A chunk that failed to come tries again after this long (doubling), up to this many times. */
const RETRY_MS = 1_000;
const RETRIES = 4;
/** Stretches joined and kept (each the replay one built view plays; the views hold their own too). */
const JOINED_MAX = 6;

type Decoded = { v: number; frames: unknown[][]; looks?: Record<string, unknown> };

/**
 * The worker's whole source: gunzips, parses and decodes one chunk by the version it names (lib/reelTape
 * decodeTape, its own source, written to need nothing from outside), answering with the replay or why not.
 */
const WORKER_SRC = `${decodeTapeSource()}
self.onmessage = async (e) => {
  const { id, buf } = e.data;
  try {
    const text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    const j = JSON.parse(text);
    const r = decodeTape(j && typeof j === 'object' ? j.v : null, j);
    if (!r) throw new Error('not a replay');
    self.postMessage({ id, r, raw: text.length });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};`;

/** Decodes chunks in a worker when the browser has one (and DecompressionStream), else here. */
class Decoder {
  private worker: Worker | null = null;
  private next = 1;
  private waiting = new Map<number, { ok: (v: { r: Decoded; raw: number }) => void; fail: (e: Error) => void }>();
  constructor() {
    try {
      if (typeof Worker !== 'undefined' && typeof DecompressionStream !== 'undefined') {
        const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
        this.worker = new Worker(url);
        URL.revokeObjectURL(url);
        this.worker.onmessage = (e: MessageEvent<{ id: number; r?: Decoded; raw?: number; error?: string }>) => {
          const w = this.waiting.get(e.data.id);
          if (!w) return;
          this.waiting.delete(e.data.id);
          if (e.data.r) w.ok({ r: e.data.r, raw: e.data.raw ?? 0 });
          else w.fail(new Error(e.data.error ?? 'decode failed'));
        };
      }
    } catch {
      this.worker = null;
    }
  }
  decode(buf: ArrayBuffer): Promise<{ r: Decoded; raw: number }> {
    if (this.worker) {
      const id = this.next++;
      return new Promise((ok, fail) => {
        this.waiting.set(id, { ok, fail });
        this.worker!.postMessage({ id, buf }, [buf]);
      });
    }
    return (async () => {
      const text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      const j: unknown = JSON.parse(text);
      const r = decodeTape(tapeVersion(j), j);
      if (!r) throw new Error('not a replay');
      return { r: r as Decoded, raw: text.length };
    })();
  }
  dispose() {
    this.worker?.terminate();
    for (const w of this.waiting.values()) w.fail(new Error('gone'));
    this.waiting.clear();
  }
}

export interface LoaderOptions {
  /** Where a chunk is fetched from (tests and the harness stand in). */
  url?: (seq: number) => string;
  fetchImpl?: typeof fetch;
  atOnce?: number;
  /** Where the settings chunks name by hash are fetched from (lib/reelTape `{"$rl": hash}`). */
  settingsUrl?: (hashes: string[]) => string;
}

/** The settings hashes a chunk's frames name. */
function settingsRefs(r: LooseReplay): string[] {
  const out: string[] = [];
  for (const f of r.frames) {
    const ui = f[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) continue;
    const h = settingsRef((ui as Record<string, unknown>).rl);
    if (h) out.push(h);
  }
  return out;
}

/**
 * A chunk with the settings it names put in (a copy where any are named): a value not held (yet, or never
 * uploaded) is left out, so the settings stay as they were.
 */
export function withSettings(r: LooseReplay, values: ReadonlyMap<string, unknown>): LooseReplay {
  if (!settingsRefs(r).length) return r;
  const frames = r.frames.map((f) => {
    const ui = f[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) return f;
    const h = settingsRef((ui as Record<string, unknown>).rl);
    if (!h) return f;
    const u = { ...(ui as Record<string, unknown>) };
    if (values.has(h)) u.rl = values.get(h);
    else delete u.rl;
    const g = [...f];
    g[5] = u;
    return g;
  });
  return { ...r, frames };
}

export interface LoaderStats {
  /** Chunks held, of all. */
  held: number;
  total: number;
  /** Stored (gzipped) bytes fetched, and the JSON they decoded to (characters). */
  fetchedBytes: number;
  decodedChars: number;
  /** Time spent decoding, all chunks (in the worker when there is one). */
  decodeMs: number;
}

export class SessionLoader {
  /** Whether the whole session is fetched and kept (else a window around the playhead). */
  readonly whole: boolean;
  private held = new Map<number, { r: LooseReplay; bytes: number; raw: number; usedAt: number }>();
  private inFlight = new Map<number, AbortController>();
  private failures = new Map<number, { n: number; until: number }>();
  private joined = new Map<string, Replay3D>();
  private listeners = new Set<() => void>();
  private decoder = new Decoder();
  private disposed = false;
  private at = { playhead: 0, speed: 1, must: null as { from: number; to: number } | null };
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  readonly stats: LoaderStats;
  private readonly url: (seq: number) => string;
  private readonly fetchImpl: typeof fetch;
  private readonly atOnce: number;
  private readonly settingsUrl: (hashes: string[]) => string;
  /** The settings chunks name, by hash, and those already asked for (each asked once). */
  private settings = new Map<string, unknown>();
  private settingsAsked = new Set<string>();

  constructor(
    readonly sessionId: number,
    private chunks: BufferChunk[],
    private durationMs: number,
    /** The session's start (epoch ms): chunks' ticks carry wall-clock ms. */
    readonly startMs: number,
    opts: LoaderOptions = {},
  ) {
    this.whole = readsWhole(chunks);
    this.url = opts.url ?? ((seq) => `/api/replays/sessions/${sessionId}/chunks/${seq}`);
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.atOnce = opts.atOnce ?? FETCH_AT_ONCE;
    this.settingsUrl = opts.settingsUrl ?? ((hs) => `/api/replays/sessions/${sessionId}/settings?h=${hs.join(',')}`);
    this.stats = { held: 0, total: chunks.length, fetchedBytes: 0, decodedChars: 0, decodeMs: 0 };
  }

  /** Called whenever a chunk comes or goes (the buffered bar, a stretch now buildable). */
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  private changed() {
    for (const cb of this.listeners) cb();
  }

  /** A live session grew: its new chunks join the list (and the whole-or-window choice stays). */
  setChunks(chunks: BufferChunk[], durationMs: number) {
    this.chunks = chunks;
    this.durationMs = durationMs;
    this.stats.total = chunks.length;
    // A stretch joined before its last chunk came is joined again.
    this.joined.clear();
    this.pump();
  }

  /** Where the playhead is, how fast it goes, and the stretch the player must have next (fetched first). */
  update(playhead: number, speed: number, must: { from: number; to: number } | null) {
    this.at = { playhead, speed, must };
    this.pump();
  }

  /** The buffered stretches (offsets from the start), for the timeline. */
  ranges(): [number, number][] {
    return bufferedRanges(this.chunks, new Set(this.held.keys()));
  }

  /** Whether `from`..`to` can be joined now (every chunk reaching it held). */
  has(from: number, to: number): boolean {
    return stretchHeld(this.chunks, new Set(this.held.keys()), from, to);
  }

  /**
   * The stretch `from`..`to` as one replay (the same one each time it is asked for while held, the last
   * JOINED_MAX of them), or null while a chunk of it is still to come.
   */
  stretch(from: number, to: number, keep = true): Replay3D | null {
    const key = `${from}-${to}`;
    const hit = this.joined.get(key);
    if (hit) {
      this.joined.delete(key);
      this.joined.set(key, hit);
      return hit;
    }
    if (!this.has(from, to)) return null;
    const now = performance.now();
    // The chunks of the minute before it too, those held (its lead: the plugin redraws' memory, never drawn).
    const window = new Set(chunksIn(this.chunks, from, to).map((c) => c.seq));
    const parts = chunksIn(this.chunks, from - WINDOW_LEAD_MS, to)
      .filter((c) => window.has(c.seq) || this.held.has(c.seq))
      .map((c) => {
        const h = this.held.get(c.seq)!;
        h.usedAt = now;
        return withSettings(h.r, this.settings);
      });
    const r = assembleWindow(parts, this.startMs + from, this.startMs + to, -Infinity, false, WINDOW_LEAD_MS) as Replay3D | null;
    if (!r) return null;
    // Kept unless asked for once only (warming its game data): a view built from it is handed the same one.
    if (!keep) return r;
    this.joined.set(key, r);
    while (this.joined.size > JOINED_MAX) this.joined.delete(this.joined.keys().next().value!);
    return r;
  }

  private pump() {
    if (this.disposed) return;
    const { playhead, speed, must } = this.at;
    const wanted = wantedChunks(this.chunks, playhead, speed, this.durationMs, must, this.whole);
    for (const seq of toCancel(new Set(this.inFlight.keys()), wanted)) {
      this.inFlight.get(seq)?.abort();
      this.inFlight.delete(seq);
    }
    const now = performance.now();
    const ready = wanted.filter((c) => (this.failures.get(c.seq)?.until ?? 0) <= now && (this.failures.get(c.seq)?.n ?? 0) <= RETRIES);
    for (const c of toFetch(ready, new Set(this.held.keys()), new Set(this.inFlight.keys()), this.atOnce)) void this.load(c);
    // Some wait out a failure: look again then.
    const later = wanted.map((c) => this.failures.get(c.seq)).filter((f) => f && f.n <= RETRIES && f.until > now);
    if (later.length && !this.retryTimer) {
      const wait = Math.max(50, Math.min(...later.map((f) => f!.until)) - now);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.pump();
      }, wait);
    }
    if (!this.whole) {
      const range = keepRange(playhead, speed, this.durationMs);
      const keep = new Set(chunksIn(this.chunks, range.from, range.to).map((c) => c.seq));
      if (must) for (const c of chunksIn(this.chunks, must.from, must.to)) keep.add(c.seq);
      const gone = toEvict([...this.held.entries()].map(([seq, h]) => ({ seq, bytes: h.bytes, usedAt: h.usedAt })), keep);
      if (gone.length) {
        for (const s of gone) this.held.delete(s);
        this.joined.clear();
        this.stats.held = this.held.size;
        this.changed();
      }
    }
  }

  private async load(c: BufferChunk) {
    const ac = new AbortController();
    this.inFlight.set(c.seq, ac);
    try {
      const res = await this.fetchImpl(this.url(c.seq), { signal: ac.signal });
      if (!res.ok) throw Object.assign(new Error(`chunk ${c.seq}: ${res.status}`), { status: res.status });
      const buf = await res.arrayBuffer();
      this.stats.fetchedBytes += buf.byteLength;
      const t0 = performance.now();
      const { r, raw } = await this.decoder.decode(buf);
      this.stats.decodeMs += performance.now() - t0;
      if (this.disposed || ac.signal.aborted) return;
      this.stats.decodedChars += raw;
      this.held.set(c.seq, { r: r as LooseReplay, bytes: c.bytes || buf.byteLength, raw, usedAt: performance.now() });
      this.askSettings(settingsRefs(r as LooseReplay));
      this.failures.delete(c.seq);
      this.stats.held = this.held.size;
      this.changed();
    } catch (e) {
      if (ac.signal.aborted || this.disposed) return;
      const status = (e as { status?: number }).status;
      const f = this.failures.get(c.seq) ?? { n: 0, until: 0 };
      // Not there (deleted, or never was): no point asking again.
      f.n = status === 404 || status === 401 ? RETRIES + 1 : f.n + 1;
      f.until = performance.now() + RETRY_MS * 2 ** (f.n - 1);
      this.failures.set(c.seq, f);
      this.changed();
    } finally {
      if (this.inFlight.get(c.seq) === ac) this.inFlight.delete(c.seq);
      if (!this.disposed) this.pump();
    }
  }

  /** Fetches settings named and not yet asked for; once they come, stretches are joined again with them. */
  private askSettings(hashes: string[]) {
    const fresh = [...new Set(hashes)].filter((h) => !this.settingsAsked.has(h));
    if (!fresh.length) return;
    for (const h of fresh) this.settingsAsked.add(h);
    void (async () => {
      try {
        const res = await this.fetchImpl(this.settingsUrl(fresh));
        if (!res.ok) return;
        const body = (await res.json()) as { values?: Record<string, unknown> };
        if (this.disposed || !body.values) return;
        for (const [h, v] of Object.entries(body.values)) this.settings.set(h, v);
        this.joined.clear();
        this.changed();
      } catch {
        // Without them the overlays drawn from settings stay off; the replay still plays.
      }
    })();
  }

  /** Whether a chunk of `from`..`to` gave up (after its tries): the stretch can't be built. */
  failed(from: number, to: number): boolean {
    return chunksIn(this.chunks, from, to).some((c) => (this.failures.get(c.seq)?.n ?? 0) > RETRIES);
  }

  /** Tries the chunks that gave up again (the player's Retry). */
  retry() {
    this.failures.clear();
    this.pump();
  }

  dispose() {
    this.disposed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    for (const ac of this.inFlight.values()) ac.abort();
    this.inFlight.clear();
    this.decoder.dispose();
    this.held.clear();
    this.joined.clear();
    this.listeners.clear();
  }
}
