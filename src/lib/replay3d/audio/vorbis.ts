/**
 * The game's Vorbis audio: a sound effect (index 4) stored as [u32 setup length][setup][sample] rather
 * than as synth instruments. The setup is the client's cut-down Vorbis setup header (codebooks, floor 1,
 * residues 0/1/2, mappings, modes, mono only) and the sample is its packet list. Decoded the way the
 * client decodes them (its VorbisSample/Codebook/Floor/Residue/Mapping classes, read in OpenOSRS's
 * BSD-2-Clause deobfuscated client, see THIRD_PARTY_NOTICES.md; the format itself is Xiph's Vorbis I),
 * including its inverse MDCT, so a sound comes out as the game plays it. Pure: bytes in, samples out.
 */
import { AudioDataError } from './reader';

// ── Bit reader (LSB first, as Vorbis packs) ──────────────────────────────────────────────────────

class Bits {
  private byte = 0;
  private bit = 0;
  constructor(private readonly data: Uint8Array) {}

  private at(i: number): number {
    if (i >= this.data.length) throw new AudioDataError('vorbis: read past the end');
    return this.data[i];
  }

  one(): number {
    const v = (this.at(this.byte) >> this.bit) & 1;
    this.bit++;
    this.byte += this.bit >> 3;
    this.bit &= 7;
    return v;
  }

  /** n bits (0..32), as an int32. */
  read(n: number): number {
    let v = 0;
    let shift = 0;
    while (n >= 8 - this.bit) {
      const take = 8 - this.bit;
      v |= ((this.at(this.byte) >> this.bit) & ((1 << take) - 1)) << shift;
      this.bit = 0;
      this.byte++;
      shift += take;
      n -= take;
    }
    if (n > 0) {
      v |= ((this.at(this.byte) >> this.bit) & ((1 << n) - 1)) << shift;
      this.bit += n;
    }
    return v;
  }
}

/** Bits needed to hold v (0 for 0). */
const ilog = (v: number): number => (v <= 0 ? 0 : 32 - Math.clz32(v));

function float32Unpack(x: number): number {
  let mant = x & 0x1fffff;
  const exp = (x & 0x7fe00000) >> 21;
  if (x & 0x80000000) mant = -mant;
  return mant * Math.pow(2, exp - 788);
}

function bitReverse(v: number, bits: number): number {
  let r = 0;
  for (; bits > 0; bits--) {
    r = (r << 1) | (v & 1);
    v >>>= 1;
  }
  return r;
}

// ── Codebook ─────────────────────────────────────────────────────────────────────────────────────

class Codebook {
  readonly dimensions: number;
  readonly entries: number;
  private readonly lengths: Int32Array;
  private keys: Int32Array = new Int32Array(8);
  private vectors: Float32Array[] | null = null;

  constructor(b: Bits) {
    if (b.read(24) !== 0x564342) throw new AudioDataError('vorbis: codebook sync missing');
    this.dimensions = b.read(16);
    this.entries = b.read(24);
    const lengths = (this.lengths = new Int32Array(this.entries));
    if (b.one()) {
      // ordered
      let i = 0;
      for (let len = b.read(5) + 1; i < this.entries; len++) {
        const n = b.read(ilog(this.entries - i));
        if (i + n > this.entries) throw new AudioDataError('vorbis: codebook lengths overrun');
        for (let k = 0; k < n; k++) lengths[i++] = len;
      }
    } else {
      const sparse = b.one() !== 0;
      for (let i = 0; i < this.entries; i++) lengths[i] = sparse && b.one() === 0 ? 0 : b.read(5) + 1;
    }
    this.buildTree();
    const lookup = b.read(4);
    if (lookup > 0) {
      const min = float32Unpack(b.read(32));
      const delta = float32Unpack(b.read(32));
      const bits = b.read(4) + 1;
      const seqP = b.one() !== 0;
      const nq = lookup === 1 ? lookup1Values(this.entries, this.dimensions) : this.entries * this.dimensions;
      const mult = new Int32Array(nq);
      for (let i = 0; i < nq; i++) mult[i] = b.read(bits);
      const vecs: Float32Array[] = new Array(this.entries);
      for (let e = 0; e < this.entries; e++) {
        const v = new Float32Array(this.dimensions);
        let last = 0;
        let div = 1;
        for (let d = 0; d < this.dimensions; d++) {
          const off = lookup === 1 ? Math.trunc(e / div) % nq : e * this.dimensions + d;
          const val = mult[off] * delta + min + last;
          v[d] = val;
          if (seqP) last = val;
          div *= nq;
        }
        vecs[e] = v;
      }
      this.vectors = vecs;
    }
  }

