import { allClans, platformActions, type PlatformAction } from '@/lib/platformView';
import ClanLink from '@/components/ClanLink';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { staffAccessActors, staffAccessRows } from '@/lib/staffAccess';
import { STAFF_ACCESS_KINDS, type StaffAccessKind } from '@/lib/staffAccessRules';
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

/** What each event actually was, in words. Unknown types fall back to their raw name. */
const WHAT: Record<string, string> = {
  platform_banned: 'Banned from the platform',
  platform_unbanned: 'Platform ban lifted',
  platform_role_changed: 'Platform role changed',
  platform_owner_appointed: 'Clan owner appointed',
  // Clan ownership transfer requests in their 3-day hold (/staff/ownership, lib/ownershipTransfers).
  platform_ownership_transfer_blocked: 'Ownership transfer blocked',
  platform_ownership_transfer_cleared: 'Ownership transfer let through',
  // Shared Discord webhooks (/staff/webhooks, lib/sharedWebhooks).
  platform_webhook_blocked: 'Shared webhook blocked',
  platform_webhook_unblocked: 'Shared webhook unblocked',
  platform_webhook_dismissed: 'Shared webhook left as it is',
  platform_clan_updated: 'Clan updated',
  platform_clan_deleted: 'Clan deleted',
  // A person deleting their own account (lib/erasePerson). Counts only, never who.
  platform_account_deleted: 'Account deleted by its holder',
  platform_rename_auto: 'Rename auto-approved (account hash)',
  platform_act_as_granted: 'Borrowed a grant in this clan',
  platform_act_as_revoked: 'Handed back a borrowed grant',
  // Staff correcting a clan's board from /staff/boards/<id> (lib/staffBoardEdit).
  platform_board_edit: 'Changed a clan board',
  // The reports inbox (/staff/promotions, lib/platformReports). Never the reporter.
  platform_promo_report_clan_unlisted: 'Report: clan hidden from directories',
  platform_promo_report_panel_hidden: 'Report: creator panel hidden',
  platform_promo_report_page_hidden: 'Report: creator page promotions hidden',
  platform_promo_report_highlight_hidden: 'Report: highlight hidden',
  platform_promo_report_dismissed: 'Report dismissed',
  platform_promo_report_resolved: 'Report marked handled',
  platform_promo_report_note: 'Report note',
  platform_promo_highlight_shown: 'Highlight shown again',
  // Free Supporter time (lib/supporterGifts) and platform clan-boost gifts (/staff/clans/<id>).
  supporter_gift_granted: 'Supporter gift given',
  supporter_gift_ended: 'Supporter gift ended early',
  platform_boost_gifted: 'Clan boost gift set',
  // The recording module's switch and its testers (/staff/recording, lib/recordingSwitch).
  platform_recording_switch: 'Recording and live switch changed',
  // Who may create each kind of event (/staff/rollouts, lib/eventTypeRollout).
  platform_event_type_rollout: 'Event type rollout changed',
  platform_boost_gift_cleared: 'Clan boost gift cleared',
  // The unmatched Gumroad purchases inbox (/staff/subscriptions, lib/unmatchedPurchaseActions).
  platform_purchase_attached: 'Unmatched purchase attached',
  platform_purchase_dismissed: 'Unmatched purchase dismissed',
  // The clip archive server (/staff/discord, lib/clipArchive).
  platform_clip_archive_set: 'Clip archive server set',
  platform_clip_archive_webhooks: 'Clip archive webhooks made',
};

/** The ones that change who can sign in, or cannot be undone. Worth spotting in a long list. */
const SEVERE = new Set(['platform_banned', 'platform_role_changed', 'platform_clan_deleted']);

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
  const type = sp.type && sp.type in WHAT ? sp.type : null;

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
              {WHAT[type] ?? type} ✕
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
  const what = WHAT[action.eventType] ?? action.eventType;
  const detail = describe(action);

  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
      <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-gray-500">
        {action.at.replace('T', ' ').slice(0, 16)}
      </span>

      <span className={`text-[14px] ${SEVERE.has(action.eventType) ? 'text-accent-red' : ''}`}>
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

/**
 * The one line worth reading out of the before/after JSON.
 *
 * Deliberately narrow. Dumping the payload would make the page unreadable, and the fields that
 * matter differ per event — a role change is a transition, a ban is a reason.
 */
function describe(a: PlatformAction): string | null {
  const after = parse(a.after);
  const before = parse(a.before);

  switch (a.eventType) {
    case 'platform_role_changed':
      return `${String(before?.platformRole ?? 'none')} → ${String(after?.platformRole ?? '?')}`;
    case 'platform_banned':
    case 'platform_unbanned':
      return after?.reason ? `“${String(after.reason)}”` : null;
    case 'platform_owner_appointed':
      return after?.to ? `to ${String(after.to)}` : null;
    case 'supporter_gift_granted': {
      const tier = typeof after?.tier === 'string' ? after.tier : '?';
      const parts = [`${tier} to login #${String(after?.userId ?? '?')}`, `${String(after?.days ?? '?')} days`];
      if (after?.boostSlots) parts.push('with boost slots');
      if (after?.note) parts.push(`“${String(after.note)}”`);
      return parts.join(', ');
    }
    case 'supporter_gift_ended':
      return `${String(after?.tier ?? '?')} gift #${String(after?.giftId ?? '?')} of login #${String(after?.userId ?? '?')}`;
    case 'platform_boost_gifted':
      return `to Level ${String(after?.level ?? '?')}${after?.expiresAt ? ` until ${String(after.expiresAt).slice(0, 10)}` : ', indefinitely'}`;
    case 'platform_purchase_attached':
    case 'platform_purchase_dismissed': {
      const parts = [`#${String(after?.unmatchedId ?? '?')}`, String(after?.product ?? 'unknown product')];
      if (after?.tier) parts.push(String(after.tier));
      if (after?.plan) parts.push(`as ${String(after.plan)}`);
      if (after?.held) parts.push(String(after.held));
      if (after?.userId) parts.push(`to login #${String(after.userId)}`);
      if (after?.replaced) parts.push('replaced the previous membership');
      if (after?.note) parts.push(`“${String(after.note)}”`);
      return parts.join(', ');
    }
    default:
      return a.notes;
  }
}

function parse(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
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
