/**
 * The player's own interface at any tick of a replay, from the frames' `ui` element (lib/clipReplay):
 * the first frame carries the full state, later frames carry only the keys that changed that tick.
 * `xp` is an event (experience gained that tick), not state: it never carries over.
 *
 * Pure: frames in, plain objects out. Unchanged parts are shared between ticks, so a whole-replay
 * timeline costs little.
 */

import { snapBrightness } from './itemIcon';
import { parseScrollLayers, parseScrollSamples, type ScrollLayer, type ScrollSample } from './scroll';
import { DEFAULT_CHATBOX, foldChatbox, liveChat, type ChatboxSettings } from './chatbox';
import { noteProblem } from '../problems';

/** One container slot. `id` -1 is empty. */
export interface HudItem {
  id: number;
  qty: number;
}

export interface HudOrbs {
  hp: number;
  maxHp: number;
  prayer: number;
  maxPrayer: number;
  /** Run energy, 0-100. */
  run: number;
  /** Special attack energy, 0-100. */
  spec: number;
  /** Varp 102 (newer recordings): at least 1000000 venomed, above 0 poisoned. */
  poison?: number;
}

export interface HudXpDrop {
  /** RuneLite Skill ordinal (attack 0, defence 1, strength 2, hitpoints 3, ...). */
  skill: number;
  amount: number;
}

export interface HudState {
  /** Inventory (container 93), always 28 slots. */
  inv: readonly HudItem[];
  /** Equipment (container 94) by equipment slot, always 14 slots. */
  eq: readonly HudItem[];
  /** Varp 83: bit i on when the i-th standard prayer is active. */
  pray: number;
  orbs: HudOrbs | null;
  /** Experience gained this tick (empty on most ticks). */
  xp: readonly HudXpDrop[];
  /** On a window's first tick: the drops of the ticks just before it (negative ticks), still on screen. */
  xpEarly?: readonly HudXpEvent[];
  /** The side tab the player had open (varc 171: 0 combat ... 3 inventory, 4 equipment, 5 prayer, 6 spellbook), -1 unknown. */
  openTab: number;
  /** The bank PIN was open (newer recordings say only that, never what it showed): drawn empty (pinScreen.ts). */
  pin?: boolean;
  /** The side tabs as the client showed them (newer recordings), by interface group: what each drew, where. */
  side: ReadonlyMap<number, readonly SideItem[]>;
  /** Whether the recording carries side tabs at all (then a missing open tab means a closed panel). */
  sideSeen: boolean;
  /**
   * The whole interface as the client drew it (newest recordings), else null: the canvas size, and the
   * open interfaces (in `side`, by group) in the order the client draws them.
   */
  ui: { canvas: readonly [number, number]; order: readonly number[]; mapZoom?: number; shownWidth?: number } | null;
  /** Chat lines shown so far, oldest first (the last CHAT_KEEP): message type, sender (empty for game messages), text. */
  chat: readonly HudChatLine[];
  /** The chatbox's settings (chatbox.ts: transparency, Chat Timestamps, Key Remapping, the player's name), as recorded so far. */
  chatbox?: ChatboxSettings;
  /** Whether any `ui` data was seen up to this tick (false: the replay has no interface data). */
  known: boolean;
  /** The `looks` entry the player wore (for the player's own chathead), when known. */
  meLook?: string;
  /** The rune pouch (newer recordings, with RuneLite's rune pouch plugin on): rune types 1-6 then amounts 1-6. */
  rp?: readonly number[] | null;
  /** The client's brightness (newer recordings): its palette's, 0.6 brightest to 0.9 darkest (the default 0.8). */
  brightness?: number;
  /** The scroll layers shown and the scroll their pieces were drawn at (newer recordings; scroll.ts). */
  scroll?: readonly ScrollLayer[];
  /** Where those layers scrolled to before the next tick (hudTimeline; hudFrame applies them). */
  scrollSamples?: readonly ScrollSample[];
  /** The music playing and the volumes (newer recordings), held until it changes. */
  music?: HudMusic | null;
  /** Sounds played this tick (newer recordings; an event, like xp). */
  sounds?: readonly ReplaySound[];
  /**
   * The interface as it changed on the client frames before the next tick (newer recordings: `wf`), each
   * from `at` (0-1 of the way to the next tick): the client answers a click, a key or the wheel on its
   * next frame, not at the next tick. Raw (the tick's lists and the changes): subStates builds them.
   */
  between?: {
    lists: ReadonlyMap<string, unknown[]>;
    changes: readonly { at: number; change: Record<string, unknown> }[];
    tick: number;
    npcOf: (index: number) => number;
    /** The tick's length on the client (ms): when each change came, for holding one-frame dropouts (subStates). */
    wall: number;
    /** The whole timeline and this tick's place in it: the changes either side of the tick a dropout is held against. */
    ticks: readonly HudState[];
    index: number;
  };
  /** The menu, mouseover text and item selected or dragged over the tick (newer recordings: `ix`), from `at` on. */
  interact?: readonly { at: number; v: HudInteract | null }[];
}

/**
 * What the client drew over the interface for the mouse: its right-click menu when open (its top-left on
 * the canvas and each [option, target] top first), else the top entry (the mouseover text) and how many
 * there were, the item selected to use and the item being dragged ([x, y] of its slot on the canvas).
 */
export interface HudInteract {
  menu: { x: number; y: number; entries: readonly (readonly [string, string])[] } | null;
  count: number;
  top: readonly [string, string] | null;
  selected: { x: number; y: number; id: number } | null;
  dragged: { x: number; y: number; id: number } | null;
  /** The mouse button was held (newer recordings): an item pressed and not yet dragged shows faded in its slot. */
  held?: boolean;
  /** The open menu's sub-menus (newer recordings, only when it has any). */
  sub?: HudSubMenu;
}

/**
 * Sub-menus of the open menu ("Teleport" on a Giantsoul amulet opens a second box beside its row): the
 * menu's width as the client sized it (room for the arrow), the rows (top first) that open one, and the one
 * showing: its parent row, the client's own box (x, y, w, h on the canvas; w 0 when it never said) and each
 * [option, target] top first.
 */
export interface HudSubMenu {
  width: number;
  rows: readonly number[];
  open: { row: number; x: number; y: number; w: number; h: number; entries: readonly (readonly [string, string])[] } | null;
}

/** `mus`: the track (varp 3883 as recorded), the music, sound effect and area sound volumes, and the master volume (varp 3796). */
export interface HudMusic {
  track: number;
  music: number;
  sound: number;
  area: number;
  master: number;
}

/** One `snd` entry: a sound effect, and for an area sound where it came from (world, 1/128 tile) and how far it carries (tiles). */
export interface ReplaySound {
  id: number;
  /** Client cycles (20 ms) after the tick it was played in. */
  delay: number;
  loops: number;
  /** -1 for a sound that isn't an area sound. */
  x: number;
  y: number;
  range: number;
}

/**
 * One thing a side tab drew, relative to the tab's top-left: a sprite (with the widget's size and
 * opacity, 0 opaque to 255 clear), a line of text (font, colour, alignment in its box, shadow), an
 * item (icon and quantity), or a box (colour, opacity, filled).
 */
