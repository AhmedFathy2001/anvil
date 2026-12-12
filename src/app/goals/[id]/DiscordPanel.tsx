'use client';

import { useEffect, useState } from 'react';
import Input from '@/components/Input';
import Switch from '@/components/Switch';
import { useDialog } from '@/components/Confirm';
import { GOAL_HOOK_KINDS, GOAL_HOOK_LABELS, type GoalHookKind } from '@/lib/goalBoardHookRules';

type Status = { set: boolean; masked: string | null; kinds: GoalHookKind[] };

/**
 * The board's own Discord channel (lib/goalBoardHook): paste a channel's webhook, pick what it hears.
 * The owner or a helper sets it; the saved webhook is only ever shown by the end of its id.
 */
export default function DiscordPanel({ boardId }: { boardId: number }) {
  const { confirm } = useDialog();
  const [status, setStatus] = useState<Status | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/goals/boards/${boardId}/discord`)
      .then((r) => r.json())
      .then((d: Status & { error?: string }) => {
        if (!live) return;
        if (d.error) return setError(d.error);
        setStatus(d);
      })
      .catch(() => live && setError('Couldn’t load the Discord settings.'));
    return () => {
      live = false;
    };
  }, [boardId]);

  async function call(method: 'PUT' | 'POST' | 'DELETE', body?: object): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNote(null);
    const res = await fetch(`/api/goals/boards/${boardId}/discord`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    const d: Partial<Status> & { error?: string; ok?: boolean } = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setError(d.error ?? 'That didn’t work. Try again.');
      return false;
    }
    if (typeof d.set === 'boolean') setStatus(d as Status);
    return true;
  }

  async function saveUrl() {
    if (await call('PUT', { url, kinds: status?.kinds })) {
      setUrl('');
      setNote('Saved. Posts start with what happens next.');
    }
  }

  async function toggle(kind: GoalHookKind, on: boolean) {
    if (!status) return;
    const kinds = on ? [...status.kinds, kind] : status.kinds.filter((k) => k !== kind);
    setStatus({ ...status, kinds });
    if (status.set && !(await call('PUT', { kinds }))) setStatus(status);
  }

  async function test() {
    if (await call('POST')) setNote('Sent. Check the channel.');
  }

  async function remove() {
    const ok = await confirm({ title: 'Stop posting to Discord?', body: 'The board stops posting to that channel. You can paste a webhook again any time.', confirmLabel: 'Stop posting' });
    if (ok && (await call('DELETE'))) setNote(null);
  }

  return (
    <div className="text-[13.5px]">
      <p className="font-semibold">Post to a Discord channel</p>
      <p className="mt-1 max-w-[62ch] text-text-muted">
        In Discord, open the channel&apos;s settings, then Integrations, then Webhooks, and copy a webhook&apos;s URL. Paste it here and the board posts to that channel.
      </p>
      {status === null ? (
        !error && <p className="mt-3 text-text-dim">Loading…</p>
      ) : (
        <>
          {status.set && (
            <p className="mt-3">
              Posting to <span className="font-medium">{status.masked}</span>.
            </p>
          )}
          <div className="mt-3 flex max-w-xl flex-wrap items-center gap-3">
            <Input
              className="min-w-0 flex-1"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={status.set ? 'Paste a new webhook URL to change it' : 'https://discord.com/api/webhooks/…'}
              aria-label="Discord webhook URL"
            />
            <button
              type="button"
              onClick={saveUrl}
              disabled={busy || !url.trim()}
              className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
            >
              {status.set ? 'Change' : 'Save'}
            </button>
          </div>
          <div className="mt-4 space-y-2">
            {GOAL_HOOK_KINDS.map((k) => (
              <Switch key={k} checked={status.kinds.includes(k)} onChange={(on: boolean) => toggle(k, on)} className="text-[13px]">
                {GOAL_HOOK_LABELS[k]}
              </Switch>
            ))}
          </div>
          {status.set && (
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <button type="button" onClick={test} disabled={busy} className="text-[13px] font-semibold text-text-muted hover:text-gold disabled:opacity-50">
                Send a test post
              </button>
              <button type="button" onClick={remove} disabled={busy} className="text-[13px] font-semibold text-accent-red/80 hover:text-accent-red disabled:opacity-50">
                Stop posting
              </button>
            </div>
          )}
        </>
      )}
      {note && <p className="mt-3 text-text-muted">{note}</p>}
      {error && <p className="mt-3 text-accent-red">{error}</p>}
    </div>
  );
}
