// What a fight asks for beyond damage: monsters to heal off, spells that don't work or backfire there,
// running, and the things you can't go without. DATA only, by the monster's name, from the OSRS Wiki's
// strategy pages in our own words. lib/loadout/upkeep decides with it.

import { isThrallproof } from './groups';
import type { SupplyUse } from './supplyUse';
import type { Slot } from '../dps/tables';
import type { Preset, Style, SupplyLine } from './types';

/** Something brought whatever it does for the kill, when the player owns it. */
export interface Bring {
  /** Name patterns, best first: the first owned is packed. */
  items: string[];
  why: string;
  /** Not needed when something worn or already packed matches. */
  unless?: string;
  /** Only packed beside something that matches. */
  onlyWith?: string;
  /** Gone or dropped on the way in, so its slot is free for drops. */
  spent?: true;
  /** Slots of it (up to what is held). Unset: one. */
  count?: number;
  /** Said on the card when the player has none. */
  missing?: string;
}

/** Worn whatever it costs in damage: the monster can't be fought, or hits far harder, without it. */
export interface Wear {
  slot: Slot;
  /** Name patterns, best first. */
  items: string[];
  /** Said on the card when the player has none. */
  missing: string;
}

export interface FightFacts {
  wear?: Wear[];
  /** The most an area hit reaches, where they don't stay in a pile. */
  pile?: number;
  /** The area spells that suit it (a name pattern). */
  area?: string;
  /** Killed with chinchompas in its guides: elsewhere they cost far more than they are worth. */
  chins?: true;
  /** A cannon can't hurt it. */
  noCannon?: true;
  /** Killed with the boss each time, and healed off (blood spells, Guthan's). */
  minions?: string[];
  /** The bodyguard that stays out of that pile, killed on its own. */
  alone?: string;
  /** Seconds until the boss is back: its bodyguards are killed in them, and only what runs over costs time. */
  respawn?: number;
  /** Bones left a kill, for bones to peaches (8 hitpoints each). */
  bones?: number;
  /** Thralls do nothing here, or do harm: why. */
  noThralls?: string;
  /** Rebounded damage does nothing here (Category:Monsters immune to recoil). */
  noVengeance?: true;
  /** Fought from afar on the move: melee is only for those who own nothing else. */
  kited?: true;
  /** What a style's food and brews are next to the listed ones (our estimate, from what its guides say). */
  styleUse?: Partial<Record<Style, number>>;
  /** The share of the fight spent running (our estimate, checked against the potions its guides pack). */
  run?: number;
  /** Run energy lost a second whatever you do, stamina or not (a Yama contract). Reaching 0 is death. */
  energyDrain?: number;
  /** A spell the fight is done with, cast by hand: it settles the spellbook. */
  cast?: { book: 'standard' | 'ancient' | 'arceuus' | 'lunar'; why: string; spells: { level: number; spell: string; runes: Record<string, number> }[] };
  bring?: Bring[];
  /** What a kill costs here, when it isn't the monster's usual (lib/loadout/supplyUse USE). */
  use?: SupplyUse;
  /** Supplies with a fixed count on top. */
  extra?: SupplyLine[];
  /** Hitpoints its guides hold in full Dharok's, by plan (PhaseProfile.lowHp). */
  lowHp?: Partial<Record<Preset, number>>;
  /** Food and prayer potions do nothing. */
  noConsumables?: true;
  /** Card lines about how it is fought. */
  notes?: string[];
}

// The generals come back after 150 ticks (their wiki infoboxes).
const gwd = (f: FightFacts): FightFacts => ({ bones: 4, respawn: 90, ...f, bring: [...(f.bring ?? []), { items: ['^ecumenical key$'], why: 'skips the kill count', spent: true }] });
const RECOIL_IMMUNE = ['artio', 'callisto', "calvar'ion", 'hespori', 'nex', 'the nightmare', "phosani's nightmare", 'skotizo', 'spindel', 'venenatis', "vet'ion", 'vorkath'];

const LOW: Bring = { items: ['^dwarven rock cake$', '^locator orb$'], why: "takes you down to the Hitpoints Dharok's set wants", onlyWith: "^dharok's greataxe" };

