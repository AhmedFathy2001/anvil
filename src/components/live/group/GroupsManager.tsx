'use client';

import { useCallback, useEffect, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { CoStreamSuggestion, MyGroup } from '@/lib/liveGroup';
import { GROUP_KIND_LABELS, groupPath, type GroupKind } from '@/lib/liveGroupRules';

type Loaded = { groups: MyGroup[]; suggest: CoStreamSuggestion[] };

/**
 * Co-stream groups (lib/liveGroup): make a group, ask players in by character name, accept or decline the asks you
 * got. Grouping is only ever by asking and accepting. Someone your tape shows in your party or your instance gets a
 * one-click "Join group with X" (it asks them, or accepts their ask); otherwise "co-stream with them?" suggests who
 * is streaming in the same place from your clan right now.
 */
export default function GroupsManager() {
  const [data, setData] = useState<Loaded | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<GroupKind>('raid');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      clanFetch('/api/live/group', { cache: 'no-store' })
        .then(async (res) => {
          if (res.status === 401) setSignedOut(true);
          else if (res.ok) setData((await res.json()) as Loaded);
        })
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    clanFetch('/api/live/group', { cache: 'no-store' })
      .then(async (res) => {
        if (res.status === 401) setSignedOut(true);
        else if (res.ok) setData((await res.json()) as Loaded);
      })
      .catch(() => undefined);
  }, []);

  const send = useCallback(
    async (path: string, body: unknown) => {
      setBusy(true);
      setError(null);
      try {
        const res = await clanFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = (await res.json().catch(() => ({}))) as { error?: string; key?: string };
        if (!res.ok) setError(j.error ?? 'That didn’t work. Try again.');
        await load();
        return res.ok ? j : null;
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  if (signedOut) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">Sign in to co-stream</h1>
        <p className="mt-2 text-sm text-text-muted">Groups are made by streamers, and every player in one has said yes.</p>
      </main>
    );
  }

  const owned = data?.groups.filter((g) => g.owner) ?? [];
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="flex items-center gap-2">
        <span className="h-5 w-1 bg-gold" />
        <h1 className="font-display text-xl font-semibold">Co-stream groups</h1>
        <BetaTag />
      </div>
      <p className="mt-1 text-sm text-text-muted">A raid team or both sides of a clan vs clan, watched as one scene. You ask players by their character name; each one says yes before they are in.</p>
      {error && (
        <p className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300" role="alert">
          {error}
        </p>
      )}
      {data && data.suggest.length > 0 && (
        <section className="mt-6 rounded-xl border border-card-border bg-card-bg p-4" data-testid="group-suggest">
          <h2 className="text-sm font-semibold">Streaming with you right now</h2>
          <p className="mt-0.5 text-xs text-text-muted">In your party or your instance, or from your clan in the same place. Nobody joins until they say yes.</p>
          <ul className="mt-3 flex flex-col gap-2">
            {data.suggest.map((s) => (
              <li key={s.userId} className="flex items-center gap-3 text-sm" data-testid={s.match ? 'group-suggest-match' : undefined}>
                <span className="flex-1">
                  {s.match ? (
                    <>
                      {s.name}
                      <span className="text-text-muted">{s.asked ? ' asked you to co-stream.' : s.match === 'party' ? ' is in your party.' : ' is in your instance.'}</span>
                    </>
                  ) : (
                    <>Co-stream with {s.name}?</>
                  )}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  className={
                    s.match
                      ? 'rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50'
                      : 'rounded-lg border border-gold/50 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10 disabled:opacity-50'
                  }
                  onClick={async () => {
                    if (s.match) {
                      await send('/api/live/group/join', { userId: s.userId });
                      return;
                    }
                    const key = owned[0]?.key ?? (await send('/api/live/group', { title: 'Raid team', kind: 'raid' }))?.key;
                    if (key) await send(`/api/live/group/${key}`, { action: 'invite', name: s.name });
                  }}
                >
                  {s.match ? `Join group with ${s.name}` : 'Ask'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="mt-6 rounded-xl border border-card-border bg-card-bg p-4">
        <h2 className="text-sm font-semibold">New group</h2>
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await send('/api/live/group', { title, kind })) setTitle('');
          }}
        >
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Iron Forge raid team" maxLength={60} aria-label="Group name" className="sm:flex-1" />
          <Select value={kind} onChange={(v) => setKind(v === 'cvc' ? 'cvc' : 'raid')} options={[{ value: 'raid', label: GROUP_KIND_LABELS.raid }, { value: 'cvc', label: GROUP_KIND_LABELS.cvc }]} ariaLabel="Kind" className="sm:w-44" />
          <button type="submit" disabled={busy || !title.trim()} className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark disabled:opacity-50">
            Make group
          </button>
        </form>
      </section>
      <section className="mt-6 flex flex-col gap-3">
        {data?.groups.map((g) => (
          <GroupCard key={g.key} g={g} busy={busy} send={send} />
        ))}
        {data && !data.groups.length && <p className="text-sm text-text-muted">No groups yet.</p>}
      </section>
    </main>
  );
}

function GroupCard({ g, busy, send }: { g: MyGroup; busy: boolean; send: (path: string, body: unknown) => Promise<unknown> }) {
  const [name, setName] = useState('');
  const [side, setSide] = useState('0');
  const path = `/api/live/group/${g.key}`;
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4" data-testid="group-card">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{g.title}</h3>
        <span className="text-xs text-text-muted">{GROUP_KIND_LABELS[g.kind]}</span>
        <div className="ml-auto flex items-center gap-2">
          {g.pending ? (
            <>
              <button type="button" disabled={busy} onClick={() => send(path, { action: 'accept' })} className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50">
                Accept
              </button>
              <button type="button" disabled={busy} onClick={() => send(path, { action: 'leave' })} className="rounded-lg border border-card-border px-3 py-1.5 text-xs text-text-muted hover:text-foreground disabled:opacity-50">
                Decline
              </button>
            </>
          ) : (
            <>
              <ClanLink href={groupPath(g.key)} className="rounded-lg border border-gold/50 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10">
                Open group view
              </ClanLink>
              <button type="button" disabled={busy} onClick={() => send(path, { action: 'leave' })} className="rounded-lg border border-card-border px-3 py-1.5 text-xs text-text-muted hover:text-foreground disabled:opacity-50">
                {g.owner ? 'End group' : 'Leave'}
              </button>
            </>
          )}
        </div>
      </div>
      <ul className="mt-3 flex flex-wrap gap-2">
        {g.members.map((m) => (
          <li key={m.userId} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${m.accepted ? 'border-card-border' : 'border-dashed border-card-border text-text-muted'}`}>
            {g.kind === 'cvc' && <span className={`h-2 w-2 rounded-full ${m.side ? 'bg-[#9fc6e8]' : 'bg-[#e3b38a]'}`} aria-label={m.side ? 'Side 2' : 'Side 1'} />}
            {m.name}
            {!m.accepted && <span>(asked)</span>}
            {g.owner && m.userId !== g.ownerUserId && (
              <button type="button" disabled={busy} onClick={() => send(path, { action: 'remove', userId: m.userId })} aria-label={m.accepted ? `Take ${m.name} out` : `Take back the ask to ${m.name}`} className="ml-0.5 text-text-muted hover:text-foreground">
                &times;
              </button>
            )}
          </li>
        ))}
      </ul>
      {g.owner && (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={async (e) => {
            e.preventDefault();
            await send(path, { action: 'invite', name, side: Number(side) });
            setName('');
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Character name" maxLength={12} aria-label="Character name to ask" className="sm:flex-1" />
          {g.kind === 'cvc' && <Select value={side} onChange={setSide} options={[{ value: '0', label: 'Side 1' }, { value: '1', label: 'Side 2' }]} ariaLabel="Side" className="sm:w-32" />}
          <button type="submit" disabled={busy || !name.trim()} className="rounded-lg border border-gold/50 px-4 py-2 text-sm font-semibold text-gold hover:bg-gold/10 disabled:opacity-50">
            Ask to co-stream
          </button>
        </form>
      )}
    </div>
  );
}
