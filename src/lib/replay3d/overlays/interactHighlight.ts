/**
 * Interact Highlight (RuneLite's InteractHighlightPlugin and InteractHighlightOverlay), worked out from a
 * recording: which NPC the plugin outlines as interacted with, and how long since the click that set it,
 * at any replay time, and which NPC the menu entry under the mouse names (its hover outline).
 *
 * The plugin's rules, as it keeps them:
 * - Clicking an NPC option (or a spell on an NPC) makes that NPC the target, `attacked` when the option was
 *   Attack or a spell, and restarts the click fade. Walking, taking an item, clicking a player or using an
 *   item clears it. Clicking an object clears it too (the object becomes the target).
 * - On each game tick after the click's, the target is cleared once the player has no destination.
 * - When the player's interacting changes after the click's tick to someone else, the target is cleared
 *   and `attacked` becomes whether the new one has a combat level.
 * - With no target of its own, the plugin's target is whoever the player interacts with.
 * - The outline fades from the hover colour to white over 5 client cycles, then to the interact colour.
 * - The hovered NPC (the menu's top entry, or the row under the mouse in an open menu) gets the hover
 *   outline unless it is the target.
 *
 * The menu action isn't recorded, only its text: an NPC is the target text coloured as the client colours
 * NPC names (`<col=ffff00>`), Attack is NPC_SECOND_OPTION, and "Cast"/"Use" on an NPC is a widget target.
 * Pure: no WebGL.
 */
import { parseInteract, type HudInteract } from '../hud/state';
import type { ClickMark } from '../gameView';
import type { Argb } from './parse';
import { interactingAt } from './health';

/** What the plugin holds at a replay time. */
export interface InteractNow {
  /** The actor key it outlines as interacted with (its own target, else whom we interact with), or null. */
  target: string | null;
  attacked: boolean;
  /** Replay ms of the last NPC (or object) click, for the fade; null when none. */
  clickMs: number | null;
}

/** The menu entry the mouse is on at a replay time: its option and the NPC name it names. */
export interface HoverEntry {
  name: string;
  /** Drawn in the attack-hover colour (Attack, or a spell on it). */
  attack: boolean;
}

/** A client cycle (ms). */
const CYCLE_MS = 20;
const INTERACT_CLICK_COLOUR: Argb = 0x90ffffff;
const NPC_COLOUR = /^<col=ffff00>/i;

/** An entry's target as the NPC it names, or null when it names none (text after a spell's " -> " counts). */
export function npcEntry(entry: readonly [string, string] | null | undefined): HoverEntry | null {
  if (!entry) return null;
  const [option, target] = entry;
  const arrow = target.lastIndexOf(' -> ');
  const t = arrow >= 0 ? target.slice(arrow + 4) : target;
  if (!NPC_COLOUR.test(t)) return null;
  const name = t
    .replace(/<[^>]*>/g, '')
    .replace(/\s*\(level-\d+\)\s*$/, '')
    .trim();
  if (!name) return null;
  const widget = arrow >= 0 || option === 'Cast' || option === 'Use';
  return { name, attack: option === 'Attack' || (widget && option === 'Cast') };
}

/** How a click on an entry changes the plugin: an NPC (by name), clears it, or leaves it. */
function clickKind(entry: readonly [string, string] | null): { npc: HoverEntry } | 'clear' | 'object' | null {
  if (!entry) return null;
  const npc = npcEntry(entry);
  if (npc) return { npc };
  const [option, target] = entry;
  if (option === 'Walk here') return 'clear';
  const t = target.slice(target.lastIndexOf(' -> ') >= 0 ? target.lastIndexOf(' -> ') + 4 : 0);
  if (/^<col=00ffff>/i.test(t)) return 'object';
  // A player (white), a ground item or an item in a slot (orange): the plugin clears its target.
  if (/^<col=(ffffff|ff9040)>/i.test(t)) return 'clear';
  return null;
}

/** RuneLite's ColorUtil.colorLerp on ARGB. */
export function lerpArgb(a: Argb, b: Argb, t: number): Argb {
  const ch = (s: number) => Math.round(((a >>> s) & 0xff) + (((b >>> s) & 0xff) - ((a >>> s) & 0xff)) * t) & 0xff;
  return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
}

