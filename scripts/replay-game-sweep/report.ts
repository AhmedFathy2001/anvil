/**
 * Merges every findings file in out/ (each check's shards) into out/report.md: per check, its classes
 * ranked by count with example ids, details and a repro command; and out/dumps/<check>-<n>.txt with
 * every kept example of a class. The earlier sweep's results (scripts/replay-sweep, loc/npc/item/seq/
 * spotanim models) are folded in when --legacy <results.json> is given.
 *
 *   npx tsx scripts/replay-game-sweep/report.ts [--legacy scripts/replay-sweep/out/<run>/results.json]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { OSRS_CACHE_ID } from '../../src/lib/replay3d/cachePaths.ts';
import { OUT, opt } from './common.ts';

interface Cls {
  cls: string;
  count: number;
  things: number;
  examples: { id: string; detail: string }[];
}
interface File {
  check: string;
  totals: Record<string, number>;
  classes: Cls[];
  seconds?: number;
}

const argv = process.argv.slice(2);
const files = readdirSync(OUT).filter((f) => f.endsWith('.json') && !f.includes('-one'));
const byCheck = new Map<string, { totals: Record<string, number>; classes: Map<string, Cls>; seconds: number; files: string[] }>();
for (const name of files) {
  const d = JSON.parse(readFileSync(path.join(OUT, name), 'utf8')) as File;
  if (!d.check || !d.classes) continue;
  // Separate runs over recorded templates keep their own section (the file name says which).
  const key = /templates-|recorded-|edges-/.test(name) ? `${d.check} (${name.replace(/\.json$/, '').replace(/^.*?(templates-|recorded-|edges-)/, '')})` : d.check;
  let c = byCheck.get(key);
  if (!c) byCheck.set(key, (c = { totals: {}, classes: new Map(), seconds: 0, files: [] }));
  c.files.push(name);
  c.seconds += d.seconds ?? 0;
  for (const [k, v] of Object.entries(d.totals)) c.totals[k] = (c.totals[k] ?? 0) + v;
  for (const cl of d.classes) {
    const have = c.classes.get(cl.cls);
    if (!have) c.classes.set(cl.cls, { ...cl, examples: [...cl.examples] });
    else {
      have.count += cl.count;
      have.things += cl.things;
      for (const e of cl.examples) if (have.examples.length < 12) have.examples.push(e);
    }
  }
}

const legacy = opt(argv, '--legacy');
if (legacy && existsSync(legacy)) {
  const d = JSON.parse(readFileSync(legacy, 'utf8')) as { kinds: { kind: string; swept: number; failed: number }[]; classes: { kind: string; cls: string; count: number; examples: { id: number; detail: string }[] }[]; seconds: number };
  const c = { totals: Object.fromEntries(d.kinds.map((k) => [`${k.kind} swept`, k.swept])), classes: new Map<string, Cls>(), seconds: d.seconds, files: [legacy] };
  for (const cl of d.classes) c.classes.set(`${cl.kind}: ${cl.cls}`, { cls: `${cl.kind}: ${cl.cls}`, count: cl.count, things: cl.count, examples: cl.examples.map((e) => ({ id: `${cl.kind} ${e.id}`, detail: e.detail })) });
  byCheck.set('models and animations (scripts/replay-sweep)', c);
}

/** A command that shows one example again. */
function repro(check: string, id: string): string {
  const env = 'OSRS_CACHE_DIR=<cache dir>';
  let m = /p(\d) chunk (\d+),(\d+) .*?r(\d) -> plane (\d)/.exec(id);
  if (m) return `${env} npx tsx scripts/replay-game-sweep/instances.ts --mode files --only ${m[1]},${m[2]},${m[3]},${m[4]},${m[5]}`;
  m = /^area (\d+),(\d+)/.exec(id);
  if (m) return `${env} npx tsx scripts/replay-game-sweep/instances.ts --mode scene --area ${m[1]},${m[2]}`;
  m = /^square (\d+),(\d+)/.exec(id);
  if (m) return `${env} npx tsx scripts/replay-game-sweep/map.ts --only ${m[1]},${m[2]}`;
  if (check.startsWith('instances-edges')) return `${env} npx tsx scripts/replay-game-sweep/instances.ts --mode edges --templates <templates.json>`;
  if (/^template \d+/.test(id)) return `${env} npx tsx scripts/replay-game-sweep/map.ts --templates <templates.json>`;
  if (id.startsWith('item ')) return `${env} npx tsx scripts/replay-game-sweep/items.ts`;
  if (id.startsWith('interface ')) return `${env} npx tsx scripts/replay-game-sweep/interfaces.ts`;
  return '';
}

const lines: string[] = [];
lines.push(`# Scene-replay game sweep`, '');
lines.push(`Cache ${OSRS_CACHE_ID}, written ${new Date().toISOString()}. Counts are findings (one per tile, loc or id); "things" are distinct chunks, squares, templates or ids. Classes hold no ids; examples do.`, '');
const all = [...byCheck].flatMap(([check, c]) => [...c.classes.values()].map((cl) => ({ check, ...cl })));
all.sort((a, b) => b.count - a.count);
lines.push(`## All classes by count`, '', '| # | count | things | check | class |', '|---|---|---|---|---|');
all.forEach((c, i) => lines.push(`| ${i + 1} | ${c.count} | ${c.things} | ${c.check} | ${c.cls.replace(/\|/g, '/')} |`));
lines.push('');
mkdirSync(path.join(OUT, 'dumps'), { recursive: true });
for (const [check, c] of byCheck) {
  lines.push(`## ${check}`, '');
  lines.push(`Totals: ${Object.entries(c.totals).map(([k, v]) => `${k} ${v}`).join(', ')}. ${c.seconds ? `${Math.round(c.seconds)} s of work. ` : ''}Files: ${c.files.join(', ')}.`, '');
  const list = [...c.classes.values()].sort((a, b) => b.count - a.count);
  if (!list.length) lines.push('No findings.', '');
  list.forEach((cl, n) => {
    const dump = `${check.replace(/[^a-z0-9]+/gi, '-')}-${n + 1}.txt`;
    writeFileSync(path.join(OUT, 'dumps', dump), [`${check}: ${cl.cls}`, `${cl.count} findings, ${cl.things} things`, '', ...cl.examples.map((e) => `${e.id}\n    ${e.detail}\n    repro: ${repro(check, e.id)}`)].join('\n') + '\n');
    lines.push(`### ${cl.count} x ${cl.cls}`, '', `${cl.things} distinct. Dump: dumps/${dump}`, '');
    for (const e of cl.examples.slice(0, 4)) lines.push(`- \`${e.id}\`${e.detail ? `: ${e.detail.slice(0, 200)}` : ''}`);
    const r = cl.examples[0] ? repro(check, cl.examples[0].id) : '';
    if (r) lines.push('', `Repro: \`${r}\``);
    lines.push('');
  });
}
writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'));
console.error(`wrote ${path.join(OUT, 'report.md')}: ${all.length} classes across ${byCheck.size} checks`);
