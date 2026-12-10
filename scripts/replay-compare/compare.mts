/**
 * Image comparison of one real client frame against ours (both RGBA, same size): per-region scores
 * and what kind of difference it reads as, plus the side-by-side picture.
 */
import sharp from "sharp";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Region {
  name: string;
  rect: Rect | null; // null: the game view (all that no other region covers)
}

/** What a capture's sidecar carries (AnvilVerifyPlugin.frameMeta). */
export interface Sidecar {
  epochMs: number;
  gameCycle: number;
  tickCount: number;
  canvas: [number, number];
  image: [number, number];
  resized: boolean;
  plane: number;
  camera: {
    yaw: number;
    pitch: number;
    x: number;
    y: number;
    z: number;
    scale: number;
    worldX?: number;
    worldY?: number;
  };
  viewport: [number, number, number, number];
  roots: {
    id: number;
    group: number;
    bounds: [number, number, number, number];
  }[];
  mounts: {
    id: number;
    group: number;
    bounds: [number, number, number, number];
    container: number;
  }[];
}

/** Side panel interfaces by group, for naming the region a tab's content sits in. */
const SIDE_GROUPS: Record<number, string> = {
  149: "inventory",
  387: "equipment",
  541: "prayer",
  218: "spellbook",
  593: "combat",
  320: "skills",
  259: "quests",
  629: "quests",
  399: "quests",
  109: "account",
  429: "friends",
  432: "friends",
  7: "clan",
  707: "clan",
  701: "clan",
  182: "logout",
  116: "settings",
  216: "emotes",
  239: "music",
};

const clip = (r: Rect, W: number, H: number): Rect | null => {
  const x = Math.max(0, Math.round(r.x));
  const y = Math.max(0, Math.round(r.y));
  const x2 = Math.min(W, Math.round(r.x + r.w));
  const y2 = Math.min(H, Math.round(r.y + r.h));
  return x2 - x >= 4 && y2 - y >= 4 ? { x, y, w: x2 - x, h: y2 - y } : null;
};

/**
 * The regions of a frame, from where the client drew its interfaces (sidecar mounts): minimap,
 * orbs, chatbox, the side panel's content and tab stones, the top-left overlays, the XP counter
 * and drops, and the game view (the rest).
 */
export function regionsOf(s: Sidecar): Region[] {
  const [W, H] = s.canvas;
  const mount = (g: number) => s.mounts.find((m) => m.group === g);
  const out: Region[] = [];
  const add = (name: string, r: Rect | null) => {
    const c = r && clip(r, W, H);
    if (c) out.push({ name, rect: c });
  };
  const mm = mount(160) ?? mount(164);
  if (mm) {
    const [x, y, w, h] = mm.bounds;
    // Resizable: the minimap's circle and compass on the right, the orbs down its left.
    add("minimap", { x: x + 50, y: y - 10, w: w - 50 + (W - x - w), h: 165 });
    add("orbs", { x: x - 6, y: y + 18, w: 92, h: Math.min(h, 170) });
  }
  const chat = mount(162);
  if (chat)
    add("chatbox", {
      x: chat.bounds[0],
      y: chat.bounds[1],
      w: chat.bounds[2],
      h: chat.bounds[3],
    });
  const side = s.mounts.find(
    (m) => SIDE_GROUPS[m.group] && m.bounds[2] > 100 && m.bounds[3] > 100,
  );
  if (side) {
    const [x, y, w, h] = side.bounds;
    add(`side:${SIDE_GROUPS[side.group]}`, { x: x - 20, y, w: w + 40, h });
    add("tabs", { x: x - 26, y: y - 38, w: w + 52, h: 38 });
    add("tabs", { x: x - 26, y: y + h, w: w + 52, h: H - (y + h) });
  }
  // Mouseover text and RuneLite's top-left overlays, and the info boxes column under them (down to the chatbox).
  add("top-left", { x: 0, y: 0, w: 200, h: 230 });
  add("top-left", {
    x: 0,
    y: 230,
    w: 90,
    h: (chat ? chat.bounds[1] : H - 165) - 230,
  });
  const xp = mount(122);
  if (xp) {
    const [x, y, w] = xp.bounds;
    add("xp", { x: x + w - 230, y, w: 230, h: 170 });
  }
  out.push({ name: "game", rect: null });
  return out;
}

