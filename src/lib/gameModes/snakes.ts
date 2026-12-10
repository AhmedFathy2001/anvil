// Shortcuts and skulls (rules.snakes): the pure rules. A road of steps, one tile each, in board order.
// No database: the tick (lib/gameModes/snakesDb), the board and the tests share every answer here.
//
// How it plays: every team starts before step 1. Finish the tile on your step and your team rolls a
// die (by itself, or the captain presses Roll), then walks that many steps. Some steps are JUMP
// SQUARES: roll onto a shortcut (fairy ring, spirit tree, glider, agility shortcut) and you jump up
// the road; roll onto a skull (Count Draynor, a PKer, the green dragons, Jad, Zuk) and you are knocked
// back. Jumps are dice landings, never tile tasks: the copy says "rolled onto Zuk", never "died to".
// Every jump square still has a tile under it, played once its jump is used up or no longer works for
// the team. A tile the team already finished rolls again straight away. First past the end wins.

import type { SnakesJump, SnakesJumpKind, SnakesRules } from '@/lib/gameModes/rules';
import { wikiImageUrl } from '@/lib/assetUrls';

export const SNAKES_HOW_TO_PLAY = 'Finish the tile on your step, roll, walk on. Roll onto a shortcut to jump ahead, onto a skull and you are knocked back.';

export const SNAKES_MIN_STEPS = 20;

/** A 320px wiki thumbnail through our cache (lib/assetUrls); the big pictures are only ever shown small. */
const thumb = (file: string) => wikiImageUrl(`thumb/${file}/320px-${file}`);

export interface JumpKindInfo {
  /** As it reads in a sentence: "the fairy ring", "TzKal-Zuk". */
  name: string;
  /** Short label for a chip or a sign. */
  short: string;
  up: boolean;
  /** 'tele': a portal at both ends. 'ride': carried over the steps between. 'mob': a knock-back. */
  how: 'tele' | 'ride' | 'mob';
  /** The picture on the square and the sign. */
  art: string;
  /** Small pixel art (true) or a big render shown shrunk (false). */
  pixel: boolean;
  /** The place it brings with it, shown faintly behind its stretch of road. */
  scene: string;
}

export const JUMP_KINDS: Record<SnakesJumpKind, JumpKindInfo> = {
  fairy_ring: { name: 'the fairy ring', short: 'Fairy ring', up: true, how: 'tele', art: thumb('Fairy_ring.png'), pixel: false, scene: thumb('Zanaris.png') },
  spirit_tree: { name: 'the spirit tree', short: 'Spirit tree', up: true, how: 'tele', art: thumb('Spirit_tree.png'), pixel: false, scene: thumb('Karamja.png') },
  glider: { name: 'the gnome glider', short: 'Gnome glider', up: true, how: 'ride', art: thumb('Gnome_glider.png'), pixel: false, scene: thumb('Falador.png') },
  agility: { name: 'the agility shortcut', short: 'Agility shortcut', up: true, how: 'ride', art: wikiImageUrl('Agility_shortcut_icon.png'), pixel: true, scene: thumb('Lumbridge.png') },
  draynor: { name: 'Count Draynor', short: 'Count Draynor', up: false, how: 'mob', art: thumb('Count_Draynor.png'), pixel: false, scene: thumb('Draynor_Manor.png') },
  pker: { name: 'a PKer', short: 'PKer', up: false, how: 'mob', art: wikiImageUrl('Skull_(status)_icon.png'), pixel: true, scene: thumb('Wilderness_Ditch.png') },
  dragons: { name: 'the green dragons', short: 'Green dragons', up: false, how: 'mob', art: thumb('Green_dragon.png'), pixel: false, scene: thumb('Wilderness.png') },
  jad: { name: 'TzTok-Jad', short: 'TzTok-Jad', up: false, how: 'mob', art: thumb('TzTok-Jad.png'), pixel: false, scene: thumb('TzHaar_City.png') },
  zuk: { name: 'TzKal-Zuk', short: 'TzKal-Zuk', up: false, how: 'mob', art: thumb('TzKal-Zuk.png'), pixel: false, scene: thumb('Mor_Ul_Rek.png') },
};

