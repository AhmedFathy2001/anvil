// What Anvil Reel is told to do (GET /api/reel/config). Pure: no database.
//
// Signed in, Reel takes every setting from here (the person's Clips settings on /settings), so there
// is no webhook or switch to copy into the plugin. Not signed in, Reel posts OBS clips to one Discord
// webhook the player pastes into its own config, and records or streams nothing.

import { chatShown, shownKinds, type ChatKind } from '@/lib/chatShowRules';
import type { ClipPrefs } from '@/lib/clipRules';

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
    kinds: on ? [...clips.kinds] : [],
    livePublic: clips.liveVis === 'public',
    chat: { live: shownKinds(chatShown(clips.liveChat, clips.liveVis)), rec: shownKinds(chatShown(clips.recChat, 'rec')) },
  };
}
