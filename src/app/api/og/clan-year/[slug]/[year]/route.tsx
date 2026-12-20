import { siteCard, yearCard } from '@/lib/ogCard';
import { cachedCard, remoteScene, remoteSprite } from '@/lib/ogKit';
import { clanCardStats } from '@/lib/clanYearRules';
import { itemIconUrl } from '@/lib/tileIcons';
import { oneIn } from '@/lib/yearlyStoryRules';

import { publicClanStory } from './shared';

export const dynamic = 'force-dynamic';

type Params = { slug: string; year: string };

/**
 * The link card for a clan's year (/c/<slug>/wrapped/<year>): the player year card (lib/ogCard
 * yearCard) with the clan in it, on its banner or Mount Karuulm, its rarest drop and four figures.
 */
async function load({ params }: { params: Promise<Params> }): Promise<Response> {
  const p = await params;
  const story = await publicClanStory(p.slug, p.year);
  if (!story) return siteCard();
  const { clan, input, slides } = story;
  const close = slides.at(-1)!;
  const rare = input.loot.rare[0];
  return yearCard({
    name: clan.name,
    year: p.year,
    title: { name: `Our ${p.year}`, color: '#e0aa1e' },
    scene: await remoteScene(close.scene, 1200, 630),
    render: null,
    drop: rare && rare.itemId != null && rare.denominator ? { sprite: await remoteSprite(itemIconUrl(rare.itemId), 56), name: rare.itemName, detail: oneIn(rare.denominator) } : null,
    stats: clanCardStats(input),
  });
}

export function GET(request: Request, ctx: { params: Promise<Params> }) {
  return cachedCard(new URL(request.url).pathname, () => load(ctx), { request, scope: 'clan-wrapped' });
}
