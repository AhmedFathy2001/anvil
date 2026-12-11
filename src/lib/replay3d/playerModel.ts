/**
 * A player's model from a replay `looks` entry: each of the twelve slots is either an item's wear
 * model or a body kit (identity kit), merged and lit the way the client lights players. Written for
 * this viewer (the rs-map-viewer code it builds on has no player models); the animation step is the
 * same as rs/config/npctype/NpcModelLoader's.
 *
 * Body colours (looks.colours: hair, torso, legs, feet, skin) are applied with the client's tables
 * (playerColours.ts).
 *
 * What the client draws, and so what this draws:
 *  - The recorded equipment array is the client's (PlayerComposition.getEquipmentIds), so the body
 *    kit an item covers is already 0 there (the server leaves out the arms under a platebody, the
 *    hair under a full helm). `withHiddenKits` applies the same rule from the items' wear slots
 *    (ObjType wearPos2/wearPos3) in case a look ever carries both.
 *  - An animation can put something else in the hands while it plays (SeqType leftHandItem /
 *    rightHandItem: a special attack shows its weapon): `looksDuringSeq`.
 *  - The parts are merged in slot order, each keeping its own vertices (ModelData.merge), lit once
 *    as the client lights players (ambient 64, contrast 850, light -30,-50,-30).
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
  const ids = gender === 1 ? [obj.femaleModel, obj.femaleModel1, obj.femaleModel2] : [obj.maleModel, obj.maleModel1, obj.maleModel2];
  // The client draws nothing for an item without a first wear model (ObjType.getWearModel).
  return ids[0] < 0 ? [] : ids.filter((m) => m >= 0);
}

export function kitModelIds(kit: IdkType): number[] {
  return (kit.modelIds ?? []).filter((m) => m >= 0);
}

/** Equipment slots of the body kits that are never items (arms, hair, jaw). */
const KIT_ONLY_SLOTS = new Set([6, 8, 11]);

/**
 * The equipment with every body kit an equipped item covers taken out: an item's second and third
 * wear slots (ObjType wearPos2 / wearPos3, -1 when none) name the kit slots it hides.
 */
export function withHiddenKits(equipment: number[], wearSlots: (objId: number) => [number, number]): number[] {
  let out = equipment;
  for (const v of equipment) {
    if (v < ITEM_OFFSET) continue;
    for (const slot of wearSlots(v - ITEM_OFFSET)) {
      if (!KIT_ONLY_SLOTS.has(slot)) continue;
      const k = out[slot];
      if (k >= KIT_OFFSET && k < ITEM_OFFSET) {
        if (out === equipment) out = equipment.slice();
        out[slot] = 0;
      }
    }
  }
  return out;
}

/**
 * A seq's hand item (SeqType leftHandItem / rightHandItem, -1 when the seq leaves the hand alone)
 * as an equipment value: the cache keeps the item as obj id + 512 (the client's old equipment
 * encoding), 0 for an empty hand.
 */
export function seqHandValue(v: number): number {
  return v >= 512 ? ITEM_OFFSET + v - 512 : 0;
}

/** The look as drawn while `seq` plays: its hand items (if it has any) in the weapon and shield slots. */
export function looksDuringSeq(looks: PlayerLooks, seq: Pick<SeqType, 'leftHandItem' | 'rightHandItem'> | undefined): PlayerLooks {
  if (!seq || (seq.leftHandItem < 0 && seq.rightHandItem < 0)) return looks;
  const equipment = looks.equipment.slice();
  if (seq.leftHandItem >= 0) equipment[5] = seqHandValue(seq.leftHandItem);
  if (seq.rightHandItem >= 0) equipment[3] = seqHandValue(seq.rightHandItem);
  if (equipment[5] === looks.equipment[5] && equipment[3] === looks.equipment[3]) return looks;
  return { ...looks, equipment };
}

export class PlayerModelLoader {
  private readonly lit = new Map<string, Model>();

  constructor(private readonly cache: ReplayCache) {}

