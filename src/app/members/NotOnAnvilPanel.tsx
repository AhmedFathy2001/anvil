'use client';

import { useEffect, useState } from 'react';
import { accountTypeLabel } from '@/lib/accountType';
import { clanFetch } from '@/lib/clanFetch';
import { agoWords, countedFrom, inviteText, monthOf, type HiscoresRosterView, type MemberSource } from '@/lib/hiscoresMembers';

// The side panel for a roster name not on Anvil: who they are in the clan, the few figures the
// hiscores can give, what only shows once they join, and an invite to send them. Clan insiders only;
// the page never sends these rows to anyone else (lib/clanInsider).

export interface PanelMember {
  seatId: number;
  accountId: number;
  rsn: string;
  rank: string | null;
  isGuest: boolean;
  source: MemberSource;
}

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  return n.toLocaleString('en-US');
}

function sentenceCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export default function NotOnAnvilPanel({
  member,
  view,
  onClose,
}: {
  member: PanelMember;
  view: HiscoresRosterView;
  onClose: () => void;
}) {
  const d = view.details[member.accountId];
  const [copied, setCopied] = useState(false);
  const [leftOut, setLeftOut] = useState(d?.optedOut ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Rendered on the client after a click: the clock is the reader's.
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const type = accountTypeLabel(d?.accountType);
  const since = monthOf(d?.inClanSince);
  const read = agoWords(d?.polledAt, now);
  const who = [member.isGuest ? 'Guest' : member.rank ? sentenceCase(member.rank) : null, type && type !== 'Regular' ? type.toLowerCase() : null]
    .filter(Boolean)
    .join(', ');
  const lines = [
    who ? `${who}.` : null,
    since ? `In the clan since ${since}.` : null,
    leftOut
      ? 'Left out of hiscores reading at their request.'
      : member.source === 'off'
        ? 'Your clan has hiscores reading turned off.'
        : member.source === 'unranked'
          ? 'Not on the hiscores yet.'
          : read
            ? `Read from the hiscores ${read}.`
            : null,
    !leftOut && member.source === 'hiscores' && d?.firstReadDay ? `${countedFrom('hiscores', d.firstReadDay)}.` : null,
  ].filter(Boolean);

  const figures: { v: string; l: string }[] = [];
  if (!leftOut && d) {
    if (d.totalLevel != null) figures.push({ v: d.totalLevel.toLocaleString('en-US'), l: 'total level' });
    if (d.xpWeek != null) figures.push({ v: d.xpWeek > 0 ? `+${compact(d.xpWeek)}` : 'none', l: 'XP in the last 7 days' });
    if (d.topBoss) figures.push({ v: d.topBoss.kc.toLocaleString('en-US'), l: `${d.topBoss.label} kills` });
    if (d.clues != null) figures.push({ v: d.clues.toLocaleString('en-US'), l: 'clues done' });
  }

  async function copyInvite() {
    const text = inviteText({ rsn: member.rsn, clanName: view.clanName, url: view.inviteUrl, since: d?.firstReadDay ?? null });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Your browser would not let us copy the invite.');
    }
  }

  async function toggleLeaveOut() {
    setBusy(true);
    setError(null);
    try {
      const res = await clanFetch(`/api/admin/clan/${member.seatId}/hiscores`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leaveOut: !leftOut }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'That did not work. Try again.');
      setLeftOut(!leftOut);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" aria-label="Close" onClick={onClose} className="fixed inset-0 z-40 cursor-default bg-black/50" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`${member.rsn}, not on Anvil yet`}
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[420px] flex-col overflow-y-auto border-l border-card-border bg-card-bg"
      >
        <div className="flex flex-col gap-1 border-b border-card-border p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-text-muted">Not on Anvil yet</span>
            <button type="button" onClick={onClose} className="rounded-md px-3 py-1 text-sm text-text-muted hover:text-foreground max-sm:min-h-11">
              Close
            </button>
          </div>
          <span className="display text-3xl font-bold leading-tight">{member.rsn}</span>
          {lines.length > 0 && <span className="text-[13px] text-[#c9bca6]">{lines.join(' ')}</span>}
        </div>

        {figures.length > 0 && (
          <div className="grid grid-cols-2 gap-3 border-b border-card-border p-4">
            {figures.map((f) => (
              <div key={f.l}>
                <div className="display text-2xl font-bold tabular-nums">{f.v}</div>
                <div className="text-xs text-text-muted">{f.l}</div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-1 flex-col gap-2 p-4">
          <span className="text-[13px] font-semibold">Shows up once they join</span>
          {view.locked.map((l) => (
            <div key={l.label} className="flex items-center gap-2.5 text-[13px] text-text-muted">
              <span className="flex h-[30px] w-[30px] items-center justify-center rounded-[7px] bg-[#141010]">
                {/* eslint-disable-next-line @next/next/no-img-element -- a small game sprite from our item cache */}
                <img src={l.icon} alt="" width={22} height={20} className="h-5 w-[22px] object-contain opacity-45 grayscale [image-rendering:pixelated]" />
              </span>
              {l.label}
            </div>
          ))}

          <div className="mt-auto flex flex-col gap-2 pt-4">
            {error && <p className="text-xs text-red-300">{error}</p>}
            <button
              type="button"
              onClick={copyInvite}
              className="rounded-[9px] bg-gold px-3.5 py-2.5 text-sm font-semibold text-[#100d0c] max-sm:min-h-11 transition-colors hover:bg-gold-light"
            >
              {copied ? 'Invite copied' : `Copy an invite for ${member.rsn}`}
            </button>
            {view.canLeaveOut && (
              <button
                type="button"
                onClick={toggleLeaveOut}
                disabled={busy}
                className="rounded-[9px] border border-card-border px-3.5 py-2 text-[13px] text-text-muted transition-colors max-sm:min-h-11 hover:border-gold/50 hover:text-foreground disabled:opacity-60"
                title={leftOut ? 'Start reading their hiscores again, from today.' : 'They asked not to be read. Their readings are deleted now.'}
              >
                {busy ? 'Saving…' : leftOut ? 'Read their hiscores again' : 'Leave them out, they asked'}
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
