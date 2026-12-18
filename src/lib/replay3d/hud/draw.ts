/**
 * The interface overlay: the player's own resizable-mode HUD (orbs by the minimap, the side panel
 * with inventory, worn equipment and prayers, xp drops) drawn from cache sprites and item models.
 *
 *   const assets = new HudAssets(cache);                 // after prefetchHud
 *   const timeline = hudTimeline(replay.frames);         // state.ts
 *   drawHud(ctx, hudFrame(timeline, t), layout, t);      // t: replay time in ticks (fractional)
 *
 * Each region is composed at 1x on a Surface (pure) and scaled onto the canvas with nearest-neighbour
 * sampling, so the same call draws the page overlay and exported video frames.
 */
import { IDX, type ReplayCache } from '../cache';
import { Container } from '../rs/cache/Container';
import { ByteBuffer } from '../rs/io/ByteBuffer';
import { GlyphFont } from './font';
import { scrollSampleAt, scrollSide } from './scroll';
import { ICON_H, ICON_W, PALETTE_BRIGHTNESS, snapBrightness, renderItemIcon, iconSpec, placeholderOf, showsStack, stackText, type PixelSprite } from './itemIcon';
import { BOTTOM_ICONS, EQ_SLOT_ICONS, FONT, MOD_ICONS, PRAYERS, SKILL_ICONS, SPRITE } from './plan';
import { mouseTooltipRegion } from '../overlays/tooltip';
import { hoveredItemTooltips, menuTargetIsItem } from '../overlays/itemStatsTable';
import { regenArc } from '../overlays/regen';

import { prayerOn, recentXp, subStates, type HudInteract, type HudItem, type HudState, type HudXpEvent } from './state';
import { GAME_TICK_MS, NOTIFICATION_DISPLAY, popupAt } from './notifyPopup';
import { interactRegions, onInterfaceAt, shownMouse } from './interact';

export { onInterfaceAt, shownMouse };
import { BANK_TAG_SPRITES } from './bankTagSprites';
import { isPluginSprite, pluginChatIcon, pluginSprite, pluginSpriteGen } from './pluginSprites';
import { decodeSprites, type SpriteFrame } from './sprites';
import { drawChatbox, drawEngineParts, drawMinimapBox, drawMinimapEngine, drawModernPanel, minimapSpot, modernTabRects, type HudWorld, type ModernLayout } from './modern';
import { fitClient } from '../clientFrame';
import { Surface } from './surface';
import { cursorSurface } from './cursor';
import type { CursorStyle } from '../overlays/parse';
import type { ModelItem, SideItem } from './state';
import { MODEL_PAD, WidgetModels } from './modelWidget';
import { rankChatIcon } from './chatIcons';
import { chatboxPieces, chatView, DEFAULT_CHATBOX, splitChatPieces, type ChatboxSettings, type ChatView } from './chatbox';
import { decodeIntEnum, ENUM_GROUP, RANK_ICON_SIZE, rankIconPixels } from '../overlays/players';
import { PIN_GROUP, pinScreen } from './pinScreen';
import { parseLooks } from '../planner';
import { drawItemExtras, drawStatusBars, EQUIPMENT_GROUP, type HudExtras } from './runelite';
import { hubxAboveWidgets, hubxUnderWidgets } from '../overlays/hubx/hud';

/** The orbs by the minimap (interface 160). */
const ORBS_GROUP = 160;

/** Draws what RuneLite's plugins put over one item (runelite.ts): the item's surface, its id, quantity and slot's top-left. */
type ItemHook = (sf: Surface, id: number, qty: number, x: number, y: number) => void;

/** The hook for interface `group`, or undefined without extras. */
function itemHook(a: HudAssets, ex: HudExtras | null | undefined, st: HudState, group: number): ItemHook | undefined {
  if (!ex) return undefined;
  return (sf, id, qty, x, y) => {
    if (id >= 0 && qty > 0 && qty < MISSING_QTY) drawItemExtras(sf, a, ex, st, group, id, qty, x, y);
  };
}

export type HudTab = 'combat' | 'stats' | 'inventory' | 'equipment' | 'prayer' | 'spellbook';

/** The interface each side tab shows (the plugin records them by these). */
export const TAB_GROUP: Record<HudTab, number> = { combat: 593, stats: 320, inventory: 149, equipment: 387, prayer: 541, spellbook: 218 };

/**
 * Each side tab's interfaces by its index (varc 171): combat, stats, quests (journal, quest list,
 * diaries), inventory, equipment, prayer, spellbook, clan, account, friends, logout, settings,
 * emotes, music. Only the open tab's are drawn: one that's closed isn't on screen.
 */
const SIDE_TAB_GROUPS: readonly (readonly number[])[] = [[593], [320], [629, 399, 259], [149], [387], [541], [218], [707], [109], [429], [182], [116], [216], [239]];
const SIDE_TAB_OF = new Map<number, number>(SIDE_TAB_GROUPS.flatMap((gs, i) => gs.map((g) => [g, i] as [number, number])));
/** Whether interface `g` belongs to a side tab other than the open one (`open` -1: none known open). */
export const closedTab = (g: number, open: number) => {
  const i = SIDE_TAB_OF.get(g);
  return i !== undefined && i !== open;
};

/** The recorded open tab (varc 171) to the viewer's tabs. */
export const TAB_BY_INDEX: Record<number, HudTab> = { 0: 'combat', 1: 'stats', 3: 'inventory', 4: 'equipment', 5: 'prayer', 6: 'spellbook' };

/**
 * A side tab as the client showed it (recorded, state.side), at ox, oy: sprites at their widget's size
 * and opacity, text in its font, colour and alignment, items with their quantities, boxes.
 */
const MAP_MASK_SPRITE = 1178;
const COMPASS_MASK_SPRITE = 1179;
const MASK_SPRITES = new Set([MAP_MASK_SPRITE, COMPASS_MASK_SPRITE]);
/** The client's content types for the minimap and compass widgets. */
const ORB_DRAIN_SPRITE = 1059;
const MODELS_PER_FRAME = 16;
/** Most layers the kept-drawn interfaces are cut into at their models (each a canvas-sized surface at most). */
const MAX_LAYERS = 8;
const MINIMAP_CONTENT = 1338;
const COMPASS_CONTENT = 1339;

/**
 * Rows between lines of a text component. Lines the component was sized for (its height a whole
 * number of lines, as the chatbox sizes a wrapped message) are that far apart; otherwise the font's
 * ascent plus 3.
 */
export function lineHeight(ascent: number, h: number, lines: number): number {
  if (lines > 1 && h % lines === 0 && h / lines >= ascent && h / lines <= ascent + 4) return h / lines;
  return ascent + 3;
}

/** A scroll layer's visible rows [top, bottom) and its right edge (where its scrollbar starts), in canvas pixels. */
export interface ScrollArea {
  top: number;
  bottom: number;
  right: number;
  /** The list's columns (scrollColumns): pieces in one of them below the rows are rows scrolled out of view. */
  columns?: ReadonlySet<string>;
}

/** A piece's column in a list: its kind, left edge and width. */
const columnOf = (it: SideItem) => `${it.k}:${it.x}:${'w' in it ? it.w : ICON_W}`;

/**
 * The scroll area with its list's columns: the kind, left edge and width of each piece wholly inside its
 * rows and left of its scrollbar (a member list's names, ranks and worlds). A row scrolled below the
 * list sits in the same columns; a button under the list does not.
 */
export function scrollColumns(s: ScrollArea | null, items: readonly SideItem[]): ScrollArea | null {
  if (!s) return null;
  // A column of a list holds at least two pieces in its rows.
  const seen = new Set<string>();
  const columns = new Set<string>();
  for (const it of items) {
    if (it.k !== 'text' && it.k !== 'sprite' && it.k !== 'box') continue;
    if (it.x + it.w > s.right || it.y < s.top || it.y + it.h > s.bottom) continue;
    const c = columnOf(it);
    if (seen.has(c)) columns.add(c);
    seen.add(c);
  }
  return { ...s, columns };
}

/**
 * Whether a piece is a row of the list beside a scrollbar scrolled below it: in one of its columns, left
 * of the scrollbar, and starting below its rows (what sits above may be another list beside it).
 */
export function inScrollColumns(it: SideItem, s: ScrollArea): boolean {
  return 'w' in it && it.y >= s.bottom && it.x + it.w <= s.right && !!s.columns?.has(columnOf(it));
}

const SCROLL_UP_SPRITE = 773;
const SCROLL_DOWN_SPRITE = 788;
/** The chatbox (its messages scroll; recordings before text carried its clip don't say which rows show). */
export const CHATBOX_GROUP = 162;
/** The chatbox's button row (its stones) and background sprites, and the message area's height above the row. */
const CHAT_BUTTON_ROW = 1018;
const CHATBOX_BACKGROUND = 1017;
const CHAT_AREA_H = 142;

/**
 * The scroll layer beside a scrollbar in `items` (the arrows' column: from the top of the up arrow to
 * the bottom of the down arrow), or null without one.
 */
export function scrollArea(items: readonly SideItem[]): ScrollArea | null {
  let up: SideItem | null = null;
  let down: SideItem | null = null;
  for (const it of items)
    if (it.k === 'sprite' && it.sprite === SCROLL_UP_SPRITE) up = it;
    else if (it.k === 'sprite' && it.sprite === SCROLL_DOWN_SPRITE) down = it;
  if (!up || !down || up.k !== 'sprite' || down.k !== 'sprite' || up.x !== down.x || down.y + down.h <= up.y) return null;
  return { top: up.y, bottom: down.y + down.h, right: up.x };
}

/**
 * Whether a text component is one of the scroll layer's lines: left of the scrollbar and starting above
 * the layer's bottom (what sits below it, the input line and the filter buttons, is not scrolled).
 * Wider components (the input line runs under the scrollbar) aren't either.
 */
export function inScrollArea(it: { x: number; y: number; w: number }, s: ScrollArea): boolean {
  return it.x + it.w <= s.right && it.y < s.bottom;
}

/**
 * Whether an item is in the scroll layer beside a scrollbar: left of it and not wholly above its rows
 * (what sits above, the bank's tab row, is not scrolled; what is below it is scrolled out of view).
 */
export function itemInScrollArea(it: { x: number; y: number }, s: ScrollArea): boolean {
  return it.x + ICON_W <= s.right && it.y + ICON_H > s.top;
}

/**
 * Whether the client tiles a sprite over a bigger component rather than stretching it. Recordings don't
 * say (the component's tiling flag); a component at least twice the sprite's size either way is a
 * background or an edge, which the game's interfaces tile.
 */
export function tiles(s: { canvasWidth: number; canvasHeight: number }, w: number, h: number): boolean {
  return w >= s.canvasWidth && h >= s.canvasHeight && (w >= 2 * s.canvasWidth || h >= 2 * s.canvasHeight);
}

/**
 * Whether a group's items carry the client's own clips (newer recordings: every sprite carries its tiling
 * flag, and whatever a layer cuts carries the rows and columns it shows). Then nothing is guessed from
 * scrollbars.
 */
export function exactClips(items: readonly SideItem[]): boolean {
  return items.some((it) => it.k === 'sprite' && it.tiled !== undefined);
}

/** Sets the surface's clip to an item's recorded rows and columns (canvas pixels, moved by ox, oy); false when it shows nothing. */
function clipTo(sf: Surface, ox: number, oy: number, rows: readonly [number, number] | null | undefined, cols?: readonly [number, number]): boolean {
  [sf.clipTop, sf.clipBottom, sf.clipLeft, sf.clipRight] = [rows ? oy + rows[0] : 0, rows ? oy + rows[1] : Infinity, cols ? ox + cols[0] : 0, cols ? ox + cols[1] : Infinity];
  return sf.clipTop < sf.clipBottom && sf.clipLeft < sf.clipRight;
}

