'use client';

import { clanFetch } from '@/lib/clanFetch';
import type { ProofAttachmentInput } from '@/lib/proofAttachments';

/** The modal shows what a handler throws — a refused write (finished event, locked editing) used to just do nothing. */
async function throwUnlessOk(res: Response, fallback: string): Promise<void> {
  if (res.ok) return;
  const d = await res.json().catch(() => ({}));
  throw new Error(d.error || fallback);
}

export interface ManualCredit {
  tileId: number;
  teamId: number;
  amount: number;
  imageUrl: string;
  note: string;
  creditPlayerId: number | null;
  durationSeconds?: number;
  itemId?: number;
  attachments?: ProofAttachmentInput[];
}

/**
 * What an event's staff do to its tiles and credits from a board, through the event's own routes
 * (which decide who may). The admin team board and the tile lab both use these; `after` runs once a
 * write lands, so the caller can fetch the board again.
 */
export function boardStaffActions(eventId: number, after: () => Promise<void> | void) {
  const base = `/api/events/${eventId}`;
  return {
    /** Mark a tile done for a team, or take that back. */
    async toggle(teamId: number, tileId: number) {
      const res = await clanFetch(`${base}/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId, tileId }),
      });
      await throwUnlessOk(res, 'That didn’t save.');
      await after();
    },
    /** File a credit by hand (a screenshot, or staff adjusting with none). */
    async submit(data: ManualCredit) {
      const res = await clanFetch(`${base}/submissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      await throwUnlessOk(res, 'Submission failed.');
      await after();
    },
    async remove(submissionId: number, reason: string) {
      const res = await clanFetch(`${base}/submissions?submissionId=${submissionId}&reason=${encodeURIComponent(reason)}`, { method: 'DELETE' });
      await throwUnlessOk(res, 'Could not remove that proof.');
      await after();
    },
    /** Correct one credit's amount in place (the route refuses anyone who may not). */
    async setAmount(submissionId: number, amount: number) {
      const res = await clanFetch(`${base}/submissions?submissionId=${submissionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-amount', amount }),
      });
      await throwUnlessOk(res, 'Could not change that amount.');
      await after();
    },
    /** Link an item set credit to the piece it was. */
    async setItem(submissionId: number, itemId: number) {
      const res = await clanFetch(`${base}/submissions?submissionId=${submissionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-item', itemId }),
      });
      await throwUnlessOk(res, 'Could not link that item.');
      await after();
    },
  };
}
