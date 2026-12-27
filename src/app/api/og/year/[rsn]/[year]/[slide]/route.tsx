import { apexCharacter } from '@/lib/apexProfiles';
import { isYearKey, monthHasAnything, wrappedIsOpen } from '@/lib/monthlyWrappedRules';
import { YEAR_CARD } from '@/components/wrapped/YearCard';
import { siteCard, slideSquare, yearTitleCard } from '@/lib/ogCard';
import { cachedCard, cardParam, overflowResponse, remoteScene, remoteSprite } from '@/lib/ogKit';
import { outsideYear } from '@/lib/outsideYear';
import { yearWithStory } from '@/lib/yearlyStory';
import { SLIDE_ORDER, type SlideId } from '@/lib/yearlyStoryRules';

export const dynamic = 'force-dynamic';

type Params = { rsn: string; year: string; slide: string };

/**
 * One slide of a year's Wrapped story as a 1080×1080 square (the closing card is 1080×1350, exactly as the slide draws it): what "Save this slide" downloads, and
 * the picture a shared slide link shows. The same words as the slide, drawn from the same data.
 *
 * The stranger's view (apexCharacter with no viewer), like every card: a private character, a year
 * not out yet or a slide this year doesn't have draws the plain Anvil card.
 */
async function load(request: Request, { params }: { params: Promise<Params> }): Promise<Response> {
  const p = await params;
  if (!isYearKey(p.year) || !wrappedIsOpen(p.year)) return siteCard();
  const id = (p.slide.replace(/\.(jpe?g|png)$/i, '') as SlideId);
  if (!SLIDE_ORDER.includes(id)) return siteCard();
  const rsn = cardParam(p.rsn, 12);
  if (!rsn) return siteCard();
  const found = await apexCharacter(rsn, null);
  const outside = found ? null : await outsideYear(rsn, p.year, request.headers);
  // Never kept as this card's picture: the next ask may get the real one.
  if (outside?.kind === 'busy') return overflowResponse();
  if (!found && outside?.kind !== 'year') return siteCard();
  const character = found ?? { rsn: outside!.rsn };
  const { y, story } = found ? await yearWithStory(found.accountId, found.rsn, p.year, found.clan?.name ?? null) : (outside as Extract<typeof outside, { kind: 'year' }>);
  if (!monthHasAnything(y)) return siteCard();
  const s = story.slides.find((x) => x.id === id);
  if (!s) return siteCard();

  if (s.id === 'title' && s.card) {
    const { card } = s;
    const cast = await Promise.all(card.cast.map(async (c, i) => (await remoteSprite(c.src, i ? 330 : 700)) ?? (c.fallback ? await remoteSprite(c.fallback, i ? 330 : 700) : null)));
    return yearTitleCard({
      d: { name: character.rsn, year: p.year, title: card.title, proof: card.proof, stats: card.stats },
      scene: await remoteScene(s.scene, YEAR_CARD.width, YEAR_CARD.height),
      cast,
    });
  }
  const art = s.badge?.art ?? s.art?.src ?? null;
  return slideSquare({
    name: character.rsn,
    year: p.year,
    accent: s.accent,
    kicker: s.kicker,
    big: s.big,
    bigTail: s.bigTail,
    line: s.line,
    sub: s.id === 'activities' ? 'Estimated from kills and XP at usual rates.' : s.sub ?? null,
    scene: await remoteScene(s.scene, 1080, 1080),
    art: art ? ((await remoteSprite(art, 420)) ?? (s.art?.fallback ? await remoteSprite(s.art.fallback, 420) : null)) : null,
  });
}

export function GET(request: Request, ctx: { params: Promise<Params> }) {
  return cachedCard(new URL(request.url).pathname, () => load(request, ctx), { request, scope: 'wrapped-slide' });
}
