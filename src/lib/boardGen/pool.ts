// The task pool: everything the generator can put on a board, each with its real average hours
// (lib/balanceEffort), its content level (lib/contentLevels) and the tile row that tracks it.
//
// Server only in practice: it reads the drop tables. Pure all the same, so tests price it directly.

import bossCategories from '@/data/bossCategories.json';
import { analyzeEffort, quickestSourceFinder, type Floor } from '@/lib/balanceEffort';
import { clogItemLabels } from '@/lib/clogDataset';
import { BOSSES, SKILLS } from '@/lib/constants';
import { AWAKENED_BOSSES, BLOOD_TORVA_KIT_ID, contentId, contentLevel, JAD_CHALLENGES, SIGIL_CONTRACTS, skillPoints, type ContentLevel } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';
import { autoRegion, tileRegionName } from '@/lib/regionUnlocks';
import { deriveTileIcon, itemIconUrl } from '@/lib/tileIcons';
import type { Tile } from '@/lib/types';
import { PET_GROUPS } from '@/lib/petGroups';
import { RAID_KEY_MODES } from '@/lib/tileConditionsCheck';
import { parseConditions, RAID_PARTY_MAX, type TileConditions } from '@/lib/tileConditions';
import { IDEAS, type Idea } from './ideas';
import type { Mix, PoolTask, TaskStyle } from './types';

const BARROWS = [
  ...['hood', 'robetop', 'robeskirt', 'staff'].map((p) => `Ahrim's ${p}`), ...['helm', 'platebody', 'platelegs', 'greataxe'].map((p) => `Dharok's ${p}`),
  ...['helm', 'platebody', 'chainskirt', 'warspear'].map((p) => `Guthan's ${p}`), ...['coif', 'leathertop', 'leatherskirt', 'crossbow'].map((p) => `Karil's ${p}`),
  ...['helm', 'platebody', 'platelegs', 'hammers'].map((p) => `Torag's ${p}`), ...['helm', 'brassard', 'plateskirt', 'flail'].map((p) => `Verac's ${p}`),
];
export const MOONS = [
  ...['Blood', 'Blue', 'Eclipse'].flatMap((m) => ['helm', 'chestplate', 'tassets'].map((p) => `${m} moon ${p}`)), 'Dual macuahuitl', 'Blue moon spear', 'Eclipse atlatl',
];