export type SideItem =
  /**
   * `rows`: the canvas rows [top, bottom) a layer above cuts it to (an orb's drained part), when it does;
   * `cols` the columns [left, right) (newer recordings). `tiled`: whether the client tiles the sprite over
   * the component rather than stretching it (newer recordings; else guessed, see draw.ts tiles). `flip`:
   * 1 mirrored left to right, 2 upside down (newer recordings; a tab's right end is its left end mirrored).
   */
  | { k: 'sprite'; x: number; y: number; w: number; h: number; sprite: number; opacity: number; rows?: [number, number]; cols?: [number, number]; tiled?: boolean; flip?: number }
  /** Text `rows` and `cols`: as a sprite's, what a scroll layer above shows of it when it cuts it (newer recordings). */
  | { k: 'text'; x: number; y: number; w: number; h: number; font: number; colour: number; /** 0 opaque to 255 clear (newer recordings: the colour's top byte). */ opacity?: number; xAlign: number; yAlign: number; shadow: boolean; text: string; rows?: [number, number]; cols?: [number, number] }
  /**
   * Item `rows` and `cols`: as text's. `qmode`: when the client writes its quantity (0 never, 1 always, 2 when it stacks or
   * the quantity is not 1), when recorded. `opacity`: 0 opaque to 255 clear, the widget's own (the collection log's items not
   * yet obtained); newer recordings send it when it isn't 0, older ones never (drawn opaque).
   */
  | { k: 'item'; x: number; y: number; id: number; qty: number; rows?: [number, number]; cols?: [number, number]; qmode?: number; opacity?: number }
  | { k: 'box'; x: number; y: number; w: number; h: number; colour: number; opacity: number; filled: boolean }
  /** Where the client draws something itself (the minimap, the compass): its content type and mask sprite. */
  | { k: 'engine'; x: number; y: number; w: number; h: number; content: number; sprite: number }
  /**
   * A model the client draws in the interface (a dialogue's chathead): its model type (1 a model id,
   * 2 an npc's chathead, 3 the player's own, 4 an item, 6 an npc's chathead by its index in the scene),
   * the id, the animation playing on it (-1 none), its turn (x, y, z), zoom, and `since`: the tick it
   * appeared with that animation (the animation's clock).
   */
  | ModelItem
  /**
   * Where another interface (`group`) is drawn inside this one (newer recordings): the client draws it
   * there, between this one's parts, not after all of them (the fade over the game view lies under the
   * minimap and side panel that come later). Not drawn itself.
   */
  | { k: 'nest'; x: 0; y: 0; group: number };

export interface ModelItem {
  k: 'model';
  x: number;
  y: number;
  w: number;
  h: number;
  type: number;
  id: number;
  anim: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  zoom: number;
  since: number;
  /**
   * An item shown as a model (a dialogue's item, older recordings recorded it as an item): turned, offset
   * and pushed back as the item's own icon is (IF_SETOBJECT copies them; its zoom2d scaled to the widget's width).
   */
  objView?: boolean;
}

/** The model types drawn (RuneLite WidgetModelType); 5, another player's model, is never recorded. */
export const MODEL_TYPES = new Set([1, 2, 3, 4, 6]);

/** The furthest an interface item may sit or reach (interface pixels): the largest game canvas, 4K. */
export const UI_BOUND = 4096;
/** The largest recorded canvas drawn (replays are untrusted: no huge surfaces). */
export const MAX_CANVAS = [3840, 2160] as const;
/** The most interfaces kept open at once. */
const MAX_UI_GROUPS = 64;

const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.trunc(x) : 0);

/** Parses the plugin's `side` list (one build of the plugin): [[group, [[kind, x, y, ...], ...]], ...]. */
export function parseSide(v: unknown): Map<number, SideItem[]> | null {
  if (!Array.isArray(v)) return null;
  const out = new Map<number, SideItem[]>();
  for (const g of v.slice(0, 16)) if (Array.isArray(g) && Array.isArray(g[1])) out.set(n(g[0]), parseUiItems(g[1], 512));
  return out;
}

/** One interface's items as the plugin records them: [[kind, x, y, ...], ...] (see SideItem). */
/**
 * The client sometimes hasn't laid a widget out yet when the tick reads it (it reports -1, -1): such a
 * piece stays where it last drew (the same piece in the last list), else it is left out.
 */
function notLaidOut(items: SideItem[], prev: readonly SideItem[] | undefined): SideItem[] {
  if (!items.some((it) => it.x === -1 && it.y === -1)) return items;
  // The same piece: same kind, sprite and size (the lists' lengths vary, so not by place).
  const id = (it: SideItem) => `${it.k}:${'sprite' in it ? it.sprite : ''}:${'w' in it ? it.w : ''}:${'h' in it ? it.h : ''}`;
  const last = new Map<string, { list: SideItem[]; next: number }>();
  for (const p of prev ?? []) {
    if (p.x === -1 && p.y === -1) continue;
    const e = last.get(id(p));
    if (e) e.list.push(p);
    else last.set(id(p), { list: [p], next: 0 });
  }
  const out: SideItem[] = [];
  for (const it of items) {
    if (it.x !== -1 || it.y !== -1) out.push(it);
    else {
      const e = last.get(id(it));
      const p = e?.list[e.next++];
      if (p) out.push({ ...it, x: p.x, y: p.y } as SideItem);
    }
  }
  return out;
}

/** Interface models kept per interface, and their biggest side (a chathead is 32): a clip can't make the viewer rasterize without bound. */
const MODELS_PER_GROUP = 8;
const MODEL_MAX_SIZE = 192;

/**
 * Chatbox dialogues whose item is a model component (IF_SETOBJECT on it), by group: its size. The client
 * draws such an item as a model the component's size and writes no quantity (the dialogue scripts pass a
 * zoom-like 400 as the quantity). Older recordings carry it as an item (no size), drawn as a model here,
 * counted against MODELS_PER_GROUP like any other model (a crafted clip can't make thousands).
 */
export const DIALOG_ITEM_MODELS: ReadonlyMap<number, number> = new Map([
  [193, 64], // one item ("A dark power emanates from the relic.")
  [11, 50], // two items
]);

