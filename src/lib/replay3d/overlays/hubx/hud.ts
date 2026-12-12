/**
 * The redrawn hub plugins that draw on the interface's canvas rather than in the scene: placed by the
 * HUD (hud/draw.ts) at the recorded canvas's pixels, from each tick's settings (`extras.settings.hubx`,
 * so the viewer hiding a plugin hides these too).
 */
import type { HudExtras } from '../../hud/runelite';
import type { HudState } from '../../hud/state';
import type { Surface } from '../../hud/surface';
import { prayerMarkersRegion, type PrayerMarkersSettings } from './prayerMarkers';
import { vitalBarsRegion, type BarAssets, type VitalBarsSettings } from './vitalBars';

type Region = { x: number; y: number; surface: Surface };

/** The prayer book's interface. */
const PRAYER_GROUP = 541;

/** Drawn before the interfaces (OverlayLayer.UNDER_WIDGETS): Custom Vital Bars. */
export function hubxUnderWidgets(a: BarAssets, ex: HudExtras | null, st: HudState, groups: readonly number[], canvas: readonly [number, number], t: number): Region[] {
  const vb = ex?.settings.hubx.vitalBars as VitalBarsSettings | undefined;
  if (!vb || !ex) return [];
  const r = vitalBarsRegion(a, vb, { st, groups: new Set(groups), canvas, look: ex.settings.look, sinceHit: ex.sinceHit, regen: ex.regen, t });
  return r ? [r] : [];
}

/** Drawn over the interfaces (OverlayLayer.ABOVE_WIDGETS): Prayer Markers. */
export function hubxAboveWidgets(ex: HudExtras | null, st: HudState): Region[] {
  const pm = ex?.settings.hubx.prayerMarkers as PrayerMarkersSettings | undefined;
  if (!pm) return [];
  const r = prayerMarkersRegion(pm, st.side.get(PRAYER_GROUP));
  return r ? [r] : [];
}
