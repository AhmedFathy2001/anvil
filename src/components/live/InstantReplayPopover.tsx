'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import { Icon } from '@/components/studio/icons';
import { INSTANT_REPLAY_ANGLES, INSTANT_REPLAY_SPEEDS, replayAngles, speedLabel, type InstantReplayAngle } from '@/lib/liveInstantReplayRules';
import { playheadOf } from '@/lib/replay3d/sceneClock';

import { ReplayIcon, steerCamera } from './InstantReplay';

/**
 * Instant replay as a pop-over, for a page whose picture is the streamer's own video (the embedded
 * stream page): the moment played from our game data at half speed, from another camera, while their
 * video keeps playing behind. It plays `/api/live/<key>/replay?from=&to=` (the stream's own stretch
 * route, which never hands a tick newer than the delay allows); the page gives the window, which must
 * end at or before what its video has shown (video time minus the sync offset), so nothing comes early.
 * Build the window with lib/liveInstantReplayRules instantReplayWindow.
 */
export default function InstantReplayPopover({
  streamKey,
  fromMs,
  toMs,
  title,
  onClose,
}: {
  streamKey: string;
  /** Game time (epoch ms) of the stretch to play. */
  fromMs: number;
  toMs: number;
  /** "Kill 23, 1:26" */
  title: string;
  onClose: () => void;
}) {
  const [angle, setAngle] = useState<InstantReplayAngle>('lowOrbit');
  const speed = INSTANT_REPLAY_SPEEDS[0];
  const [playing, setPlaying] = useState(false);
  const [hasTheirs, setHasTheirs] = useState(false);
  const scene = useRef<ViewerScene | null>(null);
  const undo = useRef<(() => void) | null>(null);
  const fill = useRef<HTMLDivElement>(null);
  const angleRef = useRef(angle);

  const aim = useCallback(() => {
    const sc = scene.current;
    undo.current?.();
    undo.current = null;
    if (!sc) return;
    const preset = INSTANT_REPLAY_ANGLES.find((a) => a.id === angleRef.current)?.preset ?? 'orbit';
    const first = sc.replay.frames.length ? Number(sc.replay.frames[0][0]) : fromMs;
    undo.current = steerCamera(sc, preset, first, () => (sc.replay.frames.length ? playheadOf(sc) : null));
  }, [fromMs]);

  const onScene = useCallback(
    (sc: ViewerScene | null) => {
      scene.current = sc;
      if (!sc) return;
      setHasTheirs(!!sc.cam.recorded);
      sc.playback.seek(0);
      sc.playback.setSpeed(speed);
      sc.playback.play();
      setPlaying(true);
      aim();
    },
    [aim, speed],
  );

  useEffect(() => {
    angleRef.current = angle;
    aim();
  }, [angle, aim]);

  // The bar, and a stop at the end (pressing play again starts it over).
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const pb = scene.current?.playback;
      if (!pb) return;
      if (fill.current) fill.current.style.width = `${pb.duration > 0 ? Math.min(100, (pb.time() / pb.duration) * 100) : 0}%`;
      if (pb.playing() !== playing) setPlaying(pb.playing());
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('keydown', esc);
      undo.current?.();
    };
  }, [onClose]);

  const toggle = () => {
    const pb = scene.current?.playback;
    if (!pb) return;
    if (pb.playing()) pb.pause();
    else {
      if (pb.time() >= pb.duration - 50) pb.seek(0);
      pb.play();
    }
  };

  const src = `/api/live/${encodeURIComponent(streamKey)}/replay?from=${Math.round(fromMs)}&to=${Math.round(toMs)}`;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(8,6,5,.66)] p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="Instant replay" className="w-full max-w-[760px] rounded-2xl border border-card-border bg-card-bg p-4 shadow-2xl shadow-black/80" data-testid="live-replay-popover">
        <div className="flex items-center gap-2.5">
          <span className="text-gold">
            <ReplayIcon size={18} />
          </span>
          <p className="font-display text-lg font-semibold">{title}</p>
          <span className="text-xs text-text-muted max-sm:hidden">Played from the game data at half speed</span>
          <BetaTag small />
          <button type="button" onClick={onClose} aria-label="Close replay" className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-md border border-card-border hover:border-gold/50 hover:text-gold">
            <Icon name="cross" size={14} />
          </button>
        </div>
        <div className="relative mt-3 aspect-video overflow-hidden rounded-[10px] bg-black">
          <Replay3DViewer id={0} src={src} fixture={false} bare autoplay={false} onScene={onScene} cameraKey={false} />
          <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/70 px-2 py-1 text-[11.5px] font-semibold text-white">{speedLabel(speed)}</span>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-md border border-card-border hover:border-gold/50 hover:text-gold">
            <Icon name={playing ? 'pause' : 'play'} size={14} />
          </button>
          <div className="relative h-1.5 flex-1 rounded-full bg-white/10">
            <div ref={fill} className="h-full rounded-full bg-gold" style={{ width: 0 }} />
          </div>
          <div role="radiogroup" aria-label="Camera" className="flex gap-1">
            {replayAngles(hasTheirs).map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={angle === a.id}
                onClick={() => setAngle(a.id)}
                className={`h-[30px] rounded-md border px-2.5 text-xs ${angle === a.id ? 'border-gold/60 bg-gold/15 text-gold' : 'border-card-border text-foreground/85 hover:border-gold/50'}`}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-2.5 text-xs text-text-muted">Their video keeps playing behind this. Close to go straight back to it.</p>
      </div>
    </div>
  );
}
