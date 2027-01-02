// Tombs of Amascut: each path's boss and the Wardens. Facts from the OSRS Wiki, our own wording:
//   https://oldschool.runescape.wiki/w/Tombs_of_Amascut/Strategies (and each boss's page)
//
// The reference: magic worn (Tumeken's shadow is far stronger inside the raid: the DPS engine applies
// ×4), with switches by job:
// - ranged: Zebak (the Twisted bow leads, magic only with the Shadow; his melee hits hardest and
//   bleeds), Tumeken's Warden in P2 (it prays melee and magic) and the obelisk's stand-in.
// - melee: Ba-Ba and Kephri (stab is their lowest; meleeing Ba-Ba stops her boulders early, Kephri
//   resists ranged and magic), the core in P2 (every hit is a max hit) and Wardens P3 (weaker to
//   melee and ranged; its energy siphons are melee-only).
// - Akkha: magic (his magic defence is +10), and a second style since he prays against the one he
//   uses. The obelisk: magic or ranged (it resists melee).
// - Specs: whichever of the player's save the most (../raidSpecs). No hammers:
//   every boss's drains stop early (10 to 40 levels). On the core each hit of a spec is a max hit.
// - The raid's own supplies come in one stackable bag: a potion finished on the way makes its room.
// - Raid level: every 5 levels add 2% to the bosses' hitpoints and defence (lib/tripCheck raidScaled).

import type { BossProfile } from '../types';

/** The raid levels offered (copied from lib/tripRaidLevel, which reads the database). */
export const TOA_RAID_LEVELS = [0, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600] as const;