  /**
   * Every model id this look draws (for the planner), and the hand items of `seqIds` it may hold
   * while they play. Needs the obj, idk and seq configs.
   */
  modelIds(looks: PlayerLooks, seqIds: Iterable<number> = []): number[] {
    const out: number[] = [];
    for (const v of looks.equipment) {
      if (v >= ITEM_OFFSET) out.push(...objWearModelIds(this.cache.objTypes.load(v - ITEM_OFFSET), looks.gender));
      else if (v >= KIT_OFFSET) out.push(...kitModelIds(this.cache.idkTypes.load(v - KIT_OFFSET)));
    }
    for (const id of seqIds) {
      if (id < 0) continue;
      const seq = this.cache.seqTypes.load(id);
      for (const v of [seq.leftHandItem, seq.rightHandItem]) {
        if (v >= 512) out.push(...objWearModelIds(this.cache.objTypes.load(seqHandValue(v) - ITEM_OFFSET), looks.gender));
      }
    }
    return out;
  }

  /** The look as drawn while `seqId` plays (its hand items), for keying and building models. */
  looksDuringSeq(looks: PlayerLooks, seqId: number): PlayerLooks {
    return seqId < 0 ? looks : looksDuringSeq(looks, this.cache.seqTypes.load(seqId));
  }

  /** The merged, unlit model of a look, or undefined when no slot has a model. */
  getModelData(looks: PlayerLooks): ModelData | undefined {
    return this.build(looks).data;
  }

  /**
   * The merged, unlit model of a look, and whether every part's model was there: a model file not
   * fetched yet (flatStore fetches it on demand) leaves its part out, and the model is then not whole.
   */
  private build(looks: PlayerLooks): { data: ModelData | undefined; whole: boolean } {
    let whole = true;
    const load = (id: number) => {
      const m = this.cache.models.getModel(id);
      if (!m) whole = false;
      return m;
    };
    const parts: ModelData[] = [];
    const equipment = withHiddenKits(looks.equipment, (id) => {
      const o = this.cache.objTypes.load(id);
      return [o.op14, o.op27];
    });
    for (const v of equipment) {
      if (v >= ITEM_OFFSET) {
        const obj = this.cache.objTypes.load(v - ITEM_OFFSET);
        const subs = objWearModelIds(obj, looks.gender)
          .map(load)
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
          .map(load)
          .filter((m): m is ModelData => !!m);
        if (!subs.length) continue;
        // IndexModelLoader decodes afresh on every call, so these are ours to change.
        const md = subs.length === 1 ? subs[0] : ModelData.merge(subs, subs.length);
        if (kit.recolorFrom) for (let i = 0; i < kit.recolorFrom.length; i++) md.recolor(kit.recolorFrom[i], kit.recolorTo[i]);
        if (kit.retextureFrom) for (let i = 0; i < kit.retextureFrom.length; i++) md.retexture(kit.retextureFrom[i], kit.retextureTo[i]);
        parts.push(md);
      }
    }
    if (!parts.length) return { data: undefined, whole };
    const merged = ModelData.merge(parts, parts.length);
    applyBodyColours(merged, looks.colours);
    return { data: merged, whole };
  }

  /** The key a look's lit model is kept under. */
  static keyOf(looks: PlayerLooks): string {
    return `${looks.gender}:${looks.equipment.join(',')}:${looks.colours.join(',')}`;
  }

  /**
   * The lit model of a look and whether it is whole (every part's model file was there). Only whole
   * ones are kept: one missing a part is built again on the next ask, once its file has come.
   * Throws when a config it needs isn't fetched (MissingGroupError).
   */
  litModel(looks: PlayerLooks): { model: Model | undefined; whole: boolean } {
    const key = PlayerModelLoader.keyOf(looks);
    const kept = this.lit.get(key);
    if (kept) return { model: kept, whole: true };
    const { data, whole } = this.build(looks);
    const model = data?.light(this.cache.textures, 64, 850, -30, -50, -30);
    if (model && whole) this.lit.set(key, model);
    return { model, whole };
  }

  /**
   * The lit model of a look, posed at `frame` of `seqId` when one is given (frame is the frame index
   * for frame-based seqs, the tick for skeletal ones, as NpcModelLoader takes them).
   */
  getModel(looks: PlayerLooks, seqId = -1, frame = -1): Model | undefined {
    const model = this.litModel(looks).model;
    if (!model) return undefined;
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
