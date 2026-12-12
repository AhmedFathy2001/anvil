/**
 * THE TAPE CONTAINER (v2): what a recorder (the Anvil Reel plugin) sends for one session chunk or live
 * batch, and what the site stores as received (after the privacy scrub, lib/replay3d/privacy). The site
 * and the viewer turn it back into frames with decodeTape; encodeTape is the reference writer.
 *
 * Wire: the UTF-8 JSON below, gzipped (java.util.zip.GZIPOutputStream). POST /api/plugin/replay as today
 * (X-Replay-Token names the session chunk or live batch).
 *
 * Frames, as everything downstream reads them: [ms, plane, actors, hits, shots, ui, gameCycle]: epoch ms,
 * the player's plane, the actor list, hitsplats, projectiles, the HUD fields that changed this tick (an
 * object of field -> value, or null when none did) and the client's game cycle. The container holds the
 * same frames grouped by field (columnar), so like values sit together and compress far better:
 *
 *   {
 *     "v": 2,
 *     "n": 75,                                  frames in this chunk (>= 1)
 *     "t": [1765500000000, 600, 600, ...],      ms: the first frame's epoch ms, then each frame's gap to the one before (n numbers)
 *     "g": [451091, 30, 30, ...],               game cycle: the first, then gaps (n numbers)
 *     "p": [[0, 70], [1, 5]],                   plane, run-length: [plane, frames] pairs adding up to n
 *     "a": [[...actors...], ...],               each frame's actor list as v1 had it (n lists)
 *     "h": [[...], ...], "s": [[...], ...],     each frame's hitsplats and projectiles (n lists, [] for none)
 *     "u": {                                    the HUD fields, each on its own:
 *       "inv": [[0, 12, 3], [<value>, <value>, <value>]],   [frame indexes, values]: the first index, then gaps
 *                                                           (here frames 0, 12 and 15), and the value at each
 *       "mv":  [[0, 1, 1], {"c": .., "m": .., "t": .., "f": .., "d": ..}],  mouse and camera, SPLIT (below)
 *       "rl":  [[0], [{"$rl": "<sha256 hex>"}]],  a REPEATED value by reference (below)
 *       "ibi": [[0], [{"<box key>": {"$img": "<sha256 hex>"}}]]   info box images, by reference (below)
 *     },
 *     "looks": { ... }                          actor looks, as v1
 *   }
 *
 * A field changes only on the frames it is listed at; a frame no field lists has ui null. Index lists are
 * strictly increasing (gaps >= 1 after the first). Unknown top-level keys are ignored; unknown HUD fields
 * are kept (the viewer ignores what it doesn't draw).
 *
 * SPLIT `mv` (mouse and camera samples, the biggest field): each tick's list is [2, record, record, ...],
 * a record being mask, time, f, then one delta for each bit k set in mask (k = 0..13, never 8), in bit
 * order. Instead of the lists, the container sends their parts column by column (all JSON numbers):
 *   "c": records in each value; "m": every record's mask; "f": every record's f;
 *   "t": every record's time, the first record of each value as is, each later one as its gap to the one before;
 *   "d": 14 lists, d[k] every delta for bit k, in record order (d[8] is always []).
 * The decoder rebuilds [2, ...records] per value. Plain lists ([[...], [...]]) are read too. (Measured on
 * a 3 h recording: splitting saves ~18% of the whole chunk; zigzag varints in base64 came out larger than
 * JSON numbers once gzipped, so they are not used.)
 *
 * REPEATED values (`rl`, the RuneLite plugin settings: tens of KB, the same for hours): the value is
 * `{"$rl": sha256 hex of the exact UTF-8 JSON bytes of the value}`. The value itself is uploaded once a
 * user, only when the site asks (below). Name it only where it changes (absent means unchanged): at most
 * 16 frames of a chunk or batch may name settings, or the site refuses it (400). In a live batch `rl` may be
 * sent either way; the site puts the value in before viewers see it, and until it holds the value treats
 * World Hider as on.
 *
 * IMAGES (`ibi`, info box images: key -> image): only `{"$img": "<sha256 hex>"}` references, for the boxes
 * the chunk shows. The hash is sha256 over the image's width and height (4 bytes each, big-endian) then
 * each pixel's ARGB int (4 bytes, big-endian, row by row, as BufferedImage.getRGB gives it, not
 * premultiplied). The PNG is uploaded once ever, only when the site asks. Anything else in `ibi` is ignored
 * (still stored with the tape and counted against the person's storage, never drawn).
 *
 * ASKING: the reply to a stored chunk or batch carries `"need": {"img": [hashes], "rl": [hashes]}` when the
 * site lacks any it named. The recorder then POSTs each one to /api/plugin/replay/asset?kind=img|rl&hash=<h>:
 * the PNG (at most 64 x 64, 16 KB) or the exact rl JSON bytes (at most 512 KB). The site checks the hash
 * against what it gets and keeps only what it asked for, from whom it asked, within a day (an image is
 * decoded and written again by the site; a person is asked for at most 500 new images and 50 new settings
 * values a day). It asks only after the chunk is kept, so a refused chunk uploads nothing, and asks again
 * in a later reply for what still hasn't come. A repeat of a held chunk answers `need` again.
 * A value the site never got: the viewer goes without it (an image falls back to the box's item or sprite;
 * settings stay as they were), and the privacy scrub treats an unknown `rl` as World Hider on.
 *
 * This file is pure and client-safe; decodeTape has no outside references, so the session loader runs its
 * source in a worker as is.
 */

