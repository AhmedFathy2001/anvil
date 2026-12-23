import type { TileWalk } from '@/hooks/useTileNav';

/** Previous / next tile, in the head of every tile dialog and of the tile editor (hooks/useTileNav useTileWalk). */
export default function TileWalkButtons({ walk }: { walk: TileWalk }) {
  const cls =
    'text-text-muted hover:text-foreground text-xl leading-none p-2 max-sm:min-w-11 max-sm:min-h-11 disabled:opacity-30 disabled:hover:text-text-muted';
  return (
    <>
      <button type="button" onClick={walk.onPrev} disabled={!walk.onPrev} aria-label="Previous tile" title="Previous tile (Left arrow)" className={cls}>
        &lsaquo;
      </button>
      <button type="button" onClick={walk.onNext} disabled={!walk.onNext} aria-label="Next tile" title="Next tile (Right arrow)" className={cls}>
        &rsaquo;
      </button>
    </>
  );
}
