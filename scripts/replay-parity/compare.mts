/**
 * Compares two parity runs (run.mts) frame by frame and part by part.
 *
 *   npx tsx scripts/replay-parity/compare.mts <baseRun> <newRun> [--noise FILE] [--out DIR]
 *   npx tsx scripts/replay-parity/compare.mts --calibrate <runA> <runB> [--noise FILE]
 *
 * --calibrate: two runs of the same checkout; what moves between them is noise. Writes the noise
 * file (default <corpus>/noise.json): per screen part, the largest move of an area's mean gap and
 * the 99th percentile of one frame's move, and the thresholds compare uses (1.5x those, with floors).
 *
 * compare: for every area x part, the mean change in gap (1 - SSIM + mismatch) over the frames both
 * runs drew. Worse beyond the area threshold is flagged, as is any single frame worse beyond the
 * frame threshold. Writes compare.md and compare.json (to --out, default the new run's folder) and
 * exits 1 when something got worse.
 */
import fs from "node:fs";
import path from "node:path";

import { argOf, CORPUS_DEFAULT, gapOf, GROUPS, type Group } from "./common.mts";
import { relabel, type RunFile } from "./report.mts";

const argv = process.argv.slice(2);
const calibrate = argv.includes("--calibrate");
const pos = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && ["--noise", "--out", "--corpus"].includes(argv[i - 1])));
if (pos.length < 2) {
  console.error("usage: compare.mts [--calibrate] <runA> <runB> [--noise FILE] [--out DIR]");
  process.exit(2);
}
const [A, B] = pos.map((p) => path.resolve(p));
const NOISE = path.resolve(argOf(argv, "--noise") ?? path.join(path.resolve(argOf(argv, "--corpus") ?? CORPUS_DEFAULT), "noise.json"));
const load = (d: string): RunFile => JSON.parse(fs.readFileSync(path.join(d, "results.json"), "utf8"));
const a = load(A);
const b = load(B);
{
  const mf = path.join(path.resolve(argOf(argv, "--corpus") ?? CORPUS_DEFAULT), "manifest.json");
  if (fs.existsSync(mf)) for (const r of [a, b]) relabel(r.frames, JSON.parse(fs.readFileSync(mf, "utf8")));
}

interface Pair {
  case: string;
  area: string;
  epochMs: number;
  group: Group;
  gapA: number;
  gapB: number;
  d: number;
  dSsim: number;
  dMismatch: number;
}
const byKey = new Map(a.frames.map((f) => [`${f.case}@${f.epochMs}`, f]));
const pairs: Pair[] = [];
for (const fb of b.frames) {
  const fa = byKey.get(`${fb.case}@${fb.epochMs}`);
  if (!fa) continue;
  for (const g of GROUPS) {
    const sa = fa.groups[g];
    const sb = fb.groups[g];
    if (!sa || !sb) continue;
    pairs.push({ case: fb.case, area: fb.area, epochMs: fb.epochMs, group: g, gapA: gapOf(sa), gapB: gapOf(sb), d: gapOf(sb) - gapOf(sa), dSsim: sb.ssim - sa.ssim, dMismatch: sb.mismatch - sa.mismatch });
  }
}
const onlyA = a.frames.length - new Set(pairs.map((p) => `${p.case}@${p.epochMs}`)).size;
const mean = (x: number[]) => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : 0);
const cellsOf = () => {
  const m = new Map<string, Pair[]>();
  for (const p of pairs) m.set(`${p.area}\u0000${p.group}`, [...(m.get(`${p.area}\u0000${p.group}`) ?? []), p]);
  return [...m].map(([k, list]) => {
    const [area, group] = k.split("\u0000");
    return { area, group: group as Group, n: list.length, d: mean(list.map((p) => p.d)), dSsim: mean(list.map((p) => p.dSsim)), dMismatch: mean(list.map((p) => p.dMismatch)), gapA: mean(list.map((p) => p.gapA)), gapB: mean(list.map((p) => p.gapB)) };
  });
};

type Noise = Record<Group, { cellNoise: number; frameNoise: number; cell: number; frame: number }>;

