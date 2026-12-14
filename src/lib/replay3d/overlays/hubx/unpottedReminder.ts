/**
 * Unpotted Reminder: a blue "Drink a boost potion!" box at the bottom right of the game view when a
 * combat stat changes (an xp drop of at most 500, or its boost wearing off) while that stat isn't
 * boosted, the player is fighting something and a potion that would boost it is in the inventory.
 * Ranged and melee (Strength, and Attack unless set to Strength only) are watched by default, Magic
 * not; Defence counts as the style's main stat. The box goes after the timeout (10 s, wall clock,
 * checked each tick), on drinking ("You drink some of your", "You crush the salts") or on the imbued
 * or saturated heart's graphic. It is exactly as wide as its text, in the first flash colour
 * (alternating with the second every 20 game cycles when flashing).
 *
 * From the tape: each tick's levels and xp drops make the StatChanged events (the stat's xp gained,
 * its boost now), with the inventory, chat lines and spot animations. Who the player is fighting is
 * the actor it interacts with on newer tapes; older ones don't have it, so a combat xp drop in the
 * last few ticks stands in for it. The heart's cooldown varbit isn't on the tape: it counts as ready
 * 7 minutes (imbued) or 5 (saturated) after the heart was last used. Defence's main stat needs the
 * weapon's type (varbit 357) and defensive casting (varbit 2668), not on the tape: Strength stands in.
 * The NPC black and white lists need the fought NPC's name: they let everything through here.
 */
import type { Argb } from '../parse';
import { bool, colourOr, int, oneOf, reader, rgba } from './util';
import type { HubxPlugin, TapeFrame } from './types';
import { addedPriority, chatOnTimed, gameCycle, itemIds, levels, meRow, reminderPanel, removeTags, spotStarts, textWidth, tickTimes, uiOf, xpGains } from './reminderTape';

export interface UnpottedReminderSettings {
  melee: boolean;
  strengthOnly: boolean;
  ranged: boolean;
  magic: boolean;
  meleeThreshold: number;
  rangedThreshold: number;
  magicThreshold: number;
  timeout: number;
  xpThreshold: number;
  flash: boolean;
  colour1: Argb;
  colour2: Argb;
  showOverlay: boolean;
  infobox: boolean;
  alertWhenNotInteracting: boolean;
  onlyInInstances: boolean;
  message: string;
  vialIcon: boolean;
}

export function unpottedReminderSettings(m: ReadonlyMap<string, string>): UnpottedReminderSettings {
  const g = reader(m, 'unpottedreminder');
  const msg = g('alertMessage');
  return {
    melee: bool(g('enableMelee'), true),
    strengthOnly: oneOf(g('meleeAlertStyle'), ['ATTACK_AND_STRENGTH', 'STR_ONLY'] as const, 'ATTACK_AND_STRENGTH') === 'STR_ONLY',
    ranged: bool(g('enableRanged'), true),
    magic: bool(g('enableMagic'), false),
    meleeThreshold: int(g('meleeBoostThreshold'), 0, -99, 99),
    rangedThreshold: int(g('rangedBoostThreshold'), 0, -99, 99),
    magicThreshold: int(g('magicBoostThreshold'), 0, -99, 99),
    timeout: int(g('timeout'), 10, 0, 1e6),
    xpThreshold: int(g('experienceThreshold'), 500, 0, 1e9),
    flash: bool(g('shouldFlash'), false),
    colour1: colourOr(g('flashColor1'), rgba(0, 128, 255, 150)),
    colour2: colourOr(g('flashColor2'), rgba(50, 50, 50, 150)),
    showOverlay: bool(g('showOverlay'), true),
    infobox: oneOf(g('alertDisplayMode'), ['OVERLAY', 'INFOBOX'] as const, 'OVERLAY') === 'INFOBOX',
    alertWhenNotInteracting: bool(g('alertWhenNotInteracting'), false),
    onlyInInstances: bool(g('onlyInInstances'), false),
    // resolveAlertMessage: blank is the default text.
    message: msg == null || !msg.trim() ? 'Drink a boost potion!' : msg,
    vialIcon: bool(g('useVialIcon'), false),
  };
}

export interface UnpottedReminderTick {
  /** When the alert went up (replay ms), null while there is none. */
  since: number | null;
  /** The tick the overlay was added on. */
  added: number;
}

/** Skill ordinals. */
const ATTACK = 0, DEFENCE = 1, STRENGTH = 2, RANGED = 4, MAGIC = 6;
const TRACKED = [ATTACK, STRENGTH, DEFENCE, RANGED, MAGIC];
const MELEE = [ATTACK, STRENGTH, DEFENCE];