export const RING_ART = wikiImageUrl('Ring_of_life.png');

const SHORT_KINDS: SnakesJumpKind[] = ['fairy_ring', 'agility', 'glider', 'spirit_tree'];
// In road order: the first skull is Count Draynor, the last one Zuk.
const SKULL_KINDS: SnakesJumpKind[] = ['draynor', 'pker', 'dragons', 'jad', 'zuk'];

/** A small seeded generator, so the same event and length always get the same road. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How many shortcuts and skulls a road of `n` steps gets: 60 steps → 4 and 5. */
export function jumpCounts(n: number): { shortcuts: number; skulls: number } {
  return {
    shortcuts: Math.max(1, Math.min(8, Math.round(n / 15))),
    skulls: Math.max(1, Math.min(10, Math.round(n / 12))),
  };
}

/**
 * The jumps placed for you: shortcuts up and skulls back, spread along the road, never touching (no
 * jump lands on another jump's square, no two squares side by side). Seeded, so it never moves under
 * a running event.
 */
export function placeJumps(n: number, seed: number): SnakesJump[] {
  if (n < SNAKES_MIN_STEPS) return [];
  const { shortcuts, skulls } = jumpCounts(n);
  const rand = rng(seed);
  const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const squares = new Set<number>();
  const froms: number[] = [];
  const out: SnakesJump[] = [];
  const minLen = Math.max(4, Math.round(n * 0.08));
  const maxLen = Math.max(minLen + 2, Math.round(n * 0.2));
  const free = (s: number) => s >= 2 && s <= n && !squares.has(s);
  const spaced = (s: number) => froms.every((f) => Math.abs(f - s) >= 3);
  const place = (up: boolean, slot: number, count: number) => {
    // Each jump gets its own stretch of the road, so they spread out instead of clumping.
    const lo = up ? 2 : minLen + 2;
    const hi = up ? n - minLen - 1 : n - 1;
    const width = (hi - lo + 1) / count;
    for (let tries = 0; tries < 120; tries++) {
      const wide = tries >= 60;
      const from = wide ? between(lo, hi) : between(Math.floor(lo + slot * width), Math.max(Math.floor(lo + slot * width), Math.floor(lo + (slot + 1) * width) - 1));
      const len = between(minLen, maxLen);
      const to = up ? Math.min(n - 1, from + len) : Math.max(1, from - len);
      if (!free(from) || !free(to) || !spaced(from) || Math.abs(to - from) < 3) continue;
      squares.add(from).add(to);
      froms.push(from);
      return { from, to };
    }
    return null;
  };
  for (let i = 0; i < shortcuts; i++) {
    const p = place(true, i, shortcuts);
    if (p) out.push({ ...p, kind: SHORT_KINDS[i % SHORT_KINDS.length] });
  }
  const downs: { from: number; to: number }[] = [];
  for (let i = 0; i < skulls; i++) {
    const p = place(false, i, skulls);
    if (p) downs.push(p);
  }
  downs.sort((a, b) => a.from - b.from).forEach((p, i) => {
    out.push({ ...p, kind: SKULL_KINDS[Math.min(SKULL_KINDS.length - 1, Math.floor((i * SKULL_KINDS.length) / downs.length))] });
  });
  return out.sort((a, b) => a.from - b.from);
}

/** The steps whose tile hands out a Ring of life ('tiles'): about one every 25 steps, never a jump square. */
export function placeRingSteps(n: number, jumps: readonly SnakesJump[]): number[] {
  if (n < SNAKES_MIN_STEPS) return [];
  const taken = new Set(jumps.flatMap((j) => [j.from, j.to]));
  const count = Math.max(1, Math.round(n / 25));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const want = Math.round(((i + 0.5) * n) / count);
    for (let d = 0; d < n; d++) {
      const s = [want + d, want - d].find((x) => x >= 2 && x <= n - 1 && !taken.has(x) && !out.includes(x));
      if (s != null) {
        out.push(s);
        break;
      }
    }
  }
  return out.sort((a, b) => a - b);
}

