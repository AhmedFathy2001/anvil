/**
 * Party's player status overlay (RuneLite's own Party plugin, PartyStatusOverlay): beside each party
 * member's model, at its logical height, their hitpoints (red to green as they fall and rise), prayer
 * (cyan), run energy and special attack, one under another in RuneScape Bold, each 16 pixels lower,
 * starting 21 pixels right of the point. Health and prayer are off until switched on; "show on self" is
 * on, so with them on the recording player's own numbers show.
 *
 * Only the recording player is drawn (their own values: the orbs), and only while in a party: PartyStatusOverlay
 * draws nothing out of one. The tape's `py` (1 or 0, on change) says whether the player was in one; an older
 * tape's members list (`pm`, non-empty: in one) counts too, though the server turns it into `py` before serving
 * (lib/replay3d/privacy partyOnly). A tape with neither can't tell, so nothing is drawn.
 */
import { framePatch, parseOrbs } from '../../hud/state';
import { shadowText } from './draw';
import type * as THREE from 'three';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, reader, rgba } from './util';

export interface PartyStatusSettings {
  health: boolean;
  prayer: boolean;
  stamina: boolean;
  spec: boolean;
  self: boolean;
}

/** The recording player's values at a tick (PartyData's for the local member). */
export interface PartyStatusTick {
  hp: number;
  maxHp: number;
  prayer: number;
  run: number;
  spec: number;
}

/** RuneScape Bold (the game font standing in for FontManager's bold font at 16). */
const FONT_BOLD = 496;
/** Its FontMetrics height: the step between lines and the gap right of the point (plus 5). */
const LINE = 16;
/** Actor.getLogicalHeight of a player whose model isn't drawn, in tiles (the client's default 200). */
const PLAYER_HEIGHT = 200 / 128;
const COLOR_PRAYER = rgba(50, 200, 200);
const COLOR_STAMINA = rgba(160, 124, 72);
const COLOR_SPEC = rgba(225, 225, 0);

export function partyStatusSettings(m: ReadonlyMap<string, string>): PartyStatusSettings {
  const g = reader(m, 'party');
  return {
    health: bool(g('statusOverlayHealth'), false),
    prayer: bool(g('statusOverlayPrayer'), false),
    stamina: bool(g('statusOverlayStamina'), false),
    spec: bool(g('statusOverlaySpec'), false),
    self: bool(g('statusOverlayRenderSelf'), true),
  };
}

/** ColorUtil.colorLerp from red to green by hitpoints over most (at most 1). */
export function healthColour(hp: number, max: number): number {
  const t = max > 0 ? Math.max(0, Math.min(1, hp / max)) : 1;
  return rgba(Math.round(255 * (1 - t)), Math.round(255 * t), 0);
}

/** The lines drawn, top to bottom: text, colour. */
export function statusLines(s: PartyStatusSettings, d: PartyStatusTick): { text: string; colour: number }[] {
  const out: { text: string; colour: number }[] = [];
  if (s.health) out.push({ text: String(d.hp), colour: healthColour(d.hp, d.maxHp) });
  if (s.prayer) out.push({ text: String(d.prayer), colour: COLOR_PRAYER });
  if (s.stamina) out.push({ text: String(d.run), colour: COLOR_STAMINA });
  if (s.spec) out.push({ text: String(d.spec), colour: COLOR_SPEC });
  return out;
}

/** Each line's baseline start against the projected point (OverlayUtil.renderTextLocation). */
export const lineAt = (px: number, py: number, i: number): [number, number] => [px + LINE + 5, py + LINE * i];

/** The recording player's orbs at every tick, carried from the tick they change on; null out of a party. */
export function partyStatusTimeline(frames: readonly TapeFrame[]): (PartyStatusTick | null)[] {
  let o: PartyStatusTick | null = null;
  let inParty = false;
  return frames.map((f) => {
    const p = framePatch(f) as { orbs?: unknown; py?: unknown; pm?: unknown } | undefined;
    if (p && 'orbs' in p) {
      const v = parseOrbs(p.orbs);
      if (v) o = { hp: v.hp, maxHp: v.maxHp, prayer: v.prayer, run: v.run, spec: v.spec };
    }
    if (p && 'py' in p) inParty = p.py === 1 || p.py === true;
    else if (p && 'pm' in p) inParty = Array.isArray(p.pm) && p.pm.length > 0;
    return inParty ? o : null;
  });
}

/** A scene point on the layer (paint.ts project; not imported: paint's imports lead back to the registry). */
function project(cam: THREE.Camera, p: THREE.Vector3, w: number, h: number): [number, number] | null {
  const v = p.clone().project(cam);
  if (v.z > 1 || v.z < -1) return null;
  return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h];
}

export const partyStatus: HubxPlugin<PartyStatusSettings, PartyStatusTick | null> = {
  id: 'partyStatus',
  label: 'Party (player status)',
  hubName: null,
  enableKey: 'partyplugin2',
  enabledByDefault: false,
  settings: partyStatusSettings,
  timeline: (frames, settingsAt) => {
    const all = partyStatusTimeline(frames);
    return all.map((d, i) => (settingsAt(i) ? d : null));
  },
  scene(x, s, t) {
    if (!t || !s.self) return;
    const lines = statusLines(s, t);
    if (!lines.length) return;
    const me = x.actors.find((a) => a.key === 'me');
    if (!me || me.plane !== x.plane) return;
    // Perspective.localToCanvas at the player's place, raised by its logical height.
    const model = me.model();
    const p = model ? model.feet.clone() : x.world.worldToScene(me.x, me.y, me.plane);
    p.y += model ? model.height : PLAYER_HEIGHT;
    const at = project(x.cam, p, x.w, x.h);
    if (!at) return;
    const c = x.c;
    c.save();
    c.scale(x.scale, x.scale);
    c.imageSmoothingEnabled = false;
    const px = Math.trunc(at[0] / x.scale);
    const py = Math.trunc(at[1] / x.scale);
    lines.forEach((l, i) => {
      const [tx, ty] = lineAt(px, py, i);
      shadowText(c, x.world, FONT_BOLD, l.text, tx, ty, l.colour);
    });
    c.restore();
  },
};