function unclip(sf: Surface): void {
  [sf.clipTop, sf.clipBottom, sf.clipLeft, sf.clipRight] = [0, Infinity, 0, Infinity];
}

/**
 * `models`, when given, takes each interface model in its place (the caller draws them, as they move with
 * their animations) and returns the surface for what the client draws after it, over it; else they are
 * drawn as they first showed. What a layer cuts is drawn inside its recorded clip. Older recordings
 * don't carry clips for text and items: `scroll`, the scroll layer beside a scrollbar (scrollArea), cuts
 * its items, and its text lines too when `chat` (the chatbox's messages).
 */
/**
 * Newer recordings leave the chatbox's message area out (chat goes only as its list, private messages
 * taken out, nothing typed): its lines, scrollbar and input line drawn as the client draws them
 * (chatbox.ts), placed by the recorded button row. A recording that still has them, or a chatbox
 * showing something else (a dialogue, a prompt: text or a model above the buttons), is drawn as
 * recorded. Closed (no background, and not the transparent chatbox) it shows no lines.
 */
function chatInBox(sf: Surface, a: HudAssets, items: readonly SideItem[], st: HudState, ox: number, oy: number): void {
  const row = items.find((it) => it.k === 'sprite' && it.sprite === CHAT_BUTTON_ROW);
  if (!row) return;
  const left = row.x;
  const top = row.y - CHAT_AREA_H;
  const s = st.chatbox ?? DEFAULT_CHATBOX;
  const font = a.font(FONT.P12);
  if (!font) return;
  const opaque = items.some((it) => it.k === 'sprite' && it.sprite === CHATBOX_BACKGROUND);
  const open = opaque || s.transparent === true;
  // The split private chat sits over the game view just above the chatbox, its button row while closed.
  const bottom = open ? top : row.y;
  const gen = pluginSpriteGen(a.cache);
  drawSide(sf, a, memoPieces(splitMemo, st.chat, s, null, false, left, bottom, gen, () => splitChatPieces(st.chat, s, left, bottom)), ox, oy);
  if (items.some((it) => it.k === 'nest' || it.k === 'model' || (it.k === 'text' && it.y < row.y))) return;
  if (!open) return;
  const view = chatView(items);
  drawSide(sf, a, memoPieces(boxMemo, st.chat, s, view, opaque, left, top, gen, () => chatboxPieces(st.chat, opaque ? { ...s, transparent: false } : s, font, left, top, view)), ox, oy);
}

/** The pieces last laid out for a chat list (one entry a list; the next tick's list is a new array). */
type PieceMemo = WeakMap<readonly unknown[], { s: ChatboxSettings; view: ChatView | null; opaque: boolean; left: number; top: number; gen: number; pieces: SideItem[] }>;
const boxMemo: PieceMemo = new WeakMap();
const splitMemo: PieceMemo = new WeakMap();

/**
 * Lays out once per chat list, settings, tab view, place and recorded chat icons (`gen`: an icon's picture arriving changes
 * the widths): a frame drawn again reuses the pieces (no measuring or tag parsing per frame).
 */
function memoPieces(memo: PieceMemo, chat: readonly unknown[], s: ChatboxSettings, view: ChatView | null, opaque: boolean, left: number, top: number, gen: number, make: () => SideItem[]): SideItem[] {
  const had = memo.get(chat);
  if (had && had.s === s && had.view === view && had.opaque === opaque && had.left === left && had.top === top && had.gen === gen) return had.pieces;
  const pieces = make();
  memo.set(chat, { s, view, opaque, left, top, gen, pieces });
  return pieces;
}

export function drawSide(sf: Surface, a: HudAssets, items: readonly SideItem[], ox: number, oy: number, budget?: { left: number }, models?: (it: ModelItem) => Surface, scroll?: ScrollArea | null, chat?: boolean, mirrored?: ReadonlySet<SideItem>, hook?: ItemHook): void {
  for (const it of items) {
    if (it.k === 'model' && models) {
      sf = models(it);
      continue;
    }
    if (it.k === 'nest') continue;
    if (budget) {
      budget.left -= Math.max(64, it.k === 'item' ? 36 * 32 : it.k === 'text' ? Math.min(it.w, sf.width) * 16 : Math.min(it.w, sf.width) * Math.min(it.h, sf.height));
      if (budget.left < 0) return;
    }
    const x = ox + it.x;
    const y = oy + it.y;
    if (it.k === 'sprite') {
      // The minimap's and compass's masks: the client cuts them out with these, never draws them.
      if (MASK_SPRITES.has(it.sprite)) continue;
      // An orb's drained part, from a clip that didn't say how much: whole, it blacks the orb out. (Newer
      // recordings always say: one not cut is wholly drained.)
      if (it.sprite === ORB_DRAIN_SPRITE && !it.rows && it.tiled === undefined) continue;
      const s = a.sprite(it.sprite, it.flip ?? (mirrored?.has(it) ? 1 : 0));
      if (!s) continue;
      const alpha = 255 - Math.max(0, Math.min(255, it.opacity));
      const rows = it.rows ?? (scroll && inScrollColumns(it, scroll) ? ([scroll.top, scroll.bottom] as [number, number]) : null);
      if (clipTo(sf, ox, oy, rows, it.cols)) {
        if (s.canvasWidth === it.w && s.canvasHeight === it.h) sf.sprite(s, x, y, alpha);
        else if (it.tiled ?? tiles(s, it.w, it.h)) sf.spriteTiled(s, x, y, it.w, it.h, alpha);
        else sf.spriteScaled(s, x, y, it.w, it.h, alpha);
      }
      unclip(sf);
    } else if (it.k === 'item') {
      // Items in a scroll layer (the bank's) show only in its rows: recorded, or the rows beside a scrollbar.
      const rows = it.rows ?? (scroll && itemInScrollArea(it, scroll) ? ([scroll.top, scroll.bottom] as [number, number]) : null);
      if (rows && (rows[0] >= it.y + ICON_H || rows[1] <= it.y)) continue;
      if (clipTo(sf, ox, oy, rows, it.cols)) {
        drawItem(sf, a, { id: it.id, qty: it.qty }, x, y, it.qmode, it.opacity);
        hook?.(sf, it.id, it.qty, x, y);
      }
      unclip(sf);
    }
    else if (it.k === 'engine') continue;
    else if (it.k === 'model') {
      const p = a.widgetModels.sprite(it, undefined);
      if (p) sf.pixels(p, x + p.left, y + p.top);
    }
    else if (it.k === 'box') {
      const alpha = 255 - Math.max(0, Math.min(255, it.opacity));
      const rows = scroll && inScrollColumns(it, scroll) ? ([scroll.top, scroll.bottom] as [number, number]) : null;
      if (!clipTo(sf, ox, oy, rows)) {
        unclip(sf);
        continue;
      }
      if (it.filled) sf.fillRect(x, y, it.w, it.h, it.colour, alpha);
      else {
        sf.fillRect(x, y, it.w, 1, it.colour, alpha);
        sf.fillRect(x, y + it.h - 1, it.w, 1, it.colour, alpha);
        sf.fillRect(x, y, 1, it.h, it.colour, alpha);
        sf.fillRect(x + it.w - 1, y, 1, it.h, it.colour, alpha);
      }
      unclip(sf);
    } else {
      const f = a.font(it.font);
      if (!f) continue;
      // The rows a scroll layer shows of it: recorded, or the chatbox's message area (scrollArea).
      const rows = it.rows ?? (scroll && ((chat && inScrollArea(it, scroll)) || inScrollColumns(it, scroll)) ? ([scroll.top, scroll.bottom] as [number, number]) : null);
      if (rows && (rows[0] >= it.y + it.h || rows[1] <= it.y)) continue;
      // Broken as the client breaks it: wrapped to the component's width unless it is one line high.
      const lines = f.componentLines(it.text, it.w, it.h).slice(0, 64);
      const lh = lineHeight(f.ascent, it.h, lines.length);
      // The client's text boxes: left/centre/right, top/centre/bottom.
      let base = f.firstBaseline(y, it.h, it.yAlign, lines.length, lh);
      if (clipTo(sf, ox, oy, rows, it.cols))
        for (const line of lines) {
          const w = f.taggedWidth(line);
          const lx = it.xAlign === 0 ? x : it.xAlign === 1 ? x + (it.w >> 1) - (w >> 1) : x + it.w - w;
          f.drawTagged(sf, line, lx, base, it.colour, it.shadow ? 0x000000 : -1, 255 - (it.opacity ?? 0));
          base += lh;
        }
      unclip(sf);
    }
  }
}

/** A sprite frame mirrored on its canvas: left to right (`h`), upside down (`v`). */
export function flipFrame(s: SpriteFrame, h: boolean, v: boolean): SpriteFrame {
  const rgba = new Uint8ClampedArray(s.rgba.length);
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++) {
      const from = (y * s.width + x) * 4;
      const to = ((v ? s.height - 1 - y : y) * s.width + (h ? s.width - 1 - x : x)) * 4;
      rgba.set(s.rgba.subarray(from, from + 4), to);
    }
  return {
    ...s,
    offsetX: h ? s.canvasWidth - s.offsetX - s.width : s.offsetX,
    offsetY: v ? s.canvasHeight - s.offsetY - s.height : s.offsetY,
    rgba,
  };
}

/**
 * Older recordings don't say which sprites the client mirrors. A tab or button drawn from three pieces in
 * a row (the same size, at one height), its two ends the same sprite, has its right end mirrored: the
 * game draws them so.
 */
export function guessMirrored(items: readonly SideItem[]): Set<SideItem> {
  const out = new Set<SideItem>();
  const at = new Map<string, SideItem>();
  for (const it of items) if (it.k === 'sprite') at.set(`${it.x}:${it.y}:${it.w}:${it.h}:${it.sprite}`, it);
  for (const it of items) {
    if (it.k !== 'sprite' || it.w < 2) continue;
    const end = at.get(`${it.x + 2 * it.w}:${it.y}:${it.w}:${it.h}:${it.sprite}`);
    if (!end) continue;
    // A different sprite between them (a run of one sprite is a tiled edge, not a capped piece).
    const middle = items.some((m) => m.k === 'sprite' && m.x === it.x + it.w && m.y === it.y && m.w === it.w && m.h === it.h && m.sprite !== it.sprite && m.opacity === it.opacity);
    if (middle) out.add(end);
  }
  return out;
}

/** Decoded sprites, fonts and item icons, built on first use from prefetched groups. */
/** A kept-drawn layer of the recorded interfaces, or an interface model drawn between two (each frame, as it moves). */
type UiLayer = { x: number; y: number; surface: Surface } | ModelItem;

export class HudAssets {
  private readonly sprites = new Map<number, SpriteFrame[] | null>();
  private readonly icons = new Map<number, PixelSprite | null>();
  private readonly fonts = new Map<number, GlyphFont | null>();
  /** The last side panel drawn and what it showed (it only changes when the state or tab does). */
  panelMemo: { key: unknown[]; surface: Surface; at?: [number, number] } | null = null;
  /** The last recorded interface drawn (renderRecorded), and what it showed. */
  /** The kept-drawn interfaces: layers, and between them the models (each drawn a frame) in drawing order. */
  uiMemo: { key: unknown[]; layers: UiLayer[]; under?: UiLayer[]; at?: number } | null = null;
  /** The last status bars drawn (runelite.ts), and what they showed. */
  barsMemo: { key: unknown[]; region: { x: number; y: number; surface: Surface } | null } | null = null;

  /** Interface models (chatheads), drawn and kept per frame. */
  readonly widgetModels: WidgetModels;

  /** The palette brightness item icons are drawn in (the recorded one when known; itemIcon.ts). */
  brightness = PALETTE_BRIGHTNESS;
  /** Draws icons in brightness `b` from now on (what's drawn in another is dropped). */
  setBrightness(b: number | undefined): void {
    const v = snapBrightness(b);
    if (v === this.brightness) return;
    this.brightness = v;
    this.icons.clear();
    this.bareIcons.clear();
    this.selectedIcons.clear();
    this.panelMemo = this.uiMemo = null;
  }

