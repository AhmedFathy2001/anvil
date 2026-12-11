/**
 * What a replay problem report may say, and how reports fold together (pure: no database, no `@/`
 * imports, so the client collector and the tests share it).
 *
 * Two kinds of report reach /api/replays/problems:
 *  - automatic: the viewer noticed something itself (lib/replay3d/problems.ts), in small batches,
 *    folded into one row per class + key + map square with a count (lib/replayProblems);
 *  - a viewer's own "Something looks wrong", with a reason, a note, where they were and a small
 *    screenshot (signed-in only).
 *
 * Everything is untrusted: every field is checked and capped here, unknown fields are dropped, and
 * nothing beyond the signed-in user id (added by the server, never read from the body) identifies
 * anyone.
 */

/** Automatic problem classes. A class names a kind of failure; the key says which (an id, a bucket). */
export const PROBLEM_CLASSES = [
  'exception',
  'file_missing',
  'file_not_prefetched',
  'model_failed',
  'texture_failed',
  'minimap_failed',
  'interface_unknown',
  'interface_model_failed',
  'actor_no_model',
  'spotanim_failed',
  'nan_camera',
  'context_lost',
  'slow_frames',
  'load_failed',
  'load_time',
  'seek_time',
  'hitsplat_fallback',
  'scene_area_cap',
] as const;
export type ProblemClass = (typeof PROBLEM_CLASSES)[number];

export const PROBLEM_CLASS_LABEL: Record<ProblemClass, string> = {
  exception: 'Errors on a replay page',
  file_missing: 'Game files the cache did not have',
  file_not_prefetched: 'Game files read before they were fetched',
  model_failed: 'Models that would not build',
  texture_failed: 'Textures that would not load',
  minimap_failed: 'Minimaps that would not draw',
  interface_unknown: 'Interface pieces of an unknown kind',
  interface_model_failed: 'Interface models that would not draw',
  actor_no_model: 'Players and NPCs drawn with no model',
  spotanim_failed: 'Graphics (spot anims) that would not build',
  nan_camera: 'Camera lost (not a number)',
  context_lost: 'WebGL context lost',
  slow_frames: 'Sustained slow frames (under 10 fps)',
  load_failed: 'Replays that failed to load',
  load_time: 'Load times',
  seek_time: 'Seek times',
  hitsplat_fallback: 'Hitsplats drawn as plain circles (type or sprites missing)',
  scene_area_cap: 'Replays with more places than the viewer builds maps for (shown without a map)',
};

/** Reasons a viewer can pick in "Something looks wrong". */
export const VIEWER_REASONS = ['wrong_model', 'wrong_place', 'missing_thing', 'interface_wrong', 'slow', 'other'] as const;
export type ViewerReason = (typeof VIEWER_REASONS)[number];

export const VIEWER_REASON_LABEL: Record<ViewerReason, string> = {
  wrong_model: 'Something has the wrong model or colours',
  wrong_place: 'Something is in the wrong place',
  missing_thing: 'Something is missing',
  interface_wrong: 'The interface looks wrong',
  slow: 'It plays slowly or stutters',
  other: 'Something else',
};

export const PROBLEM_KEY_MAX = 120;
export const PROBLEM_DETAIL_MAX = 300;
export const MAX_ITEMS_PER_BATCH = 40;
/** A whole automatic batch, as sent (bytes of JSON). */
export const MAX_BATCH_BYTES = 24 * 1024;
export const NOTE_MAX = 500;
/** The screenshot as sent: a JPEG data URL, at most this many bytes once decoded. */
export const SHOT_MAX_BYTES = 200 * 1024;
/** A whole viewer report, as sent (the screenshot's base64 is most of it). */
export const MAX_REPORT_BYTES = Math.ceil((SHOT_MAX_BYTES * 4) / 3) + 8 * 1024;
/** Rows and reports older than this are pruned (lib/replayProblems pruneReplayProblems). */
export const RETENTION_DAYS = 30;

/** One automatic problem as the client sends it. */
export interface ProblemItem {
  c: ProblemClass;
  k: string;
  n: number;
  /** A sample detail (an error message and its frame), short. */
  d?: string;
  /** Map square, -1 unknown. */
  area: number;
  /** Position in the recording, ms. */
  at?: number;
  /** Clip replay id / recorded session id. */
  r?: number;
  s?: number;
}

