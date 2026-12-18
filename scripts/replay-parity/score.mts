/**
 * Scores one rendered frame against its capture with this checkout's scorer (replay-compare's
 * compareFrame), whatever checkout drew it, so two runs are always scored the same way.
 * replay-compare's "top-left" column below the overlays is scored apart here as "infoboxes".
 */
import fs from "node:fs";

import sharp from "sharp";

import { clientFrames } from "../../src/lib/replay3d/gameView.ts";
import { compareFrame, regionsOf, sideBySide, type Region, type Sidecar } from "../replay-compare/compare.mts";
import { groupOf, type Group } from "./common.mts";

export interface RegionResult {
  ssim: number;
  mismatch: number;
  /** Pixels scored. */
  n: number;
  kind: string | null;
}
export interface FrameResult {
  case: string;
  kind: string;
  tape: string;
  area: string;
  epochMs: number;
  sceneMs: number | null;
  whole: { ssim: number; mismatch: number };
  regions: Record<string, RegionResult>;
  groups: Partial<Record<Group, { ssim: number; mismatch: number; n: number }>>;
}

export function parityRegions(side: Sidecar): Region[] {
  return regionsOf(side).map((r) => (r.name === "top-left" && r.rect && r.rect.y >= 200 ? { ...r, name: "infoboxes" } : r));
}

type Frame = unknown[];
/** Recorded mouse spots (epoch, x, y) of a tape, for masking the cursor ours draws and the capture lacks. */
export function mouseSpots(chunks: { frames?: Frame[] }[]): { epoch: number; x: number; y: number }[] {
  const frames: Frame[] = [];
  for (const c of chunks) for (const f of c.frames ?? []) if (!frames.length || (f[0] as number) > (frames[frames.length - 1][0] as number)) frames.push(f);
  frames.sort((a, b) => (a[0] as number) - (b[0] as number));
  const out: { epoch: number; x: number; y: number }[] = [];
  frames.forEach((f, i) => {
    const ui = f[5] as { mv?: unknown } | null;
    if (!ui || i === 0) return;
    for (const { s } of clientFrames(ui.mv)) out.push({ epoch: (frames[i - 1][0] as number) + s[8], x: s[6], y: s[7] });
  });
  return out.sort((a, b) => a.epoch - b.epoch);
}

function cursorMask(spots: { epoch: number; x: number; y: number }[], epoch: number, W: number, H: number): Uint8Array {
  const m = new Uint8Array(W * H);
  for (const s of spots) {
    if (Math.abs(s.epoch - epoch) > 120 || s.x < 0 || s.y < 0) continue;
    for (let y = Math.max(0, s.y - 4); y < Math.min(H, s.y + 34); y++) for (let x = Math.max(0, s.x - 4); x < Math.min(W, s.x + 26); x++) m[y * W + x] = 1;
  }
  return m;
}

const rgba = (file: string, W: number, H: number) => sharp(file).resize(W, H, { kernel: "lanczos3", fit: "fill" }).removeAlpha().ensureAlpha().raw().toBuffer();

export async function scoreFrame(
  realPng: string,
  sidecar: string,
  oursPng: string,
  spots: { epoch: number; x: number; y: number }[],
  sbsOut?: string,
): Promise<Pick<FrameResult, "whole" | "regions" | "groups">> {
  const side = JSON.parse(fs.readFileSync(sidecar, "utf8")) as Sidecar;
  const [W, H] = side.canvas;
  const [real, ours] = await Promise.all([rgba(realPng, W, H), rgba(oursPng, W, H)]);
  const regions = parityRegions(side);
  const mask = cursorMask(spots, side.epochMs, W, H);
  const { score, delta } = compareFrame(real, ours, W, H, regions, mask);
  if (sbsOut) await sideBySide(real, ours, delta, mask, W, H, regions, sbsOut, `${side.epochMs}`);
  const out: Record<string, RegionResult> = {};
  for (const [name, s] of Object.entries(score.regions)) out[name] = { ssim: s.ssim, mismatch: s.mismatch, n: s.n, kind: s.kind };
  const groups: FrameResult["groups"] = {};
  for (const [name, s] of Object.entries(out)) {
    const g = groupOf(name);
    if (!g || !s.n || !Number.isFinite(s.ssim)) continue;
    const a = groups[g] ?? { ssim: 0, mismatch: 0, n: 0 };
    // Pixel-weighted across the group's regions.
    groups[g] = { ssim: (a.ssim * a.n + s.ssim * s.n) / (a.n + s.n), mismatch: (a.mismatch * a.n + s.mismatch * s.n) / (a.n + s.n), n: a.n + s.n };
  }
  return { whole: { ssim: score.whole.ssim, mismatch: score.whole.mismatch }, regions: out, groups };
}