export interface Road {
  steps: number;
  jumps: SnakesJump[];
  ringSteps: number[];
}

/**
 * The road a board of `n` tiles plays: the host's jumps when set (dropping any that no longer fit the
 * road, or that would chain into another jump), otherwise the placed ones.
 */
export function roadOf(rules: SnakesRules, n: number, seed: number): Road {
  const fits = (j: SnakesJump) => j.from >= 2 && j.from <= n && j.to >= 1 && j.to <= n;
  let jumps = rules.jumps.filter(fits);
  const froms = new Set(jumps.map((j) => j.from));
  jumps = jumps.filter((j) => !froms.has(j.to));
  if (!rules.jumps.length) jumps = placeJumps(n, seed);
  const ringSteps = rules.ring !== 'tiles'
    ? []
    : rules.ringSteps.length
      ? rules.ringSteps.filter((s) => s >= 1 && s <= n && !jumps.some((j) => j.from === s))
      : placeRingSteps(n, jumps);
  return { steps: n, jumps, ringSteps };
}

/** One time a jump did something to a team: took a shortcut, got knocked back, or was saved by a ring. */
export interface JumpUse {
  teamId: number;
  from: number;
  kind: 'shortcut' | 'knocked' | 'saved';
}

export type JumpState = { live: true } | { live: false; why: 'used' | 'team' | 'cap' };

/** Does this jump still work for this team? Closed for everyone ('once'), for the team ('team'), or the team is past its cap. */
export function jumpStateFor(jump: SnakesJump, teamId: number, uses: readonly JumpUse[], rules: SnakesRules): JumpState {
  const up = jump.to > jump.from;
  const use = up ? rules.shortUse : rules.skullUse;
  const cap = up ? rules.shortCap : rules.skullCap;
  const ofJump = uses.filter((u) => u.from === jump.from);
  if (use === 'once' && ofJump.length) return { live: false, why: 'used' };
  if (use === 'team' && ofJump.some((u) => u.teamId === teamId)) return { live: false, why: 'team' };
  if (cap > 0) {
    const mine = uses.filter((u) => u.teamId === teamId && u.kind === (up ? 'shortcut' : 'knocked')).length;
    if (mine >= cap) return { live: false, why: 'cap' };
  }
  return { live: true };
}

/** Is a jump closed for every team ('once' and used)? The board then shows the tile under it. */
export function jumpGone(jump: SnakesJump, uses: readonly JumpUse[], rules: SnakesRules): boolean {
  const use = jump.to > jump.from ? rules.shortUse : rules.skullUse;
  return use === 'once' && uses.some((u) => u.from === jump.from);
}

export type MoveOutcome = 'walk' | 'shortcut' | 'knocked' | 'saved' | 'finish' | 'bounce';

export interface Move {
  roll: number;
  from: number;
  /** Where the die put the team (for 'finish', steps + 1). */
  landed: number;
  /** Where the team ends up. */
  to: number;
  outcome: MoveOutcome;
  jump: SnakesJump | null;
  rings: number;
}

/**
 * Where a roll takes a team. 'over': walking past the last step finishes. 'exact': the finish (one
 * past the last step) must be hit exactly; too far bounces back off it. A bounce can still land on a
 * jump square.
 */
