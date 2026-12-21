/**
 * The resizable-modern interface (the game's "bottom line" layout), laid out from the cache's own
 * interface definitions (widgets.ts): 164 is the frame (minimap box, the side panel and its two tab
 * rows), 160 the orbs mounted into the minimap box. Static parts draw as the cache defines them;
 * the parts the client's scripts set at runtime are filled in here: the minimap and compass turned
 * with the camera, the orbs' levels and numbers, the selected tab's stone, the open tab's contents.
 *
 * Everything is composed at 1x on Surfaces in the recorded game window's interface pixels, then
 * scaled onto the canvas by drawHud, as the fixed layout is.
 */
import { COSINE, SINE } from '../rs/MathConstants';
import { drawSide, type HudAssets, type HudFrame, type HudRegion, type HudTab } from './draw';
import { CHAT, chatboxPieces, DEFAULT_CHATBOX } from './chatbox';
import { FONT, SPRITE } from './plan';
import { Surface } from './surface';
import type { SpriteFrame } from './sprites';
import { layoutInterface, WidgetType, type Rect, type Widget } from './widgets';

/** The frame (resizable modern) and the orbs interface. */
export const IF_MODERN = 164;
export const IF_ORBS = 160;
export const IF_CHAT = 162;
const C = (file: number) => (IF_MODERN << 16) | file;
const O = (file: number) => (IF_ORBS << 16) | file;

/** Components of 164 the layout reads. */
const MINIMAP_BOX = C(92);
const ORBS_MOUNT = C(33);
const CHAT_MOUNT = C(93);
/** The chatbox's button row (filter buttons along its bottom edge). */
const CHAT_BUTTONS = (IF_CHAT << 16) | 1;
const COMPASS_MASK = C(29);
const MAP_MASK = C(30);
const COMPASS = C(31);
const BOTTOM_ROW = C(94);
const TOP_ROW = C(95);
const PANEL = C(96);
const TAB_AREA = C(72);
/** The tab rows: the selected-tab stones (one drawn, for the open tab) and the icons. */
const TOP_STONES = [52, 53, 54, 55, 56, 57, 58].map(C);
const TOP_ICONS = [59, 60, 61, 62, 63, 64, 65].map(C);
const BOTTOM_STONES = [38, 39, 40, 41, 42, 43].map(C);
const BOTTOM_ICON_COMPS = [44, 45, 46, 47, 48, 49].map(C);
/** The top row's tabs, left to right; null ones aren't switchable in the viewer yet. */
export const MODERN_TOP_TABS: (HudTab | null)[] = ['combat', 'stats', null, 'inventory', 'equipment', 'prayer', 'spellbook'];
/**
 * The bottom row as the player's client shows it, right to left from the row's right edge (the game's
 * scripts rearrange the cache default): music, emotes, settings, logout, account, friends, then the
 * chat channel at the far left.
 */
const BOTTOM_ICONS_RTL = [910, 909, 908, 907, 1709, 905, 904];

/** The orbs: frame, fill, the "empty" cover above the level, icon, and number components. */
const ORBS = [
  { fill: O(11), cover: O(14), icon: O(17), text: O(10) },
  { fill: O(22), cover: O(23), icon: O(25), text: O(21) },
  { fill: O(30), cover: O(31), icon: O(33), text: O(29) },
  { fill: O(38), cover: O(39), icon: O(42), text: O(37) },
] as const;
const ORB_SPRITE_SKIP = new Set<number>([...ORBS.flatMap((o) => [o.fill, o.icon, o.text]), C(34), C(35)]);
/** Orbs interface parts the client's scripts hide for most players (store and activity orbs). */
const HIDDEN_ORBS = [O(43), O(48)];

/** The minimap image of the loaded scene (MinimapRenderer): 4 pixels a tile, north up, row 0 north. */
export interface MinimapImage {
  pixels: Int32Array;
  /** The wall and door marks alone (their colour, else 0), kept whole when the minimap is zoomed out. */
  lines?: Int32Array;
  width: number;
  height: number;
  /** The scene's south-west corner, in tiles. */
  baseX: number;
  baseY: number;
}

/** A map function icon (bank, altar, shop): the tile's centre (world, 1/128 tile) and its sprite. */
export interface MinimapIcon {
  x: number;
  y: number;
  sprite: SpriteFrame;
}

/** What the minimap shows at a moment: where the player stands, the camera yaw, and the dots. */
export interface HudWorld {
  map: MinimapImage | null;
  /** World position, 1/128 tile. */
  me: { x: number; y: number } | null;
  /** Camera yaw, 2048 units. */
  yaw: number;
  /** Dots: world position (1/128 tile) and the mapdot frame (0 item, 1 npc, 2 player, 3 friend, 4 team, 5 clan). */
  dots: { x: number; y: number; kind: number }[];
  /**
   * The player's mouse and click crosses now, in the game window's pixels (newer recordings). `free`:
   * the scene is seen from the viewer's own camera, the crosses already moved to where their clicks
   * landed in it (three/freePointer.ts), the mouse kept only where it is over the interface.
   */
  pointer?: { x: number; y: number; crosses: { x: number; y: number; red: boolean; age: number }[]; free?: boolean } | null;
  /** Where the player's mouse was at replay time `t` (ticks), in the game window's pixels: where a drag picked its item up. */
  pointerAt?: (t: number) => { x: number; y: number } | null;
  /** The minimap's zoom, screen pixels a tile (the client's default 4). */
  zoom?: number;
  /** The scene's map function icons (banks, altars, shops). */
  icons?: readonly MinimapIcon[];
  /** Where the player is walking to (world, 1/128 tile): the red flag. */
  flag?: { x: number; y: number } | null;
  /** Player Indicators' names on the minimap (world, 1/128 tile; text; ARGB colour). */
  names?: readonly { x: number; y: number; text: string; colour: number }[];
  /**
   * Plugins' own minimap icons (the Player-owned House plugin's): world (1/128 tile) and picture. Drawn as RuneLite's
   * overlays draw them (Perspective.getMiniMapImageLocation): from the minimap widget's centre, over everything, not
   * clipped to the round mask.
   */
  pluginIcons?: readonly MinimapIcon[];
}

