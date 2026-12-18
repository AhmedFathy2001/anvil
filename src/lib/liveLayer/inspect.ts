/**
 * Click to inspect: what the layer may show about the streamer's gear and pack, the NPC they fight,
 * and other players on screen. PURE (the lookups' facts come from lib/liveLayer/lookup on the server).
 *
 * WHAT EACH MAY SHOW (canvas B1b):
 *   the streamer    every worn slot and the pack, as the tape has them at the delayed playhead, with
 *                   stats, bonuses and a price per item;
 *   the NPC         its stats and weaknesses from the wiki data we hold, and the health bar as the
 *                   game draws it (a fraction, nothing more exact);
 *   other players   only the worn pieces the game DRAWS on them (their look: no ring, no ammo, no
 *                   pack), each piece its own item card. No name, level, total worth, profile or link:
 *                   nothing that helps find someone later. Nothing about them is sent to the server.
 *
 * Everything is read at the delayed playhead (framesUpTo), never the newest tick held.
 */

import { ITEM_OFFSET, lookKeyOf, parseLooks } from '@/lib/replay3d/planner';

import { framesUpTo } from './stats';

export interface InspectItem {
  id: number;
  qty: number;
  /** "Head", "Weapon", "Pack". */
  slot: string;
}

/** Equipment container slots (94) the streamer's worn items sit in, with the words for each. */
export const WORN_SLOTS: readonly (readonly [number, string])[] = [
  [0, 'Head'],
  [1, 'Cape'],
  [2, 'Neck'],
  [13, 'Ammo'],
  [3, 'Weapon'],
  [4, 'Body'],
  [5, 'Shield'],
  [7, 'Legs'],
  [9, 'Hands'],
  [10, 'Feet'],
  [12, 'Ring'],
];

/** The look's equipment slots the game draws on a player (KitType order), with words. Arms, hair, jaw are body. */
export const DRAWN_SLOTS: readonly (readonly [number, string])[] = [
  [0, 'Head'],
  [1, 'Cape'],
  [2, 'Neck'],
  [3, 'Weapon'],
  [4, 'Body'],
  [5, 'Shield'],
  [7, 'Legs'],
  [9, 'Hands'],
  [10, 'Feet'],
];

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The newest value of a `ui` key at or before the playhead (containers come whole when they change). */
function latestUi(frames: readonly (readonly unknown[])[], key: string): unknown {
  for (let i = frames.length - 1; i >= 0; i--) {
    const ui = obj(frames[i]?.[5]);
    if (ui && key in ui) return ui[key];
  }
  return undefined;
}

function items(flat: unknown, size: number): { id: number; qty: number }[] {
  const arr = Array.isArray(flat) ? flat : [];
  const out: { id: number; qty: number }[] = [];
  for (let i = 0; i < size; i++) {
    const id = num(arr[i * 2]);
    out.push({ id: id != null && id >= 0 ? Math.trunc(id) : -1, qty: Math.max(0, Math.trunc(num(arr[i * 2 + 1]) ?? 0)) });
  }
  return out;
}

/** What the streamer wears and carries at the playhead (empty slots left out). */
export function streamerKit(frames: readonly (readonly unknown[])[], headMs: number, looks?: Record<string, unknown>): { worn: InspectItem[]; pack: InspectItem[] } {
  // A picture behind the first tick held (a new scene built from a later tick, the old one still showing): the
  // kit at that first tick, never nothing (the Inspect tab emptied at each teleport or instance until play caught up).
  const upTo = framesUpTo(frames, headMs);
  const shown = upTo.length ? upTo : frames.slice(0, 1);
  const rawEq = latestUi(shown, 'eq');
  const eq = items(rawEq, 14);
  const inv = items(latestUi(shown, 'inv'), 28);
  let worn = WORN_SLOTS.filter(([i]) => eq[i].id >= 0).map(([i, slot]) => ({ id: eq[i].id, qty: eq[i].qty, slot }));
  // Every key frame carries the worn container whole (Anvil Reel), so the ticks held name it; a tape from before
  // that, or one that lost its key frame, falls back to their look as drawn (no ammo or ring).
  if (rawEq === undefined && looks) {
    const f = shown[shown.length - 1];
    const me = Array.isArray(f?.[2]) ? (f[2] as unknown[]).find((a): a is unknown[] => Array.isArray(a) && a[0] === 'me') : undefined;
    const look = me ? parseLooks(looks[lookKeyOf(me)]) : null;
    if (look) worn = DRAWN_SLOTS.filter(([k]) => look.equipment[k] >= ITEM_OFFSET).map(([k, slot]) => ({ id: look.equipment[k] - ITEM_OFFSET, qty: 1, slot }));
  }
  return { worn, pack: inv.filter((x) => x.id >= 0).map((x) => ({ id: x.id, qty: x.qty, slot: 'Pack' })) };
}

