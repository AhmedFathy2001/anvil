'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';
import SettingsCard from './settings/SettingsCard';

/**
 * A board's organizer (lib/boardOwner): who it is, a way for the clan's owner to step in, a way
 * for the organizer to hand it on, and the switch that hides its tiles from playing staff.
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
      title: 'Organize this board yourself?',
      body: `You become its organizer${owner && !owner.standIn ? ` instead of ${owner.name}` : ''}. It goes in the clan’s log.`,
      confirmLabel: 'Make me organizer',
    });
    if (ok) await send({ take: true });
  }

  async function give(value: string) {
    const to = candidates.find((c) => String(c.userId) === value);
    if (!to || to.userId === owner?.userId) return;
    const ok = await confirm({
      title: `Make ${to.name} the organizer?`,
      body: ownerOnly
        ? 'The tiles are hidden from other staff, so unless you’re the clan owner or one of its tile editors, you’ll see them the way members do. It goes in the clan’s log.'
        : 'The board shows them as its organizer from now on. It goes in the clan’s log.',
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
      title="Organizer"
      description="The board belongs to the clan. Its organizer is the person putting it together, shown as “Organized by” on the board. The clan owner can always step in."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] text-text-muted">Organized by</div>
            <div className="text-sm font-semibold">
              {owner ? owner.name : 'Nobody yet'}
              {owner?.standIn && <span className="ml-2 text-[12px] font-normal text-text-muted">the clan owner, until someone else organizes it</span>}
            </div>
          </div>
          {canTake && (
            <button
              type="button"
              disabled={busy}
              onClick={take}
              className="min-h-9 rounded-lg border border-gold/50 px-3.5 text-sm font-semibold text-gold hover:bg-gold/10 disabled:opacity-50"
            >
              Make me organizer
            </button>
          )}
          {canChange && others.length > 0 && (
            <div className="w-56">
              <Select value="" onChange={give} placeholder="Hand it to…" ariaLabel="Hand organizing this board to" options={others.map((c) => ({ value: String(c.userId), label: c.name }))} disabled={busy} />
            </div>
          )}
        </div>

        <div className="border-t border-card-border/60 pt-4">
          <Switch checked={ownerOnly} onChange={flip} disabled={!canChange || busy} className="!text-sm !text-foreground">
            Hide the tiles from other staff
          </Switch>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-text-muted">
            For when your staff are playing. Other staff see the tiles the way members do: nothing before the reveal, no
            missions before they drop, and no tile editor. Teams, sign-ups, fees and proofs work as usual. The organizer,
            the clan owner and the tile editors named below still see everything.
          </p>
        </div>

        {error && <p className="text-[12.5px] text-accent-red">{error}</p>}
      </div>
    </SettingsCard>
  );
}
