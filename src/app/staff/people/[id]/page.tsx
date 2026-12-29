import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import ScrollStrip from '@/components/ScrollStrip';
import { CLAN_REPORT_KIND_LABEL } from '@/lib/characterReportStatus';
import { hasPlatformRole } from '@/lib/clanRoles';
import { parseStamp } from '@/lib/dbTime';
import { possibleDuplicates } from '@/lib/duplicatePeople';
import { requirePlatformPage } from '@/lib/platformAccess';
import { ACTION_WHAT, describeAction } from '@/lib/platformActionText';
import { personDetail, type PersonHit, type PersonSupporter } from '@/lib/platformView';
import { agoLabel, daysSince } from '@/lib/rosterActivity';
import { idParam } from '@/lib/routeIds';
import { logStaffAccess, staffAccessRows } from '@/lib/staffAccess';
import { personMessageDraft } from '@/lib/staffMessageText';
import { listStaffNotes, STAFF_NOTE_MAX } from '@/lib/staffNotes';
import { staffPersonExtras, type StaffPersonExtras } from '@/lib/staffPersonView';
import { operatorEmail } from '@/lib/staffSight';
import { MessageButton } from '../../_components/MessageOwnerButton';
import StaffNotes from '../../_components/StaffNotes';
import { BTN, CARD } from '../../_components/ui';
import MergeButton from '../MergeButton';
import SupporterGift from '../SupporterGift';
import { BanButton, CharacterActions, CheckNameButton, ClanRole, CloseReport, PlatformAccess, SignOutButton } from './PersonControls';

export const dynamic = 'force-dynamic';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'activity', label: 'Activity' },
  { key: 'reports', label: 'Reports and bans' },
  { key: 'history', label: 'History' },
] as const;
type Tab = (typeof TABS)[number]['key'];

/**
 * One person, and everything Anvil staff can do about them, on one page: their characters, every clan
 * with their role, how they sign in, what they played, reports and bans, and what staff did.
 *
 * Opening it is logged (lib/staffAccess). Root also sees who on the staff has looked. Each change goes
 * through a route that checks the platform role again: a hidden button is a courtesy, not the guard.
 */
export default async function StaffPersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePlatformPage('support');
  if (!actor) notFound();
  const playerId = idParam((await params).id);
  const person = await personDetail(playerId);
  if (!person) notFound();
  await logStaffAccess(actor.user.userId, { kind: 'person', playerId });

  const wanted = (await searchParams).tab;
  const tab: Tab = TABS.find((t) => t.key === wanted)?.key ?? 'overview';
  const now = nowMs();
  const x = await staffPersonExtras(playerId, person.userId);
  const canWrite = hasPlatformRole(actor.role, 'staff');
  const self = playerId === actor.user.playerId;
  const name = person.displayName ?? x.characters[0]?.rsn ?? `Person #${playerId}`;
  const holds = person.supporter?.find((s) => s.inForce) ?? null;
  const times = [...x.characters.map((c) => c.lastPlayed), ...x.logins.map((l) => parseStamp(l.lastLoginAt))].filter((v): v is number => v != null);
  const seen = daysSince(times.length ? Math.max(...times) : null, now);
  const open = x.reportsAbout.filter((r) => r.status === 'open' || r.status === 'applied');
  const clans = person.clans.filter((c) => c.grant || c.seats.some((s) => !s.left)).length;
  const href = (t: Tab) => `/staff/people/${playerId}${t === 'overview' ? '' : `?tab=${t}`}`;
  const ctx: Ctx = { person, x, name, now, canWrite, self, isRoot: hasPlatformRole(actor.role, 'root'), role: actor.role, viewer: { userId: actor.user.userId, playerId: actor.user.playerId }, open, holds, href };

  return (
    <div>
      <ClanLink href="/staff/people" className="mb-3 inline-block text-sm text-text-muted hover:text-gold">
        &larr; All people
      </ClanLink>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold">{name}</h1>
          <p className="mt-1 break-words text-sm text-text-muted">{x.logins.length ? `Discord: ${x.logins.map((l) => l.discordUsername ?? l.name ?? `login #${l.id}`).join(', ')}` : 'Has never signed in'}</p>
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {person.banned && <li className="text-red-300">Banned from Anvil</li>}
            {person.platformRole !== 'none' && <li className="text-gold-light">Anvil {person.platformRole}</li>}
            <li>{plural(x.characters.length, 'character')}</li>
            <li>{plural(clans, 'clan')}</li>
            {holds && <li>{cap(holds.tier)}</li>}
            <li>{seen == null ? 'Never seen' : `Last seen ${agoLabel(seen)}`}</li>
            <li className="text-text-muted">Person #{playerId}</li>
          </ul>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {x.logins.length > 0 && <MessageButton url={`/api/staff/people/${playerId}/message`} to={name} draft={personMessageDraft(name)} label="Message" />}
            {!self && <MergeButton source={playerId} viewerPlayerId={actor.user.playerId} label="Merge into someone" goTo />}
            {!self && <BanButton playerId={playerId} name={name} banned={person.banned} />}
          </div>
        )}
      </header>

      <ScrollStrip as="nav" aria-label="About this person" className="scroll-quiet mb-5 mt-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-card-border">
        {TABS.map((t) => (
          <ClanLink
            key={t.key}
            href={href(t.key)}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`-mb-px flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors ${tab === t.key ? 'border-gold font-medium text-gold-light' : 'border-transparent text-text-muted hover:text-foreground'}`}
          >
            {t.label}
            {t.key === 'reports' && open.length > 0 && <span className="ml-1.5 rounded-full bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-300">{open.length}</span>}
          </ClanLink>
        ))}
      </ScrollStrip>

      {tab === 'overview' && <Overview {...ctx} />}
      {tab === 'activity' && <Activity {...ctx} />}
      {tab === 'reports' && <Reports {...ctx} />}
      {tab === 'history' && <History {...ctx} />}
      <p className="mt-5 text-sm text-text-muted">Opening this page is recorded under Staff views in the operator log.</p>
    </div>
  );
}

