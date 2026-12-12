'use client';

import { useState } from 'react';

import Textarea from '@/components/Textarea';
import { clanFetch } from '@/lib/clanFetch';
import { REPORT_NOTE_MAX, STREAM_REPORT_LABELS, STREAM_REPORT_REASONS, type StreamReportReason } from '@/lib/liveModRules';

/** What is being reported: the stream itself, or one chat line (shown back to the reporter). */
export type ReportTarget = { kind: 'stream' } | { kind: 'line'; id: number; name: string; body: string };

/**
 * A viewer's report to Anvil staff (POST /api/live/:key/report), laid over the live rail: a reason,
 * an optional note, and where it goes. Staff read it on /staff/live.
 */
export default function LiveReport({ streamKey, target, onClose }: { streamKey: string; target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState<StreamReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setErr(null);
    const r = await clanFetch(`/api/live/${streamKey}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, note: note.trim() || null, lineId: target.kind === 'line' ? target.id : null }),
    }).catch(() => null);
    setBusy(false);
    if (!r?.ok) setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Could not reach Anvil.');
    else setSent(true);
  };

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-brown-dark/[0.97] backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Report" data-testid="live-report">
      <div className="flex h-10 shrink-0 items-center border-b border-card-border px-4">
        <h3 className="text-[13px] font-semibold text-gold">{target.kind === 'line' ? 'Report a chat line' : 'Report this stream'}</h3>
        <button type="button" onClick={onClose} className="ml-auto text-xs text-text-muted hover:text-gold">
          Close
        </button>
      </div>
      {sent ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-sm font-semibold text-foreground">Thanks. Anvil staff will look at it.</p>
          <p className="text-xs text-text-muted">The streamer isn&rsquo;t told who reported.</p>
          <button type="button" onClick={onClose} className="mt-3 rounded-md border border-gold/50 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10">
            Back to the stream
          </button>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {target.kind === 'line' && (
            <blockquote className="mb-3 rounded-lg border border-card-border bg-black/20 px-3 py-2 text-[13px] leading-snug">
              <span className="font-semibold text-foreground/90">{target.name}</span>
              <span className="text-text-muted">: </span>
              <span className="break-words text-foreground/80">{target.body}</span>
            </blockquote>
          )}
          <p className="mb-2 text-xs text-text-muted">{target.kind === 'line' ? 'What is wrong with it?' : 'What is wrong with the stream?'}</p>
          <div role="radiogroup" aria-label="Reason" className="space-y-1.5">
            {STREAM_REPORT_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={reason === r}
                onClick={() => setReason(r)}
                className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors ${
                  reason === r ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border text-foreground/85 hover:border-gold/35'
                }`}
              >
                <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full border ${reason === r ? 'border-gold bg-gold' : 'border-text-muted/60'}`} />
                {STREAM_REPORT_LABELS[r]}
              </button>
            ))}
          </div>
          <label className="mt-3 block text-xs text-text-muted">
            {reason === 'other' ? 'Say what happened' : 'Anything to add (optional)'}
            <Textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, REPORT_NOTE_MAX))} rows={3} className="mt-1.5" placeholder="When it happened, what was said" />
          </label>
          {err && <p className="mt-2 text-xs text-accent-red">{err}</p>}
          <button
            type="button"
            onClick={() => void send()}
            disabled={!reason || busy || (reason === 'other' && !note.trim())}
            className="mt-3 w-full rounded-lg bg-gold py-2 text-[13px] font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-40"
            data-testid="live-report-send"
          >
            {busy ? 'Sending…' : 'Send to Anvil staff'}
          </button>
        </div>
      )}
    </div>
  );
}