export function resolveRoll(args: {
  step: number;
  roll: number;
  road: Road;
  rules: SnakesRules;
  teamId: number;
  uses: readonly JumpUse[];
  rings: number;
}): Move {
  const { step, roll, road, rules, teamId, uses } = args;
  const end = road.steps + 1;
  let landed = step + roll;
  let bounced = false;
  if (rules.finish === 'over' && landed > road.steps) return { roll, from: step, landed: end, to: end, outcome: 'finish', jump: null, rings: args.rings };
  if (landed === end) return { roll, from: step, landed: end, to: end, outcome: 'finish', jump: null, rings: args.rings };
  if (landed > end) {
    landed = end - (landed - end);
    bounced = true;
  }
  const jump = road.jumps.find((j) => j.from === landed) ?? null;
  if (jump && jumpStateFor(jump, teamId, uses, rules).live) {
    if (jump.to > jump.from) return { roll, from: step, landed, to: jump.to, outcome: 'shortcut', jump, rings: args.rings };
    if (args.rings > 0) return { roll, from: step, landed, to: landed, outcome: 'saved', jump, rings: args.rings - 1 };
    return { roll, from: step, landed, to: jump.to, outcome: 'knocked', jump, rings: args.rings };
  }
  return { roll, from: step, landed, to: landed, outcome: bounced ? 'bounce' : 'walk', jump: null, rings: args.rings };
}

/** Where a stuck team's swap puts it: the step behind (from step 1, the step ahead). Jumps don't fire on a swap. */
export function swapStep(step: number, steps: number): number {
  return step > 1 ? step - 1 : Math.min(2, steps);
}

export const HOUR_MS = 3_600_000;
/** 'captain' rolling: a done tile rolls by itself after this long. */
export const CAPTAIN_ROLL_MS = HOUR_MS;

/** When a team on a done tile rolls by itself: straight away ('auto'), or an hour after it was ready ('captain'). */
export function autoRollDue(rules: SnakesRules, readyMs: number, nowMs: number): boolean {
  return rules.roll === 'auto' || nowMs - readyMs >= CAPTAIN_ROLL_MS;
}

/** Stuck on one tile: the captain may swap after `stuckHours`; it swaps itself an hour after that. */
export function stuckState(rules: SnakesRules, arrivedMs: number, nowMs: number): { canSwap: boolean; autoSwap: boolean; swapAtMs: number | null } {
  if (rules.stuckHours <= 0) return { canSwap: false, autoSwap: false, swapAtMs: null };
  const swapAtMs = arrivedMs + rules.stuckHours * HOUR_MS;
  return { canSwap: nowMs >= swapAtMs, autoSwap: nowMs >= swapAtMs + HOUR_MS, swapAtMs };
}

/** The final order: finishers by place, then furthest along, then who got there first. */
export function snakesOrder(rows: readonly { teamId: number; step: number; place: number | null; arrivedMs: number }[]): number[] {
  return [...rows]
    .sort((a, b) => {
      if (a.place != null || b.place != null) return (a.place ?? Infinity) - (b.place ?? Infinity);
      return b.step - a.step || a.arrivedMs - b.arrivedMs || a.teamId - b.teamId;
    })
    .map((r) => r.teamId);
}

/** The feed's sentence for a move. Jumps are dice landings: "rolled onto Zuk", never "died to". */
export function moveWords(team: string, m: Pick<Move, 'roll' | 'from' | 'landed' | 'to' | 'outcome' | 'jump'>): string {
  const off = m.from === 0 ? ' off the start' : '';
  const k = m.jump ? JUMP_KINDS[m.jump.kind] : null;
  switch (m.outcome) {
    case 'finish':
      return `${team} rolled a ${m.roll} and crossed the finish!`;
    case 'shortcut':
      return `${team} rolled a ${m.roll}${off} onto ${k!.name} at ${m.landed} and jumped up to ${m.to}.`;
    case 'knocked':
      return `${team} rolled a ${m.roll}${off} onto ${k!.name} at ${m.landed} and were knocked back to ${m.to}.`;
    case 'saved':
      return `${team} rolled a ${m.roll}${off} onto ${k!.name} at ${m.landed}. A Ring of life saved them.`;
    case 'bounce':
      return `${team} rolled a ${m.roll}, overshot the finish and bounced back to ${m.to}.`;
    default:
      return `${team} rolled a ${m.roll}${off}: ${m.from === 0 ? 'step' : `${m.from} to`} ${m.to}.`;
  }
}

/** A stable seed for an event's road. */
export function roadSeed(eventId: number): number {
  return (eventId * 2654435761) >>> 0;
}

