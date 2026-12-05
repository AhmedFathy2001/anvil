import LocalTime from '@/components/LocalTime';
import type { PageGameStats as Stats } from '@/lib/gameValues';

/**
 * A log page's boss stats the game keeps (lib/gameValues): Doom's per-level delves and times, the
 * Colosseum's waves and run times, and any time the log page itself prints (marked as such).
 * Lifetime numbers from the game, plus per-wave clears that only count from the day tracking began,
 * and say so.
 */
export default function PageGameStats({ stats, shown = [] }: { stats: Stats; shown?: string[] }) {
  // The page's own counter lines (read off the log) may already say "Total delves": once is enough.
  // A line that says it better ("Deepest delve" over our "Deepest level cleared") hides ours too.
  const already = new Set(shown.map((l) => l.trim().toLowerCase()));
  const facts = stats.facts.filter(
    (f) => !already.has(f.label.toLowerCase()) && !(f.supersededBy && already.has(f.supersededBy.toLowerCase())),
  );
  return (
    <div className="mb-3 space-y-2">
      {facts.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {facts.map((f) => (
            <span
              key={f.label}
              className="text-xs text-text-muted"
              title={f.from === 'log' ? 'Read off this page of your collection log in game' : undefined}
            >
              {f.label}: <span className="font-mono text-foreground/90">{f.value}</span>
              {f.from === 'log' && <span className="text-[10px] text-text-dim"> (from the log page)</span>}
            </span>
          ))}
        </div>
      )}

      {stats.levels && (
        <div className="overflow-x-auto">
          <table className="text-[11px] border-collapse">
            <thead>
              <tr className="text-text-muted">
                <th className="text-left font-normal pr-3 py-0.5">Level</th>
                {stats.levels.map((l) => (
                  <th key={l.level} className="font-mono font-normal px-2 py-0.5 text-right">{l.level}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="text-text-muted pr-3 py-0.5">Completions</td>
                {stats.levels.map((l) => (
                  <td key={l.level} className="font-mono px-2 py-0.5 text-right text-foreground/90">
                    {l.clears != null ? l.clears.toLocaleString('en-US') : '-'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="text-text-muted pr-3 py-0.5">Best time</td>
                {stats.levels.map((l) => (
                  <td key={l.level} className="font-mono px-2 py-0.5 text-right text-gold">{l.best ?? '-'}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {stats.waves && (
        <div className="rounded-lg border border-card-border bg-brown-dark/40 p-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-2">
            <span className="text-xs font-medium">
              Clears per wave{' '}
              <span className="text-text-muted font-normal">
                since Anvil started tracking
                {stats.waves.since && (
                  <>
                    {' '}(<LocalTime date={stats.waves.since} format="date" />)
                  </>
                )}
              </span>
            </span>
            {stats.waves.lifetime && (
              <span className="text-[11px] text-text-muted">
                Lifetime, from the game: {stats.waves.lifetime.value.toLocaleString('en-US')} {stats.waves.lifetime.label.toLowerCase()}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {stats.waves.cells.map((c) => (
              <span
                key={c.wave}
                className="text-[11px] px-1.5 py-0.5 rounded border border-card-border"
                title={`Wave ${c.wave}: ${c.clears.toLocaleString('en-US')} clear${c.clears === 1 ? '' : 's'} since Anvil started tracking`}
              >
                <span className="text-text-muted">Wave {c.wave}</span>{' '}
                <span className="font-mono text-gold">{c.clears.toLocaleString('en-US')}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
