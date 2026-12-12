/**
 * Models the client draws in its interface (state.ts ModelItem): a dialogue's npc chathead, the
 * player's own chathead, a plain model or an item, posed by the widget's animation and drawn the way
 * the client's interface model view does: lit at ambient 64, contrast 768, turned by the widget's
 * rotation, pushed back by its zoom and projected about the widget's centre (itemIcon rasterModel).
 *
 * Written for this viewer against the vendored decoders; no client code is copied.
 */
import type { ReplayCache } from '../cache';
import { CYCLE_MS, seqFrameAt, TICK_MS, type SeqTiming } from '../actors';
import { animate } from '../playerModel';
import { applyBodyColours } from '../playerColours';
import { ITEM_OFFSET, KIT_OFFSET, type PlayerLooks } from '../planner';
import type { NpcType } from '../rs/config/npctype/NpcType';
import type { ObjType } from '../rs/config/objtype/ObjType';
import type { Model } from '../rs/model/Model';
import { ModelData } from '../rs/model/ModelData';
import { iconModel, iconSpec, rasterModel, relightExact, type PixelSprite } from './itemIcon';
import type { ModelItem } from './state';
import { noteProblem } from '../problems';

/** Client cycles a tick. */
const CYCLES_PER_TICK = TICK_MS / CYCLE_MS;

/** The npc a chathead is drawn from (a multi-npc's current form, as the scene does). */
export function headNpc(cache: ReplayCache, id: number): NpcType | undefined {
  const npc = cache.npcTypes.load(id);
  return npc.transforms ? npc.transform(cache.varManager, cache.npcTypes) : npc;
}

/** An npc's chathead model ids (none: it has no chathead). */
export function npcHeadModelIds(cache: ReplayCache, id: number): number[] {
  return (headNpc(cache, id)?.chatheadModelIds ?? []).filter((m) => m >= 0);
}

/** An item's chathead models for a gender (a helmet's head model), -1s left out. */
export function objHeadModelIds(obj: ObjType, gender: number): number[] {
  const ids = gender === 1 ? [obj.femaleHeadModel, obj.femaleHeadModel2] : [obj.maleHeadModel, obj.maleHeadModel2];
  return ids.filter((m) => m >= 0);
}

/** Every model the player's chathead in `looks` uses (kits' head models, items' head models). */
export function playerHeadModelIds(cache: ReplayCache, looks: PlayerLooks): number[] {
  const out: number[] = [];
  for (const v of looks.equipment) {
    if (v >= ITEM_OFFSET) out.push(...objHeadModelIds(cache.objTypes.load(v - ITEM_OFFSET), looks.gender));
    else if (v >= KIT_OFFSET) out.push(...cache.idkTypes.load(v - KIT_OFFSET).ifModelIds.filter((m) => m >= 0));
  }
  return out;
}

function mergeIds(cache: ReplayCache, ids: number[]): ModelData | undefined {
  const parts = ids.map((m) => cache.models.getModel(m)).filter((m): m is ModelData => !!m);
  if (!parts.length) return undefined;
  return parts.length === 1 ? parts[0] : ModelData.merge(parts, parts.length);
}

function recolour(md: ModelData, t: { recolorFrom?: number[]; recolorTo?: number[]; retextureFrom?: number[]; retextureTo?: number[] }): void {
  if (t.recolorFrom && t.recolorTo) for (let i = 0; i < t.recolorFrom.length; i++) md.recolor(t.recolorFrom[i], t.recolorTo[i]);
  if (t.retextureFrom && t.retextureTo) for (let i = 0; i < t.retextureFrom.length; i++) md.retexture(t.retextureFrom[i], t.retextureTo[i]);
}

/** The player's chathead: each slot's head part (with its recolours), merged, in the body's colours. */
export function playerHeadData(cache: ReplayCache, looks: PlayerLooks): ModelData | undefined {
  const parts: ModelData[] = [];
  for (const v of looks.equipment) {
    if (v >= ITEM_OFFSET) {
      const obj = cache.objTypes.load(v - ITEM_OFFSET);
      const md = mergeIds(cache, objHeadModelIds(obj, looks.gender));
      if (!md) continue;
      recolour(md, obj);
      parts.push(md);
    } else if (v >= KIT_OFFSET) {
      const kit = cache.idkTypes.load(v - KIT_OFFSET);
      const md = mergeIds(cache, kit.ifModelIds.filter((m) => m >= 0));
      if (!md) continue;
      recolour(md, kit);
      parts.push(md);
    }
  }
  if (!parts.length) return undefined;
  const merged = ModelData.merge(parts, parts.length);
  applyBodyColours(merged, looks.colours);
  return merged;
}

