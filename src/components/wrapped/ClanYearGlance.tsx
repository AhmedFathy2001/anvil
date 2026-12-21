import type { ClanSlide } from '@/lib/clanYearRules';
import { CLAN_WHAT_COUNTS } from '@/lib/clanYearRules';

/** Slides with nothing to read at a glance: the title cards and the member's own. */
const SKIP = new Set(['opening', 'close', 'you']);

/**
 * The year written out under the story: one card per slide, so the page reads without tapping
 * through, and a visitor sees the clan's year at once.
 */
export function ClanYearGlance({ slides }: { slides: ClanSlide[] }) {
  const shown = slides.filter((s) => !SKIP.has(s.id));
  if (shown.length === 0) return null;
  return (
    <div className="gap-3 sm:columns-2">
      {shown.map((s) => (
        <article key={s.id} className="mb-3 break-inside-avoid overflow-hidden rounded-xl border border-card-border bg-card-bg">
          <div className="relative min-h-24 overflow-hidden pt-10" style={{ backgroundColor: `${s.accent}22` }}>
            {s.scene ? <img src={s.scene} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" style={{ filter: 'brightness(0.55) saturate(1.05)' }} /> : null}
            <div className="absolute inset-0 bg-gradient-to-t from-card-bg via-card-bg/40 to-transparent" />
            <div className="relative px-4 pb-2">
              <div className="text-xs font-semibold" style={{ color: s.accent }}>
                {s.kicker}
              </div>
              <div className="display text-xl font-bold leading-tight text-white">{s.big}</div>
            </div>
          </div>
          <div className="px-4 pb-3 pt-2">
            <p className="text-sm text-text-muted">{s.line}</p>
            {s.rows.length > 0 && (
              <ul className="mt-2 divide-y divide-card-border/60">
                {s.rows.slice(0, 3).map((r) => (
                  <li key={`${r.label}-${r.detail ?? ''}`} className="flex items-center gap-2.5 py-1.5 text-sm">
                    {r.icon ? <img src={r.icon} alt="" className="wr-px h-5 w-[22px] shrink-0 object-contain" /> : null}
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${r.gold ? 'font-semibold text-gold' : ''}`}>{r.label}</span>
                      {r.detail ? <span className="block truncate text-xs text-text-muted">{r.detail}</span> : null}
                    </span>
                    {r.value ? <span className="shrink-0 font-semibold tabular-nums">{r.value}</span> : null}
                  </li>
                ))}
              </ul>
            )}
            {s.rows.length > 3 && <p className="mt-1 text-xs text-text-muted">And {s.rows.length - 3} more in the story.</p>}
          </div>
        </article>
      ))}
    </div>
  );
}

const GROUPS = [
  { kind: 'Counts', title: 'What counts' },
  { kind: 'Estimated', title: 'Estimated' },
  { kind: 'Left out', title: 'Left out' },
] as const;

/** The honesty rules, folded: grouped once instead of a label on every line. */
export function ClanWhatCounts() {
  return (
    <details className="group rounded-xl border border-card-border bg-card-bg">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
        <span>
          <span className="font-semibold">How Anvil counted this</span>
          <span className="ml-2 text-text-muted">Only members on Anvil, from the day they joined.</span>
        </span>
        <span className="shrink-0 text-text-muted transition-transform group-open:rotate-180" aria-hidden>
          ▾
        </span>
      </summary>
      <div className="grid gap-5 border-t border-card-border px-4 py-4 sm:grid-cols-[2fr_1fr]">
        {(['Counts', 'rest'] as const).map((col) => (
          <div key={col} className="space-y-4">
            {GROUPS.filter((g) => (col === 'Counts' ? g.kind === 'Counts' : g.kind !== 'Counts')).map((g) => (
              <div key={g.kind}>
                <h3 className="mb-1.5 text-sm font-semibold text-gold">{g.title}</h3>
                <ul className="space-y-1.5 text-sm text-text-muted">
                  {CLAN_WHAT_COUNTS.filter((w) => w.kind === g.kind).map((w) => (
                    <li key={w.text} className="flex gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-card-border" />
                      <span>{w.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}
