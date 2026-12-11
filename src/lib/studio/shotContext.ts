/**
 * The camera shots' context for a loaded replay (lib/replay3d/camera): its actors, who the subject
 * fights, the map to see past, and the replay's own memo, so the studio's preview and its export work
 * a shot out the same way. Client only.
 */
import type { Playback, Replay3D, ReplayCache } from '@/lib/replay3d';
import type { DirectorContext } from '@/lib/replay3d/camera';
import type { ReplayRenderer } from '@/lib/replay3d/three/ReplayRenderer';

export function shotContext(playback: Playback, renderer: ReplayRenderer, subject: string, aspect: number, bulkOf?: (key: string) => number): DirectorContext {
  return {
    actorsAt: (ms) => playback.actorsAt(ms),
    subject,
    aspect,
    // The recording player's fight is known from their hits; someone else's from who stands nearest (the shot's own guess).
    opponentAt: subject === 'me' ? (ms) => playback.opponentAt(ms) : undefined,
    blocked: (a, b) => renderer.blocked(a, b),
    memo: playback,
    bulkOf,
  };
}

const sizes = new WeakMap<Replay3D, (key: string) => number>();

/** Each NPC's size in tiles by its key in the replay (its type's footprint; 1 when unknown), worked out once per replay. */
export function npcSizes(replay: Replay3D, cache: ReplayCache): (key: string) => number {
  let f = sizes.get(replay);
  if (f) return f;
  const ids = new Map<string, number>();
  for (const fr of replay.frames)
    for (const a of (fr[2] as readonly (readonly unknown[])[] | undefined) ?? []) if (typeof a[0] === 'string' && a[0][0] === 'n' && typeof a[1] === 'number' && !ids.has(a[0])) ids.set(a[0], a[1]);
  const byId = new Map<number, number>();
  f = (key) => {
    const id = ids.get(key);
    if (id == null || id < 0) return 1;
    if (!byId.has(id)) {
      let size = 1;
      try {
        size = cache.npcTypes.load(id).size || 1;
      } catch {
        size = 1;
      }
      byId.set(id, size);
    }
    return byId.get(id)!;
  };
  sizes.set(replay, f);
  return f;
}
