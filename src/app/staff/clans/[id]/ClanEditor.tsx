'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import { useDialog } from '@/components/Confirm';
import { clanBasePath } from '@/lib/clanScopedPaths';

/**
 * The clan's name and address (staff), and deleting it outright (root).
 */
export default function ClanEditor({
  clan,
  canDelete,
}: {
  clan: { id: number; name: string; slug: string; kind?: string | null; events: number; members: number; renewing?: string | null };
  canDelete: boolean;
}) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const [name, setName] = useState(clan.name);
  const [slug, setSlug] = useState(clan.slug);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmSlug, setConfirmSlug] = useState('');
  const [reason, setReason] = useState('');

  const nameChanged = name.trim() !== clan.name;
  const slugChanged = slug.trim().toLowerCase() !== clan.slug;

  async function save() {
    if (slugChanged) {
      const ok = await confirm({
        title: `Move ${clan.name} to ${clanBasePath({ slug: slug.trim().toLowerCase(), kind: clan.kind })}?`,
        body: `The address becomes ${clanBasePath({ slug: slug.trim().toLowerCase(), kind: clan.kind })}. Old links to ${clanBasePath(clan)} keep reaching it, and no other clan can take that address.`,
        confirmLabel: 'Change address',
        tone: 'danger',
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = {};
      if (nameChanged) body.name = name;
      if (slugChanged) body.slug = slug;
      const res = await fetch(`/api/staff/clans/${clan.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? `Failed (${res.status})`);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `Delete ${clan.name} for good?`,
      body: `This removes the clan and what it ran: ${clan.events} event(s) with their boards, proofs and teams, its staff, settings, weeklies and guides. Its ${clan.members} member(s) are unlinked, not deleted: their accounts, characters and stats stay on Anvil. The address ${clanBasePath(clan)} is retired for good. It cannot be undone; archiving is the reversible option.${clan.renewing ? ` Its plan still renews on Gumroad (membership ${clan.renewing}): deleting the clan does not stop the charges, so cancel or refund it there by hand.` : ''}`,
      confirmLabel: 'Delete clan',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/staff/clans/${clan.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: confirmSlug, reason, ackRenewing: !!clan.renewing }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? `Failed (${res.status})`);
        return;
      }
      notify(`${clan.name} deleted. It is recorded in the platform log.`);
      router.push('/staff/clans');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-card-border bg-card-bg p-4 sm:p-5">
        <h2 className="mb-3 text-lg font-semibold">Name and address</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Name
            <Input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} maxLength={80} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            Address, after {clanBasePath({ slug: '', kind: clan.kind })}
            <Input value={slug} onChange={(e) => setSlug(e.target.value)} disabled={busy} maxLength={32} />
          </label>
        </div>
        {slugChanged && (
          <p className="mt-2 text-xs text-yellow-400">The old address keeps working for this clan and is never given to another.</p>
        )}
        <div className="mt-3 flex items-center gap-3">
          <button
            onClick={save}
            disabled={busy || (!nameChanged && !slugChanged) || !name.trim() || !slug.trim()}
            className="rounded-lg bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark disabled:opacity-40"
          >
            Save
          </button>
          {(nameChanged || slugChanged) && (
            <button
              onClick={() => {
                setName(clan.name);
                setSlug(clan.slug);
              }}
              disabled={busy}
              className="text-sm text-text-muted hover:text-gold"
            >
              Undo
            </button>
          )}
        </div>
      </div>

      {canDelete && (
        <div className="rounded-xl border border-accent-red/40 bg-card-bg p-4">
          <div className="text-sm font-semibold text-accent-red">Delete this clan</div>
          <p className="mt-1 text-xs text-text-muted">
            Removes the clan and what it ran. Members are unlinked, not deleted: their accounts, characters and stats stay on Anvil. To put it away
            and keep its data, archive it instead.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              Why (kept in the platform log)
              <Input value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} maxLength={500} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              <span>Type <span className="font-mono text-foreground">{clan.slug}</span> to confirm</span>
              <Input value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} disabled={busy} />
            </label>
          </div>
          <button
            onClick={remove}
            disabled={busy || confirmSlug.trim() !== clan.slug || !reason.trim()}
            className="mt-3 rounded-lg border border-accent-red px-3 py-1.5 text-sm font-semibold text-accent-red hover:bg-accent-red/10 disabled:opacity-40"
          >
            Delete clan
          </button>
        </div>
      )}

      {error && <p className="text-sm text-accent-red">{error}</p>}
    </div>
  );
}
