import {
  PROBLEM_CLASSES,
  PROBLEM_CLASS_LABEL,
  RETENTION_DAYS,
  VIEWER_REASONS,
  VIEWER_REASON_LABEL,
  areaLabel,
  replayLink,
  type ProblemClass,
  type ProblemSample,
  type ViewerReason,
} from '@/lib/replayProblemRules';
import { listProblems, listReports, problemAreas, problemTotals, reportTotals } from '@/lib/replayProblems';

export const dynamic = 'force-dynamic';

const CLASS_SET = new Set<string>(PROBLEM_CLASSES);
const REASON_SET = new Set<string>(VIEWER_REASONS);
const label = (k: string) => PROBLEM_CLASS_LABEL[k as ProblemClass] ?? k;
const reasonLabel = (r: string) => VIEWER_REASON_LABEL[r as ViewerReason] ?? r;

function when(d: Date): string {
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

function clock(ms: number | null | undefined): string {
  if (ms == null) return '';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The page's own filter links (class, reason, area): keeps the others. */
function href(q: { view?: string; kind?: string; reason?: string; area?: number }): string {
  const p = new URLSearchParams();
  if (q.view) p.set('view', q.view);
  if (q.kind) p.set('kind', q.kind);
  if (q.reason) p.set('reason', q.reason);
  if (q.area != null) p.set('area', String(q.area));
  const s = p.toString();
  return `/staff/replay-problems${s ? `?${s}` : ''}`;
}

function Where({ s }: { s: Partial<ProblemSample> & { replayId?: number | null; sessionId?: number | null; at?: number | null } }) {
  const link = replayLink({ replayId: s.replayId ?? undefined, at: s.at ?? undefined });
  return (
    <span className="text-xs text-text-muted">
      {link ? (
        <a href={/* clan-prefix: platform -- the staff surface is on the apex */ link} target="_blank" rel="noreferrer" className="text-gold hover:underline">
          Replay {s.replayId}
          {s.at ? ` at ${clock(s.at)}` : ''}
        </a>
      ) : s.sessionId ? (
        <span title="Recorded sessions are only shown to the player who recorded them">
          Session {s.sessionId}
          {s.at ? ` at ${clock(s.at)}` : ''}
        </span>
      ) : null}
    </span>
  );
}

/** The coarse context, as a short line. */
function Ctx({ s }: { s: Partial<ProblemSample> }) {
  const bits = [s.surface, s.browser, s.gpu && `${s.gpu} gpu`, s.device && `${s.device} device`, s.plugin && `plugin ${s.plugin}`, s.site && `site ${s.site}`].filter(Boolean);
  return bits.length ? <span className="text-xs text-text-dim">{bits.join(', ')}</span> : null;
}

/**
 * What the 3D replay viewer draws wrong in the field (lib/replayProblems): the problems it noticed
 * itself, folded by class, key and map square with counts, and viewers' own "Something looks wrong"
 * reports with their screenshots. Kept for 30 days. Gated by the /staff layout (support may read).
 */
export default async function StaffReplayProblemsPage({ searchParams }: { searchParams: Promise<{ view?: string; kind?: string; reason?: string; area?: string }> }) {
  const sp = await searchParams;
  const view = sp.view === 'reports' ? 'reports' : 'auto';
  const kind = sp.kind && CLASS_SET.has(sp.kind) ? sp.kind : undefined;
  const reason = sp.reason && REASON_SET.has(sp.reason) ? sp.reason : undefined;
  const areaNum = sp.area != null && /^-?\d{1,6}$/.test(sp.area) ? Number(sp.area) : undefined;
  const area = areaNum != null && areaNum >= -1 && areaNum <= 0xffff ? areaNum : undefined;

  const tab = (v: 'auto' | 'reports', text: string) => (
    <a
      href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ view: v === 'auto' ? undefined : v, area })}
      className={`rounded-lg border px-3 py-1.5 ${view === v ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'}`}
    >
      {text}
    </a>
  );

  return (
    <div>
      <header className="mb-6">
        <h1 className="display text-2xl font-semibold text-gold">Replay problems</h1>
        <p className="mt-1 max-w-[70ch] text-sm text-text-muted">
          What the 3D replay viewer draws wrong for real viewers: what it noticed itself, folded by kind and map square, and what viewers reported with
          &ldquo;Something looks wrong&rdquo;. Kept for {RETENTION_DAYS} days. Replay links open the studio at the reported moment (private replays open for their owner only).
        </p>
      </header>

      <nav className="mb-5 flex flex-wrap gap-2 text-sm">
        {tab('auto', 'Noticed by the viewer')}
        {tab('reports', 'Reported by viewers')}
        {area != null && (
          <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ view: view === 'auto' ? undefined : view })} className="rounded-lg border border-card-border px-3 py-1.5 text-text-muted hover:text-gold">
            {areaLabel(area)}: show every area
          </a>
        )}
      </nav>

      {view === 'auto' ? <Auto kind={kind} area={area} /> : <Reports reason={reason} area={area} />}
    </div>
  );
}

