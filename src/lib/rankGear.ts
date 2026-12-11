// Gear checks for rank-ups. Pure: the item equivalences and names come in from lib/rankGearDb.
//
// THE RULES (Ahmed, 2026-12-10):
//   - The member sees the full list before allowing a check, and every check is its own consent:
//     allowing one covers one bank read, made after they allowed it. Older readings never count.
//   - Placeholders never count (the plugin already drops quantity-0 slots), and neither does gear
//     that is broken or can't be worn.
//   - Variants count as the item: ornament kits either way round, recolours, charged and degraded
//     forms, imbued upgrades for the plain item.
//   - Staff see whether it passed, how it was checked and when. Never what is in anyone's bank.
//   - A result lasts STAMP_DAYS, and only for the list it was checked against.

import type { GearLine, GearSpec } from './rankLadders.ts';

export const STAMP_DAYS = 7;
/** An allowed check waits this long for the bank to be opened. */
export const CONSENT_HOURS = 24;

export type GearResult = 'yes' | 'no' | 'staff';

export interface GearOutcome {
  result: GearResult;
  /** The lines not found: shown to the member only. */
  missing: string[];
}

/** Check the lines against what they hold. `has(options)`: any of these (or a form of one) is held. */
export function evaluateGear(spec: GearSpec, has: (options: number[]) => boolean): GearOutcome {
  const missing: GearLine[] = spec.lines.filter((l) => !has(l.options));
  if (missing.some((l) => l.rule === 'must')) return { result: 'no', missing: missing.map((l) => l.slot) };
  const canMiss = missing.filter((l) => l.rule === 'can_miss').length;
  const staff = missing.some((l) => l.rule === 'staff');
  let result: GearResult = staff ? 'staff' : 'yes';
  if (canMiss > spec.allowMissing) result = spec.beyond === 'no' ? 'no' : 'staff';
  return { result, missing: missing.map((l) => l.slot) };
}

