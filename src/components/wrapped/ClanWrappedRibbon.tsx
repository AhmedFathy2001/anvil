/* eslint-disable @next/next/no-img-element */

import ClanLink from '@/components/ClanLink';
import { wikiImageUrl } from '@/lib/assetUrls';
import { CLAN_OPENING_SCENE } from '@/lib/clanYearRules';

/**
 * "Our 2026 is out": on the clan home while a year's Wrapped is out (December and January,
 * lib/yearlyStoryRules wrappedSeason), for members and visitors alike. Visitors get the recruiting
 * page, members the same story with their own slide in it.
 */
export default function ClanWrappedRibbon({ year, href, clanName, className = '' }: { year: string; href: string; clanName: string; className?: string }) {
  return (
    <ClanLink
      href={href}
      className={`group relative flex items-center gap-3 overflow-hidden rounded-xl border border-gold/50 bg-card-bg py-3 pl-4 pr-3 transition-colors hover:border-gold ${className}`}
    >
      <img src={wikiImageUrl(CLAN_OPENING_SCENE)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-20" />
      <div className="absolute inset-0 bg-gradient-to-r from-card-bg via-card-bg/80 to-transparent" />
      <span className="display relative text-2xl font-bold text-gold">{year}</span>
      <span className="relative text-sm">
        <span className="block font-semibold">{clanName}’s {year} Wrapped is out</span>
        <span className="block text-text-muted">The clan’s year as a story. Anyone can play it.</span>
      </span>
      <span className="relative ml-auto shrink-0 rounded-lg bg-gold px-3.5 py-1.5 text-sm font-semibold text-brown-dark group-hover:bg-gold-light">Play it</span>
    </ClanLink>
  );
}