  /** The client's Huffman tree: keys[n] >= 0 is the node a 1 bit goes to (a 0 goes to n + 1), < 0 is ~entry. */
  private buildTree(): void {
    const codes = new Int32Array(this.entries);
    const next = new Int32Array(33);
    for (let i = 0; i < this.entries; i++) {
      const len = this.lengths[i];
      if (len === 0) continue;
      const bit = 1 << (32 - len);
      const code = next[len];
      codes[i] = code;
      let after: number;
      if ((code & bit) !== 0) after = next[len - 1];
      else {
        after = code | bit;
        for (let l = len - 1; l >= 1; l--) {
          const c = next[l];
          if (c !== code) break;
          const lb = 1 << (32 - l);
          if ((c & lb) !== 0) {
            next[l] = next[l - 1];
            break;
          }
          next[l] = c | lb;
        }
      }
      next[len] = after;
      for (let l = len + 1; l <= 32; l++) if (next[l] === code) next[l] = after;
    }
    let keys = new Int32Array(8);
    let used = 0;
    for (let i = 0; i < this.entries; i++) {
      const len = this.lengths[i];
      if (len === 0) continue;
      const code = codes[i];
      let node = 0;
      for (let k = 0; k < len; k++) {
        if ((code & (0x80000000 >>> k)) !== 0) {
          if (keys[node] === 0) keys[node] = used;
          node = keys[node];
        } else node++;
        if (node >= keys.length) {
          const grown = new Int32Array(keys.length * 2);
          grown.set(keys);
          keys = grown;
        }
      }
      keys[node] = ~i;
      if (node >= used) used = node + 1;
    }
    this.keys = keys;
  }

  scalar(b: Bits): number {
    const keys = this.keys;
    let n = 0;
    while (keys[n] >= 0) {
      n = b.one() !== 0 ? keys[n] : n + 1;
      if (n >= keys.length) throw new AudioDataError('vorbis: bad huffman code');
    }
    return ~keys[n];
  }

  vector(b: Bits): Float32Array {
    if (!this.vectors) throw new AudioDataError('vorbis: codebook has no vectors');
    return this.vectors[this.scalar(b)];
  }
}

function lookup1Values(entries: number, dims: number): number {
  let r = Math.trunc(Math.pow(entries, 1 / dims)) + 1;
  for (;;) {
    let p = 1;
    for (let i = 0; i < dims; i++) p *= r;
    if (p <= entries) return r;
    r--;
  }
}

// ── Floor 1 ──────────────────────────────────────────────────────────────────────────────────────

