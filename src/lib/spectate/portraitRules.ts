// The portrait phone layout (canvas C5b, C5c): we draw the game's interface ourselves, so on a phone
// held upright it is laid out for the phone instead of the player's landscape client shrunk to fit.
// The game view is a tall crop round the player (lib/studio/reel, the camera following them); HP,
// prayer, run and special attack are orbs along the top edge; inventory, gear and stats are a sheet
// pulled up from the bottom; chat and the rest are tabs under the game.
//
// Pure: what the orbs and the sheet show at the tick ON SCREEN (never a newer one: the picture is
// behind the stream delay, and so is everything here). Read from the tape's own interface fields
// (each frame's 6th element: orbs, inv, eq, xp), which the server already stripped of anything the
// player keeps from viewers.

import { EQ, INV_SLOTS, parseItems, parseOrbs, parseXp, type HudItem, type HudOrbs } from '@/lib/replay3d/hud/state';

type Frame = readonly unknown[];

/** What the portrait interface shows at a tick. */
export interface PortraitHud {
  orbs: HudOrbs | null;
  /** 28 slots, empty ones id -1. */
  inv: readonly HudItem[];
  /** By equipment slot (lib/replay3d/hud/state EQ). */
  eq: readonly HudItem[];
}

/** How far back a field is looked for (ticks): a fresh live stream holds a few minutes at most. */
export const LOOK_BACK_TICKS = 6_000;

const uiOf = (f: Frame | undefined): Record<string, unknown> | null => {
  const ui = f?.[5];
  return ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>) : null;
};

/** The newest value of interface field `key` at or before tick `index`, or undefined. */
function latest(frames: readonly Frame[], index: number, key: string): unknown {
  const end = Math.min(Math.floor(index), frames.length - 1);
  for (let i = end; i >= 0 && end - i <= LOOK_BACK_TICKS; i--) {
    const ui = uiOf(frames[i]);
    if (ui && key in ui) return ui[key];
  }
  return undefined;
}

/** The orbs, pack and gear at tick `index` (clamped). */
export function portraitHudAt(frames: readonly Frame[], index: number): PortraitHud {
  if (!frames.length || index < 0) return { orbs: null, inv: parseItems(null, INV_SLOTS), eq: parseItems(null, 14) };
  return {
    orbs: parseOrbs(latest(frames, index, 'orbs')),
    inv: parseItems(latest(frames, index, 'inv'), INV_SLOTS),
    eq: parseItems(latest(frames, index, 'eq'), 14),
  };
}

/** One orb along the top edge. */
export interface PortraitOrb {
  id: 'hp' | 'prayer' | 'run' | 'spec';
  label: string;
  value: number;
  /** 0 to 1: how full (the ring's fill). */
  share: number;
  /** Low enough to warn (a quarter or less of the max). */
  low: boolean;
  /** HP only: poisoned or venomed. */
  poison?: 'poison' | 'venom';
}

/** The four orbs from the tape's numbers, in the client's order; none before the tape has them. */
export function portraitOrbs(o: HudOrbs | null): PortraitOrb[] {
  if (!o) return [];
  const share = (v: number, max: number) => (max > 0 ? Math.max(0, Math.min(1, v / max)) : 0);
  const hp: PortraitOrb = { id: 'hp', label: 'Hitpoints', value: o.hp, share: share(o.hp, o.maxHp), low: o.maxHp > 0 && o.hp <= o.maxHp / 4 };
  if (o.poison != null && o.poison > 0) hp.poison = o.poison >= 1_000_000 ? 'venom' : 'poison';
  return [
    hp,
    { id: 'prayer', label: 'Prayer', value: o.prayer, share: share(o.prayer, o.maxPrayer), low: o.maxPrayer > 0 && o.prayer <= o.maxPrayer / 4 },
    { id: 'run', label: 'Run energy', value: o.run, share: share(o.run, 100), low: o.run <= 25 },
    { id: 'spec', label: 'Special attack', value: o.spec, share: share(o.spec, 100), low: false },
  ];
}

/** The worn slots the gear list shows, in the order a player reads them. */
export const GEAR_SLOTS: readonly { slot: number; label: string }[] = [
  { slot: EQ.HEAD, label: 'Head' },
  { slot: EQ.CAPE, label: 'Cape' },
  { slot: EQ.AMULET, label: 'Neck' },
  { slot: EQ.AMMO, label: 'Ammo' },
  { slot: EQ.WEAPON, label: 'Weapon' },
  { slot: EQ.BODY, label: 'Body' },
  { slot: EQ.SHIELD, label: 'Shield' },
  { slot: EQ.LEGS, label: 'Legs' },
  { slot: EQ.GLOVES, label: 'Hands' },
  { slot: EQ.BOOTS, label: 'Feet' },
  { slot: EQ.RING, label: 'Ring' },
];

/** The worn items, slot by slot, empty slots left out. */
export function wornItems(eq: readonly HudItem[]): { slot: number; label: string; item: HudItem }[] {
  return GEAR_SLOTS.flatMap((g) => (eq[g.slot] && eq[g.slot].id >= 0 ? [{ slot: g.slot, label: g.label, item: eq[g.slot] }] : []));
}

/** RuneLite Skill ordinals' names (lib/replay3d/hud/plan SKILL_ICONS order). */
export const SKILL_NAMES: readonly string[] = [
  'Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking', 'Crafting',
  'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Slayer', 'Farming', 'Runecraft', 'Hunter', 'Construction', 'Sailing',
];

/** Experience gained over the ticks held up to `index` (the stats tab), by skill, most first. */
export function xpGained(frames: readonly Frame[], index: number): { skill: number; name: string; xp: number }[] {
  const end = Math.min(Math.floor(index), frames.length - 1);
  const by = new Map<number, number>();
  for (let i = 0; i <= end; i++) {
    const ui = uiOf(frames[i]);
    if (!ui || !('xp' in ui)) continue;
    for (const d of parseXp(ui.xp)) by.set(d.skill, (by.get(d.skill) ?? 0) + d.amount);
  }
  return [...by]
    .filter(([s]) => s >= 0 && s < SKILL_NAMES.length)
    .map(([skill, xp]) => ({ skill, name: SKILL_NAMES[skill], xp }))
    .sort((a, b) => b.xp - a.xp);
}

/** A phone held upright: the portrait layout. Wider than a phone, or turned sideways: the landscape one. */
export const PORTRAIT_QUERY = '(max-width: 639px) and (orientation: portrait)';
/** A phone turned sideways (short and wide): the hint's other half is no longer needed. */
export const PHONE_LANDSCAPE_QUERY = '(max-height: 500px) and (orientation: landscape)';

/** The crop's framing for a phone: the player's own zoom (the crop as tall as their view, as narrow as the phone). */
export const PORTRAIT_REFRAME = { zoom: 1 } as const;

/** A stack's number as the client writes it (blank for one; 100K up in thousands, 10M up in millions) and its colour. */
export function stackLabel(qty: number): { text: string; color: string } | null {
  if (!(qty > 1)) return null;
  if (qty < 100_000) return { text: String(qty), color: '#ffff00' };
  if (qty < 10_000_000) return { text: `${Math.floor(qty / 1000)}K`, color: '#ffffff' };
  return { text: `${Math.floor(qty / 1_000_000)}M`, color: '#00ff80' };
}
