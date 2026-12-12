/**
 * The replay viewer's handle on the cache: the vendored rs-map-viewer loaders (rs/), wired to a
 * FlatStore that holds only the groups prefetched for one replay. Every getter is synchronous and
 * built on first use; calling one before its groups were fetched throws MissingGroupError (flatStore).
 * prefetch.ts decides what to fetch; this file only decides how the loaders are put together.
 */
import { OSRS_CACHE_ID, OSRS_CACHE_REVISION } from './cachePaths';
import { FlatStore, type FlatStoreOptions } from './flatStore';
import { ApiType } from './rs/cache/ApiType';
import { Archive } from './rs/cache/Archive';
import type { ArchiveFile } from './rs/cache/ArchiveFile';
import type { CacheIndex } from './rs/cache/CacheIndex';
import { CacheIndexDat2, CacheStoreIndexSync } from './rs/cache/CacheIndex';
import type { CacheInfo } from './rs/cache/CacheInfo';
import { Container } from './rs/cache/Container';
import { ReferenceTable } from './rs/cache/ref/ReferenceTable';
import type { CacheStore } from './rs/cache/store/CacheStore';
import { ArchiveOverlayFloorTypeLoader, ArchiveUnderlayFloorTypeLoader } from './rs/config/floortype/FloorTypeLoader';
import { IdkType } from './rs/config/idktype/IdkType';
import { LocModelLoader } from './rs/config/loctype/LocModelLoader';
import { ArchiveLocTypeLoader } from './rs/config/loctype/LocTypeLoader';
import { NpcModelLoader } from './rs/config/npctype/NpcModelLoader';
import { ArchiveNpcTypeLoader } from './rs/config/npctype/NpcTypeLoader';
import { ArchiveObjTypeLoader } from './rs/config/objtype/ObjTypeLoader';
import { ArchiveSeqTypeLoader } from './rs/config/seqtype/SeqTypeLoader';
import { SpotAnimType } from './rs/config/spotanimtype/SpotAnimType';
import { ArchiveTypeLoader } from './rs/config/TypeLoader';
import { ArchiveVarBitTypeLoader } from './rs/config/vartype/bit/VarBitTypeLoader';
import { VarManager } from './rs/config/vartype/VarManager';
import { isBuildHotspot, type VarKey } from './vars';
import { ByteBuffer } from './rs/io/ByteBuffer';
import { ModernMapFileIndex } from './rs/map/MapFileIndex';
import { ModernMapFileLoader } from './rs/map/MapFileLoader';
import { IndexModelLoader } from './rs/model/ModelLoader';
import { IndexSeqBaseLoader } from './rs/model/seq/SeqBaseLoader';
import { Dat2SeqFrameLoader, type SeqFrameLoader } from './rs/model/seq/SeqFrameLoader';
import { IndexSkeletalSeqLoader, type SkeletalSeqLoader } from './rs/model/skeletal/SkeletalSeqLoader';
import { SceneBuilder } from './rs/scene/SceneBuilder';
import { SpriteTextureLoader } from './rs/texture/SpriteTextureLoader';
import { decodeWidget, type Widget } from './hud/widgets';
import { INSTANCE_CHUNKS, InstanceFiles, type InstanceTemplate } from './instance';

/** The map files, with an instance's (instance.ts) answered at its own coordinates while one is set. */
class InstancedMapFileLoader extends ModernMapFileLoader {
  files: InstanceFiles | null = null;

  override getTerrainData(mapX: number, mapY: number): Int8Array | undefined {
    return this.files?.covers(mapX, mapY) ? this.files.terrain(mapX, mapY) : super.getTerrainData(mapX, mapY);
  }

  override getLocData(mapX: number, mapY: number, xteasMap: Map<number, number[]>): Int8Array | undefined {
    return this.files?.covers(mapX, mapY) ? this.files.locs(mapX, mapY) : super.getLocData(mapX, mapY, xteasMap);
  }
}

/** Cache index ids (RuneTek 5 / OSRS). */
export const IDX = {
  ANIMS: 0,
  SKELETONS: 1,
  CONFIGS: 2,
  INTERFACES: 3,
  /** Font metrics: each glyph's advance and the ascent (257 bytes a font). */
  FONT_METRICS: 13,
  MAPS: 5,
  MODELS: 7,
  SPRITES: 8,
  TEXTURES: 9,
  ANIM_KEYFRAMES: 22,
  META: 255,
} as const;

/** Config groups inside index 2. */
export const CONFIG = {
  UNDERLAY: 1,
  IDK: 3,
  OVERLAY: 4,
  LOC: 6,
  NPC: 9,
  OBJ: 10,
  SEQ: 12,
  SPOTANIM: 13,
  VARBIT: 14,
} as const;

/**
 * Indexes whose groups always hold exactly one file (id 0). Read without their reference tables, which
 * are large (models' alone is ~0.5 MB) and say nothing the viewer needs.
 */
