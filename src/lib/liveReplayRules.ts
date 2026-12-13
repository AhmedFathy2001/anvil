// "Keep a public replay": a streamer may let the people who could watch a stream watch their recording
// of it afterwards (lib/liveReplay does it). The pure rules: no database, no `@/` imports.
//
// The replay is the streamer's own recording (replay_sessions), shared through the recording's own
// sharing (lib/recordingAccess), with exactly the audience the stream had: a public stream gives a public
// replay, a clan stream a clan replay for the same clan, a link stream a link replay. What the recording
// shows to people other than its owner (chat kinds, lib/chatShowRules) applies as it does to any share.

import type { LiveVisibility } from './liveStreamRules.ts';
import type { RecordingVisibility } from './recordingRules.ts';

export interface ReplayShare {
  visibility: RecordingVisibility;
  clanId: number | null;
}

/** Who may watch the replay: the stream's own audience, never wider. Null when it can't be shared (a clan stream with no clan). */
export function replayShareFor(stream: { visibility: LiveVisibility; clanId: number | null }): ReplayShare | null {
  if (stream.visibility === 'public') return { visibility: 'public', clanId: null };
  if (stream.visibility === 'link') return { visibility: 'link', clanId: null };
  return stream.clanId != null ? { visibility: 'clan', clanId: stream.clanId } : null;
}

/**
 * Turning the switch off puts the recording back to private, but only when it is still shared the way
 * the switch shared it: a share the streamer changed by hand afterwards is theirs and stays.
 */
export function unshareOnOff(current: { visibility: RecordingVisibility; clanId: number | null }, made: ReplayShare): boolean {
  return current.visibility === made.visibility && (made.visibility !== 'clan' || current.clanId === made.clanId);
}

export type PublicReplayChange = { ok: true } | { ok: false; status: number; error: string };

/** Only the streamer, and only once a recording of the stream exists to share. */
export function checkPublicReplay(f: { actorIsOwner: boolean; hasRecording: boolean; share: ReplayShare | null }): PublicReplayChange {
  if (!f.actorIsOwner) return { ok: false, status: 403, error: 'Only the streamer can change this.' };
  if (!f.hasRecording) return { ok: false, status: 409, error: 'There is no recording of this stream to share. Turn on Record session in the Anvil panel to keep one.' };
  if (!f.share) return { ok: false, status: 409, error: 'This stream has no clan to share its replay with.' };
  return { ok: true };
}

/** The switch's line under it, in the host bar. */
export function publicReplayNote(visibility: LiveVisibility): string {
  if (visibility === 'public') return 'After the stream, anyone can watch your recording of it.';
  if (visibility === 'clan') return 'After the stream, your clan can watch your recording of it.';
  return 'After the stream, anyone with the stream’s link can watch your recording of it.';
}

/**
 * The stream's page offers the replay only while the recording is shared exactly as the stream's CURRENT
 * audience would share it: a share wider (or other) than who may watch the stream now is never offered
 * from it, whatever put it there (a narrowed stream, a hand-made share).
 */
export function replayMatchesStream(rec: { visibility: RecordingVisibility; clanId: number | null }, share: ReplayShare | null): boolean {
  if (!share) return false;
  return rec.visibility === share.visibility && (share.visibility !== 'clan' || rec.clanId === share.clanId);
}

/**
 * The link replay's code is handed only to someone who reached the stream by its key (they hold the
 * stream's link, so they may hold the replay's), and only when the switch made it a link share. Anyone
 * else asks the recording's gate with no code.
 */
export function replayCodeFor(s: { replayShare: string | null; visibility: LiveVisibility }, viaKey: boolean, code: string | null): string | null {
  return viaKey && s.replayShare === 'link' && s.visibility === 'link' ? code : null;
}
