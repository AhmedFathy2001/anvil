/**
 * A player's model from a replay `looks` entry: each of the twelve slots is either an item's wear
 * model or a body kit (identity kit), merged and lit the way the client lights players. Written for
 * this viewer (the rs-map-viewer code it builds on has no player models); the animation step is the
 * same as rs/config/npctype/NpcModelLoader's.
 *
 * Body colours (looks.colours: hair, torso, legs, feet, skin) are applied with the client's tables
 * (playerColours.ts).
 */
import type { ReplayCache } from './cache';
import { ITEM_OFFSET, KIT_OFFSET, type PlayerLooks } from './planner';
import { applyBodyColours } from './playerColours';
import type { IdkType } from './rs/config/idktype/IdkType';
import type { ObjType } from './rs/config/objtype/ObjType';
import type { SeqType } from './rs/config/seqtype/SeqType';
import { Model } from './rs/model/Model';
import { ModelData } from './rs/model/ModelData';

/** The item's wear models for a gender (up to three; -1 when absent). */
export function objWearModelIds(obj: ObjType, gender: number): number[] {
  return (gender === 1 ? [obj.femaleModel, obj.femaleModel1, obj.femaleModel2] : [obj.maleModel, obj.maleModel1, obj.maleModel2]).filter(
    (m) => m >= 0,
  );
}

export function kitModelIds(kit: IdkType): number[] {
  return (kit.modelIds ?? []).filter((m) => m >= 0);
}

export class PlayerModelLoader {
  private readonly lit = new Map<string, Model>();

  constructor(private readonly cache: ReplayCache) {}

  /** Every model id this look draws (for the planner). Needs the obj and idk configs. */
  modelIds(looks: PlayerLooks): number[] {
    const out: number[] = [];
    for (const v of looks.equipment) {
      if (v >= ITEM_OFFSET) out.push(...objWearModelIds(this.cache.objTypes.load(v - ITEM_OFFSET), looks.gender));
      else if (v >= KIT_OFFSET) out.push(...kitModelIds(this.cache.idkTypes.load(v - KIT_OFFSET)));
    }
    return out;
  }

  /** The merged, unlit model of a look, or undefined when no slot has a model. */
  getModelData(looks: PlayerLooks): ModelData | undefined {
    const parts: ModelData[] = [];
    for (const v of looks.equipment) {
      if (v >= ITEM_OFFSET) {
        const obj = this.cache.objTypes.load(v - ITEM_OFFSET);
        const subs = objWearModelIds(obj, looks.gender)
          .map((id) => this.cache.models.getModel(id))
          .filter((m): m is ModelData => !!m);
        if (!subs.length) continue;
        // IndexModelLoader decodes afresh on every call, so these are ours to change.
        const md = subs.length === 1 ? subs[0] : ModelData.merge(subs, subs.length);
        const offset = looks.gender === 1 ? obj.femaleOffset : obj.maleOffset;
        if (offset) md.translate(0, offset, 0);
        if (obj.recolorFrom) for (let i = 0; i < obj.recolorFrom.length; i++) md.recolor(obj.recolorFrom[i], obj.recolorTo[i]);
        if (obj.retextureFrom) for (let i = 0; i < obj.retextureFrom.length; i++) md.retexture(obj.retextureFrom[i], obj.retextureTo[i]);
        parts.push(md);
      } else if (v >= KIT_OFFSET) {
        const kit = this.cache.idkTypes.load(v - KIT_OFFSET);
        const subs = kitModelIds(kit)
          .map((id) => this.cache.models.getModel(id))
          .filter((m): m is ModelData => !!m);
        if (!subs.length) continue;
        // IndexModelLoader decodes afresh on every call, so these are ours to change.
        const md = subs.length === 1 ? subs[0] : ModelData.merge(subs, subs.length);
        if (kit.recolorFrom) for (let i = 0; i < kit.recolorFrom.length; i++) md.recolor(kit.recolorFrom[i], kit.recolorTo[i]);
        if (kit.retextureFrom) for (let i = 0; i < kit.retextureFrom.length; i++) md.retexture(kit.retextureFrom[i], kit.retextureTo[i]);
        parts.push(md);
      }
    }
    if (!parts.length) return undefined;
    const merged = ModelData.merge(parts, parts.length);
    applyBodyColours(merged, looks.colours);
    return merged;
  }

  /**
   * The lit model of a look, posed at `frame` of `seqId` when one is given (frame is the frame index
   * for frame-based seqs, the tick for skeletal ones, as NpcModelLoader takes them).
   */
  getModel(looks: PlayerLooks, seqId = -1, frame = -1): Model | undefined {
    const key = `${looks.gender}:${looks.equipment.join(',')}:${looks.colours.join(',')}`;
    let model = this.lit.get(key);
    if (!model) {
      const data = this.getModelData(looks);
      if (!data) return undefined;
      model = data.light(this.cache.textures, 64, 850, -30, -50, -30);
      this.lit.set(key, model);
    }
    if (seqId === -1 || frame === -1) return model;
    return animate(this.cache, model, this.cache.seqTypes.load(seqId), frame);
  }
}

/** A posed copy of a lit model (NpcModelLoader.transformNpcModel, for any model). */
export function animate(cache: ReplayCache, model: Model, seqType: SeqType, frame: number): Model {
  if (seqType.isSkeletalSeq()) {
    const skeletalSeq = cache.skeletalSeqs.load(seqType.skeletalId);
    if (!skeletalSeq) return Model.copyAnimated(model, true, true);
    const posed = Model.copyAnimated(model, !skeletalSeq.hasAlphaTransform, true);
    posed.animateSkeletal(skeletalSeq, frame);
    return posed;
  }
  if (!seqType.frameIds || seqType.frameIds.length === 0) return Model.copyAnimated(model, true, true);
  const seqFrame = cache.seqFrames.load(seqType.frameIds[frame]);
  if (!seqFrame) return model;
  const posed = Model.copyAnimated(model, !seqFrame.hasAlphaTransform, !seqFrame.hasColorTransform);
  posed.animate(seqFrame, undefined, seqType.op14);
  return posed;
}
