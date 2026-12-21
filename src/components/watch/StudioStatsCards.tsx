import { compactCount } from '@/lib/contentViewLabels';
import type { StudioStats } from '@/lib/studioStats';

/** Four numbers over the last 28 days, drawn above Your content. A number with no source (watch hours) is left out. */
export function StudioStatStrip({ stats }: { stats: StudioStats }) {
  const items: { label: string; value: string; sub: string }[] = [
    { label: 'Streams', value: String(stats.streams), sub: `last ${stats.days} days` },
    { label: 'Peak viewers', value: String(stats.peakViewers), sub: 'most at once' },
    { label: 'Views', value: compactCount(stats.views), sub: 'streams, recordings, clips' },
    { label: 'New followers', value: String(stats.newFollowers), sub: `last ${stats.days} days` },
  ];
  return (
    <section aria-label={`Last ${stats.days} days`} className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="studio-stat-strip">
      {items.map((i) => (
        <div key={i.label} className="flex flex-col gap-1 rounded-xl border border-card-border bg-card-bg px-4 py-3.5">
          <span className="text-xs text-text-muted">{i.label}</span>
          <span className="font-mono text-2xl font-extrabold">{i.value}</span>
          <span className="text-xs text-text-dim">{i.sub}</span>
        </div>
      ))}
    </section>
  );
}

/** The Stream stats card: the same numbers, the peak of each stream as a bar, and the clips watched most. */
export function StudioStatsCard({ stats }: { stats: StudioStats }) {
  return (
    <section id="stats" aria-labelledby="stats-h" className="scroll-mt-20 rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5" data-testid="studio-stats-card">
      <h2 id="stats-h" className="flex items-center gap-2 text-lg font-bold">
        <span className="h-5 w-1 rounded-full bg-gold" />
        Stream stats
      </h2>
      <p className="mb-4 mt-1 text-[13px] text-text-muted">The last {stats.days} days.</p>
      <StudioStatStrip stats={stats} />
      <div className="mt-5">
        <p className="text-[13px] text-text-muted">Most watching at once, each stream</p>
        {stats.bars.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-card-border px-4 py-5 text-sm text-text-muted">No streams in this time yet.</p>
        ) : (
          <>
            <div className="mt-2 flex h-36 items-end gap-2 border-b border-card-border px-1 pt-2" role="img" aria-label={`Peak viewers of your last ${stats.bars.length} streams: ${stats.bars.map((b) => b.peak).join(', ')}`}>
              {stats.bars.map((b, i) => (
                <span
                  key={i}
                  title={`${b.label}: ${b.peak} watching at once`}
                  className={`flex-1 rounded-t ${i === stats.bars.length - 1 ? 'bg-gold' : 'bg-gold/50'}`}
                  style={{ height: `${Math.max(3, Math.round(b.height * 100))}%` }}
                />
              ))}
            </div>
            <p className="mt-1 flex justify-between text-[11px] text-text-dim">
              <span>{stats.bars[0].label}</span>
              <span>{stats.bars[stats.bars.length - 1].label}</span>
            </p>
          </>
        )}
      </div>
      <div className="mt-5">
        <p className="text-sm font-semibold">Most watched clips</p>
        {stats.topClips.length === 0 ? (
          <p className="mt-1 text-[13px] text-text-muted">None watched in this time yet.</p>
        ) : (
          <ul className="mt-1">
            {stats.topClips.map((c) => (
              <li key={c.id} className="flex gap-3 border-t border-card-border/60 py-1.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className="font-mono">{compactCount(c.views)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