  /** `looks`: the replay's looks table, for the player's own chathead. */
  constructor(
    readonly cache: ReplayCache,
    looks?: Record<string, unknown>,
  ) {
    this.widgetModels = new WidgetModels(cache, (key) => parseLooks(looks?.[key]));
  }

  frames(id: number): SpriteFrame[] | null {
    // A plugin's own sprite (Nexus Map's world map: pluginSprites.ts): from what prefetchHud fetched, never kept
    // here as missing (a live stream's image may come later). The Bank Tags tabs are drawn from our own copies.
    if (isPluginSprite(id) && !BANK_TAG_SPRITES[id]) {
      const p = pluginSprite(this.cache, id);
      return p ? [p] : null;
    }
    if (!this.sprites.has(id)) {
      let out: SpriteFrame[] | null = null;
      const own = BANK_TAG_SPRITES[id];
      // RuneLite's own sprites (negative ids: the Bank Tags tabs), not in the game cache.
      if (own) {
        const rgba = Uint8ClampedArray.from(atob(own.rgba), (c) => c.charCodeAt(0));
        out = [{ canvasWidth: own.w, canvasHeight: own.h, offsetX: 0, offsetY: 0, width: own.w, height: own.h, rgba }];
      } else if (id >= 0 && this.cache.store.holds(IDX.SPRITES, id)) {
        try {
          out = decodeSprites(Container.decode(new ByteBuffer(this.cache.store.read(IDX.SPRITES, id))).data);
        } catch {
          out = null;
        }
      } else if (id >= 0) {
        // Not fetched yet (a live stream's new chat line names a rank icon the join didn't): asked again next time.
        return null;
      }
      this.sprites.set(id, out);
    }
    return this.sprites.get(id) ?? null;
  }

  private readonly flipped = new Map<string, SpriteFrame>();

  /** A sprite's first frame; `flip` 1 mirrors it left to right, 2 upside down (3 both). */
  sprite(id: number, flip = 0): SpriteFrame | undefined {
    const s = this.frames(id)?.[0];
    if (!s || !(flip & 3)) return s;
    // A plugin sprite's image may change under its id (pluginSprites.ts): its flipped copy goes with it.
    const key = `${id}:${flip & 3}${isPluginSprite(id) ? `:${pluginSpriteGen(this.cache)}` : ''}`;
    let f = this.flipped.get(key);
    if (!f) this.flipped.set(key, (f = flipFrame(s, (flip & 1) !== 0, (flip & 2) !== 0)));
    return f;
  }

  private readonly chatIcons = new Map<number, SpriteFrame | null>();
  private readonly enums = new Map<number, Map<number, number> | null>();

  /** Chat icon `n` (`<img=n>`): as the recording pictured it (`ci`: a plugin's), else a mod icon, else a rank icon RuneLite adds after them (chatIcons.ts). */
  chatIcon(n: number): SpriteFrame | undefined {
    const rec = pluginChatIcon(this.cache, n);
    if (rec) return rec;
    const mod = this.frames(MOD_ICONS);
    if (n < 0 || !mod) return undefined;
    if (n < mod.length) return mod[n];
    if (!this.chatIcons.has(n)) {
      let out: SpriteFrame | null = null;
      let unfetched = false;
      try {
        const r = rankChatIcon(n, mod.length, (id) => {
          if (!this.enums.has(id)) {
            const f = this.cache.configArchive(ENUM_GROUP).getFile(id);
            // Not fetched yet: asked again next time.
            if (!f) {
              unfetched = true;
              return null;
            }
            this.enums.set(id, decodeIntEnum(f.data));
          }
          return this.enums.get(id) ?? null;
        });
        const s = r ? this.frames(r.sprite)?.[0] : undefined;
        // Its sprite not fetched yet: not kept as missing (fetched with the live ticks that name it).
        if ((r && !s) || unfetched) return undefined;
        if (r && s) out = { canvasWidth: RANK_ICON_SIZE, canvasHeight: RANK_ICON_SIZE, offsetX: 0, offsetY: 0, width: RANK_ICON_SIZE, height: RANK_ICON_SIZE, rgba: rankIconPixels(s.rgba, s.width, s.height, r.outline) };
      } catch {
        // The enums or sprites not fetched (prefetchHud fetches them for a replay that uses them).
        return undefined;
      }
      this.chatIcons.set(n, out);
    }
    return this.chatIcons.get(n) ?? undefined;
  }

  font(id: number): GlyphFont | null {
    if (!this.fonts.has(id)) {
      const f = this.frames(id);
      const font = f && f.length >= 256 ? new GlyphFont(f, this.cache.fontMetrics(id)) : null;
      if (font) font.icon = (n) => this.chatIcon(n);
      this.fonts.set(id, font);
    }
    return this.fonts.get(id) ?? null;
  }

  /** Whether an item id is a bank placeholder (drawn as its item, faded). */
  placeholder(id: number): boolean {
    try {
      return placeholderOf(this.cache, id) !== null;
    } catch {
      return false;
    }
  }

  private readonly selectedIcons = new Map<number, PixelSprite | null>();

  /** An item's icon as the client draws the one selected to use: a white outline round the black, no shadow. */
  selectedIcon(id: number, qty: number): PixelSprite | undefined {
    let key: number;
    try {
      key = iconSpec(this.cache, id, qty).obj.id;
    } catch {
      return undefined;
    }
    if (!this.selectedIcons.has(key)) {
      let out: PixelSprite | null = null;
      try {
        out = renderItemIcon(this.cache, id, qty, { brightness: this.brightness, selected: true }) ?? null;
      } catch {
        out = null;
      }
      this.selectedIcons.set(key, out);
    }
    return this.selectedIcons.get(key) ?? undefined;
  }

  /** The icon of an item at a quantity (keyed by the stack variant the quantity picks). */
  icon(id: number, qty: number): PixelSprite | undefined {
    let key: number;
    try {
      key = iconSpec(this.cache, id, qty).obj.id;
    } catch {
      return undefined;
    }
    if (!this.icons.has(key)) {
      let out: PixelSprite | null = null;
      try {
        out = renderItemIcon(this.cache, id, qty, { brightness: this.brightness }) ?? null;
      } catch (e) {
        console.warn('[replay3d hud] item icon', id, e);
      }
      this.icons.set(key, out);
    }
    return this.icons.get(key) ?? undefined;
  }

  private readonly bareIcons = new Map<number, PixelSprite | null>();

  /** An item's icon without its drop shadow (what RuneLite takes an item's outline from). */
  bareIcon(id: number, qty: number): PixelSprite | undefined {
    let key: number;
    try {
      key = iconSpec(this.cache, id, qty).obj.id;
    } catch {
      return undefined;
    }
    if (!this.bareIcons.has(key)) {
      let out: PixelSprite | null = null;
      try {
        out = renderItemIcon(this.cache, id, qty, { noShadow: true, brightness: this.brightness }) ?? null;
      } catch {
        out = null;
      }
      if (this.bareIcons.size > 256) this.bareIcons.clear();
      this.bareIcons.set(key, out);
    }
    return this.bareIcons.get(key) ?? undefined;
  }

  /** Whether an item stacks (its definition's flag). */
  stackable(id: number): boolean {
    try {
      return iconSpec(this.cache, id, 1).stackable;
    } catch {
      return false;
    }
  }

  showsStack(id: number, qty: number): boolean {
    try {
      return showsStack(this.cache, id, qty);
    } catch {
      return qty > 1;
    }
  }
}

export interface HudLayout {
  /** Canvas size in device pixels. */
  width: number;
  height: number;
  /** Device pixels per interface pixel (1 = the game at 1x): the client fitted whole (fitHud). */
  scale: number;
  /**
   * Where the client's top-left sits on this canvas (device pixels; default the corner), and its
   * canvas in interface pixels (default all of this one). Everything is drawn at its recorded place
   * on the client, scaled uniformly: nothing is laid out again for this canvas's shape.
   */
  place?: { x: number; y: number };
  client?: readonly [number, number];
  tab: HudTab;
  assets: HudAssets;
  /** The game's resizable-modern layout for the recorded window (modern.ts), and what its minimap shows. */
  modern?: ModernLayout;
  world?: HudWorld;
  /** Whether a recorded point was on the interface: clicks there draw no cross, as in the client. */
  onInterface?: (x: number, y: number) => boolean;
  /** The viewer picked `tab` (else it follows the recording). */
  tabPicked?: boolean;
  /** Recordings that carry the whole interface: the game's layout at the recorded size (for the minimap the client draws itself). */
  recordedModern?: ModernLayout;
  /** The cursor the player had (RuneLite's Custom Cursor plugin), when recorded. */
  cursor?: CursorStyle | null;
  /**
   * The mouse and click crosses are drawn on a layer of their own (drawPointer: an export's pointer
   * layer): the world's pointer still places the menu, the mouse tooltip and a dragged item here.
   */
  pointerApart?: boolean;
  /** What RuneLite's plugins drew on the interface at this tick (runelite.ts), when recorded and shown. */
  extras?: HudExtras | null;
  /** How the client scaled its interface up to the window (the GPU plugin's UI scaling mode); HYBRID when unset. */
  uiScaling?: string;
}

/** What one drawn frame shows: the state at the tick and the xp drops still floating. */
export interface HudFrame {
  state: HudState;
  xp: HudXpEvent[];
  /** The menu, mouseover text and the item selected or dragged (newer recordings), when any shows. */
  interact?: HudInteract | null;
  /** The item the mouse holds, not yet dragged (renderHudRegions): drawn faded in its slot. */
  heldItem?: { x: number; y: number; id: number; qty: number };
  /** When the interact state shown began (replay time, ticks): a drag's start, where its item was picked up. */
  interactSince?: number;
}

/** XP drops stay up this many ticks. */
export const XP_DROP_TICKS = 4;

/** The frame for replay time `t` (in ticks) from a whole-replay timeline (state.ts hudTimeline). */
export function hudFrame(timeline: readonly HudState[], t: number): HudFrame {
  const i = Math.max(0, Math.min(timeline.length - 1, Math.floor(t)));
  const f = t - i;
  const tick = timeline[i];
  // The interface as it stood on the client frame (newer recordings), else as at the tick.
  const subs = subStates(tick);
  const shown = sampleAt(subs, f);
  const st = popupBetweenSamples(timeline, i, f, subs, shown?.at ?? 0, shown?.state ?? fadeBetween(tick, timeline[i + 1], f));
  const ix = sampleAt(tick.interact, f);
  const interact = ix?.v ?? null;
  return { state: withoutDragged(scrolledAt(st, f), interact), xp: recentXp(timeline, i, XP_DROP_TICKS), interact, ...(interact?.dragged ? { interactSince: dragStart(timeline, i, ix!.at) } : {}) };
}

/**
 * When the drag shown at tick `i`, sample `at`, began (replay time, ticks): the first sample of the run dragging
 * the same item, back across ticks (a drag held on carries into the next tick's first sample). At most a few ticks back.
 */
function dragStart(timeline: readonly HudState[], i: number, at: number): number {
  const same = (v: HudInteract | null | undefined, d: NonNullable<HudInteract['dragged']>) => v?.dragged?.x === d.x && v.dragged.y === d.y && v.dragged.id === d.id;
  let list = timeline[i].interact ?? [];
  let k = list.findIndex((s) => s.at === at);
  const d = list[k]?.v?.dragged;
  if (!d) return i + at;
  for (let back = 0; ; ) {
    while (k > 0 && same(list[k - 1].v, d)) k--;
    if (k > 0 || i === 0 || ++back > 16) break;
    const prev = timeline[i - 1].interact;
    if (!prev?.length || !same(prev[prev.length - 1].v, d)) break;
    i--;
    list = prev;
    k = prev.length - 1;
  }
  return i + list[k].at;
}