/** The lit, unposed model of an interface model item, or undefined (nothing to draw). */
export function widgetModel(cache: ReplayCache, it: Pick<ModelItem, 'type' | 'id'>, looks?: PlayerLooks | null): Model | undefined {
  let md: ModelData | undefined;
  if (it.type === 1) md = cache.models.getModel(it.id) ?? undefined;
  else if (it.type === 2) {
    const npc = headNpc(cache, it.id);
    if (!npc) return undefined;
    md = mergeIds(cache, npcHeadModelIds(cache, npc.id));
    if (md) recolour(md, npc);
  } else if (it.type === 3) md = looks ? playerHeadData(cache, looks) : undefined;
  else if (it.type === 4) return iconModel(cache, iconSpec(cache, it.id, 1), true);
  if (!md) return undefined;
  const model = md.light(cache.textures, 64, 768, -50, -10, -50);
  relightExact(md, model, 64, 768);
  return model;
}

/** A seq's frame timing (a skeletal seq: one frame a cycle), as the scene times actors. */
export function seqTiming(cache: ReplayCache, seqId: number): SeqTiming | undefined {
  const seq = cache.seqTypes.load(seqId);
  if (seq.isSkeletalSeq()) {
    const n = Math.max(1, seq.getSkeletalDuration());
    return { lengths: new Array(n).fill(1), frameStep: seq.frameStep, maxLoops: seq.maxLoops, looping: seq.looping };
  }
  if (!seq.frameIds?.length) return undefined;
  return { lengths: seq.frameLengths.map((l) => Math.max(1, l)), frameStep: seq.frameStep, maxLoops: seq.maxLoops, looping: seq.looping };
}

/**
 * The frame an interface animation shows `t` ticks into the replay, for one that started at tick
 * `since`. The client keeps an interface's animation going over and over (it starts again when it
 * runs out), so it loops.
 */
export function widgetFrame(timing: SeqTiming | undefined, since: number, t: number): number {
  if (!timing) return -1;
  return seqFrameAt(timing, Math.floor(Math.max(0, t - since) * CYCLES_PER_TICK), true);
}

/**
 * How far past its widget a model may reach (interface pixels a side): the client doesn't cut a model
 * to its widget (a chathead's 32x32 box holds about half the head), only to the interface around it.
 * A whole backdrop can be one small widget's model (the relic chooser's stone tablet is a 32x32 widget
 * drawn some 450 pixels wide), so it reaches far; what it draws is cut to the pixels it covers.
 */
export const MODEL_PAD = 320;

/** A drawn interface model: its pixels and where its top-left sits from the widget's top-left. */
export interface WidgetSprite extends PixelSprite {
  left: number;
  top: number;
}

/**
 * Draws a model as the interface does, centred on the widget's centre, turned and pushed back by the
 * widget's view, cut to the pixels it covers (`left`, `top`: their top-left from the widget's).
 */
export function rasterWidget(cache: ReplayCache, model: Model, it: Pick<ModelItem, 'w' | 'h' | 'rotX' | 'rotY' | 'rotZ' | 'zoom' | 'objView' | 'type' | 'id'>): WidgetSprite {
  const w = it.w + 2 * MODEL_PAD;
  const h = it.h + 2 * MODEL_PAD;
  const dst: PixelSprite = { width: w, height: h, pixels: new Int32Array(w * h) };
  // An item's own view (IF_SETOBJECT): its icon's angles and offsets, its zoom2d scaled to the widget's width.
  const obj = it.objView && it.type === 4 ? iconSpec(cache, it.id, 1).obj : null;
  const view = obj ?? widgetView(it);
  const zoom = obj ? Math.max(1, Math.trunc((obj.zoom2d * 32) / Math.max(1, it.w))) : it.zoom;
  rasterModel(cache, model, view, zoom, dst, MODEL_PAD + (it.w >> 1), MODEL_PAD + (it.h >> 1));
  return cropDrawn(dst, -MODEL_PAD, -MODEL_PAD);
}

