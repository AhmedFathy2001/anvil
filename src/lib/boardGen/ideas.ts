// The tiles that are more than "N kills": raids nobody dies in, speed clears, sets, one of each boss,
// laps, combat tasks, diaries, loot. Each is a row the tile engine already tracks by itself.
//
// Where the drop tables or kill times can price one, they do. The rest say their own time here, as
// [sweaty clan, ordinary clan] hours, either outright or as "like that boss, but longer".

import { AGILITY_COURSES, SEPULCHRE_TARGETS } from '@/lib/constants';
import type { ContentLevel } from '@/lib/contentLevels';
import type { TileCsvItem, TileCsvRow } from '@/lib/csvTiles';
import { killLineNameForKey } from '@/lib/killSource';
import { PET_GROUPS } from '@/lib/petGroups';
import type { RaidPick } from '@/lib/tileConditions';
import type { AmountIn, Mix, TaskStyle } from './types';

export interface Idea {
  id: string;
  mix: Mix;
  /** The other switch that deals it. */
  also?: Mix;
  style: TaskStyle;
  /** The whole title, or what follows the number when it has an amount. */
  label: string;
  labelOne?: string;
  /** Short name for lists. */
  name: string;
  family: string;
  level: ContentLevel;
  /** Set on tiles that take any amount: where the amount goes in the row. */
  amountIn?: AmountIn;
  row: TileCsvRow;
  /** Hours for one, [sweaty, ordinary]. Absent: priced from the drop and kill tables. */
  hours?: readonly [number, number];
  /** Or as long as these pool tasks together, times a factor for each kind of player. */
  like?: { ids: string[]; strong: number; average: number };
  /** An item to wear where the tile has no picture of its own. */
  iconItem?: number;
  /** Something made from its pieces: never dealt beside a tile that asks for one of them. */
  build?: boolean;
  /** Only found by searching. */
  hidden?: boolean;
  /** The plain clear or kill count over again: never dealt, only found by searching. */
  again?: boolean;
  /** Killing other players: easy to fake and hard to prove, so dealt only when the host turns it on. */
  pvp?: boolean;
  /** Tiles where the harder one fills the easier one too (a 500 is also a 400): one of these to a board. */
  oneOf?: string;
  /** Players it takes at once. */
  crew?: number;
}

const pool = (names: string[], n = 1): TileCsvRow => ({ tileType: 'drop', items: names.map((name) => ({ name, count: 1 })), requiredAmount: n });
const set = (names: string[]): TileCsvRow => ({ tileType: 'drop', items: names.map((name) => ({ name, count: 1 })) });
const sets = (groups: Record<string, string[]>, mode: 'any' | 'all', require?: number): TileCsvRow => ({
  tileType: 'drop', groupMode: mode,
  items: Object.entries(groups).flatMap(([group, names]) => names.map((name): TileCsvItem => ({ name, count: 1, group, ...(require ? { groupRequire: require } : {}) }))),
});
const pets = (key: string): TileCsvRow => ({ tileType: 'drop', items: PET_GROUPS.find((g) => g.key === key)!.items.map((i) => ({ ...i, count: 1 })), requiredAmount: 1 });
const kill = (key: string, n: number, more: TileCsvRow = {}): TileCsvRow => ({ tileType: 'kill', targetNpcs: [killLineNameForKey(key) ?? key], requiredAmount: n, ...more });
const raid = (raids: RaidPick[], more: object = {}): TileCsvRow => ({ tileType: 'raid', requiredAmount: 1, conditions: { v: 1, raids, ...more } });
const timed = (timedActivity: string, minutes: number): TileCsvRow => ({ tileType: 'timed', timedActivity, timeThresholdSeconds: Math.round(minutes * 60) });
/** One goal for each boss, all of them needed. */
const each = (keys: string[], names: string[]): TileCsvRow => ({
  tileType: 'combo', comboRule: { mode: 'all', list: 'kills' },
  parts: keys.map((key, i) => ({ label: names[i], tileType: 'standard', trackedStat: key, statType: 'boss', statGoal: 1 })),
});
const kc = (...keys: string[]) => keys.map((k) => `kc:${k}`);

const COX: RaidPick = { raid: 'cox', modes: ['normal'] };
const CM: RaidPick = { raid: 'cox', modes: ['cm'] };
const TOB: RaidPick = { raid: 'tob', modes: ['normal'] };
const HMT: RaidPick = { raid: 'tob', modes: ['hard'] };
const toa = (min: number): RaidPick => ({ raid: 'toa', toa: { min, entry: false } });
const TFA: RaidPick = { raid: 'tfa', modes: ['normal'] };
const ANY_RAID: RaidPick[] = [{ raid: 'cox', modes: ['normal', 'cm'] }, { raid: 'tob', modes: ['normal', 'hard'] }, toa(150), TFA];

const PURPLES = {
  Chambers: ['Twisted bow', 'Elder maul', 'Kodai insignia', 'Dragon claws', 'Ancestral hat', 'Ancestral robe top', 'Ancestral robe bottom', "Dinh's bulwark", 'Dragon hunter crossbow', 'Twisted buckler', 'Dexterous prayer scroll', 'Arcane prayer scroll'],
  Theatre: ['Scythe of vitur (uncharged)', 'Ghrazi rapier', 'Sanguinesti staff (uncharged)', 'Justiciar faceguard', 'Justiciar chestguard', 'Justiciar legguards', 'Avernic defender hilt'],
  Tombs: ["Tumeken's shadow (uncharged)", 'Masori mask', 'Masori body', 'Masori chaps', "Elidinis' ward", 'Lightbearer', "Osmumten's fang"],
};
const HILTS = ['Bandos hilt', 'Armadyl hilt', 'Saradomin hilt', 'Zamorak hilt'];
const BROTHERS: Record<string, string[]> = {
  Ahrim: ["Ahrim's hood", "Ahrim's robetop", "Ahrim's robeskirt", "Ahrim's staff"],
  Dharok: ["Dharok's helm", "Dharok's platebody", "Dharok's platelegs", "Dharok's greataxe"],
  Guthan: ["Guthan's helm", "Guthan's platebody", "Guthan's chainskirt", "Guthan's warspear"],
  Karil: ["Karil's coif", "Karil's leathertop", "Karil's leatherskirt", "Karil's crossbow"],
  Torag: ["Torag's helm", "Torag's platebody", "Torag's platelegs", "Torag's hammers"],
  Verac: ["Verac's helm", "Verac's brassard", "Verac's plateskirt", "Verac's flail"],
};
/** Chests until any one brother is complete: 24 pieces at 1 in 350 each, played out 4,000 times. */
const BARROWS_SET_CHESTS = 313;
const MOON_SETS = Object.fromEntries(['Blood', 'Blue', 'Eclipse'].map((m) => [m, ['helm', 'chestplate', 'tassets'].map((p) => `${m} moon ${p}`)]));