/**
 * `st` (shown from `at` of tick `i`) with the notification popup moved as the game moves it between the
 * sample shown and the next one (notifyPopup.ts): the next sample of the tick, else the next tick's first.
 */
function popupBetweenSamples(timeline: readonly HudState[], i: number, f: number, subs: readonly { at: number; state: HudState }[], at: number, st: HudState): HudState {
  if (!st.side.has(NOTIFICATION_DISPLAY)) return st;
  const tick = timeline[i];
  let next: HudState | undefined;
  let nextAt = 1;
  const later = subs.find((s) => s.at > f);
  if (later) [next, nextAt] = [later.state, later.at];
  else if (timeline[i + 1]) {
    const first = subStates(timeline[i + 1])[0];
    next = first?.at === 0 ? first.state : timeline[i + 1];
  }
  const wall = tick.between?.wall ?? GAME_TICK_MS;
  return popupAt(st, next, (nextAt - at) * wall, (f - at) * wall);
}

/** The last sample at or before `f` (0-1 of the tick), or undefined. */
function sampleAt<T extends { at: number }>(list: readonly T[] | undefined, f: number): T | undefined {
  let out: T | undefined;
  if (list) for (const s of list) if (s.at <= f) out = s;
    else break;
  return out;
}

/** A veil's single box, when the interface is one: a filled box over the whole canvas (the client's fade, 174). */
function veilBox(items: readonly SideItem[] | undefined, canvas: readonly [number, number]): Extract<SideItem, { k: 'box' }> | null {
  if (!items || items.length !== 1) return null;
  const b = items[0];
  return b.k === 'box' && b.filled && b.x <= 0 && b.y <= 0 && b.x + b.w >= canvas[0] && b.y + b.h >= canvas[1] ? b : null;
}

/** Steps a fade is drawn in between two ticks (the client's script moves it a little each frame). */
const FADE_STEPS = 30;
const faded = new WeakMap<HudState, HudState[]>();

/**
 * Recordings without the interface between ticks: a fade over the game view (a whole-canvas box whose
 * see-through the client's script moves each frame) goes from the tick's see-through to the next tick's,
 * a closed one counting as clear, rather than holding one shade a whole tick.
 */
function fadeBetween(tick: HudState, next: HudState | undefined, f: number): HudState {
  const canvas = tick.ui?.canvas;
  if (!canvas || !next || tick.between) return tick;
  let side: Map<number, readonly SideItem[]> | null = null;
  const step = Math.max(0, Math.min(FADE_STEPS, Math.round(f * FADE_STEPS)));
  const memo = faded.get(tick);
  if (memo?.[step]) return memo[step];
  for (const [g, items] of tick.side) {
    const b = veilBox(items, canvas);
    if (!b) continue;
    const to = next.side.has(g) ? veilBox(next.side.get(g), canvas)?.opacity : 255;
    if (to === undefined || to === b.opacity) continue;
    (side ??= new Map(tick.side)).set(g, [{ ...b, opacity: Math.round(b.opacity + ((to - b.opacity) * step) / FADE_STEPS) }]);
  }
  if (!side) return tick;
  const out = { ...tick, side };
  if (memo) memo[step] = out;
  else {
    const m: HudState[] = [];
    m[step] = out;
    faded.set(tick, m);
  }
  return out;
}

const heldMemo = new WeakMap<HudState, { key: string; state: HudState; at: { x: number; y: number; id: number; qty: number } }>();

/**
 * The mouse held on an item not yet dragged (newer recordings): the client draws it faded in its slot until the drag
 * starts. Its slot left empty in the state and the item, as `heldItem`, for interactRegions to draw faded there.
 */
function withHeld(frame: HudFrame, p: { x: number; y: number } | null): HudFrame {
  const ix = frame.interact;
  if (!ix?.held || ix.dragged || ix.menu || !p || p.x < 0) return frame;
  const st = frame.state;
  let hit: { g: number; it: Extract<SideItem, { k: 'item' }> } | null = null;
  for (const g of st.ui?.order ?? []) for (const it of st.side.get(g) ?? []) if (it.k === 'item' && it.id >= 0 && p.x >= it.x && p.x < it.x + 36 && p.y >= it.y && p.y < it.y + 32) hit = { g, it };
  if (!hit) return frame;
  const key = `${hit.g}:${hit.it.x}:${hit.it.y}:${hit.it.id}`;
  let m = heldMemo.get(st);
  if (m?.key !== key) {
    const { g, it } = hit;
    const side = new Map(st.side).set(g, st.side.get(g)!.filter((x) => x !== it));
    heldMemo.set(st, (m = { key, state: { ...st, side }, at: { x: it.x, y: it.y, id: it.id, qty: it.qty } }));
  }
  return { ...frame, state: m.state, heldItem: m.at };
}

const dragMemo = new WeakMap<HudState, { key: string; state: HudState }>();

/** While an item is dragged the client leaves its slot empty (it draws the item under the mouse instead). */
function withoutDragged(st: HudState, ix: HudInteract | null): HudState {
  const d = ix?.dragged;
  if (!d) return st;
  const key = `${d.x}:${d.y}:${d.id}`;
  const m = dragMemo.get(st);
  if (m?.key === key) return m.state;
  const side = new Map(st.side);
  for (const [g, items] of side) if (items.some((it) => it.k === 'item' && it.x === d.x && it.y === d.y)) side.set(g, items.filter((it) => !(it.k === 'item' && it.x === d.x && it.y === d.y)));
  const state = { ...st, side };
  dragMemo.set(st, { key, state });
  return state;
}

/** States with their layers scrolled, per tick state and sample (so a frame between ticks reuses the drawn interface). */
const scrolled = new WeakMap<HudState, HudState[]>();

/** The tick's state as shown `f` (0-1) of the way to the next tick: its scroll layers where they had scrolled to then (newer recordings). */
function scrolledAt(st: HudState, f: number): HudState {
  const k = st.scroll?.length ? scrollSampleAt(st.scrollSamples, f) : -1;
  if (k < 0) return st;
  let memo = scrolled.get(st);
  if (!memo) scrolled.set(st, (memo = []));
  return (memo[k] ??= { ...st, side: scrollSide(st.side, st.scroll!, st.scrollSamples![k].scroll) });
}

/**
 * The client (`client`: its canvas in interface pixels) fitted whole onto a canvas w x h device pixels,
 * centred: the scale and place a HudLayout takes. Black bars fill the rest (clientFrame.ts).
 */
export function fitHud(w: number, h: number, client: readonly [number, number]): Pick<HudLayout, 'width' | 'height' | 'scale' | 'place' | 'client'> {
  const f = fitClient(w, h, client);
  return { width: w, height: h, scale: f.scale, place: { x: f.x, y: f.y }, client };
}

/** A layout's client-to-device mapping. */
function placeOf(layout: Pick<HudLayout, 'place'>): { x: number; y: number } {
  return layout.place ?? { x: 0, y: 0 };
}

/** The layout's client canvas, in interface pixels. */
function clientOf(layout: Pick<HudLayout, 'width' | 'height' | 'scale' | 'client'>): readonly [number, number] {
  return layout.client ?? [layout.width / layout.scale, layout.height / layout.scale];
}

// Side panel geometry (interface pixels): stone rows above and below, edges either side of the background.
export const PANEL_W = 242;
export const PANEL_H = 37 + 261 + 37;
const PANEL_INNER_X = 26;
const PANEL_INNER_Y = 37;
const STONE_X = [0, 38, 71, 104, 137, 170, 203, 241];
const TOP_TABS: (HudTab | null)[] = ['combat', 'stats', null, 'inventory', 'equipment', 'prayer', 'spellbook'];
const TOP_ICONS = [SPRITE.ICON_COMBAT, SPRITE.ICON_STATS, SPRITE.ICON_QUEST, SPRITE.ICON_INVENTORY, SPRITE.ICON_EQUIPMENT, SPRITE.ICON_PRAYER, SPRITE.ICON_MAGIC];

// Orb region (interface pixels), anchored to the top-right corner; xp drops float in its left part.
export const ORBS_W = 232;
export const ORBS_H = 150;
const ORB_POS: [number, number][] = [
  [142, 6], // hitpoints
  [142, 40], // prayer
  [152, 72], // run
  [174, 97], // special
];

export interface HudRegion {
  x: number;
  y: number;
  surface: Surface;
}

/** Where the side panel and the orbs sit on a canvas (device pixels): against the client's right edge. */
export function hudRects(layout: Pick<HudLayout, 'width' | 'height' | 'scale' | 'place' | 'client'>) {
  const s = layout.scale;
  const [cw, ch] = clientOf(layout);
  const at = placeOf(layout);
  const panel = { x: Math.round(at.x + (cw - PANEL_W) * s), y: Math.round(at.y + (ch - PANEL_H) * s), w: PANEL_W * s, h: PANEL_H * s };
  const orbs = { x: Math.round(at.x + (cw - ORBS_W) * s), y: Math.round(at.y), w: ORBS_W * s, h: ORBS_H * s };
  return { panel, orbs };
}

/** The panel's three switchable tab stones, in device pixels. */
export function hudTabRects(layout: Pick<HudLayout, 'width' | 'height' | 'scale' | 'modern' | 'place' | 'client'>): { tab: HudTab; x: number; y: number; w: number; h: number }[] {
  const at = placeOf(layout);
  if (layout.modern) return modernTabRects(layout.modern).map((r) => ({ ...r, x: at.x + r.x * layout.scale, y: at.y + r.y * layout.scale, w: r.w * layout.scale, h: r.h * layout.scale }));
  const { panel } = hudRects(layout);
  const out: { tab: HudTab; x: number; y: number; w: number; h: number }[] = [];
  TOP_TABS.forEach((tab, i) => {
    if (tab) out.push({ tab, x: panel.x + STONE_X[i] * layout.scale, y: panel.y, w: (STONE_X[i + 1] - STONE_X[i]) * layout.scale, h: 37 * layout.scale });
  });
  return out;
}

/** The tab under a device-pixel point on the canvas, if it's one of the panel's tab stones. */
export function hudTabAt(layout: Pick<HudLayout, 'width' | 'height' | 'scale' | 'place' | 'client'>, px: number, py: number): HudTab | null {
  const { panel } = hudRects(layout);
  const x = (px - panel.x) / layout.scale;
  const y = (py - panel.y) / layout.scale;
  if (y < 0 || y >= 37) return null;
  for (let i = 0; i < 7; i++) if (x >= STONE_X[i] && x < STONE_X[i + 1]) return TOP_TABS[i];
  return null;
}

/** Orb text colour: green when full through yellow to red when empty (as the game's orbs). */
export function orbColor(value: number, max: number): number {
  const r = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const red = r <= 0.5 ? 255 : Math.round(255 * (1 - r) * 2);
  const green = r >= 0.5 ? 255 : Math.round(255 * r * 2);
  return (red << 16) | (green << 8);
}

/**
 * A quantity that marks a slot the player doesn't hold: RuneLite's bank tag layouts fill the slots of
 * items missing from the bank with it (Integer.MAX_VALUE). Drawn like a placeholder.
 */
export const MISSING_QTY = 2147483647;
/** How opaque the client draws a placeholder's item. */
const PLACEHOLDER_ALPHA = 128;

/** Whether the client writes an interface item's quantity: mode 1 always, 2 when it stacks or isn't 1, never for -1. */
export function writesQuantity(qmode: number, qty: number, stackable: () => boolean): boolean {
  if (qty < 0) return false;
  return qmode === 1 || (qmode === 2 && (qty !== 1 || stackable()));
}

/**
 * `qmode`: when the component writes the quantity, when recorded: 0 never, 1 always, 2 when the item stacks or the
 * quantity isn't 1 (a storage's vials). A quantity of -1 (a spell tooltip's runes) shows the item alone, no number.
 */