const RANGES = [256, 128, 86, 64];
/** Vorbis I's floor1_inverse_dB_table. */
const INVERSE_DB = new Float32Array([
  1.0649863E-7, 1.1341951E-7, 1.2079015E-7, 1.2863978E-7, 1.369995E-7, 1.459025E-7, 1.5538409E-7, 1.6548181E-7,
  1.7623574E-7, 1.8768856E-7, 1.998856E-7, 2.128753E-7, 2.2670913E-7, 2.4144197E-7, 2.5713223E-7, 2.7384212E-7,
  2.9163792E-7, 3.1059022E-7, 3.307741E-7, 3.5226967E-7, 3.7516213E-7, 3.995423E-7, 4.255068E-7, 4.5315863E-7,
  4.8260745E-7, 5.1397E-7, 5.4737063E-7, 5.829419E-7, 6.208247E-7, 6.611694E-7, 7.041359E-7, 7.4989464E-7,
  7.98627E-7, 8.505263E-7, 9.057983E-7, 9.646621E-7, 1.0273513E-6, 1.0941144E-6, 1.1652161E-6, 1.2409384E-6,
  1.3215816E-6, 1.4074654E-6, 1.4989305E-6, 1.5963394E-6, 1.7000785E-6, 1.8105592E-6, 1.9282195E-6, 2.053526E-6,
  2.1869757E-6, 2.3290977E-6, 2.4804558E-6, 2.6416496E-6, 2.813319E-6, 2.9961443E-6, 3.1908505E-6, 3.39821E-6,
  3.619045E-6, 3.8542307E-6, 4.1047006E-6, 4.371447E-6, 4.6555283E-6, 4.958071E-6, 5.280274E-6, 5.623416E-6,
  5.988857E-6, 6.3780467E-6, 6.7925284E-6, 7.2339453E-6, 7.704048E-6, 8.2047E-6, 8.737888E-6, 9.305725E-6,
  9.910464E-6, 1.0554501E-5, 1.1240392E-5, 1.1970856E-5, 1.2748789E-5, 1.3577278E-5, 1.4459606E-5, 1.5399271E-5,
  1.6400005E-5, 1.7465769E-5, 1.8600793E-5, 1.9809577E-5, 2.1096914E-5, 2.2467912E-5, 2.3928002E-5, 2.5482977E-5,
  2.7139005E-5, 2.890265E-5, 3.078091E-5, 3.2781227E-5, 3.4911533E-5, 3.718028E-5, 3.9596467E-5, 4.2169668E-5,
  4.491009E-5, 4.7828602E-5, 5.0936775E-5, 5.424693E-5, 5.7772202E-5, 6.152657E-5, 6.552491E-5, 6.9783084E-5,
  7.4317984E-5, 7.914758E-5, 8.429104E-5, 8.976875E-5, 9.560242E-5, 1.0181521E-4, 1.0843174E-4, 1.1547824E-4,
  1.2298267E-4, 1.3097477E-4, 1.3948625E-4, 1.4855085E-4, 1.5820454E-4, 1.6848555E-4, 1.7943469E-4, 1.9109536E-4,
  2.0351382E-4, 2.167393E-4, 2.3082423E-4, 2.4582449E-4, 2.6179955E-4, 2.7881275E-4, 2.9693157E-4, 3.1622787E-4,
  3.3677815E-4, 3.5866388E-4, 3.8197188E-4, 4.0679457E-4, 4.3323037E-4, 4.613841E-4, 4.913675E-4, 5.2329927E-4,
  5.573062E-4, 5.935231E-4, 6.320936E-4, 6.731706E-4, 7.16917E-4, 7.635063E-4, 8.1312325E-4, 8.6596457E-4,
  9.2223985E-4, 9.821722E-4, 0.0010459992, 0.0011139743, 0.0011863665, 0.0012634633, 0.0013455702, 0.0014330129,
  0.0015261382, 0.0016253153, 0.0017309374, 0.0018434235, 0.0019632196, 0.0020908006, 0.0022266726, 0.0023713743,
  0.0025254795, 0.0026895993, 0.0028643848, 0.0030505287, 0.003248769, 0.0034598925, 0.0036847359, 0.0039241905,
  0.0041792067, 0.004450795, 0.004740033, 0.005048067, 0.0053761187, 0.005725489, 0.0060975635, 0.0064938175,
  0.0069158226, 0.0073652514, 0.007843887, 0.008353627, 0.008896492, 0.009474637, 0.010090352, 0.01074608,
  0.011444421, 0.012188144, 0.012980198, 0.013823725, 0.014722068, 0.015678791, 0.016697686, 0.017782796,
  0.018938422, 0.020169148, 0.021479854, 0.022875736, 0.02436233, 0.025945531, 0.027631618, 0.029427277,
  0.031339627, 0.03337625, 0.035545226, 0.037855156, 0.0403152, 0.042935107, 0.045725275, 0.048696756,
  0.05186135, 0.05523159, 0.05882085, 0.062643364, 0.06671428, 0.07104975, 0.075666964, 0.08058423,
  0.08582105, 0.09139818, 0.097337745, 0.1036633, 0.11039993, 0.11757434, 0.12521498, 0.13335215,
  0.14201812, 0.15124726, 0.16107617, 0.1715438, 0.18269168, 0.19456401, 0.20720787, 0.22067343,
  0.23501402, 0.25028655, 0.26655158, 0.28387362, 0.3023213, 0.32196787, 0.34289113, 0.36517414,
  0.3889052, 0.41417846, 0.44109413, 0.4697589, 0.50028646, 0.53279793, 0.5674221, 0.6042964,
  0.64356697, 0.6853896, 0.72993004, 0.777365, 0.8278826, 0.88168305, 0.9389798, 1.0
]);

class Floor {
  private readonly xs: Int32Array;
  private readonly multiplier: number;
  private readonly partitionClass: Int32Array;
  private readonly classDims: Int32Array;
  private readonly classSub: Int32Array;
  private readonly classMaster: Int32Array;
  private readonly subBooks: Int32Array[];
  // per-packet scratch
  private readonly x: Int32Array;
  private readonly y: Int32Array;
  private readonly used: Uint8Array;

  constructor(b: Bits) {
    if (b.read(16) !== 1) throw new AudioDataError('vorbis: only floor type 1 is supported');
    const parts = b.read(5);
    this.partitionClass = new Int32Array(parts);
    let classes = 0;
    for (let i = 0; i < parts; i++) {
      const c = b.read(4);
      this.partitionClass[i] = c;
      if (c >= classes) classes = c + 1;
    }
    this.classDims = new Int32Array(classes);
    this.classSub = new Int32Array(classes);
    this.classMaster = new Int32Array(classes);
    this.subBooks = new Array(classes);
    for (let c = 0; c < classes; c++) {
      this.classDims[c] = b.read(3) + 1;
      const sub = (this.classSub[c] = b.read(2));
      if (sub !== 0) this.classMaster[c] = b.read(8);
      const books = new Int32Array(1 << sub);
      for (let k = 0; k < books.length; k++) books[k] = b.read(8) - 1;
      this.subBooks[c] = books;
    }
    this.multiplier = b.read(2) + 1;
    const rangeBits = b.read(4);
    let n = 2;
    for (let i = 0; i < parts; i++) n += this.classDims[this.partitionClass[i]];
    const xs = (this.xs = new Int32Array(n));
    xs[1] = 1 << rangeBits;
    let k = 2;
    for (let i = 0; i < parts; i++) for (let d = 0; d < this.classDims[this.partitionClass[i]]; d++) xs[k++] = b.read(rangeBits);
    this.x = new Int32Array(n);
    this.y = new Int32Array(n);
    this.used = new Uint8Array(n);
  }