/** The flag on the tile the player walks to (sprite group 422). */
const MAP_MARKER = 422;
/** Farthest from the centre (minimap pixels) the client draws a dot or icon. */
const MINIMAP_REACH = 80;
/** Mapdot frames in the order the client draws them: ground items, npcs, then players (friends, team and clan last). */
const DOT_ORDER = [0, 1, 2, 4, 3, 5];

/**
 * How the client lays the map out under the minimap (RuneLite 1.13.10, its minimap-zoom path, which RuneLite
 * takes whenever its minimap zoom is on, the default): it draws the scene's tiles afresh each frame onto a
 * square picture `size` pixels a side (the widget's longer side and 16), at `zoom` pixels a tile, the player
 * near its middle, then turns that picture onto the widget. The picture starts `half` world units (1/128 tile)
 * west and south of the player, whole units: `half` is the picture's half size over zoom/128, cut to a whole
 * number. Tile edges then fall at whole pixels: the first tile's west edge `offX` pixels in (its distance past
 * the start, times zoom/128, cut towards 0: 0 or less), each next edge `zoom` further, every edge cut to a
 * whole pixel; rows the same from the picture's bottom up. So the map moves a pixel for each 128/zoom units
 * the player walks (64 at zoom 2), from where the edges were cut, not from the player's own pixel.
 */
export interface MinimapPlacement {
  size: number;
  /** World tile of each picture column (row), its first pixel and its width (height) in pixels; 0 wide: not drawn. */
  colTile: Int32Array;
  colStart: Int32Array;
  colSize: Int32Array;
  rowTile: Int32Array;
  rowStart: Int32Array;
  rowSize: Int32Array;
}

/** Where the client's minimap picture starts: its size, first tile and that tile's edge in pixels, a side. */
export function minimapOrigin(meX: number, meY: number, zoom: number, w: number, h: number): { size: number; tileX: number; tileY: number; offX: number; offY: number } {
  const size = Math.max(w, h) + 16;
  const scale = zoom / 128;
  const half = Math.trunc((size >> 1) / scale);
  const x0 = Math.floor(meX) - half;
  const y0 = Math.floor(meY) - half;
  return { size, tileX: Math.floor(x0 / 128), tileY: Math.floor(y0 / 128), offX: Math.trunc(-(x0 & 127) * scale) | 0, offY: Math.trunc(-(y0 & 127) * scale) | 0 };
}

/** The client's minimap picture for the player at (`meX`, `meY`) (world, 1/128 tile), a `w` x `h` widget: see MinimapPlacement. */
export function minimapPlacement(meX: number, meY: number, zoom: number, w: number, h: number): MinimapPlacement {
  const o = minimapOrigin(meX, meY, zoom, w, h);
  const size = o.size;
  const p: MinimapPlacement = {
    size,
    colTile: new Int32Array(size),
    colStart: new Int32Array(size),
    colSize: new Int32Array(size),
    rowTile: new Int32Array(size),
    rowStart: new Int32Array(size),
    rowSize: new Int32Array(size),
  };
  // West to east: each edge the last plus zoom (a double, added up as the client does), cut to a pixel; a tile
  // whose east edge passes the picture's is not drawn, nor any after it.
  let left = o.offX;
  for (let n = 0; ; n++) {
    const right = left + zoom;
    const l = Math.trunc(left);
    const r = Math.trunc(right);
    if (r > size) break;
    for (let x = Math.max(0, l); x < r; x++) {
      p.colTile[x] = o.tileX + n;
      p.colStart[x] = l;
      p.colSize[x] = r - l;
    }
    left = right;
  }
  // South to north from the picture's bottom (row 0 is its top, north): a tile whose north edge passes the top is not drawn.
  let bottom = size - o.offY;
  for (let m = 0; ; m++) {
    const top = bottom - zoom;
    const t = Math.trunc(top);
    const b = Math.trunc(bottom);
    if (t < 0) break;
    for (let y = t; y < Math.min(size, b); y++) {
      p.rowTile[y] = o.tileY + m;
      p.rowStart[y] = t;
      p.rowSize[y] = b - t;
    }
    bottom = top;
  }
  return p;
}

/**
 * The client's tile shapes are 8 x 8 and sampled at each drawn pixel's centre: `(offset * 8 + 4) * STEP[size - 1] >> 7`
 * (its own table, 128 over the tile's size in pixels). Our map image holds 4 x 4 a tile, so that over 2.
 */
const SHAPE_STEP = [128, 64, 42, 32, 25, 21, 18, 16];
const shapeSub = (offset: number, size: number) => Math.min(3, (((offset * 8 + 4) * SHAPE_STEP[Math.min(size, 8) - 1]) >> 7) >> 1);

