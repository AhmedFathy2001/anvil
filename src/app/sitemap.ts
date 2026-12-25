import type { MetadataRoute } from 'next';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clans, events as eventsTable, settings, weeklyCompetitions } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/app/guide/_i18n';
import { allGuideHrefs } from '@/app/guide/_i18n/meta';
import { BINGO_GENERATOR, FEATURE_PAGES } from '@/lib/answers';
import { listedClanWhere, showcaseJoinOn } from '@/lib/clanListing';
import { absoluteUrl, clanCanonicalPath } from '@/lib/seo';
import { creatorHidesPublicPath, isCreatorSpace } from '@/lib/creatorSpaces';
import { isRecordingSitePath, recordingOn } from '@/lib/recordingSwitch';

// Built on request, never at build time: this reads the database, and the Docker image is built
// without one. A prerendered sitemap would fail the build, and a stale one would list clans that
// have since gone private.
export const dynamic = 'force-dynamic';

/** Clan pages beyond the home worth pointing a crawler at. Everything else is gated or personal. */
const CLAN_SUBPAGES = ['/events', '/members'];

/** Most-recent events per clan. A four-year-old clan has hundreds and the old ones earn nothing. */
const EVENTS_PER_CLAN = 40;

/** Same rule for weeks, and a higher cap because a clan runs far more of them than boards. */
const WEEKLIES_PER_CLAN = 60;

