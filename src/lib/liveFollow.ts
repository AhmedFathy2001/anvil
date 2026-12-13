import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, liveFollows, players, replayStreams, userNotices, users } from '@/db/schema';
import { isRealDiscordId } from '@/lib/anvilDiscordRoles';
import { sharedBotToken } from '@/lib/discord-roles';
import { mayWatch, streamByKey } from '@/lib/liveStream';
import { ALERT_BATCH_MAX, ALERT_COOLDOWN_MS, LIVE_FOLLOW_NOTICE_KIND, alertText, mayFollow, shouldAlert } from '@/lib/liveFollowRules';
import { readLiveVisibility } from '@/lib/liveStreamRules';
import { livePath } from '@/lib/liveViewerRules';
import { log } from '@/lib/logger';
import { recordingOn, recordingSwitchOn } from '@/lib/recordingSwitch';
import { sendDm } from '@/lib/onboardingNudge';
import { absoluteUrl } from '@/lib/seo';
import { mayReach } from '@/lib/welcomeDm';

/**
 * Following a streamer, the database half (lib/liveFollowRules has the rules). A follow is login to
 * login: whichever character the streamer goes live on, their followers hear. The alert is a Discord DM
 * through Anvil's own bot; the site itself shows followed streams first on Live now and counts them on
 * the rail. Reel's Live tab reads followedStreamerIds for its Following scope.
 */

export interface FollowState {
  following: boolean;
  alerts: boolean;
  followers: number;
}

export async function followState(viewerId: number | null, streamerId: number): Promise<FollowState> {
  const [[mine], [{ n }]] = await Promise.all([
    viewerId == null
      ? Promise.resolve([] as { alerts: boolean }[])
      : db.select({ alerts: liveFollows.alerts }).from(liveFollows).where(and(eq(liveFollows.followerId, viewerId), eq(liveFollows.streamerId, streamerId))).limit(1),
    db.select({ n: sql<number>`count(*)::int` }).from(liveFollows).where(eq(liveFollows.streamerId, streamerId)),
  ]);
  return { following: !!mine, alerts: mine?.alerts ?? false, followers: n };
}

export type FollowWrite = { ok: true; state: FollowState } | { ok: false; status: number; error: string };

/** Follow (with alerts on) or unfollow. Following someone already followed keeps their alert choice. */
export async function setFollow(followerId: number, streamerId: number, on: boolean): Promise<FollowWrite> {
  if (on) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(liveFollows).where(eq(liveFollows.followerId, followerId));
    const ok = mayFollow(followerId, streamerId, n);
    if (!ok.ok) return { ok: false, status: 400, error: ok.error };
    await db.insert(liveFollows).values({ followerId, streamerId }).onConflictDoNothing();
  } else {
    await db.delete(liveFollows).where(and(eq(liveFollows.followerId, followerId), eq(liveFollows.streamerId, streamerId)));
  }
  return { ok: true, state: await followState(followerId, streamerId) };
}

/** The bell on one follow: alerts for this streamer on or off. Nothing when they don't follow them. */
export async function setFollowAlerts(followerId: number, streamerId: number, alerts: boolean): Promise<FollowWrite> {
  const rows = await db
    .update(liveFollows)
    .set({ alerts })
    .where(and(eq(liveFollows.followerId, followerId), eq(liveFollows.streamerId, streamerId)))
    .returning({ a: liveFollows.alerts });
  if (!rows.length) return { ok: false, status: 404, error: 'You don’t follow them.' };
  return { ok: true, state: await followState(followerId, streamerId) };
}

/** Everyone's switch (Settings, Notifications). */
export async function setLiveAlerts(userId: number, on: boolean): Promise<void> {
  await db.update(users).set({ liveAlerts: on }).where(eq(users.id, userId));
}

/**
 * The logins this person follows, newest follow first. Reel's Live tab (scope=following) and the site's
 * Live now page list only what each stream's own rule lets this viewer see (lib/liveStreamRules listable).
 */
export async function followedStreamerIds(userId: number): Promise<number[]> {
  const rows = await db.select({ id: liveFollows.streamerId }).from(liveFollows).where(eq(liveFollows.followerId, userId)).orderBy(desc(liveFollows.createdAt));
  return rows.map((r) => r.id);
}

/** The clans a login sits in now (any of its characters, member or guest seat; not an event seat). */
async function clansOfUsers(userIds: number[]): Promise<Map<number, Set<number>>> {
  const out = new Map<number, Set<number>>();
  if (!userIds.length) return out;
  const rows = await db
    .select({ userId: users.id, clanId: clanMemberships.clanId })
    .from(users)
    .innerJoin(accounts, eq(accounts.playerId, users.playerId))
    .innerJoin(clanMemberships, eq(clanMemberships.accountId, accounts.id))
    .where(and(inArray(users.id, userIds), isNull(clanMemberships.leftAt), sql`${clanMemberships.kind} <> 'event'`));
  for (const r of rows) {
    const set = out.get(r.userId) ?? new Set<number>();
    set.add(r.clanId);
    out.set(r.userId, set);
  }
  return out;
}

/**
 * A stream just opened: tell the followers who may see it (lib/liveFollowRules shouldAlert), on the
 * site's bell and by Discord DM. Each alert
 * is claimed first (last_alert_at moved only if the cooldown has passed), so two copies of the site or
 * a quick restart never send two. Never throws.
 */