/** A fingerprint of the list: a change to it means a new check (and a new consent). */
export function gearHash(spec: GearSpec): string {
  const s = JSON.stringify([spec.lines.map((l) => [l.slot, [...l.options].sort((a, b) => a - b), l.rule]), spec.allowMissing, spec.beyond]);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Broken gear, by name: "(broken)", "Broken …", and Barrows pieces at 0. */
export function isBrokenName(name: string | undefined | null): boolean {
  if (!name) return false;
  return /\bbroken\b/i.test(name) || /\s0$/.test(name.trim());
}

export interface Stamp {
  r: GearResult;
  at: string;
  via: 'bank' | 'staff';
  h: string;
  /** Lines missing, for the member's own view. */
  miss?: string[];
}

export function parseStamp(raw: string | null | undefined): Stamp | null {
  try {
    const v = JSON.parse(raw ?? '');
    return v && (v.r === 'yes' || v.r === 'no' || v.r === 'staff') && typeof v.at === 'string' && typeof v.h === 'string' ? (v as Stamp) : null;
  } catch {
    return null;
  }
}

/** A stamp still counts: recent, and checked against this exact list. */
export function stampValid(stamp: Stamp | null, spec: GearSpec, now: number): boolean {
  if (!stamp) return false;
  const at = Date.parse(stamp.at);
  return Number.isFinite(at) && now - at <= STAMP_DAYS * 86_400_000 && stamp.h === gearHash(spec);
}

export interface Consent {
  at: string;
  h: string;
}

export function parseConsent(raw: string | null | undefined): Consent | null {
  try {
    const v = JSON.parse(raw ?? '');
    return v && typeof v.at === 'string' && typeof v.h === 'string' ? (v as Consent) : null;
  } catch {
    return null;
  }
}

export function consentOpen(c: Consent | null, spec: GearSpec, now: number): boolean {
  if (!c) return false;
  const at = Date.parse(c.at);
  return Number.isFinite(at) && now - at <= CONSENT_HOURS * 3_600_000 && c.h === gearHash(spec);
}

/** A reading counts for a consent only when it was made after it. */
export function readAfter(readAt: string | null | undefined, consentAt: string): boolean {
  const r = Date.parse(readAt ?? '');
  const c = Date.parse(consentAt);
  return Number.isFinite(r) && Number.isFinite(c) && r > c;
}

/**
 * Starting points for the gear editor, by item NAME (lib/rankGearDb turns them into ids from the
 * bundled gear data, and tests/rank-gear checks every name resolves). Each line: [label, rule, names].
 */
export const GEAR_PRESETS: Record<string, { label: string; lines: [string, GearLine['rule'], string[]][] }> = {
  'raid-melee': {
    label: 'Raid-ready melee',
    lines: [
      ['Head', 'must', ['Neitiznot faceguard', 'Helm of neitiznot', 'Serpentine helm', 'Slayer helmet (i)', 'Torva full helm']],
      ['Body', 'must', ['Bandos chestplate', 'Torva platebody', 'Fighter torso']],
      ['Legs', 'must', ['Bandos tassets', 'Torva platelegs']],
      ['Weapon', 'must', ['Abyssal tentacle', "Osmumten's fang", 'Ghrazi rapier', 'Scythe of vitur', 'Blade of saeldor', 'Soulreaper axe']],
      ['Shield', 'can_miss', ['Dragon defender', 'Avernic defender']],
      ['Neck', 'must', ['Amulet of torture', 'Amulet of fury', 'Amulet of rancour']],
      ['Cape', 'must', ['Fire cape', 'Infernal cape']],
      ['Hands', 'must', ['Barrows gloves', 'Ferocious gloves']],
      ['Feet', 'can_miss', ['Dragon boots', 'Primordial boots']],
      ['Ring', 'can_miss', ['Berserker ring (i)', 'Ultor ring', 'Bellator ring']],
    ],
  },
  'max-melee': {
    label: 'Max melee',
    lines: [
      ['Head', 'must', ['Torva full helm']],
      ['Body', 'must', ['Torva platebody']],
      ['Legs', 'must', ['Torva platelegs']],
      ['Weapon', 'must', ['Scythe of vitur']],
      ['Shield', 'must', ['Avernic defender']],
      ['Neck', 'must', ['Amulet of rancour', 'Amulet of torture']],
      ['Cape', 'must', ['Infernal cape']],
      ['Hands', 'must', ['Ferocious gloves']],
      ['Feet', 'must', ['Primordial boots']],
      ['Ring', 'must', ['Ultor ring']],
    ],
  },
  'max-ranged': {
    label: 'Max ranged',
    lines: [
      ['Head', 'must', ['Masori mask (f)']],
      ['Body', 'must', ['Masori body (f)']],
      ['Legs', 'must', ['Masori chaps (f)']],
      ['Weapon', 'must', ['Twisted bow']],
      ['Neck', 'must', ['Necklace of anguish']],
      ['Cape', 'must', ["Dizana's quiver", "Ava's assembler"]],
      ['Hands', 'must', ['Zaryte vambraces']],
      ['Feet', 'must', ['Pegasian boots']],
      ['Ring', 'must', ['Venator ring']],
    ],
  },
  'max-magic': {
    label: 'Max magic',
    lines: [
      ['Head', 'must', ['Ancestral hat']],
      ['Body', 'must', ['Ancestral robe top']],
      ['Legs', 'must', ['Ancestral robe bottom']],
      ['Weapon', 'must', ["Tumeken's shadow"]],
      ['Neck', 'must', ['Occult necklace']],
      ['Cape', 'must', ['Imbued saradomin cape', 'Imbued guthix cape', 'Imbued zamorak cape']],
      ['Hands', 'must', ['Tormented bracelet']],
      ['Feet', 'must', ['Eternal boots']],
      ['Ring', 'must', ['Magus ring']],
    ],
  },
  specs: {
    label: 'Spec weapons',
    lines: [
      ['Melee spec', 'must', ['Dragon claws', 'Voidwaker', 'Burning claws']],
      ['Defence spec', 'can_miss', ['Elder maul', 'Dragon warhammer', 'Bandos godsword']],
      ['Ranged spec', 'can_miss', ['Toxic blowpipe', 'Zaryte crossbow']],
    ],
  },
  defence: {
    label: 'Defence reduction',
    lines: [['Defence spec', 'must', ['Elder maul', 'Dragon warhammer', 'Bandos godsword', 'Arclight', 'Emberlight']]],
  },
};
