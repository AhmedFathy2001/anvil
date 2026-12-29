'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import LocalTime from '@/components/LocalTime';
import Textarea from '@/components/Textarea';
import { BTN, CARD, send } from './ui';

export interface NoteView {
  id: number;
  body: string;
  author: string | null;
  at: number;
  /** The viewer wrote it, or is platform root. */
  canDelete: boolean;
}

/** Staff's own notes on a clan or a person (lib/staffNotes). Nobody outside Anvil staff sees them. */
export default function StaffNotes({ target, notes, canWrite, maxLength }: { target: { clanId: number } | { playerId: number }; notes: NoteView[]; canWrite: boolean; maxLength: number }) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const res = await send('/api/staff/notes', 'POST', { ...target, body: text });
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    setText('');
    router.refresh();
  }

  async function remove(n: NoteView) {
    if (!(await confirm({ title: 'Delete this note?', body: 'It cannot be brought back.', confirmLabel: 'Delete note', tone: 'danger' }))) return;
    const res = await send(`/api/staff/notes/${n.id}`, 'DELETE');
    if (!res.ok) return notify(res.error, 'error');
    router.refresh();
  }

  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Staff notes</h2>
      <p className="mt-0.5 text-sm text-text-muted">Only Anvil staff can read these.</p>
      {notes.length > 0 && (
        <ul className="mt-3 max-h-80 divide-y divide-card-border overflow-y-auto border-y border-card-border">
          {notes.map((n) => (
            <li key={n.id} className="py-3 text-sm">
              <p className="whitespace-pre-wrap break-words">{n.body}</p>
              <p className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                <span>
                  {n.author ?? 'A deleted login'}, <LocalTime date={new Date(n.at).toISOString()} />
                </span>
                {n.canDelete && (
                  <button type="button" onClick={() => void remove(n)} className="tap-pad hover:text-red-300">
                    Delete
                  </button>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canWrite ? (
        <>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={maxLength} aria-label="Add a note" placeholder="Add a note" className="mt-3 w-full" />
          <button type="button" disabled={busy || !text.trim()} onClick={() => void save()} className={`${BTN} mt-2`}>
            {busy ? 'Saving…' : 'Save note'}
          </button>
        </>
      ) : (
        notes.length === 0 && <p className="mt-3 text-sm text-text-muted">None yet.</p>
      )}
    </section>
  );
}