export interface ScreenNpc {
  /** The actor's key on the tape (n…): only for the page, never sent anywhere. */
  key: string;
  npcId: number;
  /** The health bar as drawn, 0-1, or null when no bar shows. */
  hp: number | null;
}

/** NPCs on screen at the playhead, the one named first (the fight), then the nearest few. */
export function npcsOnScreen(frames: readonly (readonly unknown[])[], headMs: number, first?: string | null, max = 6): ScreenNpc[] {
  const shown = framesUpTo(frames, headMs);
  const f = shown[shown.length - 1];
  if (!f || !Array.isArray(f[2])) return [];
  const actors = (f[2] as unknown[]).filter((a): a is unknown[] => Array.isArray(a) && typeof a[0] === 'string');
  const me = actors.find((a) => a[0] === 'me');
  const mx = num(me?.[2]) ?? 0;
  const my = num(me?.[3]) ?? 0;
  const out = actors
    .filter((a) => (num(a[1]) ?? -1) >= 0)
    .map((a) => {
      const r = num(a[8]);
      const s = num(a[9]);
      return { key: a[0] as string, npcId: num(a[1])!, hp: r != null && s != null && s > 0 && r >= 0 ? r / s : null, d: Math.hypot((num(a[2]) ?? 0) - mx, (num(a[3]) ?? 0) - my) };
    })
    .sort((a, b) => Number(b.key === first) - Number(a.key === first) || a.d - b.d)
    .slice(0, max);
  return out.map(({ key, npcId, hp }) => ({ key, npcId, hp }));
}

export interface ScreenPlayer {
  /** A number for the page only ("Another player 2"): never their name, never their key. */
  n: number;
  /** The drawn worn pieces. */
  worn: InspectItem[];
}

/**
 * Other players on screen at the playhead, as the game draws them: the worn pieces of their look and
 * nothing else. Numbered in screen order, nearest first; the streamer is left out.
 */
export function playersOnScreen(frames: readonly (readonly unknown[])[], looks: Record<string, unknown> | undefined, headMs: number, max = 8): ScreenPlayer[] {
  const shown = framesUpTo(frames, headMs);
  const f = shown[shown.length - 1];
  if (!f || !Array.isArray(f[2])) return [];
  const actors = (f[2] as unknown[]).filter((a): a is unknown[] => Array.isArray(a) && typeof a[0] === 'string');
  const me = actors.find((a) => a[0] === 'me');
  const mx = num(me?.[2]) ?? 0;
  const my = num(me?.[3]) ?? 0;
  return actors
    .filter((a) => a[0] !== 'me' && num(a[1]) === -1)
    .map((a) => ({ a, d: Math.hypot((num(a[2]) ?? 0) - mx, (num(a[3]) ?? 0) - my) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, max)
    .map(({ a }, i) => {
      const look = parseLooks(looks?.[lookKeyOf(a)]);
      const worn: InspectItem[] = [];
      if (look) for (const [k, slot] of DRAWN_SLOTS) if (look.equipment[k] >= ITEM_OFFSET) worn.push({ id: look.equipment[k] - ITEM_OFFSET, qty: 1, slot });
      return { n: i + 1, worn };
    });
}

export const LOOKUP_MAX_IDS = 40;
const MAX_ID = 999_999;

/** Ids from a query value ("4151,11840"): whole numbers in range, deduplicated, at most LOOKUP_MAX_IDS. */
export function readIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(',').slice(0, LOOKUP_MAX_IDS * 2)) {
    if (!/^\d{1,6}$/.test(part.trim())) continue;
    const n = Number(part.trim());
    if (n >= 0 && n <= MAX_ID && !out.includes(n)) out.push(n);
    if (out.length >= LOOKUP_MAX_IDS) break;
  }
  return out;
}

// ── The cards' facts (filled by the lookup route) ──────────────────────────────────────────────