/** `itemModel`: the size the group's items draw at as models (DIALOG_ITEM_MODELS), or 0 for plain items. */
export function parseUiItems(v: unknown, bound = UI_BOUND, itemModel = 0): SideItem[] {
  let models = 0;
  const items: SideItem[] = [];
  if (!Array.isArray(v)) return items;
  // Positions and sizes stay within a canvas's bounds (replays are untrusted: no huge loops when drawn).
  const pos = (x: unknown) => Math.max(-bound, Math.min(bound, n(x)));
  const size = (x: unknown) => Math.max(0, Math.min(bound, n(x)));
  {
    for (const e of v.slice(0, 3000)) {
      if (!Array.isArray(e)) continue;
      const [k, x, y] = [n(e[0]), pos(e[1]), pos(e[2])];
      // Newer recordings: a sprite's tiling flag, an item's quantity mode, and, when a layer cuts it, its
      // clip as rows [top, bottom) and columns [left, right). Older ones sent rows alone (no flag).
      const clip = (at: number) => (e.length >= at + 4 ? { rows: [n(e[at]), n(e[at + 1])] as [number, number], cols: [n(e[at + 2]), n(e[at + 3])] as [number, number] } : e.length >= at + 2 ? { rows: [n(e[at]), n(e[at + 1])] as [number, number] } : {});
      if (k === 0) {
        // Old: 7 entries, or 9 with rows. New: 8 (with flags: 1 tiled, 2 and 4 mirrored across and down), or 12 with the clip.
        const flagged = e.length % 2 === 0;
        const f = n(e[7]);
        items.push({ k: 'sprite', x, y, w: size(e[3]), h: size(e[4]), sprite: n(e[5]), opacity: n(e[6]), ...(flagged ? { tiled: (f & 1) === 1, ...((f & 6) !== 0 ? { flip: (f >> 1) & 3 } : {}), ...clip(8) } : clip(7)) });
      } else if (k === 1 && typeof e[10] === 'string')
        items.push({ k: 'text', x, y, w: size(e[3]), h: size(e[4]), font: n(e[5]), colour: n(e[6]) & 0xffffff, ...(n(e[6]) >>> 24 ? { opacity: n(e[6]) >>> 24 } : {}), xAlign: n(e[7]), yAlign: n(e[8]), shadow: e[9] === 1, text: e[10].slice(0, 600), ...clip(11) });
      // Old: 5 entries. New: 6 (with the quantity mode), or 10 with the clip; one more at the end (7 or 11) is the widget's
      // opacity, sent only when it isn't 0 (after the clip, so a site that doesn't know it still reads the clip).
      else if (k === 2 && itemModel > 0) {
        if (models++ < MODELS_PER_GROUP) items.push({ k: 'model', x, y, w: itemModel, h: itemModel, type: 4, id: n(e[3]), anim: -1, rotX: 0, rotY: 0, rotZ: 0, zoom: 1, since: 0, objView: true });
      } else if (k === 2) {
        const op = e.length === 7 || e.length === 11 ? Math.max(0, Math.min(255, n(e[e.length - 1]))) : 0;
        items.push({ k: 'item', x, y, id: n(e[3]), qty: n(e[4]), ...(e.length >= 6 ? { qmode: n(e[5]), ...clip(6) } : {}), ...(op ? { opacity: op } : {}) });
      }
      else if (k === 3) items.push({ k: 'box', x, y, w: size(e[3]), h: size(e[4]), colour: n(e[5]), opacity: n(e[6]), filled: e[7] === 1 });
      else if (k === 4) items.push({ k: 'engine', x, y, w: size(e[3]), h: size(e[4]), content: n(e[5]), sprite: n(e[6]) });
      else if (k === 5 && models++ < MODELS_PER_GROUP && MODEL_TYPES.has(n(e[5])) && (n(e[6]) >= 0 || n(e[5]) === 3))
        items.push({ k: 'model', x, y, w: Math.min(size(e[3]), MODEL_MAX_SIZE), h: Math.min(size(e[4]), MODEL_MAX_SIZE), type: n(e[5]), id: n(e[6]), anim: n(e[7]), rotX: n(e[8]) & 2047, rotY: n(e[9]) & 2047, rotZ: n(e[10]) & 2047, zoom: Math.max(1, Math.min(1 << 16, n(e[11]))), since: 0 });
      else if (k === 5 && !MODEL_TYPES.has(n(e[5]))) noteProblem('interface_unknown', `model type ${n(e[5])}`);
      else if (k === 6) items.push({ k: 'nest', x: 0, y: 0, group: Math.max(0, Math.min(0xffff, n(e[1]))) });
      else if (k > 6 || k < 0 || (k === 1 && typeof e[10] !== 'string')) noteProblem('interface_unknown', `kind ${k}`);
    }
  }
  return withEngineText(items);
}

/**
 * Text the client writes in parts it gives a content type (the logout tab's "World Switcher" button, 206, and its
 * "Click here to logout" panel, 205): bold 12, white, shadowed, centred. Reel recorded such a part as an engine
 * part only, so its text was lost; newer Reel sends the text too (a text part on the same box), drawn as sent.
 */
export const ENGINE_TEXT: ReadonlyMap<number, string> = new Map([
  [205, 'Click here to logout'],
  [206, 'World Switcher'],
]);

/** The engine parts' text (ENGINE_TEXT) added after each, unless a text part already sits on the same box. */
export function withEngineText(items: SideItem[]): SideItem[] {
  if (!items.some((it) => it.k === 'engine' && ENGINE_TEXT.has(it.content))) return items;
  const out: SideItem[] = [];
  for (const it of items) {
    out.push(it);
    if (it.k !== 'engine') continue;
    const text = ENGINE_TEXT.get(it.content);
    if (!text || items.some((t) => t.k === 'text' && t.x === it.x && t.y === it.y && t.w === it.w && t.h === it.h)) continue;
    out.push({ k: 'text', x: it.x, y: it.y, w: it.w, h: it.h, font: 496, colour: 0xffffff, xAlign: 1, yAlign: 1, shadow: true, text });
  }
  return out;
}

/** The boss health bar at the top (interface 303): it fades in and out as a whole. */
export const BOSS_BAR = 303;

/**
 * The boss bar fades as one layer: its scripts set the boxes' and sprite's opacity, and the client draws its
 * name and health text faded as much (the real client's frames show them dim mid-fade; the recording gives
 * the text no opacity). Its text takes its first box's opacity.
 */
export function layerFaded(group: number, items: SideItem[]): SideItem[] {
  if (group !== BOSS_BAR) return items;
  const box = items.find((it) => it.k === 'box');
  const o = box && box.k === 'box' ? box.opacity : 0;
  if (!(o > 0)) return items;
  return items.map((it) => (it.k === 'text' && !it.opacity ? { ...it, opacity: o } : it));
}

/**
 * Gives each model the tick its animation started: the tick it first showed, or, when the same model
 * with the same animation was already up in that interface, when that one started.
 */
export function stampModels(items: SideItem[], prev: readonly SideItem[] | undefined, tick: number, npcOf?: (index: number) => number): SideItem[] {
  if (!items.some((it) => it.k === 'model')) return items;
  const was = new Map<string, number>();
  for (const p of prev ?? []) if (p.k === 'model') was.set(`${p.type}:${p.id}:${p.anim}`, p.since);
  const out: SideItem[] = [];
  for (let it of items) {
    if (it.k === 'model') {
      // An npc's chathead by its index in the scene: the npc that index was that tick (else left out).
      if (it.type === 6) {
        const npc = npcOf?.(it.id) ?? -1;
        if (npc < 0) continue;
        it = { ...it, type: 2, id: npc };
      }
      it = { ...it, since: was.get(`${it.type}:${it.id}:${it.anim}`) ?? tick };
    }
    out.push(it);
  }
  return out;
}

/** A frame's npcs by their index in the scene (actor key `n<index>`): their npc ids, -1 when not there. */
export function npcIndexOf(frame: readonly unknown[] | undefined): (index: number) => number {
  const actors = frame?.[2];
  return (index) => {
    if (!Array.isArray(actors)) return -1;
    const a = actors.find((x) => Array.isArray(x) && x[0] === `n${index}`) as unknown[] | undefined;
    return a && typeof a[1] === 'number' ? a[1] : -1;
  };
}

/** The interface groups a patch carries (`w` + group: its items; an empty list when it closed). */
export function patchGroups(patch: unknown): [number, unknown][] {
  if (!patch || typeof patch !== 'object') return [];
  const out: [number, unknown][] = [];
  for (const [k, v] of Object.entries(patch)) if (/^w\d{1,5}$/.test(k)) out.push([Number(k.slice(1)), v]);
  return out.slice(0, 300);
}

export interface HudChatLine {
  type: number;
  name: string;
  text: string;
  /** Epoch ms it arrived (the frame that brought it, or its own when the line carries one): Chat Timestamps' time. */
  ms?: number;
  /** The friends chat or clan channel it came in on (newer recordings, the line's 5th element): drawn as "[The AFK Spot]" before it. */
  channel?: string;
  /**
   * The name and the words as the streamer's chat box drew them, when a plugin painted them as drawn (`cp`, linkDrawn: the
   * Anvil plugin's Supporter colours, star, tenure badge and chat icon). Same visible text as `name` / `text`, other tags only.
   */
  drawnName?: string;
  drawnText?: string;
}

