/**
 * Mixing an action animation with the walk/run one, as the client does when an actor moves while
 * attacking or casting: a frame-based action seq may list body-part groups it leaves to the movement
 * (its interleave list, `SeqType.masks`); the action frame moves every other group, the movement
 * frame moves the listed ones, and both move the origin groups. Skeletal seqs aren't mixed (the
 * action plays alone), nor are seqs without an interleave list.
 */
import type { ReplayCache } from './cache';
import { animate } from './playerModel';
import { Model } from './rs/model/Model';
import type { SeqType } from './rs/config/seqtype/SeqType';
import type { SeqBase } from './rs/model/seq/SeqBase';

export function canInterleave(action: SeqType, move: SeqType): boolean {
  return !!action.masks && action.masks.length > 1 && !action.isSkeletalSeq() && !move.isSkeletalSeq() && !!action.frameIds && !!move.frameIds;
}

/** Group → whether it is on the action's interleave list, for a skeleton's groups. */
function leftToMovement(base: SeqBase, masks: number[]): boolean[] {
  const out = new Array<boolean>(base.types.length).fill(false);
  for (const g of masks) if (g >= 0 && g < out.length) out[g] = true;
  return out;
}

/** A copy of a lit model posed in an action frame mixed with a movement frame. */
export function animateInterleaved(cache: ReplayCache, model: Model, action: SeqType, actionFrame: number, move: SeqType, moveFrame: number): Model {
  if (!canInterleave(action, move) || !model.vertexLabels) return animate(cache, model, action, actionFrame);
  const fa = cache.seqFrames.load(action.frameIds[actionFrame]);
  const fm = cache.seqFrames.load(move.frameIds[moveFrame]);
  if (!fa || !fm) return animate(cache, model, action, actionFrame);
  const posed = Model.copyAnimated(model, !fa.hasAlphaTransform && !fm.hasAlphaTransform, !fa.hasColorTransform && !fm.hasColorTransform);
  const masks = action.masks!;
  Model.resetAnimateOrigin();
  posed.transformInterpolated(fa.base, fa, undefined, leftToMovement(fa.base, masks), false, action.op14, 0xffff);
  Model.resetAnimateOrigin();
  posed.transformInterpolated(fm.base, fm, undefined, leftToMovement(fm.base, masks), true, move.op14, 0xffff);
  posed.postAnimate();
  return posed;
}