  /** Reads this packet's floor; false when the packet's channel is unused (silent). */
  read(b: Bits, books: Codebook[]): boolean {
    if (!b.one()) return false;
    this.x.set(this.xs);
    const bits = ilog(RANGES[this.multiplier - 1] - 1);
    const y = this.y;
    y[0] = b.read(bits);
    y[1] = b.read(bits);
    let k = 2;
    for (let i = 0; i < this.partitionClass.length; i++) {
      const c = this.partitionClass[i];
      const dims = this.classDims[c];
      const sub = this.classSub[c];
      const mask = (1 << sub) - 1;
      let cval = sub > 0 ? book(books, this.classMaster[c]).scalar(b) : 0;
      for (let d = 0; d < dims; d++) {
        const bk = this.subBooks[c][cval & mask];
        cval >>>= sub;
        y[k++] = bk >= 0 ? book(books, bk).scalar(b) : 0;
      }
    }
    return true;
  }

  /** Multiplies the first n of `out` by the decoded floor curve. */
  apply(out: Float32Array, n: number): void {
    const x = this.x;
    const y = this.y;
    const used = this.used;
    const count = x.length;
    const range = RANGES[this.multiplier - 1];
    used[0] = used[1] = 1;
    for (let i = 2; i < count; i++) {
      const lo = lowNeighbour(x, i);
      const hi = highNeighbour(x, i);
      const predicted = renderPoint(x[lo], y[lo], x[hi], y[hi], x[i]);
      const val = y[i];
      const hiRoom = range - predicted;
      const room = (hiRoom < predicted ? hiRoom : predicted) << 1;
      if (val !== 0) {
        used[lo] = used[hi] = used[i] = 1;
        if (val >= room) y[i] = hiRoom > predicted ? val : predicted - val + hiRoom - 1;
        else y[i] = (val & 1) !== 0 ? predicted - ((val + 1) >> 1) : predicted + (val >> 1);
      } else {
        used[i] = 0;
        y[i] = predicted;
      }
    }
    sortPoints(x, y, used, 0, count - 1);
    let lx = 0;
    let ly = y[0] * this.multiplier;
    for (let i = 1; i < count; i++) {
      if (!used[i]) continue;
      const hx = x[i];
      const hy = y[i] * this.multiplier;
      renderLine(lx, ly, hx, hy, out, n);
      if (hx >= n) return;
      lx = hx;
      ly = hy;
    }
    const f = INVERSE_DB[clampDb(ly)];
    for (let i = lx; i < n; i++) out[i] *= f;
  }
}

const clampDb = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

function book(books: Codebook[], i: number): Codebook {
  const b = books[i];
  if (!b) throw new AudioDataError('vorbis: codebook out of range');
  return b;
}

function lowNeighbour(x: Int32Array, i: number): number {
  const v = x[i];
  let best = -1;
  let bx = -0x80000000;
  for (let k = 0; k < i; k++)
    if (x[k] < v && x[k] > bx) {
      best = k;
      bx = x[k];
    }
  return best;
}

function highNeighbour(x: Int32Array, i: number): number {
  const v = x[i];
  let best = -1;
  let bx = 0x7fffffff;
  for (let k = 0; k < i; k++)
    if (x[k] > v && x[k] < bx) {
      best = k;
      bx = x[k];
    }
  return best;
}

function renderPoint(x0: number, y0: number, x1: number, y1: number, x: number): number {
  const dy = y1 - y0;
  const off = Math.trunc(((x - x0) * Math.abs(dy)) / (x1 - x0));
  return dy < 0 ? y0 - off : y0 + off;
}

function renderLine(x0: number, y0: number, x1: number, y1: number, out: Float32Array, n: number): void {
  const dy = y1 - y0;
  const adx = x1 - x0;
  const base = Math.trunc(dy / adx);
  const sy = dy < 0 ? base - 1 : base + 1;
  const ady = Math.abs(dy) - Math.abs(base) * adx;
  let y = y0;
  let err = 0;
  out[x0] *= INVERSE_DB[clampDb(y0)];
  const end = x1 > n ? n : x1;
  for (let x = x0 + 1; x < end; x++) {
    err += ady;
    if (err >= adx) {
      err -= adx;
      y += sy;
    } else y += base;
    out[x] *= INVERSE_DB[clampDb(y)];
  }
}

