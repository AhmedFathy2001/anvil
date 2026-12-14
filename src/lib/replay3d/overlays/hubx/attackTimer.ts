/**
 * Attack Timer Metronome (hub "attacktimer", AttackTimerMetronomeTileOverlay): the ticks until your next
 * attack over your own player, counting down from the weapon's speed the tick an attack starts, in the
 * count colour (cyan), the last tick in its own colour (cyan), and once it runs out without a new attack
 * the ticks lost ("-1", "-2", red) up to its limit. RuneScape's font at size 15, its left edge on the point
 * 20 units above the player's logical height (the "Default" place).
 *
 * The plugin decides on each game tick from the client's state; the same state is on the tape, so its
 * decisions are made again here, tick by tick (`attackTimerTimeline`):
 *   - attacking: an animation that isn't one of its "not an attack" list (eating, blocking, casting on
 *     yourself) while interacting with an NPC or a player, or an attack that needs no target;
 *   - the speed: a powered staff's 4 for its own spells; a spell cast from the spellbook you're on, 5
 *     (Twinflame staff 6); else the weapon's speed (`attackSpeeds.ts`, the wiki's), 4 when unknown;
 *     then rapid (-1, varp 43 from newer recordings), the blood moon set's spec, the eye of ayak's spec,
 *     the 1-tick NPCs (Wardens' orb, Amoxliatl's ice block, Scurrius' rats with a bone weapon) and Royal
 *     Titans' elementals killed by a standard spell (their ticks back once the spell lands);
 *   - food: "You eat..." (and the drinks it counts) holds the next attack 3 ticks (karambwan, halibut and
 *     gnome food 2, stymphike tartare 4).
 *
 * Not redrawn: its attack bar (off by default), and the plugin's guesses that need what the tape lacks:
 * an NPC's "Attack" option and health (any NPC targeted counts), sound effects (a cast with no animation),
 * the sailing cannons' own animation, special attack energy (red keris), and the boss mechanics it times
 * live (Yama's shadow crash, the Maggot King, Doom of Mokhaiotl, Tormented Demons, the purging staff,
 * the Fractured Archive). Adapted from Attack Timer Metronome (BSD-2-Clause, see THIRD_PARTY_NOTICES.md).
 */
import * as THREE from 'three';
import type { Argb } from '../parse';
import { ATTACK_SPEEDS } from './attackSpeeds';
import { itemIds, meRow, spellbooks, spotIds, uiOf, xpGains } from './reminderTape';
import type { HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, colourOr, int, oneOf, reader } from './util';
import { varAt } from './wildernessLines';

/** The client's regular font (as overlays/health's): kept here, as importing health pulls the scene planner in a cycle. */
const FONT_REGULAR = 495;

const POSITIONS = ['DEFAULT', 'TOP', 'CENTERED', 'BOTTOM'] as const;
const FONTS = ['REGULAR', 'ARIAL', 'BOLD', 'CAMBRIA', 'ROCKWELL', 'SEGOE_UI', 'TIMES_NEW_ROMAN', 'VERDANA'] as const;
/** FontTypes' names, as `new Font(name, ...)` is given them (Java's "Bold" isn't a family: its sans-serif). */
const FAMILY: Record<(typeof FONTS)[number], string> = {
  REGULAR: '',
  ARIAL: 'Arial',
  BOLD: 'sans-serif',
  CAMBRIA: 'Cambria',
  ROCKWELL: 'Rockwell',
  SEGOE_UI: 'Segoe UI',
  TIMES_NEW_ROMAN: 'Times New Roman',
  VERDANA: 'Verdana',
};

export interface AttackTimerSettings {
  showTick: boolean;
  fontSize: number;
  countColour: Argb;
  lastColour: Argb;
  fontType: (typeof FONTS)[number];
  /** A CSS font for the system fonts (null: the game's own). */
  css: string | null;
  position: (typeof POSITIONS)[number];
  heightOffset: number;
  zeroBased: boolean;
  showLost: boolean;
  maxLost: number;
  lostColour: Argb;
}

