import { decodeBoard } from '@/lib/boardGen/code';
import { boardLinkCard, boardPicture } from '@/lib/boardGen/picture';
import { publicPool } from '@/lib/boardGen/publicPool';
import { siteCard } from '@/lib/ogCard';
import { cachedCard, cardParam } from '@/lib/ogKit';

export const dynamic = 'force-dynamic';

/** /api/og/bingo-board/<code>/card (a shared link's preview) and /picture (the board to save). */
export async function GET(request: Request, { params }: { params: Promise<{ code: string; kind: string }> }) {
  const { code, kind } = await params;
  const board = decodeBoard(cardParam(code, 640), publicPool());
  if (!board || (kind !== 'card' && kind !== 'picture')) return siteCard();
  return cachedCard(new URL(request.url).pathname, () => (kind === 'card' ? boardLinkCard(board) : boardPicture(board)), { request, scope: 'bingo-board', limit: 20 });
}
