/**
 * The host's view of their own live stream (/live/<key>), the rules: who counts as the host (the
 * streamer) or one of their mods, what each may change from the watch page, and the words shown to
 * them. Pure: no database (lib/liveHost has that half), so the page, the route and the tests share it.
 *
 * The streamer alone changes their stream's delay and who may watch; their mods (lib/liveClips
 * modRoleFor: staff of the streamer's creator space) see the host bar and moderate chat, nothing more.
 */
import { isModRole } from '@/lib/liveViewerRules';
import { LIVE_VISIBILITIES, LIVE_VISIBILITY_LABELS, delayLabel, type LiveVisibility } from '@/lib/liveStreamRules';

export type HostRole = 'owner' | 'mod';

/** The streamer, one of their mods, or neither (null). Signed out is never either. */
export function hostRole(viewerId: number | null, ownerId: number, modRole: string | null): HostRole | null {
  if (viewerId == null) return null;
  if (viewerId === ownerId) return 'owner';
  return isModRole(modRole) ? 'mod' : null;
}

/** The longest delay a stream may run (the ring and the cleanup keep 5 minutes: lib/liveStream purgeStreams). */
export const HOST_DELAY_MAX_S = 300;
/** The quick picks; anything else up to the max is "Custom". */
export const HOST_DELAY_PRESETS = [0, 30, 60] as const;

/** A delay in whole seconds from the host bar, or null when it isn't one (0 to 5 minutes). */
export function readHostDelay(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= HOST_DELAY_MAX_S ? v : null;
}

/** The delay picker's value: a preset's seconds as a string, or 'custom'. */
export const delayChoice = (seconds: number): string => ((HOST_DELAY_PRESETS as readonly number[]).includes(seconds) ? String(seconds) : 'custom');

export interface HostStreamFacts {
  visibility: LiveVisibility;
  delayS: number;
  /** The stream was started in a clan (a clan-only stream needs one). */
  hasClan: boolean;
  /**
   * The streamer's own live setting is Public. Reel leaves clan, friends chat and GIM lines out of a
   * stream only when it is (lib/reelConfig livePublic), so a stream started for the clan can't be
   * turned public here: those lines may be in it.
   */
  defaultPublic: boolean;
  live: boolean;
}

export interface VisibilityChoice {
  value: LiveVisibility;
  label: string;
  disabled: boolean;
  /** Why it can't be picked (shown beside the picker); null when it can. */
  why: string | null;
}

export const PUBLIC_LOCKED_WHY = 'This stream may carry clan, friends chat and GIM lines. Set Live to Public in Settings before you go live to stream publicly.';
export const CLAN_LOCKED_WHY = 'This stream was not started in a clan.';

/** The visibility picker's options for this stream. The current one is always pickable. */
export function visibilityChoices(f: Pick<HostStreamFacts, 'visibility' | 'hasClan' | 'defaultPublic'>): VisibilityChoice[] {
  return LIVE_VISIBILITIES.map((v) => {
    const why = v === f.visibility ? null : v === 'public' && !f.defaultPublic ? PUBLIC_LOCKED_WHY : v === 'clan' && !f.hasClan ? CLAN_LOCKED_WHY : null;
    return { value: v, label: LIVE_VISIBILITY_LABELS[v], disabled: why != null, why };
  });
}

export type HostChange = { visibility?: LiveVisibility; delayS?: number };
export type HostCheck = { ok: true; change: HostChange } | { ok: false; status: number; error: string };

/**
 * A change the host bar asks for, checked: only the streamer, only while the stream runs, a real
 * delay and visibility, and never a visibility the stream can't have (visibilityChoices). Nothing to
 * change is a 400. The route asks this with facts it read itself, never the browser's.
 */
export function checkHostChange(role: HostRole | null, f: HostStreamFacts, body: unknown): HostCheck {
  if (role !== 'owner') return { ok: false, status: 403, error: 'Only the streamer can change this.' };
  if (!f.live) return { ok: false, status: 409, error: 'The stream has ended.' };
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const change: HostChange = {};
  if (b.delayS !== undefined) {
    const d = readHostDelay(b.delayS);
    if (d == null) return { ok: false, status: 400, error: `Pick a delay from 0 to ${HOST_DELAY_MAX_S / 60} minutes.` };
    if (d !== f.delayS) change.delayS = d;
  }
  if (b.visibility !== undefined) {
    const v = (LIVE_VISIBILITIES as readonly unknown[]).includes(b.visibility) ? (b.visibility as LiveVisibility) : null;
    if (!v) return { ok: false, status: 400, error: 'Pick who may watch.' };
    const choice = visibilityChoices(f).find((c) => c.value === v)!;
    if (choice.disabled) return { ok: false, status: 409, error: choice.why! };
    if (v !== f.visibility) change.visibility = v;
  }
  if (b.delayS === undefined && b.visibility === undefined) return { ok: false, status: 400, error: 'Nothing to change.' };
  return { ok: true, change };
}

/** "You're watching your own stream with 30 s delay" (or no delay), so a picture behind the game doesn't look broken. */
export function selfViewNote(delayS: number): string {
  return delayS <= 0 ? 'You’re watching your own stream with no delay.' : `You’re watching your own stream with ${delayLabel(delayS).toLowerCase()}, so it runs behind your game.`;
}

/** Raising the delay mid-stream: live voice keeps the delay it opened with until it reconnects (lib/push/voice rooms). */
export const VOICE_DELAY_NOTE = 'If you’re talking on stream, reopen the voice page so your voice takes the new delay too.';

/** The host bar's End live confirm: it ends on Anvil now and Anvil Reel is told to stop (lib/liveMod endStream). */
export const END_LIVE_CONFIRM = 'Viewers see it end now, and Anvil Reel in RuneLite stops sending. Go live again from Reel whenever you like.';

/** The header badge: "You're live" for the streamer, "Mod" for one of their mods. */
export const hostBadge = (role: HostRole, live: boolean): string => (role === 'owner' ? (live ? 'You’re live' : 'Your stream') : 'Mod');