const RAIDS4 = ['chambersOfXeric', 'theatreOfBlood', 'tombsOfAmascut', 'fracturedArchive'];
const HARD3 = ['chambersOfXericChallengeMode', 'theatreOfBloodHardMode', 'tombsOfAmascutExpertMode'];
const RAID_NAMES = ['Chambers of Xeric', 'Theatre of Blood', 'Tombs of Amascut', 'Fractured Archive'];
const HARD_NAMES = ['Chambers of Xeric: Challenge Mode', 'Theatre of Blood: Hard Mode', 'Tombs of Amascut: Expert Mode'];
const GWD = ['generalGraardor', 'krilTsutsaroth', 'commanderZilyana', 'kreeArra'];
const DT2 = ['vardorvis', 'dukeSucellus', 'leviathan', 'whisperer'];
const DKS = ['dagannothRex', 'dagannothPrime', 'dagannothSupreme'];
const WILD = ['callisto', 'venenatis', 'vetion'];
const WILD_SOLO = ['artio', 'spindel', 'calvarion'];
const WILD_SMALL = ['scorpia', 'chaosFanatic', 'crazyArchaeologist'];
const REVENANTS = ['imp', 'goblin', 'pyrefiend', 'hobgoblin', 'cyclops', 'hellhound', 'demon', 'ork', 'dark beast', 'knight', 'dragon'].map((r) => `Revenant ${r}`);

const stat = (keys: string[]): TileCsvRow => ({ tileType: 'standard', trackedStat: keys.join(','), statType: 'boss' });

