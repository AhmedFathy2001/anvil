// Watching together in the Discord Activity (app/activity): what one call is watching.
//
// Each launch of the Activity in a call is one Discord "instance", shared by everyone in that call.
// The thing it is watching (a live stream, a replay, a clip) is kept per instance, and everyone who
// is following the call polls it and switches with it. The first in the call to open it hosts and
// switches it; the host can hand over or let anyone switch, and if the host leaves the call whoever is
// still in it takes over. Discord is asked, with the bot's token, who is in the instance, so nobody
// outside the call can steer it.
//
// Kept in the rate_limits table, like the launch notes (lib/discordActivity): one row per instance,
// the state spelled into the key (lib/discordActivityCallRules encodeCallState), six hours from the last change.

import { and, gt, inArray, isNotNull, like } from 'drizzle-orm';

import { db } from '@/db';
import { clipReplays, rateLimits } from '@/db/schema';
import { hiddenNamesForViewer } from '@/lib/clanInsider';
import { clanFeedClips, publicClipFor, type ClipViewer } from '@/lib/clipFeed';
import { decodeCallState, encodeCallState, isInstanceId, type CallState } from '@/lib/discordActivityCallRules';

export { isInstanceId, maySwitch, parsePick, type CallState, type WatchKind, type WatchPick } from '@/lib/discordActivityCallRules';

const PREFIX = 'activity-call:';
const KEEP_MS = 6 * 60 * 60_000;

const rowPrefix = (instance: string) => `${PREFIX}${instance}:`;
/** The same prefix as a LIKE pattern: '_' in an instance id would otherwise match any character. */
const rowPattern = (instance: string) => `${rowPrefix(instance).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** This call's state: what it watches, its host, and who may switch it. */
export async function callState(instance: string, now = Date.now()): Promise<CallState> {
  const none: CallState = { pick: null, host: null, anyone: false };
  if (!isInstanceId(instance)) return none;
  const [row] = await db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .where(and(like(rateLimits.key, rowPattern(instance)), gt(rateLimits.expiresAt, new Date(now).toISOString())))
    .limit(1);
  return row ? decodeCallState(row.key.slice(rowPrefix(instance).length)) : none;
}

/** Store this call's state, for everyone following it; kept six hours from the last change. */
export async function saveCallState(instance: string, state: CallState, now = Date.now()): Promise<void> {
  const until = new Date(now + KEEP_MS).toISOString();
  await db.transaction(async (tx) => {
    await tx.delete(rateLimits).where(like(rateLimits.key, rowPattern(instance)));
    await tx.insert(rateLimits).values({ key: `${rowPrefix(instance)}${encodeCallState(state)}`, count: 1, expiresAt: until });
  });
}

/**
 * Whether this Discord user is in this Activity instance, asked of Discord with the bot's token:
 * 'yes', 'no' (Discord answered, and they aren't), or 'unknown' (no token, Discord down or refusing).
 */
export async function instanceMember(instance: string, discordId: string): Promise<'yes' | 'no' | 'unknown'> {
  const token = process.env.DISCORD_BOT_TOKEN;
  const appId = process.env.DISCORD_CLIENT_ID;
  if (!token || !appId || !isInstanceId(instance) || !/^\d{5,25}$/.test(discordId)) return 'unknown';
  try {
    const res = await fetch(`https://discord.com/api/v10/applications/${appId}/activity-instances/${encodeURIComponent(instance)}`, {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    // A call that has ended is gone, so everyone has left it.
    if (res.status === 404) return 'no';
    if (!res.ok) return 'unknown';
    const body = (await res.json()) as { users?: unknown };
    if (!Array.isArray(body.users)) return 'unknown';
    return body.users.some((u) => String(u) === discordId) ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}

/** In this instance, on a clear yes from Discord; anything else is a no. */
export async function inInstance(instance: string, discordId: string): Promise<boolean> {
  return (await instanceMember(instance, discordId)) === 'yes';
}

export interface WatchClip {
  id: number;
  rsn: string;
  label: string;
  clan: string | null;
  at: string;
  poster: string;
  /** The video can still be played (it may have expired to make room). */
  video: boolean;
  /** It has a scene replay to watch in 3D. */
  replay: boolean;
}

/**
 * Recent clips from these clans that this viewer may see, newest first (the clan feed's own gates,
 * lib/clipFeed clanFeedClips), each marked with whether its video and its replay can be played.
 */
export async function watchClips(clanIds: readonly number[], viewer: ClipViewer | null, limit = 12): Promise<WatchClip[]> {
  const lists = await Promise.all(
    [...new Set(clanIds)].slice(0, 6).map(async (clanId) => clanFeedClips(clanId, viewer, { before: null, from: null, hidden: await hiddenNamesForViewer(clanId), limit: 6 }).catch(() => [])),
  );
  const all = lists.flat().sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  if (!all.length) return [];
  const withReplay = new Set(
    (await db.select({ id: clipReplays.clipId }).from(clipReplays).where(and(inArray(clipReplays.clipId, all.map((c) => c.id)), isNotNull(clipReplays.data)))).map((r) => r.id),
  );
  return all.map((c) => ({
    id: c.id,
    rsn: c.rsn,
    label: c.title || c.caption[0] || 'A clip',
    clan: c.clan ?? null,
    at: c.at,
    poster: c.poster,
    video: !c.videoExpired,
    replay: withReplay.has(c.id),
  }));
}

/** Whether this viewer may watch one clip (its video or its replay): the clip feed's rule for one clip. */
export async function mayWatchClip(id: number, viewer: ClipViewer | null, replay: boolean): Promise<boolean> {
  if (!(await publicClipFor(id, viewer))) return false;
  if (!replay) return true;
  const [r] = await db.select({ id: clipReplays.clipId }).from(clipReplays).where(and(inArray(clipReplays.clipId, [id]), isNotNull(clipReplays.data))).limit(1);
  return !!r;
}
