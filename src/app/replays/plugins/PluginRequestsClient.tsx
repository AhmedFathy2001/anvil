'use client';

import { useRef, useState } from 'react';

import Input from '@/components/Input';
import Select from '@/components/Select';
import Textarea from '@/components/Textarea';
import { clanFetch } from '@/lib/clanFetch';
import {
  PLUGIN_NAME_MAX,
  PLUGIN_REQUEST_STATUSES,
  PLUGIN_REQUEST_STATUS_LABELS,
  PLUGIN_WANT_MAX,
  sortPluginRequests,
  type PluginRequestRow,
  type PluginRequestStatus,
} from '@/lib/pluginRequestRules';

const STATUS_TONE: Record<PluginRequestStatus, string> = {
  open: 'border-card-border text-text-muted',
  planned: 'border-gold/45 bg-gold/10 text-gold',
  in_progress: 'border-blue-400/40 bg-blue-400/10 text-blue-300',
  resolved: 'border-green-400/40 bg-green-400/10 text-green-300',
  closed: 'border-card-border text-text-dim',
};

/** The queue: the ask form, then each request with its vote button (and, for staff, where it stands). */
export default function PluginRequestsClient({ initial, staff }: { initial: PluginRequestRow[]; staff: boolean }) {
  const [rows, setRows] = useState(initial);
  const [name, setName] = useState('');
  const [want, setWant] = useState('');
  const [shot, setShot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return setMsg({ ok: false, text: 'Images only.' });
    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    const res = await clanFetch('/api/feedback/upload', { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok && typeof data.url === 'string') setShot(data.url);
    else setMsg({ ok: false, text: data.error || 'Could not upload that image.' });
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await clanFetch('/api/plugin-requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, want, shot }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: data.error || 'That didn’t send. Try again.' });
    if (Array.isArray(data.requests)) setRows(data.requests);
    setName('');
    setWant('');
    setShot(null);
    setMsg({ ok: true, text: data.existing ? 'Someone asked for that one already, so it got your vote.' : 'Thanks, it’s on the list with your vote.' });
  }

  async function vote(id: number) {
    const res = await clanFetch(`/api/feedback/${id}/vote`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg({ ok: false, text: data.error || 'Your vote didn’t count. Try again.' });
    setRows((rs) => sortPluginRequests(rs.map((r) => (r.id === id ? { ...r, voted: !!data.voted, votes: r.votes + (data.voted ? 1 : -1) } : r))));
  }

  async function mark(id: number, status: PluginRequestStatus) {
    const res = await clanFetch(`/api/plugin-requests/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) });
    if (!res.ok) return setMsg({ ok: false, text: 'That status didn’t save.' });
    setRows((rs) => sortPluginRequests(rs.map((r) => (r.id === id ? { ...r, status } : r))));
  }

  return (
    <>
      <form onSubmit={ask} className="mb-8 rounded-xl border border-card-border bg-card-bg p-4" data-testid="plugin-request-form">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <span className="h-5 w-1 rounded-full bg-gold" />
          Request a plugin
        </h2>
        <label htmlFor="pr-name" className="block text-xs text-text-muted">
          Plugin name
        </label>
        <Input id="pr-name" value={name} maxLength={PLUGIN_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="NPC Indicators" className="mt-1" required />
        <label htmlFor="pr-want" className="mt-3 block text-xs text-text-muted">
          What should replays show from it?
        </label>
        <Textarea
          id="pr-want"
          value={want}
          maxLength={PLUGIN_WANT_MAX}
          onChange={(e) => setWant(e.target.value)}
          rows={3}
          placeholder="The coloured tiles and outlines it draws on the NPCs I picked."
          className="mt-1"
          required
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="rounded-lg border border-card-border px-3 py-1.5 text-sm hover:border-gold/50 hover:text-gold disabled:opacity-50"
          >
            {shot ? 'Change screenshot' : 'Add a screenshot (optional)'}
          </button>
          {shot && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shot} alt="Your screenshot" className="h-12 rounded border border-card-border" />
          )}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => void upload(e.target.files?.[0])} />
          <button type="submit" disabled={busy || name.trim().length < 2 || want.trim().length < 5} className="ml-auto rounded-lg bg-gold px-4 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50">
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
        {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-green-300' : 'text-accent-red'}`}>{msg.text}</p>}
      </form>

      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing asked for yet. Be the first.</p>
      ) : (
        <ul className="space-y-2" data-testid="plugin-request-list">
          {rows.map((r) => (
            <li key={r.id} className="flex gap-3 rounded-xl border border-card-border bg-card-bg p-3">
              <button
                type="button"
                onClick={() => void vote(r.id)}
                aria-pressed={r.voted}
                title={r.voted ? 'Take your vote back' : 'Vote for this'}
                className={`flex w-14 shrink-0 flex-col items-center justify-center rounded-lg border py-1.5 text-xs transition-colors ${r.voted ? 'border-gold/60 bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:border-gold/40 hover:text-gold'}`}
              >
                <span aria-hidden>▲</span>
                <span className="text-base font-semibold tabular-nums">{r.votes}</span>
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-foreground">{r.name}</p>
                  <span className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] ${STATUS_TONE[r.status]}`}>{PLUGIN_REQUEST_STATUS_LABELS[r.status]}</span>
                  {staff && (
                    <Select
                      value={r.status}
                      onChange={(v) => void mark(r.id, v as PluginRequestStatus)}
                      options={PLUGIN_REQUEST_STATUSES.map((s) => ({ value: s, label: PLUGIN_REQUEST_STATUS_LABELS[s] }))}
                      ariaLabel={`Where ${r.name} stands`}
                      className="ml-auto w-36"
                    />
                  )}
                </div>
                <p className="mt-1 whitespace-pre-line break-words text-sm text-text-muted">{r.want}</p>
                {r.shot && (
                  <a href={r.shot} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={r.shot} alt={`Screenshot for ${r.name}`} className="max-h-40 rounded border border-card-border" loading="lazy" />
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