// `again` raids: nobody dying, or a clear inside the challenge time, is how these usually go, and the
// same clear counts for the plain tile too. Dealt beside it they are one tile paid twice.
const RAIDS: Idea[] = [
  { id: 'each-raid', oneOf: 'any raid', mix: 'raids', style: 'each', name: 'Every raid', label: 'clears of every raid (Chambers, Theatre, Tombs, Archive)', labelOne: 'clear of every raid (Chambers, Theatre, Tombs, Archive)', family: 'any raid', level: 3, amountIn: 'parts', row: each(RAIDS4, RAID_NAMES), like: { ids: kc(...RAIDS4), strong: 1, average: 1 } },
  { id: 'each-hard-raid', oneOf: 'any raid', mix: 'raids', style: 'each', name: 'Every hard raid', label: 'clears of every hard mode raid', labelOne: 'clear of every hard mode raid', family: 'any raid', level: 5, amountIn: 'parts', row: each(HARD3, HARD_NAMES), like: { ids: kc(...HARD3), strong: 1, average: 1 } },
  { id: 'any-raid', oneOf: 'any raid', mix: 'raids', style: 'kills', name: 'Any raid', label: 'raids of any kind', labelOne: 'raid of any kind', family: 'any raid', level: 3, amountIn: 'stat', row: stat([...RAIDS4, ...HARD3]), like: { ids: kc('chambersOfXeric'), strong: 1, average: 1 } },
  { id: 'raid-clean', mix: 'raids', style: 'clean', name: 'Deathless raids', label: 'raids where nobody dies', labelOne: 'raid where nobody dies', family: 'any raid', level: 3, amountIn: 'required', row: raid(ANY_RAID, { noDeaths: true }), like: { ids: kc('tombsOfAmascut'), strong: 1.15, average: 1.4 }, again: true },
  { id: 'raid-mates', oneOf: 'any raid', mix: 'raids', style: 'together', name: 'Raids together', label: 'raids with three of your team inside', labelOne: 'raid with three of your team inside', family: 'any raid', level: 3, amountIn: 'required', row: raid(ANY_RAID, { mates: { min: 3 }, shared: 'together' }), crew: 3, like: { ids: kc('tombsOfAmascut'), strong: 3, average: 3 } },
  { id: 'purple', mix: 'raids', style: 'drop', name: 'Any purple', label: 'Any raid purple', family: 'purple', level: 3, row: pool(Object.values(PURPLES).flat()) },
  { id: 'purple-each', mix: 'raids', style: 'set', name: 'Purple from every raid', label: 'A purple from every raid', family: 'purple', level: 3, row: sets(PURPLES, 'all', 1), hours: [40, 68] },
  { id: 'cox-solo-clean', mix: 'raids', style: 'feat', name: 'Solo Chambers', label: 'solo Chambers of Xeric clears', labelOne: 'solo Chambers of Xeric clear', family: 'chambersOfXeric', level: 4, amountIn: 'required', row: raid([{ ...COX, party: { op: 'eq', n: 1 } }]), hours: [0.55, 1] },
  { id: 'cox-fast', mix: 'raids', style: 'speed', name: 'Fast Chambers', label: 'Chambers of Xeric in under 25 minutes', family: 'chambersOfXeric', level: 4, row: raid([{ ...COX, under: 1500 }]), hours: [0.5, 1.5] },
  { id: 'cm-time', mix: 'raids', style: 'speed', name: 'Challenge Mode in time', label: 'Challenge Mode Chambers clears inside the challenge time', labelOne: 'Challenge Mode Chambers clear inside the challenge time', family: 'chambersOfXericChallengeMode', level: 4, amountIn: 'required', row: raid([{ ...CM, challenge: true }]), /* 70 minutes solo, 42 for a team: most clears are inside it. */ like: { ids: kc('chambersOfXericChallengeMode'), strong: 1, average: 1.1 }, again: true },
  { id: 'tob-fast', mix: 'raids', style: 'speed', name: 'Fast Theatre', label: 'Theatre of Blood in under 18 minutes', family: 'theatreOfBlood', level: 4, row: raid([{ ...TOB, under: 1080 }]), hours: [0.5, 1.5] },
  { id: 'tob-clean', mix: 'raids', style: 'clean', name: 'Deathless Theatre', label: 'Theatre of Blood clears where nobody dies', labelOne: 'Theatre of Blood clear where nobody dies', family: 'theatreOfBlood', level: 4, amountIn: 'required', row: raid([TOB], { noDeaths: true }), like: { ids: kc('theatreOfBlood'), strong: 1.2, average: 1.6 }, again: true },
  { id: 'hmt-clean', mix: 'raids', style: 'clean', name: 'Deathless Hard Mode Theatre', label: 'Hard Mode Theatre clears where nobody dies', labelOne: 'Hard Mode Theatre clear where nobody dies', family: 'theatreOfBloodHardMode', level: 5, amountIn: 'required', row: raid([HMT], { noDeaths: true }), like: { ids: kc('theatreOfBloodHardMode'), strong: 1.1, average: 1.4 }, again: true },
  { id: 'hmt-time', mix: 'raids', style: 'speed', name: 'Hard Mode Theatre in time', label: 'Hard Mode Theatre clears inside the challenge time', labelOne: 'Hard Mode Theatre clear inside the challenge time', family: 'theatreOfBloodHardMode', level: 5, amountIn: 'required', row: raid([{ ...HMT, challenge: true }]), like: { ids: kc('theatreOfBloodHardMode'), strong: 1, average: 1.1 }, again: true },
  { id: 'toa-fast', mix: 'raids', style: 'speed', name: 'Fast Expert Tombs', label: 'Tombs of Amascut at level 300 or more in under 25 minutes', family: 'tombsOfAmascutExpertMode', level: 4, row: raid([{ ...toa(300), under: 1500 }]), hours: [0.6, 2] },
  { id: 'toa-400', oneOf: 'tombs level', mix: 'raids', style: 'clean', name: 'Tombs at 400', label: 'Tombs of Amascut clears at level 400 or more', labelOne: 'Tombs of Amascut clear at level 400 or more', family: 'tombsOfAmascutExpertMode', level: 4, amountIn: 'required', row: raid([toa(400)]), like: { ids: kc('tombsOfAmascutExpertMode'), strong: 1.2, average: 1.4 } },
  { id: 'toa-500', oneOf: 'tombs level', mix: 'raids', style: 'clean', name: 'Tombs at 500', label: 'Tombs of Amascut clears at level 500 or more', labelOne: 'Tombs of Amascut clear at level 500 or more', family: 'tombsOfAmascutExpertMode', level: 5, amountIn: 'required', row: raid([toa(500)]), hours: [0.8, 2.5] },
  { id: 'cox-clean', mix: 'raids', style: 'clean', name: 'Deathless Chambers', label: 'Chambers of Xeric clears where nobody dies', labelOne: 'Chambers of Xeric clear where nobody dies', family: 'chambersOfXeric', level: 3, amountIn: 'required', row: raid([COX], { noDeaths: true }), like: { ids: kc('chambersOfXeric'), strong: 1.1, average: 1.4 }, again: true },
  { id: 'cox-big', mix: 'raids', style: 'together', name: 'Big Chambers', label: 'Chambers of Xeric clears with five or more inside', labelOne: 'Chambers of Xeric clear with five or more inside', family: 'chambersOfXeric', level: 3, amountIn: 'required', row: raid([{ ...COX, party: { op: 'gte', n: 5 } }]), like: { ids: kc('chambersOfXeric'), strong: 1.1, average: 1.2 } },
  { id: 'cm-solo', mix: 'raids', style: 'feat', name: 'Solo Challenge Mode', label: 'solo Challenge Mode Chambers clears', labelOne: 'solo Challenge Mode Chambers clear', family: 'chambersOfXericChallengeMode', level: 5, amountIn: 'required', row: raid([{ ...CM, party: { op: 'eq', n: 1 } }]), hours: [0.55, 0.9] },
  { id: 'cm-clean', mix: 'raids', style: 'clean', name: 'Deathless Challenge Mode', label: 'Challenge Mode Chambers clears where nobody dies', labelOne: 'Challenge Mode Chambers clear where nobody dies', family: 'chambersOfXericChallengeMode', level: 4, amountIn: 'required', row: raid([CM], { noDeaths: true }), like: { ids: kc('chambersOfXericChallengeMode'), strong: 1.15, average: 1.5 }, again: true },
  { id: 'tob-trio', mix: 'raids', style: 'together', name: 'Trio Theatre', label: 'trio Theatre of Blood clears', labelOne: 'trio Theatre of Blood clear', family: 'theatreOfBlood', level: 4, amountIn: 'required', row: raid([{ ...TOB, party: { op: 'eq', n: 3 } }]), like: { ids: kc('theatreOfBlood'), strong: 1.1, average: 1.3 } },
  { id: 'tob-duo', mix: 'raids', style: 'together', name: 'Duo Theatre', label: 'duo Theatre of Blood clears', labelOne: 'duo Theatre of Blood clear', family: 'theatreOfBlood', level: 6, amountIn: 'required', row: raid([{ ...TOB, party: { op: 'eq', n: 2 } }]), like: { ids: kc('theatreOfBlood'), strong: 1.6, average: 4 } },
  { id: 'toa-solo', mix: 'raids', style: 'feat', name: 'Solo Tombs', label: 'solo Tombs of Amascut clears', labelOne: 'solo Tombs of Amascut clear', family: 'tombsOfAmascut', level: 3, amountIn: 'required', row: raid([{ ...toa(150), party: { op: 'eq', n: 1 } }]), like: { ids: kc('tombsOfAmascut'), strong: 1.1, average: 1.2 } },
  { id: 'toa-clean', mix: 'raids', style: 'clean', name: 'Deathless Tombs', label: 'Tombs of Amascut clears where nobody dies', labelOne: 'Tombs of Amascut clear where nobody dies', family: 'tombsOfAmascut', level: 3, amountIn: 'required', row: raid([toa(150)], { noDeaths: true }), like: { ids: kc('tombsOfAmascut'), strong: 1.1, average: 1.3 }, again: true },
  { id: 'toa-250', oneOf: 'tombs level', mix: 'raids', style: 'clean', name: 'Tombs at 250', label: 'Tombs of Amascut clears at level 250 or more', labelOne: 'Tombs of Amascut clear at level 250 or more', family: 'tombsOfAmascut', level: 3, amountIn: 'required', row: raid([toa(250)]), like: { ids: kc('tombsOfAmascut'), strong: 1.15, average: 1.2 } },
  { id: 'toa-expert-clean', mix: 'raids', style: 'clean', name: 'Deathless Expert Tombs', label: 'Expert Tombs of Amascut clears where nobody dies', labelOne: 'Expert Tombs of Amascut clear where nobody dies', family: 'tombsOfAmascutExpertMode', level: 4, amountIn: 'required', row: raid([toa(300)], { noDeaths: true }), like: { ids: kc('tombsOfAmascutExpertMode'), strong: 1.15, average: 1.4 }, again: true },
  { id: 'tfa-clean', mix: 'raids', style: 'clean', name: 'Deathless Archive', label: 'Fractured Archive clears where nobody dies', labelOne: 'Fractured Archive clear where nobody dies', family: 'fracturedArchive', level: 4, amountIn: 'required', row: raid([TFA], { noDeaths: true }), like: { ids: kc('fracturedArchive'), strong: 1.15, average: 1.5 }, again: true },
  { id: 'tfa-big', mix: 'raids', style: 'together', name: 'Big Archive', label: 'Fractured Archive clears with five or more inside', labelOne: 'Fractured Archive clear with five or more inside', family: 'fracturedArchive', level: 4, amountIn: 'required', row: raid([{ ...TFA, party: { op: 'gte', n: 5 } }]), like: { ids: kc('fracturedArchive'), strong: 1.1, average: 1.2 } },
  { id: 'any-hard-raid', oneOf: 'any raid', mix: 'raids', style: 'kills', name: 'Any hard raid', label: 'hard mode raids of any kind', labelOne: 'hard mode raid of any kind', family: 'any raid', level: 4, amountIn: 'stat', row: stat(HARD3), like: { ids: kc('chambersOfXericChallengeMode'), strong: 1, average: 1 } },
  { id: 'raid-pet', mix: 'raids', style: 'pet', name: 'Any raid pet', label: 'Any raid pet', family: 'raid pet', level: 3, row: pets('raids') },
];

