import { notFound, redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';

import ClanLink from '@/components/ClanLink';
import ScrollStrip from '@/components/ScrollStrip';
import { db } from '@/db';
import { clanBoostState, clanOwnershipTransfers, hosts } from '@/db/schema';
import { myLiveGrants } from '@/lib/actAs';
import { billingTierOf, planIdsFor } from '@/lib/billingCatalog';
import { clanAttention, OWNER_AWAY_DAYS, type AttentionItem, type ClanTab } from '@/lib/clanAttention';
import { billingStatus, liveness } from '@/lib/clanBilling';
import { oneClanHealth } from '@/lib/clanHealthDb';
import { renewingClanPlan } from '@/lib/clanPlanRenewal';
import { hasPlatformRole } from '@/lib/clanRoles';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { scrubErrorText } from '@/lib/errorFingerprint';
import { findHost } from '@/lib/hostRow';
import { foundViaLabel } from '@/lib/noticeRules';
import { runningPlanTrials } from '@/lib/planTrials';
import { tierNameOf } from '@/lib/planTrialRules';
import { CAN_DELETE_CLAN, requirePlatformPage, type PlatformActor } from '@/lib/platformAccess';
import { ACTION_WHAT, describeAction } from '@/lib/platformActionText';
import { clanDetail, platformActions, type ClanDetail } from '@/lib/platformView';
import { agoLabel, daysSince } from '@/lib/rosterActivity';
import { parseStamp } from '@/lib/dbTime';
import { idParam } from '@/lib/routeIds';
import { logStaffAccess } from '@/lib/staffAccess';
import { parseRosterFilter, ROSTER_FILTER_LABEL, ROSTER_FILTERS } from '@/lib/staffAccessRules';
import { goalsHostHref } from '@/lib/staffGoalBoards';
import { lastOwnerMessages } from '@/lib/staffMessage';
import { listStaffNotes, STAFF_NOTE_MAX } from '@/lib/staffNotes';
import { playedThisWeek, staffClanPeople, staffLastSeen } from '@/lib/staffRoster';
import { operatorEmail } from '@/lib/staffSight';
import MessageOwnerButton from '../../_components/MessageOwnerButton';
import StaffNotes from '../../_components/StaffNotes';
import { BTN, CARD } from '../../_components/ui';
import UrlFilterBar from '../../_components/UrlFilterBar';
import ResolveButton from '../../errors/ResolveButton';
import OwnershipTransfersClient from '../../ownership/OwnershipTransfersClient';
import ChangeOwner, { type OwnerCandidate } from './ChangeOwner';
import ClanBoostGift from './ClanBoostGift';
import ClanEditor from './ClanEditor';
import ClanPeople from './ClanPeople';
import { PlanForm } from './ClanPlan';
import { ClanStatus, InGameName } from './ClanStanding';
import ClanTrialFacts from './ClanTrialFacts';
import PlatformHiddenToggle from './PlatformHiddenToggle';
import StepIn from './StepIn';

export const dynamic = 'force-dynamic';

const TABS: { key: ClanTab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'people', label: 'People' },
  { key: 'plan', label: 'Plan' },
  { key: 'events', label: 'Events and errors' },
  { key: 'settings', label: 'Settings' },
  { key: 'history', label: 'History' },
];

type Params = { tab?: string; q?: string; show?: string; page?: string };

/**
 * Everything about one clan, and everything Anvil staff can do to it, on one page.
 *
 * The header holds what is needed in a hurry (reach the owner, step in, change the owner) whichever tab
 * is open. Each tab reads only its own data. Every change goes through a route that checks the platform
 * role again and writes the clan's log: hiding a button here is a courtesy, not the guard.
 */