/** Whether the client's line from (x0, y0) to (x1, y1) (its Rasterizer2D line: 16.16, half a pixel in, slope rounded) covers (px, py). */
export function lineCovers(x0: number, y0: number, x1: number, y1: number, px: number, py: number): boolean {
  let dx = x1 - x0;
  let dy = y1 - y0;
  if (dy === 0) return py === y0 && px >= Math.min(x0, x1) && px <= Math.max(x0, x1);
  if (dx === 0) return px === x0 && py >= Math.min(y0, y1) && py <= Math.max(y0, y1);
  if (dx + dy < 0) {
    x0 += dx;
    dx = -dx;
    y0 += dy;
    dy = -dy;
  }
  if (dx > dy) {
    const step = Math.floor((dy * 65536) / dx + 0.5);
    if (px < x0 || px > x0 + dx) return false;
    return (((y0 << 16) + 32768 + step * (px - x0)) >> 16) === py;
  }
  const step = Math.floor((dx * 65536) / dy + 0.5);
  if (py < y0 || py > y0 + dy) return false;
  return (((x0 << 16) + 32768 + step * (py - y0)) >> 16) === px;
}

/**
 * The wall or door mark at pixel (`ox`, `oy`) of a tile drawn `w` x `h` pixels, as the client draws them on its
 * zoomable minimap: a wall one pixel along the tile's edge, a corner post a quarter of the tile (at least a
 * pixel), a diagonal a line corner to corner. Read back from the tile's 4 x 4 marks in our image (`col0`,
 * `row0` its top left): an edge has its middle marks, a diagonal its middle ones, a post its corner alone.
 * 0: none here.
 */
function tileMark(lines: Int32Array, width: number, col0: number, row0: number, w: number, h: number, ox: number, oy: number): number {
  const at = (u: number, v: number) => lines[(row0 + v) * width + col0 + u];
  const rise = at(1, 2) || at(2, 1);
  if (rise && lineCovers(0, h - 1, w - 1, 0, ox, oy)) return rise;
  const fall = at(1, 1) || at(2, 2);
  if (fall && lineCovers(0, 0, w - 1, h - 1, ox, oy)) return fall;
  const west = at(0, 1) || at(0, 2);
  const east = at(3, 1) || at(3, 2);
  const north = at(1, 0) || at(2, 0);
  const south = at(1, 3) || at(2, 3);
  if (west && ox === 0) return west;
  if (east && ox === w - 1) return east;
  if (north && oy === 0) return north;
  if (south && oy === h - 1) return south;
  const pw = Math.max(1, w >> 2);
  const ph = Math.max(1, h >> 2);
  const left = ox < pw;
  const right = ox >= w - pw;
  const top = oy < ph;
  const low = oy >= h - ph;
  if (left && top && !west && !north && !fall && at(0, 0)) return at(0, 0);
  if (right && top && !east && !north && !rise && at(3, 0)) return at(3, 0);
  if (left && low && !west && !south && !rise && at(0, 3)) return at(0, 3);
  if (right && low && !east && !south && !fall && at(3, 3)) return at(3, 3);
  return 0;
}

/**
 * The colour of pixel (`ix`, `iy`) of the client's minimap picture (`p`), from our map image (4 pixels a tile):
 * its tile's mark there if the client draws one, else the tile's shape sampled where the client samples it
 * (a mark's own pixel standing in for the floor under it takes the nearest unmarked one). 0: nothing drawn.
 */
export function minimapPixel(map: Pick<MinimapImage, 'pixels' | 'lines' | 'width' | 'height' | 'baseX' | 'baseY'>, p: MinimapPlacement, ix: number, iy: number): number {
  if (ix < 0 || iy < 0 || ix >= p.size || iy >= p.size) return 0;
  const w = p.colSize[ix];
  const h = p.rowSize[iy];
  if (!w || !h) return 0;
  const tx = p.colTile[ix] - map.baseX;
  const ty = p.rowTile[iy] - map.baseY;
  const col0 = tx * 4;
  const row0 = map.height - (ty + 1) * 4;
  if (tx < 0 || row0 < 0 || col0 + 4 > map.width) return 0;
  const ox = ix - p.colStart[ix];
  const oy = iy - p.rowStart[iy];
  const u = shapeSub(ox, w);
  const v = shapeSub(oy, h);
  const lines = map.lines;
  if (lines) {
    const m = tileMark(lines, map.width, col0, row0, w, h, ox, oy);
    if (m) return m;
    if (lines[(row0 + v) * map.width + col0 + u]) {
      let best = -1;
      let dist = 99;
      for (let b = 0; b < 4; b++) {
        for (let a = 0; a < 4; a++) {
          const i = (row0 + b) * map.width + col0 + a;
          const d = Math.abs(a - u) + Math.abs(b - v);
          if (!lines[i] && d < dist) {
            dist = d;
            best = i;
          }
        }
      }
      if (best >= 0) return map.pixels[best];
    }
  }
  return map.pixels[(row0 + v) * map.width + col0 + u];
}

/** The client's own sine and cosine of its fine camera turn (16384 a turn), 16.16, as its minimap turns by them. */
const FINE_SIN = new Int32Array(16384);
const FINE_COS = new Int32Array(16384);
for (let i = 0; i < 16384; i++) {
  FINE_SIN[i] = Math.trunc(65536 * Math.sin(3.834951969714103e-4 * i));
  FINE_COS[i] = Math.trunc(65536 * Math.cos(3.834951969714103e-4 * i));
}

/** The camera's turn in the client's fine units (16384 a turn) for `yaw` in 2048 units (newer recordings carry eighths). */
export const minimapTurn = (yaw: number) => Math.round(yaw * 8) & 16383;

/**
 * Which pixel of the client's minimap picture (`size` a side) the widget's pixel (`x`, `y`) of a `w` x `h`
 * widget shows, turned by `turn` (16384 a turn): its sprite-turning blit, from the widget's middle (sizes
 * halved and cut) round the picture's, in 16.16 sums rounded down.
 */