async function Auto({ kind, area }: { kind?: string; area?: number }) {
  const [totals, areas, rows] = await Promise.all([problemTotals(), problemAreas(), listProblems({ kind, area })]);
  if (!totals.length)
    return <div className="rounded-xl border border-card-border bg-card-bg p-8 text-center text-sm text-text-muted">Nothing reported in the last {RETENTION_DAYS} days.</div>;
  const byKind = new Map<string, typeof rows>();
  for (const r of rows) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r]);
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-5">
        <section className="rounded-xl border border-card-border bg-card-bg p-4">
          <h2 className="mb-2 text-sm font-semibold text-gold-light">By kind</h2>
          <table className="w-full text-sm">
            <tbody>
              {totals.map((t) => (
                <tr key={t.kind} className="border-t border-card-border/50 first:border-0">
                  <td className="py-1.5 pr-3">
                    <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ kind: t.kind === kind ? undefined : t.kind, area })} className={t.kind === kind ? 'text-gold' : 'hover:text-gold'}>
                      {label(t.kind)}
                    </a>
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{t.count.toLocaleString()}</td>
                  <td className="py-1.5 pr-3 text-right text-xs tabular-nums text-text-muted">{t.rows.toLocaleString()} distinct</td>
                  <td className="py-1.5 text-right text-xs text-text-muted">{when(t.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {[...byKind].map(([k, list]) => (
          <section key={k} className="rounded-xl border border-card-border bg-card-bg p-4">
            <h2 className="mb-2 text-sm font-semibold text-gold-light">{label(k)}</h2>
            <ul className="space-y-2">
              {list.slice(0, kind ? 400 : 12).map((r) => (
                <li key={r.id} className="border-t border-card-border/50 pt-2 first:border-0 first:pt-0">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <code className="break-all text-[13px] text-foreground">{r.key}</code>
                    <span className="rounded bg-card-border/60 px-1.5 py-0.5 text-xs tabular-nums text-text-muted">×{r.count.toLocaleString()}</span>
                    {r.area >= 0 && (
                      <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ kind, area: r.area })} className="text-xs text-text-muted hover:text-gold">
                        {areaLabel(r.area)}
                      </a>
                    )}
                    <span className="text-xs text-text-dim">
                      first {when(r.firstSeenAt)}, last {when(r.lastSeenAt)}
                    </span>
                  </div>
                  {r.sample.detail && <p className="mt-1 break-all font-mono text-[11px] text-text-muted">{r.sample.detail}</p>}
                  <div className="mt-1 flex flex-wrap gap-x-3">
                    <Where s={r.sample} />
                    <Ctx s={r.sample} />
                  </div>
                </li>
              ))}
            </ul>
            {!kind && list.length > 12 && (
              <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ kind: k, area })} className="mt-2 inline-block text-xs text-gold hover:underline">
                All {list.length} of this kind
              </a>
            )}
          </section>
        ))}
      </div>

      <aside className="rounded-xl border border-card-border bg-card-bg p-4">
        <h2 className="mb-2 text-sm font-semibold text-gold-light">By map square</h2>
        {areas.length === 0 ? (
          <p className="text-xs text-text-muted">No problem was placed on the map yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {areas.map((a) => (
              <li key={a.area} className="flex justify-between gap-2">
                <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ kind, area: a.area })} className={a.area === area ? 'text-gold' : 'hover:text-gold'}>
                  {a.area >> 8}, {a.area & 0xff}
                </a>
                <span className="text-xs tabular-nums text-text-muted">
                  {a.count.toLocaleString()} in {a.kinds} {a.kinds === 1 ? 'kind' : 'kinds'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

async function Reports({ reason, area }: { reason?: string; area?: number }) {
  const [totals, rows] = await Promise.all([reportTotals(), listReports({ reason, area })]);
  if (!totals.length)
    return <div className="rounded-xl border border-card-border bg-card-bg p-8 text-center text-sm text-text-muted">No viewer has reported anything in the last {RETENTION_DAYS} days.</div>;
  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-card-border bg-card-bg p-4">
        <h2 className="mb-2 text-sm font-semibold text-gold-light">By reason and map square</h2>
        <table className="w-full text-sm">
          <tbody>
            {totals.map((t) => (
              <tr key={`${t.reason}:${t.area}`} className="border-t border-card-border/50 first:border-0">
                <td className="py-1.5 pr-3">
                  <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ view: 'reports', reason: t.reason, area })} className={t.reason === reason ? 'text-gold' : 'hover:text-gold'}>
                    {reasonLabel(t.reason)}
                  </a>
                </td>
                <td className="py-1.5 pr-3">
                  <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ view: 'reports', reason, area: t.area })} className="text-xs text-text-muted hover:text-gold">
                    {areaLabel(t.area)}
                  </a>
                </td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{t.count}</td>
                <td className="py-1.5 text-right text-xs text-text-muted">{when(t.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <ul className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded-xl border border-card-border bg-card-bg p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold text-gold-light">{reasonLabel(r.reason)}</span>
              <span className="text-xs text-text-dim">{when(r.createdAt)}</span>
            </div>
            {r.note && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{r.note}</p>}
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              <Where s={{ replayId: r.replayId ?? undefined, sessionId: r.sessionId ?? undefined, at: r.positionMs ?? undefined }} />
              {r.area >= 0 && (
                <a href={/* clan-prefix: platform -- the staff surface is on the apex */ href({ view: 'reports', reason, area: r.area })} className="text-xs text-text-muted hover:text-gold">
                  {areaLabel(r.area)}
                </a>
              )}
              <Ctx s={r.context} />
              {r.reporter && <span className="text-xs text-text-dim">from {r.reporter}</span>}
            </div>
            {r.hasShot && (
              <a href={/* clan-prefix: platform -- the staff surface is on the apex */ `/api/staff/replay-problems/${r.id}/shot`} target="_blank" rel="noreferrer" className="mt-3 block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/staff/replay-problems/${r.id}/shot`} alt="What the viewer saw" loading="lazy" className="w-full rounded border border-card-border" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
