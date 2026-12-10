/**
 * One sweep worker (a child process of sweep.ts): loads the site's replay3d code against the split
 * cache on disk and runs jobs (a kind and a list of ids) sent over IPC, answering each id with its
 * time and the failures found. A failure is { c: class, m: detail }; the class is what the report
 * groups by, so it holds no ids.
 */
import { CONFIG, IDX, ReplayCache } from '../../src/lib/replay3d/cache.ts';
import { AUDIO_IDX, SoundBank } from '../../src/lib/replay3d/audio/bank.ts';
import { renderEffect, SoundEffect } from '../../src/lib/replay3d/audio/synth.ts';
import { drawSide, HudAssets } from '../../src/lib/replay3d/hud/draw.ts';
import { renderItemIcon } from '../../src/lib/replay3d/hud/itemIcon.ts';
import { minimapImage } from '../../src/lib/replay3d/hud/minimap.ts';
import type { SideItem } from '../../src/lib/replay3d/hud/state.ts';
import { Surface } from '../../src/lib/replay3d/hud/surface.ts';
import { layoutInterface, WidgetType } from '../../src/lib/replay3d/hud/widgets.ts';
import { ITEM_OFFSET, type PlayerLooks } from '../../src/lib/replay3d/planner.ts';
import { animate, objWearModelIds, PlayerModelLoader } from '../../src/lib/replay3d/playerModel.ts';
import type { SeqType } from '../../src/lib/replay3d/rs/config/seqtype/SeqType.ts';
import type { Model } from '../../src/lib/replay3d/rs/model/Model.ts';
import type { ModelData } from '../../src/lib/replay3d/rs/model/ModelData.ts';
import { buildSceneGeometry } from '../../src/lib/replay3d/three/sceneMesh.ts';
import { cacheRoot, DiskStore, groupsOnDisk } from './diskStore.ts';

export type Kind = 'map' | 'loc' | 'npc' | 'item' | 'seq' | 'spotanim' | 'interface' | 'texture' | 'sound' | 'music';
export interface Failure {
  c: string;
  m: string;
}
export interface JobResult {
  id: number;
  ms: number;
  f: Failure[];
  /** Skipped: nothing to check (an empty slot), counted apart from passes. */
  skip?: string;
}

const MAX_EXTENT = 1 << 15;
/** Rendering a track to PCM takes seconds: every Nth track is rendered, all are decoded. */
/**
 * Synthesis (sound effects) and rendering (music) are the heavy part of an audio check: every effect and
 * track is decoded, and one id in SWEEP_SYNTH_EVERY (default 50, about 2%) is also synthesised/rendered.
 */
const SYNTH_EVERY = Math.max(1, Number(process.env.SWEEP_SYNTH_EVERY ?? 50));

const store = new DiskStore(cacheRoot());
const cache = new ReplayCache({ store });

// ── failure helpers ──────────────────────────────────────────────────────────────────────────────

