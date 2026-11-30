import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { hasPlatformRole } from '@/lib/clanRoles';
import { requirePlatformPage } from '@/lib/platformAccess';
import { personDetail } from '@/lib/platformView';
import { idParam } from '@/lib/routeIds';
import { logStaffAccess, staffAccessRows } from '@/lib/staffAccess';
import { staffPersonExtras } from '@/lib/staffPersonView';

export const dynamic = 'force-dynamic';

/**
 * One person, everything staff may need on one page: logins and characters, every clan with their
 * seat and authority, the boards and weeklies they played, clips, Supporter history, reports about
 * them and by them, bans, and what platform staff did to them. Read-only; changes stay on /staff/people.
 *
 * Opening it is logged (lib/staffAccess). Root also sees who on the staff has looked.
 */
export default async function StaffPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const playerId = idParam((await params).id);
  const person = await personDetail(playerId);
  if (!person) notFound();

  await logStaffAccess(actor.user.userId, { kind: 'person', playerId });

  const isRoot = hasPlatformRole(actor.role, 'root');
  const [extras, viewers] = await Promise.all([
    staffPersonExtras(playerId, person.userId),
    isRoot ? staffAccessRows(50, { playerId }) : Promise.resolve([]),
  ]);

  return (
    <div>
      <ClanLink href="/staff/people" className="mb-4 inline-block text-sm text-text-muted hover:text-gold">
        &larr; People
      </ClanLink>
      <h1 className="text-2xl font-semibold">{person.displayName ?? `Person #${playerId}`}</h1>
      <p className="mt-1 text-sm text-text-muted">
        Person #{playerId}
        {person.userId != null ? `, login #${person.userId}` : ', no login'}
        {person.platformRole !== 'none' ? `, platform ${person.platformRole}` : ''}
        {person.banned ? <span className="ml-2 text-accent-red">Banned from the platform{person.bannedReason ? `: ${person.bannedReason}` : ''}</span> : null}
      </p>
      <p className="mt-1 text-xs text-text-dim">Opening this page is recorded under Staff views in the operator log.</p>

      <Section title={`Characters (${person.accounts.length})`}>
        {person.accounts.length === 0 ? (
          <Empty>No characters.</Empty>
        ) : (
          <List>
            {person.accounts.map((a) => (
              <li key={a.id} className="flex justify-between px-4 py-2 text-sm">
                <span>{a.rsn}</span>
                <span className="text-xs text-text-muted">
                  {a.status}
                  {a.verified ? ', verified' : ''}
                </span>
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title={`Clans (${person.clans.length})`}>
        {person.clans.length === 0 ? (
          <Empty>In no clan.</Empty>
        ) : (
          <List>
            {person.clans.map((c) => (
              <li key={c.clanId} className="px-4 py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <ClanLink href={`/staff/clans/${c.clanId}`} className="text-gold hover:underline">
                    {c.clanName}
                  </ClanLink>
                  {c.grant && <span className="text-xs text-text-muted">clan {c.grant}</span>}
                </div>
                {c.seats.length > 0 && (
                  <p className="mt-0.5 text-xs text-text-muted">
                    {c.seats.map((s) => `${s.rsn} (${s.left ? 'left' : s.kind}${s.rank ? `, ${s.rank}` : ''})`).join(', ')}
                  </p>
                )}
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title={`Boards and weeklies (${extras.events.length})`}>
        {extras.events.length === 0 ? (
          <Empty>Never entered one.</Empty>
        ) : (
          <List>
            {extras.events.map((e) => (
              <li key={`${e.kind}${e.id}`} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2 text-sm">
                <span>
                  {e.name} <span className="text-xs text-text-muted">{e.kind === 'weekly' ? 'weekly' : 'board'}, {e.clanName}</span>
                </span>
                <span className="text-xs text-text-muted">
                  {e.rsn}
                  {e.at ? `, ${e.at.slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title={`Clips (${extras.clips.total})`}>
        {extras.clips.total === 0 ? (
          <Empty>No clips.</Empty>
        ) : (
          <>
            <p className="text-sm text-text-muted">
              {Object.entries(extras.clips.byStatus)
                .map(([k, n]) => `${n} ${k}`)
                .join(', ')}
            </p>
            <List>
              {extras.clips.latest.map((c) => (
                <li key={c.id} className="flex justify-between px-4 py-2 text-sm">
                  <span>
                    Clip #{c.id}
                    {c.clanName ? `, ${c.clanName}` : ''}
                  </span>
                  <span className="text-xs text-text-muted">
                    {c.removed ? 'removed' : c.status}, {c.at.toISOString().slice(0, 10)}
                  </span>
                </li>
              ))}
            </List>
          </>
        )}
      </Section>

      <Section title="Supporter">
        {!person.supporter?.length ? (
          <Empty>Never a Supporter.</Empty>
        ) : (
          <List>
            {person.supporter.map((s, i) => (
              <li key={i} className="flex justify-between px-4 py-2 text-sm">
                <span>
                  {s.tier} <span className="text-xs text-text-muted">{s.how}{s.recurrence ? `, ${s.recurrence}` : ''}</span>
                </span>
                <span className="text-xs text-text-muted">
                  {s.inForce ? 'in force' : s.status}, from {s.startedAt.slice(0, 10)}
                  {s.endsAt ? ` to ${s.endsAt.slice(0, 10)}` : ''}
                </span>
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title="Reports">
        <h3 className="mb-1 text-sm font-semibold">About their characters ({extras.reportsAbout.length})</h3>
        {extras.reportsAbout.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <List>
            {extras.reportsAbout.map((r) => (
              <li key={r.id} className="flex justify-between px-4 py-2 text-sm">
                <span>
                  {r.rsn}: {r.kind}
                  {r.clanName ? <span className="text-xs text-text-muted">, {r.clanName}</span> : null}
                </span>
                <span className="text-xs text-text-muted">
                  {r.status}, {r.createdAt.slice(0, 10)}
                </span>
              </li>
            ))}
          </List>
        )}
        <h3 className="mb-1 mt-4 text-sm font-semibold">Filed by them ({extras.reportsFiled.length})</h3>
        {extras.reportsFiled.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <List>
            {extras.reportsFiled.map((r) => (
              <li key={r.id} className="flex justify-between px-4 py-2 text-sm">
                <span>
                  {r.rsn}: {r.kind}
                </span>
                <span className="text-xs text-text-muted">
                  {r.status}, {r.createdAt.slice(0, 10)}
                </span>
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title="Clan bans">
        {extras.bans.length === 0 ? (
          <Empty>Never banned from a clan.</Empty>
        ) : (
          <List>
            {extras.bans.map((b, i) => (
              <li key={i} className="px-4 py-2 text-sm">
                <div className="flex justify-between gap-2">
                  <ClanLink href={`/staff/clans/${b.clanId}`} className="text-gold hover:underline">
                    {b.clanName}
                  </ClanLink>
                  <span className="text-xs text-text-muted">
                    {b.liftedAt ? `lifted ${b.liftedAt.slice(0, 10)}` : 'in force'}, banned {b.bannedAt.slice(0, 10)}
                    {b.by ? ` by ${b.by}` : ''}
                  </span>
                </div>
                {b.reason && <p className="mt-0.5 text-xs text-text-muted">&ldquo;{b.reason}&rdquo;</p>}
              </li>
            ))}
          </List>
        )}
      </Section>

      <Section title="What platform staff did">
        {extras.actions.length === 0 ? (
          <Empty>Nothing on record.</Empty>
        ) : (
          <List>
            {extras.actions.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 px-4 py-2 text-sm">
                <span>{a.eventType.replace(/^platform_/, '').replace(/_/g, ' ')}</span>
                <span className="text-xs text-text-muted">
                  {a.at.replace('T', ' ').slice(0, 16)}
                  {a.actor ? `, ${a.actor}` : ''}
                </span>
              </li>
            ))}
          </List>
        )}
      </Section>

      {isRoot && (
        <Section title="Staff who looked at this person">
          {viewers.length === 0 ? (
            <Empty>Nobody yet.</Empty>
          ) : (
            <List>
              {viewers.map((v) => (
                <li key={v.id} className="flex justify-between px-4 py-2 text-sm">
                  <span>{v.actor ?? 'a deleted login'}</span>
                  <span className="text-xs text-text-muted">{v.at.toISOString().replace('T', ' ').slice(0, 16)}</span>
                </li>
              ))}
            </List>
          )}
        </Section>
      )}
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

function List({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">{children}</ul>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-card-border bg-card-bg p-4 text-sm text-text-muted">{children}</p>;
}
