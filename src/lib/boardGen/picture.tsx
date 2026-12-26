// A generated bingo board as a picture: the card a shared link unfurls to, and the whole board to save.

import { backdrop, C, DISPLAY, Frame, Mark, OG_HEIGHT, remoteSprite, renderCard } from '@/lib/ogKit';
import { encodeBoard, type SharedBoard } from './code';
import { pointsOf, titleOf } from './deal';
import { drawnGrid, KINDS } from './kinds';

const sprites = (board: SharedBoard, box: number) => Promise.all(board.slots.map((s) => (s.kind === 'dealt' ? remoteSprite(s.tile.task.icon, box) : null)));

/** 1200x630: the board's icons beside what it is. */
export async function boardLinkCard(board: SharedBoard): Promise<Response> {
  const { rows, cols } = drawnGrid(board);
  const gap = 8;
  const cell = Math.floor((OG_HEIGHT - 120 - gap * (Math.max(rows, cols) - 1)) / Math.max(rows, cols));
  const box = Math.round(cell * 0.66);
  const icons = await sprites(board, box);
  const tiles = board.slots.filter((s) => s.kind === 'dealt').length;
  return renderCard(['bingo-board', encodeBoard(board), icons.map(Boolean)], async () => (
    <Frame backdrop={await backdrop({ glow: '25% 50%', seed: 5, sparkCount: 10 })}>
      <div style={{ display: 'flex', position: 'absolute', left: 60, top: 60, width: cols * cell + (cols - 1) * gap, flexWrap: 'wrap', gap }}>
        {icons.map((src, i) => (
          <div key={i} style={{ display: 'flex', width: cell, height: cell, alignItems: 'center', justifyContent: 'center', background: C.cell, border: `2px solid ${C.border}`, borderRadius: 8 }}>
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
            {src ? <img src={src} width={box} height={box} /> : null}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', position: 'absolute', left: 640, top: 150, width: 500 }}>
        <div style={{ display: 'flex', fontFamily: DISPLAY, fontWeight: 700, fontSize: 68, lineHeight: 1.05 }}>{board.kind === 'classic' ? 'OSRS bingo board' : `OSRS ${KINDS[board.kind].name}`}</div>
        <div style={{ display: 'flex', fontSize: 32, marginTop: 22, lineHeight: 1.35, color: C.muted }}>{`${board.grid ? `${cols}x${rows}, ` : ''}${tiles} tiles. Open it to change it, or play it with your clan.`}</div>
      </div>
    </Frame>
  ));
}

/** The whole board with its titles, to post anywhere. One small line says where it was made. */
export async function boardPicture(board: SharedBoard): Promise<Response> {
  const { rows, cols } = drawnGrid(board);
  // A list has a line more in each square: its points, or its place in the race.
  const [gap, pad, cellW, cellH, foot] = [10, 32, 200, board.kind === 'classic' ? 190 : 218, 56];
  const icons = await sprites(board, 72);
  const width = pad * 2 + cols * cellW + (cols - 1) * gap;
  const height = pad * 2 + rows * cellH + (rows - 1) * gap + foot;
  return renderCard(['bingo-picture-3', encodeBoard(board), icons.map(Boolean)], () => (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: C.bg, padding: pad, color: C.text }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap }}>
        {board.slots.map((s, i) => (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: cellW, height: cellH, padding: 10, background: C.cell, border: `2px solid ${C.border}`, borderRadius: 10 }}>
            <div style={{ display: 'flex', width: 72, height: 72, marginBottom: 10 }}>
              {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
              {icons[i] ? <img src={icons[i]} width={72} height={72} /> : null}
            </div>
            <div style={{ display: 'flex', flexShrink: 0, justifyContent: 'center', textAlign: 'center', fontSize: s.kind === 'dealt' && titleOf(s.tile).length > 34 ? 17 : 21, lineHeight: 1.2, maxHeight: 82, overflow: 'hidden' }}>{s.kind === 'dealt' ? titleOf(s.tile) : ''}</div>
            {s.kind === 'dealt' && board.kind !== 'classic' ? <div style={{ display: 'flex', marginTop: 6, fontSize: 18, color: C.muted }}>{KINDS[board.kind].points ? `${pointsOf(s.tile)} points` : `Tile ${i + 1}`}</div> : null}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', height: foot, gap: 10, fontSize: 20, color: C.muted }}>
        <Mark size={28} />
        anvilosrs.com/osrs-bingo-generator
      </div>
    </div>
  ), { size: { width, height } });
}