/** A message with its numbers taken out, so failures that differ only in ids share a class. */
export function norm(s: string): string {
  return s
    .replace(/0x[0-9a-f]+/gi, 'N')
    .replace(/-?\d+(\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/** The first stack frame inside the site's replay3d code: `file.ts fn`. */
function topFrame(e: unknown): string {
  const stack = e instanceof Error ? (e.stack ?? '') : '';
  for (const line of stack.split('\n').slice(1)) {
    const m = /at (?:(\S+) )?\(?.*\/replay3d\/(.+?\.ts):\d+:\d+\)?/.exec(line);
    if (m) return `${m[2]} ${m[1] ?? '<anon>'}`;
  }
  return '?';
}

function exceptionOf(stage: string, e: unknown): Failure {
  const name = e instanceof Error ? e.name : typeof e;
  const msg = e instanceof Error ? e.message : String(e);
  return { c: `${stage}: exception ${name}: ${norm(msg)} @ ${topFrame(e)}`, m: msg.slice(0, 300) };
}

/** Logged errors and warnings (the vendored loaders catch and log rather than throw). */
let logged: Failure[] = [];
for (const level of ['error', 'warn'] as const) {
  console[level] = (...args: unknown[]) => {
    const text = args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(' ');
    const err = args.find((a): a is Error => a instanceof Error);
    logged.push({ c: `logged ${level}: ${norm(text)}${err ? ` @ ${topFrame(err)}` : ''}`, m: text.slice(0, 300) });
  };
}

function guard<T>(out: Failure[], stage: string, fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e) {
    out.push(exceptionOf(stage, e));
    return undefined;
  }
}

/** Degenerate output of a built model: no faces, absurd extent, textures the cache doesn't define. */
function checkModel(out: Failure[], stage: string, m: Model | ModelData | undefined, ref?: { extent: number }, srcIds?: readonly number[]): { extent: number } | undefined {
  if (!m) {
    out.push({ c: `${stage}: no model built`, m: '' });
    return undefined;
  }
  if (m.verticesCount <= 0 || m.faceCount <= 0) {
    // Empty already as stored (an invisible placeholder model) is not ours to fix: say so apart.
    const src = srcIds?.map((id) => cache.models.getModel(id)?.faceCount ?? 0);
    const empty = src && src.length > 0 && src.every((n) => n === 0);
    out.push({ c: empty ? `${stage}: source model has no faces in the cache` : `${stage}: zero ${m.verticesCount <= 0 ? 'vertices' : 'faces'} after build`, m: `v ${m.verticesCount} f ${m.faceCount}${src ? ` models ${srcIds!.join(',')}` : ''}` });
    return undefined;
  }
  let lo = Infinity;
  let hi = -Infinity;
  let bad = 0;
  for (const arr of [m.verticesX, m.verticesY, m.verticesZ]) {
    for (let i = 0; i < m.verticesCount; i++) {
      const v = arr[i];
      if (!Number.isFinite(v)) bad++;
      else {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  }
  if (bad) out.push({ c: `${stage}: non-finite vertices`, m: `${bad} of ${m.verticesCount * 3}` });
  const extent = hi - lo;
  if (Math.abs(lo) > MAX_EXTENT || Math.abs(hi) > MAX_EXTENT) out.push({ c: `${stage}: vertex out of range (> ${MAX_EXTENT})`, m: `${lo}..${hi}` });
  if (ref && ref.extent > 16 && extent === 0) out.push({ c: `${stage}: posed model collapsed to a point`, m: `base extent ${ref.extent}` });
  if (ref && ref.extent > 16 && extent > ref.extent * 20) out.push({ c: `${stage}: posed model blown up (>20x base extent)`, m: `${ref.extent} -> ${extent}` });
  const tex = m.faceTextures;
  if (tex) {
    const defs = cache.textures.definitions;
    const missing = new Set<number>();
    for (let i = 0; i < m.faceCount; i++) if (tex[i] >= 0 && !defs.has(tex[i])) missing.add(tex[i]);
    if (missing.size) out.push({ c: `${stage}: face texture not in the cache`, m: [...missing].slice(0, 5).join(',') });
  }
  return { extent };
}

/** Frames to try of a seq: first and middle (frame index, or tick for skeletal). */
function sampleFrames(seq: SeqType): number[] {
  const n = seq.isSkeletalSeq() ? seq.getSkeletalDuration() : (seq.frameIds?.length ?? 0);
  if (n <= 0) return [];
  return n > 1 ? [0, n >> 1] : [0];
}

// ── kinds ────────────────────────────────────────────────────────────────────────────────────────

const WORLDAREA_GROUP = (98 << 8) | 199;

function sweepMap(group: number, out: Failure[]): string | undefined {
  if (group === WORLDAREA_GROUP) return 'world area group';
  const mx = group >> 8;
  const my = group & 0xff;
  const terrain = cache.mapFiles.getTerrainData(mx, my);
  if (!terrain) return 'no terrain';
  const bounds = { baseX: mx * 64, baseY: my * 64, sizeX: 64, sizeY: 64 };
  const built = guard(out, 'scene', () => buildSceneGeometry(cache, bounds, 0, () => 0));
  if (!built) return;
  let tris = 0;
  let nan = 0;
  for (const ch of built.chunks) {
    for (const g of [ch.opaque, ch.alpha, ch.decal, ch.decalAlpha]) {
      if (!g) continue;
      const pos = g.getAttribute('position');
      if (!pos) continue;
      tris += pos.count / 3;
      const a = pos.array as ArrayLike<number>;
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) nan++;
    }
  }
  if (tris === 0) out.push({ c: 'scene: no triangles where the square has terrain', m: '' });
  if (nan) out.push({ c: 'scene: non-finite vertex positions', m: `${nan}` });
  if (!Number.isFinite(built.groundY)) out.push({ c: 'scene: non-finite ground height', m: String(built.groundY) });
  const mm = guard(out, 'minimap', () => minimapImage(cache, built, 0));
  if (mm === null) out.push({ c: 'minimap: no image', m: '' });
  else if (mm) {
    let lit = 0;
    for (let i = 0; i < mm.pixels.length; i++) if (mm.pixels[i]) lit++;
    if (lit === 0 && tris > 0) out.push({ c: 'minimap: blank image where the scene has triangles', m: '' });
  }
}

function sweepLoc(id: number, out: Failure[]): string | undefined {
  const lt = cache.locTypes.load(id);
  if (!lt.models?.length) return lt.transforms ? 'multi-state (shown as its states)' : 'no models';
  for (const ids of lt.models) for (const mid of ids) if (!cache.store.holds(IDX.MODELS, mid)) out.push({ c: 'loc: model file not in the cache', m: String(mid) });
  const types = lt.types ?? [10];
  for (const type of new Set(types)) {
    const base = guard(out, 'loc model', () => cache.locModels.getModelAnimated(lt, type, 0, -1, -1));
    const ti = lt.types ? lt.types.indexOf(type) : 0;
    const ref = checkModel(out, 'loc model', base, undefined, lt.models[Math.max(0, ti)]);
    if (!ref || lt.seqId < 0) continue;
    const seq = guard(out, 'loc seq type', () => cache.seqTypes.load(lt.seqId));
    if (!seq) continue;
    for (const f of sampleFrames(seq)) checkModel(out, 'loc anim', guard(out, 'loc anim', () => cache.locModels.getModelAnimated(lt, type, 0, lt.seqId, f)), ref);
  }
}

function sweepNpc(id: number, out: Failure[]): string | undefined {
  const t = cache.npcTypes.load(id);
  if (!t.modelIds?.length && !t.transforms) return 'no models';
  const real = t.transforms ? guard(out, 'npc transform', () => t.transform(cache.varManager, cache.npcTypes)) : t;
  if (!real) return 'transforms to nothing (default vars)';
  for (const mid of real.modelIds ?? []) if (!cache.store.holds(IDX.MODELS, mid)) out.push({ c: 'npc: model file not in the cache', m: String(mid) });
  const base = guard(out, 'npc model', () => cache.npcModels.getModel(t, -1, -1));
  const ref = checkModel(out, 'npc model', base, undefined, real.modelIds);
  if (!ref) return;
  const seqs = [...new Set([real.idleSeqId, real.walkSeqId, real.runSeqId, real.turnLeftSeqId].filter((s) => s >= 0))];
  for (const s of seqs) {
    const seq = guard(out, 'npc seq type', () => cache.seqTypes.load(s));
    if (!seq) continue;
    for (const f of sampleFrames(seq)) {
      const posed = guard(out, 'npc anim', () => cache.npcModels.getModel(t, s, f));
      checkModel(out, 'npc anim', posed, ref);
    }
  }
}

function sweepItem(id: number, out: Failure[]): string | undefined {
  const obj = cache.objTypes.load(id);
  if (obj.name === 'null' && obj.noteTemplate < 0 && obj.placeholderTemplate < 0) return 'unused slot (named null)';
  const placeholder = obj.noteTemplate >= 0 || obj.placeholderTemplate >= 0;
  let checked = 0;
  for (const gender of [0, 1]) {
    const ids = objWearModelIds(obj, gender);
    if (!ids.length) continue;
    checked++;
    for (const mid of ids) if (!cache.store.holds(IDX.MODELS, mid)) out.push({ c: 'item worn: model file not in the cache', m: String(mid) });
    const looks: PlayerLooks = { equipment: [0, 0, 0, ITEM_OFFSET + id, 0, 0, 0, 0, 0, 0, 0, 0], gender, colours: [0, 0, 0, 0, 0] };
    const m = guard(out, `item worn`, () => new PlayerModelLoader(cache).getModel(looks));
    checkModel(out, `item worn ${gender ? 'female' : 'male'}`, m, undefined, ids);
  }
  if (obj.model != null && obj.model >= 0) {
    checked++;
    if (!cache.store.holds(IDX.MODELS, obj.model)) out.push({ c: 'item ground: model file not in the cache', m: String(obj.model) });
    const md = guard(out, 'item ground', () => {
      const d = cache.models.getModel(obj.model!);
      if (!d) return undefined;
      if (obj.recolorFrom) for (let i = 0; i < obj.recolorFrom.length; i++) d.recolor(obj.recolorFrom[i], obj.recolorTo[i]);
      if (obj.retextureFrom) for (let i = 0; i < obj.retextureFrom.length; i++) d.retexture(obj.retextureFrom[i], obj.retextureTo[i]);
      return d.light(cache.textures, 64, 768, -50, -10, -50);
    });
    checkModel(out, 'item ground', md, undefined, [obj.model]);
  }
  if (!checked && !placeholder) return 'no models';
  const icon = guard(out, 'item icon', () => renderItemIcon(cache, id, 1));
  if (!icon) {
    if (checked) out.push({ c: 'item icon: nothing drawn for an item with a model', m: '' });
  } else {
    let lit = 0;
    for (let i = 0; i < icon.pixels.length; i++) if (icon.pixels[i]) lit++;
    if (!lit) out.push({ c: 'item icon: blank sprite', m: `${icon.width}x${icon.height}` });
  }
}

/** A player body every seq is posed on, so frame decode and the transforms both run. */
let probe: Model | null = null;
function probeModel(): Model | null {
  if (probe) return probe;
  // The default male look: a full skinned body, so most seqs' bones have vertices to move.
  const looks: PlayerLooks = { equipment: [0, 0, 0, 0, 256 + 18, 0, 256 + 26, 256 + 36, 256 + 0, 256 + 33, 256 + 42, 256 + 10], gender: 0, colours: [0, 0, 0, 0, 0] };
  probe = new PlayerModelLoader(cache).getModel(looks) ?? null;
  return probe;
}

function sweepSeq(id: number, out: Failure[]): string | undefined {
  const seq = cache.seqTypes.load(id);
  if (seq.isSkeletalSeq()) {
    const sk = guard(out, 'seq skeletal', () => cache.skeletalSeqs.load(seq.skeletalId));
    if (!sk) {
      out.push({ c: 'seq skeletal: keyframes not loaded', m: String(seq.skeletalId) });
      return;
    }
    if (seq.getSkeletalDuration() <= 0) out.push({ c: 'seq skeletal: no duration (end <= start)', m: `${seq.skeletalStart}..${seq.skeletalEnd}` });
  } else {
    const ids = seq.frameIds ?? [];
    if (!ids.length) return 'no frames';
    if (seq.frameLengths && seq.frameLengths.length !== ids.length) out.push({ c: 'seq: frame lengths and frame ids differ in count', m: `${seq.frameLengths.length} vs ${ids.length}` });
    let missing = 0;
    for (const fid of ids) {
      const f = guard(out, 'seq frame', () => cache.seqFrames.load(fid));
      if (!f) missing++;
    }
    if (missing) out.push({ c: missing === ids.length ? 'seq frame: no frame decodes' : 'seq frame: some frames missing', m: `${missing}/${ids.length}` });
  }
  // Posed on a player body: exceptions only (a seq made for another skeleton legitimately
  // squashes a body it wasn't made for, so the shape says nothing here; npcs check shapes).
  const p = probeModel();
  if (!p) return;
  for (const f of sampleFrames(seq)) guard(out, 'seq pose', () => animate(cache, p, seq, f));
}

function sweepSpotAnim(id: number, out: Failure[]): string | undefined {
  const sa = cache.spotAnimTypes.load(id);
  if (sa.modelId == null || sa.modelId < 0) return 'no model';
  if (!cache.store.holds(IDX.MODELS, sa.modelId)) {
    out.push({ c: 'spotanim: model file not in the cache', m: String(sa.modelId) });
    return;
  }
  const m = guard(out, 'spotanim model', () => {
    const md = cache.models.getModel(sa.modelId);
    if (!md) return undefined;
    if (sa.recolorFrom) for (let i = 0; i < sa.recolorFrom.length; i++) md.recolor(sa.recolorFrom[i], sa.recolorTo[i]);
    if (sa.retextureFrom) for (let i = 0; i < sa.retextureFrom.length; i++) md.retexture(sa.retextureFrom[i], sa.retextureTo[i]);
    return md.light(cache.textures, sa.ambient + 64, sa.contrast + 850, -30, -50, -30);
  });
  const ref = checkModel(out, 'spotanim model', m, undefined, [sa.modelId]);
  if (!ref || !m || sa.sequenceId < 0) return;
  const seq = guard(out, 'spotanim seq', () => cache.seqTypes.load(sa.sequenceId));
  if (!seq) return;
  for (const f of sampleFrames(seq)) checkModel(out, 'spotanim anim', guard(out, 'spotanim anim', () => animate(cache, m, seq, f)), ref);
}

const ROOT = { x: 0, y: 0, w: 765, h: 503 };
let assets: HudAssets | null = null;

function sweepInterface(group: number, out: Failure[]): string | undefined {
  const widgets = guard(out, 'interface decode', () => cache.interfaceWidgets(group));
  if (!widgets) return;
  const files = cache.index(IDX.INTERFACES).getFileIds(group)?.length ?? 0;
  if (widgets.size === 0) return files ? 'old-format (if1) components only' : 'empty';
  if (widgets.size < files) out.push({ c: 'interface: some components not decoded (old format mixed in)', m: `${widgets.size}/${files}` });
  const rects = guard(out, 'interface layout', () => layoutInterface(widgets, ROOT));
  if (!rects) return;
  assets ??= new HudAssets(cache);
  const items: SideItem[] = [];
  for (const w of widgets.values()) {
    const r = rects.get(w.id);
    if (!r || w.hidden) continue;
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite)) {
      out.push({ c: 'interface layout: non-finite rectangle', m: `${w.id & 0xffff}` });
      continue;
    }
    if (r.w < 0 || r.h < 0 || r.w > 16384 || r.h > 16384) out.push({ c: 'interface layout: size out of range', m: `${w.id & 0xffff}: ${r.w}x${r.h}` });
    if (w.type === WidgetType.Graphic && w.sprite >= 0) {
      if (!cache.store.holds(IDX.SPRITES, w.sprite)) out.push({ c: 'interface: sprite not in the cache', m: `${w.id & 0xffff}: ${w.sprite}` });
      else if (!assets.sprite(w.sprite)) out.push({ c: 'interface: sprite does not decode', m: `${w.id & 0xffff}: ${w.sprite}` });
      items.push({ k: 'sprite', x: r.x, y: r.y, w: r.w, h: r.h, sprite: w.sprite, opacity: w.opacity, tiled: w.tiled, flip: (w.flipH ? 1 : 0) | (w.flipV ? 2 : 0) });
    } else if (w.type === WidgetType.Text && w.font >= 0) {
      if (!assets.font(w.font)) out.push({ c: 'interface: font missing or does not decode', m: `${w.id & 0xffff}: ${w.font}` });
      items.push({ k: 'text', x: r.x, y: r.y, w: r.w, h: r.h, font: w.font, colour: w.color, xAlign: w.xAlign, yAlign: w.yAlign, shadow: w.textShadow, text: w.text || 'Sample 123' });
    } else if (w.type === WidgetType.Rectangle) {
      items.push({ k: 'box', x: r.x, y: r.y, w: r.w, h: r.h, colour: w.color, opacity: w.opacity, filled: w.filled });
    } else if (w.type !== WidgetType.Layer && w.type !== WidgetType.Model && w.type !== WidgetType.Line && w.type !== WidgetType.Graphic && w.type !== WidgetType.Text) {
      out.push({ c: 'interface: component type the HUD does not know', m: `${w.id & 0xffff}: type ${w.type}` });
    }
  }
  const sf = new Surface(ROOT.w, ROOT.h);
  guard(out, 'interface draw', () => drawSide(sf, assets!, items, 0, 0));
}

function sweepTexture(id: number, out: Failure[]): string | undefined {
  const tex = cache.textures;
  if (!tex.definitions.has(id)) return 'not defined';
  const px = guard(out, 'texture', () => tex.getPixelsRgb(id, 128, false, 0.8));
  if (!px) return;
  let lit = 0;
  for (let i = 0; i < px.length; i++) if (px[i] & 0xffffff) lit++;
  if (!lit) out.push({ c: 'texture: all black/empty', m: '' });
}

function sweepSound(id: number, out: Failure[]): string | undefined {
  // Decoded here rather than through SoundBank.effect, which swallows the error.
  const bytes = guard(out, 'sound read', () => {
    const a = cache.index(AUDIO_IDX.EFFECTS).getArchive(id);
    const f = a.getFile(0) ?? (a.fileIds.length ? a.getFile(a.fileIds[0]) : undefined);
    return f ? new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength) : undefined;
  });
  if (!bytes) return out.length ? undefined : 'no file';
  const se = guard(out, 'sound decode', () => SoundEffect.decode(bytes));
  if (!se || id % SYNTH_EVERY !== 0) return;
  const pcm = guard(out, 'sound synth', () => renderEffect(se));
  if (!pcm) return;
  const s = pcm.samples;
  if (!s.length) {
    out.push({ c: 'sound: synthesises to no samples', m: `${bytes.length} bytes` });
    return;
  }
  if (s.length > 30 * pcm.rate) out.push({ c: 'sound: longer than 30 s', m: `${(s.length / pcm.rate).toFixed(1)} s` });
  let bad = 0;
  let peak = 0;
  for (let i = 0; i < s.length; i++) {
    const v = s[i];
    if (!Number.isFinite(v) || v < -1 || v > 1) bad++;
    else if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  if (bad) out.push({ c: 'sound: samples non-finite or out of range', m: `${bad}` });
  if (peak < 1e-4) out.push({ c: 'sound: silent', m: `${s.length} samples` });
}

function sweepMusic(id: number, out: Failure[]): string | undefined {
  const b = new SoundBank(cache);
  const song = guard(out, 'music decode', () => b.song(id));
  if (!song) {
    out.push({ c: 'music: does not decode', m: '' });
    return;
  }
  if (!song.events.length) return 'no events';
  if (!(song.duration > 0) || song.duration > 15 * 60) out.push({ c: 'music: duration out of range', m: `${song.duration}` });
  if (id % SYNTH_EVERY !== 0) return;
  const pcm = guard(out, 'music render', () => b.musicNow(id));
  if (!pcm) {
    out.push({ c: 'music: decoded but renders nothing', m: '' });
    return;
  }
  let bad = 0;
  let peak = 0;
  for (const ch of [pcm.left, pcm.right])
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i];
      if (!Number.isFinite(v)) bad++;
      else if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  if (bad) out.push({ c: 'music: non-finite samples', m: `${bad}` });
  if (peak > 1) out.push({ c: 'music: clipped (peak > 1)', m: peak.toFixed(2) });
  if (peak < 1e-4) out.push({ c: 'music: silent render', m: '' });
}