/** Good squares for a bingo: [mix, title, items]. One of the items finishes the tile. */
const STAR_DROPS: [Mix, string, string[]][] = [
  ['bosses', 'Bandos hilt', ['Bandos hilt']],
  ['bosses', 'Bandos chestplate', ['Bandos chestplate']],
  ['bosses', 'Bandos tassets', ['Bandos tassets']],
  ['bosses', 'Bandos boots', ['Bandos boots']],
  ['bosses', 'Armadyl hilt', ['Armadyl hilt']],
  ['bosses', 'Any Armadyl armour piece', ['Armadyl helmet', 'Armadyl chestplate', 'Armadyl chainskirt']],
  ['bosses', 'Saradomin hilt', ['Saradomin hilt']],
  ['bosses', 'Armadyl crossbow', ['Armadyl crossbow']],
  ['bosses', 'Zamorakian spear', ['Zamorakian spear']],
  ['bosses', 'Staff of the dead', ['Staff of the dead']],
  ['bosses', 'Tanzanite fang', ['Tanzanite fang']],
  ['bosses', 'Magic fang', ['Magic fang']],
  ['bosses', 'Serpentine visage', ['Serpentine visage']],
  ['bosses', 'Skeletal visage', ['Skeletal visage']],
  ['slayer', 'Primordial crystal', ['Primordial crystal']],
  ['slayer', 'Pegasian crystal', ['Pegasian crystal']],
  ['slayer', 'Eternal crystal', ['Eternal crystal']],
  ['slayer', "Hydra's claw", ["Hydra's claw"]],
  ['slayer', 'Hydra leather', ['Hydra leather']],
  ['slayer', 'Any noxious halberd piece', ['Noxious point', 'Noxious blade', 'Noxious pommel']],
  ['slayer', 'Araxyte fang', ['Araxyte fang']],
  ['bosses', 'Ultor vestige', ['Ultor vestige']],
  ['bosses', 'Venator shard', ['Venator shard']],
  ['bosses', 'Ancient icon', ['Ancient icon']],
  ['bosses', 'Any Corporeal Beast sigil', ['Spectral sigil', 'Arcane sigil', 'Elysian sigil']],
  ['bosses', 'Any Nightmare staff orb', ['Eldritch orb', 'Harmonised orb', 'Volatile orb']],
  ['bosses', "Any Inquisitor's piece", ["Inquisitor's great helm", "Inquisitor's hauberk", "Inquisitor's plateskirt", "Inquisitor's mace"]],
  ['slayer', 'Any Abyssal bludgeon piece', ['Bludgeon spine', 'Bludgeon claw', 'Bludgeon axon']],
  ['bosses', 'Berserker ring', ['Berserker ring']],
  ['bosses', 'Archers ring', ['Archers ring']],
  ['bosses', 'Dragon axe', ['Dragon axe']],
  ['bosses', 'Enhanced crystal weapon seed', ['Enhanced crystal weapon seed']],
  ['bosses', 'Crystal armour seed', ['Crystal armour seed']],
  ['slayer', 'Any guardians granite piece', ['Granite gloves', 'Granite ring', 'Granite hammer']],
  ['slayer', 'Abyssal whip', ['Abyssal whip']],
  ['slayer', 'Zenyte shard', ['Zenyte shard']],
  ['slayer', 'Occult necklace', ['Occult necklace']],
  ['slayer', 'Kraken tentacle', ['Kraken tentacle']],
  ['slayer', 'Black mask', ['Black mask (10)']],
  ['slayer', 'Dragon boots', ['Dragon boots']],
  ['slayer', 'Granite maul', ['Granite maul']],
  ['slayer', 'Dragon warhammer', ['Dragon warhammer']],
  ['slayer', 'Imbued heart or eternal gem', ['Imbued heart', 'Eternal gem']],
  ['slayer', 'Basilisk jaw', ['Basilisk jaw']],
  ['raids', 'Twisted bow', ['Twisted bow']],
  ['raids', 'Dexterous or arcane prayer scroll', ['Dexterous prayer scroll', 'Arcane prayer scroll']],
  ['raids', 'Dragon claws', ['Dragon claws']],
  ['raids', 'Twisted buckler or dragon hunter crossbow', ['Twisted buckler', 'Dragon hunter crossbow']],
  ['raids', 'Any Ancestral piece', ['Ancestral hat', 'Ancestral robe top', 'Ancestral robe bottom']],
  ['raids', 'Scythe of vitur', ['Scythe of vitur (uncharged)']],
  ['raids', 'Avernic defender hilt', ['Avernic defender hilt']],
  ['raids', 'Any Justiciar piece', ['Justiciar faceguard', 'Justiciar chestguard', 'Justiciar legguards']],
  ['raids', "Tumeken's shadow", ["Tumeken's shadow (uncharged)"]],
  ['raids', 'Thread of Elidinis', ['Thread of elidinis']],
  ['raids', "Osmumten's fang", ["Osmumten's fang"]],
  ['raids', 'Lightbearer', ['Lightbearer']],
  ['raids', 'Any Masori piece', ['Masori mask', 'Masori body', 'Masori chaps']],
  ['wild', 'Fedora', ['Fedora']],
  ['wild', 'Dragon 2h sword', ['Dragon 2h sword']],
  ['wild', 'KBD heads', ['Kbd heads']],
  ['bosses', 'Any Barrows piece', BARROWS],
  ['bosses', 'Any Moons of Peril piece', MOONS],
];

/** Named so a test can fail when an item is renamed. */
export const STAR_DROP_ITEMS = STAR_DROPS.flatMap(([, , names]) => names);

const CLUES: [key: string, tier: string][] = [
  ['cluesBeginner', 'beginner'], ['cluesEasy', 'easy'], ['cluesMedium', 'medium'], ['cluesHard', 'hard'], ['cluesElite', 'elite'], ['cluesMaster', 'master'],
];

/** Done once, not farmed: a second one is not a new square. */
const ONCE: Record<string, string> = {
  tzTokJad: 'Fire cape: beat TzTok-Jad',
  tzKalZuk: 'Infernal cape: beat TzKal-Zuk',
  solHeredit: "Dizana's quiver: beat Sol Heredit",
};

const RUNS = new Set(['chambersOfXeric', 'chambersOfXericChallengeMode', 'theatreOfBlood', 'theatreOfBloodHardMode', 'tombsOfAmascut', 'tombsOfAmascutExpertMode', 'gauntlet', 'corruptedGauntlet', 'wintertodt', 'tempoross', 'doomOfMokhaiotl', 'fracturedArchive']);
const CHESTS: Record<string, string> = { barrows: 'Barrows', lunarChests: 'Moons of Peril' };
/** Hiscores labels short enough to need spelling out on a tile. */
const LONG_NAMES: Record<string, string> = {
  chambersOfXericChallengeMode: 'Chambers of Xeric: Challenge Mode',
  theatreOfBloodHardMode: 'Theatre of Blood: Hard Mode',
  tombsOfAmascutExpertMode: 'Tombs of Amascut: Expert Mode',
  thermonuclearSmokeDevil: 'Thermonuclear Smoke Devil',
};

/**
 * Bosses you can't simply go and kill again: a day's growth, a master clue, a rare key or totem each.
 * Anvil times the fight and not the wait, so the generator would call twenty of them an evening.
 */
export const GATED_BOSSES = new Set(['hespori', 'mimic', 'skotizo', 'obor', 'bryophyta']);