/** InteractHighlightOverlay.getClickColor: start to white over 5 cycles, white to end over the next 5. */
export function clickColour(start: Argb, end: Argb, cycles: number): Argb {
  if (cycles < 5) return lerpArgb(start, INTERACT_CLICK_COLOUR, Math.max(0, cycles) / 5);
  if (cycles < 10) return lerpArgb(INTERACT_CLICK_COLOUR, end, (cycles - 5) / 5);
  return end;
}

/** The entry under the mouse in an open menu (InteractHighlightOverlay.hoveredMenuEntry), else its top. */
export function hoveredEntry(ix: HudInteract | null, mouse: { x: number; y: number } | null): readonly [string, string] | null {
  if (!ix) return null;
  if (!ix.menu) return ix.top;
  const entries = ix.menu.entries;
  if (!entries.length) return null;
  if (!mouse) return entries[0];
  const dy = mouse.y - ix.menu.y - 19;
  if (dy < 0) return entries[0];
  const idx = Math.floor(dy / 15);
  return mouse.x > ix.menu.x && idx < entries.length ? entries[idx] : entries[0];
}

/** The NPC rows of a frame ([key, npcId]). */
function npcRows(f: readonly unknown[] | undefined): [string, number][] {
  const out: [string, number][] = [];
  if (Array.isArray(f?.[2])) for (const a of f[2] as unknown[]) if (Array.isArray(a) && typeof a[0] === 'string' && a[0].startsWith('n') && typeof a[1] === 'number') out.push([a[0], a[1]]);
  return out;
}

export interface InteractTimeline {
  /** The plugin's target and fade at replay time `ms`. */
  at(ms: number): InteractNow;
  /** What showed for the mouse (menu, top entry) at replay time `ms`. */
  menuAt(ms: number): HudInteract | null;
}

/** The last index whose `t` is at or before `ms` (-1 when none). */
function lastAt<T>(list: readonly T[], ms: number, t: (v: T) => number): number {
  let lo = 0;
  let hi = list.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t(list[mid]) <= ms) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return k;
}

/**
 * The plugin's state over a recording. `times` is each frame's replay ms; `clicks` the recorded clicks;
 * `destination(tick)` whether the player has a destination then (null when not recorded); `npc(id)` an
 * NPC's name and combat level.
 */
