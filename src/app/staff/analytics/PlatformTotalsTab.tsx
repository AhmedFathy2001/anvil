import ClanLink from '@/components/ClanLink';
import { multiClanPeople, platformTotals } from '@/lib/platformView';

/** Everything on Anvil, counted. Goals boards and friends events are not clans, so they are left out of the clan rows. */
export default async function PlatformTotalsTab() {
  const [t, multi] = await Promise.all([platformTotals(), multiClanPeople(10)]);
  const groups: [string, [string, number, string?][]][] = [
    ['Reach', [['People', t.people, 'each counted once'], ['OSRS accounts', t.accounts, 'mains and alts'], ['Roster seats', t.seats, 'one per account in each clan'], ['Discord logins', t.logins]]],
    ['Clans', [['Active', t.activeClans], ['Suspended', t.suspendedClans, 'readable, no changes'], ['Archived', t.archivedClans, 'read-only history'], ['Total', t.clans]]],
    ['Activity', [['Events', t.events], ['Weekly competitions', t.competitions], ['Banned from Anvil', t.bannedPeople], ['Platform staff', t.platformStaff]]],
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {groups.map(([title, rows]) => (
        <section key={title}>
          <h2 className="mb-2 text-[15px] font-semibold">{title}</h2>
          <dl className="divide-y divide-card-border rounded-xl border border-card-border bg-card-bg">
            {rows.map(([label, n, hint]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                <dt>
                  {label}
                  {hint && <span className="ml-2 text-xs text-text-muted">{hint}</span>}
                </dt>
                <dd className="font-semibold tabular-nums text-gold">{n.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <section>
        <h2 className="mb-2 text-[15px] font-semibold">People in more than one clan</h2>
        {multi.length === 0 ? (
          <p className="rounded-xl border border-card-border bg-card-bg p-4 text-sm text-text-muted">Nobody yet.</p>
        ) : (
          <ul className="divide-y divide-card-border rounded-xl border border-card-border bg-card-bg">
            {multi.map((p) => (
              <li key={p.playerId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <ClanLink href={`/staff/people?q=${encodeURIComponent(p.name ?? '')}`} className="hover:text-gold">
                  {p.name ?? `Person #${p.playerId}`}
                </ClanLink>
                <span className="text-text-muted">{p.clans} clans</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
