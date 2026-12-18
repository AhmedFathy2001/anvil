/**
 * Collection Log Luck (peanubnutter, hub "collection-log-luck"): under each item of the collection log, the item's
 * luck as a percentile ("44th"; "56%" with its dry-calc number instead), in a colour running red (unlucky) through
 * yellow to green (lucky), and the item's slot tinted in that colour (alpha 40). Its maths: clogLuckMath.ts.
 *
 * What the plugin reads, the tape has: since collectionlog.net shut, the plugin knows only what the collection log
 * showed this session (an item's count, and a faded item as 0; each page's "<source>: <count>" lines), and a kill
 * count it hasn't been shown counts as 0. Here, the same from the recorded interface (621): each page as it was
 * drawn, folded tick by tick. One thing differs on purpose: a kill count or set piece this recording never showed
 * (the viewer joined late, the page was opened before the recording began) leaves that item blank rather than
 * guessing 0, so a label drawn is always the plugin's own number.
 *
 * The plugin forgets all it has seen on a world hop or a logout (clearCache on HOPPING and LOGIN_SCREEN): so does
 * the timeline, where the tape's game state counts step (`gsn`), or on a live stream's pause tick (`pz`) for a tape without them.
 *
 * Only tapes whose Reel records the plugin (its settings and switch, and the items' fading) draw anything.
 */
import { removeTags } from './reminderTape';
import type { HubxPlugin, TapeFrame } from './types';
import { brighter, capCount, clogLuck, clogLuckKnobs, clogLuckLabel, clogLuckSupported, clogLuckTableLoaded, darker, loadClogLuckTable, type ClogLuckKnobs, type ClogView } from './clogLuckMath';
import { framePatch, parseUiItems, type SideItem } from '../../hud/state';
import { gameStateCounts, gameStateSteps, type GameStateCounts } from './gameStates';
import { Surface } from '../../hud/surface';

/** The collection log's interface. */
export const CLOG_GROUP = 621;
/** A collection log item's slot (its widget's size): the label sits on its bottom edge. */
export const SLOT_W = 36;
export const SLOT_H = 32;

export interface ClogLuckSettings {
  text: boolean;
  background: boolean;
  /** "Replace percentile with dry-calc number": 1 - dryness as a percent. */
  drycalc: boolean;
  knobs: ClogLuckKnobs;
}

const GROUP = 'collectionlogluck';
const flag = (v: string | undefined, d: boolean) => (v == null ? d : v.toLowerCase() === 'true');

export function clogLuckSettings(m: ReadonlyMap<string, string>): ClogLuckSettings {
  const g = (k: string) => m.get(`${GROUP}.${k}`);
  return {
    text: flag(g('show_luck_text_on_collection_log'), true),
    background: flag(g('show_luck_background_on_collection_log'), true),
    drycalc: flag(g('replace_percentile_with_drycalc_number'), false),
    knobs: clogLuckKnobs(g),
  };
}

/** Hidden with "Hide personal luck calculation", or with both its text and its background off. */
export function clogLuckDrawn(m: ReadonlyMap<string, string>): boolean {
  const s = clogLuckSettings(m);
  return !flag(m.get(`${GROUP}.hide_personal_luck_calculation`), false) && (s.text || s.background);
}

/** What the log showed so far: kill counts by lower-cased name, item counts by id (a faded item 0). */
export interface ClogSeen {
  kcs: ReadonlyMap<string, number>;
  qtys: ReadonlyMap<number, number>;
}

/** A "<name>: <count>" line as the plugin reads it (CollectionLogKillCount.fromString), or null. */
export function parseKillCount(text: string): [name: string, count: number] | null {
  const parts = removeTags(text).split(': ');
  if (parts.length < 2) return null;
  const amount = removeTags(parts[1]).replace(/,/g, '');
  if (!/^[+-]?\d{1,10}$/.test(amount)) return null;
  const n = Number(amount);
  // Kept to what a log can hold (a forged recording's billion kills would cost the viewer seconds).
  return n > 2147483647 || n < -2147483648 ? null : [parts[0], capCount(n)];
}

/** Whether these parts are the player's own collection log (its title "Collection Log - ..."), not another's. */
export function isOwnLog(items: readonly SideItem[]): boolean {
  return items.some((it) => it.k === 'text' && /^collection log\b/i.test(removeTags(it.text).trim()));
}