const BOSSES: Idea[] = [
  { id: 'each-gwd', mix: 'bosses', style: 'each', name: 'Every God Wars boss', label: 'kills of every God Wars boss', labelOne: 'kill of every God Wars boss', family: 'god wars', level: 3, amountIn: 'parts', row: each(GWD, ['General Graardor', "K'ril Tsutsaroth", 'Commander Zilyana', "Kree'arra"]), like: { ids: kc(...GWD), strong: 1, average: 1 } },
  { id: 'any-gwd', mix: 'bosses', style: 'kills', name: 'God Wars bosses', label: 'God Wars boss kills', labelOne: 'God Wars boss kill', family: 'god wars', level: 2, amountIn: 'stat', row: stat(GWD), like: { ids: kc('generalGraardor'), strong: 1, average: 1 } },
  { id: 'hilt', mix: 'bosses', style: 'drop', name: 'Any hilt', label: 'Any God Wars hilt', family: 'hilt', level: 2, row: pool(HILTS) },
  { id: 'build-twinflame', build: true, mix: 'bosses', style: 'set', name: 'Twinflame staff', label: 'Build a Twinflame staff: the fire and ice crowns', family: 'royalTitans', level: 1, row: set(['Fire element staff crown', 'Ice element staff crown']) },
  { id: 'build-soulreaper', build: true, mix: 'bosses', style: 'set', name: 'Soulreaper axe', label: 'Build a Soulreaper axe: all four pieces', family: 'soulreaper', level: 3, row: set(["Executioner's axe head", 'Eye of the duke', "Leviathan's lure", "Siren's staff"]) },
  { id: 'build-godsword', build: true, mix: 'bosses', style: 'set', name: 'Any godsword', label: 'Build any godsword: all three shards and a hilt', family: 'godsword shard', level: 2, row: sets({ ...Object.fromEntries([1, 2, 3].map((n) => [`Shard ${n}`, [`Godsword shard ${n}`]])), Hilt: [...HILTS, 'Ancient hilt'] }, 'all', 1) },
  { id: 'build-guardian-boots', build: true, mix: 'bosses', also: 'slayer', style: 'set', name: 'Guardian boots', label: 'Build Guardian boots: Bandos boots and a black tourmaline core', family: 'guardian boots', level: 2, row: set(['Bandos boots', 'Black tourmaline core']) },
  { id: 'build-tentacle', build: true, mix: 'slayer', style: 'set', name: 'Abyssal tentacle', label: 'Build an Abyssal tentacle: a whip and a kraken tentacle', family: 'abyssal tentacle', level: 1, row: set(['Abyssal whip', 'Kraken tentacle']) },
  { id: 'build-noxious', build: true, mix: 'slayer', also: 'bosses', style: 'set', name: 'Noxious halberd', label: 'Build a Noxious halberd: point, blade and pommel', family: 'araxxor', level: 3, row: set(['Noxious point', 'Noxious blade', 'Noxious pommel']) },
  { id: 'build-bludgeon', build: true, mix: 'slayer', also: 'bosses', style: 'set', name: 'Abyssal bludgeon', label: 'Build an Abyssal bludgeon: spine, claw and axon', family: 'abyssalSire', level: 2, row: set(['Bludgeon spine', 'Bludgeon claw', 'Bludgeon axon']) },
  { id: 'build-voidwaker', build: true, mix: 'wild', style: 'set', name: 'Voidwaker', label: 'Build a Voidwaker: hilt, blade and gem', family: 'voidwaker', level: 2, row: set(['Voidwaker hilt', 'Voidwaker blade', 'Voidwaker gem']) },
  { id: 'hilts', mix: 'bosses', style: 'set', name: 'Four hilts', label: 'All four God Wars hilts', family: 'hilt', level: 3, row: set(HILTS) },
  { id: 'shards', mix: 'bosses', style: 'set', name: 'Godsword blade', label: 'All three godsword shards', family: 'godsword shard', level: 2, row: set(['Godsword shard 1', 'Godsword shard 2', 'Godsword shard 3']) },
  { id: 'each-dt2', mix: 'bosses', style: 'each', name: 'Every Desert Treasure II boss', label: 'kills of every Desert Treasure II boss', labelOne: 'kill of every Desert Treasure II boss', family: 'desert treasure', level: 3, amountIn: 'parts', row: each(DT2, ['Vardorvis', 'Duke Sucellus', 'The Leviathan', 'The Whisperer']), like: { ids: kc(...DT2), strong: 1, average: 1 } },
  { id: 'vestige', mix: 'bosses', style: 'drop', name: 'Any vestige', label: 'Any Desert Treasure II vestige', family: 'vestige', level: 3, row: pool(['Ultor vestige', 'Magus vestige', 'Venator vestige', 'Bellator vestige']) },
  { id: 'virtus', mix: 'bosses', style: 'drop', name: 'Any Virtus piece', label: 'Any Virtus piece', family: 'virtus', level: 3, row: pool(['Virtus mask', 'Virtus robe top', 'Virtus robe bottom']) },
  { id: 'torva', mix: 'bosses', style: 'drop', name: 'Any Torva piece', label: 'Any Torva piece', family: 'nex', level: 4, row: pool(['Torva full helm (damaged)', 'Torva platebody (damaged)', 'Torva platelegs (damaged)']) },
  { id: 'each-dks', mix: 'bosses', style: 'each', name: 'Every Dagannoth King', label: 'kills of every Dagannoth King', labelOne: 'kill of every Dagannoth King', family: 'dagannoth kings', level: 2, amountIn: 'parts', row: each(DKS, ['Dagannoth Rex', 'Dagannoth Prime', 'Dagannoth Supreme']), like: { ids: kc(...DKS), strong: 1, average: 1 } },
  { id: 'dk-rings', mix: 'bosses', style: 'set', name: 'Dagannoth rings', label: 'All four Dagannoth King rings', family: 'dagannoth kings', level: 2, row: set(['Berserker ring', 'Archers ring', 'Seers ring', 'Warrior ring']) },
  { id: 'barrows-set', mix: 'bosses', style: 'set', name: 'Full Barrows set', label: 'A full Barrows set, any brother', family: 'barrows', level: 1, row: sets(BROTHERS, 'any'), like: { ids: kc('barrows'), strong: BARROWS_SET_CHESTS, average: BARROWS_SET_CHESTS } },
  { id: 'moons-set', mix: 'bosses', style: 'set', name: 'Full Moons set', label: 'A full Moons of Peril armour set', family: 'lunarChests', level: 1, row: sets(MOON_SETS, 'any') },
  { id: 'boss-pet', mix: 'bosses', style: 'pet', name: 'Any boss pet', label: 'Any boss pet', family: 'boss pet', level: 2, row: pets('boss'), /* Somebody after any pet goes for a common one, though not all for the same one. */ hours: [35, 60] },
  { id: 'zulrah-fast', mix: 'bosses', style: 'speed', name: 'Fast Zulrah', label: 'Zulrah in under a minute', family: 'zulrah', level: 3, row: timed('Zulrah', 1), hours: [0.4, 2] },
  { id: 'zulrah-streak', mix: 'bosses', style: 'clean', name: 'Zulrah streak', label: '25 Zulrah kills in a row without dying', family: 'zulrah', level: 2, row: kill('zulrah', 25, { conditions: { v: 1, streak: {} } }), hours: [0.6, 1.8] },
  { id: 'vorkath-fast', mix: 'bosses', style: 'speed', name: 'Fast Vorkath', label: 'Vorkath in under 1:10', family: 'vorkath', level: 3, row: timed('Vorkath', 70 / 60), hours: [0.4, 2] },
  { id: 'cg-streak', mix: 'bosses', style: 'clean', name: 'Corrupted Gauntlet streak', label: '3 Corrupted Gauntlets in a row without dying', family: 'corruptedGauntlet', level: 4, row: kill('corruptedGauntlet', 3, { conditions: { v: 1, streak: {} } }), hours: [0.6, 3] },
  { id: 'cg-fast', mix: 'bosses', style: 'speed', name: 'Fast Corrupted Gauntlet', label: 'Corrupted Gauntlet in under 7 minutes', family: 'corruptedGauntlet', level: 4, row: timed('Corrupted Gauntlet', 7), hours: [0.7, 4] },
  { id: 'vard-fast', mix: 'bosses', style: 'speed', name: 'Fast Vardorvis', label: 'Vardorvis in under a minute', family: 'vardorvis', level: 4, row: timed('Vardorvis', 1), hours: [0.6, 3] },
  { id: 'phosani-fast', mix: 'bosses', style: 'speed', name: "Fast Phosani's", label: "Phosani's Nightmare in under 8 minutes", family: 'phosanisNightmare', level: 4, row: timed("Phosani's Nightmare", 8), hours: [0.7, 3] },
  { id: 'inferno-fast', mix: 'bosses', style: 'speed', name: 'Fast Inferno', label: 'Inferno in under 75 minutes', family: 'tzKalZuk', level: 6, row: timed('Inferno', 75), hours: [2.5, 8] },
  { id: 'colo-fast', mix: 'bosses', style: 'speed', name: 'Fast Colosseum', label: 'Fortis Colosseum in under 25 minutes', family: 'solHeredit', level: 6, row: timed('Fortis Colosseum', 25), hours: [1.2, 6] },
  { id: 'doom-8', mix: 'bosses', style: 'clean', name: 'Delve 8 runs', label: 'Doom of Mokhaiotl runs to delve 8', labelOne: 'Doom of Mokhaiotl run to delve 8', family: 'doomOfMokhaiotl', level: 4, amountIn: 'required', row: raid([{ raid: 'doom', modes: ['normal'], depth: 8 }]), hours: [0.5, 1.5], again: true },
  { id: 'doom-12', mix: 'bosses', style: 'clean', name: 'Delve 12', label: 'Reach delve 12 at Doom of Mokhaiotl', family: 'doomOfMokhaiotl', level: 6, row: raid([{ raid: 'doom', modes: ['normal'], depth: 12 }]), hours: [1.5, 7] },
  { id: 'corp-team', mix: 'bosses', style: 'together', name: 'Corp as a team', label: 'Corporeal Beast kills with three of your team', labelOne: 'Corporeal Beast kill with three of your team', family: 'corporealBeast', level: 3, amountIn: 'required', row: kill('corporealBeast', 1, { coopCredit: 'per-kill', coopMinMembers: 3 }), crew: 3, like: { ids: kc('corporealBeast'), strong: 3, average: 3 } },
  { id: 'nex-team', mix: 'bosses', style: 'together', name: 'Nex as a team', label: 'Nex kills with five of your team', labelOne: 'Nex kill with five of your team', family: 'nex', level: 3, amountIn: 'required', row: kill('nex', 1, { coopCredit: 'per-kill', coopMinMembers: 5 }), crew: 5, like: { ids: kc('nex'), strong: 5, average: 5 } },
];

