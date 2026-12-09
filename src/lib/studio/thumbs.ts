/**
 * Clip thumbnails: which moment of a clip to show and how to shoot it. A thumbnail is tiny, so it
 * leaves the game interface off and frames the player close (the follow shot), and it shows the
 * clip's first moment of action (a kill, a hit, a drop) rather than its first frame, which is often
 * still loading and looks the same for every clip of one replay.
 */
import { MAX_SCENE_MS } from './effects';
import type { ReplayEvent, ReplayEventKind } from './events';
import type { Segment } from './sequence';

/** Internal size the still is drawn at (shown smaller, so it stays crisp on dense screens). */
export const THUMB_W = 320;
export const THUMB_H = 180;

/** What counts as action, best first. */
const ACTION: readonly ReplayEventKind[] = ['kill', 'death', 'hit', 'drop', 'level'];
/** Without any action: this far into the clip. */
export const THUMB_FALLBACK_MS = 1000;
/** A beat before the action reads better than the action's own tick. */
const LEAD_MS = 150;

/** Scene ms a clip's thumbnail shows. */
export function thumbMoment(seg: Pick<Segment, 'inMs' | 'outMs'>, events: readonly ReplayEvent[]): number {
  const len = seg.outMs - seg.inMs;
  const inside = events.filter((e) => ACTION.includes(e.kind) && e.at >= seg.inMs && e.at <= seg.outMs);
  if (inside.length) {
    // The first hit, kill or the like (the earliest of the best kind present would skip ahead too far).
    const first = inside.reduce((a, b) => (b.at < a.at ? b : a));
    return Math.round(Math.max(seg.inMs, first.at - LEAD_MS));
  }
  return Math.round(seg.inMs + Math.min(THUMB_FALLBACK_MS, len / 2));
}

/** How far a thumbnail crops in on the middle of its shot (the follow shot keeps you there). */
export const THUMB_CROP = 1.6;

/**
 * The clip as its thumbnail shoots it: no interface and none of its own effects, the follow shot
 * (unless it has a preset of its own) cropped in on the middle, where you stand.
 */
export function thumbShot<S extends Segment>(seg: S): S {
  return {
    ...seg,
    hud: false,
    effects: [{ id: 'thumb', kind: 'zoom', from: 0, to: MAX_SCENE_MS, scale: THUMB_CROP, x: 0.5, y: 0.52, rampIn: 0, rampOut: 0 }],
    camera: seg.camera === 'game' || seg.camera === 'path' ? 'follow' : seg.camera,
  };
}

/** Cache key for a clip's thumbnail: whatever changes the picture. */
export function thumbKey(seg: Segment, at: number): string {
  return JSON.stringify([seg.replayId, at, thumbShot(seg).camera, seg.look]);
}
