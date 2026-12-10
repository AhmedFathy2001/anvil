/** The sweep's ranked report page: failure classes by count with examples, then per-kind totals. */
import type { SweepReport } from './sweep.ts';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v.toFixed(v < 10 ? 1 : 0)} ms`);

export function renderReport(r: SweepReport): string {
  const kindRows = r.kinds
    .map((k) => {
      const skipped = Object.entries(k.skipped)
        .map(([why, n]) => `${n} ${esc(why)}`)
        .join('<br>');
      return `<tr><td>${k.kind}</td><td>${k.inCache}</td><td>${k.swept}${k.sampled ? `<br><small>sampled: ${esc(k.sampled)}</small>` : ''}</td><td>${k.passed}</td><td class="${k.failed ? 'bad' : ''}">${k.failed}</td><td><small>${skipped || '0'}</small></td><td>${ms(k.ms.p50)}</td><td>${ms(k.ms.p95)}</td><td>${ms(k.ms.max)}</td><td>${ms(k.ms.total)}</td></tr>`;
    })
    .join('\n');
  const classRows = r.classes
    .map((c, i) => {
      const ex = c.examples
        .map((e) => `<span title="${esc(e.detail)}">${esc(e.label)}</span>`)
        .join(', ');
      const details = [...new Set(c.examples.map((e) => e.detail).filter(Boolean))].slice(0, 3);
      return `<tr><td>${i + 1}</td><td>${c.count}</td><td>${c.kind}</td><td><code>${esc(c.cls)}</code>${details.length ? `<div class="d">${details.map((d) => esc(d)).join('<br>')}</div>` : ''}</td><td class="ex">${ex}${c.count > c.examples.length ? ', ...' : ''}</td></tr>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Replay sweep ${esc(r.at)}</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#222;background:#fafaf7}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}
table{border-collapse:collapse;width:100%;background:#fff}
td,th{border:1px solid #ddd;padding:4px 8px;text-align:left;vertical-align:top}
th{background:#eee}code{font-size:12px;word-break:break-word}
.bad{color:#b00020;font-weight:600}.ex{font-size:12px;max-width:40em}.d{color:#666;font-size:11px;margin-top:3px;word-break:break-word}
.meta{color:#666}
</style></head><body>
<h1>Replay data sweep</h1>
<p class="meta">${esc(r.at)}, ${ms(r.seconds * 1000)} wall, ${r.workers} workers, ${r.workerDeaths} worker deaths. Cache: <code>${esc(r.cacheDir)}</code>.
${r.partial ? `<b>Checkpoint: ${esc(r.partial)}.</b> ` : ''}${r.notes.map((n) => esc(n)).join(' ')}<br>Hover an example for its detail. Map examples are square x_y (world tile x,y of its south-west corner).</p>
<h2>Failure classes (${r.classes.length})</h2>
<table><tr><th>#</th><th>Ids</th><th>Kind</th><th>Class</th><th>Examples</th></tr>
${classRows || '<tr><td colspan="5">None.</td></tr>'}
</table>
<h2>By kind</h2>
<table><tr><th>Kind</th><th>In cache</th><th>Swept</th><th>Passed</th><th>Failed</th><th>Skipped (nothing to check)</th><th>p50</th><th>p95</th><th>Max</th><th>Total CPU</th></tr>
${kindRows}
</table>
</body></html>
`;
}