const mob = (name: string, plural: string, level: ContentLevel, iconItem: number, hidden = false): Idea => ({
  id: `mob-${name.toLowerCase().replace(/ /g, '-')}`, mix: 'slayer', style: 'kills', name, label: plural, labelOne: name.toLowerCase(), family: `from:${name.toLowerCase()}`, level,
  amountIn: 'required', row: { tileType: 'kill', targetNpcs: [name], requiredAmount: 1 }, iconItem, hidden,
});

const SLAYER: Idea[] = [
  { id: 'slayer-pet', mix: 'slayer', also: 'bosses', style: 'pet', name: 'Any Slayer boss pet', label: 'Any Slayer boss pet', family: 'slayer pet', level: 2, row: pets('slayer') },
  { id: 'each-slayer', mix: 'slayer', also: 'bosses', style: 'each', name: 'Every Slayer boss', label: 'kills of every Slayer boss', labelOne: 'kill of every Slayer boss', family: 'slayer bosses', level: 3, amountIn: 'parts', row: each(['kraken', 'cerberus', 'abyssalSire', 'grotesqueGuardians', 'thermonuclearSmokeDevil', 'alchemicalHydra'], ['Kraken', 'Cerberus', 'Abyssal Sire', 'Grotesque Guardians', 'Thermonuclear Smoke Devil', 'Alchemical Hydra']), like: { ids: kc('kraken', 'cerberus', 'abyssalSire', 'grotesqueGuardians', 'thermonuclearSmokeDevil', 'alchemicalHydra'), strong: 1, average: 1 } },
  { id: 'hydra-fast', mix: 'slayer', also: 'bosses', style: 'speed', name: 'Fast Hydra', label: 'Alchemical Hydra in under 1:20', family: 'alchemicalHydra', level: 3, row: timed('Alchemical Hydra', 80 / 60), hours: [0.4, 2] },
  { id: 'hydra-streak', mix: 'slayer', also: 'bosses', style: 'clean', name: 'Hydra streak', label: '20 Alchemical Hydra kills in a row without dying', family: 'alchemicalHydra', level: 3, row: kill('alchemicalHydra', 20, { conditions: { v: 1, streak: {} } }), hours: [0.6, 1.8] },
  mob('Abyssal demon', 'abyssal demons', 2, 4151), mob('Demonic gorilla', 'demonic gorillas', 3, 19529), mob('Basilisk Knight', 'basilisk knights', 2, 24268), mob('Lizardman shaman', 'lizardman shamans', 2, 13576, true),
  mob('Gargoyle', 'gargoyles', 2, 4153, true), mob('Smoke devil', 'smoke devils', 2, 12002, true), mob('Cave horror', 'cave horrors', 1, 8901, true), mob('Cave kraken', 'cave krakens', 2, 12004, true),
];