/** Chat markup a drawn line may carry: colours, icons, line breaks and text, nothing else. */
const DRAWN_MARKUP = /^(?:<(?:col=[0-9a-fA-F]{6}|\/col|img=\d{1,4}|br)>|[^<>])*$/;
const visibleText = (s: string): string => s.replace(/<[^>]*>/g, '').replace(/\u00a0/g, ' ').trim();
/** A drawn form (`cp`) when it is that text with other tags only, else undefined. */
function drawnForm(v: unknown, as: unknown, max: number): string | undefined {
  return typeof v === 'string' && typeof as === 'string' && v.length <= max && DRAWN_MARKUP.test(v) && visibleText(v) === visibleText(as) ? v : undefined;
}

/** Recorded chat lines (their arrays in `chat`) -> how the chat box drew them, from the `cp` entries naming them. */
const drawnOf = new WeakMap<object, { name?: string; text?: string }>();
const linked = new WeakSet<object>();
/** Frames back from a `cp` entry its line may be in (Reel names it a tick or a few after the line). */
const DRAWN_BACK = 8;

/**
 * Ties each `cp` entry ([type, name, text, drawn name, drawn text]) to the line it names: the newest not yet tied with the
 * same type, name and text, in its frame or the few before. The line then draws as drawn from its own tick on (no plain
 * flash before the entry's tick). Each `cp` list is read once; the frames are never changed.
 */
export function linkDrawn(frames: readonly (readonly unknown[])[]): void {
  for (let i = 0; i < frames.length; i++) {
    const cp = framePatch(frames[i])?.cp;
    if (!Array.isArray(cp) || linked.has(cp)) continue;
    linked.add(cp);
    for (const e of cp.slice(0, 50)) {
      if (!Array.isArray(e) || typeof e[2] !== 'string') continue;
      let line: unknown[] | null = null;
      for (let j = i; j >= Math.max(0, i - DRAWN_BACK) && !line; j--) {
        const chat = framePatch(frames[j])?.chat;
        if (Array.isArray(chat))
          for (let k = chat.length - 1; k >= 0 && !line; k--) {
            const l = chat[k];
            if (Array.isArray(l) && l[0] === e[0] && (l[1] ?? '') === (e[1] ?? '') && l[2] === e[2] && !drawnOf.has(l)) line = l;
          }
      }
      if (!line) continue;
      const name = drawnForm(e[3], line[1], 600);
      const text = drawnForm(e[4], line[2], 800);
      if (name || text) drawnOf.set(line, { ...(name ? { name } : {}), ...(text ? { text } : {}) });
    }
  }
}

/** Chat lines kept (the chatbox shows the last few that fit). */
export const CHAT_KEEP = 50;

/** The `ui` element of a frame, as the plugin writes it. */
export interface HudPatch {
  inv?: number[];
  eq?: number[];
  pray?: number;
  orbs?: number[];
  xp?: number[];
  chat?: unknown[];
  /** Chat lines as the chat box drew them (linkDrawn). */
  cp?: unknown[];
  side?: unknown;
  tabs?: unknown[];
  rp?: unknown;
  sl?: unknown;
  sc?: unknown;
  mus?: unknown;
  snd?: unknown;
  pin?: unknown;
}

export const INV_SLOTS = 28;
export const EQ_SLOTS = 14;

/** Equipment slot indexes (container 94). 6, 8 and 11 are the body's arms, hair and jaw: never items. */
export const EQ = { HEAD: 0, CAPE: 1, AMULET: 2, WEAPON: 3, BODY: 4, SHIELD: 5, LEGS: 7, GLOVES: 9, BOOTS: 10, RING: 12, AMMO: 13 } as const;

const EMPTY: HudItem = Object.freeze({ id: -1, qty: 0 });
const NO_XP: readonly HudXpDrop[] = Object.freeze([]);

export const EMPTY_HUD: HudState = Object.freeze({
  inv: Object.freeze(Array.from({ length: INV_SLOTS }, () => EMPTY)),
  eq: Object.freeze(Array.from({ length: EQ_SLOTS }, () => EMPTY)),
  pray: 0,
  orbs: null,
  xp: NO_XP,
  chat: Object.freeze([]) as readonly HudChatLine[],
  openTab: -1,
  side: new Map(),
  sideSeen: false,
  ui: null,
  known: false,
});

const int = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback);
const clampInt = (v: unknown, lo: number, hi: number, fallback = lo) => Math.max(lo, Math.min(hi, int(v, fallback)));

/** `mus`, or null when it isn't one. */
export function parseMusic(v: unknown): HudMusic | null {
  if (!Array.isArray(v) || v.length < 4 || !v.slice(0, 5).every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  return { track: clampInt(v[0], -1, 1 << 20, -1), music: clampInt(v[1], 0, 255), sound: clampInt(v[2], 0, 255), area: clampInt(v[3], 0, 255), master: clampInt(v[4], 0, 255, 255) };
}

/** Sounds played in one tick kept, at most. */
export const MAX_SOUNDS = 64;
/** The world's furthest edge in 1/128 tile (a sound placed beyond it is nonsense). */
const WORLD_UNITS = 1 << 22;

/** `snd`: the sounds as recorded, capped; broken entries dropped. */
export function parseSounds(v: unknown): ReplaySound[] {
  if (!Array.isArray(v)) return [];
  const out: ReplaySound[] = [];
  for (const e of v.slice(0, MAX_SOUNDS)) {
    if (!Array.isArray(e) || e.length < 6 || !e.slice(0, 6).every((x) => typeof x === 'number' && Number.isInteger(x))) continue;
    const [id, delay, loops, x, y, range] = e as number[];
    if (id < 0 || id > 1 << 20) continue;
    const area = x >= 0 && y >= 0 && x < WORLD_UNITS && y < WORLD_UNITS;
    out.push({ id, delay: Math.max(0, Math.min(1000, delay)), loops: Math.max(0, Math.min(255, loops)), x: area ? x : -1, y: area ? y : -1, range: area ? Math.max(0, Math.min(255, range)) : 0 });
  }
  return out;
}

/** `[id, qty, id, qty, ...]` into `size` slots (missing slots empty; extra pairs dropped). */
export function parseItems(flat: unknown, size: number): HudItem[] {
  const out: HudItem[] = [];
  const arr = Array.isArray(flat) ? flat : [];
  for (let i = 0; i < size; i++) {
    const id = int(arr[i * 2], -1);
    const qty = int(arr[i * 2 + 1]);
    out.push(id < 0 ? EMPTY : { id, qty });
  }
  return out;
}

export function parseOrbs(v: unknown): HudOrbs | null {
  if (!Array.isArray(v) || v.length < 6) return null;
  const [hp, maxHp, prayer, maxPrayer, run, spec, poison] = v.slice(0, 7).map((n) => int(n));
  return { hp, maxHp, prayer, maxPrayer, run, spec, ...(v.length >= 7 ? { poison } : {}) };
}

/** The rune pouch's 12 varbits (types 0-23, amounts 0 up), or null when not twelve numbers. */
export function parseRunePouch(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length !== 12 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  return v.map((x, i) => (i < 6 ? Math.max(0, Math.min(255, Math.trunc(x))) : Math.max(0, Math.min(2_147_483_647, Math.trunc(x)))));
}

export function parseXp(v: unknown): HudXpDrop[] {
  if (!Array.isArray(v)) return [];
  const out: HudXpDrop[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) {
    const skill = int(v[i], -1);
    const amount = int(v[i + 1]);
    if (skill >= 0 && amount > 0) out.push({ skill, amount });
  }
  return out;
}

/**
 * A window's first frame's `xpb` (lib/replaySessionRules assembleWindow): the gains of the ticks before it,
 * each with how many ticks before the frame (1 the tick before), oldest first. At most 64 ticks back.
 */
export function parseEarlyXp(frame: readonly unknown[] | undefined): { before: number; drops: HudXpDrop[] }[] {
  const ui = frame?.[5];
  const v = ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>).xpb : undefined;
  const f0 = frame?.[0];
  if (!Array.isArray(v) || typeof f0 !== 'number' || !Number.isFinite(f0)) return [];
  const out: { before: number; drops: HudXpDrop[] }[] = [];
  for (const e of v.slice(-16)) {
    if (!Array.isArray(e) || typeof e[0] !== 'number' || !Number.isFinite(e[0]) || e[0] >= f0) continue;
    const before = Math.round((f0 - e[0]) / 600);
    const drops = parseXp(e.slice(1));
    if (before >= 1 && before <= 64 && drops.length) out.push({ before, drops });
  }
  return out;
}

