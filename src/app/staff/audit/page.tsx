import { allClans, platformActions, type PlatformAction } from '@/lib/platformView';
import ClanLink from '@/components/ClanLink';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { staffAccessActors, staffAccessRows } from '@/lib/staffAccess';
import { STAFF_ACCESS_KINDS, type StaffAccessKind } from '@/lib/staffAccessRules';
import { ACTION_WHAT, SEVERE_ACTIONS, describeAction } from '@/lib/platformActionText';
import StaffAccessLog from './StaffAccessLog';

export const dynamic = 'force-dynamic';

/**
 * What operators have done, with platform authority.
 *
 * THE TRAIL ALREADY EXISTED AND NOTHING READ IT. Bans, role grants, owner appointments and borrowed
 * grants have been writing to the audit log since each was built — and no page anywhere showed them.
 * A log nobody can read is a log that does not exist: the whole point of recording who suspended a
 * clan is that somebody can later ask.
 *
 * These entries appear on NO clan's own history page, by design — a platform action belongs to no
 * clan, so `/admin/clan/audit` filters them out. This is the only place they can be seen.
 *
 * Read-only, including for root. An audit log with an edit button is not one.
 */

export default async function StaffAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ clan?: string; type?: string; scope?: string; view?: string; who?: string; kind?: string }>;
}) {
  const sp = await searchParams;
  // Staff views (lib/staffAccess): who looked at which roster, person or name. Its own tab.
  if (sp.view === 'access') {
    const who = sp.who && /^\d+$/.test(sp.who) ? Number(sp.who) : null;
    const kind = (STAFF_ACCESS_KINDS as readonly string[]).includes(sp.kind ?? '') ? (sp.kind as StaffAccessKind) : null;
    const [rows, actors] = await Promise.all([staffAccessRows(300, { actorUserId: who, kind }), staffAccessActors()]);
    const hrefFor = (next: Record<string, string | null>) => {
      const p = new URLSearchParams({ view: 'access' });
      const merged: Record<string, string | null> = { who: who ? String(who) : null, kind, ...next };
      for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
      return `/staff/audit?${p.toString()}`;
    };
    return (
      <div>
        <h1 className="text-2xl font-semibold">Operator log</h1>
        <AuditTabs view="access" />
        <StaffAccessLog rows={rows} actors={actors} hrefFor={hrefFor} actorId={who} kind={kind} />
      </div>
    );
  }
  const scope = sp.scope === 'moderation' ? 'moderation' : 'all';
  const clanId = sp.clan ? Number(sp.clan) : null;
  const type = sp.type && sp.type in ACTION_WHAT ? sp.type : null;

  const [actions, clans] = await Promise.all([
    platformActions(200, { clanId, type, scope }),
    allClans(),
  ]);

  // The URL is the filter state, so a narrowed log is a link an operator can keep or send.
  const href = (next: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const merged: Record<string, string | null> = {
      clan: clanId ? String(clanId) : null,
      type,
      scope: scope === 'all' ? null : scope,
      ...next,
    };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const qs = p.toString();
    return `/staff/audit${qs ? `?${qs}` : ''}`;
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold">Operator log</h1>
      <AuditTabs view="actions" />
      <p className="mt-1.5 max-w-[70ch] text-sm text-gray-400">
        Every action taken with platform authority, newest first. Platform actions belong to no clan,
        so they appear on no clan&rsquo;s own history — this is the only place they are visible.
      </p>

      {/* Narrowing, because "everything, newest first" answers neither of the questions a log is
          actually opened with: what did this operator do, and what has been done to this clan. */}
      <div className="mt-5 flex flex-wrap items-center gap-1.5 text-xs">
        <Chip href={href({ scope: null })} active={scope === 'all'}>Everything</Chip>
        <Chip href={href({ scope: 'moderation' })} active={scope === 'moderation'}>
          Changes access
        </Chip>
        <span className="mx-1 text-gray-700">|</span>
        <Chip href={href({ clan: null })} active={clanId == null}>Any clan</Chip>
        {clans.map((c) => (
          <Chip key={c.id} href={href({ clan: String(c.id) })} active={clanId === c.id}>
            {c.name}
          </Chip>
        ))}
        {type && (
          <>
            <span className="mx-1 text-gray-700">|</span>
            <Chip href={href({ type: null })} active>
              {ACTION_WHAT[type] ?? type} ✕
            </Chip>
          </>
        )}
      </div>

      {actions.length === 0 ? (
        <p className="mt-8 rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-gray-400">
          {clanId || type || scope === 'moderation'
            ? 'Nothing matches those filters.'
            : 'Nothing yet. Bans, role changes, owner appointments and borrowed grants land here.'}
        </p>
      ) : (
        <ul className="mt-6 divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">
          {actions.map((a) => (
            <Row key={a.id} action={a} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ action }: { action: PlatformAction }) {
  const what = ACTION_WHAT[action.eventType] ?? action.eventType;
  const detail = describeAction(action);

  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
      <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-gray-500">
        {action.at.replace('T', ' ').slice(0, 16)}
      </span>

      <span className={`text-[14px] ${SEVERE_ACTIONS.has(action.eventType) ? 'text-accent-red' : ''}`}>
        {what}
      </span>

      {action.clan && (
        <ClanLink href={clanBasePath(action.clan)} className="text-[13.5px] text-gold hover:underline">
          {action.clan.name}
        </ClanLink>
      )}

      {detail && <span className="text-[13px] text-gray-400">{detail}</span>}

      <span className="ml-auto shrink-0 text-[12.5px] text-gray-500">
        {action.actor ?? (action.hadActor ? 'a deleted login' : 'Anvil')}
      </span>
    </li>
  );
}

/** A filter chip that is a link, so the narrowed log is an address rather than a session. */
function Chip({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <ClanLink
      href={href}
      className={
        active
          ? 'tap-pad rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-gold'
          : 'tap-pad rounded-full border border-card-border px-2 py-0.5 text-text-muted transition-colors hover:border-gold/30 hover:text-foreground'
      }
    >
      {children}
    </ClanLink>
  );
}

/** Actions taken, or staff views. */
function AuditTabs({ view }: { view: 'actions' | 'access' }) {
  return (
    <div className="mt-3 flex gap-1.5 text-xs">
      <Chip href="/staff/audit" active={view === 'actions'}>Actions</Chip>
      <Chip href="/staff/audit?view=access" active={view === 'access'}>Staff views</Chip>
    </div>
  );
}
