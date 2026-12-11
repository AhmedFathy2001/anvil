/**
 * Animation smoothing: a frame-based animation drawn part way from one keyframe to the next, as the
 * client draws it with RuneLite's Animation Smoothing plugin on (which many players run, most with
 * the GPU plugin). Without it the client shows each keyframe for its whole length; with it, every
 * client cycle (20 ms) poses the model `interval / length` of the way to the next frame
 * (RuneLite's Model interpolateFrames):
 *  - the two frames' transforms are walked together by skeleton group; a group only one of them moves
 *    takes the other's value as its default (0, or 128 for a scale);
 *  - rotations go the short way round (angles are 0-255);
 *  - alpha transforms are not tweened;
 *  - frames on different skeletons, or no next frame, or a counter of 0: the keyframe alone.
 * Skeletal animations already step every cycle and are not tweened here.
 *
 * Our frames keep the origin group the client puts before a transform apart (SeqFrame
 * resetOriginGroups); the walk puts it back in its place in the list, as the client decodes it.
 */
import type { ReplayCache } from './cache';
import type { SeqTween } from './actors';
import { animate } from './playerModel';
import { Model } from './rs/model/Model';
import type { SeqFrame } from './rs/model/seq/SeqFrame';
import { SeqTransformType } from './rs/model/seq/SeqTransformType';
import type { SeqType } from './rs/config/seqtype/SeqType';

/** A frame's transforms as the client lists them: each group once, in group order. */
interface FrameList {
  n: number;
  groups: Int32Array;
  x: Int32Array;
  y: Int32Array;
  z: Int32Array;
  /** Groups in rising order (the walk needs it; otherwise the frame is drawn untweened). */
  ordered: boolean;
}

const lists = new WeakMap<SeqFrame, FrameList>();

function listOf(f: SeqFrame): FrameList {
  let l = lists.get(f);
  if (l) return l;
  const cap = f.transformCount * 2;
  l = { n: 0, groups: new Int32Array(cap), x: new Int32Array(cap), y: new Int32Array(cap), z: new Int32Array(cap), ordered: true };
  const push = (g: number, x: number, y: number, z: number) => {
    if (l!.n > 0 && l!.groups[l!.n - 1] >= g) l!.ordered = false;
    l!.groups[l!.n] = g;
    l!.x[l!.n] = x;
    l!.y[l!.n] = y;
    l!.z[l!.n] = z;
    l!.n++;
  };
  for (let i = 0; i < f.transformCount; i++) {
    const origin = f.resetOriginGroups[i];
    if (origin !== -1) push(origin, 0, 0, 0);
    push(f.transformGroups[i], f.transformX[i], f.transformY[i], f.transformZ[i]);
  }
  lists.set(f, l);
  return l;
}

/** Java's int division (toward zero). */
const idiv = (a: number, b: number) => Math.trunc(a / b);

/**
 * Applies frame `a` tweened `interval / length` of the way to `b` onto `model` (its vertices as lit,
 * a copy of them). `labels`/`condition` pick the groups as an interleaved pose does (interleave.ts):
 * a group is moved when labels is absent, labels[group] === condition, or it is an origin.
 */
export function tweenTransforms(
  model: Model,
  a: SeqFrame,
  b: SeqFrame | null | undefined,
  interval: number,
  length: number,
  op14: boolean,
  labels?: boolean[],
  condition = false,
): void {
  const base = a.base;
  const la = b && b.base === base && interval > 0 && length > 0 ? listOf(a) : null;
  const lb = la && b ? listOf(b) : null;
  if (!la || !lb || !la.ordered || !lb.ordered) {
    model.transformInterpolated(base, a, undefined, labels, condition, op14, 0xffff);
    return;
  }
  let ia = 0;
  let ib = 0;
  const groups = base.types.length;
  for (let g = 0; g < groups && (ia < la.n || ib < lb.n); g++) {
    const inA = ia < la.n && la.groups[ia] === g;
    const inB = ib < lb.n && lb.groups[ib] === g;
    if (!inA && !inB) continue;
    const type = base.types[g];
    const still = type === SeqTransformType.SCALE || type === SeqTransformType.TYPE_10 ? 128 : 0;
    let ax = still;
    let ay = still;
    let az = still;
    if (inA) {
      ax = la.x[ia];
      ay = la.y[ia];
      az = la.z[ia];
      ia++;
    }
    let bx = still;
    let by = still;
    let bz = still;
    if (inB) {
      bx = lb.x[ib];
      by = lb.y[ib];
      bz = lb.z[ib];
      ib++;
    }
    let tx: number;
    let ty: number;
    let tz: number;
    if (type === SeqTransformType.ROTATE) {
      let dx = (bx - ax) & 0xff;
      let dy = (by - ay) & 0xff;
      let dz = (bz - az) & 0xff;
      if (dx >= 128) dx -= 256;
      if (dy >= 128) dy -= 256;
      if (dz >= 128) dz -= 256;
      tx = (ax + idiv(dx * interval, length)) & 0xff;
      ty = (ay + idiv(dy * interval, length)) & 0xff;
      tz = (az + idiv(dz * interval, length)) & 0xff;
    } else if (type === SeqTransformType.ALPHA) {
      tx = ax;
      ty = ay;
      tz = az;
    } else {
      tx = ax + idiv((bx - ax) * interval, length);
      ty = ay + idiv((by - ay) * interval, length);
      tz = az + idiv((bz - az) * interval, length);
    }
    if (labels && labels[g] !== condition && type !== SeqTransformType.ORIGIN) continue;
    model.transform(type, base.labels[g], tx, ty, tz, op14, base.masks[g] & 0xffff);
  }
}

/** The next frame of a tween, when it is worth drawing (a frame-based seq, the counter part way). */
export function tweenFrames(cache: ReplayCache, seq: SeqType, frame: number, tw: SeqTween | undefined): { a: SeqFrame; b: SeqFrame } | null {
  if (!tw || tw.interval <= 0 || tw.interval >= tw.length + 1 || seq.isSkeletalSeq() || !seq.frameIds) return null;
  const idA = seq.frameIds[frame];
  const idB = seq.frameIds[tw.next];
  if (idA === undefined || idB === undefined || idA === idB) return null;
  const a = cache.seqFrames.load(idA);
  const b = cache.seqFrames.load(idB);
  return a && b && a.base === b.base ? { a, b } : null;
}

/** A posed copy of a lit model in `frame` of `seq`, tweened toward the next frame (playerModel.animate when not). */
export function animateTweened(cache: ReplayCache, model: Model, seq: SeqType, frame: number, tw: SeqTween | undefined): Model {
  const f = model.vertexLabels ? tweenFrames(cache, seq, frame, tw) : null;
  if (!f || !tw) {
    // Always a copy: an npc's loader scales what comes back (its own lit model must stay as it is).
    const posed = animate(cache, model, seq, frame);
    return posed === model ? Model.copyAnimated(model, true, true) : posed;
  }
  const posed = Model.copyAnimated(model, !f.a.hasAlphaTransform && !f.b.hasAlphaTransform, !f.a.hasColorTransform && !f.b.hasColorTransform);
  Model.resetAnimateOrigin();
  tweenTransforms(posed, f.a, f.b, tw.interval, tw.length, seq.op14);
  posed.postAnimate();
  return posed;
}

/** The part of a pose key a tween adds: which step of the frame it is (none when drawn as the keyframe). */
export function tweenKey(tw: SeqTween | undefined): string {
  return tw && tw.interval > 0 ? `~${tw.interval}/${tw.length}>${tw.next}` : '';
}
