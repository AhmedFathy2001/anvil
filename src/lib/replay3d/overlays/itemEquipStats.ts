/**
 * Item Stats' equipment tooltip (ItemStatOverlay.buildStatBonusString): hovering an item adds a tooltip
 * with its weight and, for gear, what wearing it changes against what is worn in its slot now: prayer,
 * attack speed, the strength and damage bonuses, then "Attack Bonus" and "Defence Bonus" rows. A shield
 * is weighed against a two-handed weapon (less the unarmed speed), a two-handed weapon against the
 * weapon and the shield, an empty weapon slot as unarmed (speed 4).
 * Adapted from RuneLite (BSD-2-Clause, see THIRD_PARTY_NOTICES.md); the item weights and bonuses are
 * RuneLite's own (ItemManager.getItemStats, itemEquipStats.data.json). Pure but for the data's load.
 */
import type { Argb } from './parse';

/** EquipmentInventorySlot indices. */
export const WEAPON_SLOT = 3;
export const SHIELD_SLOT = 5;

/** ItemEquipmentStats. */
export interface EquipStats {
  slot: number;
  is2h: boolean;
  astab: number;
  aslash: number;
  acrush: number;
  amagic: number;
  arange: number;
  dstab: number;
  dslash: number;
  dcrush: number;
  dmagic: number;
  drange: number;
  str: number;
  rstr: number;
  mdmg: number;
  prayer: number;
  aspeed: number;
}

/** ItemStats: weight, and equipment for gear (equipable exactly when it has some). */
export interface ItemStatsRow {
  weight: number;
  equipment: EquipStats | null;
}

const KEYS = ['slot', 'astab', 'aslash', 'acrush', 'amagic', 'arange', 'dstab', 'dslash', 'dcrush', 'dmagic', 'drange', 'str', 'rstr', 'mdmg', 'prayer', 'aspeed'] as const;
type Bonus = Exclude<(typeof KEYS)[number], 'slot'>;
const BONUSES = KEYS.slice(1) as readonly Bonus[];

/** A data row: a weight alone, or [weight, slot, astab .. aspeed, is2h] with trailing zeros cut. */
export function decodeRow(v: unknown): ItemStatsRow | null {
  if (typeof v === 'number') return { weight: v, equipment: null };
  if (!Array.isArray(v) || !v.length) return null;
  const n = (i: number) => (typeof v[i] === 'number' ? (v[i] as number) : 0);
  const e = { is2h: n(KEYS.length + 1) === 1 } as EquipStats;
  KEYS.forEach((k, i) => (e[k] = n(i + 1)));
  return { weight: n(0), equipment: e };
}

const ZERO: EquipStats = { slot: 0, is2h: false, astab: 0, aslash: 0, acrush: 0, amagic: 0, arange: 0, dstab: 0, dslash: 0, dcrush: 0, dmagic: 0, drange: 0, str: 0, rstr: 0, mdmg: 0, prayer: 0, aspeed: 0 };
/** ItemStatOverlay.UNARMED: equipable, no weight, attack speed 4. */
export const UNARMED: ItemStatsRow = { weight: 0, equipment: { ...ZERO, slot: WEAPON_SLOT, aspeed: 4 } };

/** ItemStatOverlay.subtract: a's stats less b's (a when b is null); the slot stays a's, two-handed is lost. */
export function subtract(a: ItemStatsRow, b: ItemStatsRow | null): ItemStatsRow {
  if (!b) return a;
  if (!a.equipment) return { weight: a.weight - b.weight, equipment: null };
  const be = b.equipment ?? ZERO;
  const e: EquipStats = { ...ZERO, slot: a.equipment.slot };
  for (const k of BONUSES) e[k] = a.equipment[k] - be[k];
  return { weight: a.weight - b.weight, equipment: e };
}

export interface EquipTooltipSettings {
  /** "Show weight". */
  weight: boolean;
  /** "Always show base stats". */
  alwaysBase: boolean;
  /** Positivity.WORSE's and BETTER_UNCAPPED's colours. */
  worse: Argb;
  better: Argb;
}

/** JagexColors.MENU_TARGET. */
const MENU_TARGET = 0xff9040;
const col = (c: number, s: string) => `<col=${(c & 0xffffff).toString(16).padStart(6, '0')}>${s}</col>`;

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
/** QuantityFormatter.formatNumber(double): English grouping, at most three decimals. */
export const formatNumber = (v: number) => NUMBER.format(v === 0 ? 0 : v);

