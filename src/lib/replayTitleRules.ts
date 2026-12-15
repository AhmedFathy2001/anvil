import { GOLD_SELLER, LINK, clean } from '@/lib/eventChatRules';
import { sessionName } from '@/lib/replaySessionRules';

/**
 * Titles for live streams and recordings (drizzle/0384 replay_streams.title, replay_sessions.title), the
 * rules half (lib/replayTitle is the database half). The owner writes one; none shows the default name.
 * Plain text only: the site's chat cleaner (lib/eventChatRules clean) folds styled letters, drops control
 * characters and tags, and collapses spaces; links and gold adverts are refused, as in chat. There is no
 * site-wide word filter to apply (the only one, lib/liveModRules blocked words, is each streamer's own chat list).
 */

export const TITLE_MAX = 80;

/** A stream's own recording is keyed by the stream's id; a Reel recording by its plugin start time (epoch ms). */
const REEL_KEY_MIN = 1e12;

/** The title as it may be stored: cleaned, trimmed, at most TITLE_MAX characters; empty is null (the default name). */
export function cleanTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = [...clean(raw)].slice(0, TITLE_MAX).join('').trim();
  return t || null;
}

export type TitleCheck = { ok: true; title: string | null } | { ok: false; reason: string };

/** An owner's new title, or why it is refused (shown as is). Null, or nothing left after cleaning, clears it. */
export function checkTitle(raw: unknown): TitleCheck {
  if (raw == null) return { ok: true, title: null };
  if (typeof raw !== 'string') return { ok: false, reason: 'A title is text.' };
  const t = clean(raw);
  if (!t) return { ok: true, title: null };
  if ([...t].length > TITLE_MAX) return { ok: false, reason: `Keep it to ${TITLE_MAX} characters.` };
  if (GOLD_SELLER.test(t)) return { ok: false, reason: 'That looks like a gold advert.' };
  if (LINK.test(t)) return { ok: false, reason: 'Titles can’t have links.' };
  return { ok: true, title: t };
}

/** "15 Dec 2026" (UTC, as the replays home writes a day). */
function dayOf(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${d.getUTCFullYear()}`;
}

/** The default name of a recording a kept live stream saved: "Live stream, 15 Dec 2026". */
export function liveRecordingName(startedAt: Date | string | number): string {
  const day = dayOf(new Date(startedAt));
  return day ? `Live stream, ${day}` : 'Live stream';
}

/** Whether a recording is a kept stream's own (its key is the stream's id, not a Reel start time). */
export function fromStreamKey(clientKey: number | null | undefined): boolean {
  return clientKey != null && clientKey > 0 && clientKey < REEL_KEY_MIN;
}

/** The name a recording shows: its title, else "Live stream, <day>" for a kept stream's, else the raid or "Session". */
export function recordingTitle(r: { title: string | null | undefined; raid: string | null | undefined; startedAt: Date | string | number; fromStream: boolean }): string {
  const t = r.title?.trim();
  if (t) return t;
  return r.fromStream ? liveRecordingName(r.startedAt) : sessionName(r.raid);
}

/**
 * Whether a kept stream's recording takes the stream's new title: when it has none of its own yet, or still
 * has the stream's old one (the owner hasn't renamed the recording apart from the stream).
 */
export function followsStreamTitle(sessionTitle: string | null | undefined, oldStreamTitle: string | null | undefined): boolean {
  return sessionTitle == null || sessionTitle === oldStreamTitle;
}