const WILDERNESS: Idea[] = [
  { id: 'each-wild', mix: 'wild', style: 'each', name: 'Every big Wilderness boss', label: "kills of Callisto, Venenatis and Vet'ion each", labelOne: "kill of Callisto, Venenatis and Vet'ion each", family: 'wilderness bosses', level: 2, amountIn: 'parts', row: each(WILD, ['Callisto', 'Venenatis', "Vet'ion"]), like: { ids: kc(...WILD), strong: 1, average: 1 } },
  { id: 'voidwaker', mix: 'wild', style: 'drop', name: 'Any Voidwaker piece', label: 'Any Voidwaker piece', family: 'voidwaker', level: 2, row: pool(['Voidwaker hilt', 'Voidwaker blade', 'Voidwaker gem']) },
  { id: 'wild-ring', mix: 'wild', style: 'drop', name: 'Any Wilderness ring', label: 'Any Wilderness boss ring', family: 'wilderness ring', level: 2, row: pool(['Tyrannical ring', 'Treasonous ring', 'Ring of the gods']) },
  { id: 'wild-pick', mix: 'wild', style: 'drop', name: 'Dragon pickaxe', label: 'Dragon pickaxe', family: 'dragon pickaxe', level: 1, row: pool(['Dragon pickaxe']) },
  { id: 'wild-pet', mix: 'wild', style: 'pet', name: 'Any Wilderness pet', label: 'Any Wilderness boss pet', family: 'wilderness pet', level: 2, row: pets('wilderness') },
  { id: 'each-wild-solo', mix: 'wild', style: 'each', name: 'Every solo Wilderness boss', label: "kills of Artio, Spindel and Calvar'ion each", labelOne: "kill of Artio, Spindel and Calvar'ion each", family: 'wilderness bosses', level: 1, amountIn: 'parts', row: each(WILD_SOLO, ['Artio', 'Spindel', "Calvar'ion"]), like: { ids: kc(...WILD_SOLO), strong: 1, average: 1 } },
  { id: 'each-wild-small', mix: 'wild', style: 'each', name: 'Every small Wilderness boss', label: 'kills of Scorpia, Chaos Fanatic and Crazy Archaeologist each', labelOne: 'kill of Scorpia, Chaos Fanatic and Crazy Archaeologist each', family: 'small wilderness bosses', level: 1, amountIn: 'parts', row: each(WILD_SMALL, ['Scorpia', 'Chaos Fanatic', 'Crazy Archaeologist']), like: { ids: kc(...WILD_SMALL), strong: 1, average: 1 } },
  { id: 'any-wild', mix: 'wild', style: 'kills', name: 'Any Wilderness boss', label: 'Wilderness boss kills', labelOne: 'Wilderness boss kill', family: 'any wilderness boss', level: 2, amountIn: 'stat', row: stat([...WILD, ...WILD_SOLO, ...WILD_SMALL, 'chaosElemental']), like: { ids: kc('artio'), strong: 1, average: 1 } },
  { id: 'wild-weapon', mix: 'wild', style: 'drop', name: 'Claws, fangs or skull', label: "Claws of Callisto, fangs of Venenatis or skull of Vet'ion", family: 'wilderness weapon', level: 2, row: pool(['Claws of callisto', 'Fangs of venenatis', "Skull of vet'ion"]) },
  { id: 'ward-shard', mix: 'wild', style: 'drop', name: 'Any ward shard', label: 'Any odium or malediction shard', family: 'ward shard', level: 1, row: pool(['Odium', 'Malediction'].flatMap((w) => [1, 2, 3].map((n) => `${w} shard ${n}`))) },
  { id: 'ward-set', mix: 'wild', style: 'set', name: 'Full ward', label: 'All three shards of an odium or malediction ward', family: 'ward shard', level: 2, row: sets({ Odium: [1, 2, 3].map((n) => `Odium shard ${n}`), Malediction: [1, 2, 3].map((n) => `Malediction shard ${n}`) }, 'any') },
  { id: 'revenants', mix: 'wild', style: 'kills', name: 'Revenants', label: 'revenants', labelOne: 'revenant', family: 'revenants', level: 2, amountIn: 'required', iconItem: 21820, row: { tileType: 'kill', targetNpcs: REVENANTS, requiredAmount: 1 }, hours: [0.01, 0.02] },
  { id: 'lava-dragons', mix: 'wild', style: 'kills', name: 'Lava dragons', label: 'lava dragons', labelOne: 'lava dragon', family: 'lava dragons', level: 1, amountIn: 'required', iconItem: 11943, row: { tileType: 'kill', targetNpcs: ['Lava dragon'], requiredAmount: 1 }, hours: [0.012, 0.022] },
  { id: 'wild-diary', mix: 'wild', style: 'tasks', name: 'Wilderness diary', label: 'Finish any tier of the Wilderness diary', family: 'wilderness diary', level: 2, row: { tileType: 'diary', targetNpcs: ['Wilderness Any'], requiredAmount: 1 }, hours: [2, 4] },
  { id: 'callisto-streak', mix: 'wild', style: 'clean', name: 'Callisto streak', label: '10 Callisto kills in a row without dying', family: 'callisto', level: 3, row: kill('callisto', 10, { conditions: { v: 1, streak: {} } }), like: { ids: kc('callisto'), strong: 12, average: 25 } },
  { id: 'vetion-streak', mix: 'wild', style: 'clean', name: "Vet'ion streak", label: "10 Vet'ion kills in a row without dying", family: 'vetion', level: 3, row: kill('vetion', 10, { conditions: { v: 1, streak: {} } }), like: { ids: kc('vetion'), strong: 12, average: 25 } },
  { id: 'venenatis-team', mix: 'wild', style: 'together', name: 'Venenatis as a team', label: 'Venenatis kills with three of your team', labelOne: 'Venenatis kill with three of your team', family: 'venenatis', level: 2, amountIn: 'required', row: kill('venenatis', 1, { coopCredit: 'per-kill', coopMinMembers: 3 }), crew: 3, like: { ids: kc('venenatis'), strong: 3, average: 3 } },
  { id: 'larran', mix: 'wild', style: 'fun', name: "Larran's big chest", label: "Larran's big chests", labelOne: "Larran's big chest", family: 'larran', level: 2, amountIn: 'required', iconItem: 23490, row: { tileType: 'kill', targetNpcs: ["Larran's big chest"], requiredAmount: 1 }, hours: [0.35, 0.6] },
  { id: 'pk', mix: 'wild', style: 'pvp', name: 'Player kills', label: 'player kills', labelOne: 'player kill', family: 'pvp', level: 2, amountIn: 'required', row: { tileType: 'pvp', targetNpcs: ['any'], requiredAmount: 1 }, hours: [0.25, 0.6], pvp: true },
  { id: 'pk-rivals', mix: 'wild', style: 'pvp', name: 'Rival team kills', label: 'kills on players from a rival team', labelOne: 'kill on a player from a rival team', family: 'pvp', level: 2, amountIn: 'required', row: { tileType: 'pvp', targetNpcs: ['team:other'], requiredAmount: 1 }, hours: [0.6, 1.5], pvp: true },
];

