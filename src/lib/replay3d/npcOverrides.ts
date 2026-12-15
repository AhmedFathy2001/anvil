/**
 * The models the server puts on an NPC in place of its config's, as newer recordings carry them (the
 * actor's 18th element: [model ids, recolour to, retexture to, 1 when it wears the local player's look]).
 * A Royal Titan is one: its config's model is the titan alone, and the animations it plays move the block
 * of ice or lava it stands on, which comes only with the server's models. Without them it was drawn
 * smaller, with nothing under it.
 *
 * The client builds such an NPC from the override's models, with its config's recolours and retextures
 * mapped to the override's colours and textures where it gives them; its size, scale, animations and
 * everything else stay the config's.
 */
import type { NpcType } from './rs/config/npctype/NpcType';

export interface NpcOverride {
  models: number[] | null;
  colours: number[] | null;
  textures: number[] | null;
  /** Wears the local player's look (not drawn as such here: the config's model is drawn). */
  local: boolean;
}

/** Models one override can name (the client's own lists are a handful). */
const MAX_MODELS = 32;

const intList = (v: unknown, max: number): number[] | null => {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) return null;
  if (!v.every((n) => typeof n === 'number' && Number.isInteger(n))) return null;
  return v as number[];
};

/** An actor's recorded override, or null (none recorded, or not readable). */
export function parseNpcOverride(v: unknown): NpcOverride | null {
  if (!Array.isArray(v)) return null;
  const models = intList(v[0], MAX_MODELS);
  if (models && models.some((m) => m < 0)) return null;
  const colours = intList(v[1], 256);
  const textures = intList(v[2], 256);
  const local = v[3] === 1;
  if (!models && !colours && !textures && !local) return null;
  return { models, colours, textures, local };
}

/**
 * What the server puts on an NPC that recordings from before the 18th element never carried, by NPC id, and
 * the map tile (the template's, for an instance) it does so on. Eldric the Ice King stands on his block of
 * ice while he holds his pad in the middle of the arena (55940: his config's 55938 with the 3x3 block, as his
 * dead config's 55937 has it); an older recording drew him over the bare black pad the block covers. Off his
 * pad (out on the ice) the client draws him without it. Branda isn't listed: the client's frames show her lava
 * floor, not 55955's dark block, so which model the server gives her is left to recordings that carry it.
 */
export const KNOWN_SERVER_MODELS: Readonly<Record<number, { models: readonly number[]; x: number; y: number }>> = {
  14147: { models: [55940], x: 2911, y: 9562 },
};

/** The models a known server override can put on an NPC id (for fetching ahead), or none. */
export function knownServerModels(npcId: number): readonly number[] {
  return KNOWN_SERVER_MODELS[npcId]?.models ?? [];
}

/**
 * An NPC's override as drawn: the recorded one (the actor's 18th element), else the one the server is known
 * to put on it where it stands (KNOWN_SERVER_MODELS; `tile` is its map tile, the template's in an instance),
 * else null.
 */
export function npcOverrideOf(npcId: number, raw: unknown, tile?: () => readonly [number, number] | null): NpcOverride | null {
  if (npcId < 0) return null;
  const ov = parseNpcOverride(raw);
  if (ov) return ov;
  const known = KNOWN_SERVER_MODELS[npcId];
  if (!known || !tile) return null;
  const at = tile();
  return at && at[0] === known.x && at[1] === known.y ? { models: [...known.models], colours: null, textures: null, local: false } : null;
}

/** Equal for overrides that draw the same. */
export function npcOverrideKey(o: NpcOverride): string {
  return `${o.models?.join(',') ?? ''}/${o.colours?.join(',') ?? ''}/${o.textures?.join(',') ?? ''}`;
}

/** Whether the override changes what is drawn here (one that only asks for the local player's look doesn't). */
export function overrideDraws(o: NpcOverride | null | undefined): o is NpcOverride {
  return !!o && !!(o.models || o.colours || o.textures);
}

/**
 * The NPC type drawn with an override: the config's (already transformed) with the override's models,
 * colours and textures. `id` keys the model loader's cache, so it must be unique to the override.
 */
export function withNpcOverride(type: NpcType, o: NpcOverride, id: number): NpcType {
  const t = Object.create(Object.getPrototypeOf(type) as object) as NpcType;
  Object.assign(t, type);
  const w = t as unknown as { id: number; transforms?: number[]; modelIds: number[]; recolorTo: number[]; retextureTo: number[] };
  w.id = id;
  w.transforms = undefined;
  if (o.models) w.modelIds = o.models;
  // The override's colours and textures take the place of the config's targets, one for one.
  if (o.colours && type.recolorFrom) w.recolorTo = type.recolorFrom.map((_, i) => o.colours![i] ?? type.recolorTo[i]);
  if (o.textures && type.retextureFrom) w.retextureTo = type.retextureFrom.map((_, i) => o.textures![i] ?? type.retextureTo[i]);
  return t;
}

const typeIds = new Map<string, number>();
/** Built once per config and override: posing an npc never rebuilds its type or its model. */
const built = new Map<string, NpcType>();

/**
 * The type an npc with an override is drawn as (its config's, turned by the vars as the loader turns it,
 * with the override on), under an id of its own per config and override (negative: never a config's).
 * Undefined when the config turns into nothing.
 */
export function overriddenNpcType(
  cache: { npcTypes: { load(id: number): NpcType }; varManager: Parameters<NpcType['transform']>[0] },
  npcId: number,
  o: NpcOverride,
): NpcType | undefined {
  let type: NpcType | undefined = cache.npcTypes.load(npcId);
  if (type.transforms) type = type.transform(cache.varManager, cache.npcTypes as Parameters<NpcType['transform']>[1]);
  if (!type) return undefined;
  const key = `${type.id}|${npcOverrideKey(o)}`;
  let t = built.get(key);
  if (t?.modelIds && t.recolorFrom === type.recolorFrom) return t;
  let id = typeIds.get(key);
  if (id === undefined) typeIds.set(key, (id = -2 - typeIds.size));
  t = withNpcOverride(type, o, id);
  built.set(key, t);
  return t;
}
