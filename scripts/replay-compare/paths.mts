import path from "node:path";
import { fileURLToPath } from "node:url";

/** This tool's folder, the repo root and where everything it makes goes (gitignored). */
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");
export const OUT = path.join(HERE, "out");