export const SINGLE_FILE_INDEXES: readonly number[] = [IDX.SKELETONS, IDX.MODELS, IDX.SPRITES];

/** An index read without its reference table: every group is one container holding file 0. */
class SingleFileIndex extends CacheStoreIndexSync {
  constructor(id: number, store: CacheStore<ApiType.SYNC>) {
    super(id, ReferenceTable.INVALID_TABLE, store);
  }

  override archiveExists(archiveId: number): boolean {
    return this.read(archiveId).length > 0;
  }

  override getArchive(id: number): Archive {
    const data = this.read(id);
    if (data.length === 0) throw new Error(`group ${this.id}/${id} not in the cache`);
    return Archive.create(id, Container.decode(new ByteBuffer(data)).data);
  }

  override getFile(archiveId: number, fileId: number): ArchiveFile | undefined {
    return fileId === 0 ? this.getArchive(archiveId).getFile(0) : undefined;
  }
}

export function osrsCacheInfo(id = OSRS_CACHE_ID, revision = OSRS_CACHE_REVISION): CacheInfo {
  return { name: `openrs2-${id}`, game: 'oldschool', environment: 'live', revision, timestamp: '', size: 0 };
}

/**
 * What every ReplayCache over one store shares: its indexes' reference tables and its config archives,
 * decoded once (a session's stretches each make a cache over the same store, and decoding the configs
 * again took a 60 to 130 ms task each time). Both are read-only once decoded; a group is only decoded
 * once it is all held.
 */
const decodedOf = new WeakMap<FlatStore, Map<string, unknown>>();
const sharedKey = (key: string) => key.startsWith('idx') || key.startsWith('cfg');

export class ReplayCache {
  readonly store: FlatStore;
  readonly info: CacheInfo;
  /**
   * The music table of this build as [row, track] pairs (audio/musicRows), when the page fetched it
   * (cacheForReplay); null: the table bundled with the site (audio/musicTracks).
   */
  musicRows: readonly number[] | null = null;
  /**
   * The vars the replay records values for (vars.ts): multilocs picked by one of them are drawn apart
   * from the merged map and resolved again as the values change; their every variant is fetched.
   */
  recordedVars: ReadonlySet<VarKey> = new Set();
  /** Draw a house's empty hotspots (only when the replay shows building mode: vars.ts isBuildHotspot). */
  showBuildSpots = false;
  private readonly memo = new Map<string, unknown>();

  /** `revision`: the game build `cacheId` is (cacheVersions), which some config decoders depend on. */
  constructor(opts: FlatStoreOptions & { store?: FlatStore; revision?: number } = {}) {
    this.store = opts.store ?? new FlatStore(opts);
    this.info = osrsCacheInfo(this.store.cacheId, opts.revision ?? OSRS_CACHE_REVISION);
  }

  private once<T>(key: string, make: () => T): T {
    let memo = this.memo;
    if (sharedKey(key)) {
      memo = decodedOf.get(this.store) ?? new Map();
      decodedOf.set(this.store, memo);
    }
    if (!memo.has(key)) memo.set(key, make());
    return memo.get(key) as T;
  }

  index(id: number): CacheIndex {
    return this.once(`idx${id}`, () =>
      SINGLE_FILE_INDEXES.includes(id) ? new SingleFileIndex(id, this.store) : CacheIndexDat2.fromStore(id, this.store),
    );
  }