if (calibrate) {
  const cs = cellsOf();
  const noise = {} as Noise;
  for (const g of GROUPS) {
    const cellNoise = Math.max(0, ...cs.filter((c) => c.group === g).map((c) => Math.abs(c.d)));
    const fd = pairs.filter((p) => p.group === g).map((p) => Math.abs(p.d)).sort((x, y) => x - y);
    const frameNoise = fd.length ? fd[Math.min(fd.length - 1, Math.floor(fd.length * 0.99))] : 0;
    // Floors: a part never flags on less than these, however still two runs were.
    noise[g] = { cellNoise, frameNoise, cell: Math.max(0.01, cellNoise * 1.5), frame: Math.max(0.03, frameNoise * 1.5) };
  }
  fs.writeFileSync(NOISE, JSON.stringify({ from: [A, B], frames: pairs.length / GROUPS.length, at: new Date().toISOString(), noise }, null, 1));
  console.log(`noise from ${pairs.length} frame x part pairs -> ${NOISE}`);
  for (const g of GROUPS) console.log(`  ${g.padEnd(9)} area mean moved up to ${noise[g].cellNoise.toFixed(4)}, frame p99 ${noise[g].frameNoise.toFixed(4)} -> thresholds ${noise[g].cell.toFixed(4)} / ${noise[g].frame.toFixed(4)}`);
  process.exit(0);
}

const noise: Noise | null = fs.existsSync(NOISE) ? JSON.parse(fs.readFileSync(NOISE, "utf8")).noise : null;
if (!noise) console.warn(`no noise file at ${NOISE}: using floors (0.01 area, 0.03 frame); calibrate with --calibrate on two runs of one checkout`);
const thr = (g: Group) => noise?.[g] ?? { cell: 0.01, frame: 0.03 };
const cs = cellsOf().sort((x, y) => y.d - x.d);
const worse = cs.filter((c) => c.d > thr(c.group).cell);
const better = cs.filter((c) => c.d < -thr(c.group).cell).reverse();
const worseFrames = pairs.filter((p) => p.d > thr(p.group).frame).sort((x, y) => y.d - x.d);

const OUT = path.resolve(argOf(argv, "--out") ?? B);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "compare.json"), JSON.stringify({ base: { dir: A, ...a.meta }, next: { dir: B, ...b.meta }, noise, cells: cs, worse, better, worseFrames }, null, 1));
const f3 = (x: number) => (x >= 0 ? "+" : "") + x.toFixed(3);
const md: string[] = [
  `# Parity: ${b.meta.label} (${b.meta.sha}) against ${a.meta.label} (${a.meta.sha})`,
  "",
  `${pairs.length / GROUPS.length | 0} frames in both${onlyA ? `, ${onlyA} drawn only by the base` : ""}. Gap = 1 - SSIM + mismatch; + is worse.`,
  "",
  `## Worse (${worse.length} area x part past the noise threshold)`,
  "",
  "| area | part | frames | gap before | gap after | change | SSIM change | mismatch change |",
  "|---|---|---|---|---|---|---|---|",
  ...worse.map((c) => `| ${c.area} | ${c.group} | ${c.n} | ${c.gapA.toFixed(3)} | ${c.gapB.toFixed(3)} | ${f3(c.d)} | ${f3(c.dSsim)} | ${f3(c.dMismatch)} |`),
  "",
  `## Better (${better.length})`,
  "",
  "| area | part | frames | gap before | gap after | change |",
  "|---|---|---|---|---|---|",
  ...better.map((c) => `| ${c.area} | ${c.group} | ${c.n} | ${c.gapA.toFixed(3)} | ${c.gapB.toFixed(3)} | ${f3(c.d)} |`),
  "",
  `## Single frames worse past the frame threshold (${worseFrames.length}, top 40)`,
  "",
  ...worseFrames.slice(0, 40).map((p) => `- ${p.area}, ${p.group}: ${p.case} ${p.epochMs} gap ${p.gapA.toFixed(3)} -> ${p.gapB.toFixed(3)} (${f3(p.d)})`),
];
fs.writeFileSync(path.join(OUT, "compare.md"), md.join("\n") + "\n");
console.log(md.slice(0, 12 + worse.length).join("\n"));
console.log(`\n${worse.length} worse, ${better.length} better, ${worseFrames.length} single frames worse -> ${path.join(OUT, "compare.md")}`);
process.exit(worse.length || worseFrames.length ? 1 : 0);
