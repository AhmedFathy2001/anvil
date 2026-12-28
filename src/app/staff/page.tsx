import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { hasPlatformRole } from '@/lib/clanRoles';
import { requirePlatformPage } from '@/lib/platformAccess';
import { supportersInForce } from '@/lib/platformView';
import type { Decision, DecisionTone } from '@/lib/staffDecisions';
import { lastOwnerMessages } from '@/lib/staffMessage';
import { staffToday } from '@/lib/staffToday';

import DismissDecision from './_components/DismissDecision';
import GiveName from './_components/GiveName';
import MessageOwnerButton from './_components/MessageOwnerButton';

export const dynamic = 'force-dynamic';

/**
 * What is waiting on platform staff: four numbers, then one list, worst first, with the action on
 * each line (lib/staffToday). The totals it used to end with are on Analytics, under Totals.
 */
export default async function StaffTodayPage() {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const canWrite = hasPlatformRole(actor.role, 'staff');
  const now = Date.now();
  const [today, supporters] = await Promise.all([staffToday(now), supportersInForce(now).catch(() => null)]);
  const { plugin } = today;
  const lastSent = await lastOwnerMessages([...new Set([...today.needs, ...today.notes].flatMap((d) => d.clans.map((c) => c.id)))]);

  return (
    <div>
      <h1 className="text-2xl font-bold">Today</h1>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi href="/staff/clans" label="Clans with players this week" value={`${today.activeThisWeek} of ${today.activeClans}`} hint="anyone on the plugin in 7 days" />
        <Kpi href={actor.role === 'root' ? '/staff/analytics?tab=plugin' : '/staff/health'} label="Players on the plugin" value={plugin ? plugin.now.toLocaleString() : 'Unknown'} hint={plugin ? `playing now, ${plugin.day.toLocaleString()} in 24 hours` : 'could not be read'} />
        <Kpi href="/staff/clans" label="Paying clans" value={String(today.paying)} hint={`of ${today.activeClans} active`} />
        <Kpi href="/staff/people?supporter=any" label="Supporters" value={supporters == null ? 'Unknown' : supporters.toLocaleString()} hint="memberships and gifts in force" />
      </div>

      <Section title={today.needs.length > 0 ? `Needs you (${today.needs.length})` : 'Needs you'}>
        {today.needs.length === 0 ? (
          <p className="rounded-xl border border-card-border bg-card-bg px-4 py-6 text-sm text-gray-300">Nothing is waiting on you.</p>
        ) : (
          <Lines list={today.needs} canWrite={canWrite} lastSent={lastSent} />
        )}
      </Section>

      {today.notes.length > 0 && (
        <Section title="Good to know">
          <Lines list={today.notes} canWrite={canWrite} lastSent={lastSent} />
        </Section>
      )}

      {today.hidden > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-text-muted">
          <span>{today.hidden} dismissed. Each comes back by itself if it gets bigger.</span>
          {canWrite && <DismissDecision restore />}
        </p>
      )}
    </div>
  );
}

function Lines({ list, canWrite, lastSent }: { list: Decision[]; canWrite: boolean; lastSent: Awaited<ReturnType<typeof lastOwnerMessages>> }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg">
      {list.map((d) => (
        <div key={d.key} className="border-t border-card-border px-4 py-3.5 first:border-t-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${DECISION_TONE[d.tone]}`}>{d.tag}</span>
              <h3 className="text-[15px] font-semibold">{d.title}</h3>
            </div>
            <div className="flex items-center gap-2">
              {d.href && (
                <ClanLink href={d.href} className="inline-flex min-h-10 items-center rounded-lg border border-gold/40 px-3 text-sm text-gold hover:bg-gold/10">
                  {d.hrefLabel ?? 'Open'}
                </ClanLink>
              )}
              {canWrite && !d.queue && <DismissDecision decisionKey={d.key} size={d.size} />}
            </div>
          </div>
          {d.detail && <p className="mt-1 text-sm text-gray-300">{d.detail}</p>}
          {d.dispute && <Dispute dispute={d.dispute} canWrite={canWrite} />}
          {d.clans.length > 0 && (
            <ul className="mt-2.5 space-y-2">
              {d.clans.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-sm">
                  <span className="min-w-0">
                    <ClanLink href={`/staff/clans/${c.id}`} className="font-medium text-gold-light hover:text-gold">
                      {c.name}
                    </ClanLink>
                    <span className="text-text-muted">: {c.why}</span>
                  </span>
                  {canWrite && c.hasOwner && <MessageOwnerButton clanId={c.id} clanName={c.name} why={c.why} welcome={c.welcome} last={lastSent[c.id] ?? null} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

function Dispute({ dispute, canWrite }: { dispute: NonNullable<Decision['dispute']>; canWrite: boolean }) {
  const holder = dispute.clans.find((c) => c.holds) ?? null;
  return (
    <ul className="mt-2 space-y-1.5">
      {dispute.clans.map((c) => (
        <li key={c.id} className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
          <span>
            <ClanLink href={`/staff/clans/${c.id}`} className="font-medium text-gold-light hover:text-gold">
              {c.name}
            </ClanLink>
            <span className="text-text-muted">: {c.holds ? 'has the name now' : c.refused > 0 ? `turned away ${c.refused === 1 ? 'once' : `${c.refused} times`}` : 'not verified'}</span>
          </span>
          {canWrite && !c.holds && <GiveName clan={c} holder={holder} inGameName={dispute.inGameName} />}
        </li>
      ))}
    </ul>
  );
}

const DECISION_TONE: Record<DecisionTone, string> = {
  broken: 'border-red-400/40 text-red-300',
  ask: 'border-gold/40 text-gold-light',
  money: 'border-amber-400/40 text-amber-300',
  quiet: 'border-amber-400/40 text-amber-300',
  stuck: 'border-sky-400/40 text-sky-300',
  info: 'border-card-border text-gray-300',
};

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

function Kpi({ href, label, value, hint }: { href: string; label: string; value: string; hint: string }) {
  return (
    <ClanLink href={href} className="rounded-xl border border-card-border bg-card-bg p-4 transition-colors hover:border-gold/40">
      <div className="text-sm text-gray-300">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-gold">{value}</div>
      <div className="mt-1 text-xs text-text-muted">{hint}</div>
    </ClanLink>
  );
}
