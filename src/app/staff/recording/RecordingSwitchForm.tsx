'use client';

import { useState } from 'react';

import Input from '@/components/Input';
import Switch from '@/components/Switch';

interface State {
  on: boolean;
  stored: boolean | null;
  byDefault: boolean;
  allow: number[];
}

export default function RecordingSwitchForm({ initial, canWrite }: { initial: State; canWrite: boolean }) {
  const [state, setState] = useState(initial);
  const [allowText, setAllowText] = useState(initial.allow.join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(body: { on?: boolean; allow?: string }) {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch('/api/staff/recording', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<State> & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Failed to save');
      const next = { on: !!json.on, stored: json.stored ?? null, byDefault: !!json.byDefault, allow: json.allow ?? [] };
      setState(next);
      setAllowText(next.allow.join(', '));
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const where = state.stored == null ? `Not set here, so this server's default applies (${state.byDefault ? 'on' : 'off'}).` : `Set by staff. This server's default is ${state.byDefault ? 'on' : 'off'}.`;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-card-border bg-card-bg p-5">
        <Switch checked={state.on} onChange={(v) => void save({ on: v })} disabled={saving || !canWrite}>
          <span className="text-sm text-foreground">{state.on ? 'On for everyone' : 'Off for players'}</span>
        </Switch>
        <p className="mt-2 text-xs text-text-muted">{where}</p>
        {!canWrite && <p className="mt-2 text-xs text-text-muted">Only platform root can change this.</p>}
      </section>

      <section className="rounded-2xl border border-card-border bg-card-bg p-5">
        <h2 className="mb-1 flex items-center gap-2 text-base font-semibold text-foreground">
          <span className="h-5 w-1 rounded-full bg-gold" />
          Testers while it&rsquo;s off
        </h2>
        <p className="mb-3 text-xs text-text-muted">
          Anvil user ids (from /staff/people), separated by commas. Platform staff always keep it.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={allowText}
            onChange={(e) => setAllowText(e.target.value)}
            disabled={saving || !canWrite}
            placeholder="12, 345"
            aria-label="Testers' user ids"
            className="max-w-sm flex-1"
          />
          <button
            type="button"
            onClick={() => void save({ allow: allowText })}
            disabled={saving || !canWrite}
            className="rounded border border-gold/50 bg-gold/10 px-3 py-2 text-sm font-semibold text-gold hover:bg-gold/20 disabled:opacity-50"
          >
            Save testers
          </button>
        </div>
      </section>
      {error && <p className="text-xs text-accent-red">{error}</p>}
      {saved && !error && <p className="text-xs text-text-muted">Saved. Other servers pick it up within 30 seconds.</p>}
    </div>
  );
}
