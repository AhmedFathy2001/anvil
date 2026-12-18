/**
 * The redrawn hub plugins that draw on the interface's canvas rather than in the scene: placed by the
 * HUD (hud/draw.ts) at the recorded canvas's pixels, from each tick's settings (`extras.settings.hubx`,
 * so the viewer hiding a plugin hides these too).
 */
import type { ExtrasAssets, HudExtras } from '../../hud/runelite';
import type { PixelSprite } from '../../hud/itemIcon';
import type { HudState } from '../../hud/state';
import { Surface } from '../../hud/surface';
import { AMULET_OF_BOUNTY, amuletOfBountyTimeline, type AmuletOfBountySettings } from './amuletOfBounty';
import { CLOG_GROUP, clogLuckRegion, clogLuckTimeline, type ClogLuckSettings, type ClogSeen } from './collectionLogLuck';
import { fpsText, fpsTimeline, type FpsControlSettings } from './fpsControl';
import { heartPaint, IMBUED_HEART, imbuedHeartTimeline, SATURATED_HEART, type ImbuedHeartSettings } from './imbuedHeart';
import { flickLine, type PrayerFlickSettings } from './prayerFlick';
import { prayerMarkersRegion, type PrayerMarkersSettings } from './prayerMarkers';
import type { TapeFrame } from './types';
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

/** The orbs by the minimap, and their frame's sprite. */
const ORBS_GROUP = 160;
const ORB_FRAME = 1071;

/**
 * Drawn over the interfaces (OverlayLayer.ABOVE_WIDGETS): Prayer Markers, Prayer's flick helper, FPS Control; and
 * Collection Log Luck's labels (drawn after the collection log, which nothing the HUD draws covers). `t`: replay time in ticks.
 */
export function hubxAboveWidgets(a: Pick<ExtrasAssets, 'font'>, ex: HudExtras | null, st: HudState, canvas: readonly [number, number], t: number): Region[] {
  if (!ex) return [];
  const out: Region[] = [];
  const hx = ex.settings.hubx;
  const cl = hx.collectionLogLuck as ClogLuckSettings | undefined;
  const clog = cl ? st.side.get(CLOG_GROUP) : undefined;
  if (cl && clog) {
    const r = clogLuckRegion(a.font(ex.settings.look.font), cl, clog, (ex.hubx?.collectionLogLuck as ClogSeen | null | undefined) ?? null);
    if (r) out.push(r);
  }
  const pm = hx.prayerMarkers as PrayerMarkersSettings | undefined;
  const r = pm ? prayerMarkersRegion(pm, st.side.get(PRAYER_GROUP)) : null;
  if (r) out.push(r);
  const pf = hx.prayerFlick as PrayerFlickSettings | undefined;
  if (pf && (pf.always || st.pray !== 0)) {
    // The prayer orb: the second frame down (hitpoints, prayer, run energy, special attack).
    const frames = (st.side.get(ORBS_GROUP) ?? []).filter((it) => it.k === 'sprite' && it.sprite === ORB_FRAME) as { x: number; y: number; h: number }[];
    const orb = frames.length >= 2 ? [...frames].sort((p, q) => p.y - q.y)[1] : null;
    const line = orb ? flickLine(orb, t - Math.floor(t)) : null;
    if (line) {
      const sf = new Surface(1, line.h);
      sf.fillRect(0, 0, 1, line.h, pf.colour & 0xffffff, pf.colour >>> 24);
      out.push({ x: line.x, y: line.y, surface: sf });
    }
  }
  const fc = hx.fpsControl as FpsControlSettings | undefined;
  const fps = ex.hubx?.fpsControl as number | null | undefined;
  const f = fc && fps != null ? a.font(ex.settings.look.font) : null;
  if (f && fc && fps != null) {
    const p = fpsText(fps, fc.limited, canvas[0], (s) => f.width(s));
    const w = f.width(p.text) + 1;
    const sf = new Surface(w, 16);
    f.draw(sf, p.text, 0, 12, p.rgb);
    out.push({ x: p.x, y: p.y - 12, surface: sf });
  }
  return out;
}

/** What the HUD's hub plugins keep per tick (by plugin id), worked out once from the tape; null when none is on. */
export function hubxHudTimeline(frames: readonly TapeFrame[], hubxAt: (i: number) => Readonly<Record<string, unknown>>): Record<string, unknown>[] | null {
  const on = (id: string) => frames.some((_, i) => hubxAt(i)[id] != null);
  const fps = on('fpsControl') ? fpsTimeline(frames) : null;
  const heart = on('imbuedHeart') ? imbuedHeartTimeline(frames) : null;
  const bounty = on('amuletOfBounty') ? amuletOfBountyTimeline(frames, (i) => (hubxAt(i).amuletOfBounty as AmuletOfBountySettings | undefined) ?? null) : null;
  const clog = on('collectionLogLuck') ? clogLuckTimeline(frames, (i) => hubxAt(i).collectionLogLuck != null) : null;
  if (!fps && !heart && !bounty && !clog) return null;
  return frames.map((_, i) => ({ fpsControl: fps?.[i] ?? null, imbuedHeart: heart?.[i] ?? false, amuletOfBounty: bounty?.[i] ?? false, collectionLogLuck: clog?.[i] ?? null }));
}

/** The icons the item extras draw with. */
export type ItemExtrasAssets = Pick<ExtrasAssets, 'icon' | 'bareIcon'>;

/**
 * Over one item in an inventory interface (showOnInventory; x, y its slot's top-left, 36 by 32): Amulet Of Bounty Alerter's green box on
 * the amulet, Imbued Heart Notifier's fill and outline on a heart that's ready. `outline` gives an icon's
 * outline pixels (hud/runelite's, cached).
 */
export function hubxItemExtras(sf: Surface, a: ItemExtrasAssets, ex: HudExtras, id: number, qty: number, x: number, y: number, outline: (p: PixelSprite) => readonly number[]): void {
  const hx = ex.settings.hubx;
  const ab = hx.amuletOfBounty as AmuletOfBountySettings | undefined;
  if (ab?.highlightInInventory && id === AMULET_OF_BOUNTY && ex.hubx?.amuletOfBounty === true) {
    // The slot's bounds filled green at alpha 50, then Graphics2D.draw(bounds): a 1 px line round 37 by 33.
    sf.fillRect(x, y, 36, 32, 0x00ff00, 50);
    sf.fillRect(x, y, 37, 1, 0x00ff00);
    sf.fillRect(x, y + 32, 37, 1, 0x00ff00);
    sf.fillRect(x, y + 1, 1, 31, 0x00ff00);
    sf.fillRect(x + 36, y + 1, 1, 31, 0x00ff00);
  }
  const ih = hx.imbuedHeart as ImbuedHeartSettings | undefined;
  if (ih && (id === IMBUED_HEART || id === SATURATED_HEART) && ex.hubx?.imbuedHeart === false) {
    const paint = heartPaint(ih);
    if (paint.outline != null) {
      const p = a.bareIcon(id, qty);
      if (p) for (const i of outline(p)) sf.plot(x + (i % p.width), y + Math.floor(i / p.width), paint.outline & 0xffffff, paint.outline >>> 24);
    }
    if (paint.fill != null) {
      const p = a.icon(id, qty);
      if (p) for (let i = 0; i < p.pixels.length; i++) if (p.pixels[i]) sf.plot(x + (i % p.width), y + Math.floor(i / p.width), paint.fill & 0xffffff, paint.fill >>> 24);
    }
  }
}
