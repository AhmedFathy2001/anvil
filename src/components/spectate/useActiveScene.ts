'use client';

import { useEffect, useState } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';

/**
 * The scene a player page is showing now, read from its getter a few times a second: a live stream or a
 * session swaps scenes (a teleport, the next stretch) without telling anyone, and the picture and the
 * portrait camera hook onto whichever is on screen.
 */
export function useActiveScene(get: () => ViewerScene | null, everyMs = 400): ViewerScene | null {
  const [scene, setScene] = useState<ViewerScene | null>(null);
  useEffect(() => {
    const check = () => {
      const s = get();
      setScene((cur) => (cur === s ? cur : s));
    };
    check();
    const t = setInterval(check, everyMs);
    return () => clearInterval(t);
  }, [get, everyMs]);
  return scene;
}