export function minimapPictureSpot(x: number, y: number, w: number, h: number, size: number, turn: number): [number, number] {
  const sin = FINE_SIN[turn & 16383];
  const cos = FINE_COS[turn & 16383];
  const dx = x - Math.trunc(w / 2);
  const dy = y - Math.trunc(h / 2);
  const c = (size >> 1) * 65536;
  return [Math.floor((c + dy * sin + dx * cos) / 65536), Math.floor((c + dy * cos - dx * sin) / 65536)];
}

/**
 * Where something `e` east and `n` north of the player (minimap pixels) shows, turned with the
 * camera (`yaw`, 2048 a turn): offsets from the minimap's centre, y down. The client's own sums.
 */
export function minimapOffset(e: number, n: number, yaw: number): [number, number] {
  const sin = SINE[yaw & 2047] / 65536;
  const cos = COSINE[yaw & 2047] / 65536;
  return [e * cos + n * sin, -(n * cos - e * sin)];
}

/**
 * Where a spot `dx` east and `dy` north of the player (world, 1/128 tile) shows on the minimap, as
 * RuneLite places its overlays there (Player Indicators' names, plugins' icons): whole pixels from the
 * minimap's centre, y down. The distance scaled to the zoom and cut to whole pixels first, then turned
 * with the camera in the client's 16.16 sums (each rounded down), as RuneLite's Perspective.localToMinimap
 * does it (BSD-2-Clause, RuneLite). The client's own sprites: minimapSpriteSpot.
 */
export function minimapSpot(dx: number, dy: number, zoom: number, yaw: number): [number, number] {
  const x = Math.trunc((dx * zoom) / 128);
  const y = Math.trunc((dy * zoom) / 128);
  const sin = SINE[yaw & 2047];
  const cos = COSINE[yaw & 2047];
  return [Math.floor((cos * x + sin * y) / 65536), Math.floor((sin * x - cos * y) / 65536)];
}

/**
 * Where the client draws its own minimap sprites (map icons, dots, the flag) for a spot `dx` east and `dy`
 * north of the player (world, 1/128 tile): whole pixels from the minimap's centre, y down. Its
 * drawSpriteOnMinimap turns the northward distance first and rounds that down (`(cos * y - sin * x) >> 16`),
 * then goes that far up from the centre; RuneLite's overlays (minimapSpot) round the downward distance
 * down instead, a pixel higher than the client's sprites at every turn but the four straight ones.
 */
export function minimapSpriteSpot(dx: number, dy: number, zoom: number, yaw: number): [number, number] {
  const x = Math.trunc((dx * zoom) / 128);
  const y = Math.trunc((dy * zoom) / 128);
  const sin = SINE[yaw & 2047];
  const cos = COSINE[yaw & 2047];
  return [Math.floor((cos * x + sin * y) / 65536), -Math.floor((cos * y - sin * x) / 65536)];
}

/** The laid-out frame for a recorded game window. */
export interface ModernLayout {
  rects: Map<number, Rect>;
  widgets: Map<number, Widget>;
  order: number[];
}

/** Lays the frame and orbs out over a `w` x `h` game window. */
export function modernLayout(frame: ReadonlyMap<number, Widget>, orbs: ReadonlyMap<number, Widget>, w: number, h: number, chat: ReadonlyMap<number, Widget> = new Map()): ModernLayout {
  const widgets = new Map<number, Widget>([...frame, ...orbs, ...chat]);
  // Narrower than both tab rows side by side with the chatbox (the client's script checks this), the
  // top row stacks above the side panel, right-aligned like the bottom row: the two-row look.
  const top = widgets.get(TOP_ROW);
  const panel = widgets.get(PANEL);
  const bottom = widgets.get(BOTTOM_ROW);
  const area = widgets.get(TAB_AREA);
  if (top && panel && bottom && w < STACK_BELOW) {
    // Stacked, the panel shrinks to its tab content's height (the client's own two-row look).
    const ph = area ? area.height : panel.height;
    widgets.set(PANEL, { ...panel, height: ph });
    widgets.set(TOP_ROW, { ...top, x: bottom.x, y: panel.y + ph });
  }
  const own = new Map([...widgets].filter(([id]) => id >> 16 === IF_MODERN));
  const rects = layoutInterface(own, { x: 0, y: 0, w, h }, new Map([[ORBS_MOUNT, orbs], [CHAT_MOUNT, chat]]));
  return { rects, widgets, order: [...rects.keys()] };
}

/** At this game-window width and wider, the tab rows run as one line along the bottom. */
const STACK_BELOW = 1000;

/** Where a mounted interface's root components hang in the frame. */
const mountOf = (id: number) => (id >> 16 === IF_CHAT ? CHAT_MOUNT : ORBS_MOUNT);

/** Whether a component and all its parents are visible. */
function shown(l: ModernLayout, id: number): boolean {
  for (let w = l.widgets.get(id), n = 0; w && n < 64; w = l.widgets.get(w.parent), n++) {
    if (w.hidden) return false;
    if (w.parent < 0 && (w.id >> 16) !== IF_MODERN) return shown(l, mountOf(w.id));
  }
  return true;
}

/** Whether `id` sits under `root` in the layout (mounted interfaces count as under their mount). */
function under(l: ModernLayout, id: number, root: number): boolean {
  for (let w = l.widgets.get(id), n = 0; w && n < 64; n++) {
    if (w.id === root) return true;
    const p = w.parent < 0 && (w.id >> 16) !== IF_MODERN ? mountOf(w.id) : w.parent;
    w = l.widgets.get(p);
  }
  return false;
}

