// What a Wilderness death costs. You keep your 3 most valuable items unskulled, a 4th with Protect
// Item; the rest goes to the killer, and untradeables break or are lost. Facts from the OSRS Wiki
// (Items Kept on Death, (broken), (l)), our own wording. PURE.

/** What an unprotected piece may be worth, in gp: replaced from an average kill or two. */
export const CHEAP = 250_000;
/** Valuable pieces brought: the ones kept on death (the 4th needs Protect Item, so a learner goes without). */
export const KEPT = { learner: 3, experienced: 4, max: 4 } as const;

/** Lost for good past level 20 unless locked with a Trouver parchment. */
const LOST = /^(infernal (max )?cape|(blessed )?dizana's|(elite )?void (knight )?(top|robe|gloves|melee helm|mage helm|ranger helm)|fighter torso|((smoke|shadow|blood|ice) )?ancient sceptre)/i;
/** Break, and cost this much to repair. */
const REPAIR: [RegExp, number][] = [
  [/^(ghommal's )?avernic defender/i, 600_000],
  [/^dragon defender/i, 240_000],
  [/^(ava's|masori) assembler|^assembler max cape/i, 240_000],
  [/^fire (max )?cape/i, 150_000],
  [/^imbued (guthix|saradomin|zamorak|ancient) (max )?cape/i, 99_000],
  [/^rune defender/i, 35_000],
];
const LOCKED = /\(l\)/i;
const LOCKED_REPAIR = 500_000;

/** What losing it costs in gp; an untradeable the price list doesn't know, and that isn't lost, is 0. */
export function lossOf(name: string, price: number | null): number {
  if (LOCKED.test(name)) return LOCKED_REPAIR;
  if (LOST.test(name)) return Infinity;
  return REPAIR.find(([re]) => re.test(name))?.[1] ?? price ?? 0;
}

/** "1.2M", "340K" for a card line. */
export const gp = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(Math.round(n)));

/** Charged, upgraded and assembled pieces: the tradeable parts the killer gets. */
const PARTS: [RegExp, [string, number][]][] = [
  [/^(ursine|viggora's) chainmace/i, [['$1 chainmace (u)', 1]]],
  [/^(webweaver|craw's) bow/i, [['$1 bow (u)', 1]]],
  [/^(accursed|thammaron's) sceptre/i, [['$1 sceptre (u)', 1]]],
  [/^trident of the swamp/i, [['Uncharged toxic trident', 1]]],
  [/^toxic staff of the dead/i, [['Toxic staff (uncharged)', 1]]],
  [/^abyssal tentacle/i, [['Kraken tentacle', 1], ['Abyssal whip', 1]]],
  [/^crystal helm/i, [['Crystal armour seed', 1]]],
  [/^crystal legs/i, [['Crystal armour seed', 2]]],
  [/^crystal body/i, [['Crystal armour seed', 3]]],
  [/^crystal (bow|halberd|shield)/i, [['Crystal weapon seed', 1]]],
  [/^avernic treads.*(\(pr\)|\(max\))/i, [['Primordial boots', 1]]],
  [/^avernic treads.*(\(pe\)|\(max\))/i, [['Pegasian boots', 1]]],
  [/^avernic treads.*(\(et\)|\(max\))/i, [['Eternal boots', 1]]],
  [/^ferocious gloves/i, [['Hydra leather', 1]]],
  [/^neitiznot faceguard/i, [['Basilisk jaw', 1]]],
  [/^(purging staff|scorching bow|emberlight)/i, [['Tormented synapse', 1]]],
  [/^saradomin's blessed sword/i, [['Saradomin sword', 1]]],
];

/** An unpriced piece's worth: its parts', else the plain piece it was imbued or charged from. Null: nothing to sell. */
export function partsPrice(name: string, priceNamed: (name: string) => number | null): number | null {
  let total = 0;
  for (const [re, parts] of PARTS) {
    const m = re.exec(name);
    if (m) for (const [part, n] of parts) total += n * (priceNamed(part.replace('$1', m[1] ?? '')) ?? 0);
  }
  return total || priceNamed(name.replace(/\s*\([^)]*\)$/, ''));
}
