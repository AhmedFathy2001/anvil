'use client';

import { useEffect, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import { clanFetch } from '@/lib/clanFetch';

interface View {
  allowed: boolean;
  keepers: { discordId: string; names: string[] }[];
}

const API = '/api/admin/discord/nick-keep';

/** Members keeping their own nickname: allow it or not, and turn it off for one member. */
export default function NickKeepAdmin() {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await clanFetch(API);
      const data = await res.json().catch(() => ({}));
      if (res.ok) setView(data);
      else setError(data.error ?? 'Could not load.');
    })();
  }, []);

  async function put(body: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await clanFetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'That did not save.');
      setView(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!view) return error ? <p className="text-sm text-accent-red">{error}</p> : null;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-card-border-soft bg-brown-dark p-4">
      <Checkbox
        checked={view.allowed}
        disabled={busy}
        onChange={(allowed) => void put({ allowed })}
        label="Let members keep their own nickname"
        description="Members switch it in their settings. Off: sync sets everyone’s nickname to their character names."
      />
      {view.allowed && view.keepers.length > 0 && (
        <div>
          <p className="mb-1.5 text-[12px] text-text-muted">Keeping their own nickname</p>
          <ul className="flex flex-col gap-1.5">
            {view.keepers.map((k) => (
              <li key={k.discordId} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex-1">{k.names.join(', ') || 'Not on your roster'}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void put({ remove: k.discordId })}
                  className="rounded-lg border border-card-border px-3 py-1 text-[12px] text-text-muted hover:text-foreground disabled:opacity-50"
                >
                  Turn off
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="text-sm text-accent-red">{error}</p>}
    </div>
  );
}
