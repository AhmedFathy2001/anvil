import { notFound, redirect } from 'next/navigation';
import { goalsHostHref } from '@/lib/staffGoalBoards';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { clans } from '@/db/schema';
import ClanLink from '@/components/ClanLink';
import { requirePlatformPage } from '@/lib/platformAccess';
import { idParam } from '@/lib/routeIds';
import { agoLabel, daysSince } from '@/lib/rosterActivity';
import { logStaffAccess } from '@/lib/staffAccess';
import { parseRosterFilter, ROSTER_FILTER_LABEL, ROSTER_FILTERS } from '@/lib/staffAccessRules';
import { staffClanRoster, type StaffRosterRow } from '@/lib/staffRoster';
import UrlFilterBar from '../../../_components/UrlFilterBar';

export const dynamic = 'force-dynamic';

/**
 * One clan's whole roster, for platform staff: members, guests and departed seats, with the person
 * behind each character, their clan authority, join date, last played and last on the plugin, and any
 * ban. Read-only. Opening it is logged (lib/staffAccess), shown on /staff/audit under Staff views.
 */
export default async function StaffClanMembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; show?: string; page?: string }>;
}) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const clanId = idParam((await params).id);
  // clan-scope: this clan -- its own row, by id.
  const clan = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { id: true, name: true, kind: true } });
  if (!clan) notFound();
  const goalsHref = await goalsHostHref(clan);
  if (goalsHref) redirect(goalsHref); // clan-prefix: platform -- goals boards and /staff live on the apex

  await logStaffAccess(actor.user.userId, { kind: 'clan_roster', clanId: clan.id });

  const sp = await searchParams;
  const filter = parseRosterFilter(sp.show);
  const roster = await staffClanRoster(clan.id, { q: sp.q, filter, page: Number(sp.page) || 1 });
  const now = nowMs();
  const pageHref = (page: number) => {
    const p = new URLSearchParams();
    if (sp.q) p.set('q', sp.q);
    if (filter !== 'current') p.set('show', filter);
    if (page > 1) p.set('page', String(page));
    const qs = p.toString();
    return `/staff/clans/${clan.id}/members${qs ? `?${qs}` : ''}`;
  };

  return (
    <div>
      <ClanLink href={`/staff/clans/${clan.id}`} className="mb-4 inline-block text-sm text-text-muted hover:text-gold">
        &larr; {clan.name}
      </ClanLink>
      <h1 className="text-2xl font-semibold">Members of {clan.name}</h1>
      <p className="mt-1.5 max-w-[70ch] text-sm text-text-muted">
        {roster.counts.members} members, {roster.counts.guests} guests, {roster.counts.left} left. Opening this page is
        recorded in the operator log under Staff views.
      </p>

      <div className="mt-5">
        <UrlFilterBar
          placeholder="Search a character or person"
          select={{ param: 'show', label: 'Who to show', options: ROSTER_FILTERS.map((f) => ({ value: f, label: ROSTER_FILTER_LABEL[f] })) }}
        />
      </div>

      {roster.rows.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">Nobody matches.</p>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-xl border border-card-border bg-card-bg">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="border-b border-card-border text-[11px] uppercase tracking-wide text-text-dim">
              <tr>
                <th className="px-3 py-2">Character</th>
                <th className="px-3 py-2">Person</th>
                <th className="px-3 py-2">Seat</th>
                <th className="px-3 py-2">Joined</th>
                <th className="px-3 py-2">Last played</th>
                <th className="px-3 py-2">Last on plugin</th>
                <th className="px-3 py-2">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {roster.rows.map((r) => (
                <Row key={r.seatId} r={r} now={now} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {roster.pages > 1 && (
        <div className="mt-4 flex items-center gap-3 text-sm">
          {roster.page > 1 && (
            <ClanLink href={pageHref(roster.page - 1)} className="text-gold hover:underline">
              Previous
            </ClanLink>
          )}
          <span className="text-text-muted">
            Page {roster.page} of {roster.pages}, {roster.total} in all
          </span>
          {roster.page < roster.pages && (
            <ClanLink href={pageHref(roster.page + 1)} className="text-gold hover:underline">
              Next
            </ClanLink>
          )}
        </div>
      )}
    </div>
  );
}

function seen(at: number | null, now: number): string {
  const d = daysSince(at, now);
  return d == null ? 'Never' : agoLabel(d);
}

function Row({ r, now }: { r: StaffRosterRow; now: number }) {
  const seat = [r.left ? 'Left' : r.kind === 'member' ? 'Member' : 'Guest', r.rank, r.role ? `clan ${r.role}` : null].filter(Boolean).join(', ');
  const flags = [r.platformBanned ? 'Platform banned' : null, r.clanBanned ? 'Banned here' : null].filter(Boolean);
  return (
    <tr className={r.left ? 'opacity-60' : ''}>
      <td className="px-3 py-2 font-medium">{r.rsn}</td>
      <td className="px-3 py-2">
        {r.playerId != null ? (
          <ClanLink href={`/staff/people/${r.playerId}`} className="text-gold hover:underline">
            {r.personName ?? `Person #${r.playerId}`}
          </ClanLink>
        ) : (
          <span className="text-text-dim">Unclaimed</span>
        )}
      </td>
      <td className="px-3 py-2 text-text-muted">{seat}</td>
      <td className="px-3 py-2 text-text-muted">{r.joinedMs ? new Date(r.joinedMs).toISOString().slice(0, 10) : 'Unknown'}</td>
      <td className="px-3 py-2 text-text-muted">{seen(r.activity.lastPlayed.at, now)}</td>
      <td className="px-3 py-2 text-text-muted">
        {seen(r.activity.lastPlugin.at, now)}
        {r.pluginVersion && <span className="ml-1 text-text-dim">v{r.pluginVersion}</span>}
      </td>
      <td className="px-3 py-2">{flags.length ? <span className="text-accent-red">{flags.join(', ')}</span> : <span className="text-text-dim">None</span>}</td>
    </tr>
  );
}

/** Read once per request, outside render's purity rule. */
function nowMs(): number {
  return Date.now();
}
