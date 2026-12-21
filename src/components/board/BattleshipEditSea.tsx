'use client';

// The battleship sea in Edit tiles: the same squares the members' board draws (lib/gameModes/
// battleshipDb battleshipSquares: board tiles in position order, the largest square that fits), on
// the sea, with no fleets or shots. Tapping a square opens its tile to write it.

import { Charted, SEA_CSS, SeaTile, type Square } from '@/components/board/BattleshipSea';
import { cellName, gridSide } from '@/lib/gameModes/battleship';
import type { Tile } from '@/lib/types';
import { deriveTileIcon } from '@/lib/tileIcons';

export default function BattleshipEditSea({ tiles, onOpen, staffOnlyTileIds }: { tiles: Tile[]; onOpen: (tileId: number) => void; staffOnlyTileIds?: Set<number> | null }) {
  const board = tiles.filter((t) => t.parentTileId == null && !t.mission).sort((a, b) => a.position - b.position || a.id - b.id);
  const n = gridSide(board.length);
  if (n === 0) {
    return <p className="text-sm text-text-muted">The sea needs a square grid: at least 4 tiles. Add tiles to draw it.</p>;
  }
  const squares: Square[] = board.slice(0, n * n).map((t, cell) => ({
    cell,
    name: cellName(cell, n),
    tileId: t.id,
    label: t.label,
    icon: deriveTileIcon(t),
    points: t.points ?? null,
  }));
  const left = board.length - squares.length;
  return (
    <div className="space-y-2">
      <style>{SEA_CSS}</style>
      <div className="bs-sea rounded-xl border border-[#5a4526] p-2 shadow-[inset_0_0_60px_rgba(0,0,0,.45),0_0_0_3px_#231c15]">
        <Charted n={n} gapClass="gap-1.5 sm:gap-2.5">
          <div className="grid gap-1.5 sm:gap-2.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {squares.map((sq) => (
              <SeaTile
                key={sq.cell}
                sq={sq}
                n={n}
                look={null}
                done={false}
                teamColor={null}
                teamName=""
                onClick={() => onOpen(sq.tileId)}
                tint={staffOnlyTileIds?.has(sq.tileId) ? 'rgba(20,16,16,.45)' : undefined}
                label={`${sq.name}, ${sq.label}${staffOnlyTileIds?.has(sq.tileId) ? ', hidden from members for now' : ''}`}
              />
            ))}
          </div>
        </Charted>
      </div>
      {left > 0 && (
        <p className="text-xs text-text-muted">
          {left === 1 ? 'One tile is' : `${left} tiles are`} past the {n} by {n} sea and won’t be on the board. Remove {left === 1 ? 'it' : 'them'}, or add enough for the next size.
        </p>
      )}
    </div>
  );
}
