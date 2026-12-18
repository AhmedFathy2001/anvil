// Item Charges Improved (tictac7x-charges): item id -> config key, from the plugin jar's bytecode.
// usage: node charges-improved-table.mjs <jar> > out.json
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const jar = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icj-'));
execFileSync('unzip', ['-q', '-o', jar, '-d', dir]);
const root = path.join(dir, 'tictac7x/charges/items');
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.class') && files.push(path.join(d, e.name)); };
walk(root);
const SKIP_OVERRIDES = /\b(getCharges|getTotalCharges|getChargesString|getQuantities)\(/;
const out = {};
const skipped = [];
for (const f of files.sort()) {
  const sig = execFileSync('javap', ['-p', f], { encoding: 'utf8' });
  if (/abstract class/.test(sig) || /\$/.test(path.basename(f))) continue;
  const ext = /extends ([\w./$]+)/.exec(sig)?.[1] ?? '';
  const base = ext.split('.').pop();
  if (base === '_Potion' || SKIP_OVERRIDES.test(sig)) { if (base !== '_Potion') skipped.push(path.basename(f)); continue; }
  const code = execFileSync('javap', ['-c', '-p', '-constants', f], { encoding: 'utf8' });
  const init = code.split(/\n\s*\n/).find((b) => /<init>|public \w+\(tictac7x/.test(b) && /invokespecial.*<init>/.test(b));
  if (!init) { skipped.push(path.basename(f)); continue; }
  const lines = init.split('\n');
  // The config key: the first string constant (the super constructor's first argument).
  const keyLine = lines.find((l) => /ldc.*\/\/ String [a-z0-9_]+$/.test(l));
  const key = keyLine && /\/\/ String ([a-z0-9_]+)$/.exec(keyLine)[1];
  if (!key) { skipped.push(path.basename(f)); continue; }
  const storage = /ChargedItemWithStorage\b/.test(code) && base !== 'ChargedItem';
  const num = (l) => { const m = /(?:sipush|bipush)\s+(-?\d+)\s*$/.exec(l) ?? /ldc_?w?\s+#\d+\s+\/\/ int (-?\d+)\s*$/.exec(l) ?? /iconst_(m1|\d)\s*$/.exec(l); return m ? (m[1] === 'm1' ? -1 : Number(m[1])) : null; };
  for (let i = 0; i < lines.length; i++) {
    if (!/new\s+#\d+\s+\/\/ class tictac7x\/charges\/item\/triggers\/TriggerItem$/.test(lines[i])) continue;
    // new, dup, <id>, invokespecial TriggerItem.<init>(I)V [, <n>, invokevirtual fixedCharges]
    const id = num(lines[i + 2] ?? '');
    if (id == null || !/TriggerItem\."<init>":\(I\)V/.test(lines[i + 3] ?? '')) continue;
    let fixed = null;
    if (/fixedCharges/.test(lines[i + 5] ?? '')) fixed = num(lines[i + 4]);
    if (storage && fixed == null) continue;
    out[id] = fixed == null ? key : [key, fixed];
  }
}
process.stderr.write(`items ${Object.keys(out).length}, skipped ${skipped.join(' ')}\n`);
process.stdout.write(JSON.stringify(out));
