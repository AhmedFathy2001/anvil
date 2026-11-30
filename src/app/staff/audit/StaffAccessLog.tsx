import ClanLink from '@/components/ClanLink';
import type { StaffAccessRow } from '@/lib/staffAccess';
import { STAFF_ACCESS_LABEL } from '@/lib/staffAccessRules';

/**
 * Staff views (lib/staffAccess): every look at a clan roster, a person's page, and every name search.
 * Read-only. Filters are links, like the operator log beside it.
 */
export default function StaffAccessLog({
  rows,
  actors,
  hrefFor,
  actorId,
  kind,
}: {
  rows: StaffAccessRow[];
  actors: { userId: number; name: string }[];
  hrefFor: (next: Record<string, string | null>) => string;
  actorId: number | null;
  kind: string | null;
}) {
  return (
    <div className="mt-5">
      <p className="max-w-[70ch] text-sm text-gray-400">
        Who on the staff looked at what: clan rosters, person pages and name searches. One line per staff member and target
        every ten minutes.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
        <Chip href={hrefFor({ who: null })} active={actorId == null}>Anyone</Chip>
        {actors.map((a) => (
          <Chip key={a.userId} href={hrefFor({ who: String(a.userId) })} active={actorId === a.userId}>
            {a.name}
          </Chip>
        ))}
        <span className="mx-1 text-gray-700">|</span>
        <Chip href={hrefFor({ kind: null })} active={kind == null}>Every kind</Chip>
        {(Object.keys(STAFF_ACCESS_LABEL) as (keyof typeof STAFF_ACCESS_LABEL)[]).map((k) => (
          <Chip key={k} href={hrefFor({ kind: k })} active={kind === k}>
            {STAFF_ACCESS_LABEL[k]}
          </Chip>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="mt-8 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-gray-400">
          Nothing matches.
        </p>
      ) : (
        <ul className="mt-6 divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
              <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-gray-500">{r.at.toISOString().replace('T', ' ').slice(0, 16)}</span>
              <span className="text-[14px]">{STAFF_ACCESS_LABEL[r.kind] ?? r.kind}</span>
              {r.clan && (
                <ClanLink href={`/staff/clans/${r.clan.id}`} className="text-[13.5px] text-gold hover:underline">
                  {r.clan.name}
                </ClanLink>
              )}
              {r.person && (
                <ClanLink href={`/staff/people/${r.person.id}`} className="text-[13.5px] text-gold hover:underline">
                  {r.person.name ?? `Person #${r.person.id}`}
                </ClanLink>
              )}
              {r.term && <span className="text-[13px] text-gray-400">&ldquo;{r.term}&rdquo;</span>}
              <span className="ml-auto shrink-0 text-[12.5px] text-gray-500">{r.actor ?? 'a deleted login'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <ClanLink
      href={href}
      className={`rounded-full border px-2.5 py-1 transition-colors ${
        active ? 'border-gold/60 bg-gold/10 text-gold-light' : 'border-card-border text-gray-400 hover:text-foreground'
      }`}
    >
      {children}
    </ClanLink>
  );
}
