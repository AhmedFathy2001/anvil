import ClanLink from '@/components/ClanLink';
import PlatformTotalsTab from './PlatformTotalsTab';
import { notFound } from 'next/navigation';

import { requireOwnerPage } from '@/lib/ownerAccess';
import { ownerOverview, CONVERSION_KINDS, type ConversionKind } from '@/lib/analyticsAttribution';
import { conversionRate, sourceLabel } from '@/lib/analyticsSource';
import { analyticsOverview, clanSources, type DailyPoint } from '@/lib/analyticsRead';
import { foundViaLabel } from '@/lib/noticeRules';
import { pluginUsersNow } from '@/lib/pluginUsersRead';
import { DROPOFF_WINDOW_DAYS, pluginDropoff } from '@/lib/pluginDropoff';
import MessageOwnerButton from '../_components/MessageOwnerButton';
import { lastOwnerMessages } from '@/lib/staffMessage';
import { parseWindow, worstStep, WINDOWS, type FunnelRow } from '@/lib/analyticsFunnels';
import { clanChange, featureGrid, sourcesThatStay, unusedFeatures } from '@/lib/featureRegistry';
import ScrollStrip from '@/components/ScrollStrip';

export const dynamic = 'force-dynamic';

type AnalyticsTab = 'adoption' | 'journeys' | 'growth' | 'plugin' | 'traffic' | 'totals';
const ANALYTICS_TABS: { key: AnalyticsTab; label: string }[] = [
  { key: 'adoption', label: 'Adoption' },
  { key: 'journeys', label: 'Journeys' },
  { key: 'growth', label: 'Growth' },
  { key: 'plugin', label: 'Plugin' },
  { key: 'traffic', label: 'Traffic & sources' },
  { key: 'totals', label: 'Totals' },
];

/**
 * How Anvil is used, across every clan.
 *
 * Three questions, in the order an operator asks them: is anyone here (the headline), what do they
 * use (routes and actions), and where do they stop (the funnels, then the clans going quiet). Page
 * views and actions are first-party rows (lib/analytics); the funnels read the domain tables, so they
 * are complete from each clan's first day rather than from the day tracking shipped.
 */