/** The page's coarse context, sent with each batch and each report. */
export interface ProblemContext {
  surface: 'viewer' | 'session' | 'studio';
  browser: string;
  gpu: string;
  device: 'low' | 'mid' | 'high' | 'unknown';
  /** The replay format version (the replay's `v`). */
  format?: number;
  /** The plugin version that recorded it, when the recording says. */
  plugin?: string;
}

const SURFACES = new Set(['viewer', 'session', 'studio']);
const DEVICES = new Set(['low', 'mid', 'high', 'unknown']);
/** Coarse browser families: anything else is "other". */
export const BROWSERS = ['chrome', 'edge', 'firefox', 'safari', 'opera', 'samsung', 'other'] as const;
/** Coarse GPU families from the WebGL renderer string: never the full string. */
export const GPUS = ['nvidia', 'amd', 'intel', 'apple', 'qualcomm', 'arm', 'imagination', 'software', 'other', 'unknown'] as const;
const CLASS_SET = new Set<string>(PROBLEM_CLASSES);
const REASON_SET = new Set<string>(VIEWER_REASONS);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;
const MAX_ID = 2_147_483_647;
/** Map squares: x and y each 0..255. */
const MAX_AREA = 0xffff;
/** Positions: a recorded session is at most a day long. */
const MAX_AT = 24 * 3_600_000;

/** Printable text only, trimmed and capped (no control characters, no newlines beyond spaces). */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** The browser family from a user agent (coarse on purpose: no version, no platform). */
export function browserFamily(ua: string): (typeof BROWSERS)[number] {
  const u = ua.toLowerCase();
  if (u.includes('samsungbrowser')) return 'samsung';
  if (u.includes('edg/')) return 'edge';
  if (u.includes('opr/') || u.includes('opera')) return 'opera';
  if (u.includes('firefox/') || u.includes('fxios')) return 'firefox';
  if (u.includes('chrome/') || u.includes('crios') || u.includes('chromium')) return 'chrome';
  if (u.includes('safari/')) return 'safari';
  return 'other';
}

/** The GPU family from WebGL's renderer string (null/empty: unknown). */
export function gpuFamily(renderer: string | null | undefined): (typeof GPUS)[number] {
  if (!renderer) return 'unknown';
  const r = renderer.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|microsoft basic/.test(r)) return 'software';
  if (/nvidia|geforce|quadro|rtx|gtx/.test(r)) return 'nvidia';
  if (/\bamd\b|radeon|ati /.test(r)) return 'amd';
  if (/intel|iris|uhd graphics|hd graphics/.test(r)) return 'intel';
  if (/apple|\bm[1-9]\b/.test(r)) return 'apple';
  if (/adreno|qualcomm/.test(r)) return 'qualcomm';
  if (/mali|arm/.test(r)) return 'arm';
  if (/powervr|imagination/.test(r)) return 'imagination';
  return 'other';
}

/** A coarse device class from core count and memory (GB, when the browser says). */
export function deviceClass(cores: number | undefined, memoryGb: number | undefined): ProblemContext['device'] {
  if (!cores && !memoryGb) return 'unknown';
  const c = cores ?? 4;
  const m = memoryGb ?? 4;
  if (c <= 2 || m <= 2) return 'low';
  if (c >= 8 && m >= 8) return 'high';
  return 'mid';
}

/** A time in one of a few buckets (load and seek times are stored as counts per bucket). */
export function timeBucket(ms: number, edges: readonly number[]): string {
  for (const e of edges) if (ms < e) return `<${e >= 1000 ? `${e / 1000}s` : `${e}ms`}`;
  const last = edges[edges.length - 1];
  return `>=${last >= 1000 ? `${last / 1000}s` : `${last}ms`}`;
}
export const LOAD_EDGES = [3_000, 8_000, 20_000, 60_000] as const;
export const SEEK_EDGES = [250, 1_000, 3_000, 10_000] as const;