export interface RegionScore {
  n: number;
  /** Share of pixels past the perceptual threshold (YIQ distance, threshold 0.1). */
  mismatch: number;
  ssim: number;
  /** Mean luma, ours minus real (0..255). */
  dLuma: number;
  /** Mean chroma shift (YIQ I/Q, 0..255 scale). */
  dChroma: number;
  stdReal: number;
  stdOurs: number;
  /** Mean gradient, ours over real (under 1: ours has less detail). */
  detail: number;
  shift: [number, number];
  /** Mean abs luma diff unshifted, and at the best shift. */
  mad: number;
  madShifted: number;
  /** 24-px cells: share where real has detail ours lacks, the reverse, structurally different, much darker/brighter. */
  cells: {
    n: number;
    missing: number;
    extra: number;
    bad: number;
    dark: number;
    bright: number;
  };
  /** Centre of the cells that differ most (frame pixels), null when none do. */
  hot: [number, number] | null;
  kind: string | null;
}

const C1 = (0.01 * 255) ** 2;
const C2 = (0.03 * 255) ** 2;

function yiq(rgba: Buffer, n: number) {
  const Y = new Float32Array(n);
  const I = new Float32Array(n);
  const Q = new Float32Array(n);
  for (let p = 0, o = 0; p < n; p++, o += 4) {
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    Y[p] = r * 0.29889531 + g * 0.58662247 + b * 0.11448223;
    I[p] = r * 0.59597799 - g * 0.2741761 - b * 0.32180189;
    Q[p] = r * 0.21147017 - g * 0.52261711 + b * 0.31114694;
  }
  return { Y, I, Q };
}

/** Pixels of the frame each region scores (region index per pixel, -1 none), cursor mask excluded. */
function ownerMap(
  regions: Region[],
  W: number,
  H: number,
  mask: Uint8Array,
): Int16Array {
  const own = new Int16Array(W * H).fill(-1);
  const game = regions.findIndex((r) => !r.rect);
  const ui = new Uint8Array(W * H);
  regions.forEach((r, i) => {
    if (!r.rect) return;
    for (let y = r.rect.y; y < r.rect.y + r.rect.h; y++)
      for (let x = r.rect.x; x < r.rect.x + r.rect.w; x++) {
        ui[y * W + x] = 1;
        own[y * W + x] = i;
      }
  });
  for (let p = 0; p < W * H; p++) {
    if (mask[p]) own[p] = -1;
    else if (!ui[p] && game >= 0) own[p] = game;
  }
  return own;
}

