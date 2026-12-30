// Sets for a Point Hunt, scored piece by piece: every piece pays when it lands, at what that piece takes
// to get, and the last one brings a bonus. One tile each (lib/combo "Score each piece"), so a team that
// gets three of the four Soulreaper pieces still has something to show for it.
//
// Server only in practice, like ./pool, which prices everything else.

import { analyzeEffort } from '@/lib/balanceEffort';
import { AWAKENED_BOSSES, contentId, JAD_CHALLENGES, SIGIL_CONTRACTS, skillPoints, type ContentLevel } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';
import { deriveTileIcon } from '@/lib/tileIcons';
import { coveredBy, itemId, MOONS, rowAsTile } from './pool';
import type { Mix, PoolTask, SetPiece } from './types';

interface DropSet {
  id: string;
  name: string;
  /** What finishing it gives you, said on the tile. */
  label: string;
  mix: Mix;
  level: ContentLevel;
  /** One piece each. A list is a piece any one of them will do for. */
  items: (string | { piece: string; any: string[] })[];
  /** More items whose tiles stay off a board with this set: "any Moons piece" beside the Blood moon set. */
  near?: string[];
  /** Every piece comes out of the same chest, so chasing one brings the others along: each costs less than it would alone. */
  together?: boolean;
}
const itemsOf = (piece: DropSet['items'][number]) => (typeof piece === 'string' ? [piece] : piece.any);

const SIGILS = ['Spectral sigil', 'Arcane sigil', 'Elysian sigil'];