export function parseContext(v: unknown): ProblemContext | null {
  if (!isObj(v)) return null;
  if (typeof v.surface !== 'string' || !SURFACES.has(v.surface)) return null;
  const browser = typeof v.browser === 'string' && (BROWSERS as readonly string[]).includes(v.browser) ? v.browser : 'other';
  const gpu = typeof v.gpu === 'string' && (GPUS as readonly string[]).includes(v.gpu) ? v.gpu : 'unknown';
  const device = typeof v.device === 'string' && DEVICES.has(v.device) ? (v.device as ProblemContext['device']) : 'unknown';
  const out: ProblemContext = { surface: v.surface as ProblemContext['surface'], browser, gpu, device };
  const format = int(v.format, 0, 1000);
  if (format != null) out.format = format;
  // A version string only: digits, dots and a short tag.
  if (typeof v.plugin === 'string' && /^[0-9][0-9A-Za-z.+-]{0,23}$/.test(v.plugin)) out.plugin = v.plugin;
  return out;
}

export function parseItem(v: unknown): ProblemItem | null {
  if (!isObj(v)) return null;
  if (typeof v.c !== 'string' || !CLASS_SET.has(v.c)) return null;
  const k = cleanText(v.k, PROBLEM_KEY_MAX);
  if (!k) return null;
  const n = int(v.n, 1, 1_000_000);
  if (n == null) return null;
  const item: ProblemItem = { c: v.c as ProblemClass, k, n, area: int(v.area, 0, MAX_AREA) ?? -1 };
  const d = cleanText(v.d, PROBLEM_DETAIL_MAX);
  if (d) item.d = d;
  const at = int(v.at, 0, MAX_AT);
  if (at != null) item.at = at;
  const r = int(v.r, 1, MAX_ID);
  if (r != null) item.r = r;
  const s = int(v.s, 1, MAX_ID);
  if (s != null) item.s = s;
  return item;
}

export interface ProblemBatch {
  items: ProblemItem[];
  ctx: ProblemContext;
}

/** An automatic batch: its context and up to MAX_ITEMS_PER_BATCH valid items (bad ones dropped). */
export function parseBatch(v: unknown): ProblemBatch | null {
  if (!isObj(v) || !Array.isArray(v.items)) return null;
  const ctx = parseContext(v.ctx);
  if (!ctx) return null;
  const items: ProblemItem[] = [];
  for (const raw of v.items.slice(0, MAX_ITEMS_PER_BATCH)) {
    const it = parseItem(raw);
    if (it) items.push(it);
  }
  return items.length ? { items, ctx } : null;
}

/** One stored row's worth: class, key and area, with the summed count and the newest sample. */
export interface FoldedProblem {
  kind: ProblemClass;
  key: string;
  area: number;
  count: number;
  sample: ProblemSample;
}

export interface ProblemSample extends ProblemContext {
  detail?: string;
  at?: number;
  replayId?: number;
  sessionId?: number;
  userId?: number;
  site?: string;
}

/**
 * Folds a batch into one entry per (class, key, area): a single upsert can't name one row twice,
 * and a client that sent the same thing twice in a batch is counted, not stored twice.
 */
export function foldBatch(batch: ProblemBatch, extra: { userId?: number | null; site?: string } = {}): FoldedProblem[] {
  const out = new Map<string, FoldedProblem>();
  for (const it of batch.items) {
    const id = `${it.c}\u0000${it.k}\u0000${it.area}`;
    const sample: ProblemSample = { ...batch.ctx };
    if (it.d) sample.detail = it.d;
    if (it.at != null) sample.at = it.at;
    if (it.r) sample.replayId = it.r;
    if (it.s) sample.sessionId = it.s;
    if (extra.userId) sample.userId = extra.userId;
    if (extra.site) sample.site = extra.site;
    const f = out.get(id);
    if (f) {
      f.count = Math.min(1_000_000_000, f.count + it.n);
      f.sample = sample;
    } else out.set(id, { kind: it.c, key: it.k, area: it.area, count: it.n, sample });
  }
  return [...out.values()];
}

export interface CameraSnap {
  x: number;
  y: number;
  z: number;
  /** Where it looks, a unit vector. */
  dx: number;
  dy: number;
  dz: number;
  fov: number;
}

export interface ViewerReport {
  reason: ViewerReason;
  note: string;
  ctx: ProblemContext;
  replayId?: number;
  sessionId?: number;
  at?: number;
  area: number;
  camera?: CameraSnap;
  /** The screenshot's JPEG bytes (checked: JPEG, size capped). */
  shot?: Uint8Array;
}

const finite = (v: unknown, lim: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v * 1000) / 1000 : undefined;

