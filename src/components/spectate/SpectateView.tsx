'use client';

import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { hudHiddenGroups, type PictureSettings } from '@/lib/spectate/pictureRules';
import { PORTRAIT_QUERY, xpGained, type PortraitHud as Hud } from '@/lib/spectate/portraitRules';

import { ColourFilters, QualityBadge, QualitySheet } from './PictureControls';
import { usePictureSettings } from './pictureStore';
import PortraitHud from './PortraitHud';
import PortraitSheet from './PortraitSheet';
import { useActiveScene } from './useActiveScene';
import { usePicture, type PictureState } from './usePicture';
import { usePortraitCrop } from './usePortraitCrop';
import { usePortraitHud } from './usePortraitHud';

/** A phone held upright (lib/spectate/portraitRules PORTRAIT_QUERY): the portrait layout. */
export function usePortrait(): boolean {
  const sub = useCallback((on: () => void) => {
    const m = window.matchMedia(PORTRAIT_QUERY);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return useSyncExternalStore(sub, () => window.matchMedia(PORTRAIT_QUERY).matches, () => false);
}

export interface SpectateView {
  scene: ViewerScene | null;
  settings: PictureSettings;
  picture: PictureState;
  hud: Hud | null;
  tick: number;
  /** Interface groups the viewer's Game interface choice hides (added to their own Hide choices). */
  hiddenGroups: readonly number[];
  /** Draw the player's recorded interface at all (Game interface: Hide draws none; portrait draws ours instead). */
  recordedHud: boolean;
}

/**
 * Everything a player page needs for the viewer's picture and the portrait phone layout, from its scene
 * getter: the scene on screen, the picture settings applied to it, the tall crop following the player
 * (portrait, their own camera only), and the orbs and sheet read at the tick on screen.
 */
export function useSpectateView(getScene: () => ViewerScene | null, opts: { portrait: boolean; phone: boolean; followCrop: boolean }): SpectateView {
  const scene = useActiveScene(getScene);
  const settings = usePictureSettings();
  const picture = usePicture(scene, settings, { phone: opts.phone });
  usePortraitCrop(scene, opts.portrait && opts.followCrop);
  const { hud, tick } = usePortraitHud(opts.portrait ? scene : null);
  const hiddenGroups = useMemo(() => hudHiddenGroups(settings.hud), [settings.hud]);
  return { scene, settings, picture, hud, tick, hiddenGroups, recordedHud: !opts.portrait && settings.hud !== 'hide' };
}

/** Merges the viewer's own Hide choices with the Game interface choice's groups. */
export function withHidden(base: ReadonlySet<number>, extra: readonly number[]): ReadonlySet<number> {
  if (!extra.length) return base;
  const out = new Set(base);
  for (const g of extra) out.add(g);
  return out;
}

/**
 * The portrait overlay over the game (orbs, badge, who and how the camera works, the rotate hint) and
 * the quality sheet the badge opens. Hidden with the Game interface set to Hide, except the badge.
 */
export function PortraitOverlay({ v, rsn, camera, back, extra }: { v: SpectateView; rsn: string; camera: string; back?: ReactNode; extra?: ReactNode }) {
  const [quality, setQuality] = useState(false);
  const badge = <QualityBadge state={v.picture} onOpen={() => setQuality(true)} />;
  return (
    <>
      {v.settings.hud === 'hide' ? (
        <div className="pointer-events-none absolute right-2.5 top-2.5 z-[12]">
          <span className="pointer-events-auto">{badge}</span>
        </div>
      ) : (
        <PortraitHud hud={v.hud} rsn={rsn} camera={camera} badge={badge} colour={v.settings.colour} size={v.settings.size} back={back} extra={extra} />
      )}
      {quality && <QualitySheet rsn={rsn} settings={v.settings} state={v.picture} onClose={() => setQuality(false)} />}
    </>
  );
}

/** The sheet under the portrait game: inventory, gear, and stats with the experience gained over what is held. */
export function PortraitSheetFor({ v }: { v: SpectateView }) {
  const frames = v.scene?.replay.frames;
  const gained = useMemo(() => (frames && v.tick >= 0 ? xpGained(frames, v.tick) : []), [frames, v.tick]);
  const stats =
    gained.length > 0 ? (
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">Experience gained lately</p>
        <ul className="flex flex-col divide-y divide-card-border rounded-lg bg-tile-bg">
          {gained.slice(0, 12).map((g) => (
            <li key={g.skill} className="flex items-center justify-between px-2.5 py-1.5 text-[13px]">
              <span>{g.name}</span>
              <span className="tabular-nums text-text-muted">{g.xp.toLocaleString('en-GB')} xp</span>
            </li>
          ))}
        </ul>
      </div>
    ) : undefined;
  return <PortraitSheet hud={v.hud} stats={stats} />;
}

/** The colour filter for the page (mounted once per player). */
export function PictureColours({ v }: { v: SpectateView }) {
  return <ColourFilters colour={v.settings.colour} />;
}
