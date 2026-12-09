'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { parseTileParam, tileUrlStep } from '@/lib/urlTile';

/**
 * The open tile, read from and written to `?tile=ID`. The address is the single source of truth:
 * a click pushes one history entry, Back closes, a deep link opens, and closing a deep-linked
 * tile just clears the parameter.
 *
 * The history calls pass `null` as the state ON PURPOSE. Next patches pushState/replaceState and
 * only tells `useSearchParams` about the new address when the state is NOT its own (`__NA`).
 * Passing `window.history.state` back in looks tidy but makes Next skip the update, so the
 * address changes and nothing re-renders (the dialog never opened, and never closed). Next
 * copies its own state onto the entry itself.
 */
export function useUrlTile(isKnownTile: (id: number) => boolean): [number | null, (id: number | null) => void] {
  const searchParams = useSearchParams();
  // The tile as this page last set or read it. Next's sync above is not enough on its own: a live
  // router.refresh() in flight when the tile is clicked commits with the address it started from,
  // so Next never shows the new ?tile= (the address has it, the dialog stays shut until a reload).
  // So a click sets this straight away, and Back/Forward and Next's own updates re-read the address.
  const [opened, setOpened] = useState<number | null>(() => parseTileParam(searchParams.get('tile')));
  useEffect(() => {
    const read = () => setOpened(parseTileParam(new URL(window.location.href).searchParams.get('tile')));
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [searchParams]);
  const selected = opened != null && isKnownTile(opened) ? opened : null;
  // Did WE push the history entry for the open tile? Then closing steps back over it.
  const pushed = useRef(false);
  const setSelected = useCallback((id: number | null) => {
    const step = tileUrlStep(window.location.href, id, pushed.current);
    setOpened(id);
    if (step.kind === 'back') {
      pushed.current = false;
      window.history.back();
    } else if (step.kind === 'push') {
      pushed.current = true;
      window.history.pushState(null, '', step.url);
    } else {
      window.history.replaceState(null, '', step.url);
    }
  }, []);
  return [selected, setSelected];
}

/**
 * Open a tile's dialog from outside the board that owns it (a game mode's own board drawn above the
 * scoreboard): the address takes ?tile=<id> and the scoreboard's useUrlTile reads it, as on Back/Forward.
 */
export function openBoardTile(id: number): void {
  const url = new URL(window.location.href);
  url.searchParams.set('tile', String(id));
  window.history.pushState(null, '', url.toString());
  window.dispatchEvent(new PopStateEvent('popstate'));
}
