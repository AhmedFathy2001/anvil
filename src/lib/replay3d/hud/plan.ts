/**
 * What the interface overlay needs from the cache, as plain data and pure functions (prefetch.ts
 * fetches it). Sprite ids are the sprite index (8) group ids of cache 2778; the names follow
 * RuneLite's gameval SpriteID (BSD-2-Clause), and the prayer bits were read from the cache's own
 * varbit configs (varp 83).
 */
import { infoBoxFallbackIds } from '../overlays/infoBoxFallback';
import { CHATBOX_SPRITES } from './chatbox';
import { framePatch, MAX_CHANGE_PARTS, npcIndexOf, parseItems, parseSide, parseUiItems, patchGroups, EQ_SLOTS, INV_SLOTS, type SideItem } from './state';

/** Fonts: one sprite group of 256 glyph frames each (the client's p11_full, p12_full, b12_full). */
export const FONT = { P11: 494, P12: 495, B12: 496 } as const;

/** The client's chat icons (`<img=n>`: the mod_icons sprite group, an icon a frame). */
export const MOD_ICONS = 423;

export const SPRITE = {
  /** Side panel stone background (190x261) and the resizable-mode stone rows above and below it. */
  SIDE_BACKGROUND: 1031,
  TABS_TOP_ROW: 1173,
  TABS_BOTTOM_ROW: 1174,
  EDGE_LEFT: 1175,
  EDGE_RIGHT: 1176,
  /** The red stone behind the selected tab. */
  STONE_SELECTED_TOP_LEFT: 1026,
  STONE_SELECTED_TOP_RIGHT: 1027,
  STONE_SELECTED_MIDDLE: 1030,
  /** Tab icons. */
  ICON_COMBAT: 168,
  ICON_STATS: 898,
  ICON_QUEST: 899,
  ICON_INVENTORY: 900,
  ICON_EQUIPMENT: 901,
  ICON_PRAYER: 902,
  ICON_MAGIC: 903,
  /** Equipment slot tile and the grey slot silhouettes (head..ammo). */
  EQUIPMENT_TILE: 170,
  /** Glow behind an active prayer. */
  PRAYER_GLOW: 4892,
  /** Minimap orbs. */
  ORB_FRAME: 1071,
  ORB_EMPTY: 1059,
  ORB_HITPOINTS: 1060,
  ORB_PRAYER: 1063,
  ORB_PRAYER_ACTIVE: 1066,
  ORB_RUN: 1064,
  ORB_SPECIAL: 1607,
  ORB_ICON_HITPOINTS: 1067,
  ORB_ICON_PRAYER: 1068,
  ORB_ICON_PRAYER_ACTIVE: 1058,
  ORB_ICON_RUN: 1070,
  ORB_ICON_SPECIAL: 1610,
  ORB_XP: 1196,
} as const;

/** Equipment slot silhouettes by equipment slot (Wornicons). */
export const EQ_SLOT_ICONS: Record<number, number> = { 0: 156, 1: 157, 2: 158, 3: 159, 4: 161, 5: 162, 7: 163, 9: 164, 10: 165, 12: 160, 13: 166 };

/** The equipment tab's own pieces beyond its boxes: links, the buttons' frames and their icons (hud/draw EQ_BOX). */
export const EQ_TAB_SPRITES: readonly number[] = [172, 173, 913, 914, 915, 916, 917, 918, 919, 920, 675, 1090, 912, 1343];

/** Skill icons (Staticons) by RuneLite Skill ordinal, for xp drops. */
export const SKILL_ICONS: readonly number[] = [
  197, // attack
  199, // defence
  198, // strength
  203, // hitpoints
  200, // ranged
  201, // prayer
  202, // magic
  212, // cooking
  214, // woodcutting
  208, // fletching
  211, // fishing
  213, // firemaking
  207, // crafting
  210, // smithing
  209, // mining
  205, // herblore
  204, // agility
  206, // thieving
  216, // slayer
  217, // farming
  215, // runecraft
  220, // hunter
  221, // construction
  228, // sailing
];

/**
 * The prayer book, in the interface's order (five to a row): [varp 83 bit, active sprite, inactive
 * sprite]. Deadeye and Mystic Vigour (another varp) are not recorded, so Sharp Eye and Mystic Will
 * always show.
 */