  /** An interface's components (index 3), by component id ((group << 16) | file). */
  /** A font's metrics (index 13, the group id of its glyph sprites), or null when not fetched. */
  fontMetrics(id: number): Uint8Array | null {
    return this.once(`fm${id}`, () => {
      try {
        if (!this.store.holds(IDX.META, IDX.FONT_METRICS) || !this.store.holds(IDX.FONT_METRICS, id)) return null;
        const f = this.index(IDX.FONT_METRICS).getArchive(id).getFile(0);
        return f ? new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength) : null;
      } catch {
        return null;
      }
    });
  }

  interfaceWidgets(group: number): Map<number, Widget> {
    return this.once(`if${group}`, () => {
      const a = this.index(IDX.INTERFACES).getArchive(group);
      const out = new Map<number, Widget>();
      for (const fid of a.fileIds) {
        const f = a.getFile(fid);
        const w = f ? decodeWidget((group << 16) | fid, f.data) : null;
        if (w) out.set(w.id, w);
      }
      return out;
    });
  }

  configArchive(group: number): Archive {
    return this.once(`cfg${group}`, () => this.index(IDX.CONFIGS).getArchive(group));
  }

  get underlays() {
    return this.once('underlays', () => new ArchiveUnderlayFloorTypeLoader(this.info, this.configArchive(CONFIG.UNDERLAY)));
  }
  get overlays() {
    return this.once('overlays', () => new ArchiveOverlayFloorTypeLoader(this.info, this.configArchive(CONFIG.OVERLAY)));
  }
  get locTypes() {
    return this.once('locTypes', () => new ArchiveLocTypeLoader(this.info, this.configArchive(CONFIG.LOC)));
  }
  get npcTypes() {
    return this.once('npcTypes', () => new ArchiveNpcTypeLoader(this.info, this.configArchive(CONFIG.NPC)));
  }
  get objTypes() {
    return this.once('objTypes', () => new ArchiveObjTypeLoader(this.info, this.configArchive(CONFIG.OBJ)));
  }
  get seqTypes() {
    return this.once('seqTypes', () => new ArchiveSeqTypeLoader(this.info, this.configArchive(CONFIG.SEQ)));
  }
  get idkTypes() {
    return this.once('idkTypes', () => new ArchiveTypeLoader(IdkType, this.info, this.configArchive(CONFIG.IDK)));
  }
  get spotAnimTypes() {
    return this.once('spotAnimTypes', () => new ArchiveTypeLoader(SpotAnimType, this.info, this.configArchive(CONFIG.SPOTANIM)));
  }
  get varManager() {
    return this.once('varManager', () => new VarManager(new ArchiveVarBitTypeLoader(this.info, this.configArchive(CONFIG.VARBIT))));
  }

  get models() {
    return this.once('models', () => new IndexModelLoader(this.index(IDX.MODELS)));
  }
  get textures() {
    return this.once('textures', () => SpriteTextureLoader.load(this.index(IDX.TEXTURES), this.index(IDX.SPRITES), this.info.revision >= 233));
  }
  get seqBases() {
    return this.once('seqBases', () => new IndexSeqBaseLoader(this.info, this.index(IDX.SKELETONS)));
  }
  get seqFrames() {
    return this.once('seqFrames', () => new Dat2SeqFrameLoader(this.info, this.index(IDX.ANIMS), this.seqBases));
  }
  get skeletalSeqs() {
    return this.once('skeletalSeqs', () => new IndexSkeletalSeqLoader(this.index(IDX.ANIM_KEYFRAMES), this.seqBases));
  }

  /**
   * Frame and keyframe loaders that open their index only when a frame is first asked for, so a
   * static scene never needs the frames' reference tables.
   */
  private get lazyFrames(): SeqFrameLoader {
    return this.once('lazyFrames', () => ({ load: (id: number) => this.seqFrames.load(id), clearCache: () => this.seqFrames.clearCache() }));
  }
  private get lazySkeletal(): SkeletalSeqLoader {
    return this.once('lazySkeletal', () => ({ load: (id: number) => this.skeletalSeqs.load(id), clearCache: () => this.skeletalSeqs.clearCache() }));
  }

  get locModels() {
    return this.once(
      'locModels',
      () => new LocModelLoader(this.locTypes, this.models, this.textures, this.seqTypes, this.lazyFrames, this.lazySkeletal),
    );
  }
  get npcModels() {
    return this.once(
      'npcModels',
      () =>
        new NpcModelLoader(this.npcTypes, this.models, this.textures, this.seqTypes, this.lazyFrames, this.lazySkeletal, this.varManager),
    );
  }
  get mapFiles() {
    return this.once('mapFiles', () => {
      const maps = this.index(IDX.MAPS);
      return new InstancedMapFileLoader(maps, new ModernMapFileIndex(maps));
    });
  }
  /** The map squares as stored, without the instance (what an instance copies from). */
  private get worldMapFiles() {
    return this.once('worldMapFiles', () => {
      const maps = this.index(IDX.MAPS);
      return new ModernMapFileLoader(maps, new ModernMapFileIndex(maps));
    });
  }
  private readonly instances = new Map<string, InstanceFiles>();
  /** The instance the map is read as (null: the open world). Its template squares must have been fetched. */
  get instance(): InstanceTemplate | null {
    return this.mapFiles.files?.t ?? null;
  }
  setInstance(t: InstanceTemplate | null): void {
    this.sceneBuilder.instanceChunks = t
      ? { baseX: t.baseX, baseY: t.baseY, empty: (level, cx, cy) => t.chunks[level][cx * INSTANCE_CHUNKS + cy] === -1 }
      : null;
    if (!t) {
      this.mapFiles.files = null;
      return;
    }
    let f = this.instances.get(t.key);
    if (!f) {
      const world = this.worldMapFiles;
      f = new InstanceFiles(t, {
        terrain: (x, y) => world.getTerrainData(x, y),
        locs: (x, y) => world.getLocData(x, y, new Map()),
        locSize: (id) => {
          const l = this.locTypes.load(id);
          return [l.sizeX, l.sizeY];
        },
        newFormat: this.sceneBuilder.newTerrainFormat,
      });
      this.instances.set(t.key, f);
    }
    this.mapFiles.files = f;
  }
  get sceneBuilder() {
    return this.once(
      'sceneBuilder',
      () => {
        const b = new SceneBuilder(this.info, this.mapFiles, this.underlays, this.overlays, this.locTypes, this.locModels, new Map());
        b.skipLoc = (t) => !this.showBuildSpots && isBuildHotspot(t);
        return b;
      },
    );
  }
}