const FACTS: Record<string, FightFacts> = {
  // His listed supplies are a melee trip's: with magic he is frozen or kited, and hits far less.
  'general graardor': gwd({ minions: ['Sergeant Strongstack', 'Sergeant Grimspike'], alone: 'Sergeant Steelwill', run: 0.3, styleUse: { magic: 0.5 }, bring: [{ items: ['^hammer$'], why: 'opens the stronghold door', spent: true }] }),
  "kree'arra": gwd({
    minions: ['Flight Kilisa', 'Flockleader Geerin'],
    alone: 'Wingman Skree',
    bring: [
      { items: ['^mith grapple$'], why: 'to cross to the eyrie' },
      { items: ['^bronze crossbow$', '^iron crossbow$', '^steel crossbow$', '^mithril crossbow$', '^adamant crossbow$', '^rune crossbow$', '^dragon crossbow$', '^armadyl crossbow$', '^zaryte crossbow$'], why: 'fires the grapple', unless: 'crossbow' },
    ],
  }),
  // Demons leave ashes: no peaches.
  "k'ril tsutsaroth": gwd({ minions: ['Tstanon Karlak', "Zakl'n Gritch"], alone: 'Balfrug Kreeyath', bones: 0, run: 0.3 }),
  'commander zilyana': gwd({ minions: ['Starlight', 'Bree'], alone: 'Growler', run: 0.6, kited: true, notes: ['Keep moving: she hits every 1.2 seconds up close'] }),
  cerberus: { bring: [{ items: ['^spectral spirit shield$'], why: 'for the summoned souls: halves the prayer they drain', unless: 'spectral spirit shield' }] },
  // Protect from Melee blocks all she does: Dharok's at 1 Hitpoint is one of her usual setups.
  'giant mole': { run: 0.5, noThralls: 'a thrall can make her dig', lowHp: { experienced: 1, max: 1 }, bring: [LOW] },
  'maggot king': { bring: [{ items: ["^drakan's medallion$"], why: 'the way to Vampyrium' }, LOW], extra: [{ kind: 'antipoison', count: 1 }] },
  'duke sucellus': { run: 0.55 },
  'phantom muspah': { run: 0.5 },
  'the leviathan': {
    run: 0.45,
    cast: { book: 'ancient', why: 'a shadow spell stuns it out of its barrage', spells: [{ level: 52, spell: 'Shadow Rush', runes: { air: 1, chaos: 2, death: 2, soul: 1 } }] },
  },
  callisto: { run: 0.35 },
  artio: { run: 0.35 },
  venenatis: { run: 0.35 },
  spindel: { run: 0.35 },
  "calvar'ion": { run: 0.35 },
  'lizardman shaman': { run: 0.35 },
  // The six brothers and the chest (the money making guide's hour); its food is monkfish.
  barrows: {
    use: { kph: 12, food: 1.6, prayer: 0.5 },
    bring: [
      { items: ['^spade$'], why: 'digs into the mounds', missing: 'No spade: the mounds are dug into' },
      { items: ['^barrows teleport'], why: 'lands you at the mounds', spent: true },
      { items: ['^strange old lockpick'], why: 'opens the tunnel doors' },
    ],
  },
  // A cycle is all three, 90 seconds apart: food and prayer are our estimate from the bags its guides fill.
  dks: {
    use: { kph: 36, food: 0.5, prayer: 0.4 },
    bring: [
      { items: ['^pet rock$'], why: 'holds the first door open' },
      { items: ['^rune thrownaxe$'], why: 'opens the second door' },
    ],
    extra: [{ kind: 'antipoison', count: 1 }],
  },
  'king kurask': { noThralls: 'thralls do no damage to it' },
  'basilisk knight': { noThralls: "thralls can't be summoned in the Jormungand's Prison" },
  basilisk: { noThralls: "thralls can't be summoned in the Jormungand's Prison" },
  'doom of mokhaiotl': { noThralls: 'every hit sprays acid from delve 3 on, and a thrall hits a lot for little damage' },
};

