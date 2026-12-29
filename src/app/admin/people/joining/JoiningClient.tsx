'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';

import { CheckboxBox } from '@/components/Checkbox';
import { useDialog } from '@/components/Confirm';
import type { ClanReportView } from '@/lib/characterReports';
import { CLAN_REPORT_KIND_LABEL } from '@/lib/characterReportStatus';
import { clanFetch } from '@/lib/clanFetch';
import type { TrialView } from '@/lib/clanTrialsDb';
import type { JoiningRules } from '@/lib/joiningRules';
import type { JoinGroup, JoinRow } from '@/lib/joiningRows';

import AnvilReportStatus from '../AnvilReportStatus';
import { Grading } from '../trials/TrialParts';
import { guestResult, type Send } from './answers';
import JoiningDetail, { GOLD_BTN, PLAIN_BTN, RED_BTN } from './JoiningDetail';
import JoiningRulesForm from './JoiningRulesForm';
import { ago } from './when';

const GROUPS: { id: JoinGroup | 'all'; label: string }[] = [
  { id: 'all', label: 'Everyone' },
  { id: 'join', label: 'Asked' },
  { id: 'trial', label: 'On trial' },
  { id: 'in', label: 'Get them in' },
  { id: 'link', label: 'New characters' },
  { id: 'left', label: 'Left in game' },
  { id: 'guest', label: 'Guests' },
];

type View = 'waiting' | 'rules' | 'sent';

/** Where an address with a hash lands: every old tab, setting and Discord link that points here has one. */
function fromHash(hash: string, isAdmin: boolean): { view: View; group: JoinGroup | 'all' } {
  const h = hash.replace('#', '');
  if (h === 'sent') return { view: 'sent', group: 'all' };
  if (isAdmin && (h === 'rules' || h === 'guests' || h.startsWith('access-'))) return { view: 'rules', group: 'all' };
  const group = ({ recruits: 'join', trials: 'trial', claims: 'link', review: 'link', left: 'left', requests: 'guest', in: 'in' } as Record<string, JoinGroup>)[h];
  return { view: 'waiting', group: group ?? 'all' };
}

const onHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
const WIDE = '(min-width: 1024px)';
const onWide = (cb: () => void) => {
  const m = window.matchMedia(WIDE);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};

