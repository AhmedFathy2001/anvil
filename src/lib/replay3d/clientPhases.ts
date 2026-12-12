/**
 * Where the client was in each actor's animations between ticks, from the frames the recorder took
 * of everyone else (`af`, gameView.othersTracks reads the positions from the same samples): each
 * sample names the pose (idle/walk/run) and its frame, and the action's frame.
 *
 * A sample is taken only when the actor moved, turned or changed pose, so a frame in it is where
 * the client was *then*, not now: an actor that stands still for seconds has one old sample. The
 * client steps every animation one cycle (20 ms) at a time from where it was, so a sample is an
 * anchor: the animation is stepped on from it (and drawn tweened, as the client draws it with
 * animation smoothing), never held on the sampled frame.
 *
 * Actions start when the client says: the server can hold one back a few cycles (the animation's
 * delay, during which the client shows the actor's pose), so a play recorded at frame 0 on a tick
 * often starts after it. The samples where the action's frame moves on place its start to within a
 * sample, for the whole play, instead of snapping it back when the next tick's frame disagrees.
 */
import { CYCLE_MS, seqFramePos, type FramePos, type SeqTiming } from './actors';

export interface PhaseSample {
  t: number;
  pose: number;
  poseFrame: number;
  /** The action's frame (-1: none sampled). */
  animFrame: number;
}

/** Samples kept per frame and actors per sample (the plugin sends at most 15 and 64). */
const MAX_SAMPLES = 30;
const MAX_ACTORS = 200;
/** Two samples further apart than this don't bracket a frame change (the actor sat unsampled between). */
const BRACKET_MS = 120;

/** Every actor's samples (others only: our own frames are in `mv`), by key, sorted by time. */
export function clientPhases(frames: readonly (readonly unknown[])[], times: readonly number[]): Map<string, PhaseSample[]> {
  const out = new Map<string, PhaseSample[]>();
  const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  for (let i = 1; i < frames.length; i++) {
    const ui = frames[i][5] as { af?: unknown } | null;
    const before = frames[i - 1][2];
    if (!ui || typeof ui !== 'object' || !Array.isArray(ui.af) || !Array.isArray(before)) continue;
    const wall = Number(frames[i][0]) - Number(frames[i - 1][0]);
    const span = (times[i] ?? 0) - (times[i - 1] ?? 0);
    for (const sample of ui.af.slice(0, MAX_SAMPLES)) {
      if (!Array.isArray(sample) || !int(sample[0])) continue;
      const t = times[i - 1] + (wall > 0 ? Math.min(1, Math.max(0, sample[0] / wall)) : 1) * span;
      for (const e of sample.slice(1, 1 + MAX_ACTORS)) {
        if (!Array.isArray(e) || e.length < 6 || !e.slice(0, 7).every(int)) continue;
        const a = before[e[0] as number] as unknown[] | undefined;
        if (!Array.isArray(a) || typeof a[0] !== 'string' || a[0] === 'me') continue;
        const pose = e[4] as number;
        const poseFrame = e[5] as number;
        const animFrame = e.length >= 7 ? (e[6] as number) : -1;
        let list = out.get(a[0]);
        if (!list) out.set(a[0], (list = []));
        list.push({
          t,
          pose: pose >= 0 && poseFrame >= 0 && poseFrame < 1024 ? pose : -1,
          poseFrame: pose >= 0 && poseFrame >= 0 && poseFrame < 1024 ? poseFrame : -1,
          animFrame: animFrame >= 0 && animFrame < 1024 ? animFrame : -1,
        });
      }
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.t - b.t);
  return out;
}

/** The last index with `t` at or before `ms` (-1 when none). */
function lastAt(list: readonly PhaseSample[], ms: number): number {
  let lo = 0;
  let hi = list.length - 1;
  if (hi < 0 || list[0].t > ms) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].t <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Cycles from a play's start to the cycle frame `f` first shows (seqFramePos's counting). */
export function cyclesToFrame(t: SeqTiming, f: number): number {
  if (f <= 0) return 0;
  let c = 1;
  for (let k = 0; k < f && k < t.lengths.length; k++) c += t.lengths[k];
  return c;
}

/**
 * When the frame sampled at `list[i]` (pose's or action's, by `field`) began: the moment between the
 * last sample showing another frame and the first showing this one, when they bracket the change.
 */
function frameStartAt(list: readonly PhaseSample[], i: number, field: 'poseFrame' | 'animFrame'): number {
  const s = list[i];
  let j = i;
  while (j > 0 && list[j - 1][field] === s[field] && list[j - 1].pose === s.pose && list[j].t - list[j - 1].t <= BRACKET_MS) j--;
  const prev = j > 0 ? list[j - 1] : null;
  return prev && list[j].t - prev.t <= BRACKET_MS ? (prev.t + list[j].t) / 2 : list[j].t;
}

/**
 * The pose `pose` at `ms` stepped on from the latest sample of it, or null when none is near: the
 * sample's frame began at its anchor and the client steps it a cycle at a time (looping).
 */
export function poseFromClient(list: readonly PhaseSample[] | undefined, pose: number, ms: number, tm: SeqTiming): FramePos | null {
  if (!list || pose < 0) return null;
  const i = lastAt(list, ms);
  if (i < 0) return null;
  // The latest sample of this pose (the pose itself can't have changed since unseen: a change is sampled).
  if (list[i].pose !== pose || list[i].poseFrame < 0 || list[i].poseFrame >= tm.lengths.length) return null;
  const at = frameStartAt(list, i, 'poseFrame');
  const start = at - cyclesToFrame(tm, list[i].poseFrame) * CYCLE_MS;
  return seqFramePos(tm, (ms - start) / CYCLE_MS, true);
}

/**
 * When an action play started by the client's samples: from each sample past frame 0 within
 * [from, to] (one play: up to the first frame that goes back), the starts that agree with it, all
 * of them together; null when there is no such sample. Frame 0 says nothing (it holds through the
 * action's delay).
 */
export function actionStartFromClient(list: readonly PhaseSample[] | undefined, from: number, to: number, tm: SeqTiming): number | null {
  if (!list) return null;
  let i = lastAt(list, from);
  if (i < 0 || list[i].t < from) i++;
  let lo = -Infinity;
  let hi = Infinity;
  let last = -1;
  let any = false;
  let latest: [number, number] | null = null;
  for (; i < list.length && list[i].t <= to; i++) {
    const f = list[i].animFrame;
    if (f < 0) continue;
    if (f < last) break;
    last = f;
    if (f === 0 || f >= tm.lengths.length) continue;
    const t = list[i].t;
    // Showing f at t: started at least cyclesToFrame(f) and less than cyclesToFrame(f + 1) cycles before.
    const a = t - (cyclesToFrame(tm, f + 1) - 1) * CYCLE_MS;
    const b = t - cyclesToFrame(tm, f) * CYCLE_MS;
    latest = [a, b];
    // The sample before it with a smaller frame (close enough to bracket): the change came after it.
    const p = i > 0 ? list[i - 1] : null;
    const b2 = p && p.animFrame >= 0 && p.animFrame < f && t - p.t <= BRACKET_MS ? p.t - cyclesToFrame(tm, f) * CYCLE_MS : -Infinity;
    lo = Math.max(lo, a, b2);
    hi = Math.min(hi, b);
    any = true;
  }
  if (!any) return null;
  if (lo <= hi) return (lo + hi) / 2;
  // Samples that disagree (a hitch): the latest says it best.
  return latest ? (latest[0] + latest[1]) / 2 : null;
}
