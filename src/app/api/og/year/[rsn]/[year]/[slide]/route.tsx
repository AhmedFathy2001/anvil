import { apexCharacter } from '@/lib/apexProfiles';
import { isYearKey, monthHasAnything, wrappedIsOpen } from '@/lib/monthlyWrappedRules';
import { siteCard, slideSquare } from '@/lib/ogCard';
import { cachedCard, cardParam, remoteScene, remoteSprite } from '@/lib/ogKit';
import { yearWithStory } from '@/lib/yearlyStory';
import { SLIDE_ORDER, type SlideId } from '@/lib/yearlyStoryRules';

export const dynamic = 'force-dynamic';

type Params = { rsn: string; year: string; slide: string };

/**
 * One slide of a year's Wrapped story as a 1080×1080 square: what "Save this slide" downloads, and
 * the picture a shared slide link shows. The same words as the slide, drawn from the same data.
 *
 * The stranger's view (apexCharacter with no viewer), like every card: a private character, a year
 * not out yet or a slide this year doesn't have draws the plain Anvil card.
 */
async function load(_request: Request, { params }: { params: Promise<Params> }): Promise<Response> {
  const p = await params;
  if (!isYearKey(p.year) || !wrappedIsOpen(p.year)) return siteCard();
  const id = (p.slide.replace(/\.(jpe?g|png)$/i, '') as SlideId);
  if (!SLIDE_ORDER.includes(id)) return siteCard();
  const rsn = cardParam(p.rsn, 12);
  if (!rsn) return siteCard();
  const character = await apexCharacter(rsn, null);
  if (!character) return siteCard();

  const { y, story } = await yearWithStory(character.accountId, character.rsn, p.year, character.clan?.name ?? null);
  if (!monthHasAnything(y)) return siteCard();
  const s = story.slides.find((x) => x.id === id);
  if (!s) return siteCard();

  const isTitle = s.id === 'title';
  const art = s.badge?.art ?? s.art?.src ?? null;
  return slideSquare({
    name: character.rsn,
    year: p.year,
    accent: s.accent,
    bigColor: isTitle ? s.card!.title.color : null,
    kicker: s.kicker,
    big: s.big,
    bigTail: s.bigTail,
    line: isTitle ? s.card!.stats.map((st) => `${st.value} ${st.label}`).join(', ') : s.line,
    sub: isTitle ? s.card!.title.rule : s.id === 'activities' ? 'Estimated from kills and XP at usual rates.' : s.sub ?? null,
    scene: await remoteScene(s.scene, 1080, 1080),
    art: art ? ((await remoteSprite(art, 420)) ?? (s.art?.fallback ? await remoteSprite(s.art.fallback, 420) : null)) : null,
  });
}

export function GET(request: Request, ctx: { params: Promise<Params> }) {
  return cachedCard(new URL(request.url).pathname, () => load(request, ctx), { request, scope: 'wrapped-slide' });
}
