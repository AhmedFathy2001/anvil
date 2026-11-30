import { notFound } from 'next/navigation';

import { requirePlatformPage } from '@/lib/platformAccess';
import { healthBoard } from '@/lib/staffHealth';

export const dynamic = 'force-dynamic';

/**
 * Is everything OK? Platform activity, plugin versions in use, Discord trouble, clip outcomes and
 * errors, from data the site already keeps (lib/staffHealth). Aggregates only: no person is shown,
 * so viewing it is not logged. Cached for a minute.
 */
export default async function StaffHealthPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const h = await healthBoard();
  const maxDay = Math.max(1, ...h.errors.newByDay.map((d) => d.groups));
  const total30 = Math.max(1, h.versions.reduce((s, v) => s + v.d30, 0));

  return (
    <div>
      <h1 className="text-2xl font-semibold">Health</h1>
      <p className="mt-1.5 text-sm text-text-muted">As of {new Date(h.at).toISOString().replace('T', ' ').slice(0, 16)} UTC, refreshed every minute.</p>

      <Section title="Activity">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Active clans" a={h.activity.clans7} b={h.activity.clans30} />
          <Stat label="Active characters" a={h.activity.players7} b={h.activity.players30} />
          <Stat label="On the plugin" a={h.activity.plugin7} b={h.activity.plugin30} />
          <Stat label="New logins" a={h.activity.logins7} b={h.activity.logins30} />
        </div>
        <p className="mt-2 text-xs text-text-dim">Last 7 days, with the last 30 days beneath. Active means the plugin pushed or the hiscores moved.</p>
      </Section>

      <Section title="Plugin versions">
        {h.versions.length === 0 ? (
          <Empty>No plugin seen in 30 days.</Empty>
        ) : (
          <table className="w-full max-w-xl text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-wide text-text-dim">
              <tr>
                <th className="py-1.5">Version</th>
                <th className="py-1.5 text-right">7 days</th>
                <th className="py-1.5 text-right">30 days</th>
                <th className="py-1.5 pl-4">Share of 30 days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {h.versions.map((v) => (
                <tr key={v.version}>
                  <td className="py-1.5 font-mono">{v.version}</td>
                  <td className="py-1.5 text-right tabular-nums">{v.d7}</td>
                  <td className="py-1.5 text-right tabular-nums">{v.d30}</td>
                  <td className="py-1.5 pl-4">
                    <div className="h-1.5 rounded-full bg-brown-dark">
                      <div className="h-full rounded-full bg-gold" style={{ width: `${Math.round((v.d30 / total30) * 100)}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-text-dim">Characters by the plugin version they last pushed with.</p>
      </Section>

      <Section title="Discord">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Blocked webhooks" a={h.discord.blockedWebhooks} />
          <Stat label="Clips Discord refused (7 days)" a={h.discord.clipsRefused7} />
        </div>
        <p className="mt-2 text-xs text-text-dim">Live rate limits are counted per server process and not kept, so they don&rsquo;t show here.</p>
      </Section>

      <Section title="Clips, last 7 days">
        {Object.keys(h.clips).length === 0 ? (
          <Empty>No clips.</Empty>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Object.entries(h.clips).map(([k, n]) => (
              <Stat key={k} label={k} a={n} />
            ))}
          </div>
        )}
      </Section>

      <Section title="Errors">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Unresolved groups" a={h.errors.unresolved} />
          <Stat label="Occurrences (7 days)" a={h.errors.occurrences7} />
        </div>
        {h.errors.newByDay.length > 0 && (
          <div className="mt-4">
            <p className="mb-1 text-xs text-text-dim">New error groups per day, last 14 days</p>
            <div className="flex h-20 items-end gap-1">
              {h.errors.newByDay.map((d) => (
                <div key={d.day} className="flex flex-1 flex-col items-center" title={`${d.day}: ${d.groups}`}>
                  <div className="w-full rounded-sm bg-accent-red/70" style={{ height: `${Math.max(4, Math.round((d.groups / maxDay) * 72))}px` }} />
                </div>
              ))}
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}

function Stat({ label, a, b }: { label: string; a: number; b?: number }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-3">
      <p className="text-[11px] uppercase tracking-wide text-text-dim">{label}</p>
      <p className="mt-1 font-mono text-xl tabular-nums">{a.toLocaleString()}</p>
      {b != null && <p className="text-xs text-text-muted">{b.toLocaleString()} in 30 days</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center gap-2">
        <span className="h-5 w-1 bg-gold" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-card-border bg-card-bg p-4 text-sm text-text-muted">{children}</p>;
}