export const PRAYERS: readonly (readonly [bit: number, on: number, off: number])[] = [
  [0, 115, 135], // thick skin
  [1, 116, 136], // burst of strength
  [2, 117, 137], // clarity of thought
  [18, 133, 153], // sharp eye
  [19, 134, 154], // mystic will
  [3, 118, 138], // rock skin
  [4, 119, 139], // superhuman strength
  [5, 120, 140], // improved reflexes
  [6, 121, 141], // rapid restore
  [7, 122, 142], // rapid heal
  [8, 123, 143], // protect item
  [20, 502, 506], // hawk eye
  [21, 503, 507], // mystic lore
  [9, 124, 144], // steel skin
  [10, 125, 145], // ultimate strength
  [11, 126, 146], // incredible reflexes
  [12, 127, 147], // protect from magic
  [13, 128, 148], // protect from missiles
  [14, 129, 149], // protect from melee
  [22, 504, 508], // eagle eye
  [23, 505, 509], // mystic might
  [15, 131, 151], // retribution
  [16, 130, 150], // redemption
  [17, 132, 152], // smite
  [28, 947, 951], // preserve
  [25, 945, 949], // chivalry
  [26, 946, 950], // piety
  [24, 1420, 1424], // rigour
  [27, 1421, 1425], // augury
];

/** Every sprite group the overlay draws (fonts included). */
/** The bottom tab row's icons, left to right: chat channel, friends, account (none in this cache yet), logout, settings, emotes, music. */
export const BOTTOM_ICONS = [904, -1, 905, 907, 908, 909, 910];

/** Sprites the resizable-modern layout draws beyond its interfaces' own: compass, minimap dots, map scenes and the walk-to flag, the bottom row as players see it. */
export const MODERN_SPRITES = [169, 299, 300, 317, 422, 907, 1709];

/** The run energy icon RuneLite's status bars draw. */
export const RUN_ICON = 1069;

/** The rune pouch's rune types (varbit values 1-23) as rune items. */
export const RUNE_ITEMS: readonly number[] = [-1, 556, 555, 557, 554, 558, 562, 560, 565, 564, 561, 563, 559, 566, 9075, 4695, 4698, 4696, 4699, 4694, 4697, 21880, 28929, 30843];

export function hudSpriteIds(): number[] {
  const out = new Set<number>([...Object.values(FONT), ...Object.values(SPRITE), ...Object.values(EQ_SLOT_ICONS), ...EQ_TAB_SPRITES, ...SKILL_ICONS, ...BOTTOM_ICONS.filter((i) => i >= 0), ...MODERN_SPRITES, ...CHATBOX_SPRITES, RUN_ICON]);
  for (const [, on, off] of PRAYERS) out.add(on).add(off);
  return [...out];
}

/** Every item id a replay's inventory and equipment ever hold. */
export function hudObjIds(frames: readonly (readonly unknown[])[]): number[] {
  const out = new Set<number>();
  for (const f of frames) {
    const ui = framePatch(f);
    if (!ui) continue;
    if (ui.inv) for (const it of parseItems(ui.inv, INV_SLOTS)) if (it.id >= 0) out.add(it.id);
    if (ui.eq) for (const it of parseItems(ui.eq, EQ_SLOTS)) if (it.id >= 0) out.add(it.id);
    for (const items of uiItemLists(ui)) for (const it of items) if (it.k === 'item' && it.id >= 0) out.add(it.id);
    // The runes in the rune pouch (drawn over the pouch with RuneLite's rune pouch plugin).
    const rp = (ui as { rp?: unknown }).rp;
    if (Array.isArray(rp)) for (const t of rp.slice(0, 6)) if (typeof t === 'number' && Number.isInteger(t) && t > 0 && t < RUNE_ITEMS.length) out.add(RUNE_ITEMS[t]);
  }
  return [...out];
}

