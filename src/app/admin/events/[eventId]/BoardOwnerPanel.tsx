'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';
import SettingsCard from './settings/SettingsCard';

/**
 * Who runs this board (lib/boardOwner): its owner, a way for the clan's owner to take it over, a way
 * for whoever runs it to hand it on, and the fairness switch that keeps playing staff off it.
 */
export default function BoardOwnerPanel({
  eventId,
  owner,
  candidates,
  ownerOnly: initialOwnerOnly,
  canChange,
  canTake,
}: {
  eventId: number;
  owner: { userId: number; name: string; standIn: boolean } | null;
  candidates: { userId: number; name: string }[];
  ownerOnly: boolean;
  /** Runs it: its owner, or the clan's owner. */
  canChange: boolean;
  /** The clan's owner, on a board someone else runs. */
  canTake: boolean;
}) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [ownerOnly, setOwnerOnly] = useState(initialOwnerOnly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${eventId}/owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError((await res.json().catch(() => ({}))).error ?? 'That didn’t save. Try again.');
        return false;
      }
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function take() {
    const ok = await confirm({
      title: 'Take this board over?',
      body: `You become the person running it${owner && !owner.standIn ? ` instead of ${owner.name}` : ''}. It goes in the clan’s log.`,
      confirmLabel: 'Take it over',
    });
    if (ok) await send({ take: true });
  }

  async function give(value: string) {
    const to = candidates.find((c) => String(c.userId) === value);
    if (!to || to.userId === owner?.userId) return;
    const ok = await confirm({
      title: `Hand this board to ${to.name}?`,
      body: ownerOnly
        ? 'They run it from now on. Only the people running this board can change it, so unless you’re the clan owner or named on it, you’ll see it the way members do.'
        : 'They run it from now on. It goes in the clan’s log.',
      confirmLabel: 'Hand it over',
    });
    if (ok) await send({ give: to.userId });
  }

  async function flip(next: boolean) {
    setOwnerOnly(next);
    if (!(await send({ ownerOnly: next }))) setOwnerOnly(!next);
  }

  const others = candidates.filter((c) => c.userId !== owner?.userId);

  return (
    <SettingsCard
      id="board-owner"
      title="Who runs this board"
      description="Whoever made the board runs it. The clan owner can always see everything and take it over."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] text-text-muted">Run by</div>
            <div className="text-sm font-semibold">
              {owner ? owner.name : 'Nobody yet'}
              {owner?.standIn && <span className="ml-2 text-[12px] font-normal text-text-muted">the clan owner, until someone takes it</span>}
            </div>
          </div>
          {canTake && (
            <button
              type="button"
              disabled={busy}
              onClick={take}
              className="min-h-9 rounded-lg border border-gold/50 px-3.5 text-sm font-semibold text-gold hover:bg-gold/10 disabled:opacity-50"
            >
              Take it over
            </button>
          )}
          {canChange && others.length > 0 && (
            <div className="w-56">
              <Select value="" onChange={give} placeholder="Hand it to…" ariaLabel="Hand this board to" options={others.map((c) => ({ value: String(c.userId), label: c.name }))} disabled={busy} />
            </div>
          )}
        </div>

        <div className="border-t border-card-border/60 pt-4">
          <Switch checked={ownerOnly} onChange={flip} disabled={!canChange || busy} className="!text-sm !text-foreground">
            Only the people running this board
          </Switch>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-text-muted">
            For when your staff are playing. Other staff see the board the way members do: no Manage, no Edit and no
            hidden tiles. The people running it are its owner, the clan owner, and the editors and treasurers named below.
          </p>
        </div>

        {error && <p className="text-[12.5px] text-accent-red">{error}</p>}
      </div>
    </SettingsCard>
  );
}