function scoreRegion(
  real: ReturnType<typeof yiq>,
  ours: ReturnType<typeof yiq>,
  W: number,
  H: number,
  inR: (p: number) => boolean,
  box: Rect,
  isGame: boolean,
): RegionScore {
  let n = 0;
  let mis = 0;
  let sy = 0;
  let so = 0;
  let syy = 0;
  let soo = 0;
  let si = 0;
  let soi = 0;
  let sq = 0;
  let soq = 0;
  let gr = 0;
  let go = 0;
  let mad = 0;
  const thr = 35215 * 0.1 * 0.1;
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const p = y * W + x;
      if (!inR(p)) continue;
      n++;
      const dy = ours.Y[p] - real.Y[p];
      const di = ours.I[p] - real.I[p];
      const dq = ours.Q[p] - real.Q[p];
      if (0.5053 * dy * dy + 0.299 * di * di + 0.1957 * dq * dq > thr) mis++;
      sy += real.Y[p];
      so += ours.Y[p];
      syy += real.Y[p] * real.Y[p];
      soo += ours.Y[p] * ours.Y[p];
      si += real.I[p];
      soi += ours.I[p];
      sq += real.Q[p];
      soq += ours.Q[p];
      mad += Math.abs(dy);
      if (x + 1 < W && y + 1 < H) {
        gr +=
          Math.abs(real.Y[p + 1] - real.Y[p]) +
          Math.abs(real.Y[p + W] - real.Y[p]);
        go +=
          Math.abs(ours.Y[p + 1] - ours.Y[p]) +
          Math.abs(ours.Y[p + W] - ours.Y[p]);
      }
    }
  if (!n)
    return {
      n: 0,
      mismatch: 0,
      ssim: 1,
      dLuma: 0,
      dChroma: 0,
      stdReal: 0,
      stdOurs: 0,
      detail: 1,
      shift: [0, 0],
      mad: 0,
      madShifted: 0,
      cells: { n: 0, missing: 0, extra: 0, bad: 0, dark: 0, bright: 0 },
      hot: null,
      kind: null,
    };
  const mr = sy / n;
  const mo = so / n;
  // Windowed SSIM on luma, 8×8 blocks wholly inside the region.
  let ss = 0;
  let blocks = 0;
  for (let by = box.y; by + 8 <= box.y + box.h; by += 8)
    for (let bx = box.x; bx + 8 <= box.x + box.w; bx += 8) {
      let k = 0;
      let a = 0;
      let b = 0;
      let aa = 0;
      let bb = 0;
      let ab = 0;
      for (let y = by; y < by + 8; y++)
        for (let x = bx; x < bx + 8; x++) {
          const p = y * W + x;
          if (!inR(p)) continue;
          k++;
          const r = real.Y[p];
          const o = ours.Y[p];
          a += r;
          b += o;
          aa += r * r;
          bb += o * o;
          ab += r * o;
        }
      if (k < 48) continue;
      const ma = a / k;
      const mb = b / k;
      const va = aa / k - ma * ma;
      const vb = bb / k - mb * mb;
      const cov = ab / k - ma * mb;
      ss +=
        ((2 * ma * mb + C1) * (2 * cov + C2)) /
        ((ma * ma + mb * mb + C1) * (va + vb + C2));
      blocks++;
    }
  // Best shift of ours against real (luma, every 2nd pixel), ±R px.
  const R = isGame ? 8 : 6;
  const step = isGame ? 3 : 2;
  let best: [number, number] = [0, 0];
  let bestMad = Infinity;
  let mad0 = 0;
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++) {
      let s = 0;
      let k = 0;
      for (let y = box.y + R; y < box.y + box.h - R; y += step)
        for (let x = box.x + R; x < box.x + box.w - R; x += step) {
          const p = y * W + x;
          const q = (y + dy) * W + (x + dx);
          if (!inR(p) || !inR(q)) continue;
          s += Math.abs(ours.Y[q] - real.Y[p]);
          k++;
        }
      if (!k) continue;
      const m = s / k;
      if (dx === 0 && dy === 0) mad0 = m;
      if (
        m < bestMad - 0.05 ||
        (Math.abs(m - bestMad) <= 0.05 &&
          Math.abs(dx) + Math.abs(dy) < Math.abs(best[0]) + Math.abs(best[1]))
      ) {
        bestMad = m;
        best = [dx, dy];
      }
    }
  // 24-px cells: where in the region it differs, and how.
  const cells = { n: 0, missing: 0, extra: 0, bad: 0, dark: 0, bright: 0 };
  let hx = 0;
  let hy = 0;
  let hk = 0;
  const CS = 24;
  for (let cy = box.y; cy + CS <= box.y + box.h; cy += CS)
    for (let cx = box.x; cx + CS <= box.x + box.w; cx += CS) {
      let k = 0;
      let a = 0;
      let b = 0;
      let aa = 0;
      let bb = 0;
      let ab = 0;
      let ga = 0;
      let gb = 0;
      for (let y = cy; y < cy + CS; y++)
        for (let x = cx; x < cx + CS; x++) {
          const p = y * W + x;
          if (!inR(p)) continue;
          k++;
          const r = real.Y[p];
          const o = ours.Y[p];
          a += r;
          b += o;
          aa += r * r;
          bb += o * o;
          ab += r * o;
          if (x + 1 < W && y + 1 < H) {
            ga += Math.abs(real.Y[p + 1] - r) + Math.abs(real.Y[p + W] - r);
            gb += Math.abs(ours.Y[p + 1] - o) + Math.abs(ours.Y[p + W] - o);
          }
        }
      if (k < CS * CS * 0.7) continue;
      cells.n++;
      const ma = a / k;
      const mb = b / k;
      const va = aa / k - ma * ma;
      const vb = bb / k - mb * mb;
      const cov = ab / k - ma * mb;
      const cs =
        ((2 * ma * mb + C1) * (2 * cov + C2)) /
        ((ma * ma + mb * mb + C1) * (va + vb + C2));
      ga /= k;
      gb /= k;
      const kind =
        ga > 6 && gb < 0.35 * ga
          ? "missing"
          : gb > 6 && ga < 0.35 * gb
            ? "extra"
            : null;
      if (kind) cells[kind]++;
      const light = mb - ma < -25 ? "dark" : mb - ma > 25 ? "bright" : null;
      if (light) cells[light]++;
      if (cs < 0.3) cells.bad++;
      const flagged = !!kind || !!light || cs < 0.3;
      if (flagged) {
        hx += cx + CS / 2;
        hy += cy + CS / 2;
        hk++;
      }
    }
  if (cells.n)
    for (const key of ["missing", "extra", "bad", "dark", "bright"] as const)
      cells[key] = Math.round((cells[key] / cells.n) * 1000) / 1000;
  const score: RegionScore = {
    cells,
    hot: hk ? [Math.round(hx / hk), Math.round(hy / hk)] : null,
    n,
    mismatch: mis / n,
    ssim: blocks ? ss / blocks : 1,
    dLuma: mo - mr,
    dChroma: Math.hypot(soi / n - si / n, soq / n - sq / n),
    stdReal: Math.sqrt(Math.max(0, syy / n - mr * mr)),
    stdOurs: Math.sqrt(Math.max(0, soo / n - mo * mo)),
    detail: gr > 0 ? go / gr : go > 0 ? 9 : 1,
    shift: best,
    mad: mad / n,
    madShifted: Number.isFinite(bestMad) ? Math.min(bestMad, mad0) : mad / n,
    kind: null,
  };
  score.kind = kindOf(score, isGame);
  return score;
}

