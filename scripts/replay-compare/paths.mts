import path from "node:path";
import { fileURLToPath } from "node:url";

/** This tool's folder, the repo root and where everything it makes goes (gitignored). */
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");
/** REPLAY_COMPARE_OUT: another folder for it (runs side by side each keep their own). */
export const OUT = process.env.REPLAY_COMPARE_OUT ? path.resolve(process.env.REPLAY_COMPARE_OUT) : path.join(HERE, "out");
