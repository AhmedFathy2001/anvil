/**
 * Recordings uploaded from a file, the pure half (lib/replayFileImport has the database half, /replays the button).
 *
 * Anvil Reel keeps a recording made while signed out on the player's PC (Reel's LocalTapes), one folder per
 * recording: `s<start ms>/` holding `who.txt` (the character's name, then its account hash, one per line), each
 * chunk as `<seq>.<last 0|1>.<raid>_<from ms>_<to ms>.tape` (a gzipped v2 tape, lib/reelTape, exactly what an
 * upload would have sent), and the images and settings its chunks name as `img-<sha256>.png` and `rl-<sha256>.json`.
 * The person picks that folder (or Reel's whole `pending` folder) on /replays and the page sends it chunk by chunk.
 *
 * Nothing in a file is trusted: the site reads each chunk with the same decoders as an upload, checks the names
 * against the tape, and takes only a character the uploader has linked. Even so a file is easy to edit, so a
 * recording any part of which came from a file is marked (`source` 'file') and never counts as proof.
 *
 * Client-safe: no database, no Node.
 */

/** replay_sessions.source / clip_replays.source of anything any part of which came from a file. */
export const FILE_SOURCE = 'file';
/** What the recording page and the list say of one. */
export const FILE_SOURCE_LABEL = 'Uploaded from a file';
export const isFromFile = (source: string | null | undefined): boolean => source === FILE_SOURCE;

/** Reel's chunk file name (LocalTapes.CHUNK). */
const CHUNK_NAME = /^(\d{1,4})\.([01])\.([a-z-]{0,12})_(\d{12,14})_(\d{12,14})\.tape$/;
/** Reel's recording folder (LocalTapes.SESSION). */
const SESSION_DIR = /^s(\d{12,14})$/;
/** An image or settings value a recording's chunks name. */
const ASSET_NAME = /^(img|rl)-([0-9a-f]{64})\.(png|json)$/;

/** The most a chunk file may be: the same as an upload's (lib/replaySessionRules SESSION_CHUNK_MAX_BYTES). */
export const FILE_CHUNK_MAX_BYTES = 512 * 1024;
/** who.txt: a name and a hash. */
export const WHO_MAX_BYTES = 256;
/** Chunk files one recording may hold (lib/replaySessionRules SESSION_MAX_CHUNKS). */
export const FILE_CHUNKS_MAX = 4800;
/** Chunk uploads a person may send a minute, and a day (a 6 h recording is about 480 chunks). */
export const IMPORT_CHUNKS_PER_MIN = 60;
export const IMPORT_CHUNKS_PER_DAY = 6000;
/** The slack allowed between a chunk's name and its ticks (Reel cuts a tick or two either side). */
export const NAME_SLACK_MS = 60_000;
/** A tick this far past the upload is no recording at all. */
export const FUTURE_SLACK_MS = 5 * 60_000;

export interface ChunkName {
  seq: number;
  last: boolean;
  raid: string;
  fromMs: number;
  toMs: number;
}

/** A chunk file's name as Reel writes it, or null. */
export function parseChunkName(name: string): ChunkName | null {
  const m = CHUNK_NAME.exec(name);
  if (!m) return null;
  const fromMs = Number(m[4]);
  const toMs = Number(m[5]);
  if (!Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || toMs < fromMs) return null;
  return { seq: Number(m[1]), last: m[2] === '1', raid: m[3], fromMs, toMs };
}

/** A recording folder's start (epoch ms), or null. */
export function parseSessionDir(name: string): number | null {
  const m = SESSION_DIR.exec(name);
  return m ? Number(m[1]) : null;
}

/** An image or settings file a recording holds, or null. */
export function parseAssetName(name: string): { kind: 'img' | 'rl'; hash: string } | null {
  const m = ASSET_NAME.exec(name);
  if (!m || (m[1] === 'img') !== (m[3] === 'png')) return null;
  return { kind: m[1] as 'img' | 'rl', hash: m[2] };
}

export interface Who {
  rsn: string;
  /** RuneLite's account hash as text (digits, maybe a minus), or null when Reel had none. */
  accountHash: string | null;
}

/** who.txt (name, then account hash), or null when it isn't one. */
export function parseWho(text: string): Who | null {
  if (text.length > WHO_MAX_BYTES) return null;
  const [name = '', hash = ''] = text.split(/\r?\n/);
  const rsn = name.trim();
  const h = hash.trim();
  if (!rsn || rsn.length > 12) return null;
  if (h && !/^-?\d{1,20}$/.test(h)) return null;
  // RuneLite's -1: no account hash known yet.
  return { rsn, accountHash: h && h !== '-1' ? h : null };
}

/**
 * The token the plugin would have sent the chunk under (lib/replaySessionRules parseSessionToken): its recording's
 * start, its number, whether it ends the recording (its own word, or the last one the folder holds, as Reel does),
 * and the raid.
 */
export function fileToken(recAt: number, c: ChunkName, lastHeld: boolean): string {
  return `s${recAt}.${c.seq}.${c.last || lastHeld ? 1 : 0}.${c.raid}`;
}

/**
 * Where to start a recording that came without its folder (single files picked): its first chunk's start. Then
 * it isn't Reel's own key, so the same recording uploaded by Reel later would be a second copy; the site's
 * overlap check (lib/replayFileImport) still refuses a stretch it already holds.
 */