export interface FramesReplay {
  v: number;
  frames: unknown[][];
  looks?: Record<string, unknown>;
}

export interface Tape {
  v: 2;
  n: number;
  t: number[];
  g: number[];
  p: [number, number][];
  a: unknown[];
  h: unknown[];
  s: unknown[];
  u: Record<string, [number[], unknown[] | SplitMv]>;
  looks?: Record<string, unknown>;
}

const gaps = (xs: number[]) => xs.map((x, i) => (i === 0 ? x : x - xs[i - 1]));

export interface SplitMv {
  c: number[];
  m: number[];
  t: number[];
  f: number[];
  d: number[][];
}

/** `mv` values split into columns (see above), or null when any value isn't [2, records...] as the recorder writes it. */
export function splitMv(values: readonly unknown[]): SplitMv | null {
  const out: SplitMv = { c: [], m: [], t: [], f: [], d: Array.from({ length: 14 }, () => []) };
  for (const l of values) {
    if (!Array.isArray(l) || l[0] !== 2 || !l.every((n) => Number.isSafeInteger(n))) return null;
    let i = 1;
    let count = 0;
    let lastT = 0;
    while (i < l.length) {
      if (i + 3 > l.length) return null;
      const [m, t, f] = [l[i], l[i + 1], l[i + 2]] as number[];
      if (m < 0 || m >= 1 << 14 || m & (1 << 8)) return null;
      i += 3;
      out.m.push(m);
      out.t.push(count === 0 ? t : t - lastT);
      out.f.push(f);
      lastT = t;
      for (let k = 0; k < 14; k++)
        if (m & (1 << k)) {
          if (i >= l.length) return null;
          out.d[k].push(l[i++]);
        }
      count++;
    }
    out.c.push(count);
  }
  return out;
}

/** Frames into the container (the reference writer; the site never re-encodes what it is sent). */
export function encodeTape(r: FramesReplay, opts: { split?: boolean } = {}): Tape {
  const fr = r.frames;
  const p: [number, number][] = [];
  const u: Record<string, [number[], unknown[]]> = {};
  for (const [i, f] of fr.entries()) {
    const plane = typeof f[1] === 'number' ? f[1] : 0;
    const last = p[p.length - 1];
    if (last && last[0] === plane) last[1]++;
    else p.push([plane, 1]);
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui))
      for (const [k, v] of Object.entries(ui)) {
        const col = (u[k] ??= [[], []]);
        col[0].push(i);
        col[1].push(v);
      }
  }
  const cols: Tape['u'] = {};
  for (const [k, [idx, vals]] of Object.entries(u)) {
    const sp = k === 'mv' && opts.split !== false ? splitMv(vals) : null;
    cols[k] = [gaps(idx), sp ?? vals];
  }
  return {
    v: 2,
    n: fr.length,
    t: gaps(fr.map((f) => f[0] as number)),
    g: gaps(fr.map((f) => (typeof f[6] === 'number' ? f[6] : 0))),
    p,
    a: fr.map((f) => f[2] ?? []),
    h: fr.map((f) => f[3] ?? []),
    s: fr.map((f) => f[4] ?? []),
    u: cols,
    ...(r.looks ? { looks: r.looks } : {}),
  };
}

/**
 * The container back into frames ({v: 1, frames, looks}: what every reader downstream takes), or null when
 * it isn't a well-formed v2 tape. Self-contained (no outside references): its source runs in a worker.
 */
