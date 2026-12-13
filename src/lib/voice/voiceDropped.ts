// Voice is dropped (the Spectate direction, 2026-12-13): Anvil's own live view is "Spectate", the game
// only, with no camera and no voice. Streamers who talk to viewers stream on Twitch, YouTube or Kick and
// link their channel. So the browser voice page (/live/voice) and every way into it are gone, and the
// voice routes answer as though they were not there.
//
// The code and the stored voice stay (replay_voice_* tables, the private bucket, the push server's
// rooms): nothing is deleted, and turning VOICE_ON back to true brings the whole feature back.
// Staff keep /staff/voice-reports so a report filed before the drop can still be handled.
//
// Pure: no database, safe in client components (the host bar, the players, Discover).

/** Whether the voice feature is on at all. Off since 2026-12-13. */
export const VOICE_ON = false as boolean;

/** Whether voice is on (one place to ask, so a test can read it). */
export function voiceOn(): boolean {
  return VOICE_ON;
}

/** Discover and Reel tips about voice: never shown while voice is off. */
export const VOICE_TIP_KEYS: readonly string[] = ['reel-voice'];

export function isVoiceTip(key: string): boolean {
  return !VOICE_ON && VOICE_TIP_KEYS.includes(key);
}

/** The site paths of the voice feature (left out of navigation and answered with a 404 while off). */
export const VOICE_PATHS: readonly string[] = ['/live/voice'];

export function isVoicePath(path: string): boolean {
  const p = path.split(/[?#]/)[0];
  return !VOICE_ON && VOICE_PATHS.some((v) => p === v || p.startsWith(`${v}/`));
}