/** Below these the region counts as different. */
export const SSIM_BAD = { ui: 0.8, game: 0.55 };
export const MISMATCH_BAD = { ui: 0.12, game: 0.35 };
/** Share of a region's cells that, flagged one way, make it count as different. */
export const CELLS_BAD = 0.08;

/** What kind of difference a region reads as, null when it reads as the same. */
export function kindOf(s: RegionScore, isGame: boolean): string | null {
  const c = s.cells;
  const bad =
    s.ssim < (isGame ? SSIM_BAD.game : SSIM_BAD.ui) ||
    s.mismatch > (isGame ? MISMATCH_BAD.game : MISMATCH_BAD.ui) ||
    c.missing >= CELLS_BAD ||
    c.extra >= CELLS_BAD ||
    c.bad >= CELLS_BAD * 1.5 ||
    c.dark + c.bright >= CELLS_BAD * 1.5;
  if (!bad) return null;
  if (s.stdReal > 10 && s.stdOurs < 0.35 * s.stdReal)
    return "missing (ours flat)";
  if (s.stdOurs > 10 && s.stdReal < 0.35 * s.stdOurs)
    return "extra (real flat)";
  if ((s.shift[0] || s.shift[1]) && s.madShifted < 0.7 * s.mad) return "offset";
  if (c.missing >= CELLS_BAD && c.missing >= 1.5 * c.extra)
    return "parts missing in ours";
  if (c.extra >= CELLS_BAD && c.extra >= 1.5 * c.missing)
    return "extra parts in ours";
  if (c.missing >= CELLS_BAD && c.extra >= CELLS_BAD) return "parts moved";
  if (s.dLuma < -10 || c.dark >= CELLS_BAD * 1.5) return "too dark";
  if (s.dLuma > 10 || c.bright >= CELLS_BAD * 1.5) return "too bright";
  if (s.dChroma > 6) return "colour shift";
  if (s.detail < 0.6) return "less detail";
  if (s.detail > 1.6) return "more detail";
  return "content";
}

export interface FrameScore {
  whole: { ssim: number; mismatch: number; mad: number };
  regions: Record<string, RegionScore>;
}

