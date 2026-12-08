/**
 * A small synthetic replay for trying the 3D viewer without a database or a login
 * (/replay/0/3d?fixture=1, development only): the player in Lumbridge castle courtyard in iron armour (with an interface: items, prayers, orbs, xp drops),
 * another player in plain body kit, a goblin and a cow. Ids are from cache 2778.
 */
import type { ReplayActor } from './planner';
import type { Replay3D } from './index';

const T = 128;
/** [key, npcId, x, y (1/128 tile), facing, anim, pose, spotAnim, hpRatio, hpScale] */
const actor = (key: string, npcId: number, tx: number, ty: number, facing: number): ReplayActor => [
  key,
  npcId,
  tx * T + 64,
  ty * T + 64,
  facing,
  -1,
  808,
  -1,
  -1,
  0,
];

const ACTORS: ReplayActor[] = [
  actor('me', -1, 3222, 3218, 0),
  actor('p12', -1, 3220, 3220, 1536),
  actor('n101', 3029, 3225, 3220, 512),
  actor('n102', 2790, 3219, 3215, 1024),
];

/**
 * The player's interface (frame element 5): the full state on the first tick, then only what changed.
 * Stacks show the three stack-number colours (coins in millions, fire runes in thousands, the rest
 * plain), a banknote, worn iron gear, Protect from Melee and Piety on, and xp drops on ticks 2 and 4.
 */
const UI: Record<number, Record<string, unknown>> = {
  0: {
    inv: [995, 12_345_678, 385, 1, 385, 1, 385, 1, 2434, 1, 560, 2000, 554, 150_000, 380, 50, 1333, 1, 4151, 1, 12006, 1, 6585, 1, ...Array(16 * 2).fill(-1)],
    eq: [1153, 1, -1, 0, 1704, 1, 1323, 1, 1115, 1, 1191, 1, -1, 0, 1067, 1, -1, 0, -1, 0, -1, 0, -1, 0, 2550, 1, 882, 150],
    pray: (1 << 14) | (1 << 26),
    orbs: [72, 99, 43, 70, 86, 100],
  },
  2: { xp: [2, 120, 3, 40], orbs: [80, 99, 42, 70, 86, 100], inv: [995, 12_345_678, -1, 0, 385, 1, 385, 1, 2434, 1, 560, 2000, 554, 150_000, 380, 50, 1333, 1, 4151, 1, 12006, 1, 6585, 1] },
  4: { xp: [2, 96, 3, 32], orbs: [80, 99, 41, 70, 85, 75], pray: 1 << 14 },
};

export const FIXTURE_REPLAY: Replay3D = {
  v: 1,
  frames: Array.from({ length: 8 }, (_, i) => {
    const f: Replay3D['frames'][number] = [i * 600, 0, ACTORS, [], []];
    if (UI[i]) f.push(UI[i]);
    return f;
  }),
  looks: {
    // head, cape, amulet, weapon, torso, shield, arms, legs, hair, hands, boots, jaw; gender; colours
    me: [512 + 1153, 0, 0, 512 + 1323, 512 + 1115, 512 + 1191, 0, 512 + 1067, 0, 256 + 33, 256 + 42, 0, 0, 0, 0, 0, 0, 0],
    p12: [0, 0, 0, 0, 256 + 18, 0, 256 + 26, 256 + 36, 256 + 0, 256 + 33, 256 + 42, 256 + 10, 0, 3, 5, 2, 1, 0],
  },
};