/** The client's quicksort of the floor points by x, carrying y and the used flags. */
function sortPoints(x: Int32Array, y: Int32Array, used: Uint8Array, lo: number, hi: number): void {
  if (lo >= hi) return;
  let p = lo;
  const px = x[lo];
  const py = y[lo];
  const pu = used[lo];
  for (let i = lo + 1; i <= hi; i++) {
    const xi = x[i];
    if (xi < px) {
      x[p] = xi;
      y[p] = y[i];
      used[p] = used[i];
      p++;
      x[i] = x[p];
      y[i] = y[p];
      used[i] = used[p];
    }
  }
  x[p] = px;
  y[p] = py;
  used[p] = pu;
  sortPoints(x, y, used, lo, p - 1);
  sortPoints(x, y, used, p + 1, hi);
}

// ── Residue ──────────────────────────────────────────────────────────────────────────────────────

class Residue {
  private readonly type: number;
  private readonly begin: number;
  private readonly end: number;
  private readonly partitionSize: number;
  private readonly classifications: number;
  private readonly classbook: number;
  private readonly cascade: Int32Array;

  constructor(b: Bits) {
    this.type = b.read(16);
    this.begin = b.read(24);
    this.end = b.read(24);
    this.partitionSize = b.read(24) + 1;
    this.classifications = b.read(6) + 1;
    this.classbook = b.read(8);
    const flags = new Int32Array(this.classifications);
    for (let i = 0; i < this.classifications; i++) {
      const low = b.read(3);
      const high = b.one() ? b.read(5) : 0;
      flags[i] = (high << 3) | low;
    }
    this.cascade = new Int32Array(this.classifications * 8);
    for (let i = 0; i < this.cascade.length; i++) this.cascade[i] = (flags[i >> 3] & (1 << (i & 7))) !== 0 ? b.read(8) : -1;
  }

  /** Decodes into the first n of `out` (zeroed first); `skip` (an unused channel) reads nothing. */
  decode(b: Bits, books: Codebook[], out: Float32Array, n: number, skip: boolean): void {
    out.fill(0, 0, n);
    if (skip) return;
    const cb = book(books, this.classbook);
    const dims = cb.dimensions;
    const parts = Math.trunc((this.end - this.begin) / this.partitionSize);
    const cls = new Int32Array(parts);
    for (let pass = 0; pass < 8; pass++) {
      let p = 0;
      while (p < parts) {
        if (pass === 0) {
          let v = cb.scalar(b);
          for (let d = dims - 1; d >= 0; d--) {
            if (p + d < parts) cls[p + d] = v % this.classifications;
            v = Math.trunc(v / this.classifications);
          }
        }
        for (let d = 0; d < dims; d++) {
          const bk = this.cascade[pass + cls[p] * 8];
          if (bk >= 0) {
            const start = p * this.partitionSize + this.begin;
            const vb = book(books, bk);
            if (this.type === 0) {
              const step = Math.trunc(this.partitionSize / vb.dimensions);
              for (let s = 0; s < step; s++) {
                const v = vb.vector(b);
                for (let k = 0; k < vb.dimensions; k++) {
                  const at = start + s + k * step;
                  if (at < n) out[at] += v[k];
                }
              }
            } else {
              let s = 0;
              while (s < this.partitionSize) {
                const v = vb.vector(b);
                for (let k = 0; k < vb.dimensions; k++, s++) if (start + s < n) out[start + s] += v[k];
              }
            }
          }
          p++;
          if (p >= parts) break;
        }
      }
    }
  }
}

// ── Mapping ──────────────────────────────────────────────────────────────────────────────────────

interface Mapping {
  submaps: number;
  mux: number;
  floor: Int32Array;
  residue: Int32Array;
}

function readMapping(b: Bits): Mapping {
  b.read(16);
  const submaps = b.one() ? b.read(4) + 1 : 1;
  if (b.one()) b.read(8);
  b.read(2);
  const mux = submaps > 1 ? b.read(4) : 0;
  const floor = new Int32Array(submaps);
  const residue = new Int32Array(submaps);
  for (let i = 0; i < submaps; i++) {
    b.read(8);
    floor[i] = b.read(8);
    residue[i] = b.read(8);
  }
  return { submaps, mux, floor, residue };
}

// ── Setup ────────────────────────────────────────────────────────────────────────────────────────

interface Trig {
  a: Float32Array;
  b: Float32Array;
  c: Float32Array;
  rev: Int32Array;
}