const DROP_SETS: DropSet[] = [
  { id: 'soulreaper', name: 'Soulreaper axe', label: 'Soulreaper axe: all four pieces', mix: 'bosses', level: 3, items: ["Executioner's axe head", 'Eye of the duke', "Leviathan's lure", "Siren's staff"] },
  { id: 'vestiges', name: 'Desert Treasure II vestiges', label: 'All four Desert Treasure II vestiges', mix: 'bosses', level: 3, items: ['Ultor vestige', 'Magus vestige', 'Venator vestige', 'Bellator vestige'] },
  { id: 'noxious', name: 'Noxious halberd', label: 'Noxious halberd: all three pieces', mix: 'slayer', level: 3, items: ['Noxious point', 'Noxious blade', 'Noxious pommel'] },
  { id: 'brimstone', name: 'Brimstone ring', label: "Brimstone ring: Hydra's eye, fang and heart", mix: 'slayer', level: 3, items: ["Hydra's eye", "Hydra's fang", "Hydra's heart"] },
  { id: 'bludgeon', name: 'Abyssal bludgeon', label: 'Abyssal bludgeon: all three pieces', mix: 'slayer', level: 2, items: ['Bludgeon spine', 'Bludgeon claw', 'Bludgeon axon'] },
  { id: 'boots', name: 'Cerberus crystals', label: 'All three Cerberus boot crystals', mix: 'slayer', level: 2, items: ['Primordial crystal', 'Pegasian crystal', 'Eternal crystal'] },
  { id: 'voidwaker', name: 'Voidwaker', label: 'Voidwaker: all three pieces', mix: 'wild', level: 2, items: ['Voidwaker hilt', 'Voidwaker blade', 'Voidwaker gem'] },
  { id: 'odium', name: 'Odium ward', label: 'Odium ward: all three shards', mix: 'wild', level: 2, items: ['Odium shard 1', 'Odium shard 2', 'Odium shard 3'] },
  { id: 'malediction', name: 'Malediction ward', label: 'Malediction ward: all three shards', mix: 'wild', level: 2, items: ['Malediction shard 1', 'Malediction shard 2', 'Malediction shard 3'] },
  { id: 'godsword', name: 'Any godsword', label: 'Any godsword: all three shards and a hilt', mix: 'bosses', level: 2, items: ['Godsword shard 1', 'Godsword shard 2', 'Godsword shard 3', { piece: 'Any godsword hilt', any: ['Bandos hilt', 'Armadyl hilt', 'Saradomin hilt', 'Zamorak hilt', 'Ancient hilt'] }] },
  { id: 'hilts', name: 'God Wars hilts', label: 'All four God Wars hilts', mix: 'bosses', level: 3, items: ['Bandos hilt', 'Armadyl hilt', 'Saradomin hilt', 'Zamorak hilt'] },
  { id: 'dk-rings', name: 'Dagannoth King rings', label: 'All four Dagannoth King rings', mix: 'bosses', level: 2, items: ['Berserker ring', 'Archers ring', 'Seers ring', 'Warrior ring'] },
  { id: 'bandos', name: 'Bandos armour', label: 'Full Bandos: chestplate, tassets and boots', mix: 'bosses', level: 2, items: ['Bandos chestplate', 'Bandos tassets', 'Bandos boots'] },
  { id: 'armadyl', name: 'Armadyl armour', label: 'Full Armadyl: helmet, chestplate and chainskirt', mix: 'bosses', level: 3, items: ['Armadyl helmet', 'Armadyl chestplate', 'Armadyl chainskirt'] },
  { id: 'virtus', name: 'Virtus robes', label: 'Full Virtus: mask, top and bottom', mix: 'bosses', level: 3, items: ['Virtus mask', 'Virtus robe top', 'Virtus robe bottom'] },
  { id: 'inquisitor', name: "Inquisitor's armour", label: "Full Inquisitor's: helm, hauberk and plateskirt", mix: 'bosses', level: 3, items: ["Inquisitor's great helm", "Inquisitor's hauberk", "Inquisitor's plateskirt"] },
  { id: 'torva', name: 'Torva armour', label: 'Full Torva: helm, platebody and platelegs', mix: 'bosses', level: 3, items: ['Torva full helm (damaged)', 'Torva platebody (damaged)', 'Torva platelegs (damaged)'] },
  { id: 'oathplate', name: 'Oathplate armour', label: 'Full Oathplate: helm, chest and legs', mix: 'bosses', level: 4, items: ['Oathplate helm', 'Oathplate chest', 'Oathplate legs'] },
  { id: 'sunfire', name: 'Sunfire fanatic armour', label: 'Full Sunfire fanatic: helm, cuirass and chausses', mix: 'bosses', level: 5, items: ['Sunfire fanatic helm', 'Sunfire fanatic cuirass', 'Sunfire fanatic chausses'] },
  { id: 'justiciar', name: 'Justiciar armour', label: 'Full Justiciar: faceguard, chestguard and legguards', mix: 'raids', level: 3, items: ['Justiciar faceguard', 'Justiciar chestguard', 'Justiciar legguards'] },
  { id: 'ancestral', name: 'Ancestral robes', label: 'Full Ancestral: hat, top and bottom', mix: 'raids', level: 3, items: ['Ancestral hat', 'Ancestral robe top', 'Ancestral robe bottom'] },
  { id: 'masori', name: 'Masori armour', label: 'Full Masori: mask, body and chaps', mix: 'raids', level: 4, items: ['Masori mask', 'Masori body', 'Masori chaps'] },
  { id: 'twinflame', name: 'Twinflame staff', label: 'Twinflame staff: the fire and ice crowns', mix: 'bosses', level: 1, items: ['Fire element staff crown', 'Ice element staff crown'] },
  { id: 'tentacle', name: 'Abyssal tentacle', label: 'Abyssal tentacle: a whip and a kraken tentacle', mix: 'slayer', level: 1, items: ['Abyssal whip', 'Kraken tentacle'] },
  { id: 'guardian-boots', name: 'Guardian boots', label: 'Guardian boots: Bandos boots and a black tourmaline core', mix: 'bosses', level: 2, items: ['Bandos boots', 'Black tourmaline core'] },
  { id: 'toxic-staff', name: 'Toxic staff of the dead', label: 'Toxic staff of the dead: the staff and a magic fang', mix: 'bosses', level: 2, items: ['Staff of the dead', 'Magic fang'] },
  { id: 'zaryte', name: 'Zaryte crossbow', label: 'Zaryte crossbow: Armadyl crossbow and nihil horn', mix: 'bosses', level: 3, items: ['Armadyl crossbow', 'Nihil horn'] },
  { id: 'lance', name: 'Dragon hunter lance', label: "Dragon hunter lance: Zamorakian spear and hydra's claw", mix: 'bosses', level: 3, items: ['Zamorakian spear', "Hydra's claw"] },
  { id: 'nightmare-staff', name: 'Nightmare staff with an orb', label: 'Nightmare staff and any orb', mix: 'bosses', level: 3, items: ['Nightmare staff', { piece: 'Any Nightmare orb', any: ['Eldritch orb', 'Harmonised orb', 'Volatile orb'] }] },
  { id: 'spirit-shield', name: 'Spirit shield with a sigil', label: 'Spirit shield, holy elixir and any sigil', mix: 'bosses', level: 3, items: ['Spirit shield', 'Holy elixir', { piece: 'Any Corporeal Beast sigil', any: SIGILS }] },
  { id: 'elidinis', name: "Elidinis' ward (f)", label: "Elidinis' ward (f): the ward and an arcane sigil", mix: 'raids', level: 4, items: ["Elidinis' ward", 'Arcane sigil'], near: SIGILS },
  ...([['Blood', 'Dual macuahuitl'], ['Blue', 'Blue moon spear'], ['Eclipse', 'Eclipse atlatl']] as const).map(([moon, weapon]): DropSet => ({
    id: `${moon.toLowerCase()}-moon`, name: `${moon} moon set`, label: `Full ${moon} moon: helm, chestplate, tassets and ${weapon.replace(/^(Dual|Blue moon|Eclipse) /, '')}`, mix: 'bosses', level: 1,
    items: [`${moon} moon helm`, `${moon} moon chestplate`, `${moon} moon tassets`, weapon], near: MOONS, together: true,
  })),
  { id: 'keris', name: 'Keris jewels', label: 'All four keris partisan jewels', mix: 'raids', level: 3, items: ['Breach of the scarab', 'Eye of the corruptor', 'Jewel of the sun', 'Jewel of amascut'], together: true },
  { id: 'quartz', name: 'Ancient sceptre quartzes', label: 'All four Desert Treasure II quartzes', mix: 'bosses', level: 3, items: ['Blood quartz', 'Ice quartz', 'Shadow quartz', 'Smoke quartz'] },
];
/** Named so a test can fail when an item is renamed. */
export const SET_ITEMS = DROP_SETS.flatMap((s) => s.items.flatMap(itemsOf));