export function drawItem(sf: Surface, a: Pick<HudAssets, 'icon' | 'placeholder' | 'showsStack' | 'stackable' | 'font'>, it: HudItem, x: number, y: number, qmode?: number, opacity = 0): void {
  if (it.id < 0) return;
  // The widget's own opacity (0 opaque to 255 clear: the collection log fades the items not yet obtained). The client
  // draws the whole icon at it, the quantity with it (the number is part of the icon it makes).
  const alpha = 255 - Math.max(0, Math.min(255, opacity));
  if (alpha <= 0) return;
  // Bank placeholders and slots for items not held: the item faded, no number.
  if (it.qty >= MISSING_QTY || it.qty === 0 || a.placeholder(it.id)) {
    sf.pixels(a.icon(it.id, 1), x, y, Math.round((PLACEHOLDER_ALPHA * alpha) / 255));
    return;
  }
  sf.pixels(a.icon(it.id, Math.max(1, it.qty)), x, y, alpha);
  if (qmode === undefined ? a.showsStack(it.id, it.qty) : writesQuantity(qmode, it.qty, () => a.stackable(it.id))) {
    const f = a.font(FONT.P11);
    const { text, color } = stackText(it.qty);
    f?.draw(sf, text, x, y + 9, color, 0x000000, alpha);
  }
}

function drawInventory(sf: Surface, a: HudAssets, st: HudState, ox: number, oy: number, hook?: ItemHook): void {
  // 4 x 7 grid, 42 x 36 pitch, as the inventory interface lays it out.
  for (let i = 0; i < 28; i++) {
    const [x, y] = [ox + 16 + (i % 4) * 42, oy + 8 + Math.floor(i / 4) * 36];
    drawItem(sf, a, st.inv[i], x, y);
    hook?.(sf, st.inv[i].id, st.inv[i].qty, x, y);
  }
}

/**
 * The worn-equipment tab (interface 387) as the client lays it out, in panel-inner pixels, read off
 * tabs the plugin recorded: each slot's box (sprite 170, 36 x 36) by equipment slot, its item 2 px
 * in, the links between the boxes (sprites 172 and 173) and the four buttons under them (equipment
 * stats, guide prices, items kept on death, call follower). Drawn as a recorded tab is (drawSide), so
 * a replay without the recorded tab shows the same tab.
 */
export const EQ_BOX: Readonly<Record<number, readonly [number, number]>> = {
  0: [77, 6], // head
  1: [36, 45], // cape
  2: [77, 45], // amulet
  13: [118, 45], // ammo
  3: [21, 84], // weapon
  4: [77, 84], // body
  5: [133, 84], // shield
  7: [77, 124], // legs
  9: [21, 164], // gloves
  10: [77, 164], // boots
  12: [133, 164], // ring
};

const sprite = (x: number, y: number, w: number, h: number, id: number): SideItem => ({ k: 'sprite', x, y, w, h, sprite: id, opacity: 0 });

/** A button's 40 x 40 frame (corners 913 to 916, edges 917 to 920) at x, y. */
const buttonFrame = (x: number, y: number): SideItem[] => [
  sprite(x, y, 9, 9, 913),
  sprite(x + 31, y, 9, 9, 914),
  sprite(x, y + 31, 9, 9, 915),
  sprite(x + 31, y + 31, 9, 9, 916),
  sprite(x, y + 9, 9, 22, 917),
  sprite(x + 9, y, 22, 9, 918),
  sprite(x + 31, y + 9, 9, 22, 919),
  sprite(x + 9, y + 31, 22, 9, 920),
];

const EQ_UNDER: readonly SideItem[] = [
  ...[7, 52, 97, 142].flatMap((x) => buttonFrame(x, 210)),
  sprite(77, 41, 36, 124, 172),
  sprite(21, 120, 36, 45, 172),
  sprite(133, 120, 36, 45, 172),
  sprite(56, 83, 78, 36, 173),
  sprite(71, 44, 48, 36, 173),
];

const EQ_OVER: readonly SideItem[] = [sprite(10, 212, 32, 32, 675), sprite(56, 214, 32, 32, 1090), sprite(99, 213, 34, 34, 912), sprite(145, 213, 32, 32, 1343)];

/** The equipment tab's pieces for a worn set: boxes, each slot's item or its empty-slot outline, links and buttons. */
export function equipmentTab(eq: readonly HudItem[]): SideItem[] {
  const out: SideItem[] = [...EQ_UNDER];
  for (const [slotStr, [x, y]] of Object.entries(EQ_BOX)) {
    const slot = Number(slotStr);
    out.push(sprite(x, y, 36, 36, SPRITE.EQUIPMENT_TILE));
    const it = eq[slot];
    if (it && it.id >= 0) out.push({ k: 'item', x: x + 2, y: y + 2, id: it.id, qty: it.qty });
    else out.push(sprite(x + 2, y + 2, 32, 32, EQ_SLOT_ICONS[slot]));
  }
  out.push(...EQ_OVER);
  return out;
}

function drawEquipment(sf: Surface, a: HudAssets, st: HudState, ox: number, oy: number, hook?: ItemHook): void {
  drawSide(sf, a, equipmentTab(st.eq), ox, oy, undefined, undefined, undefined, undefined, undefined, hook);
}

function drawPrayers(sf: Surface, a: HudAssets, st: HudState, ox: number, oy: number): void {
  const glow = a.sprite(SPRITE.PRAYER_GLOW);
  PRAYERS.forEach(([bit, on, off], i) => {
    const x = ox + 6 + (i % 5) * 37;
    const y = oy + 6 + Math.floor(i / 5) * 37;
    const active = prayerOn(st.pray, bit);
    if (active) sf.sprite(glow, x - 2, y - 2);
    // Every prayer shows as available (the replay doesn't record levels or unlocks).
    sf.sprite(a.sprite(on) ?? a.sprite(off), x, y);
  });
  const f = a.font(FONT.P11);
  if (f && st.orbs) f.drawCentered(sf, `${st.orbs.prayer} / ${st.orbs.maxPrayer}`, ox + 95, oy + 252, 0xff981f);
}

function drawPanel(a: HudAssets, st: HudState, tab: HudTab, ex?: HudExtras | null): Surface {
  const sf = new Surface(PANEL_W, PANEL_H);
  sf.sprite(a.sprite(SPRITE.EDGE_LEFT), 0, PANEL_INNER_Y);
  sf.sprite(a.sprite(SPRITE.SIDE_BACKGROUND), PANEL_INNER_X, PANEL_INNER_Y);
  sf.sprite(a.sprite(SPRITE.EDGE_RIGHT), PANEL_INNER_X + 190, PANEL_INNER_Y);
  sf.sprite(a.sprite(SPRITE.TABS_TOP_ROW), 0, 0);
  sf.sprite(a.sprite(SPRITE.TABS_BOTTOM_ROW), 0, PANEL_H - 37);
  for (let i = 0; i < 7; i++) {
    const x = STONE_X[i];
    const w = STONE_X[i + 1] - x;
    if (TOP_TABS[i] === tab) {
      const hl = i === 0 ? SPRITE.STONE_SELECTED_TOP_LEFT : i === 6 ? SPRITE.STONE_SELECTED_TOP_RIGHT : SPRITE.STONE_SELECTED_MIDDLE;
      sf.sprite(a.sprite(hl), x, 0);
    }
    const ix = x + Math.round((w - 33) / 2);
    sf.sprite(a.sprite(TOP_ICONS[i]), ix, 0);
    if (BOTTOM_ICONS[i] >= 0) sf.sprite(a.sprite(BOTTOM_ICONS[i]), ix, PANEL_H - 37);
  }
  const recorded = st.side.get(TAB_GROUP[tab]);
  const hook = itemHook(a, ex, st, TAB_GROUP[tab]);
  if (recorded) drawSide(sf, a, recorded, PANEL_INNER_X, PANEL_INNER_Y, undefined, undefined, undefined, undefined, undefined, hook);
  else if (tab === 'inventory') drawInventory(sf, a, st, PANEL_INNER_X, PANEL_INNER_Y, hook);
  else if (tab === 'equipment') drawEquipment(sf, a, st, PANEL_INNER_X, PANEL_INNER_Y, itemHook(a, ex, st, EQUIPMENT_GROUP));
  else if (tab === 'prayer') drawPrayers(sf, a, st, PANEL_INNER_X, PANEL_INNER_Y);
  return sf;
}

function drawOrb(sf: Surface, a: HudAssets, x: number, y: number, value: number, max: number, fill: number, icon: number, text?: string): void {
  sf.sprite(a.sprite(SPRITE.ORB_FRAME), x, y);
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const empty = 26 - Math.round(26 * ratio);
  sf.sprite(a.sprite(fill), x + 27, y + 4, 255, [empty, 26]);
  sf.sprite(a.sprite(SPRITE.ORB_EMPTY), x + 27, y + 4, 255, [0, empty]);
  sf.sprite(a.sprite(icon), x + 27, y + 4);
  a.font(FONT.P11)?.drawCentered(sf, text ?? String(value), x + 15, y + 26, orbColor(value, max));
}

/** Seconds per tick, for xp drop motion. */
const TICK_S = 0.6;
/** Xp drops rise at the game's pace: about 50 interface pixels a second. */
const XP_RISE = 50;

function drawOrbs(a: HudAssets, frame: HudFrame, t: number): Surface {
  const sf = new Surface(ORBS_W, ORBS_H);
  const o = frame.state.orbs;
  if (o) {
    const praying = frame.state.pray !== 0;
    drawOrb(sf, a, ...ORB_POS[0], o.hp, o.maxHp, SPRITE.ORB_HITPOINTS, SPRITE.ORB_ICON_HITPOINTS);
    drawOrb(
      sf,
      a,
      ...ORB_POS[1],
      o.prayer,
      o.maxPrayer,
      praying ? SPRITE.ORB_PRAYER_ACTIVE : SPRITE.ORB_PRAYER,
      praying ? SPRITE.ORB_ICON_PRAYER_ACTIVE : SPRITE.ORB_ICON_PRAYER,
    );
    drawOrb(sf, a, ...ORB_POS[2], o.run, 100, SPRITE.ORB_RUN, SPRITE.ORB_ICON_RUN);
    drawOrb(sf, a, ...ORB_POS[3], o.spec, 100, SPRITE.ORB_SPECIAL, SPRITE.ORB_ICON_SPECIAL);
  }
  sf.sprite(a.sprite(SPRITE.ORB_XP), 112, 8);
  drawXpDrops(sf, a, frame, t, 132);
  return sf;
}

/** Xp drops: one line per tick's gains (skill icons, then the total), rising, right-aligned at `right`. */
function drawXpDrops(sf: Surface, a: HudAssets, frame: HudFrame, t: number, right: number): void {
  const font = a.font(FONT.P12);
  const byTick = new Map<number, HudXpEvent[]>();
  for (const d of frame.xp) byTick.set(d.tick, [...(byTick.get(d.tick) ?? []), d]);
  for (const [tick, drops] of byTick) {
    const age = (t - tick) * TICK_S;
    if (age < 0) continue;
    const baseline = Math.round(sf.height - 10 - age * XP_RISE);
    if (baseline < 14) continue;
    const alpha = baseline < 40 ? Math.round((255 * (baseline - 14)) / 26) : 255;
    const total = drops.reduce((n, d) => n + d.amount, 0);
    const text = total.toLocaleString('en-US');
    let x = right - (font?.width(text) ?? 0);
    font?.draw(sf, text, x, baseline, 0xffffff, 0x000000, alpha);
    for (const d of [...drops].reverse()) {
      const icon = a.sprite(SKILL_ICONS[d.skill] ?? -1);
      if (!icon) continue;
      const w = icon.width;
      x -= w + 2;
      sf.sprite({ ...icon, offsetX: 0, offsetY: 0 }, x, baseline - icon.height + 2, alpha);
    }
  }
}

