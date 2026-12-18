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

/** The corpus file holding the RuneLite settings session tapes name by hash (hash -> value). */
export const SETTINGS_FILE = "settings.json";

type LooseChunk = { frames?: unknown };
const refOf = (ui: unknown): string | null => {
  if (!ui || typeof ui !== "object" || Array.isArray(ui)) return null;
  const rl = (ui as Record<string, unknown>).rl;
  if (!rl || typeof rl !== "object" || Array.isArray(rl)) return null;
  const keys = Object.keys(rl);
  const h = (rl as Record<string, unknown>).$rl;
  return keys.length === 1 && typeof h === "string" ? h : null;
};

/** The settings hashes a tape's chunks name (`{"$rl": hash}`, lib/reelTape). */
export function settingsHashes(chunks: readonly LooseChunk[]): Set<string> {
  const out = new Set<string>();
  for (const c of chunks)
    if (Array.isArray(c.frames))
      for (const f of c.frames) {
        const h = Array.isArray(f) ? refOf(f[5]) : null;
        if (h) out.add(h);
      }
  return out;
}

/**
 * A tape's chunks with the settings they name put in, as the site's player does (lib/studio/sessionLoader
 * withSettings): a value not held is taken out, so the settings stay as they were. Null when it names none.
 */
export function withSettings<T extends LooseChunk>(chunks: readonly T[], values: Readonly<Record<string, unknown>>): T[] | null {
  if (!settingsHashes(chunks).size) return null;
  return chunks.map((c) => {
    if (!Array.isArray(c.frames)) return c;
    const frames = (c.frames as unknown[]).map((f) => {
      const h = Array.isArray(f) ? refOf(f[5]) : null;
      if (!h) return f;
      const u = { ...(f as unknown[])[5] as Record<string, unknown> };
      if (h in values) u.rl = values[h];
      else delete u.rl;
      const g = [...(f as unknown[])];
      g[5] = u;
      return g;
    });
    return { ...c, frames };
  });
}