/** The rules in players' words, for the board's legend and the host's preview. */
export function snakesRuleLines(r: Pick<SnakesRules, 'shortUse' | 'shortCap' | 'skullUse' | 'skullCap' | 'ring' | 'finish' | 'roll' | 'stuckHours' | 'endOnFinish'>): { key: string; text: string }[] {
  const shortUse = { any: 'works for every team, every time', team: 'works once for each team', once: 'works once: the first team to take it closes it for everyone' }[r.shortUse];
  const skullUse = { any: 'knocks back every team that rolls onto it', team: 'knocks each team back once', once: 'knocks back once, then it is gone for everyone' }[r.skullUse];
  return [
    { key: 'roll', text: `Finish the tile on your step, then ${r.roll === 'auto' ? 'the die rolls by itself' : 'your captain presses Roll (it rolls by itself after an hour)'} and you walk on. ${r.finish === 'over' ? 'Walking past the last step finishes.' : 'You must land exactly on the finish; too far bounces you back.'}${r.endOnFinish ? ' The first team over the line ends the event.' : ''}` },
    { key: 'short', text: `A shortcut ${shortUse}.${r.shortCap > 0 ? ` A team takes ${r.shortCap} at most, then walks over them.` : ''}` },
    { key: 'skull', text: `A skull ${skullUse}.${r.skullCap > 0 ? ` A team is knocked back ${r.skullCap === 1 ? 'once' : `${r.skullCap} times`} at most; after that skulls leave it alone.` : ''}` },
    { key: 'ring', text: r.ring === 'off' ? 'No Rings of life on this road.' : r.ring === 'tiles' ? 'Steps with a ring hand out a Ring of life: it saves you from one skull.' : 'Every team starts with a Ring of life: it saves you from one skull.' },
    { key: 'stuck', text: r.stuckHours > 0 ? `Stuck on a tile for ${r.stuckHours} hours? Your captain can swap it for the step behind. If nobody does, it swaps itself an hour later.` : 'Tiles never swap: you finish the one you stand on.' },
    { key: 'done', text: 'Rolled onto a tile your team already finished? You roll again straight away.' },
  ];
}

/** One move from the log, for the recap: who moved, how, and the tile whose finish sent the roll. */
export interface SnakesMoveRow {
  kind: string;
  teamId: number | null;
  tileId: number | null;
}

/** What one player's finishes sent their team into: the recap's Shortcut Finder, Skull Magnet and Over the Line. */
export interface SnakesCredit {
  shortcuts: number;
  skulls: number;
  /** The team's place over the line, when this player finished the tile that rolled it there. */
  finishPlace: number | null;
}

/**
 * Credit each move to whoever finished the tile that sent the roll (`finisherOf` keyed
 * `team:tile`). A move off the start, or one whose tile nobody is credited with, credits no one.
 * A skull a Ring of life saved still counts as rolling onto a skull.
 */
export function snakesCredits(
  moves: SnakesMoveRow[],
  finisherOf: Map<string, number | null>,
  placeOf: Map<number, number>,
): Map<number, SnakesCredit> {
  const out = new Map<number, SnakesCredit>();
  for (const m of moves) {
    if (m.teamId == null || m.tileId == null) continue;
    const who = finisherOf.get(`${m.teamId}:${m.tileId}`);
    if (who == null) continue;
    const c = out.get(who) ?? { shortcuts: 0, skulls: 0, finishPlace: null };
    if (m.kind === 'shortcut') c.shortcuts += 1;
    else if (m.kind === 'knocked' || m.kind === 'saved') c.skulls += 1;
    else if (m.kind === 'finish') {
      const place = placeOf.get(m.teamId);
      if (place != null && (c.finishPlace == null || place < c.finishPlace)) c.finishPlace = place;
    } else continue;
    out.set(who, c);
  }
  return out;
}

// ── The host's road editor ───────────────────────────────────────────────────────────────────