/** The xp counter and drops interface. */
const XP_GROUP = 122;
/** Drops rise this fast (interface pixels a second), measured against the client. */
const RECORDED_XP_RISE = 44;
/** A new drop's baseline, below the counter's top (interface pixels). */
const RECORDED_XP_START = 99;
/** Seconds a drop shows at full strength, then fades over the next RECORDED_XP_FADE. */
const RECORDED_XP_HOLD = 1.3;
const RECORDED_XP_FADE = 0.3;
/** The order a drop's skill icons show in, left to right (skill ordinals): combat skills first, the rest after. */
const XP_ICON_ORDER = [0, 2, 4, 6, 1, 3, 5];
const xpIconRank = (skill: number) => {
  const i = XP_ICON_ORDER.indexOf(skill);
  return i >= 0 ? i : XP_ICON_ORDER.length + skill;
};

/** A drop's skill icons: the stats tab's (25 pixels) at about the size the drops show them (16). */
const XP_ICON_SCALE = 16 / 25;
const smallIcons = new WeakMap<SpriteFrame, SpriteFrame>();

/** `s` trimmed and scaled down by XP_ICON_SCALE, each pixel the area-weighted mean of what it covers. */
function smallIcon(s: SpriteFrame | null | undefined): SpriteFrame | null {
  if (!s || !s.width || !s.height) return null;
  const memo = smallIcons.get(s);
  if (memo) return memo;
  const k = XP_ICON_SCALE;
  const w = Math.max(1, Math.round(s.width * k));
  const h = Math.max(1, Math.round(s.height * k));
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // The source rectangle this pixel covers, and each source pixel's share of it.
      const sx0 = x / k, sx1 = (x + 1) / k, sy0 = y / k, sy1 = (y + 1) / k;
      let r = 0, g = 0, b = 0, al = 0, area = 0;
      for (let sy = Math.floor(sy0); sy < Math.min(s.height, Math.ceil(sy1)); sy++)
        for (let sx = Math.floor(sx0); sx < Math.min(s.width, Math.ceil(sx1)); sx++) {
          const f = (Math.min(sx + 1, sx1) - Math.max(sx, sx0)) * (Math.min(sy + 1, sy1) - Math.max(sy, sy0));
          const i = (sy * s.width + sx) * 4;
          const pa = (s.rgba[i + 3] / 255) * f;
          r += s.rgba[i] * pa;
          g += s.rgba[i + 1] * pa;
          b += s.rgba[i + 2] * pa;
          al += pa;
          area += f;
        }
      const o = (y * w + x) * 4;
      if (al > 0) {
        rgba[o] = r / al;
        rgba[o + 1] = g / al;
        rgba[o + 2] = b / al;
      }
      rgba[o + 3] = area > 0 ? (255 * al) / area : 0;
    }
  const out: SpriteFrame = { canvasWidth: w, canvasHeight: h, offsetX: 0, offsetY: 0, width: w, height: h, rgba };
  smallIcons.set(s, out);
  return out;
}

/**
 * Xp drops over a recorded interface. The recorder keeps what the client draws, and the client's own
 * drops (moved every client frame, and often hidden for a plugin's) never make it into the recording:
 * they are drawn here from the ticks' xp, a line per tick (its skill icons, then the total), rising from
 * below the xp counter at the right edge of it, the way the client shows them. Only while the counter
 * shows (its place is where they go).
 */
function recordedXpDrops(a: HudAssets, frame: HudFrame, t: number): HudRegion | null {
  if (!frame.xp.length) return null;
  const counter = frame.state.side.get(XP_GROUP);
  if (!counter?.length) return null;
  const [x0, y0, x1] = itemsBox(counter);
  if (!Number.isFinite(x0) || x1 - x0 < 40) return null;
  // The client's own drops in the recording (text under the counter): those are drawn as recorded.
  if (counter.some((it) => it.k === 'text' && it.y > y0 + 32)) return null;
  const font = a.font(FONT.P12);
  if (!font) return null;
  const byTick = new Map<number, HudXpEvent[]>();
  for (const d of frame.xp) byTick.set(d.tick, [...(byTick.get(d.tick) ?? []), d]);
  const W = 200;
  const H = RECORDED_XP_START + 8;
  let sf: Surface | null = null;
  for (const [tick, drops] of byTick) {
    const age = (t - tick) * TICK_S;
    if (age < 0 || age >= RECORDED_XP_HOLD + RECORDED_XP_FADE) continue;
    const alpha = age <= RECORDED_XP_HOLD ? 255 : Math.round(255 * (1 - (age - RECORDED_XP_HOLD) / RECORDED_XP_FADE));
    const baseline = Math.round(RECORDED_XP_START - age * RECORDED_XP_RISE);
    const text = drops.reduce((n, d) => n + d.amount, 0).toLocaleString('en-US');
    sf ??= new Surface(W, H);
    let x = W - 3 - font.width(text);
    font.draw(sf, text, x, baseline, 0xffffff, 0x000000, alpha);
    const skills = [...new Set(drops.map((d) => d.skill))].sort((p, q) => xpIconRank(p) - xpIconRank(q));
    x -= 1;
    for (const skill of skills.reverse()) {
      const icon = smallIcon(a.sprite(SKILL_ICONS[skill] ?? -1));
      if (!icon) continue;
      x -= icon.width + 2;
      // Centred on the digits (about 9 pixels tall, standing on the baseline).
      sf.sprite(icon, x, baseline - 4 - (icon.height >> 1), alpha);
    }
  }
  return sf ? { x: x1 - W, y: y0, surface: sf } : null;
}

/** The HUD's surfaces and where they go on the canvas (device pixels). Pure. */
export function renderHudRegions(frame: HudFrame, layout: HudLayout, t: number): HudRegion[] {
  if (!frame.state.known) return [];
  layout.assets.setBrightness(frame.state.brightness);
  frame = withHeld(frame, shownMouse(layout, frame));
  // The click crosses are drawn in the game view, under the interface (as the client draws them); the mouse over everything.
  return [
    ...(layout.pointerApart ? [] : crossRegions(layout)),
    ...interfaceRegions(frame, layout, t),
    ...(frame.state.ui ? toDevice(layout, [...minimapNameRegions(frame, layout), ...(frame.state.pin ? [] : [...interactRegions(frame, layout), ...tooltipRegions(frame, layout)])]) : []),
    ...(layout.pointerApart ? [] : cursorRegions(layout, frame)),
  ];
}


/**
 * Player Indicators' names on the minimap (PlayerIndicatorsMinimapOverlay, over the interface): each
 * name's left at the player's minimap spot (Actor.getMinimapLocation: the minimap's centre plus
 * Perspective.localToMinimap), its baseline there, in the dynamic overlay font with the black shadow.
 * Newer recordings only (the minimap's recorded place).
 */
function minimapNameRegions(frame: HudFrame, layout: HudLayout): HudRegion[] {
  const world = layout.world;
  const names = world?.names;
  const ui = frame.state.ui;
  if (!names?.length || !world?.me || !ui) return [];
  let map: { x: number; y: number; w: number; h: number } | null = null;
  for (const items of frame.state.side.values())
    for (const it of items) if ((it.k === 'engine' && it.content === MINIMAP_CONTENT) || (it.k === 'sprite' && it.sprite === MAP_MASK_SPRITE)) map = 'w' in it ? { x: it.x, y: it.y, w: it.w, h: it.h } : map;
  const f = layout.assets.font(layout.extras?.settings?.look.font ?? FONT.P11);
  if (!map || !f) return [];
  const zoom = ui.mapZoom || 4;
  const cx = map.x + Math.trunc(map.w / 2);
  const cy = map.y + Math.trunc(map.h / 2);
  const out: HudRegion[] = [];
  for (const n of names.slice(0, 200)) {
    const [dx, dy] = minimapSpot(n.x - world.me.x, n.y - world.me.y, zoom, world.yaw);
    const tw = f.width(n.text);
    const sf = new Surface(tw + 2, f.ascent + 4);
    f.draw(sf, n.text, 0, f.ascent, n.colour & 0xffffff);
    out.push({ x: cx + dx, y: cy + dy - f.ascent, surface: sf });
  }
  return out;
}

/** RuneLite's Mouse Tooltips box (overlays/tooltip.ts) and Item Stats' under it, over the interface and under the cursor. */
function tooltipRegions(frame: HudFrame, layout: HudLayout): HudRegion[] {
  const st = layout.extras?.settings;
  const ix = frame.interact;
  if (!(st?.mouse || st?.itemStats) || !ix || !frame.state.ui) return [];
  const s = frame.state;
  const stats = hoveredItemTooltips(st.itemStats, layout.extras?.itemStat, s.orbs?.run ?? 0, s.eq, s.inv, !!ix.menu, menuTargetIsItem(ix.top));
  const f = layout.assets.font(st.look.tooltipFont);
  const r = f ? mouseTooltipRegion(f, st.mouse, st.look, ix.top, !!ix.menu, shownMouse(layout, frame), frame.state.ui.canvas, stats) : null;
  return r ? [r] : [];
}

/** Regions in the client's interface pixels to this canvas's device pixels. */
function toDevice(layout: HudLayout, regions: readonly HudRegion[]): HudRegion[] {
  const at = placeOf(layout);
  return regions.map((r) => ({ ...r, x: Math.round(at.x + r.x * layout.scale), y: Math.round(at.y + r.y * layout.scale) }));
}

/**
 * The cursor and click crosses (an export's pointer layer): the cross the client draws for 400 ms where
 * a click landed (sprite 299, frames 0-3 yellow for a walk, 4-7 red for an action), and the mouse pointer.
 */
export function pointerRegions(layout: HudLayout, frame: HudFrame): HudRegion[] {
  return [...crossRegions(layout), ...cursorRegions(layout, frame)];
}

/** The click crosses, in device pixels. Recorded points are client pixels: they land where they were on the fitted client. */
export function crossRegions(layout: HudLayout): HudRegion[] {
  const p = layout.world?.pointer;
  if (!p) return [];
  const out: HudRegion[] = [];
  const crosses = layout.assets.frames(SPRITE_CROSS);
  for (const c of p.crosses) {
    // Recorded with the player's camera, a click on the interface draws none; reprojected (free), one there lies under it anyway.
    if (!p.free && layout.onInterface?.(c.x, c.y)) continue;
    const f = crosses?.[(c.red ? 4 : 0) + Math.min(3, Math.floor(c.age / 100))];
    if (!f) continue;
    const sf = new Surface(f.canvasWidth, f.canvasHeight);
    sf.sprite(f, 0, 0);
    out.push({ x: c.x - 8, y: c.y - 8, surface: sf });
  }
  return toDevice(layout, out);
}

/** The mouse pointer, in device pixels (shownMouse: none over a scene seen from the viewer's own camera). */
export function cursorRegions(layout: HudLayout, frame: HudFrame): HudRegion[] {
  const p = shownMouse(layout, frame);
  // None while the bank PIN is open (the recording leaves the mouse out then).
  if (!p || frame.state.pin) return [];
  const { x, y } = p;
  const weapon = layout.cursor === 'EQUIPPED_WEAPON' ? frame.state.eq[3] : undefined;
  const icon = weapon && weapon.id > 0 ? layout.assets.icon(weapon.id, weapon.qty) : undefined;
  // Stretched mode: the game's canvas showed bigger than it is, the system's cursor did not.
  const ui = frame.state.ui;
  const size = ui?.shownWidth ? Math.max(0.2, Math.min(1, ui.canvas[0] / ui.shownWidth)) : 1;
  return toDevice(layout, [{ x, y, surface: cursorSurface(layout.cursor, icon, size) }]);
}

/** The click crosses. */
const SPRITE_CROSS = 299;

