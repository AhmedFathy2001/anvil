/**
 * The camera shots' context for a loaded replay (lib/replay3d/camera): its actors, who the subject
 * fights, the map to see past, and the replay's own memo, so the studio's preview and its export work
 * a shot out the same way. Client only.
 */
import type { Playback } from '@/lib/replay3d';
import type { DirectorContext } from '@/lib/replay3d/camera';
import type { ReplayRenderer } from '@/lib/replay3d/three/ReplayRenderer';

export function shotContext(playback: Playback, renderer: ReplayRenderer, subject: string, aspect: number): DirectorContext {
  return {
    actorsAt: (ms) => playback.actorsAt(ms),
    subject,
    aspect,
    // The recording player's fight is known from their hits; someone else's from who stands nearest (the shot's own guess).
    opponentAt: subject === 'me' ? (ms) => playback.opponentAt(ms) : undefined,
    blocked: (a, b) => renderer.blocked(a, b),
    memo: playback,
  };
}
