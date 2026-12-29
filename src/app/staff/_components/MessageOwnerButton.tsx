'use client';

import { useState } from 'react';

import DialogFrame from '@/components/DialogFrame';
import Textarea from '@/components/Textarea';
import { clanFetch } from '@/lib/clanFetch';
import { ownerMessageDraft, STAFF_MESSAGE_MAX } from '@/lib/staffMessageText';

/** "Message owner": a draft to a clan's owner, starting from why the clan is on the list. */
export default function MessageOwnerButton({
  clanId,
  clanName,
  why,
  welcome = false,
  last = null,
  className = '',
}: {
  clanId: number;
  clanName: string;
  /** The reason the clan is being looked at, to open the draft with. */
  why: string | null;
  /** A hello to a clan that has just been made, in place of the note about a problem. */
  welcome?: boolean;
  /** The last note sent to this owner (lib/staffMessage lastOwnerMessages), so it shows after a reload. */
  last?: { at: string; via: 'discord' | 'email' } | null;
  className?: string;
}) {
  return <MessageButton url={`/api/staff/clans/${clanId}/message`} to={`the owner of ${clanName}`} draft={ownerMessageDraft(clanName, why, welcome)} label={welcome ? 'Say hello' : 'Message owner'} last={last} className={className} />;
}

/** A Discord DM or an email that staff write and send (lib/staffMessage). Nothing goes until Send is pressed. */
export function MessageButton({
  url,
  to,
  draft: first,
  label,
  last = null,
  className = '',
}: {
  /** The route that sends it: POST { text, via }. */
  url: string;
  /** Who gets it, as the title says it: "the owner of Regs", "Vesper". */
  to: string;
  draft: string;
  label: string;
  last?: { at: string; via: 'discord' | 'email' } | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<null | 'discord' | 'email'>(null);
  const shown = sent ? { via: sent, when: 'just now' } : last ? { via: last.via, when: sentAgo(last.at) } : null;

  async function send(via: 'discord' | 'email') {
    setBusy(true);
    setError(null);
    const res = await clanFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, via }),
    });
    setBusy(false);
    if (!res.ok) return setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not send that.');
    setSent(via);
    // Closed directly, not through the guarded close: that asks "discard what you typed?" while the
    // text differs from the draft, which after a send it always does.
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setText(first);
          setError(null);
          setOpen(true);
        }}
        className={`min-h-10 whitespace-nowrap rounded-lg border border-card-border px-3 text-sm text-gray-200 transition-colors hover:border-gold/50 hover:text-gold ${className}`}
      >
        {shown ? `Message again (sent ${shown.when}${shown.via === 'email' ? ' by email' : ''})` : label}
      </button>
      {open && (
        <DialogFrame
          dirty={text !== first}
          onClose={() => setOpen(false)}
          ariaLabel={`Message ${to}`}
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          panelClassName="w-full max-w-lg rounded-2xl border border-card-border bg-card-bg p-5"
        >
          {(close) => (
            <>
              <h2 className="text-lg font-bold">Message {to}</h2>
              <p className="mt-1 text-sm text-text-muted">Send it as a Discord DM from the Anvil bot, or by email when their DMs are closed. A DM reply comes back to the bot&rsquo;s DMs, so say where to reach you if you want an answer elsewhere.</p>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={8}
                maxLength={STAFF_MESSAGE_MAX}
                aria-label="Message"
                className="mt-3 w-full"
              />
              <div className="mt-1 text-right text-xs tabular-nums text-text-muted">
                {text.length.toLocaleString()} of {STAFF_MESSAGE_MAX.toLocaleString()}
              </div>
              {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={close} className="min-h-10 rounded-lg border border-card-border px-4 text-sm text-gray-200">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || !text.trim()}
                  onClick={() => void send('email')}
                  className="min-h-10 rounded-lg border border-card-border px-4 text-sm text-gray-200 hover:border-gold/50 hover:text-gold disabled:opacity-50"
                >
                  Send by email
                </button>
                <button
                  type="button"
                  disabled={busy || !text.trim()}
                  onClick={() => void send('discord')}
                  className="min-h-10 rounded-lg bg-gold px-4 text-sm font-bold text-brown-dark hover:bg-gold-light disabled:opacity-50"
                >
                  {busy ? 'Sending…' : 'Send on Discord'}
                </button>
              </div>
            </>
          )}
        </DialogFrame>
      )}
    </>
  );
}

/** "2h ago" / "3d ago" from a stored UTC stamp. */
function sentAgo(at: string): string {
  const ms = Date.parse(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`);
  if (Number.isNaN(ms)) return '';
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  return min < 60 ? `${Math.max(1, min)}m ago` : min < 48 * 60 ? `${Math.round(min / 60)}h ago` : `${Math.round(min / 1440)}d ago`;
}