export default async function StaffClanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();

  const detail = await clanDetail(idParam((await params).id));
  if (!detail) notFound();
  const { clan, staff } = detail;
  // A goals board's hidden host is not a clan: no plan, members or owner to manage. Its board is the page.
  const goalsHref = await goalsHostHref(clan);
  if (goalsHref) redirect(goalsHref); // clan-prefix: platform -- goals boards and /staff live on the apex

  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.tab)?.key ?? 'overview';
  const now = nowMs();
  const canWrite = hasPlatformRole(actor.role, 'staff');
  const [seen, grants, lastSent, trial] = await Promise.all([
    staffLastSeen(clan.id, staff),
    myLiveGrants(actor.user.userId),
    lastOwnerMessages([clan.id]),
    runningPlanTrials([clan.id], now).then((m) => m.get(clan.id) ?? null),
  ]);
  const grant = grants.find((g) => g.clanId === clan.id) ?? null;
  const owner = staff.find((s) => s.role === 'owner') ?? null;
  const seenLabel = (userId: number) => {
    const d = daysSince(seen.get(userId) ?? null, now);
    return d == null ? 'never seen' : `last seen ${agoLabel(d)}`;
  };
  const candidates: OwnerCandidate[] = staff.filter((s) => s.role !== 'owner').map((s) => ({ userId: s.userId, name: s.name ?? `Login ${s.userId}`, role: s.role, seen: seenLabel(s.userId) }));
  const ownerName = owner ? (owner.name ?? `Login ${owner.userId}`) : null;
  const href = (t: ClanTab) => `/staff/clans/${clan.id}${t === 'overview' ? '' : `?tab=${t}`}`;
  const planName = tierNameOf(clan.kind, clan.plan);

  const ctx: Ctx = { actor, detail, now, canWrite, owner: ownerName, candidates, seen, seenLabel, trial, href, last: lastSent[clan.id] ?? null };

  return (
    <div>
      <ClanLink href="/staff/clans" className="mb-3 inline-block text-sm text-text-muted hover:text-gold">
        &larr; All clans
      </ClanLink>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold">{clan.name}</h1>
          <a href={`https://${clan.host}`} target="_blank" rel="noreferrer" className="mt-1 inline-block break-all text-sm text-text-muted hover:text-gold">
            {clan.host}
          </a>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <li className={clan.status === 'active' ? '' : 'text-amber-400'}>{clan.status.charAt(0).toUpperCase() + clan.status.slice(1)}</li>
            <li>{trial ? `${tierNameOf(clan.kind, trial.tier)} trial, pays for ${planName}` : `${planName} plan`}</li>
            {clan.kind === 'creator' ? <li>Creator space</li> : clan.verified ? <li className="text-emerald-400">Verified as {clan.inGameName}</li> : <li className="text-amber-400">In-game name not verified</li>}
            <li>
              {clan.members}
              {clan.memberCap != null ? ` of ${clan.memberCap}` : ''} members
            </li>
          </ul>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {owner && <MessageOwnerButton clanId={clan.id} clanName={clan.name} why={null} last={ctx.last} />}
            <StepIn clanId={clan.id} clanName={clan.name} adminHref={clanPathOf(clan, '/admin')} grant={grant ? { id: grant.id, until: grant.expiresAt } : null} />
            <ChangeOwner clanId={clan.id} clanName={clan.name} owner={ownerName} candidates={candidates} label={owner ? 'Change owner' : 'Appoint an owner'} />
          </div>
        )}
      </header>

      <ScrollStrip as="nav" aria-label="About this clan" className="scroll-quiet mb-5 mt-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-card-border">
        {TABS.map((t) => (
          <ClanLink
            key={t.key}
            href={href(t.key)}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors ${tab === t.key ? 'border-gold font-medium text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'}`}
          >
            {t.label}
            {t.key === 'events' && detail.openErrorCount > 0 && <span className="ml-1.5 rounded-full bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-300">{detail.openErrorCount}</span>}
          </ClanLink>
        ))}
      </ScrollStrip>

      {tab === 'overview' && <Overview {...ctx} />}
      {tab === 'people' && <People {...ctx} sp={sp} />}
      {tab === 'plan' && <Plan {...ctx} />}
      {tab === 'events' && <Events {...ctx} />}
      {tab === 'settings' && <Settings {...ctx} />}
      {tab === 'history' && <History {...ctx} />}
    </div>
  );
}

interface Ctx {
  actor: PlatformActor;
  detail: ClanDetail;
  now: number;
  canWrite: boolean;
  owner: string | null;
  candidates: OwnerCandidate[];
  seen: Map<number, number>;
  seenLabel: (userId: number) => string;
  trial: { tier: string; endsAt: number } | null;
  href: (t: ClanTab) => string;
  last: { at: string; via: 'discord' | 'email' } | null;
}

/* ── Overview ─────────────────────────────────────────────────────────────────────────────────── */

async function Overview({ actor, detail, now, canWrite, owner, candidates, seen, seenLabel, trial, href, last }: Ctx) {
  const { clan, staff } = detail;
  const [{ health, scheduled }, played, pending, notes, own] = await Promise.all([
    oneClanHealth(clan, now),
    playedThisWeek(clan.id, now),
    db.query.clanOwnershipTransfers.findFirst({ where: and(eq(clanOwnershipTransfers.clanId, clan.id), eq(clanOwnershipTransfers.status, 'pending')), columns: { id: true } }),
    listStaffNotes({ clanId: clan.id }),
    // clan-scope: this clan -- its own row, by id.
    db.query.hosts.findFirst({ where: eq(hosts.id, clan.id), columns: { foundVia: true, foundViaNote: true } }),
  ]);
  const billing = billingStatus(clan, now);
  const live = liveness(clan, now);
  const ownerRow = staff.find((s) => s.role === 'owner');
  const away = (userId: number) => daysSince(seen.get(userId) ?? null, now);
  const items = clanAttention({
    status: clan.status,
    creator: clan.kind === 'creator',
    verified: clan.verified,
    inGameName: clan.inGameName,
    ageDays: daysSince(parseStamp(clan.createdAt), now) ?? 0,
    owner: ownerRow ? { name: owner!, awayDays: away(ownerRow.userId) } : null,
    activeAdmins: staff.filter((s) => s.role !== 'owner' && (away(s.userId) ?? OWNER_AWAY_DAYS) < OWNER_AWAY_DAYS).length,
    pendingTransfer: !!pending,
    quietSyncDays: live.quiet ? live.syncDays : null,
    members: clan.members,
    memberCap: clan.memberCap,
    billing: { state: billing.state, label: billing.label },
    trial: trial ? { name: tierNameOf(clan.kind, trial.tier), daysLeft: Math.ceil((trial.endsAt - now) / 86_400_000) } : null,
    openErrors: detail.openErrorCount,
    health,
  });
  const root = hasPlatformRole(actor.role, 'root');
  const foundVia = foundViaLabel(own?.foundVia);
  const ago = (d: number | null) => (d == null ? 'Never' : agoLabel(d));

  const act = (i: AttentionItem) => {
    if (i.action.kind === 'tab')
      return (
        <ClanLink href={href(i.action.tab)} className={BTN}>
          {i.action.label}
        </ClanLink>
      );
    if (!canWrite) return null;
    if (i.action.kind === 'owner') return <ChangeOwner clanId={clan.id} clanName={clan.name} owner={owner} candidates={candidates} label={owner ? 'Change owner' : 'Appoint an owner'} />;
    return <MessageOwnerButton clanId={clan.id} clanName={clan.name} why={i.action.why} last={last} />;
  };

  return (
    <div className="flex flex-col gap-5">
      <section className={`${CARD} ${items.length ? 'border-gold/40' : ''}`}>
        <h2 className="text-lg font-semibold">Needs attention</h2>
        {items.length === 0 ? (
          <p className="mt-1 text-sm text-text-muted">Nothing right now. {health.reason}.</p>
        ) : (
          <ul className="mt-2 divide-y divide-card-border">
            {items.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-72">
                  <p className="font-medium">{i.title}</p>
                  <p className="text-sm text-text-muted">{i.detail}</p>
                </div>
                {act(i)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
        <section className={CARD}>
          <h2 className="text-lg font-semibold">Who runs it</h2>
          {staff.length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">Nobody has a role here.</p>
          ) : (
            <ul className="mt-2 max-h-80 divide-y divide-card-border overflow-y-auto">
              {staff.map((s) => (
                <li key={s.userId} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{s.name ?? `Login ${s.userId}`}</p>
                    <p className="text-xs text-text-muted">{seenLabel(s.userId).replace(/^./, (c) => c.toUpperCase())}</p>
                  </div>
                  <span className={`shrink-0 text-right ${s.role === 'owner' ? 'text-gold-light' : ''}`}>
                    {s.role.charAt(0).toUpperCase() + s.role.slice(1)}
                    {s.canEditTiles && s.role !== 'owner' && s.role !== 'admin' && <span className="block text-xs text-text-muted">Builds boards</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {ownerRow && (
            <p className="mt-2 break-words border-t border-card-border pt-3 text-xs text-text-muted">
              Reach the owner:{' '}
              {clan.ownerDiscordId ? (
                <a href={`https://discord.com/users/${clan.ownerDiscordId}`} target="_blank" rel="noreferrer" className="text-gold hover:underline">
                  {clan.ownerDiscordUsername ? `@${clan.ownerDiscordUsername} on Discord` : 'Discord profile'}
                </a>
              ) : (
                'no Discord'
              )}
              {clan.ownerEmail && `, ${operatorEmail(actor.role, clan.ownerEmail)}`}
            </p>
          )}
          <ClanLink href={href('people')} className={`${BTN} mt-3 w-full`}>
            Manage people
          </ClanLink>
        </section>

        <section className={CARD}>
          <h2 className="text-lg font-semibold">Activity</h2>
          <dl className="mt-2 divide-y divide-card-border text-sm">
            <Row k="Members" v={`${clan.members}${clan.guests ? `, and ${clan.guests} guests` : ''}`} />
            <Row k="Characters that played this week" v={String(played)} />
            <Row k="On the plugin this week" v={String(health.plugin7d)} />
            <Row k="Last roster sync" v={ago(live.syncDays)} />
            <Row k="Running now" v={`${health.running}${scheduled ? `, ${scheduled} to come` : ''}`} />
            <Row k="Boards ever made" v={String(clan.events)} />
            <Row k="Made on Anvil" v={stamp(clan.createdAt)} />
            <Row k="Found Anvil via" v={foundVia ? `${foundVia}${own?.foundViaNote ? `, “${own.foundViaNote}”` : ''}` : 'Not answered'} />
          </dl>
        </section>

        <StaffNotes
          target={{ clanId: clan.id }}
          canWrite={canWrite}
          maxLength={STAFF_NOTE_MAX}
          notes={notes.map((n) => ({ id: n.id, body: n.body, author: n.author, at: n.at, canDelete: canWrite && (root || n.authorUserId === actor.user.userId) }))}
        />
      </div>
    </div>
  );
}

