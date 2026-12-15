// "Keep a replay": a streamer may let the people who could watch a stream watch it again afterwards
// (lib/liveReplay does it). The pure rules: no database, no `@/` imports.
//
// The replay is the stream itself, saved as it runs into a recording of the streamer's own (lib/liveKeep),
// shared at the end through the recording's own sharing (lib/recordingAccess), with exactly the audience the
// stream had: a public stream gives a public replay, a clan stream a clan replay for the same clan, a link
// stream a link replay. What the recording shows to people other than its owner (chat kinds,
// lib/chatShowRules) applies as it does to any share. A stream that saved nothing (the switch turned on only
// after it ended) may still share the streamer's own Reel recording of it, as before.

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

/**
 * Only the streamer, and only with an audience to share it with. While the stream runs nothing else is
 * needed (it saves itself from then on); once it has ended, only a replay it saved, or the streamer's own
 * recording of it.
 */
export function checkPublicReplay(f: { actorIsOwner: boolean; live: boolean; hasRecording: boolean; share: ReplayShare | null }): PublicReplayChange {
  if (!f.actorIsOwner) return { ok: false, status: 403, error: 'Only the streamer can change this.' };
  if (!f.share) return { ok: false, status: 409, error: 'This stream has no clan to share its replay with.' };
  if (!f.live && !f.hasRecording) return { ok: false, status: 409, error: 'This stream wasn’t saved. Turn on Keep a replay while you stream to save the next one.' };
  return { ok: true };
}

/** The switch's line beside it, in the host bar. */
export function publicReplayNote(visibility: LiveVisibility): string {
  if (visibility === 'public') return 'Saves this stream as a replay anyone can watch after it ends.';
  if (visibility === 'clan') return 'Saves this stream as a replay your clan can watch after it ends.';
  return 'Saves this stream as a replay anyone with the stream’s link can watch after it ends.';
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