/** The `ui` element of a frame (index 5), or undefined. */
export function framePatch(frame: readonly unknown[] | undefined): HudPatch | undefined {
  const ui = frame?.[5];
  return ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as HudPatch) : undefined;
}

/** Same items as before? (keeps the previous array so unchanged containers stay shared) */
function sameItems(a: readonly HudItem[], b: readonly HudItem[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].qty !== b[i].qty) return false;
  return true;
}

/** The state after one tick: `prev` patched by the tick's `ui` (xp replaced, never accumulated). */
export function applyHudPatch(prev: HudState, patch: HudPatch | undefined, tick = 0, npcOf?: (index: number) => number, ms?: number): HudState {
  // Chat Channels' join/leave lines leave the chatbox a few ticks after they came.
  const chat = ms === undefined ? prev.chat : liveChat(prev.chat, ms, (prev.chatbox ?? DEFAULT_CHATBOX).joinLeaveTicks);
  if (chat !== prev.chat) prev = { ...prev, chat };
  if (!patch) return prev.xp.length || prev.sounds ? { ...prev, xp: NO_XP, sounds: undefined } : prev;
  const next: HudState = { ...prev, xp: NO_XP, sounds: undefined, known: true };
  const cb = foldChatbox(prev.chatbox ?? DEFAULT_CHATBOX, patch as Record<string, unknown>);
  if (cb !== (prev.chatbox ?? DEFAULT_CHATBOX)) next.chatbox = cb;
  if ('sl' in patch) next.scroll = parseScrollLayers(patch.sl);
  if ('mus' in patch) next.music = parseMusic(patch.mus) ?? prev.music;
  if ('snd' in patch) {
    const snd = parseSounds(patch.snd);
    if (snd.length) next.sounds = snd;
  }
  if ('inv' in patch) {
    const inv = parseItems(patch.inv, INV_SLOTS);
    if (!sameItems(inv, prev.inv)) next.inv = inv;
  }
  if ('eq' in patch) {
    const eq = parseItems(patch.eq, EQ_SLOTS);
    if (!sameItems(eq, prev.eq)) next.eq = eq;
  }
  if ('pray' in patch) next.pray = int(patch.pray) >>> 0;
  if ('orbs' in patch) next.orbs = parseOrbs(patch.orbs) ?? prev.orbs;
  if ('rp' in patch) {
    const rp = parseRunePouch(patch.rp);
    if (!rp || !prev.rp || rp.some((x, i) => x !== prev.rp![i])) next.rp = rp;
  }
  if ('xp' in patch) {
    const xp = parseXp(patch.xp);
    if (xp.length) next.xp = xp;
  }
  if ('side' in patch) {
    next.side = parseSide(patch.side) ?? prev.side;
    next.sideSeen = true;
  }
  const groups = patchGroups(patch);
  if (groups.length) {
    const side = new Map(next.side);
    for (const [g, v] of groups) {
      const items = layerFaded(g, stampModels(notLaidOut(parseUiItems(v, UI_BOUND, DIALOG_ITEM_MODELS.get(g) ?? 0), side.get(g)), side.get(g), tick, npcOf));
      if (!items.length) side.delete(g);
      // The client has a few dozen open at most; more is a broken or forged recording.
      else if (side.has(g) || side.size < MAX_UI_GROUPS) side.set(g, items);
    }
    next.side = side;
    next.sideSeen = true;
  }
  const raw = patch as { cv?: unknown; wo?: unknown };
  if (Array.isArray(raw.cv) || Array.isArray(raw.wo)) {
    const cv = Array.isArray(raw.cv) ? raw.cv : prev.ui?.canvas;
    const w = Math.max(1, Math.min(MAX_CANVAS[0], n(cv?.[0])));
    const h = Math.max(1, Math.min(MAX_CANVAS[1], n(cv?.[1])));
    const order = Array.isArray(raw.wo) ? raw.wo.slice(0, 300).map(n) : (prev.ui?.order ?? []);
    // The minimap zoom (pixels a tile, x100; newer clips), kept sane.
    const z = Array.isArray(raw.cv) && typeof raw.cv[2] === 'number' ? Math.max(2, Math.min(8, raw.cv[2] / 100)) : prev.ui?.mapZoom;
    // The width the canvas showed at (newer clips; bigger in stretched mode, where the mouse cursor is not stretched).
    const sw = Array.isArray(raw.cv) && typeof raw.cv[3] === 'number' ? Math.max(1, Math.min(4 * MAX_CANVAS[0], n(raw.cv[3]))) : Array.isArray(raw.cv) ? undefined : prev.ui?.shownWidth;
    next.ui = { canvas: [w, h], order, ...(z ? { mapZoom: z } : {}), ...(sw ? { shownWidth: sw } : {}) };
    // The client's brightness x100 (newer clips): kept to what the client offers and a little either side.
    if (Array.isArray(raw.cv)) {
      const b = raw.cv[4];
      next.brightness = typeof b === 'number' && b >= 40 && b <= 120 ? snapBrightness(b / 100) : undefined;
    }
    next.sideSeen = true;
  }
  if (Array.isArray(patch.tabs) && typeof patch.tabs[2] === 'number') next.openTab = int(patch.tabs[2], -1);
  if ('pin' in patch) next.pin = patch.pin === true || patch.pin === 1;
  if (Array.isArray(patch.chat)) {
    const lines: HudChatLine[] = [];
    for (const l of patch.chat) {
      if (!Array.isArray(l) || typeof l[2] !== 'string') continue;
      // A line carried from before a live window may bring its own time (a 4th element).
      const at = typeof l[3] === 'number' && Number.isFinite(l[3]) ? l[3] : ms;
      // The name with its rank and account icons (<img=n>) in newer recordings; the channel (5th element) when it came in one.
      let channel = typeof l[4] === 'string' && l[4] ? l[4].replace(/<[^>]*>/g, '').slice(0, 40) : '';
      // A clan notice with no channel (Chat Channels' "Gym Main has left." goes with no sender): the client still writes
      // the clan's name before it, the one its chat lines came in.
      if (!channel && CLAN_OF_NOTICE.has(int(l[0]))) channel = clanChannel(CLAN_OF_NOTICE.get(int(l[0]))!, lines, prev.chat);
      const d = drawnOf.get(l);
      lines.push({ type: int(l[0]), name: typeof l[1] === 'string' ? l[1].slice(0, 64) : '', text: l[2].slice(0, 200), ...(at !== undefined ? { ms: at } : {}), ...(channel ? { channel } : {}), ...(d?.name ? { drawnName: d.name } : {}), ...(d?.text ? { drawnText: d.text } : {}) });
    }
    if (lines.length) {
      next.chat = [...prev.chat, ...lines].slice(-CHAT_KEEP);
      // Lines carried into a window's first tick bring their own time: a join/leave line already timed out
      // never shows, not even for that tick.
      if (ms !== undefined && lines.some((l) => l.ms !== ms)) next.chat = liveChat(next.chat, ms, (next.chatbox ?? DEFAULT_CHATBOX).joinLeaveTicks);
    }
  }
  return next;
}