function spriteTiled(sf: Surface, s: SpriteFrame | undefined, r: Rect, ox: number, oy: number): void {
  if (!s) return;
  const sw = s.canvasWidth || s.width;
  const sh = s.canvasHeight || s.height;
  for (let y = 0; y < r.h; y += sh) for (let x = 0; x < r.w; x += sw) sf.sprite(s, r.x - ox + x, r.y - oy + y);
}

/** Draws every visible static sprite under `root`, in layout order, onto `sf` (whose origin is `ox, oy`). */
function drawStatic(sf: Surface, a: HudAssets, l: ModernLayout, root: number, ox: number, oy: number, skip: (id: number) => boolean): void {
  for (const id of l.order) {
    if (!under(l, id, root) || skip(id) || !shown(l, id)) continue;
    const w = l.widgets.get(id)!;
    if (w.type !== WidgetType.Graphic || w.sprite < 0) continue;
    const r = l.rects.get(id)!;
    const s = a.sprite(w.sprite);
    if (w.tiled) spriteTiled(sf, s, r, ox, oy);
    else if (s && (s.canvasWidth !== r.w || s.canvasHeight !== r.h) && r.w > 0 && r.h > 0) sf.spriteScaled(s, r.x - ox, r.y - oy, r.w, r.h);
    else sf.sprite(s, r.x - ox, r.y - oy);
  }
}

/** The minimap: the map image turned with the camera, inside the mask's open pixels, then the dots. */
function drawMinimap(sf: Surface, a: HudAssets, r: Rect, ox: number, oy: number, world: HudWorld): void {
  const mask = a.sprite(1178);
  const map = world.map;
  if (!mask || !map || !world.me) return;
  const yaw = world.yaw & 2047;
  const zoom = world.zoom && world.zoom > 0 ? world.zoom : 4;
  const cx = r.w / 2;
  const cy = r.h / 2;
  // The map as the client lays it out (MinimapPlacement) and turns it onto the widget.
  const p = minimapPlacement(world.me.x, world.me.y, zoom, r.w, r.h);
  const turn = minimapTurn(world.yaw);
  const open = (x: number, y: number) => {
    const sx = x - mask.offsetX;
    const sy = y - mask.offsetY;
    if (sx < 0 || sy < 0 || sx >= mask.width || sy >= mask.height) return true;
    return mask.rgba[(sy * mask.width + sx) * 4 + 3] === 0;
  };
  // minimapPictureSpot, a step at a time as the client's blit goes.
  const sin = FINE_SIN[turn];
  const cos = FINE_COS[turn];
  const c = (p.size >> 1) * 65536;
  const hw = Math.trunc(r.w / 2);
  const hh = Math.trunc(r.h / 2);
  for (let y = 0; y < r.h; y++) {
    let fx = c + (y - hh) * sin - hw * cos;
    let fy = c + (y - hh) * cos + hw * sin;
    for (let x = 0; x < r.w; x++, fx += cos, fy -= sin) {
      if (!open(x, y)) continue;
      sf.plot(r.x - ox + x, r.y - oy + y, minimapPixel(map, p, Math.floor(fx / 65536), Math.floor(fy / 65536)), 255);
    }
  }
  // Icons, items, npcs, players and the flag, as the client draws them: centred on their spot, only
  // within reach of the centre, each pixel clipped to the round mask.
  const put = (s: SpriteFrame | undefined, wx: number, wy: number) => {
    if (!s) return;
    const e = ((wx - world.me!.x) / 128) * zoom;
    const n = ((wy - world.me!.y) / 128) * zoom;
    if (e * e + n * n > MINIMAP_REACH * MINIMAP_REACH) return;
    const [ox2, oy2] = minimapSpriteSpot(wx - world.me!.x, wy - world.me!.y, zoom, yaw);
    const x0 = Math.floor(cx) + ox2 - (s.canvasWidth >> 1) + s.offsetX;
    const y0 = Math.floor(cy) + oy2 - (s.canvasHeight >> 1) + s.offsetY;
    for (let sy = 0; sy < s.height; sy++) {
      for (let sx = 0; sx < s.width; sx++) {
        const k = (sy * s.width + sx) * 4;
        const al = s.rgba[k + 3];
        if (!al || !open(x0 + sx, y0 + sy) || x0 + sx < 0 || y0 + sy < 0 || x0 + sx >= r.w || y0 + sy >= r.h) continue;
        sf.plot(r.x - ox + x0 + sx, r.y - oy + y0 + sy, (s.rgba[k] << 16) | (s.rgba[k + 1] << 8) | s.rgba[k + 2], al);
      }
    }
  };
  for (const ic of world.icons ?? []) put(ic.sprite, ic.x, ic.y);
  const dots = a.frames(300);
  for (const kind of DOT_ORDER) for (const d of world.dots) if (d.kind === kind) put(dots?.[d.kind], d.x, d.y);
  if (world.flag) put(a.sprite(MAP_MARKER), world.flag.x, world.flag.y);
  // Plugins' icons (RuneLite overlays): the picture's top left at the spot less half its size, from the widget's
  // centre (whole pixels), unclipped by the mask.
  for (const ic of world.pluginIcons ?? []) {
    const s = ic.sprite;
    const [sx0, sy0] = minimapSpot(ic.x - world.me.x, ic.y - world.me.y, zoom, yaw);
    const x0 = (r.w >> 1) + sx0 - (s.width >> 1);
    const y0 = (r.h >> 1) + sy0 - (s.height >> 1);
    for (let sy = 0; sy < s.height; sy++) {
      for (let sx = 0; sx < s.width; sx++) {
        const k = (sy * s.width + sx) * 4;
        const al = s.rgba[k + 3];
        if (!al || x0 + sx < 0 || y0 + sy < 0 || x0 + sx >= r.w || y0 + sy >= r.h) continue;
        sf.plot(r.x - ox + x0 + sx, r.y - oy + y0 + sy, (s.rgba[k] << 16) | (s.rgba[k + 1] << 8) | s.rgba[k + 2], al);
      }
    }
  }
  // The player: a white 3x3 square at the centre.
  sf.fillRect(r.x - ox + Math.round(cx) - 1, r.y - oy + Math.round(cy) - 1, 3, 3, 0xffffff);
}