function trig(n: number): Trig {
  const n2 = n >> 1;
  const n4 = n >> 2;
  const n8 = n >> 3;
  const a = new Float32Array(n2);
  for (let k = 0; k < n4; k++) {
    a[k * 2] = Math.cos((k * 4 * Math.PI) / n);
    a[k * 2 + 1] = -Math.sin((k * 4 * Math.PI) / n);
  }
  const b = new Float32Array(n2);
  for (let k = 0; k < n4; k++) {
    b[k * 2] = Math.cos(((k * 2 + 1) * Math.PI) / (n * 2));
    b[k * 2 + 1] = Math.sin(((k * 2 + 1) * Math.PI) / (n * 2));
  }
  const c = new Float32Array(n4);
  for (let k = 0; k < n8; k++) {
    c[k * 2] = Math.cos(((k * 4 + 2) * Math.PI) / n);
    c[k * 2 + 1] = -Math.sin(((k * 4 + 2) * Math.PI) / n);
  }
  const rev = new Int32Array(n8);
  const bits = ilog(n8 - 1);
  for (let k = 0; k < n8; k++) rev[k] = bitReverse(k, bits);
  return { a, b, c, rev };
}

export class VorbisSetup {
  readonly blockSize0: number;
  readonly blockSize1: number;
  readonly trig: [Trig, Trig];
  readonly codebooks: Codebook[];
  readonly floors: Floor[];
  readonly residues: Residue[];
  readonly mappings: Mapping[];
  readonly modeBlock: boolean[];
  readonly modeMapping: number[];

  constructor(bytes: Uint8Array) {
    const b = new Bits(bytes);
    this.blockSize0 = 1 << b.read(4);
    this.blockSize1 = 1 << b.read(4);
    if (this.blockSize0 < 64 || this.blockSize1 > 8192 || this.blockSize0 > this.blockSize1) throw new AudioDataError('vorbis: bad block sizes');
    this.trig = [trig(this.blockSize0), trig(this.blockSize1)];
    const nBooks = b.read(8) + 1;
    this.codebooks = [];
    for (let i = 0; i < nBooks; i++) this.codebooks.push(new Codebook(b));
    const nTime = b.read(6) + 1;
    for (let i = 0; i < nTime; i++) b.read(16);
    const nFloors = b.read(6) + 1;
    this.floors = [];
    for (let i = 0; i < nFloors; i++) this.floors.push(new Floor(b));
    const nRes = b.read(6) + 1;
    this.residues = [];
    for (let i = 0; i < nRes; i++) this.residues.push(new Residue(b));
    const nMap = b.read(6) + 1;
    this.mappings = [];
    for (let i = 0; i < nMap; i++) this.mappings.push(readMapping(b));
    const nModes = b.read(6) + 1;
    this.modeBlock = [];
    this.modeMapping = [];
    for (let i = 0; i < nModes; i++) {
      this.modeBlock.push(b.one() !== 0);
      b.read(16);
      b.read(16);
      this.modeMapping.push(b.read(8));
    }
  }
}

// ── Sample ───────────────────────────────────────────────────────────────────────────────────────

/** A decoded sample: mono floats in -1..1 and its loop points (samples). */
export interface VorbisPcm {
  rate: number;
  samples: Float32Array;
  loopStart: number;
  loopEnd: number;
}

/** Longest sample decoded, seconds (anything longer is refused). */
export const VORBIS_MAX_SECONDS = 60;

export class VorbisSample {
  readonly rate: number;
  readonly sampleCount: number;
  readonly start: number;
  readonly end: number;
  readonly looped: boolean;
  readonly packets: Uint8Array[];