export function attackTimerSettings(m: ReadonlyMap<string, string>): AttackTimerSettings {
  const g = reader(m, 'attacktimermetronome');
  const fontType = oneOf(g('fontType'), FONTS, 'REGULAR');
  const fontSize = int(g('fontSize'), 15, 1, 72);
  return {
    showTick: bool(g('showTick'), true),
    fontSize,
    countColour: colourOr(g('countColor'), 0xff00ffff),
    lastColour: colourOr(g('lastColor'), 0xff00ffff),
    fontType,
    css: fontType === 'REGULAR' ? null : `${fontType === 'BOLD' ? 'bold ' : ''}${fontSize}px "${FAMILY[fontType]}", sans-serif`,
    position: oneOf(g('ticksPosition'), POSITIONS, 'DEFAULT'),
    heightOffset: int(g('tickHeightOffset'), 0, -1000, 1000),
    zeroBased: bool(g('useZeroBasedTickCount'), false),
    showLost: bool(g('onlyCountLostTicks'), true),
    maxLost: int(g('maximumLostTicks'), 2, 0, 20),
    lostColour: colourOr(g('lostTickColor'), 0xffff0000),
  };
}

// ---- The plugin's tables (AnimationData, PoweredStaves, WeaponType), as ids ------------------------------

/** AnimationData's NON_ATTACK animations: never an attack (eating, blocking, self casts, skilling, sailing helm). */
const NOT_ATTACKS = new Set([
  378, 383, 388, 397, 403, 410, 415, 420, 424, 430, 435, 712, 713, 714, 722, 829, 881, 1156, 1248, 1574, 1659, 1666, 1709, 1816, 2063, 2779, 3170,
  3176, 3872, 4177, 4409, 4411, 4413, 5207, 5208, 5212, 5243, 5244, 5249, 5866, 6293, 6294, 6299, 7056, 7118, 7198, 7200, 7512, 7672, 8017, 8316,
  8317, 8482, 8483, 8484, 8485, 8486, 8487, 8488, 8970, 8973, 8975, 8979, 9108, 13325, 13327, 13340, 13341, 13342, 13343, 13344, 13351, 13352,
  13353, 13354, 13355, 13362, 13363, 13364, 13365, 13366, 14257, 14472, 15133, 15134, 15141, 15148,
]);
/**
 * AnimationData's attack animations (melee, ranged, magic, sailing): on recordings from before Reel kept the
 * interacting actor, an attack is one of these (the plugin's own fallback when it can't see a target).
 */