/** getChangeString: "+N" / "-N" (a "%" after), better or worse coloured (inverse: lower is better); "" for 0. */
function changeString(s: EquipTooltipSettings, v: number, inverse: boolean, percent: boolean): string {
  if (v === 0) return '';
  const c = inverse ? (v > 0 ? s.worse : s.better) : v > 0 ? s.better : s.worse;
  return col(c, `${v > 0 ? '+' : ''}${formatNumber(v)}${percent ? '%' : ''}`);
}

/** buildStatRow: "Label: change" (with base stats on: "Label: base (change)"), or nothing when both are 0. */
function statRow(s: EquipTooltipSettings, label: string, value: number, diff: number, inverse: boolean, percent: boolean, showBase = true): string {
  if (value === 0 && diff === 0) return '';
  const ch = changeString(s, diff, inverse, percent);
  if (s.alwaysBase && showBase) return `${label}: ${formatNumber(value)}${ch ? ` (${ch})` : ''}</br>`;
  return ch ? `${label}: ${ch}</br>` : '';
}

/**
 * buildStatBonusString for item stats `it` with `worn` (equipment slot -> its stats, null empty): the
 * tooltip's text ("</br>" between lines, none after the last), "" when it has no lines.
 */
export function statBonusText(s: EquipTooltipSettings, it: ItemStatsRow, worn: (slot: number) => ItemStatsRow | null): string {
  const cur = it.equipment;
  let other: ItemStatsRow | null = null;
  let other2: ItemStatsRow | null = null;
  if (cur) {
    other = worn(cur.slot);
    if (!other && cur.slot === SHIELD_SLOT) {
      const w = worn(WEAPON_SLOT);
      other = w?.equipment?.is2h ? subtract(w, UNARMED) : null;
    }
    if (cur.slot === WEAPON_SLOT) {
      other ??= UNARMED;
      if (cur.is2h) other2 = worn(SHIELD_SLOT);
    }
  }
  const sub = subtract(subtract(it, other), other2);
  const e = sub.equipment;
  let b = '';
  if (s.weight) b += statRow(s, 'Weight', it.weight, s.alwaysBase ? sub.weight : it.weight, true, false, !!cur);
  if (cur && e) {
    b += statRow(s, 'Prayer', cur.prayer, e.prayer, false, false);
    b += statRow(s, 'Speed', cur.aspeed, e.aspeed, true, false);
    b += statRow(s, 'Melee Str', cur.str, e.str, false, false);
    b += statRow(s, 'Range Str', cur.rstr, e.rstr, false, false);
    b += statRow(s, 'Magic Dmg', cur.mdmg, e.mdmg, false, true);
    const group = (title: string, rows: [string, Bonus][]) => {
      const t = rows.map(([l, k]) => statRow(s, l, cur[k], e[k], false, false)).join('');
      return t ? col(MENU_TARGET, `${title}</br>`) + t : '';
    };
    b += group('Attack Bonus', [['Stab', 'astab'], ['Slash', 'aslash'], ['Crush', 'acrush'], ['Magic', 'amagic'], ['Range', 'arange']]);
    b += group('Defence Bonus', [['Stab', 'dstab'], ['Slash', 'dslash'], ['Crush', 'dcrush'], ['Magic', 'dmagic'], ['Range', 'drange']]);
  }
  return b.replace(/(<\/br>)+$/, '');
}

let table: Map<number, ItemStatsRow> | null = null;
let loading: Promise<void> | null = null;

/** The item stats table, or null while it loads (asked for on first use; a draw after it lands has it). */
export function itemStatsTable(): ReadonlyMap<number, ItemStatsRow> | null {
  if (table) return table;
  loading ??= import('./itemEquipStats.data.json').then((m) => {
    const d = (m.default ?? m) as unknown as Record<string, unknown>;
    const t = new Map<number, ItemStatsRow>();
    for (const [k, v] of Object.entries(d)) {
      const r = decodeRow(v);
      if (r) t.set(Number(k), r);
    }
    table = t;
  });
  return null;
}

/** Loads the table now (tests, and a page that wants it before its first hover). */
export async function loadItemStatsTable(): Promise<ReadonlyMap<number, ItemStatsRow>> {
  itemStatsTable();
  await loading;
  return table!;
}
