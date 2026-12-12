import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { replayStreams } from '@/db/schema';
import { modRoleFor } from '@/lib/liveClips';
import type { StreamRow } from '@/lib/liveStream';
import { checkHostChange, hostRole, type HostCheck, type HostRole, type HostStreamFacts } from '@/lib/liveHostRules';
import { livePath } from '@/lib/liveViewerRules';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { readLiveVisibility, streamLive, type LiveVisibility } from '@/lib/liveStreamRules';

/**
 * The host's view of their own live stream, the database half (lib/liveHostRules has the rules):
 * who the viewer is to the stream, and the streamer changing its delay or who may watch while it
 * runs. Every fact is read here, on the server; the browser only says what it wants.
 */

/** The streamer, one of their mods, or neither. */
export async function viewerHostRole(s: StreamRow, viewerId: number | null): Promise<HostRole | null> {
  if (viewerId == null) return null;
  return hostRole(viewerId, s.userId, viewerId === s.userId ? null : await modRoleFor(s.userId, viewerId));
}

export async function hostFacts(s: StreamRow, now = Date.now()): Promise<HostStreamFacts> {
  const prefs = await getNotifyPrefs(s.userId);
  return {
    visibility: readLiveVisibility(s.visibility),
    delayS: Math.round(s.delayMs / 1000),
    hasClan: s.clanId != null,
    defaultPublic: prefs.clips.liveVis === 'public',
    live: streamLive(s.endedAt?.getTime() ?? null, s.lastSeenAt.getTime(), now),
  };
}

/** What the watch page hands the host bar (null for everyone else). */
export interface HostView extends HostStreamFacts {
  role: HostRole;
  /** The stream's address to share: the streamer's name when public, else its key. */
  path: string;
}

export async function hostView(s: StreamRow, viewerId: number | null, now = Date.now()): Promise<HostView | null> {
  const role = await viewerHostRole(s, viewerId);
  if (!role) return null;
  return { role, ...(await hostFacts(s, now)), path: livePath(s) };
}

export type HostResult = { ok: true; visibility: LiveVisibility; delayS: number; path: string; raised: boolean } | Exclude<HostCheck, { ok: true }>;

/** The streamer changes their running stream's delay or visibility (POST /api/live/:key/host). */
export async function changeHost(s: StreamRow, actorId: number, body: unknown, now = Date.now()): Promise<HostResult> {
  const facts = await hostFacts(s, now);
  const checked = checkHostChange(await viewerHostRole(s, actorId), facts, body);
  if (!checked.ok) return checked;
  const { visibility = facts.visibility, delayS = facts.delayS } = checked.change;
  if (checked.change.visibility !== undefined || checked.change.delayS !== undefined) {
    await db
      .update(replayStreams)
      .set({ ...(checked.change.visibility !== undefined ? { visibility } : {}), ...(checked.change.delayS !== undefined ? { delayMs: delayS * 1000 } : {}) })
      .where(eq(replayStreams.id, s.id));
  }
  return { ok: true, visibility, delayS, path: livePath({ key: s.key, visibility, rsn: s.rsn }), raised: delayS > facts.delayS };
}