/** Clan notices (43 the clan's, 46 the guest clan's) to the types of that clan's lines (chat 41 / 44 and its notices). */
const CLAN_OF_NOTICE: ReadonlyMap<number, readonly number[]> = new Map([
  [43, [41, 43]],
  [46, [44, 46]],
]);

/** The channel the newest of these lines (of `types`) came in, the newest first; '' when none is known. */
function clanChannel(types: readonly number[], ...lists: readonly (readonly HudChatLine[])[]): string {
  for (const list of lists) for (let i = list.length - 1; i >= 0; i--) if (list[i].channel && types.includes(list[i].type)) return list[i].channel!;
  return '';
}

/** The player's look at a frame (its `me` actor's look ref, else its key), kept on the state. */
function withMe(s: HudState, frame: readonly unknown[] | undefined): HudState {
  const actors = frame?.[2];
  if (!Array.isArray(actors)) return s;
  const me = actors.find((a) => Array.isArray(a) && a[0] === 'me') as unknown[] | undefined;
  if (!me) return s;
  const look = typeof me[10] === 'string' && me[10] ? me[10] : 'me';
  return look === s.meLook ? s : { ...s, meLook: look };
}

/** A frame's epoch ms (its first element), when it is one. */
const frameMs = (f: readonly unknown[] | undefined): number | undefined => (typeof f?.[0] === 'number' && Number.isFinite(f[0]) ? f[0] : undefined);

/** The interface at tick `index` (clamped), folding every frame's patch up to it. */
export function hudStateAt(frames: readonly (readonly unknown[])[], index: number): HudState {
  linkDrawn(frames);
  let s = EMPTY_HUD;
  const end = Math.min(Math.floor(index), frames.length - 1);
  for (let i = 0; i <= end; i++) s = withMe(applyHudPatch(s, framePatch(frames[i]), i, npcIndexOf(frames[i]), frameMs(frames[i])), frames[i]);
  return s;
}

/** The interface at every tick (index i = state after frame i). */
export function hudTimeline(frames: readonly (readonly unknown[])[]): HudState[] {
  const out: HudState[] = [];
  let s = EMPTY_HUD;
  linkDrawn(frames);
  frames.forEach((f, i) => out.push((s = withMe(applyHudPatch(s, framePatch(f), i, npcIndexOf(f), frameMs(f)), f))));
  steadyRebuilds(out);
  const early = parseEarlyXp(frames[0]);
  if (early.length && out[0]) out[0] = { ...out[0], xpEarly: early.flatMap((e) => e.drops.map((d) => ({ ...d, tick: -e.before }))) };
  // Scrolling between ticks rides the frame after: kept on the tick it follows.
  for (let i = 0; i + 1 < out.length; i++) {
    if (!out[i].scroll?.length) continue;
    // The Anvil plugin's scroll samples ([[ms, [id, x, y]..]..]); Reel's `sc` is the scene ([baseX, baseY, w, h]), not these.
    const sc = framePatch(frames[i + 1])?.sc;
    if (!Array.isArray(sc) || !sc.every((e) => Array.isArray(e))) continue;
    const samples = parseScrollSamples(sc, Number(frames[i + 1][0]) - Number(frames[i][0]));
    if (samples.length) out[i] = { ...out[i], scrollSamples: samples };
  }
  betweenTicks(frames, out);
  return out;
}

/** Interface changes kept a tick, at most (the plugin sends 30), and the parts one interface may hold. */
const MAX_SUBS = 30;
const MAX_PARTS = 3000;
const MAX_INTERACT = 60;
/** Lists one change may touch: the open interfaces at most, and `sl` and `wo`. */
const MAX_CHANGE_KEYS = MAX_UI_GROUPS + 2;
/** Parts one change may parse, summed over its lists (a forged recording can't make each re-parse huge). */
export const MAX_CHANGE_PARTS = 6000;
/** Ticks whose states between ticks are kept built (the one drawn, and a few either side while scrubbing). */
const SUB_TICKS_KEPT = 8;
/** Menu entries kept (the client's menu holds far fewer). */
export const MAX_MENU_ENTRIES = 64;
const isList = (k: string) => k === 'sl' || /^w\d{1,5}$/.test(k);

/**
 * One `wf` change applied to the interface's lists as recorded (`lists`, updated): `wo` whole, `sl` and
 * each interface as [kept from the start, kept from the end, the parts between]. The patch to apply.
 */
export function spliceLists(lists: Map<string, unknown[]>, change: Record<string, unknown>, budget = { left: MAX_CHANGE_PARTS }): HudPatch {
  const patch: Record<string, unknown> = {};
  let keys = 0;
  for (const k in change) {
    if (keys++ >= MAX_CHANGE_KEYS) break;
    const v = change[k];
    if (k === 'wo') patch.wo = v;
    else if (k === 'pin') patch.pin = v;
    else if (isList(k) && Array.isArray(v) && v.length === 3 && Array.isArray(v[2])) {
      const was = lists.get(k) ?? [];
      const keep = Math.max(0, Math.min(was.length, int(v[0])));
      const tail = Math.max(0, Math.min(was.length - keep, int(v[1])));
      const list = [...was.slice(0, keep), ...v[2].slice(0, MAX_PARTS), ...was.slice(was.length - tail)].slice(0, MAX_PARTS);
      // Every list applied is parsed whole: charged to the change's budget, the rest of the change left out.
      if (list.length > budget.left) break;
      budget.left -= list.length;
      lists.set(k, list);
      patch[k] = list;
    }
  }
  return patch as HudPatch;
}

const pair = (a: unknown, b: unknown): [string, string] => [typeof a === 'string' ? a.slice(0, 200) : '', typeof b === 'string' ? b.slice(0, 200) : ''];
const spot = (v: unknown) => (Array.isArray(v) && v.length >= 3 ? { x: clampInt(v[0], -UI_BOUND, UI_BOUND), y: clampInt(v[1], -UI_BOUND, UI_BOUND), id: int(v[2], -1) } : null);

const pairsOf = (v: unknown[]): [string, string][] => {
  const texts = v.slice(0, 2 * MAX_MENU_ENTRIES);
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < texts.length; i += 2) pairs.push(pair(texts[i], texts[i + 1]));
  return pairs;
};

/** An `ix` sample's sub-menus ([menu width, [rows], [row, x, y, w, h, [option, target, ...]] or 0]), or undefined (older recordings). */
export function parseSubMenu(v: unknown): HudSubMenu | undefined {
  if (!Array.isArray(v) || v.length < 3 || !Array.isArray(v[1])) return undefined;
  const rows = v[1].slice(0, MAX_MENU_ENTRIES).map((r) => int(r, -1)).filter((r) => r >= 0 && r < MAX_MENU_ENTRIES);
  const o = v[2];
  const open = Array.isArray(o) && o.length >= 6 && Array.isArray(o[5])
    ? {
        row: clampInt(o[0], 0, MAX_MENU_ENTRIES),
        x: clampInt(o[1], -UI_BOUND, UI_BOUND),
        y: clampInt(o[2], -UI_BOUND, UI_BOUND),
        w: clampInt(o[3], 0, UI_BOUND),
        h: clampInt(o[4], 0, UI_BOUND),
        entries: pairsOf(o[5]),
      }
    : null;
  return { width: clampInt(v[0], 0, UI_BOUND), rows, open };
}

