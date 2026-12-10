import { listable, readLiveVisibility, streamLive, type LiveVisibility } from '@/lib/liveStreamRules';
import { SESSION_RAIDS, sessionName } from '@/lib/replaySessionRules';

/**
 * The Replays home (/replays) and the Live now page (/live), the rules (lib/replayHome has the
 * database half). Who sees which stream on a list, in what order, and how a row reads. Pure.
 */

/** One running stream as a list reads it, before the viewer's own gate. */
export interface LiveListFacts {
  visibility: string;
  /** The clan the stream was started in, if any. */
  clanId: number | null;
  /** The streamer is banned from the platform (players or users), or their character was erased. */
  ownerHidden: boolean;
}

/**
 * Whether this stream goes on the viewer's Live now page: public ones for everyone, a clan's own
 * only to someone inside that clan, link streams never (their address is the only way in), and
 * nothing of a hidden streamer. `insiderOf`: the clans the viewer is inside.
 */
export function liveListShown(s: LiveListFacts, insiderOf: ReadonlySet<number>): boolean {
  const visibility = readLiveVisibility(s.visibility);
  return listable({ visibility, clanId: s.clanId, ownerHidden: s.ownerHidden }, { clanId: s.clanId, insider: s.clanId != null && insiderOf.has(s.clanId) });
}

/**
 * Whether a list may name the stream's clan: one the platform lists (public and not hidden), or one
 * the viewer is inside. A clan that keeps itself private is not named to strangers.
 */
export function clanNamedOnList(clan: { id: number; listed: boolean } | null, insiderOf: ReadonlySet<number>): boolean {
  if (!clan) return false;
  return clan.listed || insiderOf.has(clan.id);
}

/** The raid a stream is in, from the streamer's recording running alongside it ("Theatre of Blood"), or null. */
export function activityOf(raid: string | null | undefined): string | null {
  return raid && Object.prototype.hasOwnProperty.call(SESSION_RAIDS, raid) ? sessionName(raid) : null;
}

/** Live now: most watched first, then the newest. */
export function sortLiveNow<T extends { viewers: number; startedAtMs: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.viewers - a.viewers || b.startedAtMs - a.startedAtMs);
}

/** "Nobody watching yet", "1 watching", "12 watching". */
export function watchingLabel(n: number): string {
  if (n <= 0) return 'Nobody watching yet';
  return `${n} watching`;
}

/** Your own streams: the one running first, then the newest. */
export function orderMyStreams<T extends { endedAtMs: number | null; lastSeenAtMs: number; startedAtMs: number }>(rows: readonly T[], now: number): (T & { live: boolean })[] {
  return rows
    .map((r) => ({ ...r, live: streamLive(r.endedAtMs, r.lastSeenAtMs, now) }))
    .sort((a, b) => Number(b.live) - Number(a.live) || b.startedAtMs - a.startedAtMs);
}

/** How a visibility reads on a row: "Public", "Clan only", "Link only". */
export const VISIBILITY_SHORT: Record<LiveVisibility, string> = { public: 'Public', clan: 'Clan only', link: 'Link only' };

/** "Today, 14:05", "Yesterday, 09:12", "3 Dec, 18:40", "3 Dec 2025" for another year. UTC, so a render is the same on server and client. */
export function replayWhen(iso: string, now: number): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  const day = (x: Date) => Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  const month = d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });
  if (d.getUTCFullYear() !== new Date(now).getUTCFullYear()) return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${month}, ${time}`;
}

/** "Kept 12 more days", "Deleted tomorrow", "Deleted today": a recording's 90-day keep. */
export function keptFor(expiresIso: string, now: number): string {
  const left = Math.floor((Date.parse(expiresIso) - now) / 86_400_000);
  if (!Number.isFinite(left) || left <= 0) return 'Deleted today';
  if (left === 1) return 'Deleted tomorrow';
  return `Kept ${left} more days`;
}