/** The road's jumps and ring steps as the host's own: the one placed for you copied in, so an edit starts from what they see. */
export function ownRoad(rules: SnakesRules, n: number, seed: number): { jumps: SnakesJump[]; ringSteps: number[] } {
  const road = roadOf(rules, n, seed);
  return { jumps: road.jumps, ringSteps: rules.ring === 'tiles' ? road.ringSteps : rules.ringSteps };
}

export type RoadEdit = { ok: true; jumps: SnakesJump[]; ringSteps: number[] } | { ok: false; error: string };

/** Why `jump` can't go on this road (the others being `others`), or null when it can. */
function jumpProblem(jump: SnakesJump, n: number, others: SnakesJump[]): string | null {
  const up = JUMP_KINDS[jump.kind].up;
  if (jump.from < 2 || jump.from > n) return `A shortcut or skull sits on a step from 2 to ${n}.`;
  if (jump.to < 1 || jump.to > n) return `It has to land on a step from 1 to ${n}.`;
  if (up && jump.to <= jump.from) return 'A shortcut has to land further along.';
  if (!up && jump.to >= jump.from) return 'A skull has to knock back to an earlier step.';
  if (others.some((o) => o.to === jump.from)) return `Step ${jump.from} is where another jump lands.`;
  if (others.some((o) => o.from === jump.to)) return `Step ${jump.to} has a jump of its own: land somewhere else.`;
  return null;
}

/** Put a shortcut or skull on `jump.from` (replacing what was there). A ring on that step goes. */
export function placeJumpOn(rules: SnakesRules, n: number, seed: number, jump: SnakesJump): RoadEdit {
  const own = ownRoad(rules, n, seed);
  const others = own.jumps.filter((j) => j.from !== jump.from);
  const problem = jumpProblem(jump, n, others);
  if (problem) return { ok: false, error: problem };
  return { ok: true, jumps: [...others, jump].sort((a, b) => a.from - b.from), ringSteps: own.ringSteps.filter((s) => s !== jump.from) };
}

/** Make `step` a plain tile again. The road keeps at least one jump: with none, it would be placed for you again. */
export function clearJumpOn(rules: SnakesRules, n: number, seed: number, step: number): RoadEdit {
  const own = ownRoad(rules, n, seed);
  const jumps = own.jumps.filter((j) => j.from !== step);
  if (!jumps.length) return { ok: false, error: 'Keep at least one shortcut or skull.' };
  return { ok: true, jumps, ringSteps: own.ringSteps };
}

/** A Ring of life on `step`, or not. Not on a jump square; at least one stays (or turn rings off). */
export function toggleRingOn(rules: SnakesRules, n: number, seed: number, step: number): RoadEdit {
  const own = ownRoad(rules, n, seed);
  if (own.jumps.some((j) => j.from === step)) return { ok: false, error: 'A ring can’t sit on a shortcut or skull.' };
  const has = own.ringSteps.includes(step);
  const ringSteps = has ? own.ringSteps.filter((s) => s !== step) : [...own.ringSteps, step].sort((a, b) => a - b);
  if (!ringSteps.length) return { ok: false, error: 'Keep at least one ring step, or set Ring of life to Off.' };
  return { ok: true, jumps: own.jumps, ringSteps };
}

/**
 * Where a jump from `from` could land, nearest to `want` first and only steps that are allowed.
 * `dir` +1/−1 asks for the next one past `want` that way (the editor's arrows); 0 for the nearest.
 */
export function landingFor(rules: SnakesRules, n: number, seed: number, from: number, kind: SnakesJumpKind, want: number, dir: -1 | 0 | 1 = 0): number | null {
  const others = ownRoad(rules, n, seed).jumps.filter((j) => j.from !== from);
  const ok = (to: number) => jumpProblem({ from, to, kind }, n, others) == null;
  if (dir !== 0) {
    for (let to = want + dir; to >= 1 && to <= n; to += dir) if (ok(to)) return to;
    return null;
  }
  for (let d = 0; d <= n; d++) {
    if (ok(want + d)) return want + d;
    if (d && ok(want - d)) return want - d;
  }
  return null;
}
