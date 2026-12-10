/**
 * RuneLite's Regeneration Meter: an arc round the hitpoints orb (and the special attack orb) filling
 * as the next point of regeneration comes, drawn as RegenMeterOverlay draws it (a 2 px open arc 26
 * across, 27 in from the orb's left, from the top clockwise). Adapted from RuneLite (BSD-2-Clause,
 * see THIRD_PARTY_NOTICES.md).
 *
 * The plugin counts ticks since the last regeneration, which the replay doesn't record: the count is
 * taken up from the first point regained that the replay sees (hitpoints up by exactly 1, special
 * attack up by 10), so the arcs show from then on, as they would have at that tick.
 */
import type { HudOrbs } from '../hud/state';
import { Surface } from '../hud/surface';

/** Regeneration Meter's settings (null: off). */
export interface RegenMeter {
  hitpoints: boolean;
  special: boolean;
  /** Draws at full hitpoints / special too (showWhenNoChange). */
  always: boolean;
}

/** RegenMeterPlugin: ticks per point of hitpoints (halved by Rapid Heal) and per 10% special. */
const HP_TICKS = 100;
const SPEC_TICKS = 50;
/** Rapid Heal's bit in the active prayers (varbit 83 order). */
const RAPID_HEAL_BIT = 9;

/** How full each arc is at every tick (0 to 1), null where not known or not shown. */
export function regenTimeline(orbs: readonly (HudOrbs | null)[], pray: readonly number[], always = false): { hp: number | null; spec: number | null }[] {
  let hpPhase: number | null = null;
  let specPhase: number | null = null;
  let prev: HudOrbs | null = null;
  return orbs.map((o, i) => {
    if (hpPhase !== null) hpPhase++;
    if (specPhase !== null) specPhase++;
    if (o && prev) {
      if (o.hp === prev.hp + 1 && o.hp <= o.maxHp) hpPhase = 0;
      if (o.spec === prev.spec + 10) specPhase = 0;
    }
    if (o) prev = o;
    if (!o) return { hp: null, spec: null };
    const per = ((pray[i] ?? 0) >>> RAPID_HEAL_BIT) & 1 ? HP_TICKS / 2 : HP_TICKS;
    const hp = hpPhase === null || (o.hp >= o.maxHp && !always) || o.hp > o.maxHp ? null : (hpPhase % per) / per;
    const spec = specPhase === null || (o.spec >= 100 && !always) ? null : (specPhase % SPEC_TICKS) / SPEC_TICKS;
    return { hp, spec };
  });
}

/** RegenMeterOverlay's colours: Color.brighter() of these. */
const HP_COLOUR = brighter(0x9b0703);
const SPEC_COLOUR = brighter(0x1e95b0);
const DIAMETER = 26;
const OFFSET = 27;

/** java.awt.Color.brighter. */
export function brighter(rgb: number): number {
  const ch = [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff];
  const i = Math.trunc(1 / 0.3);
  if (ch.every((c) => c === 0)) return (i << 16) | (i << 8) | i;
  const out = ch.map((c) => (c > 0 && c < i ? i : Math.min(Math.trunc(c / 0.7), 255)));
  return (out[0] << 16) | (out[1] << 8) | out[2];
}

/** The arc on a surface the size of the orb's widget (w x h), `fill` 0 to 1. */
export function regenArc(w: number, h: number, fill: number, hp: boolean): Surface {
  const sf = new Surface(Math.max(w, OFFSET + DIAMETER + 2), Math.max(h, DIAMETER + 2));
  const rgb = hp ? HP_COLOUR : SPEC_COLOUR;
  const cx = OFFSET + DIAMETER / 2;
  const cy = Math.trunc(h / 2);
  const r = DIAMETER / 2;
  const sweep = fill * Math.PI * 2;
  // A 2 px stroke along the arc (Arc2D from 90 degrees, clockwise by the fill), pixel by pixel.
  for (let y = 0; y < sf.height; y++)
    for (let x = 0; x < sf.width; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (Math.abs(d - r) > 1) continue;
      let a = Math.atan2(dx, -dy);
      if (a < 0) a += Math.PI * 2;
      if (a <= sweep) sf.fillRect(x, y, 1, 1, rgb, 255);
    }
  return sf;
}
