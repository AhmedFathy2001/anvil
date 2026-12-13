import { notFound } from 'next/navigation';

import { hasPlatformRole } from '@/lib/clanRoles';
import { LIVE_VISIBILITY_LABELS } from '@/lib/liveStreamRules';
import { liveStreamsForStaff, liveSuspensions, streamReports } from '@/lib/liveStaff';
import { requirePlatformPage } from '@/lib/platformAccess';

import { LiveReportActions, LiveStreamActions, LiftSuspension } from './LiveStaffActions';

export const dynamic = 'force-dynamic';

function since(d: Date, now: number): string {
  const m = Math.max(0, Math.round((now - d.getTime()) / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * Live streams for platform staff: everything running now with its viewers and open reports, the
 * queue of what viewers reported (a stream or a chat line), and who may not go live. Support reads
 * and dismisses; ending, hiding, suspending and resolving are staff's (lib/liveModRules staffLiveMay),
 * checked again by api/staff/live and written to the operator log.
 */
export default async function StaffLivePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const canAct = hasPlatformRole(actor.role, 'staff');
  const handled = (await searchParams).view === 'handled';
  // Server component: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const [streams, reports, holds] = await Promise.all([liveStreamsForStaff(now), streamReports(!handled, now), liveSuspensions(now)]);

  return (
    <div className="space-y-8" data-testid="staff-live">
      <header>
        <h1 className="display flex items-center gap-2.5 text-2xl font-semibold text-gold">
          <span className="h-6 w-1 rounded-full bg-gold" />
          Live streams
        </h1>
        <p className="mt-1 max-w-[72ch] text-sm text-text-muted">
          Every stream running now and what viewers reported. Ending a stream stops it on Anvil and tells the streamer&rsquo;s Reel to stop. Hiding keeps it running but out of Live now.
          Suspending ends what they have running and stops them going live until it runs out.
          {!canAct && ' Your role can read this page and dismiss reports; the other actions are for staff.'}
        </p>
      </header>

      <section>
        <SectionHead title="Running now" count={streams.length} />
        {streams.length === 0 ? (
          <Empty>No one is live right now.</Empty>
        ) : (
          <div className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
            <table className="w-full text-sm">
              <thead className="border-b border-card-border text-left text-[11px] uppercase tracking-[0.08em] text-text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Streamer</th>
                  <th className="px-3 py-2.5 font-semibold">Who can watch</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Watching</th>
                  <th className="px-3 py-2.5 font-semibold">Live for</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Reports</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border/60">
                {streams.map((s) => (
                  <tr key={s.id} data-testid="staff-live-stream" className={s.openReports ? 'bg-accent-red/[0.04]' : ''}>
                    <td className="px-4 py-3">
                      <a href={/* clan-prefix: platform -- the staff surface is on the apex */ `/live/${s.key}`} target="_blank" rel="noreferrer" className="font-semibold text-foreground hover:text-gold">
                        {s.rsn}
                      </a>
                      <span className="block text-xs text-text-muted">
                        {s.streamer ?? 'Deleted account'}
                        {s.hidden && <Tag tone="muted">Hidden</Tag>}
                        {s.suspended && <Tag tone="red">Suspended</Tag>}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-text-muted">{LIVE_VISIBILITY_LABELS[s.visibility]}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {s.viewers}
                      <span className="block text-[11px] text-text-muted">peak {s.peak}</span>
                    </td>
                    <td className="px-3 py-3 tabular-nums text-text-muted" title={utc(s.startedAt)}>
                      {since(s.startedAt, now)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.openReports ? <span className="font-semibold text-accent-red">{s.openReports}</span> : <span className="text-text-muted">0</span>}</td>
                    <td className="px-4 py-3 text-right">
                      <LiveStreamActions streamId={s.id} userId={s.streamerId} name={s.rsn} hidden={s.hidden} suspended={s.suspended} canAct={canAct} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center gap-3">
          <SectionHead title={handled ? 'Handled reports' : 'Reports to look at'} count={handled ? undefined : reports.length} inline />
          <nav className="ml-auto flex gap-2 text-sm">
            <a href={/* clan-prefix: platform -- the staff surface is on the apex */ '/staff/live'} className={`rounded-lg border px-3 py-1.5 ${!handled ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'}`}>
              Open
            </a>
            <a href={/* clan-prefix: platform -- the staff surface is on the apex */ '/staff/live?view=handled'} className={`rounded-lg border px-3 py-1.5 ${handled ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'}`}>
              Handled
            </a>
          </nav>
        </div>
        {reports.length === 0 ? (
          <Empty>{handled ? 'Nothing handled yet.' : 'No open reports.'}</Empty>
        ) : (
          <ul className="space-y-3">
            {reports.map((r) => (
              <li key={r.id} className="rounded-xl border border-card-border bg-card-bg p-4 text-sm" data-testid="staff-live-report">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-semibold text-foreground">{r.reasonLabel}</span>
                  <span className="text-xs text-text-muted">{r.line ? 'A chat line' : 'The stream'}</span>
                  <span className="text-xs text-text-muted">
                    on{' '}
                    {r.streamKey ? (
                      <a href={/* clan-prefix: platform -- the staff surface is on the apex */ `/live/${r.streamKey}`} target="_blank" rel="noreferrer" className="text-gold hover:underline">
                        {r.rsn ?? 'a stream'}
                      </a>
                    ) : (
                      'a stream that is gone'
                    )}
                    {r.streamLive && <Tag tone="red">Live</Tag>}
                  </span>
                  <span className="ml-auto text-xs text-text-dim">{utc(r.createdAt)}</span>
                </div>
                {r.line && (
                  <blockquote className="mt-2 rounded-lg border border-card-border bg-black/20 px-3 py-2 text-[13px]">
                    <span className="font-semibold">{r.line.name}</span>
                    <span className="text-text-muted">: </span>
                    <span className="break-words text-foreground/85">{r.line.body}</span>
                  </blockquote>
                )}
                {r.note && <p className="mt-2 whitespace-pre-wrap text-text-muted">&ldquo;{r.note}&rdquo;</p>}
                <p className="mt-2 text-xs text-text-dim">
                  Streamer {r.streamer ?? 'gone'}. Reported by {r.reporter ?? 'a deleted account'}.
                </p>
                {r.outcome ? (
                  <p className="mt-2 text-xs text-text-muted">
                    {r.outcome[0].toUpperCase() + r.outcome.slice(1)} by {r.handledBy ?? 'staff'}
                    {r.handledAt ? `, ${utc(r.handledAt)}` : ''}.
                  </p>
                ) : (
                  <LiveReportActions
                    reportId={r.id}
                    streamId={r.streamLive ? r.streamId : null}
                    streamerId={r.streamerId}
                    lineUserId={r.lineUserId}
                    name={r.rsn ?? r.streamer ?? 'them'}
                    canAct={canAct}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <SectionHead title="Can’t go live" count={holds.length} />
        {holds.length === 0 ? (
          <Empty>No one is suspended from live.</Empty>
        ) : (
          <ul className="divide-y divide-card-border/60 overflow-hidden rounded-xl border border-card-border bg-card-bg">
            {holds.map((h) => (
              <li key={h.userId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm" data-testid="staff-live-suspension">
                <span className="font-semibold">{h.name ?? `User ${h.userId}`}</span>
                <span className="text-xs text-text-muted">{h.until ? `Until ${utc(h.until)}` : 'Until lifted'}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-text-muted" title={h.reason}>
                  {h.reason}
                </span>
                <span className="text-xs text-text-dim">by {h.by ?? 'staff'}</span>
                {canAct && <LiftSuspension userId={h.userId} name={h.name ?? 'them'} />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SectionHead({ title, count, inline = false }: { title: string; count?: number; inline?: boolean }) {
  return (
    <h2 className={`flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.08em] text-text-muted ${inline ? '' : 'mb-3'}`}>
      <span className="h-4 w-1 rounded-full bg-gold" />
      {title}
      {count != null && <span className="font-normal tabular-nums text-gold/80">{count}</span>}
    </h2>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-card-border bg-card-bg p-6 text-center text-sm text-text-muted">{children}</div>;
}

function Tag({ children, tone }: { children: React.ReactNode; tone: 'red' | 'muted' }) {
  return (
    <span
      className={`ml-2 inline-flex items-center rounded border px-1 py-px align-middle text-[9px] font-semibold uppercase tracking-[0.08em] ${
        tone === 'red' ? 'border-accent-red/40 bg-accent-red/10 text-accent-red' : 'border-card-border text-text-muted'
      }`}
    >
      {children}
    </span>
  );
}
