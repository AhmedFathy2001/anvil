'use client';

import { useEffect, useState } from 'react';

import Switch from '@/components/Switch';

/**
 * The Discover tips switch (lib/discover): one small tip at a time on the Anvil panel's home page.
 * Saves on change, like every switch in Settings. `recording` false (lib/recordingSwitch off): no word of Anvil Reel.
 */
export default function DiscoverSwitch({ recording = true }: { recording?: boolean }) {
  const [state, setState] = useState<{ on: boolean; hidden: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/me/discover')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setState(j ? { on: !!j.on, hidden: Number(j.hidden) || 0 } : { on: true, hidden: 0 }))
      .catch(() => setState({ on: true, hidden: 0 }));
  }, []);

  async function save(body: { on?: boolean; resetHidden?: true }) {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch('/api/me/discover', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) throw new Error(j?.error ?? 'That didn’t save.');
      setState({ on: !!j.on, hidden: Number(j.hidden) || 0 });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn’t save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:flex-nowrap">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium">Show tips</div>
        <div className="mt-0.5 text-[12.5px] text-text-muted">
          One small tip at a time at the foot of the Anvil panel, {recording ? 'about Anvil Reel and parts of Anvil you haven’t tried' : 'about parts of Anvil you haven’t tried'}. Hide any tip from
          the panel itself.
          {err && <span className="ml-1 text-red-400">{err}</span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {state && state.hidden > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => save({ resetHidden: true })}
            className="text-xs text-text-muted underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
          >
            Show {state.hidden} hidden {state.hidden === 1 ? 'tip' : 'tips'} again
          </button>
        )}
        {state ? (
          <Switch checked={state.on} disabled={busy} onChange={(next) => save({ on: next })}>
            {state.on ? 'On' : 'Off'}
          </Switch>
        ) : (
          <span className="text-xs text-text-muted">Loading…</span>
        )}
      </div>
    </div>
  );
}
