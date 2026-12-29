// The ways the God Wars generals are fought: kited, held in place, face to face, or in a team with a
// tank. Facts from the OSRS Wiki's strategy pages and money making guides, in our own words. PURE.
//
// Each way says which styles and weapons it takes and what still hits you, so the setup that kills the
// most an hour picks the way too. A way the player picks on the card is built as asked.

import type { FightFacts } from './fights';
import type { ProfileRole, Style } from './types';

/** One attacker's hits on the player: the mean of one, what it rolls against, seconds between them. */
interface Hits {
  mean: number;
  kind: Style;
  every: number;
  /** The share of its attacks this is, or of the time it reaches you. Unset: all. */
  share?: number;
  /** Nothing stops it. */
  sure?: true;
  /** A bodyguard's: in a team it is on one of you. */
  guard?: true;
}

export interface FightWay extends ProfileRole {
  styles: Style[];
  /** The quickest attack it allows, in ticks: kiting needs the time between shots to move. */
  slowest?: number;
  /** The worn weapon has to be one of these (a name pattern). */
  weapon?: string;
  /** What has to be owned, by name pattern, unless the player picks it. */
  needs?: string[];
  /** Too much to ask of a learner. */
  skilled?: true;
  /** Only when nothing else can be done with what is owned. */
  last?: true;
  /** Only when picked. */
  asked?: true;
  /** What still hits you while the general is up. */
  hits: Hits[];
  /** Held by ice spells cast by hand, at the cost of the attacks spent casting. */
  ice?: true;
  /** Held by the Scorching bow's special attack. */
  bind?: true;
  /** Every hit made certain by a Soulflame horn. */
  horn?: true;
  /** Its armour turns more hits away than its style's usual. */
  tank?: true;
  facts?: Partial<FightFacts>;
}

/** How often a hit gets past what each style wears (ours: the published rolls with usual armour of each). */
const LANDS: Record<Style, Record<Style, number>> = {
  melee: { melee: 0.35, ranged: 0.35, magic: 0.75 },
  ranged: { melee: 0.3, ranged: 0.35, magic: 0.35 },
  magic: { melee: 0.7, ranged: 0.7, magic: 0.35 },
};
/** Justiciar and the like. */
const TANKED = 0.6;
/** Once the general is dead one bodyguard is prayed against and they die one by one: about half the rest's hits. */
const DYING = 0.5;
/** Bodyguard hits that prayer switches and stepping out of reach leave: where the money making guides' food comes out. */
const DODGED = 0.6;

/** Hitpoints lost a second, wearing one style's armour: while the general is up, and on its bodyguards after. */
export function takenBy(way: FightWay, worn: Style, team: number): { boss: number; guards: number } {
  const of = (h: Hits) => ((h.mean * (h.share ?? 1) * (h.sure ? 1 : LANDS[worn][h.kind] * (way.tank ? TANKED : 1))) / h.every) * (h.guard ? DODGED / team : 1);
  const sum = (l: Hits[]) => l.reduce((n, h) => n + of(h), 0);
  return { boss: sum(way.hits), guards: sum(way.hits.filter((h) => h.guard)) * DYING };
}

/** A bodyguard attacks every 5 ticks. */
const guard = (max: number, kind: Style, share?: number): Hits => ({ mean: max / 2, kind, every: 3, guard: true, ...(share ? { share } : {}) });
/** The melee bodyguard reaches someone on the move about half the time. */
const CHASING = 0.5;
/** Two hits, then under him: he attacks every 8 ticks, not 6. */
const UNDER = 4.8;

const SOLO = [1];
const GROUPS = [2, 3, 4, 5];
export const WAY_TEAMS = [1, 2, 3, 4, 5] as const;

const ICE: FightFacts['cast'] = {
  book: 'ancient',
  why: 'holds the boss still while you attack from range',
  spells: [
    { level: 94, spell: 'Ice Barrage', runes: { water: 6, death: 4, blood: 2 } },
    { level: 82, spell: 'Ice Blitz', runes: { water: 3, death: 2, blood: 2 } },
  ],
};

const solo = (key: string, label: string, styles: Style[], hits: Hits[], more: Partial<FightWay> = {}): FightWay => ({ key, label, teams: SOLO, split: {}, styles, hits, ...more });
const kite = (hits: Hits[], run: number, more: Partial<FightWay> = {}) => solo('kite', 'Kite', ['ranged', 'magic'], hits, { slowest: 3, facts: { run }, ...more });
const freeze = (hits: Hits[]) =>
  solo('freeze', 'Freeze', ['magic', 'ranged'], hits, { slowest: 3, ice: true, facts: { run: 0, cast: ICE }, notes: ['Attack from range while it is frozen, and cast again a few seconds after it breaks free: it can’t be frozen for 5 ticks'] });