/** A page's kill counts and item counts, as the plugin caches them when it is drawn. */
export function pageSeen(items: readonly SideItem[]): { kcs: [string, number][]; qtys: [number, number][] } {
  const kcs: [string, number][] = [];
  const qtys: [number, number][] = [];
  for (const it of items) {
    if (it.k === 'text') {
      const kc = parseKillCount(it.text);
      if (kc) kcs.push([kc[0].toLowerCase(), kc[1]]);
    } else if (it.k === 'item' && it.id > 0) qtys.push([it.id, (it.opacity ?? 0) === 0 ? capCount(it.qty) : 0]);
  }
  return { kcs, qtys };
}

/** Folds one page into what was seen (the same maps when nothing changed). */
export function foldSeen(seen: ClogSeen, page: ReturnType<typeof pageSeen>): ClogSeen {
  const kcs = page.kcs.some(([n, v]) => seen.kcs.get(n) !== v) ? new Map([...seen.kcs, ...page.kcs]) : seen.kcs;
  const qtys = page.qtys.some(([id, v]) => seen.qtys.get(id) !== v) ? new Map([...seen.qtys, ...page.qtys]) : seen.qtys;
  return kcs === seen.kcs && qtys === seen.qtys ? seen : { kcs, qtys };
}

const NOTHING: ClogSeen = { kcs: new Map(), qtys: new Map() };

/**
 * What the log had shown by each tick (null on ticks it is off), from the recorded interface 621. A hop or a logout
 * before a tick forgets it all, as the plugin does.
 */
export function clogLuckTimeline(frames: readonly TapeFrame[], on: (i: number) => boolean): (ClogSeen | null)[] {
  let seen = NOTHING;
  let counts: GameStateCounts | null = null;
  return frames.map((f, i) => {
    const patch = framePatch(f) as Record<string, unknown> | undefined;
    const now = gameStateCounts(patch);
    if (now) {
      const step = gameStateSteps(counts, now);
      if (step.hop || step.login) seen = NOTHING;
      counts = now;
    }
    // A live stream's pause tick (logged out or hopping): the step itself, on a tape that has no counts.
    if (!counts && typeof patch?.pz === 'number' && patch.pz > 0) seen = NOTHING;
    const v = patch?.[`w${CLOG_GROUP}`];
    if (v !== undefined) {
      const items = parseUiItems(v);
      if (isOwnLog(items)) seen = foldSeen(seen, pageSeen(items));
    }
    return on(i) ? seen : null;
  });
}

/** The log as the maths reads it: the page on screen first, then what was seen before. */
export function clogView(page: ReturnType<typeof pageSeen>, seen: ClogSeen | null): ClogView {
  const kcs = new Map(page.kcs);
  const qtys = new Map(page.qtys);
  return {
    kc: (name) => kcs.get(name.toLowerCase()) ?? seen?.kcs.get(name.toLowerCase()),
    qty: (id) => qtys.get(id) ?? seen?.qtys.get(id),
  };
}

/** One item's label: where (slot top-left), the text and its colour, the background colour; null when nothing is drawn. */
export interface ClogLabel {
  x: number;
  y: number;
  text: string | null;
  rgb: number;
  background: number | null;
  /** The rows and columns a scroll layer cut the item to (its labels are clipped there too), when it did. */
  rows?: [number, number];
  cols?: [number, number];
}

/** The labels over the collection log's items on screen (`items`: interface 621 as drawn now). */
export function clogLabels(items: readonly SideItem[], s: ClogLuckSettings, seen: ClogSeen | null): ClogLabel[] {
  if (!isOwnLog(items)) return [];
  // The drop table loads the first time a log is on screen with the plugin on: its labels come a frame or so later.
  if (!clogLuckTableLoaded()) {
    void loadClogLuckTable();
    return [];
  }
  const view = clogView(pageSeen(items), seen);
  const out: ClogLabel[] = [];
  for (const it of items) {
    if (it.k !== 'item' || !clogLuckSupported(it.id, s.knobs)) continue;
    const r = clogLuck(it.id, view, s.knobs);
    if (!r) continue;
    const l = clogLuckLabel(r, s.drycalc);
    out.push({ x: it.x, y: it.y, text: s.text ? l.text : null, rgb: l.rgb, background: s.background ? l.background : null, ...(it.rows ? { rows: it.rows } : {}), ...(it.cols ? { cols: it.cols } : {}) });
  }
  return out;
}