/** The courses worth a square; the rest are there to be searched for. */
const GOOD_COURSES = new Set(["Seers' Village Rooftop", 'Canifis Rooftop', 'Ardougne Rooftop', 'Prifddinas Agility Course']);
const FLOOR_LEVEL = (agility: number): ContentLevel => (agility >= 90 ? 3 : agility >= 60 ? 2 : 1);
const LAPS: Idea[] = AGILITY_COURSES.map((c) => ({
  id: `lap-${c.name}`, mix: c.name === 'Wilderness Agility' ? 'wild' : 'skilling', style: 'laps', name: `${c.label} laps`, label: `${c.label} laps`, labelOne: `${c.label} lap`, family: 'skill:agility', level: FLOOR_LEVEL(c.level),
  amountIn: 'required', row: { tileType: 'lap', targetNpcs: [c.name], requiredAmount: 1 }, hidden: !GOOD_COURSES.has(c.name) && c.name !== 'Wilderness Agility',
}));
const SEPULCHRE: Idea[] = SEPULCHRE_TARGETS.map((t) => {
  const what = t.unit === 'run' ? 'full Hallowed Sepulchre run' : t.name === 'Hallowed Sepulchre' ? 'Hallowed Sepulchre floor' : `Hallowed Sepulchre ${t.label.toLowerCase()} clear`;
  return {
    id: `sep-${t.name}`, mix: 'skilling', style: 'laps', name: `Sepulchre: ${t.label}`, label: `${what}s`, labelOne: what, family: 'skill:agility', level: FLOOR_LEVEL(t.level),
    amountIn: 'required', row: { tileType: 'lap', targetNpcs: [t.name], requiredAmount: 1 }, hidden: !['Hallowed Sepulchre', 'Hallowed Sepulchre Floor 5', 'Grand Hallowed Coffin'].includes(t.name),
  };
});

