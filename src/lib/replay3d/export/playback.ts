/**
 * What the Director needs from replay playback: `fromPlayback` wraps the real one (playback.ts,
 * posed models between ticks); `stubPlayback` steps whole ticks with showFrame (for tests and as a
 * fallback). Both run on clip time: ms from the replay's first tick.
 */
import { tickAt, type TrackFrame } from '../camera/track';
import type { Playback } from '../playback';

export interface PlaybackLike {
  /** Clip length, ms. */
  readonly duration: number;
  /** Shows the scene at clip time `ms` (synchronously, or once the promise settles). */
  seek(ms: number): void | Promise<void>;
  play(): void;
  pause(): void;
  setSpeed(speed: number): void;
  /** Called with the clip time whenever it changes (playing, or after a seek). Returns unsubscribe. */
  onTick(cb: (ms: number) => void): () => void;
}

/**
 * Tick-stepped playback: `show(i)` draws frame i (e.g. `i => showFrame(view, replay, i)`). Only
 * redraws when the tick changes. Plays on requestAnimationFrame and stops at the end.
 */
export function stubPlayback(frames: readonly TrackFrame[], duration: number, show: (index: number) => void): PlaybackLike {
  let time = 0;
  let speed = 1;
  let shown = -1;
  let raf = 0;
  let last = 0;
  const subs = new Set<(ms: number) => void>();
  const emit = () => subs.forEach((cb) => cb(time));
  const draw = () => {
    const i = tickAt(frames, time);
    if (i !== shown && i >= 0) {
      shown = i;
      show(i);
    }
  };
  const step = (now: number) => {
    time = Math.min(duration, time + (now - last) * speed);
    last = now;
    draw();
    emit();
    if (time >= duration) {
      raf = 0;
      return;
    }
    raf = requestAnimationFrame(step);
  };
  return {
    duration,
    seek(ms) {
      time = Math.min(duration, Math.max(0, ms));
      draw();
      emit();
    },
    play() {
      if (raf) return;
      if (time >= duration) time = 0;
      last = performance.now();
      raf = requestAnimationFrame(step);
    },
    pause() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
    setSpeed(s) {
      speed = s;
    },
    onTick(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

/**
 * The real playback as the Director drives it. Seeking applies the moment at once (`update`), so an
 * export that seeks once per output frame steps the animation frame by frame. Time is reported on
 * every drawn frame; the clock's last moment (duration - 1) reads as the end, so out-points at the
 * very end are reached.
 */
export function fromPlayback(pb: Playback): PlaybackLike {
  const end = (ms: number) => (ms >= pb.duration - 1 ? pb.duration : ms);
  return {
    duration: pb.duration,
    seek(ms) {
      pb.seek(ms);
      pb.update();
    },
    play: () => pb.play(),
    pause: () => pb.pause(),
    setSpeed: (s) => pb.setSpeed(s),
    onTick: (cb) => pb.onFrame((ms) => cb(end(ms))),
  };
}