/** A sprite cut to its drawn (non-zero) pixels; `left`, `top` move by what was cut. Nothing drawn: 1x1 empty. */
export function cropDrawn(s: PixelSprite, left: number, top: number): WidgetSprite {
  let x0 = s.width;
  let y0 = s.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < s.height; y++) {
    const row = y * s.width;
    for (let x = 0; x < s.width; x++) {
      if (s.pixels[row + x] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return { width: 1, height: 1, pixels: new Int32Array(1), left, top };
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const pixels = new Int32Array(cw * ch);
  for (let y = 0; y < ch; y++) pixels.set(s.pixels.subarray((y0 + y) * s.width + x0, (y0 + y) * s.width + x0 + cw), y * cw);
  return { width: cw, height: ch, pixels, left: left + x0, top: top + y0 };
}

/**
 * The client view angles of a recorded model widget. The recording carries RuneLite's getRotationX/Y/Z,
 * and RuneLite names the client's angles differently: its Y is the client's modelAngleZ (roll) and its Z
 * the client's modelAngleY (yaw). So rotZ turns the model about its upright axis, rotY rolls it.
 */
export function widgetView(it: Pick<ModelItem, 'rotX' | 'rotY' | 'rotZ'>): { xan2d: number; yan2d: number; zan2d: number; offsetX2d: number; offsetY2d: number } {
  return { xan2d: it.rotX, yan2d: it.rotZ, zan2d: it.rotY, offsetX2d: 0, offsetY2d: 0 };
}

/** Most posed frames kept drawn (a dialogue's head talks through a few dozen). */
const MAX_FRAMES = 256;
/** And at most this many cached pixels in all (~32 MB). */
const MAX_PIXELS = 8 << 20;

/**
 * Interface models drawn and kept: lit models by what they are, sprites by model, frame, view and size,
 * so a talking head costs a lookup once each of its frames has been drawn.
 */
export class WidgetModels {
  private readonly models = new Map<string, Model | null>();
  private readonly timings = new Map<number, SeqTiming | undefined>();
  private readonly sprites = new Map<string, WidgetSprite | null>();
  private pixelsHeld = 0;

  constructor(
    readonly cache: ReplayCache,
    /** The player's look for its chathead (type 3), when the replay carries it. */
    readonly looksOf?: (key: string) => PlayerLooks | null,
  ) {}

  private model(it: ModelItem, look: string | undefined): Model | null {
    const key = it.type === 3 ? `3:${look ?? ''}` : `${it.type}:${it.id}`;
    if (!this.models.has(key)) {
      let m: Model | null = null;
      try {
        m = widgetModel(this.cache, it, it.type === 3 && look ? this.looksOf?.(look) : null) ?? null;
      } catch (e) {
        console.warn('[replay3d hud] interface model', it.type, it.id, e);
        noteProblem('interface_model_failed', `type ${it.type} id ${it.type === 3 ? 'player' : it.id}`, e);
      }
      this.models.set(key, m);
    }
    return this.models.get(key) ?? null;
  }

  private timing(seq: number): SeqTiming | undefined {
    if (seq < 0) return undefined;
    if (!this.timings.has(seq)) {
      let t: SeqTiming | undefined;
      try {
        t = seqTiming(this.cache, seq);
      } catch {
        t = undefined;
      }
      this.timings.set(seq, t);
    }
    return this.timings.get(seq);
  }

  /** The item drawn `t` ticks into the replay (undefined: nothing to draw). `t` undefined: unposed. */
  sprite(it: ModelItem, t: number | undefined, look?: string): WidgetSprite | undefined {
    if (it.w <= 0 || it.h <= 0) return undefined;
    const base = this.model(it, look);
    if (!base) return undefined;
    const frame = t === undefined ? -1 : widgetFrame(this.timing(it.anim), it.since, t);
    const key = `${it.type}:${it.type === 3 ? look : it.id}:${it.anim}:${frame}:${it.rotX},${it.rotY},${it.rotZ},${it.zoom}:${it.w}x${it.h}`;
    if (!this.sprites.has(key)) {
      let out: WidgetSprite | null = null;
      try {
        const posed = frame >= 0 ? animate(this.cache, base, this.cache.seqTypes.load(it.anim), frame) : base;
        out = rasterWidget(this.cache, posed, it);
      } catch (e) {
        console.warn('[replay3d hud] interface model frame', it.type, it.id, it.anim, e);
        noteProblem('interface_model_failed', `type ${it.type} id ${it.type === 3 ? 'player' : it.id} anim ${it.anim}`, e);
      }
      const px = (s: PixelSprite | null | undefined) => (s ? s.width * s.height : 0);
      this.pixelsHeld += px(out);
      while (this.sprites.size && (this.sprites.size >= MAX_FRAMES || this.pixelsHeld > MAX_PIXELS)) {
        const old = this.sprites.keys().next().value as string;
        this.pixelsHeld -= px(this.sprites.get(old));
        this.sprites.delete(old);
      }
      this.sprites.set(key, out);
    }
    return this.sprites.get(key) ?? undefined;
  }
}
