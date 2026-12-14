/**
 * Fetches every cache group one scene needs, in the phases planner.ts describes, so that afterwards
 * the loaders in cache.ts (and the scene/actor builders) run synchronously without touching the
 * network. Returns what it cost.
 */
import { locVariants, locVaries } from './vars';
import { iconModelIds } from './hud/itemIcon';
import { CONFIG, IDX, type ReplayCache } from './cache';
import type { GroupRef } from './flatStore';
import { templateSquares } from './instance';
import { PlayerModelLoader } from './playerModel';
import {
  configGroupsFor,
  frameArchiveIds,
  frameBaseId,
  ids,
  locIdsInSquare,
  mapSquareGroup,
  mapSquaresFor,
  sceneBoundsFor,
  type SceneBounds,
  type SceneNeeds,
  skeletalBaseId,
} from './planner';
import type { LocType } from './rs/config/loctype/LocType';
import type { NpcType } from './rs/config/npctype/NpcType';
import { olmLocSeqs } from './olm';

/** The fetch script decrypts map groups, so the loaders never need a key. */
const NO_KEYS = new Map<number, number[]>();

export interface PrefetchStats {
  bytes: number;
  requests: number;
  ms: number;
  bounds: SceneBounds;
}

export interface PrefetchOptions {
  signal?: AbortSignal;
  /** Called after each phase with a short label (for a loading readout). */
  onPhase?: (label: string) => void;
  /**
   * The map is built already (a live stream's new ticks, components/Replay3DViewer extend): only what
   * the needs' own ids draw is fetched, not the map squares and the locs on them again.
   */
  mapHeld?: boolean;
}

function effectiveLoc(cache: ReplayCache, loc: LocType): LocType | undefined {
  return loc.transforms ? loc.transform(cache.varManager, cache.locTypes) : loc;
}

/** The models of every type a multiloc can turn into (vars.ts locVariants). */
function variantModels(cache: ReplayCache, loc: LocType): number[] {
  const out: number[] = [];
  for (const id of locVariants(loc)) {
    try {
      const t = cache.locTypes.load(id);
      if (t.models) for (const group of t.models) out.push(...group);
    } catch {
      // A type the cache doesn't define: nothing to fetch.
    }
  }
  return out;
}

function effectiveNpc(cache: ReplayCache, npc: NpcType): NpcType | undefined {
  return npc.transforms ? npc.transform(cache.varManager, cache.npcTypes) : npc;
}

export async function prefetchScene(cache: ReplayCache, needs: SceneNeeds, opts: PrefetchOptions = {}): Promise<PrefetchStats> {
  const t0 = performance.now();
  const { store } = cache;
  const startBytes = store.bytesFetched;
  const startRequests = store.requests;
  const phase = (label: string) => opts.onPhase?.(label);
  const animated = needs.seqIds.length > 0 || needs.spotAnimIds.length > 0;

  // 1. Reference tables of the multi-file indexes, then configs, map squares and texture definitions.
  const tables: GroupRef[] = [IDX.CONFIGS, IDX.MAPS, IDX.TEXTURES].map((i) => [IDX.META, i] as const);
  if (animated) tables.push([IDX.META, IDX.ANIMS], [IDX.META, IDX.ANIM_KEYFRAMES]);
  await store.fetchGroups(tables, opts.signal);

  const bounds = sceneBoundsFor(needs.area);
  const maps = cache.index(IDX.MAPS);
  // An instance's own coordinates have no map files: it is read from the squares it copies.
  const instances = needs.instances ?? [];
  const squares = opts.mapHeld ? [] : mapSquaresFor(bounds);
  const groups0 = [...squares.map((sq) => sq.group), ...instances.flatMap((t) => templateSquares(t).map(([x, y]) => mapSquareGroup(x, y)))];
  await store.fetchGroups(
    [
      ...configGroupsFor(needs, CONFIG).map((g) => [IDX.CONFIGS, g] as const),
      ...ids(groups0)
        .filter((g) => maps.archiveExists(g))
        .map((g) => [IDX.MAPS, g] as const),
      [IDX.TEXTURES, 0] as const,
    ],
    opts.signal,
  );
  phase('configs and map');

  // 2. Models: the locs placed in the scene, the npcs, the players' gear and kit, the spotanims.
  const modelIds: number[] = [];
  const seqIds = [...needs.seqIds];
  for (const inst of opts.mapHeld ? [] : [null, ...instances]) {
    cache.setInstance(inst);
    for (const sq of squares) {
      const locData = cache.mapFiles.getLocData(sq.mapX, sq.mapY, NO_KEYS);
      if (!locData) continue;
      for (const id of locIdsInSquare(locData, sq, bounds)) {
        const base = cache.locTypes.load(id);
        const loc = effectiveLoc(cache, base);
        if (loc?.models) for (const group of loc.models) modelIds.push(...group);
        // One whose variant follows a var the replay records: every variant it can show.
        if (locVaries(base, cache.recordedVars)) modelIds.push(...variantModels(cache, base));
        // The map's animated locs are drawn moving (three/dynamicLocs MapLocAnimator).
        const seq = base.seqId >= 0 ? base.seqId : (base.randomSeqIds?.[0] ?? -1);
        if (seq >= 0) seqIds.push(seq);
      }
    }
  }
  if (!opts.mapHeld) cache.setInstance(instances[0] ?? null);
  for (const id of needs.locIds ?? []) {
    const base = cache.locTypes.load(id);
    const loc = effectiveLoc(cache, base);
    if (loc?.models) for (const group of loc.models) modelIds.push(...group);
    if (locVaries(base, cache.recordedVars)) modelIds.push(...variantModels(cache, base));
    if (loc && loc.seqId >= 0) seqIds.push(loc.seqId);
    // The Great Olm's parts are moved by animations the server sends (olm.ts).
    seqIds.push(...olmLocSeqs(id));
  }
  for (const id of needs.objIds ?? []) modelIds.push(...iconModelIds(cache, id));
  // The models the server put on npcs in place of their configs' (npcOverrides.ts).
  modelIds.push(...(needs.modelIds ?? []));
  for (const id of needs.npcIds) {
    const npc = effectiveNpc(cache, cache.npcTypes.load(id));
    if (npc?.modelIds) modelIds.push(...npc.modelIds);
  }
  const players = new PlayerModelLoader(cache);
  for (const l of needs.looks) modelIds.push(...players.modelIds(l, needs.seqIds));
  for (const id of needs.spotAnimIds) {
    const sa = cache.spotAnimTypes.load(id);
    modelIds.push(sa.modelId);
    seqIds.push(sa.sequenceId);
  }
  await store.fetchGroups(
    ids(modelIds).map((m) => [IDX.MODELS, m] as const),
    opts.signal,
  );
  phase('models');

  // 3. Texture sprites (every floor overlay's, a few dozen, and every fetched model's faces), animation
  // frames and keyframes.
  const textureIds: number[] = [];
  const overlays = cache.overlays;
  for (let id = 0; id < overlays.getCount(); id++) textureIds.push(overlays.load(id).textureId);
  for (const m of ids(modelIds)) {
    const md = cache.models.getModel(m);
    if (md?.faceTextures) for (const t of md.faceTextures) textureIds.push(t);
  }
  const textureDefs = cache.textures.definitions;
  const spriteIds = ids(textureIds).flatMap((t) => textureDefs.get(t)?.spriteIds ?? []);
  const groups: GroupRef[] = ids(spriteIds).map((s) => [IDX.SPRITES, s] as const);
  const { frameArchives, keyframeArchives } = seqArchives(cache, seqIds);
  groups.push(...frameArchives.map((a) => [IDX.ANIMS, a] as const), ...keyframeArchives.map((a) => [IDX.ANIM_KEYFRAMES, a] as const));
  await store.fetchGroups(groups, opts.signal);
  phase('textures and animations');

  // 4. Skeletons the frames and keyframes are built on.
  if (frameArchives.length || keyframeArchives.length) {
    await prefetchSkeletons(cache, frameArchives, keyframeArchives, opts.signal);
    phase('skeletons');
  }

  return { bytes: store.bytesFetched - startBytes, requests: store.requests - startRequests, ms: performance.now() - t0, bounds };
}

