'use client';

import { useEffect, useId, useMemo, useRef, useSyncExternalStore, type RefObject } from 'react';
import { isTopModal } from '@/hooks/useModalA11y';
import { arrowStep, ownsArrowKeys, pickTileOrder, positionOrder, tileNeighbours } from '@/lib/tileNav';

// Every board on the page publishes the tiles it shows, in the order it shows them (filters applied,
// hidden placeholders left out). A click inside a board marks it as the one the open tile came from,
// so Left/Right in the tile dialog walk THAT board, whichever page or game mode drew it.
const ATTR = 'data-tile-nav-board';
const boards = new Map<string, readonly number[]>();
let lastBoard: string | null = null;
let version = 0;
const listeners = new Set<() => void>();
function emit() {
  version++;
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

let clickWatch = false;
function watchClicks() {
  if (clickWatch || typeof document === 'undefined') return;
  clickWatch = true;
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el) return;
      const board = el.closest(`[${ATTR}]`)?.getAttribute(ATTR) ?? null;
      // A click inside a dialog (a race tile's "open the next one") keeps the board it came from.
      if (board == null && el.closest('[role="dialog"]')) return;
      if (board !== lastBoard) {
        lastBoard = board;
        emit();
      }
    },
    true,
  );
}

/**
 * Publish a board's tile order for the dialog's arrows. Spread the result on the board's root element.
 * `order` is the ids in display order: what the viewer sees, filters applied, placeholders left out.
 */
export function useTileNavBoard(order: readonly number[]): { [ATTR]: string } {
  const key = useId();
  const sig = order.join(',');
  useEffect(() => {
    watchClicks();
    boards.set(key, sig ? sig.split(',').map(Number) : []);
    emit();
    return () => {
      boards.delete(key);
      if (lastBoard === key) lastBoard = null;
      emit();
    };
  }, [key, sig]);
  return { [ATTR]: key };
}

/** The tiles before and after the open one, in the order of the board it was opened from. */
export function useTileNeighbours(current: number | null, fallback: readonly number[] = []): { prev: number | null; next: number | null } {
  // Re-render when any board's order (or the last-clicked board) changes.
  useSyncExternalStore(subscribe, () => version, () => 0);
  return tileNeighbours(pickTileOrder(boards, lastBoard, current, fallback), current);
}

/** What a tile dialog needs to walk: a missing side is an end of the board (its button is off). */
export interface TileWalk {
  onPrev?: () => void;
  onNext?: () => void;
}

/**
 * THE walk through a board's tiles, for every dialog that opens one (the event page, My team, Manage,
 * Edit, a team's board, the lab): the board the tile was opened from, else `tiles` by position.
 */
export function useTileWalk(current: number | null, tiles: readonly { id: number; position: number }[], go: (id: number) => void): TileWalk {
  const fallback = useMemo(() => positionOrder(tiles), [tiles]);
  const { prev, next } = useTileNeighbours(current, fallback);
  return {
    onPrev: prev != null ? () => go(prev) : undefined,
    onNext: next != null ? () => go(next) : undefined,
  };
}

/** Is another dialog (an image viewer, a confirm) open over or inside this one? */
function covered(el: HTMLElement): boolean {
  if (!isTopModal(el)) return true;
  for (const d of document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="alertdialog"], dialog[open]')) {
    if (d === el || d.contains(el)) continue;
    // A side drawer stays on the page while closed (tiles/SideDrawer): it covers nothing.
    if (d.closest('[hidden]')) continue;
    if (el.contains(d)) return true;
    if (el.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
  }
  return false;
}

/**
 * ArrowLeft / ArrowRight run `onPrev` / `onNext` while the dialog at `ref` is open and on top. Left
 * alone when focus is in a field or anything else that uses the arrows, with a modifier held, or with
 * another dialog over this one.
 */
export function useTileArrowKeys(ref: RefObject<HTMLElement | null>, onPrev: (() => void) | undefined, onNext: (() => void) | undefined) {
  const latest = useRef({ onPrev, onNext });
  useEffect(() => {
    latest.current = { onPrev, onNext };
  });
  const enabled = !!onPrev || !!onNext;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const step = arrowStep(e);
      if (step === 0) return;
      const el = ref.current;
      if (!el || ownsArrowKeys(e.target) || covered(el)) return;
      const go = step < 0 ? latest.current.onPrev : latest.current.onNext;
      if (!go) return;
      e.preventDefault();
      go();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [enabled, ref]);
}
