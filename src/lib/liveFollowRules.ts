// Following a streamer and the go-live alert (lib/liveFollow keeps them): the pure rules. No database,
// no `@/` imports, so tests read it bare.
//
// WHO IS TOLD. A stream that goes live tells its followers only if each of them could find it listed:
// a public stream tells every follower, a clan stream only the followers inside that clan, a link stream
// nobody (its link is the streamer's to hand out). Never someone who switched alerts off (for that
// streamer, or for everyone), never twice inside the cooldown, and never more than a batch at a time.

import type { LiveVisibility } from './liveStreamRules.ts';

/** Reel's Live tab scope for the streams of people you follow (GET /api/reel/live?scope=following). */
export const LIVE_FOLLOW_SCOPE = 'following';

/** user_notices kind of a go-live notice on the site's bell, and where it opens: Live now, followed streams. */
export const LIVE_FOLLOW_NOTICE_KIND = 'live-follow';
export const LIVE_FOLLOW_HREF = '/live?show=following';

/** The most people one person may follow: enough for anyone, small enough that a list is one query. */
export const FOLLOW_MAX = 500;
/** One follower hears about one streamer at most this often: a crash and restart is not a second alert. */
export const ALERT_COOLDOWN_MS = 6 * 60 * 60_000;
/** The most followers one stream start tells (oldest follows first); the rest find it on Live now. */
export const ALERT_BATCH_MAX = 200;
/** Follow and unfollow presses a person may make in a minute. */
export const FOLLOW_TOGGLES_PER_MIN = 20;

export interface AlertFacts {
  visibility: LiveVisibility;
  /** The follower switched alerts off for this streamer. */
  followAlertsOff: boolean;
  /** The follower switched live alerts off for everyone (settings). */
  userAlertsOff: boolean;
  /** When this follower was last told about this streamer (epoch ms), or null. */
  lastAlertMs: number | null;
  /** The follower is inside the stream's clan (asked only for a clan stream). */
  insider: boolean;
  /** The follower is barred from the platform. */
  followerBanned: boolean;
}

/** Whether this follower gets an alert for this stream starting now. */
export function shouldAlert(f: AlertFacts, now: number): boolean {
  if (f.followAlertsOff || f.userAlertsOff || f.followerBanned) return false;
  if (f.visibility === 'link') return false;
  if (f.visibility === 'clan' && !f.insider) return false;
  return f.lastAlertMs == null || now - f.lastAlertMs >= ALERT_COOLDOWN_MS;
}

/** A follow is of someone else, and only while under the cap. */
export function mayFollow(followerId: number, streamerId: number, following: number): { ok: true } | { ok: false; error: string } {
  if (followerId === streamerId) return { ok: false, error: 'That’s you.' };
  if (following >= FOLLOW_MAX) return { ok: false, error: `You follow ${FOLLOW_MAX} people already. Unfollow someone first.` };
  return { ok: true };
}

/** The alert's words: who, and where to watch. No activity: the alert goes out before the delay has passed. */
export function alertText(rsn: string, url: string): { content: string } {
  return { content: `**${rsn}** is live on Anvil. Watch: ${url}\n-# You follow ${rsn}. Turn these off on their page or in Settings, Notifications.` };
}

/** "1 follower", "12 followers". */
export function followersLabel(n: number): string {
  return n === 1 ? '1 follower' : `${n} followers`;
}
