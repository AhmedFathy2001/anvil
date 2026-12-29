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
import { BTN } from './_components/ui';

export const dynamic = 'force-dynamic';

/**
 * What is waiting on platform staff, one line each, worst first (lib/staffToday). A line opens to say
 * why, name the clans and offer the action; a queue goes straight to its page. Closed by default, so
 * the page can be read at a glance however many clans are behind it.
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

      <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-text-muted">
        <Figure href="/staff/clans" value={`${today.activeThisWeek} of ${today.activeClans}`} label="clans with players this week" />
        <Figure
          href={actor.role === 'root' ? '/staff/analytics?tab=plugin' : '/staff/health'}
          value={plugin ? plugin.now.toLocaleString() : 'Unknown'}
          label={plugin ? `playing now, ${plugin.day.toLocaleString()} in 24 hours` : 'players on the plugin'}
        />
        <Figure href="/staff/clans" value={String(today.paying)} label={today.paying === 1 ? 'paying clan' : 'paying clans'} />
        <Figure href="/staff/people?supporter=any" value={supporters == null ? 'Unknown' : supporters.toLocaleString()} label={supporters === 1 ? 'Supporter' : 'Supporters'} />
      </ul>

      {today.needs.length === 0 && <p className="mt-6 rounded-xl border border-card-border bg-card-bg px-4 py-6 text-sm text-gray-300">Nothing is waiting on you.</p>}
      <Group title="To fix or answer" list={today.needs.filter((d) => !isCheckIn(d))} canWrite={canWrite} lastSent={lastSent} />
      <Group title="Clans to check on" list={today.needs.filter(isCheckIn)} canWrite={canWrite} lastSent={lastSent} />
      <Group title="Good to know" list={today.notes} canWrite={canWrite} lastSent={lastSent} />

      {today.hidden > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 text-sm text-text-muted">
          <span>{today.hidden} dismissed. Each comes back by itself if it gets bigger.</span>
          {canWrite && <DismissDecision restore />}
        </p>
      )}
    </div>
  );
}

type Sent = Awaited<ReturnType<typeof lastOwnerMessages>>;

function Group({ title, list, canWrite, lastSent }: { title: string; list: Decision[]; canWrite: boolean; lastSent: Sent }) {
  if (list.length === 0) return null;
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-base font-semibold">
        {title} <span className="font-normal text-text-muted">{list.length}</span>
      </h2>
      <div className="divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">
        {list.map((d) => (
          <Line key={d.key} d={d} canWrite={canWrite} lastSent={lastSent} />
        ))}
      </div>
    </section>
  );
}

const ROW = 'flex min-h-12 items-center gap-3 px-4 py-2.5 hover:bg-gold/5';

function Line({ d, canWrite, lastSent }: { d: Decision; canWrite: boolean; lastSent: Sent }) {
  const chevron = <span aria-hidden className={`ml-auto h-2 w-2 shrink-0 border-r-2 border-t-2 border-text-muted ${d.queue ? 'rotate-45' : 'rotate-[135deg] transition-transform group-open:-rotate-45'}`} />;
  const label = (
    <>
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[d.tone]}`} />
      <span className="min-w-0 text-[15px]">
        <span className="sr-only">{d.tag}: </span>
        {d.title}
      </span>
      {chevron}
    </>
  );
  // A queue has nothing to say here that its own page does not say better.
  if (d.queue && d.href) {
    return (
      <ClanLink href={d.href} className={ROW}>
        {label}
      </ClanLink>
    );
  }
  return (
    <details className="group">
      <summary className={`${ROW} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{label}</summary>
      <div className="px-4 pb-4 pl-9">
        {d.detail && <p className="text-sm text-text-muted">{d.detail}</p>}
        {d.dispute && <Dispute dispute={d.dispute} canWrite={canWrite} />}
        {d.clans.length > 0 && (
          <ul className="mt-2 max-h-96 divide-y divide-card-border overflow-y-auto">
            {d.clans.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 text-sm">
                <span className="min-w-0">
                  <ClanLink href={`/staff/clans/${c.id}`} className="font-medium text-gold-light hover:text-gold">
                    {c.name}
                  </ClanLink>
                  <span className="block text-text-muted">{c.why}</span>
                </span>
                {canWrite && c.hasOwner && <MessageOwnerButton clanId={c.id} clanName={c.name} why={c.why} welcome={c.welcome} last={lastSent[c.id] ?? null} />}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {d.href && (
            <ClanLink href={d.href} className={BTN}>
              {d.hrefLabel ?? 'Open'}
            </ClanLink>
          )}
          {canWrite && <DismissDecision decisionKey={d.key} size={d.size} />}
        </div>
      </div>
    </details>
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

const DOT: Record<DecisionTone, string> = {
  broken: 'bg-red-400',
  ask: 'bg-gold',
  money: 'bg-amber-400',
  quiet: 'bg-amber-400',
  stuck: 'bg-sky-400',
  info: 'bg-gray-500',
};

/** A clan worth a word, as opposed to something broken or somebody waiting for an answer. */
const isCheckIn = (d: Decision) => d.tone === 'money' || d.tone === 'quiet' || d.tone === 'stuck';

function Figure({ href, value, label }: { href: string; value: string; label: string }) {
  return (
    <li>
      <ClanLink href={href} className="inline-flex min-h-8 items-center gap-1.5 hover:text-gold">
        <span className="font-semibold tabular-nums text-foreground">{value}</span> {label}
      </ClanLink>
    </li>
  );
}