/** The compass's turn as the client works it out: sine and cosine of `yaw` (2048 a turn) in 16.16 fixed point. */
export function compassTurn(yaw: number): [number, number] {
  const a = (yaw & 2047) / 326.11;
  return [Math.trunc(Math.sin(a) * 65536), Math.trunc(Math.cos(a) * 65536)];
}

/**
 * The compass sprite pixel shown at (x, y) of its mask (w x h), turned by `yaw`: the client's sums, whole
 * pixels from the mask's centre turned about the sprite's centre pixel (`cw` x `ch`), rounded down.
 */
export function compassPixel(x: number, y: number, w: number, h: number, cw: number, ch: number, yaw: number): [number, number] {
  const [sin, cos] = compassTurn(yaw);
  const dx = x - (w >> 1);
  const dy = y - (h >> 1);
  return [(cw >> 1) + ((dx * cos + dy * sin) >> 16), (ch >> 1) + ((dy * cos - dx * sin) >> 16)];
}

/** The compass (sprite 169) turned with the camera inside its round mask. */
function drawCompass(sf: Surface, a: HudAssets, r: Rect, maskRect: Rect | undefined, ox: number, oy: number, yaw: number): void {
  const comp = a.sprite(169);
  const mask = a.sprite(1179);
  if (!comp) return;
  const m = maskRect ?? r;
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < m.w; x++) {
      if (mask) {
        const sx = x - mask.offsetX;
        const sy = y - mask.offsetY;
        if (sx >= 0 && sy >= 0 && sx < mask.width && sy < mask.height && mask.rgba[(sy * mask.width + sx) * 4 + 3] !== 0) continue;
      }
      // The needle turns as the minimap does: north on the right at yaw 512 (the camera facing west).
      const [cu, cv] = compassPixel(x, y, m.w, m.h, comp.canvasWidth, comp.canvasHeight, yaw);
      const u = cu - comp.offsetX;
      const v = cv - comp.offsetY;
      if (u < 0 || v < 0 || u >= comp.width || v >= comp.height) continue;
      const k = (v * comp.width + u) * 4;
      if (!comp.rgba[k + 3]) continue;
      sf.plot(m.x - ox + x, m.y - oy + y, (comp.rgba[k] << 16) | (comp.rgba[k + 1] << 8) | comp.rgba[k + 2], comp.rgba[k + 3]);
    }
  }
}

function orbColor(value: number, max: number): number {
  const r = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const red = r <= 0.5 ? 255 : Math.round(255 * (1 - r) * 2);
  const green = r >= 0.5 ? 255 : Math.round(255 * r * 2);
  return (red << 16) | (green << 8);
}

/** The minimap box: frame, minimap, compass, orbs with their levels. Redrawn every frame (it turns). */
export function drawMinimapBox(a: HudAssets, l: ModernLayout, frame: HudFrame, world: HudWorld): HudRegion | null {
  const box = l.rects.get(MINIMAP_BOX);
  if (!box) return null;
  const sf = new Surface(box.w, box.h);
  const skip = (id: number) => HIDDEN_ORBS.some((h) => under(l, id, h)) || id === COMPASS_MASK || id === MAP_MASK || ORB_SPRITE_SKIP.has(id) || ORBS.some((o) => under(l, id, o.cover));
  // The map goes under the frame: draw it first, then the frame and everything else.
  const mr = l.rects.get(MAP_MASK);
  if (mr) drawMinimap(sf, a, mr, box.x, box.y, world);
  drawStatic(sf, a, l, MINIMAP_BOX, box.x, box.y, skip);
  const cr = l.rects.get(COMPASS);
  if (cr) drawCompass(sf, a, cr, l.rects.get(COMPASS_MASK), box.x, box.y, world.yaw);
  const o = frame.state.orbs;
  if (o && shown(l, ORBS_MOUNT)) {
    const praying = frame.state.pray !== 0;
    const vals: [number, number, number, number][] = [
      [o.hp, o.maxHp, SPRITE.ORB_HITPOINTS, SPRITE.ORB_ICON_HITPOINTS],
      [o.prayer, o.maxPrayer, praying ? SPRITE.ORB_PRAYER_ACTIVE : SPRITE.ORB_PRAYER, praying ? SPRITE.ORB_ICON_PRAYER_ACTIVE : SPRITE.ORB_ICON_PRAYER],
      [o.run, 100, SPRITE.ORB_RUN, SPRITE.ORB_ICON_RUN],
      [o.spec, 100, SPRITE.ORB_SPECIAL, SPRITE.ORB_ICON_SPECIAL],
    ];
    const font = a.font(FONT.P11);
    ORBS.forEach((c, i) => {
      const [v, max, fill, icon] = vals[i];
      const fr = l.rects.get(c.fill);
      const tr = l.rects.get(c.text);
      if (!fr) return;
      const ratio = max > 0 ? Math.max(0, Math.min(1, v / max)) : 0;
      const empty = fr.h - Math.round(fr.h * ratio);
      sf.sprite(a.sprite(fill), fr.x - box.x, fr.y - box.y, 255, [empty, fr.h]);
      sf.sprite(a.sprite(SPRITE.ORB_EMPTY), fr.x - box.x, fr.y - box.y, 255, [0, empty]);
      sf.sprite(a.sprite(icon), fr.x - box.x, fr.y - box.y);
      if (tr && font) font.drawCentered(sf, String(v), tr.x - box.x + Math.round(tr.w / 2), tr.y - box.y + 10, orbColor(v, max));
    });
  }
  return { x: box.x, y: box.y, surface: sf };
}