export function fallbackStart(names: readonly ChunkName[]): number | null {
  return names.length ? Math.min(...names.map((n) => n.fromMs)) : null;
}

/** One chunk file checked against its ticks: null when it agrees, else why not (said to the person). */
export function checkChunkTicks(frames: readonly unknown[], name: ChunkName, now: number): string | null {
  if (!frames.length) return 'A chunk has no ticks.';
  for (const f of frames) {
    if (!Array.isArray(f) || f.length < 6 || typeof f[0] !== 'number' || !Number.isFinite(f[0]) || !Array.isArray(f[2])) return 'A chunk isn’t laid out as a recording.';
  }
  const first = (frames[0] as number[])[0];
  const last = (frames[frames.length - 1] as number[])[0];
  if (first < name.fromMs - NAME_SLACK_MS || last > name.toMs + NAME_SLACK_MS) return 'A chunk’s ticks don’t match its file name.';
  if (last > now + FUTURE_SLACK_MS) return 'A chunk is dated in the future.';
  return null;
}

/**
 * The recording player's own name as the tape shows it, when it does: Player Indicators' list (`pi`, lib/reelTape)
 * names "me" too. Null when no tick names it (most recordings: the plugin is off).
 */
export function tapeOwnName(frames: readonly unknown[]): string | null {
  for (const f of frames) {
    const ui = Array.isArray(f) ? f[5] : null;
    const pi = ui && typeof ui === 'object' ? (ui as Record<string, unknown>).pi : null;
    const me = pi && typeof pi === 'object' ? (pi as Record<string, unknown>).me : null;
    if (typeof me === 'string') {
      const name = me.split(',').slice(4).join(',').trim();
      if (name) return name;
    }
  }
  return null;
}

/**
 * How much of [fromMs, toMs] a stretch already held covers (0..1). A chunk the person already has on Anvil (over
 * half of it, of the same character, in any recording) is the same recording uploaded again.
 */
export function coveredShare(fromMs: number, toMs: number, held: readonly { fromMs: number; toMs: number }[]): number {
  const span = Math.max(1, toMs - fromMs);
  let covered = 0;
  // Held stretches never overlap each other within one person's recordings by much; sum, capped at the whole.
  for (const h of held) covered += Math.max(0, Math.min(toMs, h.toMs) - Math.max(fromMs, h.fromMs));
  return Math.min(1, covered / span);
}
export const DUP_SHARE = 0.5;

/** A picked file: its name and the folders above it (browser `webkitRelativePath`, or a dropped folder's path). */
export interface PickedFile {
  path: string;
  size: number;
}

export interface PlannedRecording<F> {
  /** The folder's start, or the first chunk's (fallbackStart) when it came without one. */
  recAt: number;
  /** Whether recAt is Reel's own (from its folder). */
  fromFolder: boolean;
  who: F | null;
  chunks: { file: F; name: ChunkName }[];
  assets: { file: F; kind: 'img' | 'rl'; hash: string }[];
  /** Files that aren't part of a recording, or too big: listed, never sent. */
  skipped: string[];
}

/**
 * What a pick or drop holds, as recordings: files grouped by the `s<start>` folder they sit in (so Reel's whole
 * `pending` folder is every recording in it), loose ones as one recording. Only Reel's own file names are taken.
 */
export function planRecordings<F extends PickedFile>(files: readonly F[]): PlannedRecording<F>[] {
  const groups = new Map<string, { recAt: number | null; files: F[] }>();
  for (const f of files) {
    const parts = f.path.split(/[\\/]/).filter(Boolean);
    let recAt: number | null = null;
    for (let i = parts.length - 2; i >= 0 && recAt == null; i--) recAt = parseSessionDir(parts[i]);
    const key = recAt == null ? 'loose' : String(recAt);
    const g = groups.get(key) ?? { recAt, files: [] };
    g.files.push(f);
    groups.set(key, g);
  }
  const out: PlannedRecording<F>[] = [];
  for (const g of groups.values()) {
    const plan: PlannedRecording<F> = { recAt: 0, fromFolder: g.recAt != null, who: null, chunks: [], assets: [], skipped: [] };
    const seen = new Set<number>();
    for (const f of g.files) {
      const base = f.path.split(/[\\/]/).pop() ?? '';
      const chunk = parseChunkName(base);
      const asset = chunk ? null : parseAssetName(base);
      if (base === 'who.txt' && f.size <= WHO_MAX_BYTES) plan.who = f;
      else if (chunk && f.size > 0 && f.size <= FILE_CHUNK_MAX_BYTES && !seen.has(chunk.seq) && plan.chunks.length < FILE_CHUNKS_MAX) {
        seen.add(chunk.seq);
        plan.chunks.push({ file: f, name: chunk });
      } else if (asset && f.size > 0 && f.size <= 512 * 1024) plan.assets.push({ file: f, ...asset });
      else if (base !== '.DS_Store' && base !== 'Thumbs.db') plan.skipped.push(base);
    }
    plan.chunks.sort((a, b) => a.name.seq - b.name.seq);
    const start = g.recAt ?? fallbackStart(plan.chunks.map((c) => c.name));
    if (start == null || !plan.chunks.length) {
      if (plan.chunks.length || plan.who || plan.skipped.length) out.push({ ...plan, recAt: 0 });
      continue;
    }
    plan.recAt = start;
    out.push(plan);
  }
  return out.sort((a, b) => a.recAt - b.recAt);
}
