/**
 * What an info box's image falls back to when the recording never carried it (older recordings spent
 * their image budget on boxes that weren't shown): Timers & Buffs' timers by name, each the item or sprite
 * RuneLite draws for it (GameTimer, runelite-client, BSD-2-Clause; generated from its table: data only).
 * Kind 0: an item's icon (quantity 1), 1: a sprite.
 */
export const GAME_TIMER_IMAGES: Readonly<Record<string, readonly [kind: 0 | 1, id: number]>> = {
  STAMINA: [0, 12625],
  ANTIFIRE: [0, 2452],
  OVERLOAD: [0, 11730],
  CANNON: [0, 10],
  CANNON_REPAIR: [0, 1],
  MAGICIMBUE: [1, 552],
  SUPERANTIFIRE: [0, 21978],
  BIND: [1, 319],
  SNARE: [1, 320],
  ENTANGLE: [1, 321],
  ICERUSH: [1, 325],
  ICEBURST: [1, 326],
  ICEBLITZ: [1, 327],
  ICEBARRAGE: [1, 328],
  IMBUEDHEART: [0, 20724],
  VENGEANCE: [1, 564],
  HEAL_GROUP: [1, 566],
  OVERLOAD_RAID: [0, 20996],
  PRAYER_ENHANCE: [0, 20964],
  GOD_WARS_ALTAR: [1, 201],
  SCURRIUS_FOOD_PILE: [0, 1985],
  CHARGE: [1, 322],
  STAFF_OF_THE_DEAD: [0, 11791],
  ABYSSAL_SIRE_STUN: [0, 13262],
  HOME_TELEPORT: [1, 356],
  MINIGAME_TELEPORT: [1, 1053],
  DRAGON_FIRE_SHIELD: [0, 11283],
  DIVINE_SUPER_ATTACK: [0, 23697],
  DIVINE_SUPER_STRENGTH: [0, 23709],
  DIVINE_SUPER_DEFENCE: [0, 23721],
  DIVINE_SUPER_COMBAT: [0, 23685],
  DIVINE_RANGING: [0, 23733],
  DIVINE_MAGIC: [0, 23745],
  DIVINE_BASTION: [0, 24635],
  DIVINE_BATTLEMAGE: [0, 24623],
  MOONLIGHT_POTION: [0, 29080],
  ANTIPOISON: [0, 2446],
  ANTIVENOM: [0, 12905],
  TELEBLOCK: [1, 352],
  SHADOW_VEIL: [1, 1315],
  RESURRECT_THRALL: [1, 2981],
  WARD_OF_ARCEUUS: [1, 1306],
  DEATH_CHARGE: [1, 1310],
  MARK_OF_DARKNESS: [1, 1305],
  SHADOW_VEIL_COOLDOWN: [1, 1334],
  RESURRECT_THRALL_COOLDOWN: [1, 2987],
  WARD_OF_ARCEUUS_COOLDOWN: [1, 1325],
  DEATH_CHARGE_COOLDOWN: [1, 1329],
  CORRUPTION_COOLDOWN: [1, 1327],
  MARK_OF_DARKNESS_COOLDOWN: [1, 1324],
  PICKPOCKET_STUN: [1, 206],
  FARMERS_AFFINITY: [0, 1947],
  SMELLING_SALTS: [0, 27343],
  MENAPHITE_REMEDY: [0, 27202],
  LIQUID_ADRENALINE: [0, 27339],
  SILK_DRESSING: [0, 27323],
  BLESSED_CRYSTAL_SCARAB: [0, 27335],
  SPELLBOOK_SWAP: [1, 582],
  SMOULDERING_HEART: [0, 29583],
  SMOULDERING_GLAND: [0, 29587],
  GOADING: [0, 30137],
  PRAYER_REGENERATION: [0, 30125],
  SURGE_POTION: [0, 30875],
};

/** The image a box named `name` falls back to, or null (not a timer RuneLite's table knows). */
export function infoBoxFallback(name: string): readonly [kind: 0 | 1, id: number] | null {
  return Object.prototype.hasOwnProperty.call(GAME_TIMER_IMAGES, name) ? GAME_TIMER_IMAGES[name] : null;
}

/** The items and sprites the boxes a replay shows without their image fall back to (for prefetching). */
export function infoBoxFallbackIds(frames: readonly (readonly unknown[])[]): { objIds: number[]; spriteIds: number[] } {
  const images = new Set<string>();
  const names = new Set<string>();
  for (const f of frames) {
    const ui = f[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) continue;
    const u = ui as Record<string, unknown>;
    if (u.ibi && typeof u.ibi === 'object' && !Array.isArray(u.ibi)) for (const k of Object.keys(u.ibi)) images.add(k);
    if (Array.isArray(u.ib))
      for (const b of u.ib.slice(0, 30)) if (Array.isArray(b) && typeof b[0] === 'string' && !images.has(String(b[b.length - 1]))) names.add(b[0]);
  }
  const objIds = new Set<number>();
  const spriteIds = new Set<number>();
  for (const n of names) {
    const fb = infoBoxFallback(n);
    if (fb) (fb[0] === 0 ? objIds : spriteIds).add(fb[1]);
  }
  return { objIds: [...objIds], spriteIds: [...spriteIds] };
}