interface Ctx {
  person: PersonHit;
  x: StaffPersonExtras;
  name: string;
  now: number;
  canWrite: boolean;
  self: boolean;
  isRoot: boolean;
  role: Parameters<typeof operatorEmail>[0];
  viewer: { userId: number; playerId: number | null };
  open: StaffPersonExtras['reportsAbout'];
  holds: PersonSupporter | null;
  href: (t: Tab) => string;
}

/* ── Overview ─────────────────────────────────────────────────────────────────────────────────── */

async function Overview({ person, x, name, now, canWrite, self, isRoot, role, viewer, open, holds, href }: Ctx) {
  const { playerId } = person;
  const [maybe, notes] = await Promise.all([possibleDuplicates().then((m) => m.get(playerId) ?? null), listStaffNotes({ playerId })]);
  const ago = (at: number | null) => {
    const d = daysSince(at, now);
    return d == null ? 'not seen playing' : `played ${agoLabel(d)}`;
  };
  const checked = x.logins[0] ? daysSince(parseStamp(x.logins[0].checkedAt), now) : null;
  const signedIn = x.logins.map((l) => parseStamp(l.lastLoginAt)).filter((v): v is number => v != null);
  const lastIn = daysSince(signedIn.length ? Math.max(...signedIn) : null, now);

  return (
    <div className="flex flex-col gap-5">
      {(person.banned || open.length > 0 || maybe) && (
        <section className={`${CARD} border-gold/40`}>
          <h2 className="text-lg font-semibold">Needs attention</h2>
          <ul className="mt-2 divide-y divide-card-border">
            {person.banned && <Need title="Banned from Anvil" detail={person.bannedReason ?? 'No reason was written down.'} />}
            {open.length > 0 && (
              <Need title={open.length === 1 ? `Someone reported ${open[0].rsn}` : `${open.length} open reports about their characters`} detail={`${kind(open[0].kind)}, ${open[0].createdAt.slice(0, 10)}${open[0].clanName ? `, from ${open[0].clanName}` : ''}`}>
                <ClanLink href={href('reports')} className={BTN}>
                  {open.length === 1 ? 'Open report' : 'Open reports'}
                </ClanLink>
              </Need>
            )}
            {maybe && (
              <Need title={`May be the same person as ${maybe.label}`} detail={maybe.why}>
                <span className="flex flex-wrap gap-2">
                  <ClanLink href={`/staff/people/${maybe.playerId}`} className={BTN}>
                    Open {maybe.label}
                  </ClanLink>
                  {canWrite && !self && <MergeButton source={playerId} target={maybe.playerId} viewerPlayerId={viewer.playerId} label="Compare and merge" goTo />}
                </span>
              </Need>
            )}
          </ul>
        </section>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className={CARD}>
          <h2 className="text-lg font-semibold">Characters</h2>
          {x.characters.length === 0 && <p className="mt-2 text-sm text-text-muted">None.</p>}
          <ul className="mt-1 divide-y divide-card-border">
            {x.characters.map((c) => (
              <li key={c.id} className="py-3">
                <p className="font-medium">{c.rsn}</p>
                <p className="text-sm text-text-muted">
                  {[c.verified ? 'Verified' : c.claimed ? 'Not verified' : 'Nobody has claimed it', c.status !== 'active' ? c.status : null, ago(c.lastPlayed)].filter(Boolean).join(', ')}
                  {c.past.length > 0 && <span className="block">Was {c.past.join(', ')}</span>}
                </p>
                {canWrite && <CharacterActions id={c.id} rsn={c.rsn} ownerName={name} ownerId={playerId} claimed={c.claimed} />}
                {canWrite && (
                  <ClanLink href={`/goals?for=${encodeURIComponent(c.rsn)}`} className="mt-2 inline-block text-sm text-gold hover:underline">
                    Make a goal board
                  </ClanLink>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className={CARD}>
          <h2 className="text-lg font-semibold">Clans</h2>
          {person.clans.length === 0 && <p className="mt-2 text-sm text-text-muted">In no clan.</p>}
          <ul className="mt-1 divide-y divide-card-border">
            {person.clans.map((c) => {
              const here = x.roles.find((r) => r.clanId === c.clanId);
              const userId = here?.userId ?? person.userId;
              const current = !!here || c.seats.some((s) => !s.left);
              return (
                <li key={c.clanId} className={`py-3 ${current ? '' : 'opacity-60'}`}>
                  <ClanLink href={`/staff/clans/${c.clanId}`} className="font-medium text-gold hover:underline">
                    {c.clanName}
                  </ClanLink>
                  <p className="text-sm text-text-muted">{c.seats.length ? c.seats.map((s) => `${s.rsn}: ${s.left ? 'left' : s.kind}${s.rank ? `, ${s.rank}` : ''}`).join('. ') : 'No character on its roster'}</p>
                  {canWrite && !self && current && userId != null ? (
                    <ClanRole clanId={c.clanId} clanName={c.clanName} userId={userId} role={here?.role ?? 'member'} name={name} />
                  ) : (
                    here && here.role !== 'member' && <p className="mt-1 text-sm">{cap(here.role)}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section className={CARD}>
          <h2 className="text-lg font-semibold">Sign-in and Supporter</h2>
          {x.logins.length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">They have never signed in to Anvil. A roster sync added them.</p>
          ) : (
            <ul className="mt-1 divide-y divide-card-border">
              <Need title="Name from Discord" detail={`${x.logins.map((l) => l.name ?? 'not known').join(', ')}, ${checked == null ? 'not checked yet' : `checked ${agoLabel(checked)}`}`}>
                {canWrite && <CheckNameButton playerId={playerId} />}
              </Need>
              <Need title="Website" detail={lastIn == null ? 'No sign-in on record' : `Last signed in ${agoLabel(lastIn)}`}>
                {canWrite && <SignOutButton playerId={playerId} name={name} />}
              </Need>
              <li className="py-3 text-sm text-text-muted">
                {x.logins.map((l) => (
                  <p key={l.id} className="break-words">
                    Login #{l.id}
                    {l.discordId && (
                      <>
                        ,{' '}
                        <a href={`https://discord.com/users/${l.discordId}`} target="_blank" rel="noreferrer" className="text-gold hover:underline">
                          Discord profile
                        </a>
                      </>
                    )}
                    {l.email && `, ${operatorEmail(role, l.email)}`}
                  </p>
                ))}
              </li>
            </ul>
          )}
          <div className="border-t border-card-border pt-3">
            <p className="font-medium">Supporter</p>
            {!person.supporter?.length ? (
              <p className="text-sm text-text-muted">Never been one.</p>
            ) : (
              <ul className="text-sm text-text-muted">
                {person.supporter.map((s, i) => (
                  <li key={i} className={s === holds ? 'text-foreground' : ''}>
                    {supporterLine(s)}
                  </li>
                ))}
              </ul>
            )}
            {isRoot && x.logins.length > 0 && (
              <div className="mt-3">
                <SupporterGift playerId={playerId} />
              </div>
            )}
          </div>
        </section>

        <div className="flex flex-col gap-5">
          <StaffNotes
            target={{ playerId }}
            canWrite={canWrite}
            maxLength={STAFF_NOTE_MAX}
            notes={notes.map((n) => ({ id: n.id, body: n.body, author: n.author, at: n.at, canDelete: canWrite && (isRoot || n.authorUserId === viewer.userId) }))}
          />
          {isRoot && x.logins.length > 0 && (
            <section className={CARD}>
              <h2 className="mb-2 text-lg font-semibold">Access to Anvil itself</h2>
              <PlatformAccess playerId={playerId} name={name} role={person.platformRole} guideEditor={person.platformGuideEditor} self={self} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Activity ─────────────────────────────────────────────────────────────────────────────────── */

function Activity({ x }: Ctx) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <section className={CARD}>
        <h2 className="text-lg font-semibold">Boards and competitions</h2>
        <Rows
          none="Never entered one."
          rows={x.events.map((e) => ({
            key: `${e.kind}${e.id}`,
            main: <ClanLink href={e.href} className="text-gold hover:underline">{e.name}</ClanLink>,
            under: [e.kind === 'weekly' ? 'Competition' : 'Board', e.clanName, e.rsn].filter(Boolean).join(', '),
            side: e.at ? e.at.slice(0, 10) : 'No date',
          }))}
        />
      </section>
      <section className={CARD}>
        <h2 className="text-lg font-semibold">Clips</h2>
        {x.clips.total > 0 && (
          <p className="mt-1 text-sm text-text-muted">
            {x.clips.total} in all:{' '}
            {Object.entries(x.clips.byStatus)
              .map(([k, n]) => `${n} ${k}`)
              .join(', ')}
          </p>
        )}
        <Rows none="No clips." rows={x.clips.latest.map((c) => ({ key: String(c.id), main: `Clip #${c.id}`, under: [c.clanName, c.removed ? 'removed' : c.status].filter(Boolean).join(', '), side: c.at.toISOString().slice(0, 10) }))} />
      </section>
    </div>
  );
}

/* ── Reports and bans ─────────────────────────────────────────────────────────────────────────── */

function Reports({ person, x, canWrite }: Ctx) {
  const state = (s: string) => (s === 'applied' ? 'Applied, waiting for review' : cap(s));
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <section className={CARD}>
        <h2 className="text-lg font-semibold">Reports about their characters</h2>
        <Rows
          none="None."
          rows={x.reportsAbout.map((r) => ({
            key: String(r.id),
            main: `${r.rsn}: ${kind(r.kind)}`,
            under: `${state(r.status)}, ${r.createdAt.slice(0, 10)}${r.clanName ? `, from ${r.clanName}` : ''}`,
            side: canWrite && r.status === 'open' ? <CloseReport id={r.id} /> : null,
          }))}
        />
        <p className="mt-3 text-sm text-text-muted">
          <ClanLink href="/staff/reports" className="text-gold hover:underline">
            The reports inbox
          </ClanLink>{' '}
          has the whole text, and approves or reverts what a clan already applied.
        </p>
      </section>
      <div className="flex flex-col gap-5">
        <section className={CARD}>
          <h2 className="text-lg font-semibold">Bans</h2>
          {person.banned && <p className="mt-2 text-sm text-red-300">Banned from all of Anvil{person.bannedReason ? `: ${person.bannedReason}` : '.'}</p>}
          <Rows
            none="Never banned from a clan."
            rows={x.bans.map((b, i) => ({
              key: String(i),
              main: (
                <ClanLink href={`/staff/clans/${b.clanId}?tab=people&show=banned`} className="text-gold hover:underline">
                  {b.clanName}
                </ClanLink>
              ),
              under: `${b.reason ?? 'No reason given'}${b.by ? `. By ${b.by}` : ''}`,
              side: b.liftedAt ? `${b.bannedAt.slice(0, 10)}, lifted ${b.liftedAt.slice(0, 10)}` : `Since ${b.bannedAt.slice(0, 10)}`,
            }))}
          />
        </section>
        <section className={CARD}>
          <h2 className="text-lg font-semibold">Reports they filed</h2>
          <Rows none="None." rows={x.reportsFiled.map((r) => ({ key: String(r.id), main: `${r.rsn}: ${kind(r.kind)}`, under: state(r.status), side: r.createdAt.slice(0, 10) }))} />
        </section>
      </div>
    </div>
  );
}

/* ── History ──────────────────────────────────────────────────────────────────────────────────── */

async function History({ person, x, isRoot }: Ctx) {
  const viewers = isRoot ? await staffAccessRows(50, { playerId: person.playerId }) : [];
  return (
    <div className="flex flex-col gap-5">
      <section className={CARD}>
        <h2 className="text-lg font-semibold">What Anvil staff did</h2>
        <Rows none="Nothing on record." rows={x.actions.map((a) => ({ key: String(a.id), main: ACTION_WHAT[a.eventType] ?? a.eventType, under: describeAction(a) ?? '', side: `${a.actor ?? 'Anvil, by itself'}, ${a.at.replace('T', ' ').slice(0, 16)}` }))} />
      </section>
      {isRoot && (
        <section className={CARD}>
          <h2 className="text-lg font-semibold">Staff who looked at this person</h2>
          <Rows none="Nobody yet." rows={viewers.map((v) => ({ key: String(v.id), main: v.actor ?? 'A deleted login', under: '', side: v.at.toISOString().replace('T', ' ').slice(0, 16) }))} />
        </section>
      )}
      <p className="text-sm text-text-muted">First on Anvil {x.firstSeen?.slice(0, 10) ?? 'at an unknown date'}.</p>
    </div>
  );
}

/* ── Small pieces ─────────────────────────────────────────────────────────────────────────────── */

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const kind = (k: string) => CLAN_REPORT_KIND_LABEL[k] ?? k;

function supporterLine(s: PersonSupporter): string {
  const how = s.how === 'paid' ? `paid${s.recurrence ? ` ${s.recurrence}` : ''}` : s.how === 'gift' ? 'a gift someone bought' : s.how === 'staff' ? 'staff gift' : 'invite time';
  const end = s.inForce ? (s.endsAt ? `${s.how === 'paid' && s.status === 'active' ? 'renews' : 'ends'} ${s.endsAt.slice(0, 10)}` : 'no end date') : `${s.status === 'refunded' ? 'refunded' : 'ended'} ${(s.endedAt ?? s.endsAt ?? '').slice(0, 10)}`.trim();
  return `${cap(s.tier)}, ${how}, since ${s.startedAt.slice(0, 10)}, ${end}`;
}

function Need({ title, detail, children }: { title: string; detail: string; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 basis-52">
        <p className="font-medium">{title}</p>
        <p className="break-words text-sm text-text-muted">{detail}</p>
      </div>
      {children}
    </li>
  );
}

function Rows({ rows, none }: { rows: { key: string; main: React.ReactNode; under: string; side: React.ReactNode }[]; none: string }) {
  if (!rows.length) return <p className="mt-2 text-sm text-text-muted">{none}</p>;
  return (
    <ul className="mt-1 max-h-[36rem] divide-y divide-card-border overflow-y-auto">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
          <div className="min-w-0 flex-1 basis-52">
            <p className="break-words font-medium">{r.main}</p>
            {r.under && <p className="whitespace-pre-wrap break-words text-text-muted">{r.under}</p>}
          </div>
          <span className="text-xs text-text-muted">{r.side}</span>
        </li>
      ))}
    </ul>
  );
}

/** Read once per request, outside render's purity rule. */
function nowMs(): number {
  return Date.now();
}