/** The frame and keyframe archives seqs play from (needs the seq configs). */
function seqArchives(cache: ReplayCache, seqIds: number[]): { frameArchives: number[]; keyframeArchives: number[] } {
  const frameIds: number[] = [];
  const skeletalIds: number[] = [];
  for (const id of ids(seqIds)) {
    const seq = cache.seqTypes.load(id);
    if (seq.isSkeletalSeq()) skeletalIds.push(seq.skeletalId);
    else if (seq.frameIds) frameIds.push(...seq.frameIds);
  }
  return { frameArchives: frameArchiveIds(frameIds), keyframeArchives: frameArchiveIds(skeletalIds) };
}

/**
 * Fetches what seqs need to pose models: their frames or keyframes and the skeletons those are built
 * on (needs the seq configs held). Groups already held are not fetched twice.
 */
export async function prefetchSeqs(cache: ReplayCache, seqIds: number[], signal?: AbortSignal): Promise<void> {
  if (!seqIds.length) return;
  await cache.store.fetchGroups(
    [
      [IDX.META, IDX.ANIMS],
      [IDX.META, IDX.ANIM_KEYFRAMES],
    ],
    signal,
  );
  const { frameArchives, keyframeArchives } = seqArchives(cache, seqIds);
  await cache.store.fetchGroups([...frameArchives.map((a) => [IDX.ANIMS, a] as const), ...keyframeArchives.map((a) => [IDX.ANIM_KEYFRAMES, a] as const)], signal);
  await prefetchSkeletons(cache, frameArchives, keyframeArchives, signal);
}

async function prefetchSkeletons(cache: ReplayCache, frameArchives: number[], keyframeArchives: number[], signal?: AbortSignal): Promise<void> {
  const baseIds: number[] = [];
  for (const a of frameArchives) {
    if (!cache.index(IDX.ANIMS).archiveExists(a)) continue;
    for (const f of cache.index(IDX.ANIMS).getArchive(a).files.values()) baseIds.push(frameBaseId(f.data));
  }
  for (const a of keyframeArchives) {
    if (!cache.index(IDX.ANIM_KEYFRAMES).archiveExists(a)) continue;
    for (const f of cache.index(IDX.ANIM_KEYFRAMES).getArchive(a).files.values()) baseIds.push(skeletalBaseId(f.data));
  }
  if (baseIds.length)
    await cache.store.fetchGroups(
      ids(baseIds).map((b) => [IDX.SKELETONS, b] as const),
      signal,
    );
}