/** The slot's tint: Graphics2D.fill3DRect(bounds, raised false) at alpha 40, inside and top-left edges darker, bottom-right brighter. */
const BACKGROUND_ALPHA = 40;
function fill3d(sf: Surface, x: number, y: number, w: number, h: number, rgb: number): void {
  const dark = darker(rgb);
  const light = brighter(rgb);
  sf.fillRect(x + 1, y + 1, w - 2, h - 2, dark, BACKGROUND_ALPHA);
  sf.fillRect(x, y, 1, h, dark, BACKGROUND_ALPHA);
  sf.fillRect(x + 1, y, w - 2, 1, dark, BACKGROUND_ALPHA);
  sf.fillRect(x + 1, y + h - 1, w - 1, 1, light, BACKGROUND_ALPHA);
  sf.fillRect(x + w - 1, y, 1, h - 1, light, BACKGROUND_ALPHA);
}

/** The dynamic overlay font as the HUD's assets give it. */
export interface LabelFont {
  draw(s: Surface, text: string, x: number, y: number, rgb: number, shadow?: number, alpha?: number): void;
  width(text: string): number;
}

/**
 * The labels drawn over interface 621 as it is on screen, as one region at the canvas's pixels: per item in the
 * interface's order its tint, then its text from the slot's left edge with the baseline on its bottom edge, a black
 * copy a pixel down and right first (drawString at x + 0.5, y + 0.5 lands a whole pixel over), the text at alpha 200.
 * An item a scroll layer cuts is clipped where the layer cuts it (WidgetItemOverlay clips such an item to its parent).
 */
type Region = { x: number; y: number; surface: Surface };
/** The last region drawn per interface list: the list is shared while it doesn't change, so a still page draws once. */
const regions = new WeakMap<readonly SideItem[], { font: LabelFont | null; s: ClogLuckSettings; seen: ClogSeen | null; region: Region | null }>();

export function clogLuckRegion(font: LabelFont | null, s: ClogLuckSettings, items: readonly SideItem[], seen: ClogSeen | null): Region | null {
  const last = regions.get(items);
  if (last && last.font === font && last.s === s && last.seen === seen) return last.region;
  const region = drawRegion(font, s, items, seen);
  // Not kept while the drop table is still loading: the next frame draws the labels.
  if (clogLuckTableLoaded()) regions.set(items, { font, s, seen, region });
  return region;
}

function drawRegion(font: LabelFont | null, s: ClogLuckSettings, items: readonly SideItem[], seen: ClogSeen | null): Region | null {
  const labels = clogLabels(items, s, seen);
  if (!labels.length || (!font && !labels.some((l) => l.background != null))) return null;
  const widths = labels.map((l) => (l.text && font ? font.width(l.text) + 2 : 0));
  const x0 = Math.min(...labels.map((l) => l.x));
  const y0 = Math.min(...labels.map((l) => l.y));
  const x1 = Math.max(...labels.map((l, i) => l.x + Math.max(SLOT_W, widths[i])));
  // The text's descenders and its shadow reach a few rows under the slot.
  const y1 = Math.max(...labels.map((l) => l.y)) + SLOT_H + 6;
  const sf = new Surface(x1 - x0, y1 - y0);
  labels.forEach((l) => {
    sf.clipTop = l.rows ? l.rows[0] - y0 : 0;
    sf.clipBottom = l.rows ? l.rows[1] - y0 : Infinity;
    sf.clipLeft = l.cols ? l.cols[0] - x0 : 0;
    sf.clipRight = l.cols ? l.cols[1] - x0 : Infinity;
    const x = l.x - x0;
    const y = l.y - y0;
    if (l.background != null) fill3d(sf, x, y, SLOT_W, SLOT_H, l.background);
    if (l.text && font) {
      font.draw(sf, l.text, x + 1, y + SLOT_H + 1, 0x000000, -1, 255);
      font.draw(sf, l.text, x, y + SLOT_H, l.rgb, -1, 200);
    }
  });
  return { x: x0, y: y0, surface: sf };
}

export const collectionLogLuck: HubxPlugin<ClogLuckSettings, null> = {
  id: 'collectionLogLuck',
  label: 'Collection Log Luck',
  hubName: 'collection-log-luck',
  enableKey: 'collectionlogluckplugin',
  drawn: clogLuckDrawn,
  settings: clogLuckSettings,
};
