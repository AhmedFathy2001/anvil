'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { clanFetch } from '@/lib/clanFetch';
import type { ClanReportView } from '@/lib/characterReports';

import AnvilReportStatus from '../AnvilReportStatus';

export interface PendingMember {
  id: number;
  rsn: string;
  verifiedAt: string | null;
  verificationMethod: string | null;
  claimedAt: string | null;
  notes: string | null;
  /** Already raised with Anvil (lib/characterReports). */
  reported: boolean;
  /** The newest report THIS clan sent about it, with where it stands. */
  report: ClanReportView | null;
  user: {
    id: number;
    displayName: string | null;
    discordUsername: string | null;
    avatarUrl: string | null;
  } | null;
}

export default function VerificationsClient({ items }: { items: PendingMember[] }) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function act(id: number, action: 'approve' | 'reject' | 'not_member', note?: string) {
    setPendingId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await clanFetch(`/api/admin/verifications/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Action failed');
      } else {
        if (data.status === 'applied') setNotice('Taken off them. Anvil will double-check it and can undo it if something is wrong.');
        else if (data.status === 'removed')
          setNotice(
            `Taken off your clan’s list${data.withdrawn ? `, and ${data.withdrawn === 1 ? 'their sign-up was' : `their ${data.withdrawn} sign-ups were`} withdrawn` : ''}. The character stays with its owner: they can remove it from their profile, or stop tracking it in the plugin.`,
          );
        else if (data.status === 'approved' && data.entries && data.entries.approved + data.entries.waiting > 0)
          setNotice(
            [
              'Confirmed.',
              data.entries.approved > 0 ? `${data.entries.approved === 1 ? 'Their invited sign-up is' : `${data.entries.approved} invited sign-ups are`} approved and on the team.` : '',
              data.entries.waiting > 0 ? `${data.entries.waiting === 1 ? 'One sign-up now waits' : `${data.entries.waiting} sign-ups now wait`} for the event’s host.` : '',
            ]
              .filter(Boolean)
              .join(' '),
          );
        else if (data.status === 'reported') setNotice(`Sent to Anvil.${data.why ? ` ${data.why}` : ''}`);
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Network error');
    } finally {
      setPendingId(null);
    }
  }

  if (items.length === 0) {
    return (
      <div className="space-y-3">
        {notice && (
          <div className="border border-accent-green/30 bg-accent-green/10 text-accent-green-light rounded-lg p-3 text-sm">
            {notice}
          </div>
        )}
        <div className="border border-dashed border-card-border rounded-xl p-8 text-center text-text-muted">
          All caught up. When someone links a character, they show up here for a quick check.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="border border-red-500/30 bg-red-500/10 text-red-400 rounded-lg p-3 text-sm">
          {error}
        </div>
      )}
      {notice && (
        <div className="border border-accent-green/30 bg-accent-green/10 text-accent-green-light rounded-lg p-3 text-sm">
          {notice}
        </div>
      )}
      {items.map((m) => {
        const busy = pendingId === m.id;
        const isManualPending = m.verificationMethod === 'manual' && !m.verifiedAt;
        // Auto-linked when this Discord login's plugin first played the RSN — already live, so the
        // question for the mod is only "is this the right person?".
        const isFirstUse = m.verificationMethod === 'plugin_first_use';
        const methodLabel = isManualPending
          ? 'manual request'
          : isFirstUse
            ? 'auto-linked, first plugin use'
            : m.verificationMethod
              ? `via ${m.verificationMethod}`
              : 'unverified';
        return (
          <div
            key={m.id}
            className="border border-card-border rounded-xl bg-card-bg p-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                {m.user?.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.user.avatarUrl} alt="" width={40} height={40} className="rounded-full mt-0.5" />
                ) : (
                  <span className="w-10 h-10 rounded-full bg-gold/20 text-gold flex items-center justify-center font-semibold mt-0.5">
                    {(m.user?.displayName || m.rsn || '?').charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate flex items-center gap-2 flex-wrap">
                    {m.rsn}
                    <span
                      className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded ${
                        isManualPending
                          ? 'bg-orange-500/20 text-orange-300'
                          : isFirstUse
                            ? 'bg-sky-500/20 text-sky-300'
                            : m.verificationMethod === 'stat_delta'
                            ? 'bg-yellow-500/20 text-yellow-400'
                            : 'bg-brown-light text-text-muted'
                      }`}
                    >
                      {methodLabel}
                    </span>
                  </div>
                  <div className="text-xs text-text-muted truncate">
                    {m.user
                      ? `${m.user.displayName}${m.user.discordUsername ? ` (@${m.user.discordUsername})` : ''}`
                      : 'No linked user'}
                  </div>
                  <div className="text-[11px] text-text-muted">
                    {m.verifiedAt
                      ? `Verified ${new Date(m.verifiedAt).toLocaleString()}`
                      : m.claimedAt
                        ? `Requested ${new Date(m.claimedAt).toLocaleString()}`
                        : null}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                {m.reported ? (
                  m.report ? (
                    <AnvilReportStatus report={m.report} />
                  ) : (
                    <span className="px-3 py-1.5 text-xs text-text-muted" title="Anvil staff will decide who this character belongs to.">
                      Waiting for Anvil
                    </span>
                  )
                ) : (
                  <button
                    onClick={() => act(m.id, 'reject')}
                    disabled={busy}
                    title="Taking a character off someone is Anvil's call — this sends it to them. From the clan owner it is done at once and Anvil double-checks."
                    className="px-3 py-1.5 text-sm border border-red-500/30 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors disabled:opacity-50"
                  >
                    Report to Anvil
                  </button>
                )}
                <button
                  onClick={() => act(m.id, 'not_member')}
                  disabled={busy}
                  title="Take this character off your clan's list. It stays linked to its owner — use Report to Anvil if it isn't theirs."
                  className="px-3 py-1.5 text-sm border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 rounded-lg transition-colors disabled:opacity-50"
                >
                  Not our member
                </button>
                <button
                  onClick={() => act(m.id, 'approve')}
                  disabled={busy}
                  className="px-3 py-1.5 text-sm bg-accent-green/20 border border-accent-green/40 text-accent-green-light hover:bg-accent-green/30 rounded-lg transition-colors disabled:opacity-50"
                >
                  Approve
                </button>
              </div>
            </div>
            {m.notes && (
              <div className="mt-3 pt-3 border-t border-card-border/50 text-sm text-foreground/80 whitespace-pre-wrap">
                <div className="text-[10px] uppercase tracking-wide text-text-muted mb-1">User note</div>
                {m.notes}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