export function decodeTape(x: unknown): FramesReplay | null {
  const MAX = 100000;
  const isArr = Array.isArray;
  if (!x || typeof x !== 'object' || isArr(x)) return null;
  const tp = x as Record<string, unknown>;
  const n = tp.n;
  if (tp.v !== 2 || typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX) return null;
  const nums = (k: string): number[] | null => {
    const v = tp[k];
    return isArr(v) && v.length === n && v.every((y) => typeof y === 'number' && Number.isFinite(y)) ? (v as number[]) : null;
  };
  const lists = (k: string): unknown[] | null => {
    const v = tp[k];
    return isArr(v) && v.length === n ? v : null;
  };
  const t = nums('t');
  const g = nums('g');
  const a = lists('a');
  const h = lists('h');
  const s = lists('s');
  const p = tp.p;
  const u = tp.u;
  if (!t || !g || !a || !h || !s || !isArr(p) || !u || typeof u !== 'object' || isArr(u)) return null;
  const planes: number[] = [];
  for (const run of p) {
    if (!isArr(run) || typeof run[0] !== 'number' || typeof run[1] !== 'number' || !Number.isInteger(run[1]) || run[1] < 1 || planes.length + run[1] > n) return null;
    for (let i = 0; i < run[1]; i++) planes.push(run[0]);
  }
  if (planes.length !== n) return null;
  const nums2 = (v: unknown): v is number[] => isArr(v) && v.every((y) => typeof y === 'number' && Number.isSafeInteger(y));
  const join = (o: Record<string, unknown>): unknown[] | null => {
    const c = o.c;
    const m = o.m;
    const tt = o.t;
    const f = o.f;
    const d = o.d;
    if (!nums2(c) || !nums2(m) || !nums2(tt) || !nums2(f) || !isArr(d) || d.length !== 14 || !d.every(nums2)) return null;
    const dd = d as number[][];
    const at = new Array(14).fill(0);
    const out: number[][] = [];
    let r = 0;
    for (const count of c) {
      if (count < 0 || r + count > m.length) return null;
      const l = [2];
      let lastT = 0;
      for (let j = 0; j < count; j++, r++) {
        const time = j === 0 ? tt[r] : lastT + tt[r];
        lastT = time;
        l.push(m[r], time, f[r]);
        for (let k = 0; k < 14; k++)
          if (m[r] & (1 << k)) {
            if (at[k] >= dd[k].length) return null;
            l.push(dd[k][at[k]++]);
          }
      }
      out.push(l);
    }
    return r === m.length && r === tt.length && r === f.length ? out : null;
  };
  const ui: (Record<string, unknown> | null)[] = new Array(n).fill(null);
  // Plain loops only (no destructuring in loops, no ??=): this source runs as is in a worker, so it must
  // need no helper a compiler might add.
  const cols = u as Record<string, unknown>;
  for (const k of Object.keys(cols)) {
    const col = cols[k];
    if (!isArr(col) || !isArr(col[0])) return null;
    const idx = col[0] as unknown[];
    const vals = isArr(col[1]) ? col[1] : col[1] && typeof col[1] === 'object' ? join(col[1] as Record<string, unknown>) : null;
    if (!vals || vals.length !== idx.length) return null;
    let i = -1;
    for (let j = 0; j < idx.length; j++) {
      const d = idx[j];
      if (typeof d !== 'number' || !Number.isInteger(d) || (j === 0 ? d < 0 : d < 1)) return null;
      i = j === 0 ? d : i + d;
      if (i >= n) return null;
      let row = ui[i];
      if (!row) row = ui[i] = {};
      row[k] = vals[j];
    }
  }
  const frames: unknown[][] = [];
  let ms = 0;
  let gc = 0;
  for (let i = 0; i < n; i++) {
    ms = i === 0 ? t[0] : ms + t[i];
    gc = i === 0 ? g[0] : gc + g[i];
    frames.push([ms, planes[i], a[i], h[i], s[i], ui[i], gc]);
  }
  const looks = tp.looks && typeof tp.looks === 'object' && !isArr(tp.looks) ? (tp.looks as Record<string, unknown>) : undefined;
  return looks ? { v: 1, frames, looks } : { v: 1, frames };
}

/**
 * decodeTape as source, for a worker made from a string (lib/studio/sessionLoader): defines `decodeTape`.
 * `__name` is there for builds that name functions through a helper (esbuild's keepNames, as tsx runs the
 * tests); with none it is unused.
 */
export function decodeTapeSource(): string {
  return `const __name = (f) => f;\nconst decodeTape = (${decodeTape.toString()});`;
}
