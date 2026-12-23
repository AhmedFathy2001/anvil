'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import TeamInvitePanel from '@/components/TeamInvitePanel';
import { clanFetch } from '@/lib/clanFetch';
import StartingStatsLine, { useStartingStatsPoll } from '@/components/StartingStatsLine';
import type { StartingStatsStatus } from '@/lib/startingStatsRules';
import { useDialog } from '@/components/Confirm';

// The manager's half of a team page: who's on it, what their proof looks like, whose fee is still
// owed, and the links that put people on it. Shown to the captain and to anyone holding a staff seat
// on this team — which is how a visiting clan's moderator runs their own side of a clan-v-clan
// without an admin account here.
//
// It opens SHUT. A captain came to look at the board; the summary line carries the only numbers that
// would have made them open it (who's on, what's owed), so the tools stay one click away instead of
// three cards deep.

interface RosterRow {
  playerId: number;
  name: string;
  rsn: string | null;
  pickNumber: number | null;
  frozenAt: string | null;
  lastSeen: string | null;
}

interface ProofRow {
  id: number;
  tileLabel: string;
  by: string | null;
  amount: number;
  imageUrl: string | null;
  note: string | null;
  createdAt: string;
}

/** Somebody asking to join this team on a team-choice event (rules.teamChoice). */
interface RequestRow {
  id: number;
  rsn: string;
  displayName: string | null;
  signedUpAt: string;
  profile: { notes?: string; timezone?: string };
}

interface FeeRow {
  id: number;
  amount: number;
  status: string;
  rsn: string;
  displayName: string | null;
  collectedAt: string | null;
  collectedByName: string | null;
  collectedByViewer: boolean;
  /** The collector is the fee's own owner: allowed, shown so others can spot it. */
  selfMarked?: boolean;
  /** The server's answer to "may I take this back" — see the DELETE in api/team/[id]/fees. */
  canUndo?: boolean;
}

interface PayoutRow {
  id: number;
  rsn: string;
  place: number | null;
  amount: number;
  status: string;
}

// Friendly buckets over the raw statuses, the same way the admin panel reads them. "collected" is
// the ledger's word for "the money arrived, a second pair of eyes hasn't signed it off yet", and
// showing it raw next to a button still offering "Mark paid" made a successful click look like a
// no-op to the captain who had just made it.
const FEE_BUCKET: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Unpaid', cls: 'text-yellow-400 border-yellow-500/30' },
  reported: { label: 'Reported', cls: 'text-blue-400 border-blue-500/30' },
  collected: { label: 'Paid', cls: 'text-blue-400 border-blue-500/30' },
  confirmed: { label: 'Settled', cls: 'text-accent-green-light border-accent-green/30' },
  disputed: { label: 'Disputed', cls: 'text-red-400 border-red-500/30' },
  closed: { label: 'Closed', cls: 'text-text-muted border-card-border' },
};

/**
 * The people side of running a team. A captain of a drafted team mostly needs none of it (their work is
 * proof and picks), so a tab only shows when there is something behind it for this team; a co-host
 * clan's own captain and staff (`delegated`) run their people here and always get all of them.
 */