// Slayer monsters' own equipment (each one's wiki page). A Slayer helmet stands in for the masks.
const HELM = '^(?!black).*slayer helmet';
const wear = (slot: Slot, items: string[], missing: string): FightFacts => ({ wear: [{ slot, items, missing }] });
const EYES = wear('shield', ["^v's shield$", '^mirror shield$'], 'Bring a mirror shield: its gaze drains your stats and hits hard without one');
const DUST = wear('head', [HELM, '^facemask$'], 'Wear a facemask or a Slayer helmet: its dust hits hard and drains you without one');
const SMELL = wear('head', [HELM, '^nose peg$'], 'Wear a nose peg or a Slayer helmet: its stench drains your stats without one');
const SCREAM = wear('head', [HELM, '^earmuffs$'], 'Wear earmuffs or a Slayer helmet: its scream drains your stats without them');
const HEAT = wear('feet', ['^boots of brimstone$', '^granite boots$', '^boots of stone$'], 'The Karuulm floor burns without boots of stone, brimstone or granite (the elite Kourend & Kebos Diary lifts it)');
const HORROR = wear('neck', ['^witchwood icon$'], 'No witchwood icon: pray Protect from Melee against its howl');
const ICY = wear('shield', ['^dragonfire (ward|shield)', '^ancient wyvern shield', '^(mind|elemental) shield$'], 'Bring a dragonfire, elemental or mind shield: its icy breath hits hard without one');
const finish = (items: string[], why: string, missing: string, count?: number): FightFacts => ({ bring: [{ items, why, missing, ...(count ? { count } : {}) }] });
const HAMMER = finish(['^rock (thrown)?hammer$'], 'finishes it off (not needed with the Slayer unlock)', 'It dies to a rock hammer unless you unlocked Gargoyle Smasher');
const SPRAY = finish(['^fungicide spray'], 'finishes it off', 'It only dies to a fungicide spray');
const COOL = finish(['^ice cooler$'], 'finishes it off, one each', 'It only dies to an ice cooler', 8);
const CHIME = finish(['^crystal chime$'], "it can't be hurt without it", "It can't be hurt without a crystal chime in your inventory");
const SLAYER: [string[], FightFacts][] = [
  [['basilisk', 'basilisk knight', 'basilisk youngling', 'basilisk sentinel', 'monstrous basilisk', 'cockatrice', 'cockathrice', 'moonlight cockatrice', 'the jormungand'], EYES],
  [['dust devil', 'choke devil', 'smoke devil', 'nuclear smoke devil', 'thermonuclear smoke devil'], DUST],
  [['aberrant spectre', 'abhorrent spectre', 'deviant spectre', 'repugnant spectre'], SMELL],
  [['banshee', 'twisted banshee', 'screaming banshee', 'screaming twisted banshee', 'venator'], SCREAM],
  [['wyrm', 'shadow wyrm', 'drake', 'guardian drake', 'hydra', 'colossal hydra', 'alchemical hydra'], HEAT],
  [['cave horror', 'cave abomination'], HORROR],
  [['skeletal wyvern', 'ancient wyvern', 'long-tailed wyvern', 'spitting wyvern', 'taloned wyvern', 'wyvern'], ICY],
  [['rune dragon', 'killerwatt'], wear('feet', ['^insulated boots$'], 'Wear insulated boots: its lightning hits much harder without them')],
  [['fever spider'], wear('hands', ['^slayer gloves$'], 'Wear Slayer gloves: its bite makes you ill without them')],
  [['wall beast'], wear('head', [HELM, '^spiny helmet$'], 'Wear a spiny or Slayer helmet: it grabs you without one')],
  [['sourhog'], wear('head', [HELM, '^reinforced goggles$'], 'Wear reinforced goggles or a Slayer helmet: its spit blinds you without them')],
  [['harpie bug swarm'], wear('shield', ['^lit bug lantern$'], "It can't be hurt without a lit bug lantern in your hand")],
  [['gargoyle', 'marble gargoyle', 'dusk', 'dawn'], HAMMER],
  [['zygomite', 'ancient zygomite'], SPRAY],
  [['desert lizard', 'lizard', 'small lizard', 'grimy lizard', 'sulphur lizard'], COOL],
  [['rockslug', 'giant rockslug'], finish(['^bag of salt$'], 'finishes it off, one each', 'It only dies to a bag of salt', 8)],
  [['warped tortoise'], CHIME],
  [['warped terrorbird'], { ...CHIME, ...SCREAM }],
];
for (const [names, f] of SLAYER) for (const n of names) FACTS[n] = { ...FACTS[n], ...f, ...(FACTS[n]?.bring ? { bring: [...FACTS[n].bring!, ...(f.bring ?? [])] } : {}) };
// It teleports out of the pile, and one frozen there stays there: smoke, never ice.
FACTS['abyssal demon'] = { ...FACTS['abyssal demon'], pile: 3, area: 'smoke' };
for (const n of ['skeleton (ape atoll)', 'maniacal monkey', 'monkey guard', 'juvenile custodian stalker', 'mature custodian stalker', 'elder custodian stalker']) FACTS[n] = { ...FACTS[n], chins: true };
// Only blood spells pay for the hits a crowd of them lands.
FACTS['tzhaar-ket'] = { ...FACTS['tzhaar-ket'], area: 'blood' };