export interface ItemCard {
  id: number;
  name: string;
  /** The wear slot as the wiki data names it, when it is worn gear. */
  wearSlot: string | null;
  /** "Ranged attack +100" and the like: only the bonuses that aren't zero. */
  bonuses: string[];
  /** Attack speed in ticks (weapons). */
  speed: number | null;
  /** GE price for one, from Anvil's own price snapshots; null when it has none. */
  price: number | null;
  /** A short wiki-style line built from the wiki data we hold. */
  blurb: string;
  icon: string;
}

export interface NpcCard {
  id: number;
  name: string;
  combat: number | null;
  hitpoints: number | null;
  attributes: string[];
  /** "Stab, Ranged": the lowest defences; "Fire 50%": an elemental weakness. */
  weakTo: string[];
  blurb: string;
  icon: string | null;
}

const ATTACK_NAMES = ['Stab attack', 'Slash attack', 'Crush attack', 'Magic attack', 'Ranged attack', 'Strength', 'Ranged strength', 'Magic damage', 'Prayer'];

/** The bonuses of a wiki gear row ([stab, slash, crush, magic, ranged, str, rstr, mdmg %, prayer]) as words. */
export function bonusLines(b: readonly number[] | undefined): string[] {
  if (!Array.isArray(b)) return [];
  const out: string[] = [];
  b.slice(0, 9).forEach((v, i) => {
    if (typeof v !== 'number' || !v) return;
    out.push(`${ATTACK_NAMES[i]} ${v > 0 ? '+' : ''}${v}${i === 7 ? '%' : ''}`);
  });
  return out;
}

const SLOT_WORDS: Record<string, string> = { head: 'helmet', cape: 'cape', neck: 'amulet', ammo: 'ammunition', weapon: 'weapon', '2h': 'two-handed weapon', body: 'body armour', shield: 'shield', legs: 'leg armour', hands: 'pair of gloves', feet: 'pair of boots', ring: 'ring' };

/** A short line for an item from the wiki data: what it is and what it is good for. */
export function itemBlurb(name: string, row: { s?: string; b?: number[]; sp?: number; c?: string; h2?: 1 } | null, price: number | null): string {
  if (!row) return price != null ? `${name}. Traded on the Grand Exchange.` : `${name}.`;
  const kind = SLOT_WORDS[row.h2 ? '2h' : row.s ?? ''] ?? 'item';
  const b = row.b ?? [];
  const best = b.slice(0, 5).reduce((bi, v, i, arr) => (v > arr[bi] ? i : bi), 0);
  const style = ['stab', 'slash', 'crush', 'magic', 'ranged'][best];
  const lead = row.s === 'weapon' ? `A ${row.c ? `${row.c.toLowerCase()} ` : ''}${kind} for ${style}` : `A ${kind}`;
  const speed = row.sp ? `, attacking every ${row.sp} ticks` : '';
  const str = b[5] ? ` Strength ${b[5] > 0 ? '+' : ''}${b[5]}.` : b[6] ? ` Ranged strength +${b[6]}.` : b[7] ? ` Magic damage +${b[7]}%.` : '';
  return `${lead}${speed}.${str}`.slice(0, 200);
}

const DEF_NAMES = ['Stab', 'Slash', 'Crush', 'Magic', 'Ranged', 'Ranged', 'Ranged'];

/** The styles a monster defends worst against (its lowest defence bonuses), named once each. */
export function weakStyles(d: readonly number[] | undefined): string[] {
  if (!Array.isArray(d) || d.length < 5) return [];
  const vals = d.slice(0, 7).map((v, i) => ({ v: Number(v) || 0, n: DEF_NAMES[i] }));
  const low = Math.min(...vals.map((x) => x.v));
  return [...new Set(vals.filter((x) => x.v <= low + 10).map((x) => x.n))].slice(0, 3);
}

export function npcBlurb(m: { n: string; cb?: number; hp: number; a?: string[]; ew?: string; ewp?: number; sz?: number } | null, name: string, combat: number | null): string {
  if (!m) return combat ? `${name}, combat level ${combat}.` : `${name}.`;
  const attrs = m.a?.length ? `${m.a.map((x) => x.toLowerCase()).join(' and ')} ` : '';
  const size = m.sz && m.sz > 1 ? `, ${m.sz} by ${m.sz} tiles` : '';
  const weak = m.ew ? ` Weak to ${m.ew.toLowerCase()} spells${m.ewp ? ` (${m.ewp}% more)` : ''}.` : '';
  return `A combat level ${m.cb ?? combat ?? '?'} ${attrs}monster with ${m.hp.toLocaleString('en-US')} hitpoints${size}.${weak}`.slice(0, 220);
}