export default function JoiningClient({
  rows,
  decided,
  sent,
  isAdmin,
  isModerator,
  meUserId,
  rules,
  sheet,
  hasInvite,
  now,
}: {
  rows: JoinRow[];
  decided: { trial: TrialView; retryOk: boolean }[];
  sent: ClanReportView[];
  isAdmin: boolean;
  isModerator: boolean;
  meUserId: number | null;
  rules: JoiningRules;
  sheet: { on: boolean; raids: string[] };
  hasInvite: boolean;
  now: number;
}) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const [refreshing, startRefresh] = useTransition();
  const [busy, setBusy] = useState(false);
  const hash = useSyncExternalStore(onHash, () => window.location.hash, () => '');
  const wide = useSyncExternalStore(onWide, () => window.matchMedia(WIDE).matches, () => true);
  // What was clicked, until the address says something newer.
  const [picked, setPicked] = useState<{ hash: string; view: View; group: JoinGroup | 'all' } | null>(null);
  const at = picked && picked.hash === hash ? picked : fromHash(hash, isAdmin);
  const go = (view: View, group: JoinGroup | 'all' = 'all') => setPicked({ hash, view, group });
  const [sel, setSel] = useState<{ key: string; accountId: number | null } | null>(null);
  const [ticked, setTicked] = useState<Set<number>>(new Set());

  const counts = (g: JoinGroup | 'all') => (g === 'all' ? rows.length : rows.filter((r) => r.group === g).length);
  // The last person of a kind was just dealt with: back to everyone rather than an empty chip.
  const group = at.group !== 'all' && counts(at.group) === 0 && !(at.group === 'trial' && decided.length) ? 'all' : at.group;
  const shown = rows.filter((r) => group === 'all' || r.group === group);
  const accountOf = (r: JoinRow) => ('accountId' in r ? r.accountId : null);
  // The same person moves on (asked, trial, get them in): stay on them. On a phone nothing is open until tapped.
  const open =
    (sel && (shown.find((r) => r.key === sel.key) ?? (sel.accountId != null ? rows.find((r) => accountOf(r) === sel.accountId) : undefined))) ?? (wide ? (shown[0] ?? null) : null);

  /** Every button here: send it, say what happened, and take the list again from the server. */
  async function send(url: string, body: unknown, done: string | ((d: Record<string, unknown>) => string)): Promise<boolean> {
    setBusy(true);
    try {
      const res = await clanFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
      if (!res.ok) throw new Error(typeof d.error === 'string' ? d.error : 'That did not work.');
      notify(typeof done === 'string' ? done : done(d));
      startRefresh(() => router.refresh());
      return true;
    } catch (e) {
      notify((e as Error).message, 'error');
      startRefresh(() => router.refresh());
      return false;
    } finally {
      setBusy(false);
    }
  }

  const guests = rows.filter((r) => r.kind === 'guest');
  async function answerGuests(decision: 'approve' | 'reject') {
    const ids = guests.filter((g) => ticked.size === 0 || ticked.has(g.guest.id)).map((g) => g.guest.id);
    if (decision === 'reject') {
      const names = guests.filter((g) => ids.includes(g.guest.id)).map((g) => g.name);
      const ok = await confirm({
        title: `Decline ${ids.length} ${ids.length === 1 ? 'request' : 'requests'}?`,
        body: `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''} will be told no. They can ask again later.`,
        confirmLabel: 'Decline',
        cancelLabel: 'Keep waiting',
        tone: 'danger',
      });
      if (!ok) return;
    }
    await send('/api/admin/clan/requests', { ids, decision }, (d) => guestResult(d, decision));
    setTicked(new Set());
  }

  const working = busy || refreshing;
  const detail = open && (
    <JoiningDetail
      key={open.key}
      row={open}
      now={now}
      busy={working}
      meUserId={meUserId}
      trialsOn={sheet.on}
      rules={rules}
      hasInvite={hasInvite}
      send={send}
      reload={() => startRefresh(() => router.refresh())}
    />
  );
  const waitingOnUs = rows.filter((r) => !r.theirs).length;
  const seg = (view: View, label: string) => (
    <button
      type="button"
      aria-pressed={at.view === view}
      onClick={() => go(view)}
      className={`min-h-10 rounded-lg px-3.5 text-[14px] font-semibold transition-colors ${at.view === view ? 'bg-gold text-brown-dark' : 'text-text-muted hover:text-foreground'}`}
    >
      {label}
    </button>
  );

  return (
    <div data-testid="joining">
      <div className="mb-5 inline-flex flex-wrap gap-1 rounded-xl border border-card-border bg-card-bg p-1">
        {seg('waiting', waitingOnUs ? `Waiting ${waitingOnUs}` : 'Waiting')}
        {isAdmin && seg('rules', 'Rules')}
        {seg('sent', 'Sent to Anvil')}
      </div>

      {at.view === 'rules' && isAdmin && <JoiningRulesForm initial={rules} sheet={sheet} hasInvite={hasInvite} onSaved={() => startRefresh(() => router.refresh())} />}

      {at.view === 'sent' && <Sent reports={sent} />}

      {at.view === 'waiting' && (
        <>
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show">
            {GROUPS.filter((g) => g.id === 'all' || counts(g.id) > 0 || (g.id === 'trial' && decided.length > 0)).map((g) => (
              <button
                key={g.id}
                type="button"
                aria-pressed={group === g.id}
                onClick={() => {
                  go('waiting', g.id);
                  setSel(null);
                  setTicked(new Set());
                }}
                className={`min-h-9 rounded-full border px-3.5 text-[13.5px] font-medium transition-colors ${group === g.id ? 'border-gold text-gold' : 'border-card-border text-text-muted hover:border-gold/40 hover:text-foreground'}`}
              >
                {g.label} {counts(g.id)}
              </button>
            ))}
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(280px,5fr)_minmax(0,8fr)]">
            <div className="min-w-0 overflow-hidden rounded-xl border border-card-border bg-card-bg">
              {group === 'guest' && guests.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-border bg-brown-light/40 px-4 py-2.5">
                  <span className="text-[13.5px]">{ticked.size ? `${ticked.size} ticked` : `${guests.length} want to be guests`}</span>
                  <span className="flex gap-2">
                    <button type="button" disabled={working} onClick={() => answerGuests('approve')} className={GOLD_BTN}>
                      Approve {ticked.size || 'all'}
                    </button>
                    <button type="button" disabled={working} onClick={() => answerGuests('reject')} className={RED_BTN}>
                      Decline {ticked.size || 'all'}
                    </button>
                  </span>
                </div>
              )}
              {shown.length === 0 && (
                <p className="px-4 py-7 text-[14px] text-text-muted">{group === 'trial' ? 'Nobody is on trial right now.' : 'Nobody is waiting. New people show up here by themselves.'}</p>
              )}
              <ul>
                {shown.map((r) => {
                  const on = open?.key === r.key;
                  return (
                    <li key={r.key} className="border-b border-card-border/70 last:border-b-0" data-testid="joining-row" data-kind={r.kind}>
                      <div className={`flex items-center ${on ? 'bg-gold/10' : 'hover:bg-brown-light/40'}`}>
                        {group === 'guest' && r.kind === 'guest' && (
                          <CheckboxBox
                            checked={ticked.has(r.guest.id)}
                            onChange={() =>
                              setTicked((v) => {
                                const next = new Set(v);
                                if (!next.delete(r.guest.id)) next.add(r.guest.id);
                                return next;
                              })
                            }
                            aria-label={`Tick ${r.name}`}
                            className="ml-4 h-4 w-4 shrink-0"
                          />
                        )}
                        <button
                          type="button"
                          aria-expanded={on}
                          onClick={() => setSel(on && !wide ? null : { key: r.key, accountId: accountOf(r) })}
                          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                        >
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-[14.5px] font-semibold ${r.theirs ? 'text-foreground/75' : ''}`}>{r.name}</span>
                            <span className="block truncate text-[13.5px] text-text-muted">{r.line}</span>
                          </span>
                          {'note' in r && r.note?.takenBy && (
                            <span className="hidden shrink-0 text-[12px] text-text-dim sm:block">{r.note.takenByUserId === meUserId ? 'You' : r.note.takenBy}</span>
                          )}
                          <span className="shrink-0 text-[12.5px] text-text-muted">{ago(r.at, now)}</span>
                        </button>
                      </div>
                      {on && !wide && <div className="border-t border-card-border/70 bg-background/40 px-4 py-4">{detail}</div>}
                    </li>
                  );
                })}
              </ul>
            </div>
            {wide && detail && (
              <section aria-label="Details" className="sticky top-4 min-w-0 rounded-xl border border-card-border bg-card-bg p-6">
                {detail}
              </section>
            )}
          </div>
          {group === 'trial' && isModerator && decided.length > 0 && <Decided list={decided} rules={rules} now={now} busy={working} send={send} />}
        </>
      )}
    </div>
  );
}

/** What became of the last trials, for "how did we grade them" and letting someone try again. */
function Decided({ list, rules, now, busy, send }: { list: { trial: TrialView; retryOk: boolean }[]; rules: JoiningRules; now: number; busy: boolean; send: Send }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="mt-8">
      <h2 className="mb-2.5 text-[16px] font-semibold">Decided lately</h2>
      <ul className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
        {list.map(({ trial: t, retryOk }) => (
          <li key={t.id} className="border-b border-card-border/70 last:border-b-0">
            <button type="button" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold">{t.rsn}</span>
              <span className={`text-[13.5px] ${t.status === 'passed' ? 'text-accent-green-light' : 'text-[#ff9b8f]'}`}>{t.status === 'passed' ? 'Passed' : 'Not this time'}</span>
              <span className="w-10 text-right text-[12.5px] text-text-muted">{ago(t.decidedAt, now)}</span>
            </button>
            {open === t.id && (
              <div className="border-t border-card-border/70 px-4 py-4">
                {t.status === 'failed' && rules.retry !== 'now' && (
                  <div className="mb-4 flex flex-wrap items-center gap-3 text-[13.5px] text-text-muted">
                    {retryOk ? (
                      'They can try again now.'
                    ) : (
                      <>
                        <button type="button" disabled={busy} onClick={() => send('/api/admin/clan/joining', { accountId: t.accountId, action: 'retry' }, `${t.rsn} can try again.`)} className={PLAIN_BTN}>
                          Let them try again now
                        </button>
                        {rules.retry === '2w' ? 'Otherwise it opens two weeks after the result.' : 'Until you do, they have to wait.'}
                      </>
                    )}
                  </div>
                )}
                <Grading trial={t} reload={() => {}} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Sent({ reports }: { reports: ClanReportView[] }) {
  return (
    <section className="max-w-[960px]" id="sent">
      <p className="mb-3 max-w-[72ch] text-[14px] text-text-muted">
        Characters you asked Anvil about, and what came of it. Once your clan has proven its in-game name, your owner&rsquo;s requests about characters only in your clan are done straight away and Anvil double-checks them.
      </p>
      {reports.length === 0 ? (
        <p className="rounded-xl border border-card-border bg-card-bg px-4 py-7 text-[14px] text-text-muted">Nothing sent in the last 30 days.</p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
          {reports.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-card-border/70 px-4 py-3 last:border-b-0">
              <span className="min-w-0 flex-[1_1_160px] text-[14.5px] font-semibold">{r.rsn}</span>
              <span className="flex-[2_1_220px] text-[13.5px] text-text-muted">
                {CLAN_REPORT_KIND_LABEL[r.kind] ?? 'Report'}
                {r.kind === 'rename' && r.requestedRsn && r.requestedRsn !== r.rsn ? `, now ${r.requestedRsn}` : ''}
                {r.kind === 'claim_request' && r.claimantName ? ` by ${r.claimantName}` : ''}
              </span>
              <AnvilReportStatus report={r} showNote />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
