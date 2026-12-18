// What Anvil Reel is told to do (GET /api/reel/config). Pure: no database.
//
// Signed in, Reel takes every setting from here (the person's Clips settings on /settings), so there
// is no webhook or switch to copy into the plugin. Not signed in, Reel posts OBS clips to one Discord
// webhook the player pastes into its own config, and records or streams nothing.

import crypto from 'node:crypto';

import { liveLowLatencyOn, type ClipPrefs } from '@/lib/clipRules';
import { chatShown, shownKinds, type ChatKind } from '@/lib/chatShowRules';

export interface ReelConfig {
  /** The played character is this login's own: Reel records and uploads only for it. */
  mine: boolean;
  /** The Clips switch: keep the scene recorder running so a clip has its last minute; the clip hotkey works. */
  replays: boolean;
  /** Record video with OBS too. */
  obs: boolean;
  /** Each client clips its own window (OBS Source Record). */
  perWindow: boolean;
  /** Record session and Record raids. */
  session: boolean;
  raids: boolean;
  /** Also go live when I record. */
  liveWithRec: boolean;
  /** Low latency (at No delay only): live batches go every tick, not every two. */
  liveLowLatency: boolean;
  /** The moment kinds the person clips (lib/clipRules CLIP_KINDS): Reel only reports, the site decides. */
  kinds: string[];
  /** Live is public. */
  livePublic: boolean;
  /**
   * The chat kinds shown (lib/chatShowRules CHAT_KINDS), on a live stream as it would open now and in a
   * recording: Reel leaves every other line out before it uploads, and records private messages only when
   * one of them shows them.
   */
  chat: { live: ChatKind[]; rec: ChatKind[] };
}

/**
 * The recording module is off for this person (lib/recordingSwitch): every switch off and `recording:
 * false`, so Reel keeps no tape, streams nothing, clips nothing and says recording isn't open yet.
 */
export function reelConfigOff(mine: boolean): ReelConfig & { recording: false } {
  return { mine, replays: false, obs: false, perWindow: false, session: false, raids: false, liveWithRec: false, liveLowLatency: false, kinds: [], livePublic: false, chat: { live: [], rec: [] }, recording: false };
}

export function reelConfig(clips: ClipPrefs, mine: boolean): ReelConfig {
  const on = mine && clips.on;
  return {
    mine,
    replays: on,
    obs: on && clips.obs,
    perWindow: on && clips.obs && clips.perWindow,
    session: on && clips.session,
    raids: on && clips.raids,
    liveWithRec: on && clips.liveWithRec,
    liveLowLatency: on && liveLowLatencyOn(clips),
    kinds: on ? [...clips.kinds] : [],
    livePublic: clips.liveVis === 'public',
    chat: { live: shownKinds(chatShown(clips.liveChat, clips.liveVis)), rec: shownKinds(chatShown(clips.recChat, 'rec')) },
  };
}

/**
 * The signed-in person as Reel stores them beside a tape or clip (its `owner`): the same for every
 * sign-in of theirs, so signing in again still matches their own items, but not reversible to the user
 * id and not guessable for anyone else (keyed by a server secret, under its own label).
 */
export function reelOwnerId(userId: number, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`anvil-reel-owner:v1|${userId}`).digest('hex').slice(0, 16);
}
