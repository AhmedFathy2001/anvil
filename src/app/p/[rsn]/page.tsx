import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { apexCharacter } from '@/lib/apexProfiles';
import { isApexHost } from '@/lib/clanContext';
import { verifyUser } from '@/lib/auth';
import { profileLinkState } from '@/lib/profileLink';
import { configuredOrigin } from '@/lib/request-origin';
import { getAccountProfile } from '@/lib/memberProfile';
import OutsideProfile, { OutsideBusy } from '@/components/character/OutsideProfile';
import { getClientIp } from '@/lib/clientIp';
import { outsideName } from '@/lib/outsideYearRules';
import { publicHiscoresCard, type PublicHiscoresCardResult } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';
import CharacterProfile from '@/components/character/CharacterProfile';
import LiveStreams from '@/components/live/LiveStreams';
import ReportButton from '@/components/ReportButton';
import ClanLink from '@/components/ClanLink';
import WrappedBanner from '@/components/wrapped/WrappedBanner';
import { hasYearData } from '@/lib/yearlyStory';
import { wrappedSeason } from '@/lib/yearlyStoryRules';

export const dynamic = 'force-dynamic';

/**
 * One CHARACTER — an OSRS account, not the human behind it.
 *
 * The distinction is the identity model in the URL bar: /p/drenvox-mdps is a character, /u/<id> is
 * the person who plays it, and the old one-clan-per-database model had no way to tell them apart.
 *
 * THE SAME PROFILE THE CLAN GETS. This was a stub — four rows in a box — because everything worth
 * showing looked clan-shaped: the rich profile hung off a roster seat, and the apex has no seats. It
 * turned out nothing on it actually did. Every number here comes off the ACCOUNT, which is what
 * Jagex tracks, so /p/ and a clan's own member page now render the same component from the same
 * builder; the clan page adds only what a roster knows on top.
 *
 * WHAT IS DELIBERATELY ABSENT is anything a clan owns: standings ("#3 of 47" means nothing without
 * a clan to be third in), competition history, and the persona card. And nothing from Discord — this
 * page is public, and a character's owner is named only when they published the link themselves.
 *
 * A name Anvil doesn't show (never seen, on a roster only, or a platform-banned owner's) gets the same
 * page for all three: what the public hiscores say (OutsideProfile), or a 404 when they say nothing.
 */

/**
 * What this page looks like when somebody pastes the link.
 *
 * It was a title and nothing else, so a character profile dropped into a Discord channel unfurled as
 * a bare filename — which is most of why nobody shared one. A profile whose whole purpose is to be
 * handed to somebody has to survive the handing over: the card carries the numbers the page opens
 * with, so the link says something before anyone clicks it.
 *
 * A private page (visible only to its owner) is marked noindex. It already 404s for everyone else,
 * but a page that exists at a guessable URL should not also be inviting a crawler to remember it.
 */
export async function generateMetadata({ params }: { params: Promise<{ rsn: string }> }): Promise<Metadata> {
  const session = await verifyUser();
  const c = await apexCharacter(decodeURIComponent((await params).rsn), session?.playerId ?? null);
  // Any name makes one of these, so search engines are kept out.
  if (!c) return { title: `${outsideName(decodeURIComponent((await params).rsn)) ?? 'Not found'} — Anvil`, robots: { index: false, follow: false } };

  const profile = await getAccountProfile(c.accountId);
  const bits: string[] = [];
  if (profile && profile.totalLevel > 0) bits.push(`${profile.totalLevel.toLocaleString()} total level`);
  if (c.overallXp != null) bits.push(`${compact(c.overallXp)} XP`);
  if (profile?.combatLevel != null) bits.push(`combat ${profile.combatLevel}`);
  if (c.clan) bits.push(c.clan.name);
  const description = bits.length > 0
    ? `${c.rsn} — ${bits.join(' · ')}. Skills, bosses, collection log and milestones, tracked on Anvil.`
    : `${c.rsn} on Anvil — skills, bosses, collection log and milestones.`;

  const title = `${c.rsn} — Anvil`;
  const origin = configuredOrigin();
  const url = origin ? `${origin}/p/${encodeURIComponent(c.rsn)}` : undefined;
  // Drawn as a stranger sees it.
  const image = `/api/og/player/${encodeURIComponent(c.rsn)}`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'profile',
      ...(url ? { url } : {}),
      siteName: 'Anvil',
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}

/** Somebody not on Anvil, off the hiscores, within one visitor's fair share of lookups. */
async function outsideCard(name: string): Promise<PublicHiscoresCardResult> {
  const ip = getClientIp({ headers: await headers() });
  if (!(await rateLimitByKey('outside-profile', ip, { limit: 30, windowMs: 60_000 })).ok) return { kind: 'busy', retryAfterSec: 60 };
  return publicHiscoresCard(name);
}

export default async function CharacterPage({
  params,
  searchParams,
}: {
  params: Promise<{ rsn: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Deep links: ?tab=, ?stat=, ?page= (a log page) and ?progress= (quests / diaries / combat).
  const sp = await searchParams;
  const link = profileLinkState(sp);
  const progressTab = typeof sp.progress === 'string' ? sp.progress : undefined;
  if (!isApexHost((await headers()).get('host'))) notFound();

  const session = await verifyUser();
  const character = await apexCharacter(decodeURIComponent((await params).rsn), session?.playerId ?? null);
  if (!character) {
    const name = outsideName(decodeURIComponent((await params).rsn));
    const found = name ? await outsideCard(name) : null;
    if (!name || !found || found.kind === 'unranked') notFound();
    return found.kind === 'card' ? <OutsideProfile card={found.card} season={wrappedSeason()} /> : <OutsideBusy rsn={name} />;
  }

  const profile = await getAccountProfile(character.accountId);
  if (!profile) notFound();

  // While a year's Wrapped is out (December and January): a banner for the owner, a ribbon for anyone else.
  const season = wrappedSeason();
  const wrappedYear = season && (await hasYearData(character.accountId, season).catch(() => false)) ? season : null;
  const wrappedHref = wrappedYear ? `/p/${encodeURIComponent(character.rsn)}/wrapped/${wrappedYear}` : null;

  // The one character profile (components/character) in its public context: no clan placings,
  // persona, competition history or moments — those are a clan's, and this page has no clan behind it.
  return (
    <div className="mx-auto w-full max-w-5xl">
      {wrappedHref && wrappedYear && character.viewerOwns && <WrappedBanner year={wrappedYear} href={wrappedHref} className="mx-4 mb-3 sm:mx-0" />}
      {wrappedHref && wrappedYear && !character.viewerOwns && (
        <ClanLink
          href={wrappedHref}
          className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-gold/40 bg-gold/[0.06] px-3 py-2 text-sm hover:border-gold sm:mx-0"
        >
          <span className="display font-bold text-gold">{wrappedYear}</span>
          <span>{character.rsn}&rsquo;s Wrapped is out</span>
          <span className="ml-auto text-gold">See their year</span>
        </ClanLink>
      )}
      <div className="mb-3 px-4 sm:px-0">
        <LiveStreams where={{ accountIds: [character.accountId] }} place={{ clanId: null, insider: false }} />
      </div>
      <CharacterProfile context={{ kind: 'public', character, profile }} viewer={session} link={link} progressTab={progressTab} />
      {/* To Anvil staff, never the player (lib/platformReports). Signed in, and not your own. */}
      {session?.userId && !character.viewerOwns && (
        <div className="mt-6 flex justify-end">
          <ReportButton type="character" id={character.accountId} label="Report this profile" />
        </div>
      )}
    </div>
  );
}

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}