/** Every recorded interface's items in a patch (the side tabs build, and the whole-interface one). */
function uiItemLists(ui: unknown): SideItem[][] {
  if (!ui || typeof ui !== 'object') return [];
  // And the parts the interface gained between ticks (newer recordings: `wf` changes, [kept, kept, parts]).
  const wf = (ui as { wf?: unknown }).wf;
  // As much as the viewer would ever parse of them (state.ts: MAX_CHANGE_PARTS a change).
  let left = 30 * MAX_CHANGE_PARTS;
  const between = Array.isArray(wf)
    ? wf.slice(0, 30).flatMap((e) =>
        Array.isArray(e) && e[1] && typeof e[1] === 'object'
          ? patchGroups(e[1]).map(([, v]) => {
              const parts = Array.isArray(v) && Array.isArray(v[2]) ? v[2].slice(0, Math.max(0, left)) : [];
              left -= parts.length;
              return parseUiItems(parts);
            })
          : [],
      )
    : [];
  return [...(parseSide((ui as { side?: unknown }).side)?.values() ?? []), ...patchGroups(ui).map(([, v]) => parseUiItems(v)), ...between];
}

/** Sprites and fonts the recorded interfaces draw. */
export function hudSideSpriteIds(frames: readonly (readonly unknown[])[]): number[] {
  const out = new Set<number>();
  for (const f of frames) {
    const ui = framePatch(f);
    for (const items of uiItemLists(ui)) for (const it of items) if (it.k === 'sprite' && it.sprite >= 0) out.add(it.sprite);
      else if (it.k === 'text' && it.font >= 0) out.add(it.font);
  }
  return [...out];
}

/** What the recorded interface models (chatheads) need: their npcs, models, items, animations. */
export interface HudModelNeeds {
  /** Npcs whose chatheads show (model type 2). */
  npcIds: number[];
  /** Plain models (type 1). */
  modelIds: number[];
  /** Items shown as models (type 4). */
  objIds: number[];
  seqIds: number[];
  /** Whether the player's own chathead shows (type 3). */
  playerHead: boolean;
}

/** Every interface model a replay shows (kind 5 items). */
export function hudModelNeeds(frames: readonly (readonly unknown[])[]): HudModelNeeds {
  const npc = new Set<number>();
  const model = new Set<number>();
  const obj = new Set<number>();
  const seq = new Set<number>();
  let playerHead = false;
  for (const f of frames)
    for (const items of uiItemLists(framePatch(f)))
      for (const it of items) {
        if (it.k !== 'model') continue;
        if (it.type === 1) model.add(it.id);
        else if (it.type === 2) npc.add(it.id);
        else if (it.type === 3) playerHead = true;
        else if (it.type === 4) obj.add(it.id);
        else if (it.type === 6) {
          const id = npcIndexOf(f)(it.id);
          if (id >= 0) npc.add(id);
        }
        if (it.anim >= 0) seq.add(it.anim);
      }
  return { npcIds: [...npc], modelIds: [...model], objIds: [...obj], seqIds: [...seq], playerHead };
}

/** Whether a replay shows the bank PIN open at any tick or between ticks (its layout is fetched only then). */
export function hudShowsPin(frames: readonly (readonly unknown[])[]): boolean {
  const open = (v: unknown) => v === true || v === 1;
  for (const f of frames) {
    const ui = framePatch(f) as { pin?: unknown; wf?: unknown } | undefined;
    if (!ui) continue;
    if (open(ui.pin)) return true;
    if (Array.isArray(ui.wf)) for (const e of ui.wf) if (Array.isArray(e) && e[1] && typeof e[1] === 'object' && open((e[1] as { pin?: unknown }).pin)) return true;
  }
  return false;
}

/** What the overlay needs for a replay: the items to draw, the sprites, the interface models, and whether the PIN shows. */
export interface HudNeeds {
  objIds: number[];
  spriteIds: number[];
  models: HudModelNeeds;
  pin: boolean;
}

export function hudNeeds(frames: readonly (readonly unknown[])[]): HudNeeds {
  // The info boxes shown without their image (older recordings) draw their timer's item or sprite instead.
  const boxes = infoBoxFallbackIds(frames);
  return { objIds: [...new Set([...hudObjIds(frames), ...boxes.objIds])], spriteIds: [...new Set([...hudSpriteIds(), ...hudSideSpriteIds(frames), ...boxes.spriteIds])], models: hudModelNeeds(frames), pin: hudShowsPin(frames) };
}