/** What a tank wears, best first (the strategy pages' lists): defence before damage. */
const TANK_WEAR: FightFacts['wear'] = [
  { slot: 'head', items: ['^justiciar faceguard$', '^torva full helm$', '^neitiznot faceguard$', '^serpentine helm$', "^verac's helm", "^guthan's helm", '^helm of neitiznot$'], missing: '' },
  { slot: 'body', items: ['^justiciar chestguard$', '^torva platebody$', '^masori body \\(f\\)$', '^bandos chestplate$', "^guthan's platebody", "^karil's leathertop", "^black d'hide body$"], missing: '' },
  { slot: 'legs', items: ['^justiciar legguards$', '^torva platelegs$', '^bandos tassets$', "^verac's plateskirt", "^guthan's chainskirt", "^black d'hide chaps$"], missing: '' },
  { slot: 'neck', items: ['^amulet of blood fury$', '^amulet of fury'], missing: '' },
  { slot: 'shield', items: ['^elysian spirit shield$', '^spectral spirit shield$', '^dragonfire shield$', '^crystal shield$', 'defender$'], missing: '' },
];

const WAYS: Record<string, FightWay[]> = {
  'general graardor': [
    kite([guard(15, 'magic'), guard(15, 'melee', CHASING)], 0.5, { skilled: true, notes: ['Kite him: he only attacks when you are in reach, so shoot, run and shoot again. Pray against missiles for the ranged bodyguard'] }),
    freeze([guard(15, 'magic'), guard(15, 'melee', CHASING)]),
    solo('face', 'Face tank', ['melee'], [{ mean: 25, kind: 'ranged', every: UNDER, share: 1 / 3 }, guard(21, 'ranged'), guard(15, 'magic')], {
      facts: { run: 0 },
      notes: ['Pray against melee, hit twice, then step under him: that costs him every other attack'],
    }),
    {
      key: 'damage', label: 'Damage', teams: GROUPS, split: {}, styles: ['melee', 'ranged', 'magic'], facts: { run: 0 },
      hits: [guard(15, 'magic'), guard(15, 'melee')],
      notes: ['Let the tank hit first, and pray against missiles: his slam reaches the whole room'],
    },
    {
      key: 'tank', label: 'Tank', teams: GROUPS, split: {}, styles: ['melee'], asked: true, tank: true, facts: { run: 0, wear: TANK_WEAR },
      hits: [{ mean: 25, kind: 'ranged', every: UNDER, share: 1 / 3 }, guard(21, 'ranged'), guard(15, 'magic')],
      notes: ['You hold him: hit first, pray against melee, and step under him after every second hit'],
    },
  ],
  "k'ril tsutsaroth": [
    solo('bind', 'Bind (Scorching bow)', ['ranged'], [guard(16, 'magic'), guard(15, 'melee', CHASING)], {
      weapon: '^scorching bow$', needs: ['^scorching bow$'], bind: true, facts: { run: 0 },
      notes: ['Scorching bow special attack first: it binds him for 12 seconds even when it misses. Six shots, then again'],
    }),
    kite([guard(16, 'magic'), guard(15, 'melee', CHASING)], 0.5, { skilled: true, notes: ['Kite him: his swipe only lands up close. Pray against missiles for the ranged bodyguard'] }),
    freeze([guard(16, 'magic'), guard(15, 'melee', CHASING)]),
    solo('face', 'Face tank', ['melee'], [{ mean: 20, kind: 'magic', every: UNDER, share: 1 / 3 }, { mean: 42, kind: 'melee', every: UNDER, share: 2 / 27, sure: true }, guard(16, 'magic'), guard(21, 'ranged')], {
      facts: { run: 0 },
      notes: ['Pray against melee and stay above 50 Hitpoints: his slam goes through it for up to 49 and halves your prayer'],
    }),
    {
      key: 'damage', label: 'Damage', teams: GROUPS, split: {}, styles: ['melee', 'ranged', 'magic'], facts: { run: 0 },
      hits: [guard(21, 'ranged'), guard(15, 'melee')],
      notes: ['Let the tank hit first: his attacks only land on whoever he is on'],
    },
    {
      key: 'tank', label: 'Tank', teams: GROUPS, split: {}, styles: ['melee'], asked: true, tank: true, facts: { run: 0, wear: TANK_WEAR },
      hits: [{ mean: 23, kind: 'melee', every: UNDER, share: 2 / 3 }, guard(21, 'ranged'), guard(15, 'melee')],
      notes: ['You hold him: pray against magic, which also stops his slam through prayer, and let your armour take the swipes'],
    },
  ],
  'commander zilyana': [
    kite([guard(16, 'ranged')], 0.6, { notes: ['Keep moving: she hits every 1.2 seconds up close'] }),
    freeze([guard(16, 'ranged'), guard(15, 'melee', CHASING)]),
    solo('face', 'Face tank', ['melee'], [{ mean: 15, kind: 'magic', every: 1.2, share: 1 / 2 }, guard(16, 'ranged'), guard(16, 'magic')], {
      last: true, facts: { run: 0 },
      notes: ['She hits every 1.2 seconds up close: kiting her with any bow or crossbow is far safer'],
    }),
    {
      key: 'damage', label: 'Damage', teams: GROUPS, split: {}, styles: ['ranged', 'magic'], slowest: 3, facts: { run: 0.3 },
      hits: [guard(16, 'ranged'), guard(15, 'melee', CHASING)],
      notes: ['Whoever she chases runs, and she turns to someone else when she can’t reach them: no tank needed'],
    },
  ],
  // He flies and hits the whole room: nothing kites or holds him.
  "kree'arra": [
    {
      key: 'horn', label: 'Halberd and horn', teams: [2, 3], split: {}, styles: ['melee'], weapon: '^noxious halberd$', needs: ['^noxious halberd$', '^soulflame horn$'], horn: true,
      hits: [{ mean: 10.5, kind: 'ranged', every: 3, share: 1 / 2 }, guard(15, 'melee'), guard(16, 'magic')],
      facts: {
        bring: [
          { items: ['^soulflame horn$'], why: 'special attack before each halberd hit: that hit can’t miss, for everyone beside you', missing: 'No Soulflame horn: someone in the team has to bring one' },
          { items: ['^lightbearer$'], why: 'worn between kills: the special bar fills twice as fast' },
        ],
      },
      notes: ['Stand together under him, blow the horn, hit, step back under. One horn each: a bar is four hits in a duo, two in a trio'],
    },
    {
      key: 'range', label: 'Range or mage', teams: WAY_TEAMS as unknown as number[], split: {}, styles: ['ranged', 'magic', 'melee'],
      hits: [{ mean: 10.5, kind: 'ranged', every: 3, share: 1 / 2 }, guard(15, 'melee', CHASING), guard(16, 'magic')],
      notes: ['Pray against missiles throughout and step under him after every attack: he hits less often'],
    },
  ],
};

