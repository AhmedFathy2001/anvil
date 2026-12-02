/**
 * Spell rules on a tile (lib/gearRules `noSpells`), judged from the spells the plugin saw cast in one
 * fight (Encounter `c`). Best effort: read from the player's clicks on a spell and from the game's
 * autocast setting when they attacked while autocasting; a spell cast some other way is not seen.
 *
 * An autocast is reported as "autocast N", N the raw value of the AUTOCAST_SPELL varbit (276). The
 * names below are the OSRS wiki's table for that varbit (RuneScape:Varbit/276). A value missing from
 * it is an unknown spell: it counts as a spell for "any spell", and a family rule can't check it.
 * Pure: no database.
 */

/** Varbit 276 (AUTOCAST_SPELL) value → spell, from https://oldschool.runescape.wiki/w/RuneScape:Varbit/276. */
export const AUTOCAST_SPELLS: Record<number, string> = {
  1: 'Wind Strike', 2: 'Water Strike', 3: 'Earth Strike', 4: 'Fire Strike',
  5: 'Wind Bolt', 6: 'Water Bolt', 7: 'Earth Bolt', 8: 'Fire Bolt',
  9: 'Wind Blast', 10: 'Water Blast', 11: 'Earth Blast', 12: 'Fire Blast',
  13: 'Wind Wave', 14: 'Water Wave', 15: 'Earth Wave', 16: 'Fire Wave',
  17: 'Crumble Undead', 18: 'Magic Dart', 19: 'Claws of Guthix', 20: 'Flames of Zamorak',
  31: 'Smoke Rush', 32: 'Shadow Rush', 33: 'Blood Rush', 34: 'Ice Rush',
  35: 'Smoke Burst', 36: 'Shadow Burst', 37: 'Blood Burst', 38: 'Ice Burst',
  39: 'Smoke Blitz', 40: 'Shadow Blitz', 41: 'Blood Blitz', 42: 'Ice Blitz',
  43: 'Smoke Barrage', 44: 'Shadow Barrage', 45: 'Blood Barrage', 46: 'Ice Barrage',
  47: 'Iban Blast', 48: 'Wind Surge', 49: 'Water Surge', 50: 'Earth Surge', 51: 'Fire Surge',
  52: 'Saradomin Strike', 53: 'Inferior Demonbane', 54: 'Superior Demonbane', 55: 'Dark Demonbane',
  56: 'Ghostly Grasp', 57: 'Skeletal Grasp', 58: 'Undead Grasp',
};

const ANCIENT = /^(smoke|shadow|blood|ice) (rush|burst|blitz|barrage)$/;
const STANDARD = /^(wind|water|earth|fire) (strike|bolt|blast|wave|surge)$/;
const ARCEUUS = /^((inferior|superior|dark) demonbane|(ghostly|skeletal|undead) grasp)$/;

/** The families a tile can ban, in the editor's order. `match` takes a lower-cased spell name. */
export const SPELL_FAMILIES: { key: string; label: string; noun: string; match: (s: string) => boolean }[] = [
  { key: 'shadow', label: 'Shadow (Rush, Burst, Blitz, Barrage)', noun: 'Shadow spells', match: (s) => ANCIENT.test(s) && s.startsWith('shadow ') },
  { key: 'ice', label: 'Ice (Rush, Burst, Blitz, Barrage)', noun: 'Ice spells', match: (s) => ANCIENT.test(s) && s.startsWith('ice ') },
  { key: 'blood', label: 'Blood (Rush, Burst, Blitz, Barrage)', noun: 'Blood spells', match: (s) => ANCIENT.test(s) && s.startsWith('blood ') },
  { key: 'smoke', label: 'Smoke (Rush, Burst, Blitz, Barrage)', noun: 'Smoke spells', match: (s) => ANCIENT.test(s) && s.startsWith('smoke ') },
  { key: 'ancient', label: 'Any Ancient Magicks attack', noun: 'Ancient Magicks', match: (s) => ANCIENT.test(s) },
  { key: 'standard', label: 'Standard elemental spells (Strike, Bolt, Blast, Wave, Surge)', noun: 'standard elemental spells', match: (s) => STANDARD.test(s) },
  { key: 'arceuus', label: 'Arceuus attacks (Grasps and Demonbanes)', noun: 'Arceuus attack spells', match: (s) => ARCEUUS.test(s) },
  { key: 'any', label: 'Any spell', noun: 'no spells', match: () => true },
];
const FAMILY = new Map(SPELL_FAMILIES.map((f) => [f.key, f]));

export function isSpellFamily(k: unknown): k is string {
  return typeof k === 'string' && FAMILY.has(k);
}

/** One entry of `c` as a spell name, or null for an autocast value the table doesn't know. */
export function spellName(entry: string): string | null {
  const m = /^autocast (\d+)$/i.exec(entry.trim());
  if (!m) return entry.trim();
  return AUTOCAST_SPELLS[Number(m[1])] ?? null;
}

/**
 * Why the spells cast break the banned families: refusals ("you cast Shadow Barrage, and Shadow spells
 * aren't allowed") and the families an unknown autocast left unchecked.
 */
export function judgeSpells(families: string[], cast: string[]): { why: string[]; unsure: string[] } {
  const why: string[] = [];
  const unsure: string[] = [];
  for (const key of families) {
    const f = FAMILY.get(key);
    if (!f) continue;
    let hit: string | null = null;
    let unknown: string | null = null;
    for (const entry of cast) {
      const name = spellName(entry);
      const auto = /^autocast /i.test(entry.trim());
      if (name == null) {
        if (key === 'any') hit ??= 'autocast a spell';
        else unknown ??= entry.trim();
        continue;
      }
      if (f.match(name.toLowerCase())) {
        hit ??= `${auto ? 'autocast' : 'cast'} ${name}`;
      }
    }
    if (hit) why.push(key === 'any' ? `you ${hit}, and no spells are allowed` : `you ${hit}, and ${f.noun} aren't allowed`);
    else if (unknown) unsure.push(f.noun);
  }
  return { why, unsure };
}

/** The banned families as a short phrase ("no Shadow or Ice spells"), or ''. */
export function spellRulesWords(families: string[] | null | undefined): string {
  const fs = (families ?? []).map((k) => FAMILY.get(k)).filter((f): f is NonNullable<typeof f> => !!f);
  if (!fs.length) return '';
  if (fs.some((f) => f.key === 'any')) return 'no spells';
  const nouns = fs.map((f) => f.noun);
  return `no ${nouns.length === 1 ? nouns[0] : `${nouns.slice(0, -1).join(', ')} or ${nouns[nouns.length - 1]}`}`;
}