const doses = (...ids: number[][]) => ids.flat();
/** Combat, super combat, divine super combat: both attack and strength. */
const COMBAT = doses([9739, 9741, 9743, 9745], [12695, 12697, 12699, 12701], [23685, 23688, 23691, 23694], [29080, 29081, 29082, 29083]);
export const ATTACK_POTIONS = new Set(doses(COMBAT, [2428, 121, 123, 125], [2436, 145, 147, 149], [23697, 23700, 23703, 23706]));
export const STRENGTH_POTIONS = new Set(doses(COMBAT, [113, 115, 117, 119], [2440, 157, 159, 161], [23709, 23712, 23715, 23718]));
export const RANGED_POTIONS = new Set(doses([2444, 169, 171, 173], [23733, 23736, 23739, 23742], [22461, 22464, 22467, 22470], [24635, 24638, 24641, 24644], [31650, 31653, 31656, 31659]));
export const MAGIC_POTIONS = new Set(
  doses([3040, 3042, 3044, 3046], [22449, 22452, 22455, 22458], [23745, 23748, 23751, 23754], [24623, 24626, 24629, 24632], [26340, 26342, 26344, 26346], [27629, 27632, 27635, 27638]),
);
export const OVERLOADS = new Set([27343, 27345, 11730, 11731, 11732, 11733, 20996, 20995, 20994, 20993]);
const IMBUED_HEART = 20724, SATURATED_HEART = 27641;
const IMBUED_HEART_GRAPHIC = 1316, SATURATED_HEART_GRAPHIC = 2287;
/** The hearts' cooldowns, ticks (7 and 5 minutes). */
const HEART_COOLDOWN = { [IMBUED_HEART_GRAPHIC]: 700, [SATURATED_HEART_GRAPHIC]: 500 } as Record<number, number>;
/** Without the interacting actor on the tape: fighting means a combat xp drop within this many ticks. */
const FIGHTING_TICKS = 6;

/** Whether the inventory has something that boosts `skill` (hasBoostPotionInInventory). */
export function hasBoostPotion(s: UnpottedReminderSettings, skill: number, inv: readonly number[], heartReady: boolean): boolean {
  if (MELEE.includes(skill) && s.melee && (skill === ATTACK ? inv.some((id) => ATTACK_POTIONS.has(id)) : skill === STRENGTH && inv.some((id) => STRENGTH_POTIONS.has(id)))) return true;
  if (skill === RANGED && s.ranged && inv.some((id) => RANGED_POTIONS.has(id))) return true;
  if (skill === MAGIC && s.magic && inv.some((id) => ((id === IMBUED_HEART || id === SATURATED_HEART) && heartReady) || MAGIC_POTIONS.has(id))) return true;
  return (s.melee || s.ranged || s.magic) && inv.some((id) => OVERLOADS.has(id));
}

/** Whether `skill`'s last known boost is at or under its threshold (isBoostBelowThreshold). */
export function boostLow(s: UnpottedReminderSettings, skill: number, boosts: ReadonlyMap<number, number>): boolean {
  const b = (k: number) => boosts.get(k) ?? -1;
  if (MELEE.includes(skill) && s.melee) {
    if (skill === STRENGTH && b(STRENGTH) <= s.meleeThreshold) return true;
    if (skill === ATTACK && !s.strengthOnly && b(ATTACK) <= s.meleeThreshold) return true;
  }
  if (skill === RANGED && s.ranged && b(RANGED) <= s.rangedThreshold) return true;
  return skill === MAGIC && s.magic && b(MAGIC) <= s.magicThreshold;
}

/** Whether the tape records the actor each one interacts with (Reel's 17th actor field). */
function hasInteracting(frames: readonly TapeFrame[]): boolean {
  for (const f of frames) {
    const a = f[2];
    if (Array.isArray(a)) for (const r of a) if (Array.isArray(r) && r.length > 16) return true;
  }
  return false;
}

/**
 * Each tick's alert, as UnpottedReminderPlugin keeps it: chat and graphics clearing it, the stat
 * changes raising it (a stat changed on the tick a potion was drunk is let be), then its game tick's
 * timeout.
 */