export const waysOf = (name: string): FightWay[] => WAYS[name.toLowerCase()] ?? [];

// ── What a kill costs ────────────────────────────────────────────────────────────────────────

/** Hitpoints of food the general and the bodyguards drop, a kill (their drop tables). */
const DROPS: Record<string, number> = { "kree'arra": 20, "k'ril tsutsaroth": 20, 'general graardor': 15 };
/** The altar in each room gives all prayer back every 10 minutes, out of combat. */
const ALTAR_SECONDS = 600;
/** Prayer is on before the first hit and through the walks between bodyguards. */
const PRAYED = 1.1;
const POINTS = { overhead: 12, best: 24, lesser: 12 };

export interface WayCost {
  /** Hitpoints to put back, and prayer points to drink, a kill. */
  hp: number;
  prayer: number;
}

export function wayCost(name: string, way: FightWay, w: { style: Style; team: number; boss: number; guards: number; cycle: number; prayerLevel: number; prayerBonus: number; topPrayer: boolean }): WayCost {
  const hit = takenBy(way, w.style, w.team);
  const drain = (POINTS.overhead + (w.topPrayer ? POINTS.best : POINTS.lesser)) / (60 + 2 * Math.max(0, w.prayerBonus)) / 0.6;
  return {
    hp: Math.max(0, hit.boss * w.boss + hit.guards * w.guards - (DROPS[name.toLowerCase()] ?? 0) / w.team),
    prayer: Math.max(0, drain * PRAYED * (w.boss + w.guards) - (w.prayerLevel * w.cycle) / ALTAR_SECONDS),
  };
}

/** Kills are slower by the attacks spent on ice: `lands` a cast, `ticks` each, against how long one holds. */
export function iceSlows(lands: number, ticks: number, barrage: boolean): number {
  const casts = 1 / Math.max(0.05, lands);
  const held = (barrage ? 32 : 24) + 5;
  return 1 + (casts * ticks) / held;
}

/** Certain hits a kill the team's horns pay for: a bar each, filling twice as fast between kills with a Lightbearer. */
export const hornHits = (team: number, cycle: number, lightbearer: boolean): number => (team * Math.min(100, (100 * cycle * (lightbearer ? 2 : 1)) / 300)) / (25 * (team - 1));
