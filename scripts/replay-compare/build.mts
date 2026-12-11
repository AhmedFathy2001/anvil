/** Bundles entry.tsx (and the site code it pulls in) into out/page/bundle.js for the headless page. */
import fs from "node:fs";
import path from "node:path";

import * as esbuild from "esbuild";

import { HERE, OUT, ROOT } from "./paths.mts";

export async function buildPage(): Promise<string> {
  const dir = path.join(OUT, "page");
  fs.mkdirSync(dir, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(HERE, "entry.tsx")],
    bundle: true,
    outfile: path.join(dir, "bundle.js"),
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    nodePaths: [path.join(ROOT, "node_modules")],
    logLevel: "warning",
    plugins: [
      {
        name: "site",
        setup(b) {
          b.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: path.join(HERE, "nav.ts"),
          }));
          b.onResolve({ filter: /^@\// }, (a) =>
            b.resolve("./" + a.path.slice(2), {
              resolveDir: path.join(ROOT, "src"),
              kind: a.kind,
            }),
          );
        },
      },
    ],
  });
  fs.writeFileSync(
    path.join(dir, "index.html"),
    '<!doctype html><html><head><meta charset="utf-8"><title>replay-compare</title></head><body style="margin:0;background:#000"><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>',
  );
  return dir;
}