/** One `ix` sample's state ([menu [x, y] or 0, entries, [option, target, ...], selected or 0, dragged or 0, button, sub-menus]), or null when it isn't one. */
export function parseInteract(v: unknown): HudInteract | null {
  if (!Array.isArray(v) || v.length < 5 || !Array.isArray(v[2])) return null;
  const pairs = pairsOf(v[2]);
  const m = v[0];
  const open = Array.isArray(m) && m.length >= 2;
  const sub = open ? parseSubMenu(v[6]) : undefined;
  return {
    menu: open ? { x: clampInt(m[0], -UI_BOUND, UI_BOUND), y: clampInt(m[1], -UI_BOUND, UI_BOUND), entries: pairs } : null,
    count: clampInt(v[1], 0, 1 << 16),
    top: !open && pairs.length ? pairs[0] : null,
    selected: spot(v[3]),
    dragged: spot(v[4]),
    ...(typeof v[5] === 'number' && v[5] !== 0 ? { held: true } : {}),
    ...(sub ? { sub } : {}),
  };
}

/**
 * The interface between ticks (newer recordings): the frame after tick i carries `wf`, the interface as it
 * changed on each client frame since tick i ([ms after it, change]), and `ix`, the menu and items under the
 * mouse as they changed. Tick i's state gets `subs` (its interface from each change on) and `interact`
 * (what showed for the mouse from each change on, starting with what showed at the tick).
 */
function betweenTicks(frames: readonly (readonly unknown[])[], out: HudState[]): void {
  // Each interface's list as the plugin last walked it at a tick (what `wf` changes are against).
  const lists = new Map<string, unknown[]>();
  let shown: HudInteract | null = null;
  for (let i = 0; i < out.length; i++) {
    const p = framePatch(frames[i]);
    if (p) for (const [k, v] of Object.entries(p)) if (isList(k) && Array.isArray(v) && (lists.has(k) || lists.size < MAX_CHANGE_KEYS * 4)) lists.set(k, v);
    const next = frames[i + 1];
    const np = framePatch(next);
    const wall = next ? Number(next[0]) - Number(frames[i][0]) : 0;
    if (!(wall > 0)) continue;
    const raw = (np ?? {}) as { wf?: unknown; ix?: unknown };
    let extra: Partial<HudState> | null = null;
    if (Array.isArray(raw.wf)) {
      // Kept raw: a tick's states between ticks are built when it is drawn (subStates), a few ticks at a time.
      const changes: { at: number; change: Record<string, unknown> }[] = [];
      for (const e of raw.wf.slice(0, MAX_SUBS)) {
        if (!Array.isArray(e) || typeof e[0] !== 'number' || !e[1] || typeof e[1] !== 'object' || Array.isArray(e[1])) continue;
        const at = Math.max(0, Math.min(1, e[0] / wall));
        if (changes.length && at < changes[changes.length - 1].at) continue;
        changes.push({ at, change: e[1] as Record<string, unknown> });
      }
      // `out` itself: the ticks after this one are filled in (and replaced) as the walk goes on.
      if (changes.length) extra = { between: { lists: new Map(lists), changes, tick: i, npcOf: npcIndexOf(frames[i]), wall, ticks: out, index: i } };
    }
    const samples: { at: number; v: HudInteract | null }[] = [{ at: 0, v: shown }];
    if (Array.isArray(raw.ix))
      for (const e of raw.ix.slice(0, MAX_INTERACT)) {
        if (!Array.isArray(e) || typeof e[0] !== 'number') continue;
        const at = Math.max(0, Math.min(1, e[0] / wall));
        if (at < samples[samples.length - 1].at) continue;
        samples.push({ at, v: (shown = parseInteract(e[1])) });
      }
    if (samples.length > 1 || shown) extra = { ...extra, interact: samples };
    if (extra) out[i] = { ...out[i], ...extra };
  }
}

type Sample = { at: number; state: HudState };

/** Ticks whose changes are kept applied (a tick drawn reads the ticks either side too). */
const RAW_TICKS_KEPT = 3 * SUB_TICKS_KEPT;
const raw = new Map<HudState, Sample[]>();
const built = new Map<HudState, Sample[]>();

/** Keeps `m` to its last `n` entries, `k` the newest. */
function lru<T>(m: Map<HudState, T>, k: HudState, v: T, n: number): T {
  m.delete(k);
  m.set(k, v);
  while (m.size > n) m.delete(m.keys().next().value!);
  return v;
}

/** A tick's states after each of its changes, as recorded (not yet held steady). */
function rawSubs(tick: HudState): Sample[] {
  const b = tick.between;
  if (!b) return [];
  const had = raw.get(tick);
  if (had) return lru(raw, tick, had, RAW_TICKS_KEPT);
  const subs: Sample[] = [];
  const lists = new Map(b.lists);
  let st: HudState = { ...tick, scrollSamples: undefined, between: undefined };
  for (const { at, change } of b.changes) {
    st = { ...applyHudPatch(st, spliceLists(lists, change), b.tick, b.npcOf), xp: tick.xp, sounds: tick.sounds };
    subs.push({ at, state: st });
  }
  return lru(raw, tick, subs, RAW_TICKS_KEPT);
}

/**
 * How long an interface may differ before it reads as a frame the client drew mid-rebuild rather than a
 * change: a client frame (20 ms) and its jitter. Back as it was within this, the change is not drawn.
 */
export const DROPOUT_MS = 35;

/**
 * A tick's interface as it stood after each change before the next tick (newer recordings), built on
 * first use and kept for the last few ticks drawn. Each change parses at most MAX_CHANGE_PARTS parts.
 *
 * A frame the client drew mid-rebuild (the prayer book remade as a hit drains prayer, the bank's tab row and
 * layout redone as an item comes out: parts gone or changed for one frame, often right at the tick) is held
 * as the frames either side show it: an interface that goes back to how it was within DROPOUT_MS keeps how
 * it was, and parts gone for one frame that the frames either side both show are put back (steadyRebuilds).
 * The tick's own state is held the same way, against the end of the tick before and the start of this one:
 * then the list starts with it, at 0.
 */
export function subStates(tick: HudState): readonly Sample[] {
  const b = tick.between;
  if (!b) return [];
  const had = built.get(tick);
  if (had) return lru(built, tick, had, SUB_TICKS_KEPT);
  // Every state from a little before the tick to a little after the next one starts, in ms from this tick.
  const seq: { t: number; state: HudState; own?: number }[] = [];
  const prev = b.ticks[b.index - 1];
  if (prev) {
    const pw = prev.between?.wall ?? b.wall;
    const ps = [{ t: -pw, state: prev }, ...rawSubs(prev).map((s) => ({ t: -pw + s.at * pw, state: s.state }))];
    // From the last one already showing DROPOUT_MS before the tick (the steady state held against).
    let k = ps.length - 1;
    while (k > 0 && ps[k].t > -DROPOUT_MS) k--;
    seq.push(...ps.slice(k));
  }
  const subs = rawSubs(tick);
  seq.push({ t: 0, state: tick, own: -1 }, ...subs.map((s, k) => ({ t: s.at * b.wall, state: s.state, own: k })));
  const next = b.ticks[b.index + 1];
  if (next) {
    seq.push({ t: b.wall, state: next });
    if (next.between) for (const s of rawSubs(next)) if (s.at * next.between.wall <= DROPOUT_MS) seq.push({ t: b.wall + s.at * next.between.wall, state: s.state });
  }
  const out: Sample[] = subs.slice();
  let before: HudState | null = null;
  for (let j = 0; j < seq.length; j++) {
    const { t, state, own } = seq[j];
    let now = state;
    if (before) {
      // The states that follow within the window (and the very next one, however late: a walk taken only on change).
      const after: HudState[] = [];
      for (let m = j + 1; m < seq.length && (m === j + 1 || seq[m].t - t <= DROPOUT_MS); m++) after.push(seq[m].state);
      const soon = after.filter((_, m) => seq[j + 1 + m].t - t <= DROPOUT_MS);
      now = heldSteady(before, state, after, soon) ?? state;
    }
    if (own !== undefined && now !== state) {
      if (own < 0) out.unshift({ at: 0, state: now });
      else out[own + (out.length - subs.length)] = { at: subs[own].at, state: now };
    }
    before = now;
  }
  return lru(built, tick, out, SUB_TICKS_KEPT);
}

