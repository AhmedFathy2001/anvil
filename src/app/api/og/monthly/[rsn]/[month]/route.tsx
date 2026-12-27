import { apexCharacter } from '@/lib/apexProfiles';
import { ourImageAsDataUrl } from '@/lib/crestImage';
import { getMonthlyWrapped } from '@/lib/monthlyWrapped';
import { yearWithStory } from '@/lib/yearlyStory';
import {
  isMonthKey,
  isYearKey,
  monthHasAnything,
  wrappedIsOpen,
  monthlyCardLine,
  monthlyCardStats,
  monthlyFeature,
  monthlyHighlights,
  monthlyStory,
} from '@/lib/monthlyWrappedRules';
import { siteCard, wrappedCard, yearCard } from '@/lib/ogCard';
import { cachedCard, cardParam, overflowResponse, remoteScene, remoteSprite } from '@/lib/ogKit';
import { outsideYear } from '@/lib/outsideYear';

export const dynamic = 'force-dynamic';

type Params = { rsn: string; month: string };

/**
 * A character's month as a picture — what /p/<rsn>/wrapped/<month> unfurls into.
 *
 * Always the stranger's view (apexCharacter with no viewer): an unknown or banned character draws
 * the plain Anvil card, the same as its profile card.
 */
async function load(request: Request, { params }: { params: Promise<Params> }): Promise<Response> {
  const p = await params;
  const month = p.month;
  // Nothing until the period is over (a year: 1 December). The owner's preview is a page, not a card.
  if (!(isMonthKey(month) || isYearKey(month)) || !wrappedIsOpen(month)) return siteCard();
  const rsn = cardParam(p.rsn, 12);
  if (!rsn) return siteCard();
  const character = await apexCharacter(rsn, null);

  if (isYearKey(month)) {
    // A year draws its own card: the player on the place their top boss lives, with their title.
    const outside = character ? null : await outsideYear(rsn, month, request.headers);
    // Never kept as this card's picture: the next ask may get the real one.
    if (outside?.kind === 'busy') return overflowResponse();
    if (!character && outside?.kind !== 'year') return siteCard();
    const { y, story } = character ? await yearWithStory(character.accountId, character.rsn, month, character.clan?.name ?? null) : (outside as Extract<typeof outside, { kind: 'year' }>);
    if (!monthHasAnything(y)) return siteCard();
    const title = story.slides.at(-1)!;
    const card = title.card!;
    return yearCard({
      name: story.input.rsn,
      year: month,
      title: { name: card.title.name, color: card.title.color },
      scene: await remoteScene(title.scene, 1200, 630),
      render: title.art ? await remoteSprite(title.art.src, 560) : null,
      drop: card.drop ? { sprite: await remoteSprite(card.drop.icon, 56), name: card.drop.name, detail: card.drop.detail } : null,
      stats: card.stats,
    });
  }

  if (!character) return siteCard();
  const w = await getMonthlyWrapped(character.accountId, character.rsn, month);
  if (!monthHasAnything(w)) return siteCard();

  const feature = monthlyFeature(w);
  return wrappedCard({
    name: character.rsn,
    eventName: w.monthLabel,
    clanName: character.clan?.name ?? null,
    clanLogo: character.clan ? await ourImageAsDataUrl(character.clan.logoUrl, { width: 300, height: 300 }, 'png') : null,
    accent: null,
    line: monthlyCardLine(w) || null,
    stats: monthlyCardStats(w),
    feature: feature && { ...feature, sprite: await remoteSprite(feature.image, 150) },
    awards: monthlyHighlights(w),
    luck: monthlyStory(w),
  });
}

export function GET(request: Request, ctx: { params: Promise<Params> }) {
  return cachedCard(new URL(request.url).pathname, () => load(request, ctx), { request, scope: 'monthly' });
}