// The Mage Arena II bosses: one god spell each (lib/dps/targets), at its best with Charge and the god's cape.
for (const [n, god] of [['justiciar zachariah', 'saradomin'], ['derwen', 'guthix'], ['porazdir', 'zamorak']])
  FACTS[n] = wear('cape', [`^imbued ${god} (max )?cape$`, `^${god} (max )?cape$`], `Wear a ${god[0].toUpperCase()}${god.slice(1)} cape: with Charge its spell hits half again as hard`);

// Yama's contracts (Yama/Strategies#Contracts and each contract's page). A contract is one attempt, so
// what a kill costs is about the bag its setups there fill: food, 4-dose restores, brews.
const contract = (name: string, f: FightFacts): FightFacts => ({
  ...f,
  bring: [{ items: name === 'acquisition' ? ['^contract of (catalyst|worm|shard) acquisition$'] : name === 'solo acquisition' ? ['^contract of (oathplate|harmony) acquisition$'] : [`^contract of ${name}$`], why: 'used up as the fight starts', spent: true, missing: 'No contract for this fight in your bank' }, ...(f.bring ?? [])],
});
const kill = (food: number, prayer: number, brew?: number): SupplyUse => ({ kph: 6, food, prayer, ...(brew ? { brew } : {}) });
const SURGE: Bring = { items: ['^surge potion'], why: 'a quarter of the special bar back' };
const JUDGE = 'The Judge prays against melee and ranged first, then against what you last hit with: take turns with magic and melee';
FACTS.yama = { notes: [JUDGE] };
const YAMA: Record<string, FightFacts> = {
  // Healing and prayer restored are halved: karambwans are eaten straight after the food.
  acquisition: { use: kill(12, 4), extra: [{ kind: 'karambwan', count: 5 }] },
  'solo acquisition': { use: kill(14, 5), extra: [{ kind: 'karambwan', count: 5 }] },
  'familiar acquisition': { noConsumables: true, bring: [SURGE], use: kill(0, 0) },
  // 1% every 4 ticks, and as much again as the damage you take.
  'forfeit breath': { energyDrain: 1 / 2.4, bring: [SURGE], use: kill(11, 4) },
  'glyphic attenuation': { use: kill(2, 7, 6) },
  'sensory clouding': { use: kill(11, 4, 2), bring: [SURGE] },
  'divine severance': { use: kill(16, 4) },
  // Fought at about 16 hitpoints or less: small heals to steer by, food only for the Judge.
  'bloodied blows': {
    use: kill(2, 2),
    bring: [
      { items: ['^locator orb$'], why: 'takes you down to 1 hitpoint for the first two phases' },
      { items: ['^dwarven rock cake'], why: 'brings your hitpoints down a little at a time' },
      { items: ['^guthix rest'], why: 'small heals that keep you alive and still low', count: 7 },
      { items: ['^snowy knight mix'], why: 'small heals between hits', count: 6 },
    ],
  },
};
for (const [n, f] of Object.entries(YAMA)) FACTS[`yama (${n})`] = { ...contract(n, f), notes: [JUDGE] };

for (const n of RECOIL_IMMUNE) FACTS[n] = { ...FACTS[n], noVengeance: true };

export function factsOf(name: string, variant?: string | null): FightFacts {
  const f = FACTS[variant ? `${name.toLowerCase()} (${variant})` : name.toLowerCase()] ?? FACTS[name.toLowerCase()] ?? {};
  return !f.noThralls && isThrallproof(name) ? { ...f, noThralls: 'thralls do no damage to it' } : f;
}