/** Reward chests as the drop tables name them, to the content they belong to. */
const CHEST_OF: [RegExp, string][] = [
  [/^chest \(barrows\)/i, 'barrows'], [/^lunar chest/i, 'lunarChests'], [/^reward chest \(the gauntlet\)/i, 'corruptedGauntlet'],
  [/^rewards chest \(fortis colosseum\)/i, 'solHeredit'], [/^reward cart/i, 'wintertodt'], [/^reward pool/i, 'tempoross'], [/^unsired/i, 'abyssalSire'],
  [/^(branda the fire queen|eldric the ice king)/i, 'royalTitans'],
];
/** Log slots nobody would call an achievement. */
const DULL = /teleport|page$|shards$|splinters|^dossier$|^catalytic talisman$/i;
/** Uniques everyone gets in the first few kills, or one slot of a set that has a tile of its own. */
const COMMON = /^frozen cache$| tablet$| quartz$|^awakener's orb$|^chromium ingot$|^barrel of |lockbox$|waystone$|^holy elixir$|^virtus |^(breach|eye|jewel) of the (scarab|corruptor|sun)$|^jewel of amascut$|^abyssal pearls$|^adamant boots$|^mystic robe top|^giant egg sac|^pristine spider silk$/i;

const CATEGORY = new Map(bossCategories.categories.flatMap((c) => c.bosses.map((b): [string, string] => [b, c.key])));
const SLAYER_BOSSES = new Set(['araxxor', 'shellbaneGryphon']);
const FLOOR_LEVEL: Record<Floor, ContentLevel> = { anyone: 1, mid: 2, high: 3, elite: 4 };

/** Trained by fighting, so not what a skilling board is about. */
const COMBAT = new Set<string>(['slayer', 'attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic']);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function bossMix(key: string): Mix {
  const c = CATEGORY.get(key);
  if (c === 'raids' || key === 'fracturedArchive') return 'raids';
  if (c === 'skilling') return 'skilling';
  if (c === 'wilderness') return 'wild';
  return c === 'slayer' || SLAYER_BOSSES.has(key) ? 'slayer' : 'bosses';
}

/** A tile row as the estimator, the icon and the region reader see a stored tile. */
export function rowAsTile(row: TileCsvRow, id: number, resolve: (name: string) => number | undefined = () => undefined): Tile {
  const items = (row.items ?? []).map((it) => ({ ...it, id: it.id ?? resolve(it.name) })).filter((it): it is typeof it & { id: number } => it.id != null);
  const pool = row.requiredAmount != null;
  return {
    id,
    points: 1,
    position: id,
    label: row.label ?? '',
    tileType: row.tileType ?? 'standard',
    trackedStat: row.trackedStat ?? null,
    statType: row.statType ?? null,
    statGoal: row.statGoal ?? null,
    statBasis: row.statBasis ?? null,
    requiredAmount: row.requiredAmount ?? null,
    trackedItemIds: items.length && pool ? JSON.stringify(items.map((i) => i.id)) : null,
    itemRequirements: items.length && !pool ? JSON.stringify(items.map((i) => ({ itemId: i.id, requiredAmount: i.count, group: i.group ?? null, groupRequire: i.groupRequire ?? null }))) : null,
    groupMode: row.groupMode === 'all' ? 'all' : null,
    countMode: row.countMode ?? null,
    targetNpcs: row.targetNpcs?.length ? JSON.stringify(row.targetNpcs) : null,
    timedActivity: row.timedActivity ?? null,
    timeThresholdSeconds: row.timeThresholdSeconds ?? null,
    conditions: row.conditions ? JSON.stringify(row.conditions) : null,
    effortConfig: row.effortConfig ? JSON.stringify(row.effortConfig) : null,
    optional: false,
    mission: false,
  } as unknown as Tile;
}

/** The name as it reads after a number: "25 Hueycoatl kills", not "25 The Hueycoatl kills". */
function bossName(key: string): string {
  return CHESTS[key] ?? LONG_NAMES[key] ?? (BOSSES.find((b) => b.key === key)?.label ?? key).replace(/^The /, '');
}

type Draft = Omit<PoolTask, 'hours' | 'strong' | 'casual' | 'style' | 'icon' | 'region' | 'level' | 'star'> & { per: number; level: ContentLevel | null; star?: boolean; /** Leave it out unless its source has a real kill time. */ timedOnly?: boolean };

