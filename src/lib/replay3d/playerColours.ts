/**
 * Player body colours: the recolour tables the game client applies to a player's merged model for the
 * five body colour indexes (hair, torso, legs, feet, skin) a `looks` entry carries.
 *
 * Source: read out of the client itself (RuneLite's injected-client 1.13.9, the static initialiser of
 * the class behind PlayerComposition: two "find" lists and two "replace" tables), not derived, so the
 * newer colours (hair up to 29, torso/legs up to 28, skin up to 13) match the game. The first pair is
 * the long-standing one (the 2004 client's tables, extended); the second recolours a second shade for
 * hair and torso. Values are 16-bit HSL colours, written unsigned here (the client keeps them as Java
 * shorts).
 */
import type { ModelData } from './rs/model/ModelData';

const u = (list: number[]) => list.map((v) => v & 0xffff);

/** The colour each body part's kit is drawn in by default (replaced by the chosen colour). */
export const BODY_FIND: readonly number[] = u([6798, 8741, 25238, 4626, 4550]);

export const BODY_REPLACE: readonly (readonly number[])[] = [
  u([6798, 107, 10283, 16, 4797, 7744, 5799, 4634, -31839, 22433, 2983, -11343, 8, 5281, 10438, 3650, -27322, -21845, 200, 571, 908, 21830, 28946, -15701, -14010, -22122, 937, 8130, -13422, 30385]),
  u([8741, 12, -1506, -22374, 7735, 8404, 1701, -27106, 24094, 10153, -8915, 4783, 1341, 16578, -30533, 25239, 8, 5281, 10438, 3650, -27322, -21845, 200, 571, 908, 21830, 28946, -15701, -14010]),
  u([25238, 8742, 12, -1506, -22374, 7735, 8404, 1701, -27106, 24094, 10153, -8915, 4783, 1341, 16578, -30533, 8, 5281, 10438, 3650, -27322, -21845, 200, 571, 908, 21830, 28946, -15701, -14010]),
  u([4626, 11146, 6439, 12, 4758, 10270]),
  u([4550, 4537, 5681, 5673, 5790, 6806, 8076, 4574, 17050, 0, 127, -31821, -17991, 918]),
];

/** The second shade recoloured for hair and torso (-1: none). */
export const BODY_FIND_2: readonly number[] = [-10304 & 0xffff, 9104, -1, -1, -1];

export const BODY_REPLACE_2: readonly (readonly number[])[] = [
  u([6554, 115, 10304, 28, 5702, 7756, 5681, 4510, -31835, 22437, 2859, -11339, 16, 5157, 10446, 3658, -27314, -21965, 472, 580, 784, 21966, 28950, -15697, -14002, -22116, 945, 8144, -13414, 30389]),
  u([9104, 10275, 7595, 3610, 7975, 8526, 918, -26734, 24466, 10145, -6882, 5027, 1457, 16565, -30545, 25486, 24, 5392, 10429, 3673, -27335, -21957, 192, 687, 412, 21821, 28835, -15460, -14019]),
  [],
  [],
  [],
];

/** The (from, to) recolours a set of body colour indexes makes, in the order the client applies them. */
export function bodyRecolours(colours: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < 5; i++) {
    const c = colours[i] ?? 0;
    if (c < 0) continue;
    if (c < BODY_REPLACE[i].length) out.push([BODY_FIND[i], BODY_REPLACE[i][c]]);
    if (BODY_FIND_2[i] !== -1 && c < BODY_REPLACE_2[i].length) out.push([BODY_FIND_2[i], BODY_REPLACE_2[i][c]]);
  }
  return out.filter(([a, b]) => a !== b);
}

/** Applies a look's body colours to its merged (unlit) model. */
export function applyBodyColours(md: ModelData, colours: readonly number[]): void {
  for (const [from, to] of bodyRecolours(colours)) md.recolor(from, to);
}
