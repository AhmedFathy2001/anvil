'use client';

import { useEffect, useState } from 'react';
import CopyLinkButton from '@/components/CopyLinkButton';
import { useDialog } from '@/components/Confirm';

/**
 * The owner's helpers (lib/goalHelpers): one link to send to the people who should run the board,
 * the ones who joined through it, and a way to take the link back.
 */
export default function HelpersPanel({ boardId }: { boardId: number }) {
  const { confirm } = useDialog();
  const [helpers, setHelpers] = useState<{ userId: number; name: string }[] | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/goals/boards/${boardId}/helpers`)
      .then((r) => r.json())
      .then((d: { helpers?: { userId: number; name: string }[]; path?: string; error?: string }) => {
        if (!live) return;
        if (d.error) return setError(d.error);
        setHelpers(d.helpers ?? []);
        setPath(d.path ?? null);
      })
      .catch(() => live && setError('Couldn’t load your helpers.'));
    return () => {
      live = false;
    };
  }, [boardId]);

  async function newLink() {
    const ok = await confirm({ title: 'Make a new link?', body: 'The old link stops working. Helpers who already joined stay.', confirmLabel: 'New link' });
    if (!ok) return;
    setBusy(true);
    const res = await fetch(`/api/goals/boards/${boardId}/helpers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'new-link' }) }).catch(() => null);
    const d: { path?: string; error?: string } = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !d.path) return setError(d.error ?? 'That didn’t work. Try again.');
    setPath(d.path);
  }

  async function remove(h: { userId: number; name: string }) {
    setBusy(true);
    const res = await fetch(`/api/goals/boards/${boardId}/helpers?userId=${h.userId}`, { method: 'DELETE' }).catch(() => null);
    const d: { path?: string } = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setError('That didn’t work. Try again.');
    setHelpers((cur) => (cur ?? []).filter((x) => x.userId !== h.userId));
    // Their link stopped working with them: the new one is what to send from now on.
    if (d.path) setPath(d.path);
  }

  return (
    <div className="text-[13.5px]">
      <p className="font-semibold">Let your mods run the board</p>
      <p className="mt-1 max-w-[62ch] text-text-muted">
        Send this link to the people you trust. Once they sign in and accept, they can add and edit goals, tick off the ones done by hand, set dates and hide cheers.
        They can&apos;t delete the board or add other helpers. Removing someone also makes a new link.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {path && <CopyLinkButton path={path} label="Copy the helper link" />}
        <button type="button" onClick={newLink} disabled={busy || !path} className="text-[13px] font-semibold text-text-muted hover:text-gold disabled:opacity-50">
          Make a new link
        </button>
      </div>
      <div className="mt-4">
        {helpers === null ? (
          !error && <p className="text-text-dim">Loading…</p>
        ) : helpers.length === 0 ? (
          <p className="text-text-dim">No helpers yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {helpers.map((h) => (
              <li key={h.userId} className="flex max-w-md items-center justify-between gap-3 rounded-lg border border-card-border px-3 py-2">
                <span className="font-medium">{h.name}</span>
                <button type="button" onClick={() => remove(h)} disabled={busy} className="text-[12.5px] font-semibold text-accent-red/80 hover:text-accent-red disabled:opacity-50">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="mt-3 text-accent-red">{error}</p>}
    </div>
  );
}
