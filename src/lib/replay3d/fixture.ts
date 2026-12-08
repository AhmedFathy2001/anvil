/**
 * A small synthetic replay for trying the 3D viewer without a database or a login
 * (/replay/0/3d?fixture=1, development only), 12 ticks in Lumbridge castle courtyard: the player in
 * iron armour casts Wind Strike at a goblin walking up to him (cast graphic, projectile, impact
 * graphic, hitsplats, health bars), the goblin fights back, another player runs past and a cow
 * wanders. The player's interface (items, prayers, orbs, xp
 * drops) rides along in frame element 5. Ids are from cache 2778.
 */
import type { ReplayActor } from './planner';
import type { Replay3D } from './index';

const T = 128;
type Opts = { anim?: number; pose?: number; spot?: number; hp?: [number, number] };
/** [key, npcId, x, y (1/128 tile), facing, anim, pose, spotAnim, hpRatio, hpScale] */
const actor = (key: string, npcId: number, tx: number, ty: number, facing: number, o: Opts = {}): ReplayActor => [
  key,
  npcId,
  tx * T + 64,
  ty * T + 64,
  facing,
  o.anim ?? -1,
  o.pose ?? 808,
  o.spot ?? -1,
  o.hp?.[0] ?? -1,
  o.hp?.[1] ?? 0,
];

const GOBLIN = 3029;
const COW = 2790;
// Seqs: player idle 808, run 824, Wind Strike cast 711, kick 423, block 424; goblin idle 6181, walk
// 6180, attack 6184, block 6183; cow idle 5852, walk 5848. Spotanims: Wind Strike cast 90, missile 91,
// impact 92. Hitsplats: 16 damage, 12 block (the local player's).
const goblinPath: [number, number, number][] = [
  [3227, 3220, 512],
  [3226, 3219, 512],
  [3225, 3219, 512],
  [3224, 3218, 512],
  [3223, 3218, 512],
];
const cowPath: [number, number][] = [
  [3219, 3214],
  [3219, 3214],
  [3219, 3215],
  [3219, 3216],
  [3218, 3216],
  [3217, 3216],
];

function tick(i: number): ReplayActor[] {
  const out: ReplayActor[] = [];
  // The player.
  const meHp: [number, number] | undefined = i >= 6 ? [i >= 10 ? 26 : 28, 30] : undefined;
  if (i === 1) out.push(actor('me', -1, 3222, 3218, 1536, { anim: 711, spot: 90 }));
  else if (i === 6 || i === 10) out.push(actor('me', -1, 3222, 3218, 1536, { anim: 424, hp: meHp }));
  else if (i === 8) out.push(actor('me', -1, 3222, 3218, 1536, { anim: 423, hp: meHp }));
  else out.push(actor('me', -1, 3222, 3218, i === 0 ? 0 : 1536, { hp: meHp }));
  // Another player runs west past the courtyard, then stands.
  const px = Math.max(3214, 3221 - i * 2);
  out.push(actor('p12', -1, px, 3221, 512, { pose: px > 3214 ? 824 : 808 }));
  // The goblin walks up, is struck, and fights.
  const g = goblinPath[Math.min(i, goblinPath.length - 1)];
  const gHp: [number, number] | undefined = i >= 3 ? [i >= 8 ? 15 : 22, 30] : undefined;
  const walking = i < goblinPath.length - 1;
  const gAnim = i === 6 || i === 10 ? 6184 : i === 8 ? 6183 : -1;
  out.push(actor('n101', GOBLIN, g[0], g[1], g[2], { pose: walking ? 6180 : 6181, anim: gAnim, spot: i === 3 ? 92 : -1, hp: gHp }));
  // The cow wanders, and leaves for the last two ticks.
  if (i < 10) {
    const c = cowPath[Math.min(i, cowPath.length - 1)];
    const n = cowPath[Math.min(i + 1, cowPath.length - 1)];
    const moving = c[0] !== n[0] || c[1] !== n[1];
    out.push(actor('n102', COW, c[0], c[1], n[1] > c[1] ? 1024 : n[0] < c[0] ? 512 : 1024, { pose: moving ? 5848 : 5852 }));
  }
  return out;
}

const hits: Record<number, [string, number, number][]> = {
  3: [['n101', 8, 16]],
  6: [['me', 2, 16]],
  8: [['n101', 7, 16]],
  10: [
    ['me', 0, 12],
    ['me', 2, 16],
  ],
};
const shots: Record<number, unknown[][]> = {
  1: [[91, 'me', 'n101', 3222, 3218, 3226, 3219, 56]],
};

/**
 * The player's interface (frame element 5): the full state on the first tick, then only what changed.
 * Stacks show the three stack-number colours (coins in millions, fire runes in thousands, the rest
 * plain), a banknote, worn iron gear, Protect from Melee and Piety on, then the fight's xp drops and hits on the orbs.
 */
const UI: Record<number, Record<string, unknown>> = {
  0: {
    inv: [995, 12_345_678, 385, 1, 385, 1, 385, 1, 2434, 1, 560, 2000, 554, 150_000, 380, 50, 1333, 1, 4151, 1, 12006, 1, 6585, 1, ...Array(16 * 2).fill(-1)],
    eq: [1153, 1, -1, 0, 1704, 1, 1323, 1, 1115, 1, 1191, 1, -1, 0, 1067, 1, -1, 0, -1, 0, -1, 0, -1, 0, 2550, 1, 882, 150],
    pray: (1 << 14) | (1 << 26),
    orbs: [72, 99, 43, 70, 86, 100],
  },
  // Ate a lobster before the fight.
  2: { orbs: [80, 99, 42, 70, 86, 100], inv: [995, 12_345_678, -1, 0, 385, 1, 385, 1, 2434, 1, 560, 2000, 554, 150_000, 380, 50, 1333, 1, 4151, 1, 12006, 1, 6585, 1] },
  // Wind Strike lands: magic and hitpoints xp; Piety goes off.
  3: { xp: [6, 22, 3, 10], orbs: [80, 99, 41, 70, 85, 75], pray: 1 << 14 },
  6: { orbs: [78, 99, 40, 70, 86, 75] },
  // The kick lands.
  8: { xp: [2, 28, 3, 9] },
  10: { orbs: [76, 99, 39, 70, 87, 75] },
};

export const FIXTURE_REPLAY: Replay3D = {
  v: 1,
  frames: Array.from({ length: 12 }, (_, i) => {
    const f: Replay3D['frames'][number] = [i * 600, 0, tick(i), hits[i] ?? [], shots[i] ?? []];
    if (UI[i]) f.push(UI[i]);
    return f;
  }),
  looks: {
    // head, cape, amulet, weapon, torso, shield, arms, legs, hair, hands, boots, jaw; gender; colours
    me: [2048 + 1153, 0, 0, 2048 + 1323, 2048 + 1115, 2048 + 1191, 0, 2048 + 1067, 0, 256 + 33, 256 + 42, 0, 0, 0, 0, 0, 0, 0],
    p12: [0, 0, 0, 0, 256 + 18, 0, 256 + 26, 256 + 36, 256 + 0, 256 + 33, 256 + 42, 256 + 10, 0, 3, 5, 2, 1, 0],
  },
};