function interfaceRegions(frame: HudFrame, layout: HudLayout, t: number): HudRegion[] {
  if (frame.state.ui) return toDevice(layout, renderRecorded(frame, layout, t));
  if (layout.modern && layout.world) return toDevice(layout, renderModern(frame, layout, layout.modern, layout.world, t));
  const { panel, orbs } = hudRects(layout);
  const a = layout.assets;
  const st = frame.state;
  const ex = layout.extras ?? null;
  const key = [st.inv, st.eq, st.pray, st.orbs, layout.tab, ex?.settings, st.rp];
  if (!a.panelMemo || a.panelMemo.key.length !== key.length || a.panelMemo.key.some((k, i) => k !== key[i])) a.panelMemo = { key, surface: drawPanel(a, st, layout.tab, ex) };
  return [
    { x: orbs.x, y: orbs.y, surface: drawOrbs(a, frame, t) },
    { x: panel.x, y: panel.y, surface: a.panelMemo.surface },
  ];
}

/** Where the client draws its minimap or compass: their own items (newer recordings), else their mask sprites. */
const isMinimapPart = (it: SideItem) =>
  it.k === 'engine' ? it.content === MINIMAP_CONTENT || it.content === COMPASS_CONTENT : it.k === 'sprite' && MASK_SPRITES.has(it.sprite);

/** The box items cover (recorded canvas pixels): [x0, y0, x1, y1]. */
function itemsBox(items: readonly SideItem[]): [number, number, number, number] {
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const it of items) {
    if (it.k === 'nest') continue;
    const w = 'w' in it ? it.w : 36;
    const h = 'h' in it ? it.h : 32;
    b = [Math.min(b[0], it.x), Math.min(b[1], it.y), Math.max(b[2], it.x + w), Math.max(b[3], it.y + h)];
  }
  return b;
}

/**
 * The interfaces' parts in the order the client draws them: each interface from its first part, another
 * drawn where it nests in it (newer recordings mark the place), every one once. Recordings without the
 * marks draw an interface that is only a box over the whole canvas (the fade over the game view when a
 * region loads, a cutscene's) first: the client draws it inside the game view, under the rest.
 */
export function drawSegments(side: ReadonlyMap<number, readonly SideItem[]>, groups: readonly number[], canvas: readonly [number, number]): { g: number; items: SideItem[] }[] {
  const shown = new Set(groups);
  const nested = new Set<number>();
  for (const g of groups) for (const it of side.get(g) ?? []) if (it.k === 'nest' && it.group !== g && shown.has(it.group)) nested.add(it.group);
  let order = groups;
  if (!nested.size) {
    const veil = (g: number) => {
      const items = side.get(g) ?? [];
      return items.length > 0 && items.every((it) => it.k === 'box' && it.filled && it.x <= 0 && it.y <= 0 && it.x + it.w >= canvas[0] && it.y + it.h >= canvas[1]);
    };
    order = [...groups.filter(veil), ...groups.filter((g) => !veil(g))];
  }
  const out: { g: number; items: SideItem[] }[] = [];
  const done = new Set<number>();
  const visit = (g: number, depth: number) => {
    if (done.has(g) || depth > 32) return;
    done.add(g);
    let seg: SideItem[] = [];
    for (const it of side.get(g) ?? []) {
      if (it.k !== 'nest') seg.push(it);
      else if (shown.has(it.group) && !done.has(it.group)) {
        if (seg.length) out.push({ g, items: seg });
        seg = [];
        visit(it.group, depth + 1);
      }
    }
    if (seg.length) out.push({ g, items: seg });
  };
  for (const g of order) if (!nested.has(g)) visit(g, 0);
  for (const g of order) visit(g, 0);
  return out;
}

/** The groups drawn, in the client's order (closed side tabs left out). */
function shownGroups(st: HudState): number[] {
  const ui = st.ui!;
  const open = shownTab(st);
  return [...new Set([...ui.order, ...st.side.keys()])].filter((g) => st.side.has(g) && !closedTab(g, open));
}

/**
 * The side tab the client drew open. The recorded open tab (varc 171) moves at the tick, but a click on
 * a tab stone opens it on the next client frame: between ticks the interfaces drawn (`wo`) already hold
 * the new tab's and not the old one's. Then the one they hold is the open one.
 */
export function shownTab(st: HudState): number {
  const order = st.ui?.order ?? [];
  const drawn = order.filter((g) => SIDE_TAB_OF.has(g) && (st.side.get(g)?.length ?? 0) > 0);
  if (!drawn.length || drawn.some((g) => SIDE_TAB_OF.get(g) === st.openTab)) return st.openTab;
  return SIDE_TAB_OF.get(drawn[0])!;
}

/**
 * The interface exactly as the client drew it (newest recordings): every open interface in the client's
 * order, at its recorded place on the recorded canvas, over the minimap the client draws itself.
 * Regions in the client's interface pixels.
 */
/** States with the bank PIN drawn in (withPin), per state. */
const pinned = new WeakMap<HudState, HudState>();

/**
 * The state with the bank PIN screen in it while the recording says it was open: the interface's own
 * layout, drawn empty (pinScreen.ts), over the recorded interfaces. Else the state as it is.
 */
function withPin(a: HudAssets, st: HudState): HudState {
  if (!st.pin || !st.ui) return st;
  let out = pinned.get(st);
  if (!out) {
    const items = pinScreen(a.cache, st.ui.order, st.ui.canvas);
    out = items ? { ...st, side: new Map(st.side).set(PIN_GROUP, items), ui: { ...st.ui, order: [...st.ui.order.filter((g) => g !== PIN_GROUP), PIN_GROUP] } } : st;
    pinned.set(st, out);
  }
  return out;
}

/**
 * How often a recorded interface that changed is composed again at most (ms; 0: on every change). The
 * recording carries the interface between ticks (a few changes a tick), each a whole recompose; a lighter
 * picture (lib/spectate/pictureRules Light, Plain) takes them at most this often. Set by the viewer's picture.
 */
export const hudPace = { everyMs: 0 };

function renderRecorded(frame: HudFrame, layout: HudLayout, t: number): HudRegion[] {
  const a = layout.assets;
  const st = withPin(a, frame.state);
  const ui = st.ui!;
  const out: HudRegion[] = [];
  const engine: HudRegion[] = [];
  const groups = shownGroups(st);
  if (layout.world) {
    // Where the client drew its minimap and compass: recorded (newer clips: their own items; earlier
    // ones: the mask sprites), else the game's layout for the recorded canvas.
    let map: SideItem | null = null;
    let compass: SideItem | null = null;
    for (const items of st.side.values())
      for (const it of items) {
        if (it.k !== 'engine' && it.k !== 'sprite') continue;
        const content = it.k === 'engine' ? it.content : 0;
        if (it.sprite === MAP_MASK_SPRITE || content === MINIMAP_CONTENT) map = it;
        else if (it.sprite === COMPASS_MASK_SPRITE || content === COMPASS_CONTENT) compass = it;
      }
    const rect = (it: SideItem | null) => (it && 'w' in it ? { x: it.x, y: it.y, w: it.w, h: it.h } : null);
    const world = ui.mapZoom ? { ...layout.world, zoom: ui.mapZoom } : layout.world;
    if (map || compass) engine.push(...drawEngineParts(a, rect(map), rect(compass), world));
    else if (layout.recordedModern) {
      const r = drawMinimapEngine(a, layout.recordedModern, world);
      if (r) engine.push(r);
    }
  }
  const ex = layout.extras ?? null;
  const key = [st.side, ui, st.openTab, ex?.settings, st.rp, pluginSpriteGen(a.cache)];
  const changed = !a.uiMemo || a.uiMemo.key.length !== key.length || a.uiMemo.key.some((k, i) => k !== key[i]);
  // A lighter picture (hudPace) redraws a changed interface at most so often; the canvas resized, at once.
  const now = hudPace.everyMs > 0 ? performance.now() : 0;
  const was = a.uiMemo?.key[1] as typeof ui | undefined;
  const resized = !was || was.canvas[0] !== ui.canvas[0] || was.canvas[1] !== ui.canvas[1];
  const due = !a.uiMemo || hudPace.everyMs <= 0 || resized || now - (a.uiMemo.at ?? 0) >= hudPace.everyMs;
  if (changed && due) {
    // One layer in the client's drawing order, only as big as what it holds (within the canvas).
    let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const g of groups) {
      const b = itemsBox(st.side.get(g)!);
      box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
    }
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(ui.canvas[0], Math.ceil(box[2]));
    const y1 = Math.min(ui.canvas[1], Math.ceil(box[3]));
    const layers: UiLayer[] = [];
    const under: UiLayer[] = [];
    if (x1 > x0 && y1 > y0) {
      // At most sixteen canvases' worth of pixels a redraw (a forged recording could ask for far more).
      const budget = { left: 16 * ui.canvas[0] * ui.canvas[1] - (x1 - x0) * (y1 - y0) };
      let sf = new Surface(x1 - x0, y1 - y0);
      // What the client draws before its minimap (the fade over the game view) goes under it: its own layer.
      // The minimap's or compass's own place marks the cut, not the game view's (also the client's own drawing,
      // and first of all): cut there, the fade over the game view would cover the minimap the client draws over it.
      const segs = drawSegments(st.side, groups, ui.canvas);
      const cut = Math.max(0, segs.findIndex((x) => x.items.some(isMinimapPart)));
      let lower: Surface | null = null;
      if (cut > 0) {
        budget.left -= (x1 - x0) * (y1 - y0);
        lower = new Surface(x1 - x0, y1 - y0);
      }
      // A model in the client's order: the layer so far goes under it, what follows on a new one over it
      // (the raids reward's items over its chest). Past MAX_LAYERS, a model just follows its layer.
      let split = 0;
      const splitter = (list: UiLayer[], now: () => Surface, next: (s: Surface) => Surface) => (it: ModelItem): Surface => {
        if (split >= MAX_LAYERS || budget.left < (x1 - x0) * (y1 - y0)) {
          list.push(it);
          return now();
        }
        split++;
        budget.left -= (x1 - x0) * (y1 - y0);
        list.push({ x: x0, y: y0, surface: now() }, it);
        return next(new Surface(x1 - x0, y1 - y0));
      };
      const overModel = splitter(layers, () => sf, (s) => (sf = s));
      const underModel = splitter(under, () => lower!, (s) => (lower = s));
      const how = new Map<number, { scroll: ReturnType<typeof scrollColumns>; mirrored?: Set<SideItem>; hook?: ItemHook }>();
      for (const [n, { g, items }] of segs.entries()) {
        if (budget.left <= 0) break;
        let h = how.get(g);
        if (!h) {
          const all = st.side.get(g)!;
          const exact = exactClips(all);
          how.set(g, (h = { scroll: exact ? null : scrollColumns(scrollArea(all), all), mirrored: exact ? undefined : guessMirrored(all), hook: itemHook(a, ex, st, g) }));
        }
        const low = n < cut && lower;
        drawSide(low ? lower! : sf, a, items, -x0, -y0, budget, low ? underModel : overModel, h.scroll, g === CHATBOX_GROUP, h.mirrored, h.hook);
        if (g === CHATBOX_GROUP && n === segs.findLastIndex((x) => x.g === CHATBOX_GROUP)) chatInBox(low ? lower! : sf, a, st.side.get(g)!, st, -x0, -y0);
      }
      if (lower) under.push({ x: x0, y: y0, surface: lower });
      layers.push({ x: x0, y: y0, surface: sf });
    }
    // Drawn on every frame until the interface changes: kept as canvases from the first (one copy in, not two).
    for (const l of [...layers, ...under]) if ('surface' in l) keepSurface(l.surface);
    a.uiMemo = { key, layers, under, at: now };
  }
  // Interface models (dialogue chatheads) in their places between the layers, moving with their animations.
  // At most MODELS_PER_FRAME interface models a frame, whatever the clip says.
  let budget = MODELS_PER_FRAME;
  const placed = new Set<SideItem>();
  const emit = (list: readonly UiLayer[]) => {
    for (const l of list) {
      if ('surface' in l) out.push({ x: l.x, y: l.y, surface: l.surface });
      else {
        placed.add(l);
        if (budget-- <= 0) continue;
        const r = modelRegion(a, l, t, st.meLook);
        if (r) out.push(r);
      }
    }
  };
  // Hub plugins drawn under the interfaces, then over them (overlays/hubx/hud).
  out.push(...hubxUnderWidgets(a, ex, st, groups, ui.canvas, t));
  emit(a.uiMemo!.under ?? []);
  out.push(...engine);
  emit(a.uiMemo!.layers);
  out.push(...hubxAboveWidgets(a, ex, st, ui.canvas, t));
  // Customizable XP Drops hides the game's drops for its own (overlays/hubx/xpDrops).
  const drops = (ex?.settings.hubx?.xpDrops as { hidesVanilla?: boolean } | undefined)?.hidesVanilla ? null : recordedXpDrops(a, frame, t);
  if (drops) out.push(drops);
  // The status bars beside the side panel.
  if (ex?.settings.bars?.anchor) {
    const key = [ex.settings, st.orbs, st.pray, ex.sinceHit >= (ex.settings.bars.hideAfter || Infinity)];
    if (!a.barsMemo || a.barsMemo.key.some((k, i) => k !== key[i])) a.barsMemo = { key, region: drawStatusBars(a, ex, st, (w, h) => new Surface(w, h)) };
    const r = a.barsMemo.region;
    if (r) out.push(r);
  }
  // Regeneration Meter's arcs round the orbs: the hitpoints orb's frame is the highest drawn, the special attack one's the lowest.
  const rg = ex?.settings.regen;
  if (rg && ex?.regen) {
    const frames = (st.side.get(ORBS_GROUP) ?? []).filter((it) => it.k === 'sprite' && it.sprite === SPRITE.ORB_FRAME) as { x: number; y: number; h: number }[];
    if (frames.length >= 2) {
      frames.sort((p, q) => p.y - q.y);
      const arcs: [boolean, number | null, { x: number; y: number; h: number }][] = [
        [true, rg.hitpoints ? ex.regen.hp : null, frames[0]],
        [false, rg.special ? ex.regen.spec : null, frames[frames.length - 1]],
      ];
      for (const [hp, fill, at] of arcs) if (fill !== null && fill > 0) out.push({ x: at.x, y: at.y, surface: regenArc(0, at.h, fill, hp) });
    }
  }
  // The rest (past the redraw's budget) over everything.
  for (const g of groups)
    for (const it of st.side.get(g)!) {
      if (it.k !== 'model' || placed.has(it) || budget-- <= 0) continue;
      const r = modelRegion(a, it, t, st.meLook);
      if (r) out.push(r);
    }
  return out;
}