/* ── People ───────────────────────────────────────────────────────────────────────────────────── */

async function People({ actor, detail, now, canWrite, owner, candidates, sp }: Ctx & { sp: Params }) {
  const { clan } = detail;
  await logStaffAccess(actor.user.userId, { kind: 'clan_roster', clanId: clan.id });
  const filter = parseRosterFilter(sp.show);
  const list = await staffClanPeople(clan.id, { q: sp.q, filter, page: Number(sp.page) || 1, now });
  const link = (show: string, page = 1) => {
    const p = new URLSearchParams({ tab: 'people' });
    if (sp.q) p.set('q', sp.q);
    if (show !== 'current') p.set('show', show);
    if (page > 1) p.set('page', String(page));
    return `/staff/clans/${clan.id}?${p}`;
  };
  return (
    <div>
      <UrlFilterBar placeholder="Search a character or person" keep={['tab', 'show']} />
      <div role="group" aria-label="Who to show" className="my-3 flex flex-wrap gap-2">
        {ROSTER_FILTERS.map((f) => (
          <ClanLink
            key={f}
            href={link(f)}
            aria-current={f === filter ? 'true' : undefined}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors ${f === filter ? 'border-gold/60 bg-gold/10 font-semibold text-gold-light' : 'border-card-border text-gray-300 hover:border-gold/40'}`}
          >
            {ROSTER_FILTER_LABEL[f]} <span className="tabular-nums text-text-muted">{list.counts[f]}</span>
          </ClanLink>
        ))}
      </div>
      <ClanPeople key={`${filter}-${sp.q ?? ''}-${list.page}`} clan={{ id: clan.id, name: clan.name, creator: clan.kind === 'creator' }} people={list.rows} now={now} canWrite={canWrite} owner={owner} candidates={candidates} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
        <span>
          {list.total} {list.total === 1 ? 'person' : 'people'}
          {list.pages > 1 ? `, page ${list.page} of ${list.pages}` : ''}. Opening this list is recorded under Staff views in the operator log.
        </span>
        <span className="flex gap-2">
          {list.page > 1 && (
            <ClanLink href={link(filter, list.page - 1)} className={BTN}>
              Previous
            </ClanLink>
          )}
          {list.page < list.pages && (
            <ClanLink href={link(filter, list.page + 1)} className={BTN}>
              Next
            </ClanLink>
          )}
        </span>
      </div>
    </div>
  );
}

/* ── Plan ─────────────────────────────────────────────────────────────────────────────────────── */

async function Plan({ actor, detail, now, canWrite }: Ctx) {
  const { clan } = detail;
  const [row, gift] = await Promise.all([
    // The billing columns the trial facts need, read straight from the row (lib/planTrials).
    findHost(eq(hosts.id, clan.id)),
    db.query.clanBoostState.findFirst({ where: eq(clanBoostState.clanId, clan.id), columns: { giftLevel: true, giftExpiresAt: true } }),
  ]);
  const billing = billingStatus(clan, now);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      {canWrite && (
        <PlanForm
          key={`${clan.plan}-${clan.memberCap}`}
          clanId={clan.id}
          clanName={clan.name}
          plan={clan.plan}
          cap={clan.memberCap}
          plans={planIdsFor(clan.kind).map((id) => ({ id, name: tierNameOf(clan.kind, id), cap: billingTierOf(clan.kind, id).memberCap }))}
          renewing={row ? renewingClanPlan(row) : null}
        />
      )}
      <section className={CARD}>
        <h2 className="text-lg font-semibold">Payment</h2>
        <dl className="mt-2 divide-y divide-card-border text-sm">
          <Row k="State" v={billing.label} tone={billing.attention ? (billing.state === 'lapsed' ? 'text-red-300' : 'text-amber-300') : ''} />
          <Row k="Billing contact" v={operatorEmail(actor.role, clan.contactEmail) ?? 'None'} />
          <Row k="Gumroad trial ends" v={stamp(clan.trialEndsAt)} />
          <Row k={clan.cancelAtPeriodEnd ? 'Access ends' : 'Renews'} v={stamp(clan.currentPeriodEnd)} />
        </dl>
        {billing.state === 'comped' && <p className="mt-2 text-sm text-text-muted">On a paid plan with no Gumroad subscription behind it: given, or moved over by hand. Never chase this one for payment.</p>}
      </section>
      <section className={CARD}>
        <h2 className="mb-3 text-lg font-semibold">Trials and other memberships</h2>
        <ClanTrialFacts clan={row ?? { id: clan.id, kind: 'clan', plan: 'free', inGameName: null, trialEndsAt: null, gumroadSubscriptionId: null, gumroadRef: null }} canGrant={hasPlatformRole(actor.role, 'root')} />
      </section>
      {canWrite && <ClanBoostGift clanId={clan.id} level={gift?.giftLevel ?? null} expiresAt={gift?.giftExpiresAt ?? null} />}
    </div>
  );
}

/* ── Events and errors ────────────────────────────────────────────────────────────────────────── */

function Events({ detail, canWrite }: Ctx) {
  const { clan, recentEvents, openErrors, openErrorCount } = detail;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <section className={CARD}>
        <h2 className="text-lg font-semibold">Latest events</h2>
        {recentEvents.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">This clan has never run a board or a competition.</p>
        ) : (
          <ul className="mt-2 divide-y divide-card-border">
            {recentEvents.map((e) => (
              <li key={`${e.kind}-${e.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="break-words font-medium">{e.name}</p>
                  <p className="text-xs text-text-muted">
                    {e.kind === 'weekly' ? 'Competition' : 'Board'}, {e.startDate ? `from ${stamp(e.startDate)}${e.endDate ? ` to ${stamp(e.endDate)}` : ''}` : 'no date yet'}
                  </p>
                </div>
                {e.kind === 'board' && (
                  <ClanLink href={`/staff/boards/${e.id}`} className={BTN}>
                    Open board
                  </ClanLink>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={CARD}>
        <h2 className="text-lg font-semibold">Open errors</h2>
        {openErrors.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">Nothing is failing for {clan.name}.</p>
        ) : (
          <ul className="mt-2 divide-y divide-card-border">
            {openErrors.map((e) => (
              <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="break-words text-sm font-medium">{e.name}</p>
                  <p className="break-words font-mono text-xs text-text-muted">{scrubErrorText(e.message)}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    {e.count === 1 ? 'Once' : `${e.count.toLocaleString('en-GB')} times`}, last on {stamp(e.lastSeenAt)}
                    {e.path ? `, at ${e.path}` : ''}
                  </p>
                </div>
                {canWrite && <ResolveButton id={e.id} />}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-text-muted">
          {openErrorCount > openErrors.length && `The newest ${openErrors.length} of ${openErrorCount}. `}
          <ClanLink href="/staff/errors" className="text-gold hover:underline">
            Every clan’s errors
          </ClanLink>
        </p>
      </section>
    </div>
  );
}

/* ── Settings ─────────────────────────────────────────────────────────────────────────────────── */

async function Settings({ actor, detail, canWrite }: Ctx) {
  const { clan } = detail;
  const row = await findHost(eq(hosts.id, clan.id));
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      {canWrite && (
        <ClanEditor
          key={`${clan.name}-${clan.slug}`}
          clan={{ id: clan.id, name: clan.name, slug: clan.slug, kind: clan.kind, events: clan.events, members: clan.members + clan.guests, renewing: row ? renewingClanPlan(row) : null }}
          canDelete={hasPlatformRole(actor.role, CAN_DELETE_CLAN)}
        />
      )}
      <div className="flex flex-col gap-5">
        {clan.kind !== 'creator' && <InGameName clanId={clan.id} name={clan.inGameName} verified={clan.verified} canWrite={canWrite} />}
        {canWrite && (
          <>
            <ClanStatus clanId={clan.id} clanName={clan.name} status={clan.status} />
            <section className={CARD}>
              <h2 className="mb-2 text-lg font-semibold">Public visibility</h2>
              <PlatformHiddenToggle clanId={clan.id} hidden={!!row?.platformHidden} />
            </section>
          </>
        )}
        <section className={CARD}>
          <h2 className="mb-2 text-lg font-semibold">Ownership handovers</h2>
          <OwnershipTransfersClient canWrite={canWrite} clanId={clan.id} />
        </section>
      </div>
    </div>
  );
}

/* ── History ──────────────────────────────────────────────────────────────────────────────────── */

async function History({ detail }: Ctx) {
  const actions = await platformActions(100, { clanId: detail.clan.id, clanHistory: true });
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">What Anvil staff did here</h2>
      {actions.length === 0 ? (
        <p className="mt-2 text-sm text-text-muted">Nothing yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-card-border">
          {actions.map((a) => {
            const more = describeAction(a);
            return (
              <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                <div className="min-w-0 flex-1 basis-72">
                  <p className="font-medium">{ACTION_WHAT[a.eventType] ?? a.eventType}</p>
                  {more && <p className="whitespace-pre-wrap break-words text-text-muted">{more}</p>}
                </div>
                <span className="text-xs text-text-muted">
                  {a.actor ?? (a.hadActor ? 'A deleted login' : 'Anvil, by itself')}, {a.at.replace('T', ' ').slice(0, 16)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-sm text-text-muted">
        <ClanLink href="/staff/audit?view=access" className="text-gold hover:underline">
          Which staff looked at a roster or a person
        </ClanLink>
      </p>
    </section>
  );
}

/* ── Small pieces ─────────────────────────────────────────────────────────────────────────────── */

/** Date only. These columns hold two timestamp shapes and only the first ten characters agree. */
function stamp(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : 'None';
}

function Row({ k, v, tone = '' }: { k: string; v: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-text-muted">{k}</dt>
      <dd className={`min-w-0 break-words text-right ${tone}`}>{v}</dd>
    </div>
  );
}

/** Read once per request, outside render's purity rule. */
function nowMs(): number {
  return Date.now();
}
