/**
 * A small synthetic replay for trying the 3D viewer without a database or a login
 * (/replay/0/3d?fixture=1, development only): the player in Lumbridge castle courtyard in iron armour,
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

export const FIXTURE_REPLAY: Replay3D = {
  v: 1,
  frames: [
    [
      0,
      0,
      [
        actor('me', -1, 3222, 3218, 0),
        actor('p12', -1, 3220, 3220, 1536),
        actor('n101', 3029, 3225, 3220, 512),
        actor('n102', 2790, 3219, 3215, 1024),
      ],
      [],
      [],
    ],
  ],
  looks: {
    // head, cape, amulet, weapon, torso, shield, arms, legs, hair, hands, boots, jaw; gender; colours
    me: [512 + 1153, 0, 0, 512 + 1323, 512 + 1115, 512 + 1191, 0, 512 + 1067, 0, 256 + 33, 256 + 42, 0, 0, 0, 0, 0, 0, 0],
    p12: [0, 0, 0, 0, 256 + 18, 0, 256 + 26, 256 + 36, 256 + 0, 256 + 33, 256 + 42, 256 + 10, 0, 3, 5, 2, 1, 0],
  },
};
