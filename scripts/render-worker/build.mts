/** Bundles entry.tsx (and the site code it pulls in) into <out>/bundle.js + index.html for the render page. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");

export async function buildPage(out: string): Promise<string> {
  fs.mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(HERE, "entry.tsx")],
    bundle: true,
    outfile: path.join(out, "bundle.js"),
    format: "esm",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    nodePaths: [path.join(ROOT, "node_modules")],
    logLevel: "warning",
    plugins: [
      {
        name: "site",
        setup(b) {
          b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: path.join(HERE, "nav.ts") }));
          b.onResolve({ filter: /^@\// }, (a) => b.resolve("./" + a.path.slice(2), { resolveDir: path.join(ROOT, "src"), kind: a.kind }));
        },
      },
    ],
  });
  fs.writeFileSync(
    path.join(out, "index.html"),
    '<!doctype html><html><head><meta charset="utf-8"><title>render</title></head><body style="margin:0;background:#000"><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>',
  );
  return out;
}

// `npx tsx scripts/render-worker/build.mts <out>`: build only (the Docker image bakes the page in).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildPage(path.resolve(process.argv[2] ?? path.join(HERE, "out", "page")));
}