export default async function StaffAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; tab?: string }>;
}) {
  // OWNER ONLY, checked here and on /api/staff/analytics — not just by the shell, which lets support in.
  if (!(await requireOwnerPage())) notFound();
  const sp = await searchParams;
  const days = parseWindow(sp.days);
  const tab: AnalyticsTab = ANALYTICS_TABS.some((t) => t.key === sp.tab) ? (sp.tab as AnalyticsTab) : 'adoption';
  const [a, o, plugin, sourceRows] = await Promise.all([analyticsOverview(days), ownerOverview(days), pluginUsersNow(), clanSources().catch(() => [])]);
  // Only the Plugin tab reads it (lib/pluginDropoff): a scan of every account with recent play.
  const dropoff = tab === 'plugin' ? await pluginDropoff().catch(() => null) : null;
  const grid = featureGrid(a.features, a.clanActivity.filter((c) => c.status === 'active'));
  const activeNow = new Set(a.clanActivity.filter((c) => c.pluginUsers7d > 0).map((c) => c.id));
  const lastSent = tab === 'journeys' ? await lastOwnerMessages(o.clanJourney.map((c) => c.id)) : {};
  const sources = sourcesThatStay(sourceRows.map((c) => ({ foundVia: c.foundVia, events: c.events, activeNow: activeNow.has(c.id) })), foundViaLabel);
  const versionTotal = plugin.versions.reduce((n, v) => n + v.accounts, 0);
  // Every clan on Anvil: what "N of M clans use it" is out of.
  const clanTotal = a.clanActivity.length;

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="display text-2xl font-semibold text-gold">Analytics</h1>
          <p className="mt-1 max-w-[70ch] text-sm text-text-muted">
            Visits, where people come from, the features they reach for and where they stop. Paths are
            stored as routes, never as URLs; visitors are a per-tab random id, with no cookie. Owner only.
          </p>
        </div>
        <nav className="flex gap-2 text-sm" aria-label="Window">
          {WINDOWS.map((w) => (
            <ClanLink
              key={w}
              href={`/staff/analytics?tab=${tab}&days=${w}`}
              className={`rounded-lg border px-3 py-1.5 ${
                w === days ? 'border-gold/40 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:text-gold'
              }`}
            >
              {w}d
            </ClanLink>
          ))}
        </nav>
      </header>

      {/* One long page was five questions; each is a tab now, under the same window. */}
      <nav aria-label="Analytics sections" className="mb-5 flex gap-1 overflow-x-auto border-b border-card-border">
        {ANALYTICS_TABS.map((t) => (
          <ClanLink
            key={t.key}
            href={`/staff/analytics?tab=${t.key}&days=${days}`}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${
              tab === t.key ? 'border-gold text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'
            }`}
          >
            {t.label}
          </ClanLink>
        ))}
      </nav>

      {tab === 'totals' && <PlatformTotalsTab />}

      {tab === 'adoption' && (
        <>
      <Section title="Who uses what">
        <Card>
          <p className="mb-3 text-xs text-text-muted">
            Counted by the clans and people using a feature in the last {days} days (the window chosen above), never by how often it fired: a kill tile
            files a submission for every kill, so one busy board can fire thousands of times and still be one clan. Sorted by
            clans. Proof submission is left out: every board needs it.
          </p>
          <ScrollStrip as="div" className="overflow-x-auto overflow-y-hidden">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-muted">
                <tr>
                  <th className="py-1.5 pr-4 font-medium">Feature</th>
                  <th className="py-1.5 pr-3 font-medium">Clans using it</th>
                  <th className="py-1.5 pr-3 text-right font-medium">People</th>
                  <th className="py-1.5 pr-3 font-medium">Against the {days} days before</th>
                  <th className="py-1.5 pr-3 font-medium">Kept using it</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Last used</th>
                  <th className="py-1.5 text-right font-medium text-text-muted/70">Times fired, {days}d</th>
                </tr>
              </thead>
              <tbody>
                {[...a.features]
                  .filter((f) => f.lastUsed !== null)
                  .sort((x, y) => y.clans - x.clans || y.people - x.people || x.label.localeCompare(y.label))
                  .map((f) => (
                    <tr key={f.key} className="border-t border-card-border">
                      <td className="py-1.5 pr-4 text-gray-200">
                        {f.label}
                        <span className="ml-2 text-xs text-text-muted">{f.group}</span>
                      </td>
                      <td className="py-1.5 pr-3">
                        <span className="mr-2 inline-block h-2 w-24 overflow-hidden rounded-full bg-white/[0.06] align-middle">
                          <span className="block h-full rounded-full bg-gold" style={{ width: `${Math.min(100, Math.round((f.clans / Math.max(1, clanTotal)) * 100))}%` }} />
                        </span>
                        <span className="tabular-nums">
                          {f.clans.toLocaleString()} of {clanTotal.toLocaleString()}
                        </span>
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{f.people.toLocaleString()}</td>
                      <td className={`py-1.5 pr-3 ${CHANGE_TONE[clanChange(f).tone]}`}>{clanChange(f).text}</td>
                      <td className="py-1.5 pr-3 tabular-nums text-gray-300">
                        {f.prevClans > 0 ? `${f.kept} of ${f.prevClans}` : <span className="text-text-muted">n/a</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right text-xs text-text-muted">{f.lastUsed}</td>
                      <td className="py-1.5 text-right text-xs tabular-nums text-text-muted/70">{f.uses30.toLocaleString()}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </ScrollStrip>
          {a.features.every((f) => f.lastUsed === null) && <Empty />}
          {unusedFeatures(a.features).length > 0 && (
            <div className="mt-4 border-t border-card-border pt-3">
              <div className="text-xs font-medium text-text-muted">Built, and nobody has used it in 90 days</div>
              <p className="mt-1 text-sm text-amber-400">{unusedFeatures(a.features).map((f) => f.label).join(', ')}</p>
            </div>
          )}
        </Card>
      </Section>

      <Section title="By clan">
        <Card>
          <p className="mb-3 text-xs text-text-muted">
            The {grid.features.length} most adopted features, and which clans used each in the last {days} days. A clan on one
            of them is the one to show the others to.
          </p>
          {grid.rows.length === 0 ? (
            <Empty />
          ) : (
            <ScrollStrip as="div" className="overflow-x-auto overflow-y-hidden">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-text-muted">
                  <tr>
                    <th className="py-1.5 pr-4 font-medium">Clan</th>
                    {grid.features.map((f) => (
                      <th key={f.key} className="py-1.5 pr-3 font-medium">{f.label}</th>
                    ))}
                    <th className="py-1.5 text-right font-medium">Uses</th>
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map((r) => (
                    <tr key={r.id} className="border-t border-card-border">
                      <td className="py-1.5 pr-4">
                        <ClanLink href={`/staff/clans/${r.id}`} className="text-gold-light hover:text-gold">{r.name}</ClanLink>
                      </td>
                      {r.uses.map((u, i) => (
                        <td key={grid.features[i].key} className={`py-1.5 pr-3 ${u ? 'text-emerald-400' : 'text-text-muted/60'}`}>{u ? 'yes' : 'no'}</td>
                      ))}
                      <td className="py-1.5 text-right tabular-nums text-gray-300">{r.count} of {grid.features.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollStrip>
          )}
        </Card>
      </Section>

      <Section title="Clans by activity">
        <Card>
          <ScrollStrip as="div" className="overflow-x-auto overflow-y-hidden">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-text-muted">
                <tr>
                  <th className="py-2 pr-4 font-medium">Clan</th>
                  <th className="py-2 pr-4 font-medium">Last active</th>
                  <th className="py-2 pr-4 text-right font-medium">Views 7d</th>
                  <th className="py-2 pr-4 text-right font-medium">Actions 7d</th>
                  <th className="py-2 pr-4 text-right font-medium">People 7d</th>
                  <th className="py-2 text-right font-medium">Plugin 7d</th>
                </tr>
              </thead>
              <tbody>
                {a.clanActivity.map((c) => {
                  const quietDays = c.quietDays;
                  return (
                    <tr key={c.id} className={`border-t border-card-border ${c.status !== 'active' ? 'opacity-60' : ''}`}>
                      <td className="py-2 pr-4">
                        <ClanLink href={`/staff/clans/${c.id}`} className="text-gold-light hover:text-gold">
                          {c.name}
                        </ClanLink>
                        <span className="ml-2 text-xs text-text-muted">
                          {c.plan ?? 'free'}
                          {c.status !== 'active' ? ` · ${c.status}` : ''}
                        </span>
                      </td>
                      <td className={`py-2 pr-4 ${quietDays != null && quietDays >= 7 ? 'text-amber-400' : 'text-gray-300'}`}>
                        {quietDays == null ? <span className="text-text-muted">never</span> : quietDays === 0 ? 'today' : `${quietDays}d ago`}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">{c.views7d.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{c.actions7d.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{c.activeUsers7d.toLocaleString()}</td>
                      <td className="py-2 text-right tabular-nums">{c.pluginUsers7d.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollStrip>
        </Card>
      </Section>
        </>
      )}

      {tab === 'journeys' && (
        <>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Clan owner journey">
          <Funnel rows={o.clanOwner} actor={`clans created in the last ${days} days`} />
        </Section>
        <Section title="Player journey">
          <Funnel rows={o.player} actor={`people who signed in during the last ${days} days`} />
        </Section>
        <Section title="Supporter">
          <Funnel rows={o.supporter} actor="views of /supporter" />
        </Section>
        <Section title="Invite links">
          <Funnel rows={o.invite} actor="invite links opened" />
        </Section>
        <Section title="New event">
          <Funnel rows={a.newEventFlow} actor={`clans that opened the format picker in the last ${days} days`} />
        </Section>
        <Section title="First event">
          <Funnel rows={a.firstEventFlow} actor={`clans created in the last ${days} days, from their own records`} />
        </Section>
      </div>

      <Section title="Clan owner journey, per clan">
        <Card>
          {o.clanJourney.length === 0 ? (
            <Empty />
          ) : (
            <ScrollStrip as="div" className="overflow-x-auto overflow-y-hidden">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-text-muted">
                  <tr>
                    <th className="py-1.5 pr-4 font-medium">Clan</th>
                    <th className="py-1.5 pr-3 font-medium">Created</th>
                    {JOURNEY_COLS.map(([, label]) => (
                      <th key={label} className="py-1.5 pr-3 font-medium">{label}</th>
                    ))}
                    <th className="py-1.5 font-medium">Stopped at</th>
                  </tr>
                </thead>
                <tbody>
                  {o.clanJourney.map((c) => (
                    <tr key={c.id} className="border-t border-card-border">
                      <td className="py-1.5 pr-4">
                        <ClanLink href={`/staff/clans/${c.id}`} className="text-gold-light hover:text-gold">{c.name}</ClanLink>
                      </td>
                      <td className="py-1.5 pr-3 text-xs text-text-muted">{c.created.slice(0, 10)}</td>
                      {JOURNEY_COLS.map(([key]) => (
                        <td key={key} className={`py-1.5 pr-3 text-xs ${c.steps[key] ? 'text-gray-200' : 'text-amber-400'}`}>
                          {c.steps[key] ? c.steps[key]!.slice(0, 10) : 'not yet'}
                        </td>
                      ))}
                      {/* The first step it has not taken, with the note to its owner one click away. */}
                      <td className="py-1.5 text-xs">
                        {(() => {
                          const stop = JOURNEY_COLS.find(([key]) => !c.steps[key]);
                          if (!stop) return <span className="text-emerald-400">all done</span>;
                          return (
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-amber-300">{stop[1]}</span>
                              <MessageOwnerButton clanId={c.id} clanName={c.name} why={`It looks like setup stopped at "${stop[1]}"`} last={lastSent[c.id] ?? null} />
                            </span>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollStrip>
          )}
        </Card>
      </Section>

      <Section title="Which sources bring clans that stay">
        <Card>
          <p className="mb-3 text-xs text-text-muted">
            The answer each owner gave to &ldquo;Where did you find Anvil?&rdquo;, against what the clan did next. Every active
            clan, whenever it was created.
          </p>
          {sources.length === 0 ? (
            <Empty />
          ) : (
            <ScrollStrip as="div" className="overflow-x-auto overflow-y-hidden">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-text-muted">
                  <tr>
                    <th className="py-1.5 pr-4 font-medium">Found Anvil through</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Clans</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Made an event</th>
                    <th className="py-1.5 text-right font-medium">Players on the plugin this week</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((s) => (
                    <tr key={s.key} className="border-t border-card-border">
                      <td className={`py-1.5 pr-4 ${s.key === 'unanswered' ? 'text-text-muted' : 'text-gray-200'}`}>{s.label}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{s.clans}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{s.ranEvent} of {s.clans}</td>
                      <td className="py-1.5 text-right tabular-nums">{s.activeNow} of {s.clans}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollStrip>
          )}
        </Card>
      </Section>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Clan onboarding">
          <Funnel rows={a.clanFunnel} actor={`clans created in the last ${days} days`} />
        </Section>
        <Section title="Member onboarding">
          <Funnel rows={a.memberFunnel} actor={`people who first signed in during the last ${days} days`} />
        </Section>
      </div>
        </>
      )}

      {tab === 'growth' && (
        <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Visitors" sub="tab sessions" v={a.headline.visitors} />
        <Stat label="Signed-in users" sub="DAU / WAU / MAU" v={a.headline.users} />
        <Stat label="Active clans" sub="any visit or action" v={a.headline.clans} />
        <Stat label="Plugin users" sub="accounts seen in-game" v={a.headline.pluginUsers} />
      </div>

      <Section title={`Page views — last ${days} days`}>
        <Card>
          <Bars series={a.pageViews} />
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-text-muted">
            <span>
              {sum(a.pageViews).toLocaleString()} views · {sum(a.visitorsByDay).toLocaleString()} visitor-days
            </span>
            <span>
              {pct(a.conversion.signedInSessions, a.conversion.sessions)} of {a.conversion.sessions.toLocaleString()}{' '}
              sessions were signed in
            </span>
          </div>
        </Card>
      </Section>

      <Section title="Latest conversions">
        <Card>
          {o.latest.length === 0 ? (
            <Empty />
          ) : (
            <ul className="divide-y divide-card-border text-sm">
              {o.latest.map((c, i) => (
                <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5">
                  <span className="text-gray-200">
                    {KIND_LABEL[c.kind] ?? c.kind}
                    {c.clan ? <span className="ml-2 text-text-muted">{c.clan}</span> : null}
                  </span>
                  <span className="text-xs text-text-muted">
                    {sourceLabel(c.source)} · {c.ts.slice(0, 16)} UTC
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Section>

      <Section title="Discord joins">
        <Card>
          {a.discordJoins.length === 0 ? (
            <Empty />
          ) : (
            <RankTable
              head={['Clan · where', 'Clicks', 'Signed in']}
              rows={a.discordJoins.map((r) => [`${r.clan} · ${r.src}`, r.clicks, r.people])}
              max={a.discordJoins[0].clicks}
            />
          )}
        </Card>
      </Section>
        </>
      )}

      {tab === 'plugin' && (
        <>
      <Section title="Plugin users">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <Card>
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'Playing now', sub: 'pushed in the last 10 min', v: plugin.now },
                { label: 'Last hour', sub: 'accounts', v: plugin.hour },
                { label: 'Last 24 hours', sub: 'accounts', v: plugin.day },
              ].map((x) => (
                <div key={x.label}>
                  <div className="text-2xl font-semibold tabular-nums text-gold">{x.v.toLocaleString()}</div>
                  <div className="mt-1 text-sm">{x.label}</div>
                  <div className="text-xs text-text-muted">{x.sub}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-text-muted">
              Counted from stat pushes, so someone logged in and standing still is not in &ldquo;now&rdquo;.
            </p>
            <h3 className="mt-5 text-sm font-semibold">Plugin versions, last 7 days</h3>
            {plugin.versions.length === 0 ? (
              <Empty />
            ) : (
              <RankTable
                head={['Version', 'Accounts', 'Share']}
                rows={plugin.versions.map((v) => [v.version, v.accounts, `${Math.round((v.accounts / Math.max(1, versionTotal)) * 100)}%`])}
                max={Math.max(...plugin.versions.map((v) => v.accounts))}
              />
            )}
          </Card>
          <Card>
            <h3 className="text-sm font-semibold">By clan, last 24 hours</h3>
            {plugin.clans.length === 0 ? (
              <Empty />
            ) : (
              <RankTable
                head={['Clan', 'Now', 'Last hour', 'Last 24h']}
                rows={plugin.clans.map((c) => [c.name, c.now, c.hour, c.day])}
                max={Math.max(...plugin.clans.map((c) => c.day))}
              />
            )}
          </Card>
        </div>
      </Section>

      {dropoff && (
        <Section title={`Who plays without the plugin — last ${DROPOFF_WINDOW_DAYS} days`}>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <Card>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: 'Plugin only', sub: 'every gain came through the plugin', v: dropoff.pluginOnly },
                  { label: 'Plugin + elsewhere', sub: 'also gains it never saw — mobile, most likely', v: dropoff.pluginAndElsewhere },
                  { label: 'Stopped using it', sub: `still playing, no push in ${DROPOFF_WINDOW_DAYS}d`, v: dropoff.stopped },
                  { label: 'Never had it', sub: 'playing, never a push', v: dropoff.neverPlugin },
                ].map((x) => (
                  <div key={x.label}>
                    <div className="text-2xl font-semibold tabular-nums text-gold">{x.v.toLocaleString()}</div>
                    <div className="mt-1 text-sm">{x.label}</div>
                    <div className="text-xs text-text-muted">{x.sub}</div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-text-muted">
                From the hiscores sweep: gains past what the plugin pushed count as play away from it. Only as fresh as the sweep that
                saw them, and a mobile-only player looks the same as one without the plugin.
              </p>
            </Card>
            <Card>
              <h3 className="text-sm font-semibold">Stopped using the plugin, most recent first</h3>
              {dropoff.recentStoppers.length === 0 ? (
                <Empty />
              ) : (
                <table className="mt-2 w-full text-sm">
                  <thead className="text-left text-xs text-text-muted">
                    <tr>
                      <th className="py-1.5 font-medium">Character</th>
                      <th className="py-1.5 pl-3 font-medium">Clan</th>
                      <th className="py-1.5 pl-3 text-right font-medium">Last push</th>
                      <th className="py-1.5 pl-3 text-right font-medium">Last played</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dropoff.recentStoppers.map((s) => (
                      <tr key={s.rsn} className="border-t border-card-border">
                        <td className="py-1.5 pr-2 font-mono text-xs text-gray-200">{s.rsn}</td>
                        <td className="py-1.5 pl-3 text-xs text-text-muted">{s.clans || '—'}</td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">{s.lastPush.slice(0, 10)}</td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">{s.lastPlay.slice(0, 10)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </Section>
      )}

      <Section title="Plugin features">
        <Card>
          {a.pluginRoutes.length === 0 ? (
            <Empty />
          ) : (
            <RankTable
              head={['Plugin path', 'Account-days', 'Accounts', 'Clans']}
              rows={a.pluginRoutes.map((r) => [r.name, r.accountDays, r.accounts, r.clans])}
              max={Math.max(...a.pluginRoutes.map((r) => r.accountDays))}
            />
          )}
        </Card>
      </Section>
        </>
      )}

      {tab === 'traffic' && (
        <>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Top pages">
          <Card>
            {a.topRoutes.length === 0 ? (
              <Empty />
            ) : (
              <RankTable
                head={['Route', 'Views', 'Sessions', 'Avg time']}
                rows={a.topRoutes.map((r) => [r.name, r.views, r.sessions, o.avgSeconds[r.name] != null ? `${o.avgSeconds[r.name]}s` : '—'])}
                max={a.topRoutes[0].views}
              />
            )}
          </Card>
        </Section>
        <Section title="Actions">
          <Card>
            {a.topActions.length === 0 ? (
              <Empty />
            ) : (
              <RankTable
                head={['Action', 'Times', 'People', 'Clans']}
                rows={a.topActions.map((r) => [r.name, r.count, r.users, r.clans])}
                max={a.topActions[0].count}
              />
            )}
          </Card>
        </Section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Entry pages">
          <Card>
            {o.entryPages.length === 0 ? <Empty /> : <RankTable head={['Route', 'Visits']} rows={o.entryPages.map((r) => [r.name, r.count])} max={o.entryPages[0].count} />}
          </Card>
        </Section>
        <Section title="Exit pages">
          <Card>
            {o.exitPages.length === 0 ? <Empty /> : <RankTable head={['Route', 'Visits']} rows={o.exitPages.map((r) => [r.name, r.count])} max={o.exitPages[0].count} />}
          </Card>
        </Section>
        <Section title="Referrers">
          <Card>
            {o.referrers.length === 0 ? <Empty /> : <RankTable head={['Host', 'Views', 'Sessions']} rows={o.referrers.map((r) => [r.name, r.count, r.sessions ?? 0])} max={o.referrers[0].count} />}
          </Card>
        </Section>
        <Section title="Devices">
          <Card>
            {o.devices.length === 0 ? <Empty /> : <RankTable head={['Device', 'Views', 'Sessions']} rows={o.devices.map((r) => [r.name, r.count, r.sessions ?? 0])} max={o.devices[0].count} />}
          </Card>
        </Section>
      </div>

      <Section title="Conversions by first-touch source">
        <Card>
          <p className="mb-3 text-xs text-text-muted">
            Each conversion is credited to the source of the person&apos;s first visit (set once, when the account was
            created); rate is conversions per visit from that source. People who signed up before this was tracked
            read Unknown.
          </p>
          {o.sources.length === 0 ? (
            <Empty />
          ) : (
            <ScrollStrip as="div" className="overflow-x-auto overflow-y-hidden">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-text-muted">
                  <tr>
                    <th className="py-1.5 pr-4 font-medium">Source</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Visits</th>
                    {CONVERSION_KINDS.map((k) => (
                      <th key={k} className="py-1.5 pr-3 text-right font-medium">{KIND_LABEL[k]}</th>
                    ))}
                    <th className="py-1.5 text-right font-medium">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {o.sources.map((r) => (
                    <tr key={r.source} className="border-t border-card-border">
                      <td className="py-1.5 pr-4 text-gray-200">{sourceLabel(r.source)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{r.visits.toLocaleString()}</td>
                      {CONVERSION_KINDS.map((k) => (
                        <td key={k} className="py-1.5 pr-3 text-right tabular-nums">{r.conversions[k].toLocaleString()}</td>
                      ))}
                      <td className="py-1.5 text-right tabular-nums text-gold">
                        {r.visits > 0 ? `${(conversionRate(r.total, r.visits) * 100).toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollStrip>
          )}
        </Card>
      </Section>
        </>
      )}
    </div>
  );
}