  constructor(bytes: Uint8Array) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    const i32 = () => {
      if (pos + 4 > bytes.length) throw new AudioDataError('vorbis: sample header truncated');
      const v = dv.getInt32(pos);
      pos += 4;
      return v;
    };
    this.rate = i32();
    this.sampleCount = i32();
    this.start = i32();
    let end = i32();
    this.looped = end < 0;
    if (end < 0) end = ~end;
    this.end = end;
    const count = i32();
    if (this.rate <= 0 || this.rate > 96000 || this.sampleCount < 0 || count < 0) throw new AudioDataError('vorbis: bad sample header');
    if (this.sampleCount > this.rate * VORBIS_MAX_SECONDS) throw new AudioDataError(`vorbis: sample is ${(this.sampleCount / this.rate).toFixed(1)} s long`);
    this.packets = [];
    for (let p = 0; p < count; p++) {
      let len = 0;
      let v: number;
      do {
        if (pos >= bytes.length) throw new AudioDataError('vorbis: packet list truncated');
        v = bytes[pos++];
        len += v;
      } while (v >= 255);
      if (pos + len > bytes.length) throw new AudioDataError('vorbis: packet truncated');
      this.packets.push(bytes.subarray(pos, pos + len));
      pos += len;
    }
  }

  /** Decodes every packet, overlap-adding the blocks as the client does. */
  decode(setup: VorbisSetup): VorbisPcm {
    const out = new Float32Array(this.sampleCount);
    let written = 0;
    let cur = new Float32Array(setup.blockSize1);
    let prev = new Float32Array(setup.blockSize1);
    let prevSize = 0;
    let prevTail = 0;
    let prevEmpty = false;
    for (const packet of this.packets) {
      if (written >= this.sampleCount) break;
      if (!packet.length) continue;
      const b = new Bits(packet);
      b.one();
      const mode = b.read(ilog(setup.modeMapping.length - 1));
      if (mode >= setup.modeMapping.length) throw new AudioDataError('vorbis: mode out of range');
      const long = setup.modeBlock[mode];
      const n = long ? setup.blockSize1 : setup.blockSize0;
      const bs0 = setup.blockSize0;
      let prevLong = false;
      let nextLong = false;
      if (long) {
        prevLong = b.one() !== 0;
        nextLong = b.one() !== 0;
      }
      const half = n >> 1;
      let lStart: number, lEnd: number, lHalf: number;
      if (long && !prevLong) {
        lStart = (n >> 2) - (bs0 >> 2);
        lEnd = (n >> 2) + (bs0 >> 2);
        lHalf = bs0 >> 1;
      } else {
        lStart = 0;
        lEnd = half;
        lHalf = n >> 1;
      }
      let rStart: number, rEnd: number, rHalf: number;
      if (long && !nextLong) {
        rStart = n - (n >> 2) - (bs0 >> 2);
        rEnd = n - (n >> 2) + (bs0 >> 2);
        rHalf = bs0 >> 1;
      } else {
        rStart = half;
        rEnd = n;
        rHalf = n >> 1;
      }
      const mapping = setup.mappings[setup.modeMapping[mode]];
      if (!mapping) throw new AudioDataError('vorbis: mapping out of range');
      const floor = setup.floors[mapping.floor[mapping.mux]];
      if (!floor) throw new AudioDataError('vorbis: floor out of range');
      const empty = !floor.read(b, setup.codebooks);
      for (let s = 0; s < mapping.submaps; s++) {
        const res = setup.residues[mapping.residue[s]];
        if (!res) throw new AudioDataError('vorbis: residue out of range');
        res.decode(b, setup.codebooks, cur, half, empty);
      }
      if (!empty) floor.apply(cur, half);
      if (empty) cur.fill(0, half, n);
      else {
        imdct(cur, n, setup.trig[long ? 1 : 0]);
        for (let i = lStart; i < lEnd; i++) {
          const w = Math.sin(((i - lStart + 0.5) / lHalf) * 0.5 * Math.PI);
          cur[i] *= Math.sin(Math.PI / 2 * w * w);
        }
        for (let i = rStart; i < rEnd; i++) {
          const w = Math.sin(((i - rStart + 0.5) / rHalf) * 0.5 * Math.PI + Math.PI / 2);
          cur[i] *= Math.sin(Math.PI / 2 * w * w);
        }
      }
      if (prevSize > 0) {
        const len = (n + prevSize) >> 2;
        const block = new Float32Array(len);
        if (!prevEmpty) for (let i = 0; i < prevTail; i++) block[i] += prev[i + (prevSize >> 1)];
        if (!empty) for (let i = lStart; i < half; i++) block[len - half + i] += cur[i];
        const take = Math.min(len, this.sampleCount - written);
        for (let i = 0; i < take; i++) {
          const v = block[i];
          out[written++] = v > 1 ? 1 : v < -1 ? -1 : v;
        }
      }
      const t = prev;
      prev = cur;
      cur = t;
      prevSize = n;
      prevTail = rEnd - half;
      prevEmpty = empty;
    }
    let loopStart = this.start;
    let loopEnd = this.end;
    if (loopStart < 0 || loopEnd > this.sampleCount || loopStart >= loopEnd) loopStart = loopEnd = 0;
    return { rate: this.rate, samples: out, loopStart, loopEnd };
  }
}