const ATTACK_ANIMS = new Set([
  245,376,381,386,390,393,395,400,401,406,407,414,419,422,423,426,428,429,440,708,710,711,716,717,718,724,727,811,923,929,1058,1060,1062,1068,1074,1132,1161,1162,1163,1164,1165,1166,1167,1168,1169,1203,1378,1576,1658,1665,1667,1710,1711,1872,1978,1979,2062,2066,2067,2068,2075,2078,2080,2081,2082,2661,2890,3157,3297,3298,3299,3852,4198,4230,4503,5061,5247,5865,5870,6118,6147,7004,7045,7054,7055,7218,7511,7514,7515,7516,7521,7552,7554,7555,7556,7557,7617,7618,7638,7639,7640,7641,7642,7643,7644,7645,7855,8010,8056,8145,8194,8195,8288,8289,8290,8291,8292,8532,8972,8977,9144,9145,9166,9168,9171,9206,9471,9493,9544,9858,9961,9963,9964,10079,10091,10092,10172,10173,10413,10501,10656,10914,10923,10989,11057,11060,11124,11133,11423,11424,11425,11426,11427,11428,11429,11430,11431,12342,12394,12397,13326,14244,14470,15113,15114,15115,15116,15122,15123,15130,15131,15139,15140,15146,15147,
]);
/** The spell animations each spellbook's casts use (0 standard, 1 ancient, 3 arceuus): a manual or auto cast. */
const SPELL_ANIMS = new Map<number, number>([
  ...[708, 710, 711, 716, 717, 718, 724, 727, 811, 1161, 1162, 1163, 1164, 1165, 1166, 1167, 1168, 1169, 1576, 7855, 9144, 9145, 10413, 11423, 11424, 11425, 11426, 11427, 11428, 11429, 11430, 11431].map((a) => [a, 0] as const),
  ...[1978, 1979, 10091, 10092].map((a) => [a, 1] as const),
  ...[8972, 8977].map((a) => [a, 3] as const),
]);
/** Standard strike to surge, any form: what can kill a Royal Titans elemental in one cast. */
const ONE_SHOT_SPELLS = new Set([711, 727, 1162, 1167, 7855, 9144, 9145, 11423, 11429, 11430, 11431]);
/** MAGIC_STANDARD_STRIKE_BOLT_BLAST_STAFF: the Twinflame staff's second bolt lands a tick later. */
const BOLT_STAFF = 1162;
/** The Obligator's attacks: no target needed. */
const NO_TARGET_ATTACKS = new Set([15122, 15130, 15123, 15131]);
const SAILING_ATTACK = 13326;
const EYE_OF_AYAK_SPEC = 12394;
/** A powered staff's weapon ids and the spell animations its own attack uses (4 ticks). */
const POWERED: ReadonlyMap<number, ReadonlySet<number>> = new Map(
  (
    [
      [[27665], [1167, 9961, 11430]],
      [[23898, 23899, 23900, 23852, 23853, 23854], [1167, 11430]],
      [[28796], [393]],
      [[22516], [1167, 11430]],
      [[24423], [1162, 1167, 9145, 11423, 11430, 11431]],
      [[22323, 25731], [1167, 11430]],
      [[12899, 22292, 33314, 33318], [1167, 11430]],
      [[22555], [1167, 11430]],
      [[11905, 11907, 22288, 33322, 33323, 33326], [1167, 11430]],
      [[28585], [10501]],
    ] as const
  ).flatMap(([ids, anims]) => ids.map((id) => [id, new Set<number>(anims)] as const)),
);
/** SpotanimID: the salamander's breath and the Zorya tome's casts (an attack without an animation). */
const SALAMANDER = 952;
const ZORYA = new Set([4432, 4433, 4434, 4435]);
/** SpotanimID.SPECIAL_DUAL_MACUAHUITL_SPOTANIM: the blood moon set's effect, a tick faster. */
const BLOOD_MOON = 2792;
const TWINFLAME = 30634;
/** Utils.NON_STANDARD_ATTACK_SPEEDS and WEAPON_ID_MAPPING_WORKAROUNDS. */
const SPEED_OVERRIDES = new Map([
  [34027, 6],
  [34725, 3],
  [34681, 3],
]);
const SAME_WEAPON = new Map([[30434, 27610]]);
/** NpcID: Royal Titans' elementals, the 1-tick targets. */
const ELEMENTALS = new Set([14150, 14151]);
const WARDENS_ORB = 11772;
const AMOX_ICE = 13688;
const GIANT_RAT = 7223;
const BONE_WEAPONS = new Set([28796, 28792, 28794]);
/** VarbitID.COMBAT_WEAPON_CATEGORY, VarPlayerID.COM_MODE (as `vb` holds a varp: ~id). */
const WEAPON_CATEGORY = 357;
const COM_MODE = ~43;
/** The weapon categories whose second style is a ranged one (bows, crossbows, chinchompas, thrown, salamanders). */
const RAPID_CATEGORIES = new Set([3, 5, 6, 7, 19]);
/** WeaponType's attack types by category, one letter a style (s stab, l slash, c crush, r ranged, m magic, n none, - empty). */
const ATTACK_TYPES = 'cc-c,llcl,cc-c,rr-r,llsl,rr-r,lrm-,rr-r,nc--,llsl,llcl,sscs,sl-s,cc-c,llcl,slcs,ccsc,ssls,cc-cmm,rr-r,ll-l,sl-cmm,sl-cmm,llcl,mm-m,slcs,sl-s,cc-c,c--n,mm-m,sscs,---,---,---,---,ll-l'.split(',');
const HP = 3;

function speedOf(weapon: number): number {
  const o = SPEED_OVERRIDES.get(weapon);
  if (o != null) return o;
  return SPEEDS.get(weapon) ?? 4;
}
const SPEEDS: ReadonlyMap<number, number> = new Map(
  Object.entries(ATTACK_SPEEDS).flatMap(([s, ids]) => ids.split(',').map((id) => [parseInt(id, 36), Number(s)] as const)),
);

// ---- Food ------------------------------------------------------------------------------------------------