const SKILLING: Idea[] = [
  { id: 'skill-pet', mix: 'skilling', style: 'pet', name: 'Any skilling pet', label: 'Any skilling pet', family: 'skilling pet', level: 2, row: pets('skilling') },
  { id: 'tempoross-any', mix: 'skilling', style: 'drop', name: 'Tempoross unique', label: 'Any Tempoross unique', family: 'tempoross', level: 1, row: pool(['Tome of water (empty)', 'Dragon harpoon', 'Fish barrel', 'Tackle box', 'Big harpoonfish']) },
  { id: 'rifts', mix: 'skilling', style: 'kills', name: 'Guardians of the Rift', label: 'rifts closed', labelOne: 'rift closed', family: 'from:guardians of the rift', level: 2, amountIn: 'stat', row: stat(['riftsClosed']) },
  { id: 'rumours', mix: 'skilling', style: 'fun', name: 'Hunter rumours', label: 'Hunter rumours', labelOne: 'Hunter rumour', family: 'skill:hunter', level: 2, amountIn: 'required', iconItem: 28962, row: { tileType: 'kill', targetNpcs: ['Hunter Rumours'], requiredAmount: 1 }, hours: [0.1, 0.17] },
  { id: 'herbiboar', mix: 'skilling', style: 'fun', name: 'Herbiboars', label: 'Herbiboars', labelOne: 'Herbiboar', family: 'skill:hunter', level: 2, amountIn: 'required', iconItem: 21509, row: { tileType: 'kill', targetNpcs: ['Herbiboar'], requiredAmount: 1 }, hours: [0.02, 0.035] },
  ...LAPS, ...SEPULCHRE,
];

const task = (tier: string, level: ContentLevel, hours: readonly [number, number]): Idea => ({
  id: `ca-${tier.toLowerCase()}`, mix: 'other', style: 'tasks', name: `${tier} combat tasks`, label: `different ${tier.toLowerCase()} combat tasks`, labelOne: `${tier.toLowerCase()} combat task`, family: 'combat tasks', level,
  amountIn: 'required', row: { tileType: 'ca', targetNpcs: [`Any ${tier}`], requiredAmount: 1 }, hours,
});
const diary = (tier: string, level: ContentLevel, hours: readonly [number, number]): Idea => ({
  id: `diary-${tier.toLowerCase()}`, mix: 'other', style: 'tasks', name: `${tier} diary`, label: `Finish any ${tier.toLowerCase()} achievement diary`, family: 'diary', level, row: { tileType: 'diary', targetNpcs: [`Any ${tier}`], requiredAmount: 1 }, hours,
});
const OTHER: Idea[] = [
  task('Medium', 2, [0.15, 0.35]), task('Hard', 3, [0.3, 0.7]), task('Elite', 4, [0.6, 1.5]), task('Master', 5, [1, 3]), task('Grandmaster', 6, [2.5, 10]),
  diary('Medium', 1, [1, 2]), diary('Hard', 2, [2, 4]), diary('Elite', 3, [4, 8]),
  { id: 'log', mix: 'other', style: 'log', name: 'Collection log', label: 'new collection log slots', labelOne: 'new collection log slot', family: 'log', level: 2, amountIn: 'required', row: { tileType: 'clog', countMode: 'slots', requiredAmount: 1 }, hours: [0.4, 0.8] },
  { id: 'lms', oneOf: 'lms', mix: 'other', style: 'pvp', name: 'Last Man Standing', label: 'Last Man Standing wins', labelOne: 'Last Man Standing win', family: 'lms', level: 3, amountIn: 'required', iconItem: 24207, row: { tileType: 'lms', timeThresholdSeconds: 1, requiredAmount: 1 }, hours: [0.8, 3] },
  { id: 'lms-top', oneOf: 'lms', mix: 'other', style: 'pvp', name: 'Last Man Standing top 5', label: 'top five finishes in Last Man Standing', labelOne: 'top five finish in Last Man Standing', family: 'lms', level: 2, amountIn: 'required', iconItem: 24207, row: { tileType: 'lms', timeThresholdSeconds: 5, requiredAmount: 1 }, hours: [0.3, 1] },
  { id: 'haul', mix: 'other', style: 'loot', name: 'One big drop', label: 'A single drop worth 5M or more', family: 'loot', level: 2, row: { tileType: 'value', requiredAmount: 5_000_000 }, hours: [4, 9] },
  { id: 'loot', mix: 'other', style: 'loot', name: 'Loot', label: 'loot', family: 'loot', level: 2, amountIn: 'gp', row: { tileType: 'valuetotal', requiredAmount: 1_000_000 }, hours: [0.25, 0.6] },
  { id: 'chickens', mix: 'other', style: 'fun', name: 'Chickens', label: 'chickens', labelOne: 'chicken', family: 'chicken', level: 1, amountIn: 'required', iconItem: 314, row: { tileType: 'kill', targetNpcs: ['Chicken'], requiredAmount: 1 }, hours: [0.002, 0.004] },
];

export const IDEAS: readonly Idea[] = [...RAIDS, ...BOSSES, ...SLAYER, ...WILDERNESS, ...SKILLING, ...OTHER];
