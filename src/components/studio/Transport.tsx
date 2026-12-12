'use client';

import SoundControls from '@/components/replay3d/SoundControls';

import { formatClock, useClock, type Clock } from './clock';
import { Icon } from './icons';
import { IconButton, Segmented } from './ui';

const SPEEDS = [0.25, 0.5, 1, 2] as const;

function TimeReadout({ clock, total }: { clock: Clock; total: number }) {
  const t = useClock(clock);
  return (
    <span className="whitespace-nowrap font-mono text-xs tabular-nums" data-testid="studio-time">
      <span className="text-foreground">{formatClock(t)}</span>
      <span className="text-text-dim"> / {formatClock(total)}</span>
    </span>
  );
}

/**
 * The controls under the viewport: moment and tick steps around play, the video's time, which clip
 * and camera are on (the camera badge lives here, not over the picture), speed, loop and fullscreen.
 */
export default function Transport(p: {
  clock: Clock;
  total: number;
  ready: boolean;
  playing: boolean;
  onPlay: () => void;
  onStep: (dir: 1 | -1) => void;
  onJump: (dir: 1 | -1) => void;
  clipIndex: number;
  clipCount: number;
  cameraLabel: string;
  badge: string | null;
  speed: number;
  onSpeed: (s: number) => void;
  loop: boolean;
  onLoop: () => void;
  fullscreen: boolean;
  onFullscreen: () => void;
  aspect: string;
  overlay?: boolean;
  /** The replays' owner's choice of how they sound (SoundControls). */
  heardDefault?: boolean;
  /** The per-track sound panel (components/voice/StudioTracks). */
  tracks?: React.ReactNode;
}) {
  return (
    <div className={`flex h-10 shrink-0 items-center gap-1 px-2 ${p.overlay ? '' : 'border-t border-card-border bg-brown-dark'}`}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <SoundControls lanes heardDefault={p.heardDefault} align="left" />
        {p.tracks}
        <span className="hidden items-center gap-1.5 truncate rounded-sm border border-card-border px-1.5 py-0.5 text-[11px] text-foreground/85 sm:inline-flex" title="Camera">
          <Icon name="camera" size={11} className="text-gold/80" />
          {p.cameraLabel}
        </span>
        {p.badge && <span className="hidden truncate rounded-sm bg-sky-500/20 px-1.5 py-0.5 text-[11px] text-sky-200 md:inline">{p.badge}</span>}
      </div>
      <div className="flex items-center gap-0.5">
        <IconButton icon="prevEvent" label="Previous moment" kbd="[" onClick={() => p.onJump(-1)} disabled={!p.ready} size="sm" />
        <IconButton icon="stepBack" label="One tick back" kbd="←" onClick={() => p.onStep(-1)} disabled={!p.ready} size="sm" />
        <button
          type="button"
          onClick={p.onPlay}
          disabled={!p.ready}
          aria-label={p.playing ? 'Pause' : 'Play'}
          title={`${p.playing ? 'Pause' : 'Play'} (Space)`}
          className="mx-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-gold text-brown-dark hover:bg-gold-light disabled:opacity-40"
        >
          <Icon name={p.playing ? 'pause' : 'play'} size={16} />
        </button>
        <IconButton icon="stepFwd" label="One tick on" kbd="→" onClick={() => p.onStep(1)} disabled={!p.ready} size="sm" />
        <IconButton icon="nextEvent" label="Next moment" kbd="]" onClick={() => p.onJump(1)} disabled={!p.ready} size="sm" />
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 overflow-hidden">
        <TimeReadout clock={p.clock} total={p.total} />
        {p.clipCount > 1 && (
          <span className="hidden whitespace-nowrap text-[11px] tabular-nums text-text-dim 2xl:inline">
            clip {p.clipIndex + 1} of {p.clipCount}
          </span>
        )}
        <span aria-hidden className="mx-1 hidden h-4 w-px bg-card-border 2xl:block" />
        <span className="hidden 2xl:inline-flex">
          <Segmented label="Speed" value={String(p.speed)} onChange={(v) => p.onSpeed(Number(v))} options={SPEEDS.map((s) => ({ value: String(s), label: `${s}x` }))} />
        </span>
        <button
          type="button"
          onClick={() => p.onSpeed(SPEEDS[(SPEEDS.indexOf(p.speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length])}
          title="Speed (click to change)"
          aria-label={`Speed ${p.speed}x, click to change`}
          className="h-7 rounded-sm border border-card-border px-1.5 font-mono text-[11px] tabular-nums text-text-muted hover:text-foreground 2xl:hidden"
        >
          {p.speed}x
        </button>
        <IconButton icon="loop" label="Loop the clip" kbd="L" active={p.loop} onClick={p.onLoop} disabled={!p.ready} size="sm" />
        <span className="hidden rounded-sm border border-card-border px-1 text-[10px] tabular-nums text-text-dim md:inline" title="Video shape">
          {p.aspect}
        </span>
        <IconButton icon={p.fullscreen ? 'exitFullscreen' : 'fullscreen'} label={p.fullscreen ? 'Leave fullscreen' : 'Fullscreen'} kbd="F" onClick={p.onFullscreen} size="sm" />
      </div>
    </div>
  );
}