export function unpottedReminderTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => UnpottedReminderSettings | null): UnpottedReminderTick[] {
  const times = tickTimes(frames);
  const lv = levels(frames);
  const spots = spotStarts(frames);
  const interactingKnown = hasInteracting(frames);
  const none: UnpottedReminderTick = { since: null, added: -1 };
  let cur = none;
  let inv: number[] = [];
  let instanced = false;
  const boosts = new Map<number, number>();
  let lastCombatXp = -1e9;
  let heartReadyAt = -1;
  const out: UnpottedReminderTick[] = [];
  for (let i = 0; i < frames.length; i++) {
    const s = settingsAt(i);
    const ui = uiOf(frames[i]);
    const ids = ui ? itemIds(ui.inv) : undefined;
    if (ids) inv = ids;
    if (ui && 'it' in ui) instanced = Array.isArray(ui.it);
    const gains = new Map(xpGains(frames[i]));
    if (TRACKED.some((k) => gains.has(k))) lastCombatXp = i;
    for (const g of [IMBUED_HEART_GRAPHIC, SATURATED_HEART_GRAPHIC]) if (spots[i].has(g)) heartReadyAt = i + HEART_COOLDOWN[g];
    if (!s) {
      cur = none;
      out.push(cur);
      continue;
    }
    const clear = () => (cur = none);
    let drank = false;
    // Only this tick's drinks hold back its boost changes (not the chatbox history a cut buffer starts with).
    for (const [, , text, before] of chatOnTimed(frames, i)) {
      if (before > 1) continue;
      const t = removeTags(text);
      if (t.includes('You drink some of your') || t.includes('You crush the salts')) {
        drank = true;
        clear();
      }
    }
    if (spots[i].has(IMBUED_HEART_GRAPHIC) || spots[i].has(SATURATED_HEART_GRAPHIC)) clear();
    // StatChanged for each tracked stat whose level, boost or xp changed this tick.
    const now = lv[i];
    const was = i > 0 ? lv[i - 1] : null;
    if (now) {
      for (const skill of TRACKED) {
        const xp = gains.get(skill) ?? 0;
        const moved = was != null && (was.boosted[skill] !== now.boosted[skill] || was.real[skill] !== now.real[skill]);
        if (!xp && !moved) {
          if (!boosts.has(skill)) boosts.set(skill, now.boosted[skill] - now.real[skill]);
          continue;
        }
        boosts.set(skill, now.boosted[skill] - now.real[skill]);
        if (s.xpThreshold > 0 && xp > s.xpThreshold) continue;
        if (drank) continue;
        const main = skill === DEFENCE ? STRENGTH : skill;
        if (!enabled(s, main)) continue;
        if (!instanced && s.onlyInInstances) continue;
        const fighting = interactingKnown ? meRow(frames[i])?.[16] != null : i - lastCombatXp <= FIGHTING_TICKS;
        if (!fighting && !s.alertWhenNotInteracting) continue;
        if (!hasBoostPotion(s, main, inv, i >= heartReadyAt)) continue;
        if (!boostLow(s, main, boosts)) continue;
        // alert(): the overlay added (where it already is when it is), its timer started again.
        if (s.showOverlay && !s.infobox) cur = { since: times[i], added: cur.since == null ? i : cur.added };
      }
    } else if (was == null) boosts.clear();
    if (cur.since != null && times[i] - s.timeout * 1000 > cur.since) clear();
    out.push(cur);
  }
  return out;
}

/** isSkillDisabled's opposite. */
function enabled(s: UnpottedReminderSettings, skill: number): boolean {
  if (skill === MAGIC) return s.magic;
  if (skill === RANGED) return s.ranged;
  if (skill === ATTACK || skill === STRENGTH) return s.melee;
  return false;
}

export const unpottedReminder: HubxPlugin<UnpottedReminderSettings, UnpottedReminderTick> = {
  id: 'unpottedReminder',
  label: 'Unpotted Reminder',
  hubName: 'unpotted-reminder',
  enableKey: 'unpottedreminderplugin',
  settings: unpottedReminderSettings,
  timeline: unpottedReminderTimeline,
  panels(x, s, t) {
    if (t?.since == null) return [];
    const flashing = s.flash && gameCycle(x.frames, x.ms) % 40 >= 20;
    const bg = s.flash ? (flashing ? s.colour1 : s.colour2) : s.colour1;
    // The panel exactly as wide as its text (the vial icon option draws the text here).
    const width = textWidth(x, x.look.interfaceFont, s.message) + 8;
    return [reminderPanel(x, 'UnpottedReminderOverlay', 'BOTTOM_RIGHT', addedPriority(t.added), s.message, width, bg)];
  },
};
