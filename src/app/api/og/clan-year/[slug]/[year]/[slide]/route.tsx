import { siteCard, slideSquare } from '@/lib/ogCard';
import { ourImageAsDataUrl } from '@/lib/crestImage';
import { cachedCard, remoteScene } from '@/lib/ogKit';
import { PUBLIC_CLAN_SLIDES, type ClanSlideId } from '@/lib/clanYearRules';

import { publicClanStory } from '../shared';

export const dynamic = 'force-dynamic';

type Params = { slug: string; year: string; slide: string };

/**
 * One slide of a clan's year as a 1080×1080 square: what "Save this slide" downloads and what a
 * shared slide link shows. The same words as the slide. The member's own slide is never drawn.
 */
async function load({ params }: { params: Promise<Params> }): Promise<Response> {
  const p = await params;
  const id = p.slide.replace(/\.(jpe?g|png)$/i, '') as ClanSlideId;
  if (!PUBLIC_CLAN_SLIDES.includes(id)) return siteCard();
  const story = await publicClanStory(p.slug, p.year);
  if (!story) return siteCard();
  const s = story.slides.find((x) => x.id === id);
  if (!s) return siteCard();
  const isClose = s.id === 'close';
  return slideSquare({
    name: story.clan.name,
    year: p.year,
    label: `Clan Wrapped ${p.year}`,
    accent: s.accent,
    kicker: isClose ? `See you in ${Number(p.year) + 1}` : s.kicker,
    big: s.big,
    line: isClose ? (s.stats ?? []).slice(3).map((st) => `${st.value} ${st.label}`).join(', ') : s.line,
    sub: s.foot && s.id !== 'opening' ? s.foot : null,
    rows: s.rows.map((r) => ({ a: r.label, b: r.detail, v: r.value, gold: r.gold })),
    // The clan's own banner is our upload, fetched as one (remoteScene only takes game art), cropped where the clan chose.
    scene:
      s.scene === story.clan.bannerUrl
        ? await ourImageAsDataUrl(story.clan.bannerUrl, { width: 1080, height: 1080 }, 'jpeg', story.clan.bannerPosition)
        : await remoteScene(s.scene, 1080, 1080),
    art: null,
    clanFace: { name: story.clan.name, logo: await ourImageAsDataUrl(story.clan.logoUrl, { width: 300, height: 300 }, 'png') },
  });
}

export function GET(request: Request, ctx: { params: Promise<Params> }) {
  return cachedCard(new URL(request.url).pathname, () => load(ctx), { request, scope: 'clan-wrapped-slide' });
}