/** The same content as an all-or-nothing tile, or one of its fights alone: the set takes its place. */
const REPLACED: Record<string, string[]> = {
  hilts: ['idea:hilts'], godsword: ['idea:shards', 'idea:build-godsword'], 'dk-rings': ['idea:dk-rings'], odium: ['idea:ward-set'],
  ...Object.fromEntries(['twinflame', 'soulreaper', 'guardian-boots', 'tentacle', 'noxious', 'bludgeon', 'voidwaker'].map((id) => [id, [`idea:build-${id}`]])),
};

const short = (name: string) => name.replace(/ \(damaged\)$/, '');
const combo = (parts: TileCsvRow[], category: string): TileCsvRow => ({ tileType: 'combo', category, comboRule: { mode: 'all', pieces: true }, parts });

export function huntSets(pool: readonly PoolTask[], opts: { ratesOverride?: unknown; raidRatesOverride?: unknown } = {}): PoolTask[] {
  const out: PoolTask[] = [];
  const add = (s: { id: string; kind: 'drop' | 'feat'; name: string; label: string; mix: Mix; level: ContentLevel; category: string; icon: string | null; region: string }, pieces: SetPiece[], covers: string[], replaces: string[]) =>
    out.push({
      id: `set:${s.id}`, kind: s.kind, style: 'set', mix: s.mix, group: `set:${s.id}`, groupName: s.name, family: `set:${s.id}`, level: s.level, label: s.label, track: 'plugin', star: true,
      icon: s.icon, region: s.region, hours: total(pieces, 'hours'), strong: total(pieces, 'strong'), casual: total(pieces, 'casual'), pieces, covers, replaces,
      row: combo(pieces.map((p) => p.row), s.category),
    });

  // Priced a piece at a time: they are not the same grind.
  const rows = DROP_SETS.map((s) => s.items.map((piece): TileCsvRow => ({ label: typeof piece === 'string' ? short(piece) : piece.piece, tileType: 'drop', items: itemsOf(piece).map((name) => ({ name, id: itemId(name), count: 1 })), requiredAmount: 1 })));
  const tiles = rows.map((list, i) => list.map((row, k) => rowAsTile(row, (i + 1) * 100 + k)));
  const priced = new Map(analyzeEffort(tiles.flat(), { pointsMode: true, ...opts }).perTile.map((t) => [t.tileId, t.hours]));
  const idsOf = rows.map((list) => new Set(list.flatMap((r) => r.items!.map((it) => it.id))));
  DROP_SETS.forEach((s, i) => {
    const ids = idsOf[i];
    const pieces = rows[i].flatMap((row, k): SetPiece[] => {
      const h = priced.get(tiles[i][k].id)?.map((x) => x * (s.together ? shareOf(s.items.length) : 1));
      if (!h || !(h[0] > 0) || !Number.isFinite(h[0]) || row.items!.some((it) => it.id == null)) return [];
      const hours = Number.isFinite(h[1]) ? h[1] : h[0];
      return [{ label: row.label!, hours, strong: Math.min(h[0], hours), casual: Math.max(hours, Math.min(hours * 4, h[2] > 0 ? h[2] : hours)), level: s.level, row }];
    });
    if (pieces.length !== s.items.length) return;
    // Anything on the list that asks for one of these pieces and nothing else would pay twice.
    const covers = coveredBy(pool, null, new Set([...ids, ...(s.near ?? []).map(itemId)]));
    const near = pool.find((t) => covers.includes(t.id));
    // Two sets sharing a piece would pay for it twice as well: Bandos boots are half of the Guardian boots.
    // One Moons set is enough for a board too: the three are the same chest.
    const beside = new Set([...ids, ...(s.near ?? []).map(itemId)]);
    DROP_SETS.forEach((o, k) => { if (k !== i && [...idsOf[k]].some((id) => beside.has(id))) covers.push(`set:${o.id}`); });
    add({ id: s.id, kind: 'drop', name: s.name, label: s.label, mix: s.mix, level: s.level, category: `Sets, ${s.name}`, icon: deriveTileIcon(tiles[i][0]), region: near?.region ?? 'Anywhere' }, pieces, covers, REPLACED[s.id] ?? []);
  });

  // Fights done once each. The plugin counts the kill, so it doesn't matter who already has the kit.
  const fights = (id: string, name: string, label: string, names: readonly string[], replaces: string[]) => {
    const found = names.map((n) => pool.find((t) => t.id === `feat:${contentId(n)}`));
    if (!found.every((t) => t != null)) return;
    const pieces = found.map((t): SetPiece => ({ label: t.label, hours: t.hours, strong: t.strong, casual: t.casual, level: t.level, skill: t.skill, row: { ...t.row, label: t.label } }));
    add({ id, kind: 'feat', name, label, mix: 'bosses', level: 6, category: 'Bossing, Challenges', icon: found[found.length - 1].icon, region: found[0].region }, pieces, [], [...found.map((t) => t.id), ...replaces]);
  };
  fights('awakened', 'Awakened bosses', 'All four awakened bosses (blood torva)', AWAKENED_BOSSES, ['feat:awakened-set']);
  fights('jads', "TzHaar-Ket-Rak's Challenges", "All six of TzHaar-Ket-Rak's Challenges", JAD_CHALLENGES, []);

  const contract = pool.find((t) => t.id === 'feat:sigil');
  if (contract) {
    const skill = skillPoints(contract);
    const pieces = SIGIL_CONTRACTS.map((c): SetPiece => ({
      label: c.name, hours: contract.hours, strong: contract.strong, casual: contract.casual, level: 5, skill,
      row: { label: c.name, tileType: 'drop', items: [{ name: c.piece, id: c.itemId, count: 1 }], requiredAmount: 1 },
    }));
    add({ id: 'sigils', kind: 'feat', name: 'Oathplate contracts', label: 'All five oathplate contracts (radiant set)', mix: 'bosses', level: 5, category: 'Bossing, Yama', icon: contract.icon, region: contract.region }, pieces, [], ['feat:sigil', 'feat:sigil-set']);
  }
  return out;
}