const RUN: Record<Kind, (id: number, out: Failure[]) => string | undefined> = {
  map: sweepMap,
  loc: sweepLoc,
  npc: sweepNpc,
  item: sweepItem,
  seq: sweepSeq,
  spotanim: sweepSpotAnim,
  interface: sweepInterface,
  texture: sweepTexture,
  sound: sweepSound,
  music: sweepMusic,
};

/** Ids of each kind, as the cache has them (asked by the parent once). */
export function listIds(kind: Kind, groupsOf: (index: number) => number[]): number[] {
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);
  switch (kind) {
    case 'map':
      return groupsOf(IDX.MAPS);
    case 'loc':
      return range(cache.locTypes.getCount());
    case 'npc':
      return range(cache.npcTypes.getCount());
    case 'item':
      return range(cache.objTypes.getCount());
    case 'seq':
      return range(cache.seqTypes.getCount());
    case 'spotanim':
      return range(cache.configArchive(CONFIG.SPOTANIM).lastFileId + 1);
    case 'interface':
      return groupsOf(IDX.INTERFACES);
    case 'texture':
      return [...cache.textures.definitions.keys()].sort((a, b) => a - b);
    case 'sound':
      return groupsOf(AUDIO_IDX.EFFECTS);
    case 'music':
      return groupsOf(AUDIO_IDX.MUSIC);
  }
}

export function runOne(kind: Kind, id: number): JobResult {
  logged = [];
  const f: Failure[] = [];
  const t0 = performance.now();
  let skip: string | undefined;
  try {
    skip = RUN[kind](id, f);
  } catch (e) {
    f.push(exceptionOf(kind, e));
  }
  const ms = performance.now() - t0;
  // Same class twice in one id counts once (a model failing in 4 frames is one broken npc).
  const seen = new Set<string>();
  const all = [...f, ...logged].filter((x) => (seen.has(x.c) ? false : (seen.add(x.c), true)));
  return skip && !all.length ? { id, ms, f: all, skip } : { id, ms, f: all };
}

if (process.send) {
  process.on('message', (msg: { kind: Kind; ids?: number[]; list?: boolean }) => {
    if (msg.list) {
      process.send!({ list: listIds(msg.kind, (i) => groupsOnDisk(store.root, i)) });
      return;
    }
    const results = (msg.ids ?? []).map((id) => runOne(msg.kind, id));
    process.send!({ results, rss: process.memoryUsage().rss });
  });
  process.send({ ready: true });
}