export function interactTimeline(
  frames: readonly (readonly unknown[])[],
  times: readonly number[],
  clicks: readonly ClickMark[],
  destination: (tick: number) => boolean | null,
  npc: (id: number) => { name: string; combatLevel: number } | null,
): InteractTimeline {
  // What showed for the mouse, from when (the frame after tick i carries tick i's `ix` changes).
  const menu: { t: number; v: HudInteract | null }[] = [];
  for (let i = 0; i + 1 < frames.length; i++) {
    const next = frames[i + 1];
    const raw = (next?.[5] as { ix?: unknown } | null | undefined)?.ix;
    if (!Array.isArray(raw)) continue;
    const wall = Number(next[0]) - Number(frames[i][0]);
    if (!(wall > 0)) continue;
    const span = (times[i + 1] ?? times[i]) - times[i];
    for (const e of raw.slice(0, 200)) {
      if (!Array.isArray(e) || typeof e[0] !== 'number') continue;
      const t = times[i] + Math.max(0, Math.min(1, e[0] / wall)) * span;
      if (menu.length && t < menu[menu.length - 1].t) continue;
      menu.push({ t, v: parseInteract(e[1]) });
    }
  }
  const menuAt = (ms: number): HudInteract | null => menu[lastAt(menu, ms, (m) => m.t)]?.v ?? null;
  const tickOf = (ms: number) =>
    Math.max(
      0,
      lastAt(times, ms, (t) => t),
    );
  const combat = (key: string, tick: number) => {
    if (!key.startsWith('n')) return true;
    const row = npcRows(frames[tick]).find((r) => r[0] === key);
    return !!row && (npc(row[1])?.combatLevel ?? 0) > 0;
  };
  // Every change in time order: each game tick (interacting changed, then GameTick) and each click.
  type Ev = { t: number; tick?: number; click?: ClickMark };
  const evs: Ev[] = [...times.map((t, tick) => ({ t, tick })), ...clicks.map((c) => ({ t: c.t, click: c }))];
  evs.sort((a, b) => a.t - b.t || (a.tick !== undefined ? -1 : b.tick !== undefined ? 1 : 0));
  const states: {
    t: number;
    own: string | null;
    attacked: boolean;
    clickMs: number | null;
    tick: number;
  }[] = [];
  let own: string | null = null;
  let attacked = false;
  let clickTick = -1;
  let clickMs: number | null = null;
  let tick = 0;
  let interacting: string | null = null;
  for (const e of evs) {
    if (e.tick !== undefined) {
      tick = e.tick;
      const now = interactingAt(frames[tick]);
      if (now !== interacting) {
        if (tick > clickTick && now !== own) {
          own = null;
          attacked = now !== null && combat(now, tick);
        }
        interacting = now;
      }
      if (tick > clickTick && destination(tick) === false) own = null;
    } else if (e.click) {
      const at = tickOf(e.t);
      // What showed just before the click (the samples at the click already show what it did).
      const k = clickKind(hoveredEntry(menuAt(e.t - 1), e.click));
      if (k === 'clear') own = null;
      else if (k === 'object') {
        own = null;
        clickTick = at;
        clickMs = e.t;
      } else if (k) {
        const keys = npcRows(frames[at])
          .filter((r) => npc(r[1])?.name.replace(/<[^>]*>/g, '') === k.npc.name)
          .map((r) => r[0]);
        // Several of that name: the one we go on to interact with, else the first.
        const next = interactingAt(frames[at + 1]);
        own = keys.length ? (next && keys.includes(next) ? next : keys[0]) : null;
        attacked = k.npc.attack;
        clickTick = at;
        clickMs = e.t;
      }
    }
    if (states.length && states[states.length - 1].t === e.t) states.pop();
    states.push({ t: e.t, own, attacked, clickMs, tick });
  }
  return {
    menuAt,
    at(ms) {
      const s = states[lastAt(states, ms, (v) => v.t)];
      if (!s) return { target: null, attacked: false, clickMs: null };
      // InteractHighlightPlugin.getInteractedTarget: its own, else whom we interact with.
      return {
        target: s.own ?? interactingAt(frames[s.tick]),
        attacked: s.attacked,
        clickMs: s.clickMs,
      };
    },
  };
}

/** Client cycles from the last click to `ms` (the fade's clock); far past when there was none. */
export function cyclesSince(now: InteractNow, ms: number): number {
  return now.clickMs === null ? Infinity : Math.floor((ms - now.clickMs) / CYCLE_MS);
}

/** Whether point (x, y) is in any of the projected triangles (flat [x0, y0, x1, y1, x2, y2, ...]). */
function inTriangles(tris: Float32Array, x: number, y: number): boolean {
  for (let i = 0; i + 5 < tris.length; i += 6) {
    const [ax, ay, bx, by, cx, cy] = [tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5]];
    const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
    const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
    const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
  }
  return false;
}

/**
 * The NPC the hovered entry names (the menu entry carries the NPC itself; the recording only its name):
 * the only one of that name, else the target when it is one of them (the boss and its parts share a name,
 * and the entry names the one fought), else the one under the mouse, else the one drawn nearest it.
 */
export function hoveredNpc<T>(
  npcs: readonly T[],
  name: string,
  mouse: readonly [number, number] | null,
  nameOf: (n: T) => string | null,
  tris: (n: T) => Float32Array | null,
  target: (n: T) => boolean = () => false,
): T | undefined {
  const same = npcs.filter((n) => nameOf(n)?.replace(/<[^>]*>/g, '') === name);
  if (same.length <= 1) return same[0];
  const t = same.find(target);
  if (t || !mouse) return t ?? same[0];
  let best: T | undefined;
  let bestD = Infinity;
  for (const n of same) {
    const t = tris(n);
    if (!t || t.length < 6) continue;
    if (inTriangles(t, mouse[0], mouse[1])) return n;
    for (let i = 0; i < t.length; i += 2) {
      const d = (t[i] - mouse[0]) ** 2 + (t[i + 1] - mouse[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
  }
  return best ?? same[0];
}