/** Scores ours against real (RGBA, W×H) per region, with `mask` (1 = ignore: the cursor). */
export function compareFrame(
  realRgba: Buffer,
  oursRgba: Buffer,
  W: number,
  H: number,
  regions: Region[],
  mask: Uint8Array,
): { score: FrameScore; delta: Float32Array } {
  const n = W * H;
  const real = yiq(realRgba, n);
  const ours = yiq(oursRgba, n);
  const own = ownerMap(regions, W, H, mask);
  const regionsOut: Record<string, RegionScore> = {};
  // Regions sharing a name (the two tab strips) score together.
  const names = [...new Set(regions.map((r) => r.name))];
  for (const name of names) {
    const idx = new Set(
      regions.flatMap((r, i) => (r.name === name ? [i] : [])),
    );
    const rs = regions.filter((r) => r.name === name);
    const isGame = rs.some((r) => !r.rect);
    const box = isGame
      ? { x: 0, y: 0, w: W, h: H }
      : rs.reduce(
          (b, r) => {
            const x = Math.min(b.x, r.rect!.x);
            const y = Math.min(b.y, r.rect!.y);
            return {
              x,
              y,
              w: Math.max(b.x + b.w, r.rect!.x + r.rect!.w) - x,
              h: Math.max(b.y + b.h, r.rect!.y + r.rect!.h) - y,
            };
          },
          { ...rs[0].rect! },
        );
    regionsOut[name] = scoreRegion(
      real,
      ours,
      W,
      H,
      (p) => idx.has(own[p]),
      box,
      isGame,
    );
  }
  const all = scoreRegion(
    real,
    ours,
    W,
    H,
    (p) => !mask[p],
    { x: 0, y: 0, w: W, h: H },
    true,
  );
  const delta = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const dy = ours.Y[p] - real.Y[p];
    const di = ours.I[p] - real.I[p];
    const dq = ours.Q[p] - real.Q[p];
    delta[p] = Math.sqrt(0.5053 * dy * dy + 0.299 * di * di + 0.1957 * dq * dq);
  }
  return {
    score: {
      whole: { ssim: all.ssim, mismatch: all.mismatch, mad: all.mad },
      regions: regionsOut,
    },
    delta,
  };
}

/** real | ours | difference (red where they differ over a dim real; cursor mask blue), region boxes drawn on all three. */
export async function sideBySide(
  realRgba: Buffer,
  oursRgba: Buffer,
  delta: Float32Array,
  mask: Uint8Array,
  W: number,
  H: number,
  regions: Region[],
  file: string,
  label: string,
): Promise<void> {
  const diff = Buffer.alloc(W * H * 4);
  for (let p = 0, o = 0; p < W * H; p++, o += 4) {
    const g =
      (realRgba[o] * 0.3 + realRgba[o + 1] * 0.59 + realRgba[o + 2] * 0.11) *
      0.3;
    const d = Math.min(1, delta[p] / 90);
    diff[o] = Math.min(255, g + d * 255);
    diff[o + 1] = g * (1 - d);
    diff[o + 2] = mask[p] ? 200 : g * (1 - d);
    diff[o + 3] = 255;
  }
  const boxes = regions
    .filter((r) => r.rect)
    .map(
      (r) =>
        `<rect x="${r.rect!.x + 0.5}" y="${r.rect!.y + 0.5}" width="${r.rect!.w - 1}" height="${r.rect!.h - 1}" fill="none" stroke="#3cf" stroke-opacity="0.55" stroke-width="1"/>`,
    )
    .join("");
  const svg = (title: string) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${boxes}<rect x="0" y="${H - 18}" width="${W}" height="18" fill="#000" fill-opacity="0.6"/><text x="6" y="${H - 5}" font-family="sans-serif" font-size="12" fill="#fff">${title}</text></svg>`,
    );
  const panel = (buf: Buffer, title: string) =>
    sharp(buf, { raw: { width: W, height: H, channels: 4 } })
      .composite([{ input: svg(title), left: 0, top: 0 }])
      .png()
      .toBuffer();
  const [a, b, c] = await Promise.all([
    panel(realRgba, `real  ${label}`),
    panel(oursRgba, "ours"),
    panel(diff, "difference"),
  ]);
  await sharp({
    create: { width: W * 3, height: H, channels: 3, background: "#000" },
  })
    .composite([
      { input: a, left: 0, top: 0 },
      { input: b, left: W, top: 0 },
      { input: c, left: 2 * W, top: 0 },
    ])
    .jpeg({ quality: 82 })
    .toFile(file);
}