function drafts(sourceOf: ReturnType<typeof quickestSourceFinder>): Draft[] {
  const out: Draft[] = [];

  for (const b of BOSSES) {
    if (GATED_BOSSES.has(b.key)) continue;
    const mix = bossMix(b.key);
    const group = contentId(b.key);
    const name = bossName(b.key);
    const stat = { tileType: 'standard', trackedStat: b.key, statType: 'boss' };
    const base = { group, groupName: name, family: group, mix, level: contentLevel(b.key), track: 'hiscores' as const, per: 1 };
    const tags = `${mix === 'raids' ? 'Raids' : mix === 'skilling' ? 'Skilling' : 'Bossing'}, ${name}`;
    if (ONCE[b.key]) {
      out.push({ ...base, id: `kc:${b.key}`, kind: 'feat', label: ONCE[b.key], row: { ...stat, statGoal: 1, category: tags } });
      continue;
    }
    const noun = b.key === 'doomOfMokhaiotl' ? 'delve' : CHESTS[b.key] ? 'chest' : RUNS.has(b.key) ? 'clear' : 'kill';
    // Doom's kill count is delves, not runs: one for delve 8 and one for every delve past it.
    const deep = b.key === 'doomOfMokhaiotl' ? ' (level 8 or deeper)' : '';
    out.push({ ...base, id: `kc:${b.key}`, kind: 'count', label: `${name} ${noun}s${deep}`, labelOne: `${name} ${noun}${deep}`, row: { ...stat, category: tags } });
  }

  for (const s of SKILLS) {
    if (s === 'overall') continue;
    out.push({
      id: `xp:${s}`, kind: 'xp', mix: COMBAT.has(s) ? 'slayer' : 'skilling', group: `skill:${s}`, groupName: cap(s), family: `skill:${s}`, ...(COMBAT.has(s) && s !== 'slayer' ? { combatXp: true } : {}),
      level: 1, label: cap(s), track: 'hiscores', per: 1000, row: { tileType: 'standard', trackedStat: s, statType: 'skill', category: `Skilling, ${cap(s)}` },
    });
  }

  for (const [key, tier] of CLUES) {
    out.push({
      id: `kc:${key}`, kind: 'count', mix: 'clues', group: contentId(key), groupName: `${cap(tier)} clues`, family: contentId(key), level: contentLevel(key),
      label: `${tier} clues`, labelOne: `${tier} clue`, track: 'hiscores', per: 1, row: { tileType: 'standard', trackedStat: key, statType: 'boss', category: 'Clues' },
    });
  }

  const once = (name: string, label: string, family: string): Draft => ({
    id: `feat:${contentId(name)}`, kind: 'feat', mix: 'bosses', group: contentId(name), groupName: name, family, level: contentLevel(name), label, track: 'plugin', per: 1,
    row: { tileType: 'kill', targetNpcs: [name], requiredAmount: 1, category: 'Bossing, Challenges' },
  });
  for (const name of JAD_CHALLENGES) out.push(once(name, name, 'jad challenge'));
  for (const name of AWAKENED_BOSSES) out.push(once(name, `Awakened ${name.replace(' (awakened)', '')}`, 'awakened'));

  // The blood torva kit. A replacement kit drops from the first awakened kill of any one boss, so the
  // item alone proves nothing: ask for one kill of each.
  out.push({
    id: 'feat:awakened-set', kind: 'feat', mix: 'bosses', group: 'awakened-set', groupName: 'Awakened bosses', family: 'awakened', level: 6,
    label: 'All four awakened bosses (blood torva)', track: 'plugin', per: 1,
    row: {
      tileType: 'combo', category: 'Bossing, Challenges', comboRule: { mode: 'all', list: 'kills' },
      parts: AWAKENED_BOSSES.map((name) => ({ label: `1 ${name}`, tileType: 'kill', targetNpcs: [name], requiredAmount: 1 })),
    },
  });

  const sigils = SIGIL_CONTRACTS.map((c) => ({ name: c.piece, id: c.itemId, count: 1 }));
  const sigil = { kind: 'feat' as const, mix: 'bosses' as const, family: 'sigil', group: 'sigil', groupName: 'Oathplate contracts', level: 5 as const, track: 'plugin' as const, per: 1 };
  out.push({ ...sigil, id: 'feat:sigil', label: 'Finish one oathplate contract', row: { tileType: 'drop', items: sigils, requiredAmount: 1, category: 'Bossing, Yama' } });
  out.push({ ...sigil, id: 'feat:sigil-set', group: 'sigil-set', groupName: 'Radiant oathplate', label: 'All five oathplate contracts (radiant set)', row: { tileType: 'drop', items: sigils, category: 'Bossing, Yama' } });

  // Drops: the picked ones, then every other collection log item with a real source and time.
  const labels = clogItemLabels();
  const idOf = new Map([...labels].map(([id, name]): [string, number] => [name.toLowerCase(), id]));
  const taken = new Set<number>([BLOOD_TORVA_KIT_ID, 6570, 21295, 28947, ...sigils.map((s) => s.id)]);
  const drop = (mix: Mix | null, label: string, ids: number[], star: boolean) => {
    const src = sourceOf(ids[0]);
    if (!src) return;
    // Clue uniques run to a hundred hours of caskets each. The clue tiles cover them.
    if (/^reward casket/i.test(src.name)) return;
    const key = src.bossKey ?? CHEST_OF.find(([re]) => re.test(src.name))?.[1] ?? contentId(src.name);
    if (GATED_BOSSES.has(key)) return;
    const boss = BOSSES.some((b) => b.key === key);
    const rifts = /^rewards guardian/i.test(src.name);
    const from = boss ? bossName(key) : rifts ? 'Guardians of the Rift' : src.name.replace(/#.*$/, '');
    const group = boss ? key : `from:${from.toLowerCase()}`;
    out.push({
      id: `drop:${ids.join('-')}`, kind: 'drop', mix: mix ?? (boss ? bossMix(key) : rifts ? 'skilling' : 'slayer'),
      group, groupName: from, family: group, level: contentLevel(rifts ? 'riftsClosed' : key),
      label, track: 'plugin', per: 1, star, timedOnly: !star,
      row: { tileType: 'drop', items: ids.map((id) => ({ name: labels.get(id) ?? '', id, count: 1 })), requiredAmount: 1, category: `Drops, ${from}` },
    });
  };
  for (const [mix, label, names] of STAR_DROPS) {
    const ids = names.map((n) => idOf.get(n.toLowerCase())).filter((id): id is number => id != null);
    if (!ids.length) continue;
    ids.forEach((id) => taken.add(id));
    drop(mix, label, ids, true);
  }
  for (const [id, name] of labels) {
    if (taken.has(id) || DULL.test(name) || COMMON.test(name) || !sourceOf(id)?.curated) continue;
    drop(null, name.replace(/ \((?:damaged|full|empty|tarnished|uncharged)\)$/, ''), [id], false);
  }
  return out;
}

const BOSS_KEYS = new Set<string>(BOSSES.map((b) => b.key));
const GENERIC = /generic/;
const PET_IDS = new Set(PET_GROUPS.flatMap((g) => g.items.map((i) => i.id)));

function styleOf(d: Pick<PoolTask, 'kind' | 'mix' | 'row'>): TaskStyle {
  if (d.kind === 'xp') return 'xp';
  if (d.kind === 'count') return d.mix === 'clues' ? 'clues' : 'kills';
  if (d.kind === 'drop') return (d.row.items ?? []).every((i) => i.id != null && PET_IDS.has(i.id)) ? 'pet' : 'drop';
  return 'feat';
}

const ITEM_IDS = new Map([...clogItemLabels()].map(([id, name]): [string, number] => [name.toLowerCase(), id]));
export const itemId = (name: string) => ITEM_IDS.get(name.trim().toLowerCase());

/**
 * Hours in a casual clan. The slow player's own time, but never less than the average one's, and at most
 * four times it: past that the estimate is saying they can't, and the length already keeps it off a board.
 */
const casualTime = (average: number, slow: number | undefined) => Math.max(average, Math.min(average * 4, slow != null && slow > 0 ? slow : Infinity));
/** The same for a tile that tells its own time: a feat costs them more tries than a plain grind does. */
const CASUAL_FACTOR = { feat: 2, grind: 1.6 };

const middle = (list: number[]) => [...list].sort((a, b) => a - b)[(list.length - 1) >> 1];

/** The ideas (./ideas) as pool tasks, priced like the rest. `base` is what they can be "like". */
function ideaTasks(base: readonly PoolTask[], sourceOf: ReturnType<typeof quickestSourceFinder>, opts: { ratesOverride?: unknown; raidRatesOverride?: unknown }): PoolTask[] {
  const byId = new Map(base.map((t) => [t.id, t]));
  // Items go into the row by id: a name the importer has to look up can fail, an id can't.
  const rowOfIdea = (d: Idea): TileCsvRow => (d.row.items ? { ...d.row, items: d.row.items.map((i) => ({ ...i, id: i.id ?? itemId(i.name) })) } : d.row);
  const rows = IDEAS.map(rowOfIdea);
  const at = (d: Idea) => (d.amountIn ? 100 : 1);
  const tiles = IDEAS.map((d, i) => rowAsTile({ ...rows[i], label: d.label, ...(d.amountIn === 'stat' ? { statGoal: 100 } : d.amountIn === 'required' ? { requiredAmount: 100 } : {}) }, i + 1));
  // Only the ones without a time of their own: the big sets take the estimator half a minute.
  const price = (list: Tile[]) => new Map(analyzeEffort(list, { pointsMode: true, ...opts }).perTile.map((t) => [t.tileId, t.hours]));
  const priced = price(tiles.filter((_, i) => !IDEAS[i].hours && !IDEAS[i].like));
  // "Any vestige", "any boss pet": the estimator goes to the quickest source there is, as if a whole team
  // would camp Chaos Elemental. People hunt their own favourite, so these cost what the middle one does.
  const bySource = new Map<number, Tile[]>();
  IDEAS.forEach((d, i) => {
    const items = rows[i].items ?? [];
    if (d.hours || d.like || rows[i].requiredAmount == null || items.length < 2) return;
    const groups = new Map<string, typeof items>();
    for (const it of items) {
      const src = it.id == null ? null : sourceOf(it.id);
      if (src && !GATED_BOSSES.has(src.bossKey ?? contentId(src.name))) groups.set(src.name, [...(groups.get(src.name) ?? []), it]);
    }
    if (groups.size > 1) bySource.set(i, [...groups.values()].map((list, g) => rowAsTile({ ...rows[i], label: d.label, items: list }, (i + 1) * 1000 + g)));
  });
  const parts = price([...bySource.values()].flat());
  const out: PoolTask[] = [];
  IDEAS.forEach((d, i) => {
    let hours: [number, number] | null = null;
    let slow: number | undefined;
    const sources = (bySource.get(i) ?? []).flatMap((t) => { const h = parts.get(t.id); return h && h.every(Number.isFinite) ? [h] : []; });
    if (d.hours) hours = [...d.hours];
    else if (sources.length) {
      hours = [middle(sources.map((h) => h[0])), middle(sources.map((h) => h[1]))];
      slow = middle(sources.map((h) => h[2]));
    }
    else if (d.like) {
      const kin = d.like.ids.map((id) => byId.get(id));
      if (kin.every((t) => t != null)) hours = [kin.reduce((a, t) => a + t.strong, 0) * d.like.strong, kin.reduce((a, t) => a + t.hours, 0) * d.like.average];
      if (kin.every((t) => t != null) && d.like.strong === d.like.average) slow = kin.reduce((a, t) => a + t.casual, 0) * d.like.average;
    } else {
      const e = priced.get(i + 1);
      if (e && Number.isFinite(e[0])) hours = [e[0] / at(d), (Number.isFinite(e[1]) ? e[1] : e[0]) / at(d)];
      if (e) slow = e[2] / at(d);
    }
    if (!hours || !(hours[0] > 0) || rows[i].items?.some((it) => it.id == null)) return;
    const [strong, average] = hours;
    const told = !!(d.hours || d.like || sources.length);
    const factor = CASUAL_FACTOR[['clean', 'speed', 'feat'].includes(d.style) ? 'feat' : 'grind'];
    const picture = d.row.parts ? rowAsTile(d.row.parts[0], i + 1) : tiles[i];
    out.push({
      id: `idea:${d.id}`, kind: d.amountIn ? 'count' : d.row.items ? 'drop' : 'feat', mix: d.mix, ...(d.also ? { also: d.also } : {}), style: d.style, group: d.family.startsWith('from:') ? d.family : `idea:${d.id}`, groupName: d.name, family: d.family,
      level: d.level, skill: skillPoints({ id: `idea:${d.id}`, kind: d.amountIn ? 'count' : d.row.items ? 'drop' : 'feat', style: d.style, level: d.level }), hours: average, strong: Math.min(strong, average), casual: casualTime(average, slow ?? average * factor), icon: d.iconItem ? itemIconUrl(d.iconItem) : (deriveTileIcon(picture) ?? byId.get(d.like?.ids[0] ?? '')?.icon ?? null), region: tileRegionName(autoRegion({ ...picture, label: `${d.label} ${d.name}` }).region),
      label: d.label, track: d.amountIn === 'stat' || d.amountIn === 'parts' ? 'hiscores' : 'plugin', star: !d.hidden && !d.again, ...(d.again ? { again: true } : {}),
      ...(d.labelOne ? { labelOne: d.labelOne } : {}), ...(d.amountIn ? { amountIn: d.amountIn } : {}), ...(d.pvp ? { pvp: true } : {}), ...(d.crew ? { crew: d.crew } : {}), ...(d.oneOf ? { oneOf: d.oneOf } : {}),
      row: { ...rows[i], category: d.name, ...(told ? { effortConfig: { expectedHours: Math.max(0.1, Math.round(average * 10) / 10) } } : {}) },
    });
  });
  return out;
}

/** The drop tiles that ask for some of these items and nothing else: beside `self` they would pay twice. */
export const coveredBy = (pool: readonly PoolTask[], self: { id: string } | null, ids: ReadonlySet<number | null | undefined>): string[] =>
  pool.filter((t) => t.kind === 'drop' && t.id !== self?.id && t.row.items?.length && t.row.items.every((it) => ids.has(it.id))).map((t) => t.id);

/**
 * Nex is done in masses, and everybody there gets the kill: 40 seconds or so each, and the wait for the
 * next one. Hours a kill for a sweaty, an ordinary and a casual clan, over the small-team rate.
 */
const NEX_KEY = 'nex';
const NEX_MASS = { strong: 1 / 60, hours: 1 / 40, casual: 1 / 28 };
/** The most of one event team in a mass, as a big Chambers. */
const NEX_PARTY = 30;

/** An event team's biggest Chambers. The raid itself takes 100. */
const COX_PARTY = 30;
const PARTY_OF: Record<string, number> = {
  chambersOfXeric: COX_PARTY, chambersOfXericChallengeMode: COX_PARTY, [NEX_KEY]: NEX_PARTY, theatreOfBlood: RAID_PARTY_MAX.tob, theatreOfBloodHardMode: RAID_PARTY_MAX.tob,
  tombsOfAmascut: RAID_PARTY_MAX.toa, tombsOfAmascutExpertMode: RAID_PARTY_MAX.toa, fracturedArchive: RAID_PARTY_MAX.tfa,
};
/** The most players whose clears one run of this raid tile counts: the smallest of the raids it takes. */
function partyOf(row: TileCsvRow): number | null {
  const keys = [row.trackedStat, ...(row.parts ?? []).map((p) => p.trackedStat)].flatMap((k) => k?.split(',') ?? []);
  const c = row.conditions as TileConditions | null | undefined;
  if (c?.shared === 'together') return null;
  const sizes = [...keys.map((k) => PARTY_OF[k]), ...(c?.raids ?? []).map((r) => (r.party?.op === 'eq' ? r.party.n : r.raid === 'cox' ? COX_PARTY : RAID_PARTY_MAX[r.raid]))].filter((n) => n > 0);
  return sizes.length ? Math.min(...sizes) : null;
}

/** The shortest and longest drop worth being a tile, in average hours. A picked one may be a megarare. */
const DROP_HOURS = { min: 0.4, max: 150, starMax: 1500 };

export function buildPool(opts: { ratesOverride?: unknown; raidRatesOverride?: unknown } = {}): PoolTask[] {
  const sourceOf = quickestSourceFinder(opts.ratesOverride, opts.raidRatesOverride);
  const list = drafts(sourceOf);
  // Priced at a round amount and divided back down, one estimator call for the lot.
  const at = (d: Draft) => (d.kind === 'count' ? 100 : d.kind === 'xp' ? 1000 : 1);
  const tiles = list.map((d, i) => {
    const row = d.id === 'feat:awakened-set' ? { tileType: 'drop', items: [{ name: '', id: BLOOD_TORVA_KIT_ID, count: 1 }], requiredAmount: 1 } : d.row;
    return rowAsTile({ ...row, label: d.label, ...(d.kind === 'count' || d.kind === 'xp' ? { statGoal: at(d) * d.per } : {}) }, i + 1);
  });
  const priced = analyzeEffort(tiles, { pointsMode: true, ratesOverride: opts.ratesOverride, raidRatesOverride: opts.raidRatesOverride });
  const byId = new Map(priced.perTile.map((t) => [t.tileId, t]));

  const out: PoolTask[] = [];
  list.forEach((d, i) => {
    const e = byId.get(i + 1);
    // Where the average player can't finish it at all, the strong player's time is the only real one.
    const whole = e?.hours && (Number.isFinite(e.hours[1]) ? e.hours[1] : e.hours[0]);
    if (!e || !whole || !Number.isFinite(whole)) return;
    if (GENERIC.test(e.note ?? '') && (d.kind !== 'drop' || d.timedOnly)) return;
    if (d.kind === 'drop' && (whole < DROP_HOURS.min || whole > (d.star ? DROP_HOURS.starMax : DROP_HOURS.max))) return;
    const { per, timedOnly, star, ...task } = d;
    void per;
    void timedOnly;
    const tile = tiles[i];
    const hours = whole / at(d);
    const fast = e.hours![0];
    out.push({
      ...task,
      ...(d.mix === 'slayer' && BOSS_KEYS.has(d.group) ? { also: 'bosses' as const } : {}),
      style: styleOf(d),
      strong: Number.isFinite(fast) && fast > 0 ? Math.min(hours, fast / at(d)) : hours,
      star: star ?? true,
      casual: casualTime(hours, e.hours![2] / at(d)),
      level: d.level ?? FLOOR_LEVEL[e.floor],
      hours,
      skill: skillPoints({ id: d.id, kind: d.kind, style: styleOf(d), level: d.level ?? FLOOR_LEVEL[e.floor] }),
      icon: deriveTileIcon(tile),
      region: tileRegionName(autoRegion({ ...tile, label: `${d.label} ${d.groupName}` }).region),
      row: d.id === 'feat:awakened-set' ? { ...d.row, effortConfig: { expectedHours: Math.round(hours * 10) / 10 } } : d.row,
    });
  });
  const nex = out.find((t) => t.id === `kc:${NEX_KEY}`);
  if (nex) Object.assign(nex, NEX_MASS);
  const all = [...out, ...ideaTasks(out, sourceOf, opts)];
  // A build keeps every tile that asks for nothing but its pieces off the same board.
  const builds = new Set(IDEAS.filter((d) => d.build).map((d) => `idea:${d.id}`));
  return all.map((x) => {
    const party = (x.mix === 'raids' || x.id === `kc:${NEX_KEY}`) && x.kind === 'count' ? partyOf(x.row) : null;
    const t = party ? { ...x, party } : x;
    return builds.has(t.id) ? { ...t, covers: coveredBy(all, t, new Set(t.row.items!.map((i) => i.id))) } : t;
  });
}

/** What a tile tracks beyond items and hiscores: the raids it names, or "any elite diary". */
const signature = (t: { tileType?: string | null; targets: string[] }) => `${t.tileType}|${[...t.targets].map((x) => x.toLowerCase()).sort().join('|')}`;
/** Kinds where the target names a whole tile, not a boss. */
const SIGNED = new Set(['diary', 'ca', 'pvp', 'clog', 'lms', 'lap', 'value', 'valuetotal']);

/** The pool families a tile already on the board covers, so the generator never asks for it twice. */
export function familiesOf(tile: Pick<Tile, 'trackedStat' | 'targetNpcs' | 'timedActivity' | 'trackedItemIds' | 'itemRequirements'> & Partial<Pick<Tile, 'tileType' | 'conditions'>>, pool: readonly PoolTask[]): string[] {
  const list = (raw: string | null | undefined): unknown[] => {
    try {
      const v = JSON.parse(raw || '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  const ids = new Set<number>([...list(tile.trackedItemIds).map(Number), ...list(tile.itemRequirements).map((r) => Number((r as { itemId?: number })?.itemId))]);
  const names = new Set<string>([
    ...(tile.trackedStat ?? '').split(',').filter(Boolean),
    ...list(tile.targetNpcs).map(String),
    ...(tile.timedActivity ? [tile.timedActivity] : []),
  ].map((n) => contentId(n.trim())));
  const raids = parseConditions(tile.conditions)?.raids ?? [];
  for (const [name, r] of RAID_KEY_MODES) if (raids.some((p) => p.raid === r.raid && (p.modes ? p.modes.includes(r.mode) : r.mode === 'normal' || (p.toa?.min ?? 0) >= 300 && r.mode === 'expert'))) names.add(contentId(name));
  const type = tile.tileType ?? '';
  const signed = SIGNED.has(type) ? signature({ tileType: type, targets: list(tile.targetNpcs).map(String) }) : null;
  const out = new Set<string>();
  for (const t of pool) {
    if (signed && t.row.tileType === type && signature({ tileType: type, targets: t.row.targetNpcs ?? [] }) === signed) out.add(t.family);
    if (names.has(t.group) || names.has(t.group.replace(/^skill:/, '')) || (t.row.items ?? []).some((i) => i.id != null && ids.has(i.id))) out.add(t.family);
  }
  return [...out];
}

/** A clan's library tasks as pool tasks. Those Anvil can't time are counted, not dealt. */
export function ownTasks(
  tasks: readonly { id: number; label: string; points: number; category: string | null; config: TileCsvRow }[],
  pool: readonly PoolTask[],
  opts: { ratesOverride?: unknown; raidRatesOverride?: unknown } = {},
): { tasks: PoolTask[]; withoutTime: number } {
  const ids = new Map([...clogItemLabels()].map(([id, name]): [string, number] => [name.toLowerCase(), id]));
  const rows = tasks.map((t): TileCsvRow => ({ ...t.config, label: t.label, points: t.points, category: t.category }));
  const tiles = rows.map((r, i) => rowAsTile(r, i + 1, (name) => ids.get(name.trim().toLowerCase())));
  const report = analyzeEffort(tiles, { pointsMode: true, ratesOverride: opts.ratesOverride, raidRatesOverride: opts.raidRatesOverride });
  const byId = new Map(report.perTile.map((t) => [t.tileId, t]));
  const out: PoolTask[] = [];
  tasks.forEach((t, i) => {
    const e = byId.get(i + 1);
    const hours = e?.hours?.[1];
    if (!e || !hours || !Number.isFinite(hours) || GENERIC.test(e.note ?? '')) return;
    const covers = familiesOf(tiles[i], pool);
    const kin = pool.find((p) => p.family === covers[0]);
    // A task about one thing joins that thing's family. "Any boss pet" covers dozens and is its own.
    const family = covers.length === 1 ? covers[0] : `own:${t.id}`;
    out.push({
      id: `own:${t.id}`, kind: 'own', style: 'feat', strong: Number.isFinite(e.hours![0]) ? Math.min(hours, e.hours![0]) : hours, casual: casualTime(hours, e.hours![2]), mix: kin?.mix ?? 'bosses', group: family, groupName: t.label, family, level: (covers.length === 1 && kin?.level) || FLOOR_LEVEL[e.floor],
      hours, icon: deriveTileIcon(tiles[i]), region: tileRegionName(autoRegion(tiles[i]).region), label: t.label,
      track: tiles[i].trackedStat ? 'hiscores' : tiles[i].tileType === 'standard' ? 'screenshot' : 'plugin', star: true, row: rows[i],
    });
  });
  return { tasks: out, withoutTime: tasks.length - out.length };
}