/**
 * The map of everything a stranger may read.
 *
 * TWO GATES ON A CLAN, and they are different questions. `visibility = 'public'` is "anyone may read
 * this clan", which is what makes indexing it legitimate at all. `public_showcase` is "list me" —
 * default on, an explicit 'off' opts out — and a clan that asked not to be listed on the operator's
 * own directory has clearly not agreed to be handed to Google either. Requiring both is the reading
 * that cannot embarrass anybody.
 *
 * Events are included at `clan` visibility as well as `public`, because 'clan' means "this clan's
 * event", not "members only" — on a public clan a stranger following the link already sees the
 * board. `invited` is the one that is genuinely not for strangers.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();

  const statics: MetadataRoute.Sitemap = [
    { url: absoluteUrl('/'), lastModified: now, changeFrequency: 'daily', priority: 1 },
    { url: absoluteUrl('/clans'), lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    // The public events directory (lib/eventsDirectory) — changes by the hour.
    { url: absoluteUrl('/events'), lastModified: now, changeFrequency: 'hourly', priority: 0.9 },
    { url: absoluteUrl('/leaderboard'), lastModified: now, changeFrequency: 'daily', priority: 0.7 },
    { url: absoluteUrl('/about'), changeFrequency: 'monthly', priority: 0.5 },
    { url: absoluteUrl('/pricing'), changeFrequency: 'monthly', priority: 0.6 },
    { url: absoluteUrl('/features'), changeFrequency: 'monthly', priority: 0.7 },
    { url: absoluteUrl(BINGO_GENERATOR.path), changeFrequency: 'weekly', priority: 0.9 },
    { url: absoluteUrl('/whats-new'), changeFrequency: 'weekly', priority: 0.5 },
    // One page per search worth answering (lib/answers). Ranked just under the home.
    ...FEATURE_PAGES.map((p) => ({
      url: absoluteUrl(`/features/${p.slug}`),
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
    { url: absoluteUrl('/legal/terms'), changeFrequency: 'yearly', priority: 0.2 },
    { url: absoluteUrl('/legal/privacy'), changeFrequency: 'yearly', priority: 0.2 },
    { url: absoluteUrl('/legal/refunds'), changeFrequency: 'yearly', priority: 0.2 },
  ];

  // Twelve guides in sixteen languages. They were written and then left unreachable by search:
  // no sitemap listed them and nothing declared them translations of each other.
  // The recording module off (the switch alone: a crawler is nobody): its pages and guides are left out.
  const recording = await recordingOn(null);
  const guides: MetadataRoute.Sitemap = allGuideHrefs()
    .filter(({ href }) => recording || !isRecordingSitePath(href))
    .map(({ href, locale }) => ({
      url: absoluteUrl(href),
      changeFrequency: 'monthly' as const,
      // English is the one that ranks; the translations are for readers who arrive already knowing
      // what they want.
      priority: locale === DEFAULT_LOCALE ? 0.6 : 0.4,
    }));

  // clan-scope: global -- the sitemap IS the list of every publicly readable clan.
  const listed = await db
    .select({ id: clans.id, slug: clans.slug, kind: clans.kind })
    .from(clans)
    .leftJoin(settings, showcaseJoinOn())
    .where(listedClanWhere())
    .orderBy(clans.slug);

  const clanUrls: MetadataRoute.Sitemap = listed.flatMap((c) => [
    { url: absoluteUrl(clanCanonicalPath(c)), lastModified: now, changeFrequency: 'daily' as const, priority: 0.8 },
    // A creator space has no roster page (lib/creatorSpaces CREATOR_HIDDEN_PUBLIC_PATHS).
    ...CLAN_SUBPAGES.filter((p) => !(isCreatorSpace(c) && creatorHidesPublicPath(p))).map((p) => ({
      url: absoluteUrl(clanCanonicalPath(c, p)),
      lastModified: now,
      changeFrequency: 'daily' as const,
      priority: 0.6,
    })),
  ]);

  const slugById = new Map(listed.map((c) => [c.id, { slug: c.slug, kind: c.kind }]));
  const eventUrls: MetadataRoute.Sitemap = [];

  if (slugById.size > 0) {
    // clan-scope: global -- scoped to the listed clans resolved directly above, by id.
    const rows = await db
      .select({
        id: eventsTable.id,
        clanId: eventsTable.clanId,
        endDate: eventsTable.endDate,
        createdAt: eventsTable.createdAt,
        rank: sql<number>`row_number() over (partition by ${eventsTable.clanId} order by coalesce(${eventsTable.startDate}, ${eventsTable.createdAt}) desc)`,
      })
      .from(eventsTable)
      .where(
        and(
          inArray(eventsTable.clanId, [...slugById.keys()]),
          inArray(eventsTable.visibility, ['public', 'clan']),
        ),
      )
      .orderBy(desc(eventsTable.createdAt));

    for (const row of rows) {
      if (Number(row.rank) > EVENTS_PER_CLAN) continue;
      const tenant = slugById.get(row.clanId);
      if (!tenant) continue;
      // `endDate` and `createdAt` are stored two ways in these columns (see lib/dbTime); an
      // unparseable one is left off rather than sent as Invalid Date, which serialises to null and
      // makes the whole entry unusable.
      const stamp = new Date((row.endDate ?? row.createdAt ?? '').replace(' ', 'T'));
      eventUrls.push({
        url: absoluteUrl(clanCanonicalPath(tenant, `/events/${row.id}`)),
        ...(Number.isNaN(stamp.getTime()) ? {} : { lastModified: stamp }),
        changeFrequency: 'daily',
        priority: 0.7,
      });
    }

    // Skill and Boss of the Week. A clan that runs one a week accumulates these faster than boards,
    // and they were listed nowhere — each one is a page with a title, a leaderboard and a winner.
    // clan-scope: global -- scoped to the listed clans resolved above, by id.
    const weeks = await db
      .select({
        id: weeklyCompetitions.id,
        clanId: weeklyCompetitions.clanId,
        endDate: weeklyCompetitions.endDate,
        rank: sql<number>`row_number() over (partition by ${weeklyCompetitions.clanId} order by ${weeklyCompetitions.startDate} desc)`,
      })
      .from(weeklyCompetitions)
      .where(inArray(weeklyCompetitions.clanId, [...slugById.keys()]))
      .orderBy(desc(weeklyCompetitions.startDate));

    for (const row of weeks) {
      if (Number(row.rank) > WEEKLIES_PER_CLAN) continue;
      const tenant = slugById.get(row.clanId);
      if (!tenant) continue;
      const stamp = new Date((row.endDate ?? '').replace(' ', 'T'));
      eventUrls.push({
        url: absoluteUrl(clanCanonicalPath(tenant, `/weekly/${row.id}`)),
        ...(Number.isNaN(stamp.getTime()) ? {} : { lastModified: stamp }),
        changeFrequency: 'weekly',
        priority: 0.5,
      });
    }
  }

  const all = [...statics, ...guides, ...clanUrls, ...eventUrls];
  // And nothing of the module's, wherever it came from (/live, /replays, /clip …), while it is off.
  return recording ? all : all.filter((u) => !isRecordingSitePath(new URL(u.url).pathname));
}
