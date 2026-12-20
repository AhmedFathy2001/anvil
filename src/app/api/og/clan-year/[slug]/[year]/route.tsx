import { siteCard, yearCard } from '@/lib/ogCard';
import { cachedCard, remoteScene, remoteSprite } from '@/lib/ogKit';
import { clanCardStats } from '@/lib/clanYearRules';
import { ourImageAsDataUrl } from '@/lib/crestImage';
import { itemIconUrl } from '@/lib/tileIcons';
import { oneIn } from '@/lib/yearlyStoryRules';

import { publicClanStory } from './shared';

export const dynamic = 'force-dynamic';

type Params = { slug: string; year: string };

/**
 * The link card for a clan's year (/c/<slug>/wrapped/<year>): the player year card (lib/ogCard
 * yearCard) with the clan in it, on its banner or Mount Karuulm, its logo, its rarest drop and four figures.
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
    // On the clan's banner, cropped where the clan chose; its logo where a player's boss would go.
    // (Our own upload, so fetched as one, not through the game-art allowlist that remoteScene keeps.)
    scene: close.scene === clan.bannerUrl ? await ourImageAsDataUrl(clan.bannerUrl, { width: 1200, height: 630 }, 'jpeg', clan.bannerPosition) : await remoteScene(close.scene, 1200, 630),
    render: null,
    clanFace: { name: clan.name, logo: await ourImageAsDataUrl(clan.logoUrl, { width: 300, height: 300 }, 'png') },
    drop: rare && rare.itemId != null && rare.denominator ? { sprite: await remoteSprite(itemIconUrl(rare.itemId), 56), name: rare.itemName, detail: oneIn(rare.denominator) } : null,
    stats: clanCardStats(input),
  });
}

export function GET(request: Request, ctx: { params: Promise<Params> }) {
  return cachedCard(new URL(request.url).pathname, () => load(ctx), { request, scope: 'clan-wrapped' });
}