/**
 * Only what the client draws itself in the minimap box (the map, and the compass turned to the camera),
 * at the box's place: for recordings that carry the interface around it.
 */
export function drawMinimapEngine(a: HudAssets, l: ModernLayout, world: HudWorld): HudRegion | null {
  const box = l.rects.get(MINIMAP_BOX);
  if (!box) return null;
  const mr = l.rects.get(MAP_MASK);
  const cr = l.rects.get(COMPASS);
  const key = `${mr ? minimapKey(a, mr, world) : '-'}#${world.yaw & 2047}|${idOf(a.sprite(169))}|${idOf(a.sprite(1179))}`;
  const sf = remembered(a, `e${box.x},${box.y},${box.w},${box.h}`, key, () => {
    const s = new Surface(box.w, box.h);
    if (mr) drawMinimap(s, a, mr, box.x, box.y, world);
    if (cr) drawCompass(s, a, cr, l.rects.get(COMPASS_MASK), box.x, box.y, world.yaw);
    return s;
  });
  return { x: box.x, y: box.y, surface: sf };
}

/** A number for an object (a map image, a sprite), for keys. */
const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object | null | undefined): number => {
  if (!o) return 0;
  let n = ids.get(o);
  if (n === undefined) ids.set(o, (n = nextId++));
  return n;
};

/**
 * Everything the minimap at `r` shows, as a key: the map image, the player's whole map pixel, the
 * camera's turn and zoom, and where each icon, dot and the flag lands (whole minimap pixels). The same
 * key draws the same pixels, so the last one drawn serves again (standing still, not turning).
 */
export function minimapKey(a: HudAssets, r: Rect, world: HudWorld): string {
  const map = world.map;
  const me = world.me;
  if (!map || !me) return `none|${r.x},${r.y},${r.w},${r.h}`;
  const yaw = world.yaw & 2047;
  const zoom = world.zoom && world.zoom > 0 ? world.zoom : 4;
  const parts: (string | number)[] = [r.x, r.y, r.w, r.h, idOf(map), idOf(a.sprite(1178)), idOf(a.frames(300)), idOf(a.sprite(MAP_MARKER)), yaw, zoom];
  const o = minimapOrigin(me.x, me.y, zoom, r.w, r.h);
  parts.push(minimapTurn(world.yaw), o.tileX, o.tileY, o.offX, o.offY);
  const spot = (kind: number | string, wx: number, wy: number) => {
    const e = ((wx - me.x) / 128) * zoom;
    const n = ((wy - me.y) / 128) * zoom;
    if (e * e + n * n > MINIMAP_REACH * MINIMAP_REACH) return;
    const [x, y] = minimapSpriteSpot(wx - me.x, wy - me.y, zoom, yaw);
    parts.push(`${kind}:${x}:${y}`);
  };
  for (const ic of world.icons ?? []) spot(`i${idOf(ic.sprite)}`, ic.x, ic.y);
  for (const d of world.dots) spot(d.kind, d.x, d.y);
  if (world.flag) spot('f', world.flag.x, world.flag.y);
  for (const ic of world.pluginIcons ?? []) parts.push(`p${idOf(ic.sprite)}:${minimapSpot(ic.x - me.x, ic.y - me.y, zoom, yaw).join(':')}`);
  return parts.join('|');
}

/** Most places the last minimap or compass is kept for (a layout has two or three). */
export const MAX_ENGINE_PLACES = 8;

/** The last minimap and compass drawn at each place, by assets (each replay's own). */
const engineMemo = new WeakMap<HudAssets, Map<string, { key: string; surface: Surface }>>();

function remembered(a: HudAssets, place: string, key: string, draw: () => Surface): Surface {
  let m = engineMemo.get(a);
  if (!m) engineMemo.set(a, (m = new Map()));
  const hit = m.get(place);
  if (hit && hit.key === key) return hit.surface;
  const surface = draw();
  // One surface a place, and only the last few places (the rects come from the recording).
  m.delete(place);
  m.set(place, { key, surface });
  while (m.size > MAX_ENGINE_PLACES) m.delete(m.keys().next().value!);
  return surface;
}

/**
 * The minimap and compass the client draws itself, at the rects the recording says (each its own
 * region, in interface pixels). Drawn again only when what they show changes (minimapKey); the same
 * surface otherwise, which the HUD keeps as a canvas (no per-pixel redraw, no upload).
 */
export function drawEngineParts(a: HudAssets, map: Rect | null, compass: Rect | null, world: HudWorld): HudRegion[] {
  const out: HudRegion[] = [];
  if (map && map.w > 0 && map.h > 0 && map.w <= 512 && map.h <= 512) {
    const sf = remembered(a, `m${map.x},${map.y}`, minimapKey(a, map, world), () => {
      const s = new Surface(map.w, map.h);
      drawMinimap(s, a, map, map.x, map.y, world);
      return s;
    });
    out.push({ x: map.x, y: map.y, surface: sf });
  }
  if (compass && compass.w > 0 && compass.h > 0 && compass.w <= 256 && compass.h <= 256) {
    const sf = remembered(a, `c${compass.x},${compass.y},${compass.w},${compass.h}`, `${world.yaw & 2047}|${idOf(a.sprite(169))}|${idOf(a.sprite(1179))}`, () => {
      const s = new Surface(compass.w, compass.h);
      drawCompass(s, a, compass, compass, compass.x, compass.y, world.yaw);
      return s;
    });
    out.push({ x: compass.x, y: compass.y, surface: sf });
  }
  return out;
}