export const TOA: BossProfile = {
  key: 'toa',
  name: 'Tombs of Amascut',
  sources: ['https://oldschool.runescape.wiki/w/Tombs_of_Amascut/Strategies'],
  modes: [{ key: 'raidLevel', label: 'Raid level', default: 300, values: TOA_RAID_LEVELS }],
  team: { default: 1, sizes: [1, 2, 3, 4, 5, 6, 7, 8], scale: 'toa' },
  phases: [
    { key: 'baba', name: 'Ba-Ba', monster: 'Ba-Ba', share: 1, allowed: ['melee', 'ranged', 'magic'], use: ['melee'] },
    // Her shield goes down twice before her own hitpoints show; each time the swarms put it back.
    { key: 'kephri', name: 'Kephri', monster: 'Kephri#Shielded', share: 2, allowed: ['melee', 'ranged', 'magic'], tags: ['kalphite'], use: ['melee'] },
    { key: 'kephri-end', name: 'Kephri (no shield)', monster: 'Kephri#Aggressive', share: 1, allowed: ['melee', 'ranged', 'magic'], tags: ['kalphite'], use: ['melee'] },
    // Any hit kills one, so only the weapon's speed counts. About 40 of the 52 are worth a shot.
    { key: 'swarms', name: 'Kephri’s swarms', monster: 'Scarab Swarm (Tombs of Amascut)', share: 40, allowed: ['ranged', 'magic'], alwaysMaxHit: true, maxHitCap: 10, fixedHp: true, raidHp: 0, entries: 2, use: ['swarms', 'ranged', 'main'] },
    { key: 'zebak', name: 'Zebak', monster: 'Zebak#Normal', share: 1, allowed: ['ranged', 'magic'], specStyles: ['melee'], use: ['ranged', 'main'] },
    { key: 'akkha', name: 'Akkha', monster: 'Akkha', share: 1, allowed: ['melee', 'ranged', 'magic'], minStyles: 2, entries: 4, use: ['main', 'ranged', 'melee'] },
    { key: 'akkha-shadows', name: 'Akkha’s shadows', monster: "Akkha's Shadow", share: 4, allowed: ['melee', 'ranged', 'magic'], use: ['main', 'ranged'] },
    // A fifth of his hitpoints come back, and he prays against magic and ranged at once.
    { key: 'akkha-end', name: 'Akkha’s final stand', monster: 'Akkha', share: 0.2, allowed: ['melee'], immune: ['ranged', 'magic'], use: ['melee'] },
    { key: 'p1', name: 'Wardens P1 (obelisk)', monster: 'Obelisk (Tombs of Amascut)', asName: 'Obelisk', share: 1, allowed: ['ranged', 'magic'], specStyles: ['melee'], use: ['main', 'ranged'] },
    // Two or three times: the shield down, then the core out. Players steer for Elidinis' Warden, the easier one.
    { key: 'p2-tumeken', name: "Wardens P2 (Tumeken's)", monster: "Tumeken's Warden#Active", share: 0.5, allowed: ['ranged'], immune: ['melee', 'magic'], required: ['ranged'], accuracyDamage: true, use: ['ranged'] },
    { key: 'p2-elidinis', name: "Wardens P2 (Elidinis')", monster: "Elidinis' Warden#Active", share: 2, allowed: ['magic'], immune: ['melee', 'ranged'], required: ['magic'], accuracyDamage: true, entries: 2, use: ['main'] },
    // The core passes five times its damage on to the Warden's 4,500.
    { key: 'p2-core', name: 'Wardens P2 (core)', monster: "Tumeken's Warden#Active", stats: { hp: 900 }, raidHp: 0.25, share: 1, allowed: ['melee'], required: ['melee'], alwaysMaxHit: true, size: 1, entries: 3, use: ['core', 'melee'] },
    { key: 'p3', name: 'Wardens P3', monster: "Tumeken's Warden#Damaged", share: 0.95, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'ranged', 'main'] },
    { key: 'p3-enrage', name: 'Wardens P3 (enraged)', monster: "Tumeken's Warden#Enraged", share: 0.25, allowed: ['melee', 'ranged', 'magic'], use: ['melee', 'ranged', 'main'] },
  ],
  main: ['magic'],
  jobs: [
    { key: 'main', label: 'Magic', style: 'main', ref: "Tumeken's shadow" },
    { key: 'ranged', label: 'Ranged', style: 'ranged', phases: ['p2-tumeken', 'zebak'], ref: 'Twisted bow', required: true, missing: "No ranged weapon: Tumeken's Warden in P2 takes nothing else" },
    { key: 'melee', label: 'Melee', style: 'melee', phases: ['p2-core', 'kephri', 'kephri-end', 'baba', 'akkha-end', 'p3', 'p3-enrage'], ref: "Osmumten's fang", required: true, missing: 'No melee weapon: the Wardens’ core takes nothing else' },
    // (The Soulreaper axe is still building its stacks when the core goes back in.)
    { key: 'swarms', label: 'Fast shots for Kephri’s swarms', style: 'ranged', phases: ['swarms'], optional: true, pieces: { learner: 0, experienced: 0, max: 0 } },
    { key: 'core', label: 'Fast hits on the core', style: 'melee', weapons: ['^(?!soulreaper)'], phases: ['p2-core'], optional: true, pieces: { learner: 0, experienced: 0, max: 0 } },
  ],
  rules: [],
  thralls: true,
  // A practised player's bag on a high raid level: one of each, the rest from the raid's own supplies.
  raidSupplies: [
    { kind: 'combat', count: 1 },
    { kind: 'antipoison', count: 1 },
    { kind: 'brew', count: 1 },
    { kind: 'restore', count: 1 },
  ],
  // Clearing a boss fills the special bar: each one's specs are worked out on a bar of its own.
  specRooms: [
    { name: 'Ba-Ba', phases: ['baba'] },
    { name: 'Kephri', phases: ['kephri', 'kephri-end'] },
    { name: 'Zebak', phases: ['zebak'] },
    { name: 'Akkha', phases: ['akkha', 'akkha-shadows', 'akkha-end'] },
    { name: 'the Wardens', phases: ['p1', 'p2-core', 'p3', 'p3-enrage'] },
  ],
  // The hammers drain by a share, and these bosses' drains stop after a few levels: the guides only bring one
  // for a team with a Soulflame horn. The demonbane swords' small drains are no use here either.
  specNever: ['^elder maul', '^dragon warhammer', '^(ember|arc|dark)light'],
  boosts: { melee: 'salts_melee', ranged: 'salts_ranged', magic: 'salts_magic' },
  // The guides' bags: 11 to 20 slots of gear, the rest brews, restores, one combat boost and a cure.
  presets: {
    learner: {
      switchBudget: 11,
      specs: 2,
      slotWorth: 10,
      kitPieces: { ranged: 2, melee: 3, magic: 0 },
      supplies: [
        { kind: 'combat', count: 1 },
        { kind: 'antipoison', count: 1 },
        { kind: 'brew', count: 8, fill: true },
        { kind: 'restore', count: 7, fill: true },
        { kind: 'food', count: 2, fill: true },
      ],
    },
    experienced: {
      switchBudget: 16,
      specs: 3,
      slotWorth: 5,
      lightbearer: true,
      kitPieces: { ranged: 5, melee: 6, magic: 0 },
      supplies: [
        { kind: 'combat', count: 1 },
        { kind: 'antipoison', count: 1 },
        { kind: 'brew', count: 5, fill: true },
        { kind: 'restore', count: 5, fill: true },
        { kind: 'food', count: 1, fill: true },
      ],
    },
    max: {
      switchBudget: 18,
      specs: 3,
      slotWorth: 3,
      lightbearer: true,
      kitPieces: { ranged: 6, melee: 7, magic: 0 },
      supplies: [
        { kind: 'combat', count: 1 },
        { kind: 'antipoison', count: 1 },
        { kind: 'brew', count: 4, fill: true },
        { kind: 'restore', count: 5, fill: true },
      ],
    },
  },
  notes: ['The path puzzles, Kephri’s larger scarabs and the P3 energy siphons are not modelled.'],
};
