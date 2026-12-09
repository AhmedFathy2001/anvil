import { siteCard } from '@/lib/ogCard';
import { cachedCard, cardId } from '@/lib/ogKit';
import { replayCard } from '@/lib/replayCard';
import { publicReplayCard } from '@/lib/replayStudio';

export const dynamic = 'force-dynamic';

/**
 * The card for /replay/<id>. Asked as NOBODY: a replay only gets its own card when anyone may watch
 * it (a posted clip in a clan open to all, lib/clipFeed publicClipFor with no viewer); anything else,
 * and anything missing, is the site's card, so a private clip's name never leaves the site.
 */
async function load(id: number | null): Promise<Response> {
  if (id == null) return siteCard();
  const card = await publicReplayCard(id).catch(() => null);
  return card ? replayCard(card) : siteCard();
}

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return cachedCard(new URL(request.url).pathname, async () => load(cardId((await params).id)), { request, scope: 'replay' });
}