const EAT = /^(You eat|You drink the lumpy potion|You drink the wine|Your stomach doesn't like it\.\.\. but it heals some health|You take a bite of the root\. It grows back immediately)/im;
const SLOW_FOOD = /^Your stomach doesn't like it\.\.\. but it heals some health/im;
const FAST_FOOD = /(karambwan|halibut|worm hole|tangled toads legs|veg ball|chocolate bomb|worm crunchies|toad crunchies|choc chip crunchies|spicy crunchies|fruit batta|cheese and tomato batta|toad batta|vegetable batta|worm batta)/i;

/** The ticks a chat line holds the next attack back (0: not food). */
export function eatDelay(text: string): number {
  if (!EAT.test(text)) return 0;
  return FAST_FOOD.test(text) ? 2 : SLOW_FOOD.test(text) ? 4 : 3;
}

// ---- One attack ------------------------------------------------------------------------------------------

/** What the plugin reads off the client on one tick. */
export interface AttackState {
  anim: number;
  spots: readonly number[];
  /** The interacting actor's key ("n..." an NPC, "p..." a player), or null; undefined: not on the tape. */
  target: string | null | undefined;
  /** The target NPC's id when it is in the frame, else -1. */
  targetId: number;
  weapon: number;
  spellbook: number;
  category: number;
  /** COM_MODE, the attack style's index; -1 when the tape doesn't carry it. */
  style: number;
  /** Hitpoints xp gained this tick and last (Damage: the hit this tick). */
  hpXp: number;
  /** Royal Titans: the elementals within a tile of the target (it included), and the target's distance. */
  elementals: number;
  distance: number;
}

/** Attacking.isPlayerAttacking, as far as the tape can tell. */
export function isAttacking(s: Pick<AttackState, 'anim' | 'spots' | 'target'>): boolean {
  const zorya = s.spots.some((g) => ZORYA.has(g));
  if (NOT_ATTACKS.has(s.anim) && !zorya) return false;
  if (s.anim === SAILING_ATTACK) return true;
  const spot = zorya || s.spots.includes(SALAMANDER);
  // An older recording, without who the player interacts with: a known attack animation.
  if (s.target === undefined) return spot || ATTACK_ANIMS.has(s.anim);
  const notWalking = s.anim !== -1 || spot;
  if (s.target != null) return notWalking;
  return NO_TARGET_ATTACKS.has(s.anim);
}

const melee = (category: number, style: number) => {
  const t = ATTACK_TYPES[category]?.[Math.max(0, style)];
  return t === 's' || t === 'l' || t === 'c';
};

/** AttackSpeed.compute then VariableSpeed: the ticks until the next attack, the tick one starts. */
export function attackSpeed(s: AttackState): number {
  const weapon = SAME_WEAPON.get(s.weapon) ?? s.weapon;
  const staff = POWERED.get(weapon);
  let speed: number;
  let proc: 'staff' | 'cast' | 'weapon';
  if (staff?.has(s.anim)) {
    proc = 'staff';
    speed = 4;
  } else if (SPELL_ANIMS.get(s.anim) === Math.max(0, s.spellbook)) {
    proc = 'cast';
    speed = weapon === TWINFLAME ? 6 : 5;
  } else if (s.anim === SAILING_ATTACK) {
    proc = 'weapon';
    speed = 7;
  } else {
    proc = 'weapon';
    speed = speedOf(weapon);
  }
  if (s.spots.includes(BLOOD_MOON)) speed -= 1;
  if (proc === 'weapon' && s.style === 1 && RAPID_CATEGORIES.has(s.category)) speed -= 1;
  if (s.anim === EYE_OF_AYAK_SPEC) speed = 5;
  // Royal Titans: an elemental (and those beside it) killed by a standard spell gives a tick back each, once it lands.
  const damage = Math.round(s.hpXp * 0.75);
  if (proc === 'cast' && Math.max(0, s.spellbook) === 0 && ELEMENTALS.has(s.targetId) && ONE_SHOT_SPELLS.has(s.anim) && damage > 0) {
    const twin = weapon === TWINFLAME;
    if ((twin ? damage + Math.trunc((damage * 4) / 10) : damage) >= 39) {
      const hitDelay = 2 + Math.trunc(s.distance / 3) + (twin && s.anim === BOLT_STAFF ? 1 : 0);
      const left = Math.max(0, Math.max(0, speed - hitDelay) - s.elementals);
      speed = Math.min(speed, hitDelay + left);
    }
  }
  if (s.targetId === AMOX_ICE && melee(s.category, s.style)) speed = 1;
  if (s.targetId === GIANT_RAT && BONE_WEAPONS.has(weapon)) speed = 1;
  if (s.targetId === WARDENS_ORB && melee(s.category, s.style)) speed = 1;
  return speed;
}

// ---- The timeline ----------------------------------------------------------------------------------------

/** What it draws on one tick: the text and its colour (one shared object per text and colour). */
export interface AttackTimerTick {
  text: string;
  colour: Argb;
  /** The colour as CSS (for the system fonts). */
  css: string;
}

const unpack = (t: unknown): [number, number] | null => (typeof t === 'number' && t > 0 ? [t >>> 16, t & 0xffff] : null);

/** The plugin's inputs each tick, from the recording player's row, the equipment, varbits, spellbook and xp. */
export function attackStates(frames: readonly TapeFrame[]): AttackState[] {
  const books = spellbooks(frames);
  const category = varAt(frames, WEAPON_CATEGORY);
  const style = varAt(frames, COM_MODE);
  // Reel's 17th actor field (the interacting actor), on recordings that have it.
  const interacting = frames.some((f) => Array.isArray(f?.[2]) && (f[2] as unknown[]).some((r) => Array.isArray(r) && r.length > 16));
  let weapon = -1;
  let lastHp = -10;
  let hp = 0;
  return frames.map((f, i) => {
    const ui = uiOf(f);
    const eq = ui ? itemIds(ui.eq) : undefined;
    if (eq) weapon = eq[3] ?? -1;
    const gain = xpGains(f).find(([s]) => s === HP)?.[1];
    if (gain) {
      hp = gain;
      lastHp = i;
    }
    const me = meRow(f);
    const target = !interacting ? undefined : typeof me?.[16] === 'string' ? (me[16] as string) : null;
    let targetId = -1;
    let elementals = 0;
    let distance = 0;
    const rows = f?.[2];
    if (target && Array.isArray(rows)) {
      const t = rows.find((r): r is unknown[] => Array.isArray(r) && r[0] === target);
      if (t && typeof t[1] === 'number') {
        targetId = t[1];
        const at = unpack(t[11]);
        const mine = unpack(me?.[11]);
        if (at && ELEMENTALS.has(targetId)) {
          if (mine) distance = Math.max(Math.abs(mine[0] - at[0]), Math.abs(mine[1] - at[1]));
          for (const r of rows) {
            if (!Array.isArray(r) || r[1] !== targetId || r[8] === 0) continue;
            const p = unpack(r[11]);
            if (p && Math.max(Math.abs(p[0] - at[0]), Math.abs(p[1] - at[1])) <= 1) elementals++;
          }
        }
      }
    }
    return {
      anim: typeof me?.[5] === 'number' ? (me[5] as number) : -1,
      spots: spotIds(me),
      target,
      targetId,
      weapon,
      spellbook: books[i],
      category: category[i] ?? 0,
      style: style[i] ?? -1,
      hpXp: i - lastHp <= 1 ? hp : 0,
      elementals: Math.max(1, elementals),
      distance,
    };
  });
}

const sameSettings = (a: AttackTimerSettings, b: AttackTimerSettings) =>
  (Object.keys(a) as (keyof AttackTimerSettings)[]).every((k) => a[k] === b[k]);

/**
 * The plugin's state machine, one game tick at a time (onGameTick; an interaction starting mid-tick lands
 * on the same tick's count), and what its overlay shows after each.
 */
export function attackTimerTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => AttackTimerSettings | null): (AttackTimerTick | null)[] {
  const states = attackStates(frames);
  const shared = new Map<string, AttackTimerTick>();
  const show = (text: string, colour: Argb) => {
    const k = `${text}|${colour}`;
    let t = shared.get(k);
    if (!t) shared.set(k, (t = { text, colour, css: `#${(colour & 0xffffff).toString(16).padStart(6, '0')}` }));
    return t;
  };
  let attacking: 'not' | 'first' | 'delayed' = 'not';
  let holdoff = 0;
  let tracking = false;
  let was: AttackTimerSettings | null = null;
  return states.map((st, i) => {
    const s = settingsAt(i);
    if (!s) {
      // Off (shutDown): nothing kept.
      attacking = 'not';
      holdoff = 0;
      tracking = false;
      was = null;
      return null;
    }
    if (was && was !== s && !sameSettings(was, s)) {
      // ConfigChanged: the count starts again.
      holdoff = 0;
      tracking = false;
    }
    was = s;
    const now = isAttacking(st);
    const perform = () => {
      attacking = 'first';
      holdoff = attackSpeed(st);
      tracking = holdoff > 0;
    };
    if (attacking === 'not') {
      if (now) perform();
    } else {
      attacking = 'delayed';
      if (holdoff <= 0) {
        if (now) perform();
        else attacking = 'not';
      }
    }
    // A tick's chat lines are on its own frame (the eat message beside the eating animation's first frame).
    const chat = uiOf(frames[i])?.chat;
    if (Array.isArray(chat)) for (const l of chat) if (Array.isArray(l) && typeof l[2] === 'string') holdoff += eatDelay(l[2]);
    if (tracking && 1 - holdoff > s.maxLost) tracking = false;
    holdoff = Math.max(-20, holdoff - 1);
    // AttackTimerMetronomeTileOverlay.getTickText and getTickColor.
    const left = 1 + holdoff;
    const lost = -holdoff > 0 && -holdoff <= s.maxLost ? -holdoff : 0;
    if (s.showLost && left <= 0) return tracking && lost > 0 ? show(`-${lost}`, s.lostColour) : null;
    if (!s.showTick || attacking === 'not') return null;
    const colour = s.showLost && tracking && lost > 0 ? s.lostColour : left === 1 ? s.lastColour : s.countColour;
    return show(String(s.zeroBased ? left - 1 : left), colour);
  });
}

