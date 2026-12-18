'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { clanFetch } from '@/lib/clanFetch';
import { atLeast } from '@/lib/clanRoles';
import { useDialog } from '@/components/Confirm';
import { formatWait } from '@/lib/feeReminderText';
import type { FeeBoard } from '@/lib/feeBoards';

/**
 * "Remind unpaid" and "Close out" for a board still holding entry fees. Shared by the fee list on a
 * creator space's Money page and the Coffer page's "Needs you" rows, so both ask the same questions
 * and say the same things back.
 */
export function useFeeBoardActions(viewerRole: string) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [remindingId, setRemindingId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Treasurer authority, as the route checks it (verifyEventTreasurer). A board-only treasurer
  // whose board this isn't gets a clear refusal from the server.
  const canRemind = atLeast(viewerRole, 'admin') || viewerRole === 'treasurer';
  // Only for a finished board, and only for an admin: this writes money off.
  const canCloseOut = (b: FeeBoard) => b.ended && atLeast(viewerRole, 'admin');

  async function remind(board: FeeBoard) {
    setError(null);
    setNotice(null);
    setRemindingId(board.eventId);
    try {
      const url = `/api/admin/events/${board.eventId}/fees/remind`;
      const preview = await clanFetch(url);
      const p = await preview.json().catch(() => ({}));
      if (!preview.ok) throw new Error(p.error || 'Could not check who to remind.');
      if (p.waitMs > 0) {
        setNotice(`${board.name}: already reminded recently. You can remind again in ${formatWait(p.waitMs)}.`);
        return;
      }
      if (!p.people) {
        setNotice(
          p.unreachable
            ? `${board.name}: nobody unpaid has Discord linked, so there is no one to message.`
            : `${board.name}: nobody still owes a fee.`,
        );
        return;
      }
      const ok = await confirm({
        title: `Remind ${p.people} ${p.people === 1 ? 'person' : 'people'} to pay?`,
        body:
          `The bot sends each of them a Discord DM saying how much they owe for ${board.name} and how to pay. ` +
          (p.unreachable ? `${p.unreachable} more can't be messaged (no Discord linked). ` : '') +
          'You can do this once every 12 hours per event.',
        confirmLabel: 'Send reminders',
        tone: 'gold',
      });
      if (!ok) return;
      const res = await clanFetch(url, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send reminders.');
      setNotice(
        `${board.name}: reminded ${data.sent}.` +
          (data.failed ? ` ${data.failed} couldn't get a DM (not in your Discord, or DMs closed).` : ''),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reminders.');
    } finally {
      setRemindingId(null);
    }
  }

  async function closeOut(board: FeeBoard) {
    const parts = [
      board.unpaid > 0 ? `write off ${board.unpaid} unpaid` : '',
      board.toSign > 0 ? `settle ${board.toSign} already collected` : '',
      board.disputed > 0 ? `write off ${board.disputed} disputed` : '',
    ].filter(Boolean);
    const ok = await confirm({
      title: `Close out ${board.name}?`,
      body: `This will ${parts.join(' and ')}. It cannot be undone in bulk.`,
      confirmLabel: 'Close out',
    });
    if (!ok) return;
    setBusyId(board.eventId);
    setError(null);
    setNotice(null);
    try {
      const res = await clanFetch('/api/admin/fees/close-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: board.eventId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not close those fees.');
      const said: string[] = [];
      if (data.settled) said.push(`${data.settled} settled`);
      if (data.writtenOff) said.push(`${data.writtenOff} written off`);
      setNotice(`${board.name}: ${said.length ? said.join(', ') : 'nothing left to close'}.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close those fees.');
    } finally {
      setBusyId(null);
    }
  }

  return { remind, closeOut, busyId, remindingId, notice, error, canRemind, canCloseOut };
}

/** "3 unpaid, 2 waiting sign-off, 15m gp still out" for a board's fee line. */
export function feeBoardSummary(b: FeeBoard, gp: (n: number) => string): string {
  return [
    b.unpaid > 0 ? `${b.unpaid} unpaid` : null,
    b.toSign > 0 ? `${b.toSign} waiting sign-off` : null,
    b.disputed > 0 ? `${b.disputed} disputed` : null,
    b.outstandingGp > 0 ? `${gp(b.outstandingGp)} gp still out` : null,
  ]
    .filter(Boolean)
    .join(', ');
}