const KIND_LABEL: Record<ConversionKind, string> = {
  'clan.created': 'Clan created',
  'creator.created': 'Creator space',
  'clan.purchased': 'Clan plan',
  'supporter.purchased': 'Supporter',
  'plugin.linked': 'Plugin linked',
};
const JOURNEY_COLS: [string, string][] = [['discord', 'Discord'], ['roster', 'Roster'], ['event', 'First event'], ['started', 'Started']];

const CHANGE_TONE = { up: 'text-emerald-400', down: 'text-amber-400', flat: 'text-text-muted' } as const;

const sum = (s: DailyPoint[]) => s.reduce((n, p) => n + p.count, 0);
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '—');

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center gap-2">
        <span className="w-1 h-5 bg-gold" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-card-border bg-card-bg p-4">{children}</div>;
}

function Empty() {
  return <p className="py-6 text-center text-sm text-text-muted">Nothing recorded in this window yet.</p>;
}

function Stat({ label, sub, v }: { label: string; sub: string; v: { d1: number; d7: number; d30: number } }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className="text-2xl font-semibold text-gold tabular-nums">{v.d1.toLocaleString()}</div>
      <div className="text-sm text-gray-300">{label} today</div>
      <div className="mt-1 text-xs text-text-muted tabular-nums">
        {v.d7.toLocaleString()} this week · {v.d30.toLocaleString()} in 30d
      </div>
      <div className="text-xs text-gray-500">{sub}</div>
    </div>
  );
}

