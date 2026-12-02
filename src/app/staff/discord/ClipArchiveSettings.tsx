'use client';

import { useState } from 'react';

import Input from '@/components/Input';

export interface ClipArchiveStatus {
  guildId: string | null;
  channelIds: string[];
  /** Webhooks stored per channel id. */
  hooks: Record<string, number>;
  keySet: boolean;
  botSet: boolean;
  archived: number;
  waiting: number;
}

const card = 'mb-6 rounded-xl border border-card-border bg-card-bg p-5';
const primary =
  'rounded-lg border border-gold/50 bg-gold/15 px-4 py-2 text-sm font-semibold text-gold-light hover:bg-gold/25 disabled:opacity-50';

async function call(method: 'PUT' | 'POST', body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch('/api/staff/clip-archive', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

/**
 * The clip archive (lib/clipArchive): a private server where every posted clip gets a second copy.
 * Server id, two channel ids, then "Create webhooks".
 */
export default function ClipArchiveSettings({ canWrite, initial }: { canWrite: boolean; initial: ClipArchiveStatus }) {
  const [status, setStatus] = useState(initial);
  const [guildId, setGuildId] = useState(initial.guildId ?? '');
  const [chA, setChA] = useState(initial.channelIds[0] ?? '');
  const [chB, setChB] = useState(initial.channelIds[1] ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await fn());
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      const r = await call('PUT', { guildId, channelIds: [chA, chB].map((c) => c.trim()).filter(Boolean) });
      if (r.data.status) setStatus(r.data.status as ClipArchiveStatus);
      return r.ok ? 'Saved.' : String(r.data.error ?? 'Could not save.');
    });

  const createHooks = () =>
    run(async () => {
      const r = await call('POST', { action: 'create-webhooks' });
      if (r.data.status) setStatus(r.data.status as ClipArchiveStatus);
      return r.ok ? 'Webhooks ready.' : String(r.data.error ?? 'Could not make the webhooks.');
    });

  const total = Object.values(status.hooks).reduce((a, b) => a + b, 0);

  return (
    <section className={card}>
      <h2 className="mb-2 font-semibold">Clip archive</h2>
      <p className="mb-3 text-sm text-text-muted">
        Every posted clip also goes to this server, so it still plays if the clan deletes its channel. Give the bot
        Manage Webhooks, Send Messages, Attach Files and Read Message History in both channels.
      </p>
      {!status.botSet && <p className="mb-2 text-sm text-gold">No bot token on this deployment (DISCORD_BOT_TOKEN).</p>}
      {!status.keySet && <p className="mb-2 text-sm text-gold">Set DISCORD_TOKEN_KEY (32+ characters) to store the webhooks.</p>}
      <div className="grid gap-2">
        <Input value={guildId} onChange={(e) => setGuildId(e.target.value)} placeholder="Archive server id" aria-label="Archive server id" disabled={!canWrite} />
        <Input value={chA} onChange={(e) => setChA(e.target.value)} placeholder="First channel id" aria-label="First archive channel id" disabled={!canWrite} />
        <Input value={chB} onChange={(e) => setChB(e.target.value)} placeholder="Second channel id" aria-label="Second archive channel id" disabled={!canWrite} />
      </div>
      <ul className="mt-3 grid gap-1 text-sm text-text-muted">
        {status.channelIds.length === 0 && <li>No channels saved.</li>}
        {status.channelIds.map((c) => (
          <li key={c}>
            Channel {c}: {status.hooks[c] ?? 0} webhooks
          </li>
        ))}
        {total > 0 && (
          <li>
            Clips with a copy: {status.archived}. Waiting for one: {status.waiting}.
          </li>
        )}
      </ul>
      {canWrite && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void save()} className={primary}>
            Save
          </button>
          <button type="button" disabled={busy || status.channelIds.length === 0} onClick={() => void createHooks()} className={primary}>
            Create webhooks
          </button>
        </div>
      )}
      {msg && <p className="mt-3 text-sm text-text-muted">{msg}</p>}
    </section>
  );
}