export default function TeamManageClient({
  teamId,
  eventEnded = false,
  defaultOpen = false,
}: {
  teamId: number;
  /** The event is over (lib/eventStage 'wrap'). */
  eventEnded?: boolean;
  /** Start open: a co-host clan's people come here to run their side. */
  defaultOpen?: boolean;
}) {
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [startingStats, setStartingStats] = useState<Record<number, StartingStatsStatus>>({});
  const { confirm, ask, notify } = useDialog();
  const [proof, setProof] = useState<ProofRow[]>([]);
  const [fees, setFees] = useState<FeeRow[]>([]);
  // Why the fee list looks the way it does — the server decides, because the client cannot tell an
  // event that charges nothing from one whose money somebody else is holding.
  const [feeContext, setFeeContext] = useState<{
    signupFee: number;
    feeText?: string | null;
    cashPolicy: string;
    isHostTeam: boolean;
    collects: boolean;
  } | null>(null);
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [cashPolicy, setCashPolicy] = useState<string>('host-holds');
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [eventStarted, setStarted] = useState(false);
  /**
   * Does this board hand management to the team? Server's answer — see the roster GET. True on a
   * clan-vs-clan board, where the team IS a clan and its managers are that clan's own staff.
   */
  const [canManageAccounts, setCanManageAccounts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // `?manage=proof` (the captain's buttons on the event page) opens straight on that part.
  const asked = useSearchParams().get('manage');
  const askedTab = asked === 'roster' || asked === 'proof' || asked === 'fees' ? asked : null;
  const [tab, setTab] = useState<'roster' | 'requests' | 'proof' | 'fees' | 'payouts' | 'invites'>(askedTab ?? 'roster');
  const [open, setOpen] = useState(defaultOpen || askedTab != null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (askedTab) box.current?.scrollIntoView({ block: 'start' });
  }, [askedTab]);
  const [invites, setInvites] = useState<{ mayMint: boolean; out: number }>({ mayMint: false, out: 0 });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rosterRes, feesRes, requestsRes, invitesRes] = await Promise.all([
        clanFetch(`/api/team/${teamId}/roster`),
        clanFetch(`/api/team/${teamId}/fees`),
        clanFetch(`/api/team/${teamId}/requests`),
        clanFetch(`/api/team/${teamId}/invites`),
      ]);
      if (rosterRes.ok) {
        const data = await rosterRes.json();
        setRoster(data.roster ?? []);
        setStartingStats(data.startingStats ?? {});
        setProof(data.proof ?? []);
        setStarted(!!data.eventStarted);
        setCanManageAccounts(!!data.delegated);
        setPayouts(data.payouts ?? []);
        setCashPolicy(data.cashPolicy ?? 'host-holds');
      }
      if (feesRes.ok) {
        const body = await feesRes.json();
        setFees(body.fees ?? []);
        setFeeContext(body.context ?? null);
      }
      // Empty on a drafted event — nobody can request a team there, so the tab just never appears.
      if (requestsRes.ok) setRequests((await requestsRes.json()).requests ?? []);
      if (invitesRes.ok) {
        const d = await invitesRes.json();
        setInvites({ mayMint: !!d.mayMint, out: (d.invites ?? []).length });
      }
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  useEffect(() => {
    void load();
  }, [load]);

  // A late joiner whose starting stats are still being read: re-read just the roster, quietly,
  // until they land (components/StartingStatsLine). The host retries from the Teams tab.
  const startingStatsPoll = useStartingStatsPoll(
    Object.values(startingStats).some((s) => s.state === 'pending'),
    async () => {
      const res = await clanFetch(`/api/team/${teamId}/roster`);
      if (!res.ok) return;
      const data = await res.json();
      setRoster(data.roster ?? []);
      setStartingStats(data.startingStats ?? {});
    },
  );

  const removePlayer = async (playerId: number, name: string) => {
    const ok = await confirm({
      title: `Take ${name} off this team?`,
      body: 'They go back into the event pool — still in the event, just not on your team.',
      confirmLabel: 'Take them off',
    });
    if (!ok) return;
    setBusy(playerId);
    setError(null);
    try {
      const res = await clanFetch(`/api/team/${teamId}/roster?playerId=${playerId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Could not remove them');
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  const answerRequest = async (signupId: number, action: 'approve' | 'decline', name: string) => {
    if (action === 'decline') {
      const ok = await confirm({
        title: `Turn down ${name}'s request?`,
        body: 'They stay in the event — they just are not on this team.',
        confirmLabel: 'Turn it down',
      });
      if (!ok) return;
    }
    setBusy(signupId);
    setError(null);
    try {
      const res = await clanFetch(`/api/team/${teamId}/requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signupId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Could not answer that request');
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  /**
   * Move one of your own players onto another of their characters.
   *
   * Offered only where the server will allow it (a clan running its own team), and only between
   * that person's own accounts in your own clan — the route refuses anything else. Unlike removing
   * somebody, this IS allowed once the event is live: that is when it is needed, and the baseline
   * re-anchors to the new character rather than the gains going haywire.
   */
  const changeAccount = async (playerId: number, name: string) => {
    const res = await clanFetch(`/api/team/${teamId}/roster/account?playerId=${playerId}`);
    const data = await res.json().catch(() => ({}));
    const options: { clanMemberId: number; rsn: string; isCurrent: boolean }[] = data.accounts ?? [];
    const choices = options.filter((a) => !a.isCurrent);
    if (choices.length === 0) {
      notify(`${name} has no other account on your clan's roster to switch to.`, 'error');
      return;
    }
    const picked = await ask({
      title: `Which account is ${name} playing?`,
      body:
        `Their progress re-anchors to the character you choose, so gains carry on from now rather than jumping. ` +
        `Type one of: ${choices.map((a) => a.rsn).join(', ')}.`,
      label: 'Account',
      placeholder: choices[0].rsn,
      required: true,
      confirmLabel: 'Switch',
    });
    if (picked === null) return;
    const match = choices.find((a) => a.rsn.toLowerCase() === picked.trim().toLowerCase());
    if (!match) {
      notify(`"${picked.trim()}" is not one of their accounts on your roster.`, 'error');
      return;
    }
    setBusy(playerId);
    try {
      const save = await clanFetch(`/api/team/${teamId}/roster/account`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, clanMemberId: match.clanMemberId }),
      });
      if (!save.ok) {
        const err = await save.json().catch(() => ({}));
        notify(err.error || 'Could not switch that account.', 'error');
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  const undoPaid = async (feeId: number) => {
    const ok = await confirm({
      title: 'Take back this collection?',
      body:
        'The fee goes back to unpaid and your proof screenshot is deleted. Do this when you ticked the wrong row or the gp never arrived — not to hand it to somebody else.',
      confirmLabel: 'Take it back',
    });
    if (!ok) return;
    setBusy(feeId);
    try {
      const res = await clanFetch(`/api/team/${teamId}/fees`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feeId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || 'Could not undo that.', 'error');
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  const markPaid = async (feeId: number) => {
    setBusy(feeId);
    setError(null);
    try {
      const res = await clanFetch(`/api/team/${teamId}/fees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feeId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Could not mark that paid');
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  // Settle one of our own team's winnings — only offered under `each-settles` (the pay route enforces
  // the same, server-side).
  const payWinnings = async (payoutId: number) => {
    const row = payouts.find((x) => x.id === payoutId);
    const ok = await confirm({
      title: 'Mark winnings as paid?',
      body: `${row ? `${(row.amount / 1_000_000).toFixed(1)}M to ${row.rsn}` : 'These winnings'} will show as paid. You can undo it from the row until the winners are announced.`,
      confirmLabel: 'Mark paid',
    });
    if (!ok) return;
    setBusy(payoutId);
    setError(null);
    try {
      const res = await clanFetch(`/api/team/${teamId}/payouts/${payoutId}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error ?? 'Could not mark paid');
      }
      await load();
      notify('Marked paid. Use Undo on the row if that was a mistake.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const undoWinnings = async (payoutId: number) => {
    setBusy(payoutId);
    setError(null);
    try {
      const res = await clanFetch(`/api/team/${teamId}/payouts/${payoutId}/pay`, { method: 'DELETE' });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error ?? 'Could not undo that');
      }
      await load();
      notify('Back to “To pay”.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const owed = fees.filter((f) => f.status === 'pending' || f.status === 'disputed').length;
  const showPayouts = cashPolicy === 'each-settles' && payouts.length > 0;
  const owedWinnings = payouts.filter((p) => p.status !== 'paid').length;


  // What the card says about itself while shut — the numbers that decide whether to open it.
  const summary = [
    `${roster.length} on the roster`,
    requests.length > 0 ? `${requests.length} waiting to join` : null,
    owed > 0 ? `${owed} fee${owed === 1 ? '' : 's'} owed` : null,
    proof.length > 0 ? `${proof.length} proof` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <section ref={box} className="border border-card-border rounded-xl bg-card-bg p-5 scroll-mt-20">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center gap-2 text-left"
      >
        <span className="w-1 h-5 bg-gold rounded-full" />
        <h2 className="text-lg font-semibold">Manage this team</h2>
        <span className="text-sm text-text-muted truncate">
          {loading ? '' : summary}
        </span>
        <span className={`ml-auto text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden>
          ▾
        </span>
      </button>

      {!open ? null : (
      <>
      <div className="flex items-center gap-2 flex-wrap mb-4 mt-4">
        <div className="flex gap-1.5 flex-wrap">
          {(
            [
              ['roster', `Roster (${roster.length})`],
              ...(requests.length > 0 ? ([['requests', `Requests (${requests.length})`]] as const) : []),
              ['proof', `Proof (${proof.length})`],
              ...(canManageAccounts || fees.length > 0
                ? ([[
                    'fees',
                    // Not a count when this team isn't the one collecting: a zero beside a tab that
                    // then explains the host holds them reads as a number that failed to load.
                    feeContext && !feeContext.collects ? 'Fees' : owed > 0 ? `Fees (${owed} owed)` : `Fees (${fees.length})`,
                  ]] as const)
                : []),
              ...(showPayouts ? ([['payouts', owedWinnings > 0 ? `Winnings (${owedWinnings} to pay)` : `Winnings (${payouts.length})`]] as const) : []),
              ...(canManageAccounts || invites.mayMint || invites.out > 0 ? ([['invites', 'Invite links']] as const) : []),
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`text-xs font-semibold rounded-lg px-3 py-1.5 border transition-colors ${
                tab === key
                  ? 'bg-gold text-brown-dark border-gold'
                  : 'border-card-border text-text-muted hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <>
          {tab === 'roster' && (
            <div className="grid gap-1.5">
              {roster.length === 0 ? (
                <p className="text-sm text-text-muted">Nobody on this team yet.</p>
              ) : (
                roster.map((r) => (
                  <div
                    key={r.playerId}
                    className="flex items-center gap-2.5 border border-card-border rounded-lg bg-brown-dark/40 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate" title={r.name}>
                        {r.name}
                        {r.frozenAt && <span className="text-xs text-yellow-400 ml-2">subbed out</span>}
                      </div>
                      {r.pickNumber != null && (
                        <div className="text-[11px] text-text-muted font-mono">pick {r.pickNumber + 1}</div>
                      )}
                      <StartingStatsLine status={startingStats[r.playerId]} lapsed={startingStatsPoll.lapsed} />
                    </div>
                    {/* Only where the board delegates management to the team — a clan running its
                        own side. On a drafted board this is the host's to do. */}
                    {canManageAccounts && (
                      <button
                        type="button"
                        disabled={busy === r.playerId}
                        title="They're playing a different account — follow that one instead"
                        onClick={() => changeAccount(r.playerId, r.name)}
                        className="ml-auto shrink-0 text-xs px-2.5 py-1.5 border border-card-border text-text-muted rounded-lg transition-colors hover:border-gold/40 hover:text-gold disabled:opacity-40"
                      >
                        Switch account
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy === r.playerId || eventStarted}
                      title={
                        eventStarted
                          ? eventEnded
                            ? 'The event has ended. The roster is final'
                            : 'The event has started — an admin subs people out, which keeps scoring history straight'
                          : 'Take them off this team, back to the event pool'
                      }
                      onClick={() => removePlayer(r.playerId, r.name)}
                      className={`${canManageAccounts ? '' : 'ml-auto '}shrink-0 text-xs px-2.5 py-1.5 border border-red-500/30 text-red-400 rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed`}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
              {eventStarted && (
                <p className="text-xs text-text-muted mt-1">
                  {eventEnded
                    ? 'The event has ended, so this roster is final.'
                    : 'The event is live, so the roster is fixed here — subbing someone out changes what their tiles scored, so it stays with the host.'}
                </p>
              )}
            </div>
          )}

          {tab === 'requests' && (
            <div className="grid gap-1.5">
              {requests.length === 0 ? (
                <p className="text-sm text-text-muted">Nobody is waiting to join.</p>
              ) : (
                requests.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center gap-2.5 border border-card-border rounded-lg bg-brown-dark/40 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate" title={r.rsn}>
                        {r.rsn}
                        {r.displayName && r.displayName !== r.rsn && (
                          <span className="text-text-muted font-normal"> · {r.displayName}</span>
                        )}
                      </div>
                      {r.profile.notes && (
                        <div className="text-[11px] text-text-muted truncate">{r.profile.notes}</div>
                      )}
                    </div>
                    <div className="ml-auto flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy === r.id}
                        onClick={() => answerRequest(r.id, 'approve', r.rsn)}
                        className="text-xs font-semibold px-2.5 py-1 rounded border border-accent-green/30 text-accent-green-light hover:bg-accent-green/10 transition-colors disabled:opacity-50"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={busy === r.id}
                        onClick={() => answerRequest(r.id, 'decline', r.rsn)}
                        className="text-xs font-medium px-2.5 py-1 rounded border border-card-border text-text-muted hover:text-foreground transition-colors disabled:opacity-50"
                      >
                        Not this time
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'proof' && (
            <div className="grid gap-1.5">
              {proof.length === 0 ? (
                <p className="text-sm text-text-muted">No submissions from this team yet.</p>
              ) : (
                proof.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-3 border border-card-border rounded-lg bg-brown-dark/40 px-3 py-2"
                  >
                    {p.imageUrl ? (
                      <a href={p.imageUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={p.imageUrl}
                          alt=""
                          width={44}
                          height={44}
                          className="w-11 h-11 object-cover rounded border border-card-border"
                        />
                      </a>
                    ) : (
                      <span className="w-11 h-11 shrink-0 rounded border border-dashed border-card-border grid place-items-center text-[10px] text-text-muted">
                        none
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{p.tileLabel}</div>
                      <div className="text-[11px] text-text-muted truncate">
                        {p.by ?? 'someone'}
                        {p.amount > 1 && ` · ×${p.amount}`}
                        {p.note && ` · ${p.note}`}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'fees' && (
            <div className="grid gap-1.5">
              {fees.length === 0 ? (
                <FeesEmpty context={feeContext} />
              ) : (
                fees.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center gap-2.5 border border-card-border rounded-lg bg-brown-dark/40 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate" title={f.rsn}>{f.rsn}</div>
                      <div className="text-[11px] text-text-muted truncate">
                        {(f.amount / 1_000_000).toFixed(1)}M
                        {f.collectedByName && (
                          <>
                            {' · '}
                            {f.collectedByViewer ? 'marked paid by you' : `marked paid by ${f.collectedByName}`}
                            {f.collectedAt && ` · ${new Date(f.collectedAt).toLocaleDateString()}`}
                            {f.selfMarked && ' · self-marked'}
                            {f.status === 'collected' && ' · waiting on the host'}
                          </>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full border ${
                        (FEE_BUCKET[f.status] ?? { cls: 'text-text-muted border-card-border' }).cls
                      }`}
                    >
                      {FEE_BUCKET[f.status]?.label ?? f.status}
                    </span>
                    {f.status !== 'confirmed' && f.status !== 'closed' && (
                      <button
                        type="button"
                        disabled={busy === f.id}
                        onClick={() => markPaid(f.id)}
                        // Already collected: the action is still available (money can change hands
                        // twice) but it stops SHOUTING, so the row reads as done rather than as a
                        // request that never went through.
                        className={`ml-auto shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition-colors disabled:opacity-50 border ${
                          f.status === 'pending' || f.status === 'reported'
                            ? 'border-gold/40 text-gold hover:bg-gold/10'
                            : 'border-card-border text-text-muted hover:text-foreground'
                        }`}
                      >
                        {busy === f.id
                          ? 'Saving…'
                          : f.status === 'pending' || f.status === 'reported'
                            ? 'Mark paid'
                            : 'Re-mark'}
                      </button>
                    )}
                    {/* Only where the server says it would be allowed: a clan running its own team,
                        undoing a collection it recorded itself, before the host has signed it off.
                        Quiet, because taking money back off the record is not the ordinary action. */}
                    {f.canUndo && (
                      <button
                        type="button"
                        disabled={busy === f.id}
                        onClick={() => undoPaid(f.id)}
                        title="You recorded this collection — take it back"
                        className="shrink-0 text-xs px-2 py-1.5 rounded-lg border border-card-border text-text-muted/70 transition-colors hover:border-red-500/40 hover:text-red-400 disabled:opacity-50"
                      >
                        Undo
                      </button>
                    )}
                  </div>
                ))
              )}
              <p className="text-xs text-text-muted mt-1">
                Marking paid records you as the collector. If the player later names someone else, it
                flags as disputed for the host — same as when a treasurer does it.
              </p>
            </div>
          )}

          {tab === 'payouts' && (
            <div className="grid gap-1.5">
              <p className="text-xs text-text-muted mb-1">
                This event settles per clan — you pay your own team’s winners.
              </p>
              {payouts.map((p) => (
                <div key={p.id} className="flex items-center gap-2.5 border border-card-border rounded-lg bg-brown-dark/40 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate" title={p.rsn}>{p.rsn}</div>
                    <div className="text-[11px] text-text-muted">
                      {(p.amount / 1_000_000).toFixed(1)}M{p.place != null ? ` · ${p.place}${['th', 'st', 'nd', 'rd'][p.place] ?? 'th'} place` : ''}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full border ${
                      p.status === 'paid' ? 'text-accent-green-light border-accent-green/30' : 'text-yellow-400 border-yellow-500/30'
                    }`}
                  >
                    {p.status === 'paid' ? 'Paid' : 'To pay'}
                  </span>
                  {p.status === 'paid' && (
                    <button
                      type="button"
                      disabled={busy === p.id}
                      onClick={() => undoWinnings(p.id)}
                      className="ml-auto shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-card-border text-text-muted transition-colors hover:border-gold/40 hover:text-gold disabled:opacity-50"
                    >
                      {busy === p.id ? 'Saving…' : 'Undo'}
                    </button>
                  )}
                  {p.status !== 'paid' && (
                    <button
                      type="button"
                      disabled={busy === p.id}
                      onClick={() => payWinnings(p.id)}
                      className="ml-auto shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-gold/40 text-gold transition-colors hover:bg-gold/10 disabled:opacity-50"
                    >
                      {busy === p.id ? 'Saving…' : 'Mark paid'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* The links live here rather than in a card of their own: it's the same job as the roster
              tab — deciding who is on this team — and a captain who can't mint still sees what's out. */}
          {tab === 'invites' && <TeamInvitePanel teamId={teamId} bare />}
        </>
      )}

      {error && <p className="text-sm text-red-400 mt-2">{error}</p>}
      </>
      )}
    </section>
  );
}

/**
 * What an empty fee list actually means.
 *
 * It used to mean one thing on screen — "this event has no sign-up fee" — and three things in fact.
 * On a ten-million-gp clan-v-clan whose host holds the money, the visiting side was told the event
 * was free while a tab beside it counted fees.
 */
function FeesEmpty({
  context,
}: {
  context: { signupFee: number; feeText?: string | null; cashPolicy: string; isHostTeam: boolean; collects: boolean } | null;
}) {
  // feeText names both fees when guests pay differently; older responses only carry signupFee.
  const fee = context?.feeText ?? (context && context.signupFee > 0 ? `${context.signupFee.toLocaleString()} gp` : null);
  if (!context || !fee) {
    return <p className="text-sm text-text-muted">This event has no sign-up fee.</p>;
  }
  if (!context.collects) {
    return (
      <p className="text-sm text-text-muted">
        The host collects the entry fee ({fee}) for this event, and settles up with each clan
        afterwards — there is nothing for you to chase here.
      </p>
    );
  }
  return (
    <p className="text-sm text-text-muted">
      Nobody on this team has a sign-up to collect against yet. Players added straight to the roster
      skip the sign-up form, which is where the entry fee ({fee}) is attached.
    </p>
  );
}
