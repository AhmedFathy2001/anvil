// Where a monster is fought and what that does to the damage: in multi-combat a barrage, a chinchompa,
// a Venator bow or a cleaving blade hits several at once, and a dwarf multicannon adds its own. PURE.
//
// The spots (place, spawns, how close together, multi-combat, cannon) are src/data/monsterSpots.json,
// from the wiki by scripts/build-monster-spots.mjs. How many are in reach of an area hit is OUR
// estimate, set so the kills an hour come out near the wiki's Slayer training rates
// (tests/loadout-groups.test.ts checks them).
//
// Facts: /w/Barrage_spells (up to nine in a 3x3), /w/Venator_bow (two bounces at two thirds of the max
// hit, back to the first target when there is no third, not between monsters of size 3 and up),
// /w/Scythe_of_vitur (three 1x1 targets, the second and third for half and a quarter),
// /w/Hallowfell (two more, half each), /w/Chinchompa_(weapon), /w/Dwarf_multicannon.

import spotsJson from '@/data/monsterSpots.json';
import type { GearItem } from '../dps/engine';

export interface Spot {
  /** The place's name, and how the card's chooser asks for it. */
  key: string;
  spawns: number;
  /** The most spawns close together. */
  close: number;
  multi: boolean;
  cannon: boolean;
  wild: boolean;
}

type Row = { p: string; n: number; c: number; lv?: number[]; m?: 1; k?: 1; w?: 1 };
const SPOTS = new Map(Object.entries(spotsJson.spots as Record<string, Row[]>).map(([n, l]) => [n.toLowerCase(), l]));

const CALM = new Set((spotsJson.calm as string[]).map((n) => n.toLowerCase()));
/** Never attacks first, so a pile has to be pulled together. */
export const isCalm = (name: string) => CALM.has(name.toLowerCase());

const THRALLPROOF = new Set((spotsJson.thrallproof as string[]).map((n) => n.toLowerCase()));
/** Thralls do it no damage (its wiki infobox). */
export const isThrallproof = (name: string) => THRALLPROOF.has(name.toLowerCase());

/** Only ever fought in the Wilderness (the single-way bosses share their page with the group one). */
const WILD = new Set(["calvar'ion", 'spindel', 'derwen', 'porazdir', 'justiciar zachariah']);
export const isWild = (name: string) => {
  const rows = SPOTS.get(name.toLowerCase());
  return WILD.has(name.toLowerCase()) || /^revenant /i.test(name) || (!!rows?.length && rows.every((r) => r.w));
};

/** It can be fought in the Wilderness: always, or at one of its places. */
export const maybeWild = (name: string): boolean => isWild(name) || spotsOf(name).some((s) => s.wild);

/** A monster's places, one row each; of a level, when its places say which live there. */
export function spotsOf(name: string, level?: number): Spot[] {
  const rows = SPOTS.get(name.toLowerCase()) ?? [];
  const mine = level ? rows.filter((r) => !r.lv || r.lv.includes(level)) : rows;
  const out = new Map<string, Spot>();
  for (const r of mine.length ? mine : rows) {
    const s = out.get(r.p);
    if (!s) out.set(r.p, { key: r.p, spawns: r.n, close: r.c, multi: !!r.m, cannon: !!r.k, wild: !!r.w });
    else out.set(r.p, { ...s, spawns: s.spawns + r.n, close: Math.max(s.close, r.c), multi: s.multi || !!r.m, cannon: s.cannon || !!r.k });
  }
  return [...out.values()];
}

/** Fewer than this together isn't a pile. */
const PILE_FROM = 4;
const PILE_MOST = 5;
/** Past this many a bigger room doesn't help: they are too far apart. */
const ROOM = 30;
/** How many an area hit reaches on average there, luring included. 1: one at a time. */
export const pileAt = (s: Spot | null): number => (!s?.multi || s.close < PILE_FROM ? 1 : Math.min(PILE_MOST, 0.35 * s.close + 0.08 * Math.min(ROOM, s.spawns)));