/** The pool with these sets in it, in place of the same thing as one all-or-nothing tile. */
export function withSets(pool: readonly PoolTask[], sets: readonly PoolTask[]): PoolTask[] {
  // A fight on its own still makes a fine tile, so only the whole builds go; `covers` keeps the two apart.
  const same = new Set(sets.flatMap((s) => (s.replaces ?? []).filter((id) => id.startsWith('idea:') || id.endsWith('-set'))));
  return [
    ...pool.filter((t) => !same.has(t.id)),
    ...sets.map((s) => ({ ...s, covers: [...(s.covers ?? []), ...(s.replaces ?? []).filter((id) => !same.has(id))] })),
  ];
}

/** Families of the sets a tile already asks for in full (the tile and its parts), so none is dealt twice. */
export function setsOn(rows: readonly { trackedItemIds?: string | null; itemRequirements?: string | null }[], sets: readonly PoolTask[]): string[] {
  const ids = new Set(rows.flatMap((r) => [...(r.trackedItemIds?.match(/\d+/g) ?? []), ...[...(r.itemRequirements ?? '').matchAll(/"itemId":\s*(\d+)/g)].map((m) => m[1])]).map(Number));
  return sets.filter((s) => s.pieces!.every((p) => p.row.items?.some((i) => i.id != null && ids.has(i.id)))).map((s) => s.family);
}

/** All n equally likely pieces take 1 + 1/2 + ... + 1/n times as long as one of them, not n times. */
const shareOf = (n: number) => Array.from({ length: n }, (_, i) => 1 / (i + 1)).reduce((a, x) => a + x, 0) / n;
const total = (pieces: SetPiece[], key: 'hours' | 'strong' | 'casual') => pieces.reduce((a, p) => a + p[key], 0);
