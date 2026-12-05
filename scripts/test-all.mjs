// Runs every `test:*` script in package.json, in sequence, and reports one summary.
//
// DISCOVERED, not listed. The repo has no test runner — each suite is a hand-written `test:*` script
// over node:test — and for a long time there was no aggregate at all, so CI ran two of them and four
// test files (board-misconfig, draft-control, event-stage, weekly-stage) were reachable by no script
// whatsoever and had never run in CI. Enumerating scripts here by hand would just re-create that
// drift, so this reads package.json instead: add a `test:*` script and it is covered automatically.
//
// Keeps going after a failure rather than stopping at the first, so one run tells you everything
// that is broken. Exits non-zero if any suite failed.
//
// SHARDING. `node scripts/test-all.mjs --shard=2/6` runs only the second of six slices, so CI can run
// the slices on separate runners, each against its own Postgres. Suites within a slice still run one
// after another, exactly as in an unsharded run. Every suite lands in exactly one slice, decided
// deterministically: heaviest first, each to the slice with the least total so far, using the
// last measured seconds per suite in test-weights.json (a suite not listed there counts as 3s).
// The weights only balance the slices; a stale or missing entry never drops or repeats a suite.

import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

const suites = Object.keys(pkg.scripts ?? {})
  .filter((name) => name.startsWith('test:'))
  .sort();

if (suites.length === 0) {
  console.error('No test:* scripts found in package.json.');
  process.exit(1);
}

const shardArg = process.argv.slice(2).find((a) => a.startsWith('--shard='));
let selected = suites;
if (shardArg) {
  const m = /^--shard=(\d+)\/(\d+)$/.exec(shardArg);
  const index = m ? Number(m[1]) : 0;
  const total = m ? Number(m[2]) : 0;
  if (!m || total < 1 || index < 1 || index > total) {
    console.error(`Bad ${shardArg}: expected --shard=<i>/<n> with 1 <= i <= n.`);
    process.exit(1);
  }
  let weights = {};
  try {
    weights = JSON.parse(readFileSync(path.join(root, 'scripts', 'test-weights.json'), 'utf8'));
  } catch {
    // No weights: every suite counts the same, which still splits them evenly by count.
  }
  const weightOf = (name) => (typeof weights[name] === 'number' ? weights[name] : 3);
  // Heaviest first; ties by name so the order never depends on object key order.
  const byWeight = [...suites].sort((a, b) => weightOf(b) - weightOf(a) || a.localeCompare(b));
  const loads = Array.from({ length: total }, () => 0);
  const owner = new Map();
  for (const name of byWeight) {
    let best = 0;
    for (let i = 1; i < total; i++) if (loads[i] < loads[best]) best = i;
    loads[best] += weightOf(name);
    owner.set(name, best);
  }
  selected = suites.filter((name) => owner.get(name) === index - 1);
  console.log(`Shard ${index}/${total}: ${selected.length} of ${suites.length} suites (~${loads[index - 1]}s)`);
}

console.log(`Running ${selected.length} test suites\n`);

const failed = [];
for (const name of selected) {
  process.stdout.write(`── ${name} `.padEnd(40, '─') + '\n');
  const res = spawnSync('npm', ['run', '--silent', name], {
    cwd: root,
    stdio: 'inherit',
    // npm is a shell script on Windows; harmless elsewhere.
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) failed.push(name);
}

console.log('\n' + '='.repeat(40));
console.log(`${selected.length - failed.length}/${selected.length} suites passed`);
if (failed.length) {
  console.log('FAILED:');
  for (const name of failed) console.log(`  - ${name}`);
  process.exit(1);
}