// ---- Drawing ---------------------------------------------------------------------------------------------

const v3 = new THREE.Vector3();

/** Where the text goes (1/128 tile above the ground under the player) for a place, and whether it is centred. */
export function textHeight(s: Pick<AttackTimerSettings, 'position' | 'heightOffset'>, logicalHeight: number): number {
  switch (s.position) {
    case 'TOP':
      return 214 + s.heightOffset;
    case 'CENTERED':
      return 100 + s.heightOffset;
    case 'BOTTOM':
      return 10 + s.heightOffset;
    default:
      return logicalHeight + 20 + s.heightOffset;
  }
}

function draw(x: HubxScene, s: AttackTimerSettings, t: AttackTimerTick): void {
  const me = x.actors.find((a) => a.key === 'me');
  if (!me || me.plane !== x.plane) return;
  const model = me.model();
  if (!model) return;
  // Perspective.localToCanvas at the player's place, `textHeight` up (the model's height is in tiles).
  v3.copy(model.feet);
  v3.y += textHeight(s, model.height * 128) / 128;
  v3.project(x.cam);
  if (v3.z > 1 || v3.z < -1) return;
  const k = x.scale;
  let px = (v3.x * 0.5 + 0.5) * x.w;
  const py = (-v3.y * 0.5 + 0.5) * x.h;
  const c = x.c;
  if (!s.css) {
    // OverlayUtil.renderTextLocation: left edge on the point, baseline on it; the game font carries its shadow.
    const img = x.world.text?.(FONT_REGULAR, t.text, t.colour & 0xffffff);
    if (img) {
      const z = k * Math.max(1, s.fontSize / 16);
      if (s.position === 'BOTTOM') px -= Math.trunc(img.width / 2) * z;
      c.save();
      c.imageSmoothingEnabled = false;
      c.globalAlpha = (t.colour >>> 24) / 255;
      c.drawImage(img.img, Math.round(px), Math.round(py - img.ascent * z), img.img.width * z, img.img.height * z);
      c.restore();
      return;
    }
  }
  c.save();
  c.scale(k, k);
  c.font = s.css ?? `${s.fontSize}px Arial, sans-serif`;
  c.textAlign = s.position === 'BOTTOM' ? 'center' : 'left';
  c.textBaseline = 'alphabetic';
  const gx = Math.round(px / k);
  const gy = Math.round(py / k);
  c.fillStyle = '#000';
  c.fillText(t.text, gx + 1, gy + 1);
  c.fillStyle = t.css;
  c.fillText(t.text, gx, gy);
  c.restore();
}

export const attackTimer: HubxPlugin<AttackTimerSettings, AttackTimerTick | null> = {
  id: 'attackTimer',
  label: 'Attack Timer Metronome',
  hubName: 'attacktimer',
  enableKey: 'attacktimermetronomeplugin',
  drawn: (m) => m.has('attacktimermetronome'),
  settings: attackTimerSettings,
  timeline: attackTimerTimeline,
  scene(x, s, t) {
    if (t) draw(x, s, t);
  },
};
