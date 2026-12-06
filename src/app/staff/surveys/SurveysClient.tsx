'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import CopyLinkButton from '@/components/CopyLinkButton';
import LocalTime from '@/components/LocalTime';

interface Row {
  id: number;
  slug: string;
  title: string;
  status: string;
  closesAt: string | null;
  createdAt: string;
  responses: number;
  completed: number;
}

export const STATUS_CLS: Record<string, string> = {
  draft: 'bg-brown-light text-text-muted',
  open: 'bg-accent-green/15 text-accent-green-light',
  closed: 'bg-gold/15 text-gold',
};

export default function SurveysClient() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/staff/surveys')
      .then((r) => r.json())
      .then((d) => setRows(d.items ?? []))
      .catch(() => setRows([]));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await fetch('/api/staff/surveys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error || 'Could not create it.');
    router.push(`/staff/surveys/${data.id}?tab=questions`);
  }

  return (
    <div className="space-y-6">
      <form onSubmit={create} className="flex flex-wrap gap-2 rounded-xl border border-card-border bg-card-bg p-4">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="New survey title, e.g. Winter check-in" className="min-w-[220px] flex-1" aria-label="New survey title" />
        <button type="submit" disabled={busy || !title.trim()} className="rounded-lg border border-gold/40 bg-gold/15 px-4 py-2 text-sm font-semibold text-gold hover:bg-gold/25 disabled:opacity-50">
          {busy ? 'Creating…' : 'Create survey'}
        </button>
        {error && <p className="w-full text-sm text-accent-red">{error}</p>}
        <p className="w-full text-xs text-text-dim">Starts as a draft with a few starter questions to edit. Nobody can answer until you open it.</p>
      </form>

      {rows === null ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-text-muted">No surveys yet.</p>
      ) : (
        <div className="divide-y divide-card-border-soft rounded-xl border border-card-border bg-card-bg">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <ClanLink href={`/staff/surveys/${r.id}`} className="font-semibold text-gold hover:text-gold-light">
                  {r.title}
                </ClanLink>
                <p className="text-xs text-text-dim">
                  /survey/{r.slug}. Created <LocalTime date={r.createdAt} format="date" />.
                </p>
              </div>
              <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_CLS[r.status] ?? STATUS_CLS.draft}`}>{r.status}</span>
              <span className="text-sm text-text-muted">
                {r.responses} {r.responses === 1 ? 'answer' : 'answers'}
                {r.responses > r.completed ? `, ${r.completed} finished` : ''}
              </span>
              {r.status !== 'draft' && <CopyLinkButton path={`/survey/${r.slug}`} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