/** At most this share of an interface's pieces left for one tick reads as the client rebuilding it. */
const REBUILD_SHARE = 0.5;
/** Pieces of one interface put back at most, a tick (more is a different interface). */
const GAP_MAX = 400;

const pieceKey = (it: SideItem) => JSON.stringify(it);
const listKeys = new WeakMap<readonly SideItem[], string>();

/** Whether two interface lists hold the same pieces in the same order. */
function sameList(a: readonly SideItem[], b: readonly SideItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const key = (l: readonly SideItem[]) => {
    let k = listKeys.get(l);
    if (k === undefined) listKeys.set(l, (k = l.map(pieceKey).join('\n')));
    return k;
  };
  return key(a) === key(b);
}

/**
 * `now` with the pieces that `before` and `later` both hold but `now` lacks put back, each after the
 * piece it followed in `before`; `now` itself when none are missing.
 */
function fillGap(before: readonly SideItem[], now: readonly SideItem[], later: ReadonlySet<string>): readonly SideItem[] {
  const has = new Set(now.map(pieceKey));
  // A piece `now` replaced (another of its kind in its place: the prayer orb's drained part at a new level, its frame
  // hovered) changed rather than went: never put back beside its replacement.
  const spot = (it: SideItem) => `${it.k}:${it.x}:${it.y}`;
  const taken = new Set(now.map(spot));
  const missing = new Set(before.filter((it) => !taken.has(spot(it))).map(pieceKey).filter((k) => !has.has(k) && later.has(k)));
  if (!missing.size || missing.size > GAP_MAX) return now;
  // Walk `before` in order: a missing piece goes in after the last piece of `now` seen so far.
  const at = new Map(now.map((it, i) => [pieceKey(it), i]));
  const inserts = new Map<number, SideItem[]>();
  let last = -1;
  for (const it of before) {
    const k = pieceKey(it);
    if (at.has(k)) last = Math.max(last, at.get(k)!);
    else if (missing.has(k)) inserts.set(last, [...(inserts.get(last) ?? []), it]);
  }
  const out: SideItem[] = [...(inserts.get(-1) ?? [])];
  now.forEach((it, i) => out.push(it, ...(inserts.get(i) ?? [])));
  return out;
}

/**
 * The client rebuilds some interfaces in steps (the clan tab clears its member list and fills it a
 * frame later; switching side tabs redraws the chatbox without its background for a frame): a tick read
 * between them holds the interface part gone, and the replay would hold that for a whole tick. An
 * interface down to at most half of its pieces for one tick, between ticks that hold twice as many,
 * keeps the tick before's; pieces missing for one tick only, the same before and after, are put back.
 */
export function steadyRebuilds(out: HudState[]): HudState[] {
  for (let i = 1; i + 1 < out.length; i++) {
    const side = steadySide(out[i - 1].side, out[i].side, [out[i + 1].side]);
    if (side) out[i] = { ...out[i], side };
  }
  return out;
}

/**
 * `now` held steady against the state before it and those after: `after` the next ones (each a rebuild's
 * end), `soon` those within DROPOUT_MS (an interface back exactly as it was by then keeps how it was, closed
 * for the frame or not). Null when nothing changes.
 */
function heldSteady(before: HudState, now: HudState, after: readonly HudState[], soon: readonly HudState[]): HudState | null {
  if (now.side === before.side) return null;
  let side = steadySide(before.side, now.side, after.map((s) => s.side));
  let reopened = false;
  for (const [g, b] of before.side) {
    const items = (side ?? now.side).get(g);
    if (items === b || (items && sameList(items, b))) continue;
    if (!soon.some((s) => { const l = s.side.get(g); return l !== undefined && sameList(l, b); })) continue;
    (side ??= new Map(now.side)).set(g, b);
    if (!items) reopened = true;
  }
  if (!side) return null;
  // An interface held open through a frame it was closed on keeps its place in the drawing order.
  const ui = reopened && now.ui && before.ui ? { ...now.ui, order: before.ui.order } : now.ui;
  return { ...now, side, ui };
}

/** The interfaces a list nests, in order (state.ts SideItem 'nest'). */
function nestedIn(items: readonly SideItem[]): string {
  let out = '';
  for (const it of items) if (it.k === 'nest') out += `${it.group},`;
  return out;
}

/** `now`'s parts held steady against the states either side (steadyRebuilds), or null when none change. */
function steadySide(
  before: ReadonlyMap<number, readonly SideItem[]>,
  now: ReadonlyMap<number, readonly SideItem[]>,
  after: readonly ReadonlyMap<number, readonly SideItem[]>[],
): Map<number, readonly SideItem[]> | null {
  if (now === before || !after.length) return null;
  let side: Map<number, readonly SideItem[]> | null = null;
  for (const [g, items] of now) {
    const b = before.get(g);
    const a = after[0].get(g);
    if (!b || !a || items === b || a === items) continue;
    // Another interface nested in its place (a dialogue opened in the chatbox, its messages hidden for it): a
    // change the client made, however short, never a rebuild.
    if (nestedIn(items) !== nestedIn(b)) continue;
    if (items.length <= b.length * REBUILD_SHARE && items.length <= a.length * REBUILD_SHARE) (side ??= new Map(now)).set(g, b);
    else {
      const later = new Set<string>();
      for (const s of after) for (const it of s.get(g) ?? []) later.add(pieceKey(it));
      const filled = fillGap(b, items, later);
      if (filled !== items) (side ??= new Map(now)).set(g, filled);
    }
  }
  return side;
}

/** An xp drop still on screen: `tick` is the tick it was gained on. */
export interface HudXpEvent extends HudXpDrop {
  tick: number;
}

/**
 * Xp drops gained in the `window` ticks up to and including `index`, oldest first (the renderer floats
 * them up by age).
 */
export function recentXp(timeline: readonly HudState[], index: number, window = 4): HudXpEvent[] {
  const out: HudXpEvent[] = [];
  const at = Math.floor(index);
  const end = Math.min(at, timeline.length - 1);
  // A window's first tick carries the drops just before it (negative ticks).
  for (const d of timeline[0]?.xpEarly ?? []) if (d.tick >= at - window + 1 && d.tick <= end) out.push(d);
  for (let i = Math.max(0, at - window + 1); i <= end; i++) for (const d of timeline[i].xp) out.push({ ...d, tick: i });
  return out;
}

/** Whether standard prayer `bit` (varp 83 bit) is on. */
export const prayerOn = (pray: number, bit: number) => ((pray >>> bit) & 1) === 1;