/** What a cannon is worth beside a pile, for choosing between places only. */
const CANNON_WORTH = 2;
/** The place picked, else the one with the most to hit; the Wilderness is never picked for a player. */
export function spotFor(spots: Spot[], picked: string | null | undefined, cannon: boolean): Spot | null {
  const own = spots.find((s) => s.key === picked);
  if (own) return own;
  const worth = (s: Spot) => pileAt(s) + (cannon && s.cannon ? CANNON_WORTH : 0);
  return spots.filter((s) => !s.wild).sort((a, b) => worth(b) - worth(a) || b.spawns - a.spawns)[0] ?? spots[0] ?? null;
}

const AREA_SPELL = /^(smoke|shadow|blood|ice) (burst|barrage)$/i;

/** Bigger monsters don't share a tile: a 3x3 reaches two of size 2, and only the one targeted past that (Slayer task/Araxytes). */
export const areaMost = (size: number) => (size <= 1 ? Infinity : size === 2 ? 2 : 1);

/** An area attack: its own numbers beside the target's, as a share of one hit. 1: only the target. */
export function areaHits(weapon: GearItem, spell: string | null, style: string, size: number, pile: number): number {
  if (pile < 2) return 1;
  if (isArea(weapon, spell)) return Math.min(pile, areaMost(size));
  if (/^venator bow/i.test(weapon.n)) return size <= 2 ? 1 + 2 * (2 / 3) : 1;
  // The engine already counts a big target's own extra hits.
  if (/^scythe of vitur/i.test(weapon.n)) return size >= 3 ? 1 : size === 2 ? 1.75 / 1.5 : 1.75;
  if (/^hallowfell/i.test(weapon.n) && style === 'melee') return 1 + 0.5 * Math.min(2, pile - 1);
  return 1;
}
/** Whether what hits the others is a full attack of its own: a Salve amulet only works on the one targeted. */
export const isArea = (weapon: GearItem, spell: string | null) => weapon.c === 'Chinchompas' || !!(spell && AREA_SPELL.test(spell));

/** Ancient Magicks that hit a 3x3, the hardest first. */
export const AREA_SPELLS: { level: number; spell: string }[] = [
  { level: 94, spell: 'Ice Barrage' },
  { level: 92, spell: 'Blood Barrage' },
  { level: 88, spell: 'Shadow Barrage' },
  { level: 86, spell: 'Smoke Barrage' },
  { level: 70, spell: 'Ice Burst' },
  { level: 68, spell: 'Blood Burst' },
  { level: 64, spell: 'Shadow Burst' },
  { level: 62, spell: 'Smoke Burst' },
];
export const areaSpell = (magic: number, only?: RegExp | null): string | null => AREA_SPELLS.find((s) => magic >= s.level && (!only || only.test(s.spell)))?.spell ?? null;

// ── The cannon ──
export const CANNON_PARTS = [/^cannon base/i, /^cannon stand/i, /^cannon barrels/i, /^cannon furnace/i];
export const CANNONBALLS = /^(granite |steel )?cannonball/i;
/** Fewer balls than this aren't worth setting it up for. */
export const CANNONBALLS_FROM = 100;
/** Seconds for a full turn, up to eight shots. */
const TURN = 4.8;
/** Shots a turn that find a target: a pile keeps it busy, one monster is hit by two (OUR estimate). */
export const cannonDps = (s: Spot, accuracy: number, granite: boolean): number => ((s.multi && s.close >= PILE_FROM ? 4.5 : 2) * accuracy * (granite ? 17.5 : 15)) / TURN;

/** Hitpoints of damage dealt a kill, the last hit's leftover included: a uniform 0 to `max` roll until dead. */
const spent = new Map<number, number>();
export function damageToKill(hp: number, max: number): number {
  if (max <= 0 || hp <= 0) return hp;
  // Far from the end the leftover settles at a third of the max hit.
  if (hp > 6 * max) return hp + max / 3;
  const key = hp * 1000 + max;
  const known = spent.get(key);
  if (known != null) return known;
  const n = new Float64Array(hp + 1);
  let window = 0;
  for (let h = 1; h <= hp; h++) {
    // n[h] hits: the ones that roll 0 change nothing, the rest leave h - d.
    n[h] = (max + 1 + window) / max;
    window += n[h];
    if (h >= max) window -= n[h - max];
  }
  const out = (n[hp] * max) / 2;
  if (spent.size > 20_000) spent.clear();
  spent.set(key, out);
  return out;
}
