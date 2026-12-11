// Left/Right through the tiles while a tile's dialog is open. These are the pure rules; the hooks in
// hooks/useTileNav publish each board's order and listen for the keys.

/** The tiles either side of `current` in the order a board shows them. Stops at the ends (no wrap). */
export function tileNeighbours(order: readonly number[], current: number | null): { prev: number | null; next: number | null } {
  if (current == null) return { prev: null, next: null };
  const at = order.indexOf(current);
  if (at < 0) return { prev: null, next: null };
  // Skip a repeat of the open tile (a road can pass the same tile twice): the next one is a different tile.
  let prev: number | null = null;
  for (let i = at - 1; i >= 0; i--) if (order[i] !== current) { prev = order[i]; break; }
  let next: number | null = null;
  for (let i = at + 1; i < order.length; i++) if (order[i] !== current) { next = order[i]; break; }
  return { prev, next };
}

/**
 * Whose order the arrows follow: the board the tile was opened from when it holds the tile, else the
 * first board on the page that holds it, else the page's own fallback order.
 */
export function pickTileOrder(
  boards: ReadonlyMap<string, readonly number[]>,
  preferred: string | null,
  current: number | null,
  fallback: readonly number[] = [],
): readonly number[] {
  if (current == null) return [];
  const mine = preferred != null ? boards.get(preferred) : undefined;
  if (mine && mine.includes(current)) return mine;
  for (const order of boards.values()) if (order.includes(current)) return order;
  return fallback.includes(current) ? fallback : [];
}

interface KeyLike {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented?: boolean;
}

/** -1 for ArrowLeft, 1 for ArrowRight, 0 for anything else (a modifier held, or already handled). */
export function arrowStep(e: KeyLike): -1 | 0 | 1 {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return 0;
  if (e.key === 'ArrowLeft') return -1;
  if (e.key === 'ArrowRight') return 1;
  return 0;
}

// Roles whose own arrow keys matter: text fields, the custom Select/Combobox, tabs, sliders, menus.
const OWN_ARROW_ROLES = 'textbox,searchbox,combobox,listbox,option,spinbutton,slider,tab,tablist,radio,radiogroup,menu,menuitem,grid,gridcell,tree,treeitem'.split(',');
const OWN_ARROW_SELECTOR = [
  'input',
  'textarea',
  'select',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  // A picker's button while its list is open (the custom Select keeps focus on it).
  '[aria-haspopup][aria-expanded="true"]',
  ...OWN_ARROW_ROLES.map((r) => `[role="${r}"]`),
].join(',');

interface TargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/** Is the key going to something that uses the arrows itself (a field, a picker, tabs)? Then leave it be. */
export function ownsArrowKeys(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const t = target as TargetLike;
  const tag = (t.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (t.isContentEditable) return true;
  return typeof t.closest === 'function' && t.closest(OWN_ARROW_SELECTOR) != null;
}

/** A board's tiles in position order, leaving out a race's locked "?" tiles: the order a deep-linked tile walks. */
export function positionOrder(tiles: readonly { id: number; position: number }[]): number[] {
  return [...tiles]
    .filter((t) => (t as { raceHidden?: unknown }).raceHidden !== true)
    .sort((a, b) => a.position - b.position)
    .map((t) => t.id);
}