/** The side panel: both tab rows (the open tab's stone lit) and the tab area's background. */
export function drawModernPanel(a: HudAssets, l: ModernLayout, tab: HudTab | null, contents: (sf: Surface, x: number, y: number) => void): HudRegion | null {
  const parts = [TOP_ROW, PANEL, BOTTOM_ROW].map((id) => l.rects.get(id)).filter((r): r is Rect => !!r);
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((r) => r.x));
  const y0 = Math.min(...parts.map((r) => r.y));
  const x1 = Math.max(...parts.map((r) => r.x + r.w));
  const y1 = Math.max(...parts.map((r) => r.y + r.h));
  const sf = new Surface(x1 - x0, y1 - y0);
  // No tab: the side panel is closed (only the stones show).
  const sel = tab ? MODERN_TOP_TABS.indexOf(tab) : -1;
  const rowSkip = (id: number) => TOP_STONES.includes(id) || BOTTOM_STONES.includes(id) || BOTTOM_ICON_COMPS.includes(id);
  // The side panel's own background stays off: players' clients show it see-through (the common setting).
  for (const root of [TOP_ROW, BOTTOM_ROW]) drawStatic(sf, a, l, root, x0, y0, (id) => rowSkip(id) || TOP_ICONS.includes(id));
  // The open tab's red stone, then the top icons over the stones.
  const st = sel >= 0 ? l.rects.get(TOP_STONES[sel]) : undefined;
  if (st) sf.sprite(a.sprite(l.widgets.get(TOP_STONES[sel])!.sprite), st.x - x0, st.y - y0);
  for (const id of TOP_ICONS) {
    const r = l.rects.get(id);
    const w = l.widgets.get(id);
    const s = w ? a.sprite(w.sprite) : undefined;
    if (r && s) sf.sprite(s, r.x - x0 + Math.round((r.w - s.canvasWidth) / 2), r.y - y0 + Math.round((r.h - s.canvasHeight) / 2));
  }
  const bottom = l.rects.get(BOTTOM_ROW);
  if (bottom) {
    BOTTOM_ICONS_RTL.forEach((sprite, i) => {
      const s = a.sprite(sprite);
      if (!s) return;
      const x = bottom.x + bottom.w - 33 * (i + 1);
      sf.sprite(s, x - x0 + Math.round((33 - s.canvasWidth) / 2), bottom.y - y0 + Math.round((36 - s.canvasHeight) / 2));
    });
  }
  const area = l.rects.get(TAB_AREA);
  if (area && tab) contents(sf, area.x - x0, area.y - y0);
  return { x: x0, y: y0, surface: sf };
}

/** The top row's switchable tabs, in interface pixels of the game window. */
export function modernTabRects(l: ModernLayout): { tab: HudTab; x: number; y: number; w: number; h: number }[] {
  const out: { tab: HudTab; x: number; y: number; w: number; h: number }[] = [];
  MODERN_TOP_TABS.forEach((tab, i) => {
    const r = l.rects.get(TOP_STONES[i]);
    if (tab && r) out.push({ tab, x: r.x, y: r.y, w: r.w, h: r.h });
  });
  return out;
}

/** Each filter's state line: "On" in green. */
const FILTER_ON = 0x00ff00;

/** The chatbox: the filter buttons as the cache lays them out, and the last recorded lines above them. */
export function drawChatbox(a: HudAssets, l: ModernLayout, frame: HudFrame): HudRegion | null {
  const box = l.rects.get(CHAT_MOUNT);
  if (!box || box.w <= 0 || box.h <= 0) return null;
  const sf = new Surface(box.w, box.h);
  const font = a.font(FONT.P11);
  const row = l.rects.get(CHAT_BUTTONS);
  if (row) {
    drawStatic(sf, a, l, CHAT_BUTTONS, box.x, box.y, () => false);
    for (const id of l.order) {
      const w = l.widgets.get(id);
      if (!w || w.type !== WidgetType.Text || id >> 16 !== IF_CHAT || !under(l, id, CHAT_BUTTONS) || !shown(l, id)) continue;
      const r = l.rects.get(id)!;
      const cx = r.x - box.x + Math.round(r.w / 2);
      const [label, second] = w.text.split('<br>');
      if (!label) continue;
      if (second === undefined) font?.drawCentered(sf, label, cx, r.y - box.y + 15, 0xffffff);
      else {
        font?.drawCentered(sf, label, cx, r.y - box.y + 10, 0xffffff);
        font?.drawCentered(sf, 'On', cx, r.y - box.y + 21, FILTER_ON);
      }
    }
  }
  // The message area (lines, scrollbar, input line) as the transparent chatbox lays it out over the buttons.
  const p12 = a.font(FONT.P12);
  const st = frame.state.chatbox ?? DEFAULT_CHATBOX;
  if (p12) drawSide(sf, a, chatboxPieces(frame.state.chat, { ...st, transparent: true }, p12, 0, (row ? row.y - box.y : box.h) - CHAT.rows[1] - 22), 0, 0);
  return { x: box.x, y: box.y, surface: sf };
}

/** Whether a point of the recorded window was on the interface (where the client draws no click cross). */
export function onRecordedInterface(rec: ModernLayout | null, x: number, y: number): boolean {
  if (!rec) return false;
  for (const id of [MINIMAP_BOX, TOP_ROW, PANEL, BOTTOM_ROW, CHAT_MOUNT]) {
    const r = rec.rects.get(id);
    if (r && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h) return true;
  }
  return false;
}
