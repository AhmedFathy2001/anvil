/** Shared bits of the parity harness: arguments, the corpus manifest, and how regions group. */
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Default corpus: beside the checkouts, outside git. REPLAY_PARITY_CORPUS overrides. */
export const CORPUS_DEFAULT = process.env.REPLAY_PARITY_CORPUS ?? path.resolve(HERE, "../../../replay-parity-corpus");

export const argOf = (argv: string[], k: string): string | undefined => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
export const argsOf = (argv: string[], k: string): string[] => argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]] : []));

export interface FrameEntry {
  epochMs: number;
  /** Map region (64x64 tiles) our tile was in, -1 unknown. */
  region: number;
  plane: number;
  tile: [number, number] | null;
  bankOpen: boolean;
  area: string;
}
export interface CaseEntry {
  /** <tape>@<capture folder> */
  id: string;
  tape: string;
  tapeNum: number;
  kind: "session" | "ring" | "fixture";
  source: string;
  raid: string | null;
  captureDir: string;
  capturesInSpan: number;
  frames: FrameEntry[];
}
export interface Manifest {
  builtAt: string;
  perCase: number;
  captureRoot: string;
  cases: CaseEntry[];
  unpairedTapes: string[];
  uncoveredCaptures: string[];
}

/** Region groups the report scores by: replay-compare's region names folded into screen parts. */
export const GROUPS = ["scene", "chatbox", "side", "minimap", "overlays", "top-left"] as const;
export type Group = (typeof GROUPS)[number];
export const groupOf = (region: string): Group | null =>
  region === "game"
    ? "scene"
    : region === "chatbox"
      ? "chatbox"
      : region.startsWith("side:") || region === "tabs"
        ? "side"
        : region === "minimap" || region === "orbs"
          ? "minimap"
          : region === "infoboxes" || region === "xp"
            ? "overlays"
            : region === "top-left"
              ? "top-left"
              : null;

/** How far a region is from the real frame: 0 same, higher worse (1 - SSIM plus the mismatch share). */
export const gapOf = (s: { ssim: number; mismatch: number }) => 1 - s.ssim + s.mismatch;
