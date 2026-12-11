/**
 * The client draws one actor per tile when several stand still on it. Each frame it adds actors to the
 * scene in four passes: the local player, NPCs with render priority (npc config opcode 99), the other
 * players, then the remaining NPCs. An actor standing exactly on a tile's centre ((x & 127) == 64 and
 * (y & 127) == 64, 1/128 tile units) is left out when an earlier actor already took that tile this
 * frame; when drawn there, it takes the tile. NPCs only take part when they are one tile big. Actors
 * between tiles (walking) are always drawn and take nothing. The rule is the 317-era client's
 * (addPlayersToScene / addNpcsToScene with its per-tile "last drawn on cycle" array), unchanged in
 * today's client as far as can be seen from play.
 *
 * Only the 3D model is left out: the overhead icons, health bar, hitsplats and overhead text are drawn
 * from the actor lists separately, for every actor.
 *
 * Pure.
 */

export interface TileActor {
  key: string;
  npcId: number;
  x: number;
  y: number;
}

export interface TileNpcInfo {
  /** Opcode 99 (the cache loader calls it `isVisible`): added before the other players. */
  priority: boolean;
  size: number;
}

/** 'me' first, then by the number after the kind letter (the client's lists are by index; the true player order is its list order, approximated by index). */
const index = (key: string) => Number(key.slice(1)) || 0;

/** The keys of the actors the client leaves out this frame (another stands still on their tile). */
export function tileHiddenActors(actors: Iterable<TileActor>, npc: (id: number) => TileNpcInfo | null): Set<string> {
  const me: TileActor[] = [];
  const npcFirst: TileActor[] = [];
  const players: TileActor[] = [];
  const npcs: TileActor[] = [];
  for (const a of actors) {
    if (a.key === 'me') me.push(a);
    else if (a.npcId >= 0) (npc(a.npcId)?.priority ? npcFirst : npcs).push(a);
    else players.push(a);
  }
  const byIndex = (p: TileActor, q: TileActor) => index(p.key) - index(q.key);
  npcFirst.sort(byIndex);
  players.sort(byIndex);
  npcs.sort(byIndex);
  const taken = new Set<number>();
  const hidden = new Set<string>();
  for (const a of [...me, ...npcFirst, ...players, ...npcs]) {
    // The client's positions are whole 1/128 tile units; ours come through blending (frame samples, a tick's
    // path) and may sit a hair off one (698431.9999999999). Rounded, an actor standing still stays on its
    // tile's centre every frame instead of flickering in and out of it.
    const x = Math.round(a.x);
    const y = Math.round(a.y);
    if ((x & 127) !== 64 || (y & 127) !== 64) continue;
    if (a.npcId >= 0 && (npc(a.npcId)?.size ?? 1) !== 1) continue;
    const tile = (x >> 7) * 65536 + (y >> 7);
    if (taken.has(tile)) hidden.add(a.key);
    else taken.add(tile);
  }
  return hidden;
}