/** Returns how many followers were told (on the site; by DM too where Discord could reach them). */
export async function alertFollowers(streamKey: string, now = Date.now()): Promise<number> {
  try {
    const s = await streamByKey(streamKey);
    if (!s || s.ownerHidden || s.endedAt || s.hiddenAt) return 0;
    // Recording off for the streamer (lib/recordingSwitch): no go-live alerts.
    if (!(await recordingOn(s.userId))) return 0;
    const visibility = readLiveVisibility(s.visibility);
    if (visibility === 'link') return 0;
    let rows = await db
      .select({
        followerId: liveFollows.followerId,
        followAlerts: liveFollows.alerts,
        lastAlertAt: liveFollows.lastAlertAt,
        userAlerts: users.liveAlerts,
        banned: users.banned,
        discordId: users.discordId,
        isOwner: users.isOwner,
        platformRole: users.platformRole,
      })
      .from(liveFollows)
      .innerJoin(users, eq(users.id, liveFollows.followerId))
      .where(and(eq(liveFollows.streamerId, s.userId), eq(liveFollows.alerts, true), eq(users.liveAlerts, true), eq(users.banned, false)))
      .orderBy(liveFollows.createdAt)
      .limit(ALERT_BATCH_MAX * 2);
    // While the switch is off, only followers who keep the module (staff, testers) hear: nobody else is sent to a page they can't open.
    if (!(await recordingSwitchOn())) {
      const keep = await Promise.all(rows.map((r) => recordingOn(r.followerId)));
      rows = rows.filter((_, i) => keep[i]);
    }
    const clans = visibility === 'clan' ? await clansOfUsers(rows.map((r) => r.followerId)) : new Map<number, Set<number>>();
    const due = rows
      .filter((r) =>
        shouldAlert(
          {
            visibility,
            followAlertsOff: !r.followAlerts,
            userAlertsOff: !r.userAlerts,
            lastAlertMs: r.lastAlertAt?.getTime() ?? null,
            insider: s.clanId != null && !!clans.get(r.followerId)?.has(s.clanId),
            followerBanned: r.banned,
          },
          now,
        ),
      )
      .slice(0, ALERT_BATCH_MAX);
    if (!due.length) return 0;
    const claimed = await db
      .update(liveFollows)
      .set({ lastAlertAt: new Date(now) })
      .where(
        and(
          eq(liveFollows.streamerId, s.userId),
          inArray(
            liveFollows.followerId,
            due.map((r) => r.followerId),
          ),
          or(isNull(liveFollows.lastAlertAt), lt(liveFollows.lastAlertAt, new Date(now - ALERT_COOLDOWN_MS))),
        ),
      )
      .returning({ followerId: liveFollows.followerId });
    if (!claimed.length) return 0;
    // On the site: the bell (a personal notice), opening Live now on the streams they follow.
    const at = new Date(now).toISOString();
    await db.insert(userNotices).values(claimed.map((c) => ({ userId: c.followerId, kind: LIVE_FOLLOW_NOTICE_KIND, refId: s.id, title: `${s.rsn} is live`, body: `${s.rsn} went live on Anvil.`, createdAt: at })));
    // On Discord: a DM from Anvil's bot, to those it can reach.
    const token = sharedBotToken();
    if (!token) return claimed.length;
    const body = alertText(s.rsn, absoluteUrl(livePath({ key: s.key, visibility, rsn: s.rsn })));
    const byId = new Map(due.filter((r) => isRealDiscordId(r.discordId) && mayReach({ isOwner: r.isOwner, platformRole: r.platformRole ?? 'none' })).map((r) => [r.followerId, r.discordId!]));
    // One at a time: Discord's own rate limits, and a stream start is never urgent to the second.
    for (const c of claimed) {
      const id = byId.get(c.followerId);
      if (!id) continue;
      await sendDm(token, id, body).catch(() => false);
    }
    return claimed.length;
  } catch (err) {
    log.warn('live-follow.alert', { streamKey }, err);
    return 0;
  }
}

export interface StreamerRef {
  userId: number;
  accountId: number;
  rsn: string;
}

/**
 * A streamer by their character's name (/live/<name> when they aren't live): a verified character the
 * login holds, that has streamed before (the login that streamed it last). Null otherwise.
 */
export async function streamerByName(name: string): Promise<StreamerRef | null> {
  const rsnKey = name.replace(/-/g, ' ').trim().toLowerCase().replace(/[\s_]+/g, ' ');
  if (!rsnKey) return null;
  const [row] = await db
    .select({ userId: replayStreams.userId, accountId: accounts.id, rsn: accounts.rsn })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    // clan-scope: global -- a streamer's own character, by its verified name.
    .where(and(eq(accounts.rsnNormalized, rsnKey), sql`${accounts.verifiedAt} is not null`, eq(users.playerId, accounts.playerId), eq(users.banned, false)))
    .orderBy(desc(replayStreams.startedAt))
    .limit(1);
  return row ?? null;
}

/**
 * A streamer by name, only for a viewer who may watch one of their listed streams (public, or clan for
 * the clan's own people; a link stream never counts, its key is its secret). Anyone else gets null, the
 * same as a name that never streamed, so a clan-only or link-only streamer can't be found by name.
 */
export async function watchableStreamerByName(name: string, viewerId: number | null, insider: (clanId: number) => Promise<boolean>): Promise<StreamerRef | null> {
  const ref = await streamerByName(name);
  if (!ref) return null;
  const rows = await db
    .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .where(and(eq(replayStreams.userId, ref.userId), eq(replayStreams.accountId, ref.accountId), inArray(replayStreams.visibility, ['public', 'clan'])))
    .orderBy(desc(replayStreams.startedAt))
    .limit(10);
  for (const r of rows) {
    if (await mayWatch({ ...r.s, rsn: r.rsn, ownerHidden: !!r.pBanned }, viewerId, insider)) return ref;
  }
  return null;
}
