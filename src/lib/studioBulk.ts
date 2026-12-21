import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clips } from '@/db/schema';
import { clipForAction, deleteClip, setClipHidden } from '@/lib/clipFeed';
import { setRecordingVisibility } from '@/lib/recordingAccess';
import { deleteSession } from '@/lib/replaySession';
import type { BulkAction, BulkItem, BulkOutcome, BulkResult } from '@/lib/studioRules';

/**
 * Your studio's bulk edit, the database half (lib/studioRules has the shapes). One item at a time, each by
 * the very checks of its own route: a clip as app/api/clips/:id/manage (hide, show, delete: its owner
 * only; one that is not theirs answers as not there), a recording as app/api/replays/sessions/:id
 * (visibility, delete: scoped to its owner in the query). Nothing is bulk-only: an item that is not
 * yours, not there, or that the action doesn't apply to is skipped.
 */
export async function runBulk(userId: number, action: BulkAction, items: BulkItem[]): Promise<BulkOutcome[]> {
  const out: BulkOutcome[] = [];
  for (const item of items) {
    let result: BulkResult;
    try {
      result = await one(userId, action, item);
    } catch (e) {
      console.error('[studio-bulk]', item.kind, item.id, e);
      result = 'failed';
    }
    out.push({ ...item, result });
  }
  return out;
}

async function one(userId: number, action: BulkAction, item: BulkItem): Promise<BulkResult> {
  if (item.kind === 'clip') {
    if (action.type === 'visibility') return 'skipped';
    if (action.type === 'delete') {
      // As the manage route's DELETE: a posted clip, or one of their own that never posted.
      const clip = (await clipForAction(item.id)) ?? (await db.query.clips.findFirst({ where: and(eq(clips.id, item.id), eq(clips.userId, userId), isNull(clips.removedAt)) })) ?? null;
      if (!clip || clip.userId !== userId) return 'skipped';
      return (await deleteClip(clip)) === 'error' ? 'failed' : 'done';
    }
    const clip = await clipForAction(item.id);
    if (!clip || clip.userId !== userId) return 'skipped';
    await setClipHidden(clip.id, action.type === 'hide');
    return 'done';
  }
  if (action.type === 'hide' || action.type === 'show') return 'skipped';
  if (action.type === 'delete') return (await deleteSession(userId, item.id)) ? 'done' : 'skipped';
  const r = await setRecordingVisibility(userId, item.id, action.visibility, null);
  return r.ok ? 'done' : r.status === 404 ? 'skipped' : 'failed';
}
