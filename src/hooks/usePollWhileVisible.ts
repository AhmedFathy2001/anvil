import { useEffect } from 'react';

/** Re-run `load` every `ms` while `on`, paused while the tab is hidden and caught up when it returns. */
export function usePollWhileVisible(load: () => Promise<void> | void, on: boolean, ms: number): void {
  useEffect(() => {
    if (!on) return;
    let id: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (id == null) id = setInterval(() => void load(), ms);
    };
    const stop = () => {
      if (id != null) clearInterval(id);
      id = null;
    };
    const onVis = () => {
      if (document.hidden) stop();
      else {
        void load();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load, on, ms]);
}