export function parseCamera(v: unknown): CameraSnap | undefined {
  if (!isObj(v)) return undefined;
  const vals = [finite(v.x, 1e6), finite(v.y, 1e6), finite(v.z, 1e6), finite(v.dx, 2), finite(v.dy, 2), finite(v.dz, 2), finite(v.fov, 180)];
  if (vals.some((x) => x === undefined)) return undefined;
  const [x, y, z, dx, dy, dz, fov] = vals as number[];
  return { x, y, z, dx, dy, dz, fov };
}

/** A JPEG data URL's bytes, or null when it isn't one or is too big. */
export function decodeShot(v: unknown, maxBytes = SHOT_MAX_BYTES): Uint8Array | null {
  if (typeof v !== 'string') return null;
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
  if (!m) return null;
  // Checked before decoding: a base64 string 4/3 the size of the cap is all that can fit.
  if (m[1].length > Math.ceil((maxBytes * 4) / 3) + 4) return null;
  let bin: string;
  try {
    bin = atob(m[1]);
  } catch {
    return null;
  }
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  if (bytes.length < 4 || bytes.length > maxBytes) return null;
  // A JPEG starts with SOI and a marker.
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  return bytes;
}

/** A viewer's report, checked; `error` says what was wrong with it. */
export function parseViewerReport(v: unknown): { report: ViewerReport } | { error: string } {
  if (!isObj(v)) return { error: 'Bad report' };
  if (typeof v.reason !== 'string' || !REASON_SET.has(v.reason)) return { error: 'Pick what looks wrong' };
  const ctx = parseContext(v.ctx);
  if (!ctx) return { error: 'Bad report' };
  const replayId = int(v.replayId, 1, MAX_ID);
  const sessionId = int(v.sessionId, 1, MAX_ID);
  if (replayId == null && sessionId == null) return { error: 'Which replay is this about?' };
  const report: ViewerReport = { reason: v.reason as ViewerReason, note: cleanText(v.note, NOTE_MAX), ctx, area: int(v.area, 0, MAX_AREA) ?? -1 };
  if (replayId != null) report.replayId = replayId;
  if (sessionId != null) report.sessionId = sessionId;
  const at = int(v.at, 0, MAX_AT);
  if (at != null) report.at = at;
  const camera = parseCamera(v.camera);
  if (camera) report.camera = camera;
  if (v.shot != null) {
    const shot = decodeShot(v.shot);
    if (!shot) return { error: 'The screenshot was not a small JPEG' };
    report.shot = shot;
  }
  return { report };
}

/** A map square id from a world tile. */
export function areaOf(tileX: number, tileY: number): number {
  if (!Number.isFinite(tileX) || !Number.isFinite(tileY) || tileX < 0 || tileY < 0) return -1;
  const rx = Math.floor(tileX) >> 6;
  const ry = Math.floor(tileY) >> 6;
  return rx > 255 || ry > 255 ? -1 : (rx << 8) | ry;
}

/** "50, 53" for a map square id (staff reading), with its south-west tile. */
export function areaLabel(area: number): string {
  if (area < 0) return 'Unknown area';
  return `Square ${area >> 8}, ${area & 0xff} (from tile ${(area >> 8) << 6}, ${(area & 0xff) << 6})`;
}

/**
 * Where a staff link opens the recording: a clip replay at the position (the studio reads `?t=` in
 * seconds). Recorded sessions are only ever shown to the player who recorded them, so they get none.
 */
export function replayLink(s: { replayId?: number; sessionId?: number; at?: number }): string | null {
  if (!s.replayId) return null;
  const t = s.at ? Math.max(0, Math.floor(s.at / 1000)) : 0;
  return `/replay/${s.replayId}${t > 0 ? `?t=${t}` : ''}`;
}

/**
 * A request body as text, refused (null) past `max` bytes: by its declared length first, then while
 * reading, so a body that lies about its length is cut off rather than buffered whole.
 */
export async function readCappedText(req: { headers: { get(n: string): string | null }; body: ReadableStream<Uint8Array> | null }, max: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Rate limits (lib/rate-limit, per hour unless said): automatic batches and viewers' reports. */
export const LIMITS = {
  batchPerUser: 60,
  batchPerIp: 30,
  reportPerUserHour: 6,
  reportPerUserDay: 20,
  reportPerIp: 20,
} as const;
