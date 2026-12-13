'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import Input from '@/components/Input';
import Switch from '@/components/Switch';
import Textarea from '@/components/Textarea';
import { BODY_MAX, HOW_MAX, TITLE_MAX } from '@/lib/discoverRules';

interface Tip {
  key: string;
  title: string;
  body: string;
  how: string;
  enabled: boolean;
  path: string | null;
  nudge: boolean;
  edited: boolean;
  hiddenBy: number;
}

/** Who each built-in tip is for, in words (the rule itself is lib/discoverRules). */
const FOR: Record<string, string> = {
  'reel-get': 'No Anvil Reel yet',
  'reel-live': 'Has Reel, never went live',
  'reel-clips': 'Has clips or recordings',
  'reel-voice': 'Went live, never set up voice',
  'reel-nudge': 'No Reel, a pet or big drop in the last half hour (at most once a day)',
  profile: 'Everyone',
  hiscores: 'Everyone',
  goals: 'No goals set',
  events: 'Never signed up to an event',
  guides: 'Never opened a gear guide',
  live: 'Never went live',
};

function TipRow({ tip, canWrite }: { tip: Tip; canWrite: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState(tip.title);
  const [body, setBody] = useState(tip.body);
  const [how, setHow] = useState(tip.how);
  const [enabled, setEnabled] = useState(tip.enabled);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = title !== tip.title || body !== tip.body || how !== tip.how || enabled !== tip.enabled;

  async function send(method: 'PUT' | 'DELETE', payload: Record<string, unknown>) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch('/api/staff/discover', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMsg({ ok: false, text: j.error ?? 'That didn’t save.' });
        return;
      }
      setMsg({ ok: true, text: method === 'DELETE' ? 'Back to the built-in words.' : 'Saved.' });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-card-border bg-card-bg p-4">
      <div className="flex flex-wrap items-center gap-2">
        <code className="text-xs text-gold">{tip.key}</code>
        <span className="text-xs text-text-muted">{FOR[tip.key] ?? ''}</span>
        {tip.nudge && <span className="rounded-full border border-card-border px-2 text-[11px] text-text-muted">After a moment</span>}
        {tip.edited && <span className="rounded-full border border-gold-dark px-2 text-[11px] text-gold">Edited</span>}
        <span className="ml-auto text-xs text-text-dim">
          {tip.hiddenBy > 0 ? `Hidden by ${tip.hiddenBy}` : 'Hidden by nobody'}
        </span>
      </div>
      <div className="grid gap-2">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={TITLE_MAX} disabled={!canWrite} className="rounded-lg px-3 py-2 text-sm font-semibold outline-none" />
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={BODY_MAX} rows={2} disabled={!canWrite} className="rounded-lg px-3 py-2 text-sm outline-none" />
        <Input value={how} onChange={(e) => setHow(e.target.value)} maxLength={HOW_MAX} disabled={!canWrite} placeholder="How-to line (optional)" className="rounded-lg px-3 py-2 text-sm outline-none" />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
        <Switch checked={enabled} disabled={!canWrite || busy} onChange={setEnabled}>
          {enabled ? 'On' : 'Off'}
        </Switch>
        {tip.path && <span>Links to {tip.path}</span>}
        <div className="ml-auto flex items-center gap-3">
          {msg && <span className={msg.ok ? 'text-accent-green-light' : 'text-red-400'}>{msg.text}</span>}
          {canWrite && tip.edited && (
            <button type="button" disabled={busy} onClick={() => send('DELETE', { key: tip.key })} className="hover:text-foreground disabled:opacity-50">
              Reset
            </button>
          )}
          {canWrite && (
            <button
              type="button"
              disabled={busy || !dirty}
              onClick={() => send('PUT', { key: tip.key, title, body, how, enabled })}
              className="rounded-lg bg-gold px-3 py-1.5 font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-40"
            >
              Save
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DiscoverClient({ canWrite, tips }: { canWrite: boolean; tips: Tip[] }) {
  return (
    <div className="space-y-3">
      {tips.map((t) => (
        <TipRow key={t.key} tip={t} canWrite={canWrite} />
      ))}
    </div>
  );
}