/** The client's in-place inverse MDCT of the first n/2 coefficients of `x` into n samples. */
function imdct(x: Float32Array, n: number, t: Trig): void {
  const n2 = n >> 1;
  const n4 = n >> 2;
  const n8 = n >> 3;
  const { a, b, c, rev } = t;
  for (let i = 0; i < n2; i++) x[i] *= 0.5;
  for (let i = n2; i < n; i++) x[i] = -x[n - i - 1];
  for (let k = 0; k < n4; k++) {
    const u = x[k * 4] - x[n - k * 4 - 1];
    const v = x[k * 4 + 2] - x[n - k * 4 - 3];
    const ca = a[k * 2];
    const sa = a[k * 2 + 1];
    x[n - k * 4 - 1] = u * ca - v * sa;
    x[n - k * 4 - 3] = u * sa + v * ca;
  }
  for (let k = 0; k < n8; k++) {
    const p = x[n2 + k * 4 + 3];
    const q = x[n2 + k * 4 + 1];
    const r = x[k * 4 + 3];
    const s = x[k * 4 + 1];
    x[n2 + k * 4 + 3] = p + r;
    x[n2 + k * 4 + 1] = q + s;
    const ca = a[n2 - 4 - k * 4];
    const sa = a[n2 - 3 - k * 4];
    x[k * 4 + 3] = (p - r) * ca - (q - s) * sa;
    x[k * 4 + 1] = (q - s) * ca + (p - r) * sa;
  }
  const ld = ilog(n - 1);
  for (let l = 0; l < ld - 3; l++) {
    const k0 = n >> (l + 2);
    const k1 = 8 << l;
    for (let r = 0; r < 2 << l; r++) {
      const e0 = n - k0 * r * 2;
      const e1 = n - k0 * (r * 2 + 1);
      for (let i = 0; i < n >> (l + 4); i++) {
        const j = i * 4;
        const v0 = x[e0 - 1 - j];
        const v1 = x[e0 - 3 - j];
        const v2 = x[e1 - 1 - j];
        const v3 = x[e1 - 3 - j];
        x[e0 - 1 - j] = v0 + v2;
        x[e0 - 3 - j] = v1 + v3;
        const ca = a[i * k1];
        const sa = a[i * k1 + 1];
        x[e1 - 1 - j] = (v0 - v2) * ca - (v1 - v3) * sa;
        x[e1 - 3 - j] = (v1 - v3) * ca + (v0 - v2) * sa;
      }
    }
  }
  for (let i = 1; i < n8 - 1; i++) {
    const j = rev[i];
    if (i < j) {
      const i8 = i * 8;
      const j8 = j * 8;
      for (const o of [1, 3, 5, 7]) {
        const tmp = x[i8 + o];
        x[i8 + o] = x[j8 + o];
        x[j8 + o] = tmp;
      }
    }
  }
  for (let i = 0; i < n2; i++) x[i] = x[i * 2 + 1];
  for (let i = 0; i < n8; i++) {
    x[n - 1 - i * 2] = x[i * 4];
    x[n - 2 - i * 2] = x[i * 4 + 1];
    x[n - n4 - 1 - i * 2] = x[i * 4 + 2];
    x[n - n4 - 2 - i * 2] = x[i * 4 + 3];
  }
  for (let i = 0; i < n8; i++) {
    const cc = c[i * 2];
    const cs = c[i * 2 + 1];
    const p = x[n2 + i * 2];
    const q = x[n2 + i * 2 + 1];
    const r = x[n - 2 - i * 2];
    const s = x[n - 1 - i * 2];
    let w = cs * (p - r) + cc * (q + s);
    x[n2 + i * 2] = (p + r + w) * 0.5;
    x[n - 2 - i * 2] = (p + r - w) * 0.5;
    w = cs * (q + s) - cc * (p - r);
    x[n2 + i * 2 + 1] = (q - s + w) * 0.5;
    x[n - 1 - i * 2] = (-q + s + w) * 0.5;
  }
  for (let i = 0; i < n4; i++) {
    x[i] = x[n2 + i * 2] * b[i * 2] + x[n2 + i * 2 + 1] * b[i * 2 + 1];
    x[n2 - 1 - i] = x[n2 + i * 2] * b[i * 2 + 1] - x[n2 + i * 2 + 1] * b[i * 2];
  }
  for (let i = 0; i < n4; i++) x[i + (n - n4)] = -x[i];
  for (let i = 0; i < n4; i++) x[i] = x[n4 + i];
  for (let i = 0; i < n4; i++) x[n4 + i] = -x[n4 - i - 1];
  for (let i = 0; i < n4; i++) x[n2 + i] = x[n - i - 1];
}

// ── Sound effects stored as Vorbis ───────────────────────────────────────────────────────────────

const setups = new Map<string, VorbisSetup>();

function setupKey(b: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193);
  return `${b.length}:${h >>> 0}`;
}

/**
 * Whether index 4 bytes are a Vorbis effect ([u32 setup length][setup][sample]) rather than synth
 * instruments: the setup's length fits and its first codebook's sync pattern ("BCV") follows the two
 * header bytes. A synth effect can't look like that (its instruments' envelopes would have to read
 * as those exact bytes at that offset).
 */
export function isVorbisEffect(bytes: Uint8Array): boolean {
  if (bytes.length < 4 + 5 + 20) return false;
  const len = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return len > 5 && 4 + len + 20 <= bytes.length && bytes[6] === 0x42 && bytes[7] === 0x43 && bytes[8] === 0x56;
}

/** A Vorbis effect's setup (memoised by content; effects share one) and sample. */
export function parseVorbisEffect(bytes: Uint8Array): { setup: VorbisSetup; sample: VorbisSample } {
  const len = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  if (4 + len > bytes.length) throw new AudioDataError('vorbis: setup past the end');
  const raw = bytes.subarray(4, 4 + len);
  const key = setupKey(raw);
  let setup = setups.get(key);
  if (!setup) {
    setup = new VorbisSetup(raw);
    if (setups.size > 16) setups.clear();
    setups.set(key, setup);
  }
  return { setup, sample: new VorbisSample(bytes.subarray(4 + len)) };
}