/** A day-per-bar chart in plain CSS; the tooltip is the bar's title. */
function Bars({ series }: { series: DailyPoint[] }) {
  const max = Math.max(1, ...series.map((p) => p.count));
  return (
    <div>
      <div className="flex h-36 items-end gap-px" role="img" aria-label="Page views per day">
        {series.map((p) => (
          <div
            key={p.day}
            title={`${p.day}: ${p.count.toLocaleString()} views`}
            className="flex-1 rounded-t-sm bg-gold/70 hover:bg-gold"
            style={{ height: `${Math.max(p.count > 0 ? 2 : 0, (p.count / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-text-muted tabular-nums">
        <span>{series[0]?.day}</span>
        <span>peak {max.toLocaleString()}</span>
        <span>{series[series.length - 1]?.day}</span>
      </div>
    </div>
  );
}

function RankTable({ head, rows, max }: { head: string[]; rows: (string | number)[][]; max: number }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-text-muted">
        <tr>
          {head.map((h, i) => (
            <th key={h} className={`py-1.5 font-medium ${i > 0 ? 'pl-3 text-right' : ''}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={String(r[0])} className="border-t border-card-border">
            <td className="relative py-1.5 pr-2">
              <span
                className="absolute inset-y-1 left-0 rounded bg-gold/10"
                style={{ width: `${(Number(r[1]) / Math.max(1, max)) * 100}%` }}
                aria-hidden
              />
              <span className="relative break-all font-mono text-xs text-gray-200">{r[0]}</span>
            </td>
            {r.slice(1).map((v, i) => (
              <td key={i} className="py-1.5 pl-3 text-right tabular-nums">
                {typeof v === 'number' ? v.toLocaleString() : v}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Funnel({ rows, actor }: { rows: FunnelRow[]; actor: string }) {
  const worst = worstStep(rows);
  const start = rows[0]?.count ?? 0;
  return (
    <Card>
      <p className="mb-3 text-xs text-text-muted">
        {start.toLocaleString()} {actor}.
        {worst && (
          <>
            {' '}
            Most are lost before <span className="text-amber-400">{worst.label.toLowerCase()}</span> (
            {Math.round(worst.dropFromPrev * 100)}% of the step before).
          </>
        )}
      </p>
      <ol className="space-y-2">
        {rows.map((r, k) => (
          <li key={r.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className={r === worst ? 'text-amber-400' : 'text-gray-200'}>{r.label}</span>
              <span className="tabular-nums text-gray-300">
                {r.count.toLocaleString()}
                <span className="ml-2 text-xs text-text-muted">
                  {start > 0 ? `${Math.round(r.ofStart * 100)}%` : '—'}
                  {k > 0 && r.dropFromPrev > 0 ? ` · −${Math.round(r.dropFromPrev * 100)}%` : ''}
                </span>
              </span>
            </div>
            <div className="mt-1 h-2 rounded bg-card-border/60">
              <div className="h-2 rounded bg-gold/70" style={{ width: `${r.ofStart * 100}%` }} />
            </div>
            <div className="mt-0.5 text-[11px] text-gray-500">{r.hint}</div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