/** Surfaces of drawn interface model frames (one per sprite, kept while the sprite is). */
const modelSurfaces = new WeakMap<PixelSprite, Surface>();

/** An interface model at replay time `t`, as a region at its recorded place (interface pixels). */
function modelRegion(a: HudAssets, it: ModelItem, t: number, look: string | undefined): HudRegion | null {
  const p = a.widgetModels.sprite(it, t, look);
  if (!p) return null;
  let sf = modelSurfaces.get(p);
  if (!sf) {
    sf = new Surface(p.width, p.height);
    sf.pixels(p, 0, 0);
    modelSurfaces.set(p, sf);
  }
  return { x: it.x + p.left, y: it.y + p.top, surface: sf };
}

/** The resizable-modern regions, in interface pixels of the game window (drawHud scales them). */
function renderModern(frame: HudFrame, layout: HudLayout, l: ModernLayout, world: HudWorld, t: number): HudRegion[] {
  const a = layout.assets;
  const st = frame.state;
  // Newer recordings carry every open side tab: none recorded means the player had the panel closed
  // (unless the viewer picked a tab themselves).
  const closed = st.sideSeen && !layout.tabPicked && !st.side.has(TAB_GROUP[layout.tab]);
  const ex = layout.extras ?? null;
  const key = [st.inv, st.eq, st.pray, st.side, layout.tab, l, closed, ex?.settings, st.rp];
  if (!a.panelMemo || a.panelMemo.key.length !== key.length || a.panelMemo.key.some((k, i) => k !== key[i])) {
    const panel = drawModernPanel(a, l, closed ? null : layout.tab, (sf, x, y) => {
      const recorded = st.side.get(TAB_GROUP[layout.tab]);
      const hook = itemHook(a, ex, st, TAB_GROUP[layout.tab]);
      if (recorded) drawSide(sf, a, recorded, x, y, undefined, undefined, undefined, undefined, undefined, hook);
      else if (layout.tab === 'inventory') drawInventory(sf, a, st, x, y, hook);
      else if (layout.tab === 'equipment') drawEquipment(sf, a, st, x, y, itemHook(a, ex, st, EQUIPMENT_GROUP));
      else if (layout.tab === 'prayer') drawPrayers(sf, a, st, x, y);
    });
    a.panelMemo = { key, surface: panel?.surface ?? new Surface(1, 1), at: panel ? [panel.x, panel.y] : [0, 0] };
  }
  const out: HudRegion[] = [];
  const box = drawMinimapBox(a, l, frame, world);
  if (box) {
    // Xp drops float to the left of the minimap box.
    const xp = new Surface(140, 150);
    drawXpDrops(xp, a, frame, t, 136);
    out.push({ x: box.x - 140, y: 0, surface: xp }, box);
  }
  const chat = drawChatbox(a, l, frame);
  if (chat) out.push(chat);
  const [px, py] = a.panelMemo.at ?? [0, 0];
  out.push({ x: px, y: py, surface: a.panelMemo.surface });
  return out;
}

type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Canvases the surfaces drawn once (rebuilt every frame: the minimap, xp drops, the menu) are put
 * into, taken in turn. Never the same one twice running: writing a canvas the frame has just drawn
 * from makes the browser finish that draw first (a GPU round trip per surface; reusing one canvas for
 * every surface cost 5-7 ms a frame, a canvas each under 1 ms).
 */
type Ring = { at: number; slots: ({ canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Canvas2D } | undefined)[] };
/** For the surfaces as they are, and (fewer: they are bigger) enlarged for HYBRID scaling. */
const putRing: Ring = { at: 0, slots: new Array(24) };
const enlargeRing: Ring = { at: 0, slots: new Array(8) };

function ringCanvas(r: Ring, w: number, h: number) {
  r.at = (r.at + 1) % r.slots.length;
  let c = r.slots[r.at];
  if (!c) r.slots[r.at] = c = newCanvas(w, h);
  // Grown only (a resize clears it anyway); drawn from by source rectangle.
  if (c.canvas.width < w || c.canvas.height < h) {
    c.canvas.width = Math.max(c.canvas.width, w);
    c.canvas.height = Math.max(c.canvas.height, h);
  }
  return c;
}

/**
 * Draws the HUD for `frame` onto `ctx` (whose canvas is layout.width x layout.height), over whatever
 * is there. `t` is replay time in ticks; it moves the xp drops between ticks.
 */
export function drawHud(ctx: Canvas2D, frame: HudFrame, layout: HudLayout, t: number): void {
  drawRegions(ctx, renderHudRegions(frame, layout, t), layout.scale, layout.uiScaling);
}

/** Only the mouse and click crosses (an export's pointer layer), placed as drawHud places them. */
export function drawPointer(ctx: Canvas2D, frame: HudFrame, layout: HudLayout): void {
  drawRegions(ctx, pointerRegions(layout, frame), layout.scale, layout.uiScaling);
}

/**
 * Surfaces drawn more than once (the memoised interface layers), kept as canvases (enlarged, for the
 * HYBRID mode's whole-number step): drawn from there each frame, never copied in again with
 * putImageData. A surface drawn once (rebuilt every frame) goes through a shared canvas.
 */
const kept = new WeakMap<Surface, { k: number; canvas: HTMLCanvasElement | OffscreenCanvas } | null>();
/** Kept canvases are up to this many pixels each (bigger ones go through the shared canvas every time). */
const KEPT_MAX = 1 << 23;

/** A surface that will be drawn again (a memoised layer): kept as a canvas from its first draw. */
function keepSurface(surface: Surface): void {
  if (surface.width * surface.height <= KEPT_MAX && !kept.has(surface)) kept.set(surface, null);
}

function newCanvas(w: number, h: number) {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d') as Canvas2D | null;
  if (!ctx) throw new Error('2D canvas unavailable');
  return { canvas, ctx };
}

/**
 * The whole-number factor a surface is enlarged by (nearest-neighbour, every pixel the same size) before
 * the last step to `scale` is smoothed: the interface stays crisp at any size and no row or column of
 * pixels comes out thicker than the next, as plain nearest-neighbour at 2.2x would draw them. 1 at and
 * below 1x and at whole-number scales (drawn nearest-neighbour straight).
 */
export function enlargeFactor(scale: number): number {
  if (scale <= 1 || Number.isInteger(scale)) return 1;
  return Math.ceil(scale);
}

/**
 * How a surface is scaled onto the canvas, as the client scales its interface to the window (RuneLite's
 * GPU plugin, uiScalingMode): LINEAR bilinear straight from the game's pixels (smooth), NEAREST
 * nearest-neighbour, HYBRID (and without the GPU plugin) nearest to a whole-number size, then smoothed
 * the rest of the way. `k`: the whole-number enlargement first; `smooth`: whether the last step filters.
 */
export function uiScalingStep(scale: number, mode: string | undefined): { k: number; smooth: boolean } {
  if (mode === 'LINEAR') return { k: 1, smooth: scale !== 1 };
  if (mode === 'NEAREST') return { k: 1, smooth: scale < 1 };
  const k = enlargeFactor(scale);
  // Below 1x, nearest-neighbour would drop whole rows of text: let the canvas filter instead.
  return { k, smooth: k > 1 || scale < 1 };
}

/** The surface as a canvas enlarged `k` times (kept for a surface drawn again, else the shared one). */
function surfaceImage(surface: Surface, k: number): HTMLCanvasElement | OffscreenCanvas {
  const { width: w, height: h, data } = surface;
  const fits = w * h * k * k <= KEPT_MAX;
  const have = fits ? kept.get(surface) : null;
  if (have && have.k === k) return have.canvas;
  // Kept only for a surface drawn again (seen before); one drawn once uses a shared canvas.
  const keep = fits && kept.has(surface);
  const s = k === 1 && keep ? newCanvas(w, h) : ringCanvas(putRing, w, h);
  // putImageData replaces every pixel of the rectangle (no blending): nothing to clear first.
  s.ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  const out = k === 1 ? s : keep ? newCanvas(w * k, h * k) : ringCanvas(enlargeRing, w * k, h * k);
  if (out !== s) {
    out.ctx.clearRect(0, 0, w * k, h * k);
    out.ctx.imageSmoothingEnabled = false;
    out.ctx.drawImage(s.canvas, 0, 0, w, h, 0, 0, w * k, h * k);
  }
  if (fits) kept.set(surface, keep ? { k, canvas: out.canvas } : null);
  return out.canvas;
}

function drawRegions(ctx: Canvas2D, regions: readonly HudRegion[], scale: number, mode?: string): void {
  if (!regions.length) return;
  const smoothing = ctx.imageSmoothingEnabled;
  const quality = 'imageSmoothingQuality' in ctx ? ctx.imageSmoothingQuality : undefined;
  const { k, smooth } = uiScalingStep(scale, mode);
  ctx.imageSmoothingEnabled = smooth;
  // Down from a whole-number enlargement: the best filter; straight up from the game's pixels: bilinear, as the GPU does.
  if (quality !== undefined) ctx.imageSmoothingQuality = k > 1 || scale < 1 ? 'high' : 'low';
  for (const r of regions) {
    const { width: w, height: h } = r.surface;
    if (!w || !h) continue;
    const img = surfaceImage(r.surface, k);
    ctx.drawImage(img, 0, 0, w * k, h * k, r.x, r.y, Math.round(w * scale), Math.round(h * scale));
  }
  ctx.imageSmoothingEnabled = smoothing;
  if (quality !== undefined) ctx.imageSmoothingQuality = quality;
}
