import { notPractice } from '@/lib/practiceScope';
import { headers } from 'next/headers';
import { clanTenureBadges } from '@/lib/clanCard';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clans, clans as clansTable, events, weeklyCompetitions } from '@/db/schema';
import { directoryClans } from '@/lib/apexDirectory';
import { isApexHost } from '@/lib/clanContext';
import { verifyUser } from '@/lib/auth';
import { namespaceOf } from '@/lib/clanSlugLookup';
import { clansOfPerson } from '@/lib/myClans';
import ClanLookup, { type LookupClan } from '@/components/ClanLookup';
import { CLANS_FAQ } from '@/lib/answers';
import { JsonLd, faqLd } from '@/lib/jsonLd';
import { clanBoostDisplays, type ClanBoostDisplay } from '@/lib/clanBoosts';
import { clanMixes, myCheckedCharacters, myRecruitRequests, recruitSettingsOf } from '@/lib/recruit';
import { checkFit, requirementLine } from '@/lib/recruitRules';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  // Named for what somebody would search for, not for the furniture. "Clan Hall" is a good name on
  // the page and a bad one in a result list, where nothing says which game it belongs to.
  title: 'Find an OSRS Clan — Clan Hall',
  description:
    'Old School RuneScape clans running bingos and weekly competitions — who is recruiting, who is active this week, and who is open to a clan-vs-clan challenge.',
  alternates: { canonical: '/clans' },
  openGraph: {
    type: 'website',
    siteName: 'Anvil',
    title: 'Find an OSRS Clan — Clan Hall',
    description:
      'Old School RuneScape clans running bingos and weekly competitions — who is recruiting, and who is open to a challenge.',
    url: '/clans',
    images: [{ url: '/api/og/site', width: 1200, height: 630, alt: 'Find an OSRS Clan' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Find an OSRS Clan — Clan Hall',
    description: 'Old School RuneScape clans running bingos and weekly competitions.',
    images: ['/api/og/site'],
  },
};

/**
 * The clan lookup.
 *
 * It used to be the same component the apex home rendered, which is why the apex was a directory.
 * The apex is now marketing or your own clans depending on whether you are signed in, and this is
 * where the list lives — a page you open with an intent, not one you land on.
 *
 * The viewer's own seats are joined in so a clan they are already in offers no way to apply to it.
 */
export default async function ClansPage() {
  if (!isApexHost((await headers()).get('host'))) notFound();

  const session = await verifyUser();
  const [rows, mine, boosts] = await Promise.all([
    // One query, still shared: two copies of a counting query is how two pages start disagreeing
    // about how many members a clan has.
    directoryClans(),
    session ? clansOfPerson(session.playerId, session.userId) : Promise.resolve([]),
    // Boost levels (lib/clanBoosts): looks and order only; a failed read lists everyone unboosted.
    clanBoostDisplays('all').catch(() => new Map<number, ClanBoostDisplay>()),
  ]);

  // Keyed by namespace too: a clan and a space may share a slug.
  const seatKey = (slug: string, kind: string | null | undefined) => `${namespaceOf(kind)}:${slug}`;
  const seatBySlug = new Map(mine.map((c) => [seatKey(c.slug, c.clanKind), c.seat]));

  const runs = new Set(mine.filter((c) => c.role === 'owner' || c.role === 'admin').map((c) => c.id));

  // What each clan is running, in two queries rather than two per clan.
  const liveIds = rows.map((r) => r.id).filter((x): x is number => x != null);
  const doing = liveIds.length > 0 ? await liveByClanId(liveIds) : new Map<number, string>();
  // Clan tenure (lib/clanTenure): decoration, so a failed read is no badges.
  const tenure = await clanTenureBadges(rows.map((r) => r.id).filter((x): x is number => x != null)).catch(() => new Map());

  // RECRUITING (lib/recruit): each clan's account-type mix (counts only), what it takes and asks, and
  // for a signed-in viewer how their main character fits and where their requests stand.
  const clanIds = rows.filter((r) => r.kind === 'clan' && r.id != null).map((r) => r.id as number);
  const [mixes, recruitRows, chars, asks] = await Promise.all([
    clanMixes(clanIds).catch(() => new Map()),
    clanIds.length
      ? db
          .select({ id: clansTable.id, recruiting: clansTable.recruiting, welcomeTypes: clansTable.welcomeTypes, requirements: clansTable.requirements, joinQuestions: clansTable.joinQuestions })
          .from(clansTable)
          .where(inArray(clansTable.id, clanIds))
      : Promise.resolve([]),
    session?.playerId ? myCheckedCharacters(session.playerId).catch(() => []) : Promise.resolve([]),
    session?.playerId ? myRecruitRequests(session.playerId).catch(() => new Map()) : Promise.resolve(new Map()),
  ]);
  const settingsBy = new Map(recruitRows.map((r) => [r.id, recruitSettingsOf(r)]));
  const main = chars.find((c) => c.isMain) ?? chars[0] ?? null;
  // In no in-game clan as a member: Clan Hall leads with clans to ask, fits first.
  const clanless = !!session && !mine.some((c) => c.seat === 'member' && c.clanKind !== 'creator');

  const clans: LookupClan[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    // The clan's own icon and banner. Left out before, so every card fell back to the generated
    // crest even for clans that had uploaded one.
    logoUrl: r.logoUrl ?? null,
    bannerUrl: r.bannerUrl ?? null,
    bannerPosition: r.bannerPosition ?? null,
    tagline: r.tagline ?? null,
    focus: r.focus ?? [],
    recruiting: r.recruiting ?? false,
    openToChallenges: r.openToChallenges ?? false,
    events: r.events,
    members: r.members,
    doing: (r.id != null ? doing.get(r.id) : null) ?? null,
    seat: seatBySlug.get(seatKey(r.slug, r.kind)) ?? null,
    runs: r.id != null && runs.has(r.id),
    verified: r.verified,
    guestPolicy: r.guestPolicy,
    kind: r.kind,
    featured: r.featured,
    activeThisWeek: r.activeThisWeek,
    xpThisWeek: r.xpThisWeek,
    // Creator spaces aren't boosted (boosts ride on in-game clan member seats).
    boostLevel: r.kind === 'clan' && r.id != null ? (boosts.get(r.id)?.level ?? 0) : 0,
    boostNameStyle: r.kind === 'clan' && r.id != null ? (boosts.get(r.id)?.nameStyle ?? null) : null,
    recruitingLine: r.kind === 'clan' && r.id != null ? (boosts.get(r.id)?.recruitingLine ?? null) : null,
    tenure: r.id != null ? (tenure.get(r.id) ?? null) : null,
    ...recruitBits(r.id),
  }));

  function recruitBits(id: number | null | undefined): Partial<LookupClan> {
    const st = id != null ? settingsBy.get(id) : undefined;
    if (id == null || !st) return {};
    const ask = asks.get(id);
    return {
      mix: mixes.get(id) ?? null,
      welcomeTypes: st.welcomeTypes,
      plays: st.requirements.plays ?? [],
      reqLine: requirementLine(st.welcomeTypes, st.requirements),
      region: [st.requirements.region, st.requirements.timezone].filter(Boolean).join(', ') || null,
      fit: main ? checkFit(main.fit, st.welcomeTypes, st.requirements) : null,
      ask: ask ? { status: ask.status, staffReply: ask.staffReply } : null,
    };
  }

  return (
    // One root with the page first: Next scrolls a navigation to the segment's first element, and a
    // leading invisible <script> sent it to the questions at the foot instead of the top.
    <div>
      <ClanLookup
        clans={clans}
        viewer={
          session
            ? {
                signedIn: true,
                clanless,
                main: main ? { rsn: main.rsn, typeLabel: main.typeLabel, totalLevel: main.fit.hasStats ? main.fit.totalLevel : null } : null,
              }
            : { signedIn: false, clanless: false, main: null }
        }
      />
      {/* For searches more than for members: quiet, below the directory, every answer in the HTML. */}
      <section aria-label="About clans" className="mx-auto mt-16 grid w-full max-w-5xl gap-6 border-t border-card-border pt-8 sm:grid-cols-3">
        {CLANS_FAQ.map((f) => (
          <div key={f.q}>
            <h2 className="text-[13px] font-semibold text-text-muted">{f.q}</h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-text-dim">{f.a}</p>
          </div>
        ))}
      </section>
      <JsonLd data={faqLd(CLANS_FAQ)} />
    </div>
  );
}

/** The name of one live thing per clan, preferring a competition over a board. */
async function liveByClanId(ids: number[]): Promise<Map<number, string>> {
  const nowIso = new Date().toISOString();
  const out = new Map<number, string>();

  // clan-scope: global -- the lookup lists every clan by definition; there is no single clan here.
  const [evs, weeks] = await Promise.all([
    db
      .select({ clanId: clans.id, name: events.name })
      .from(events)
      .innerJoin(clans, eq(clans.id, events.clanId))
      .where(
        and(
          inArray(clans.id, ids),
          notPractice(),
          isNull(events.forceEndedAt),
          sql`${events.startDate} is not null and ${events.startDate} <= ${nowIso}`,
          or(isNull(events.endDate), gt(events.endDate, nowIso)),
        ),
      ),
    db
      .select({ clanId: clans.id, name: weeklyCompetitions.title })
      .from(weeklyCompetitions)
      .innerJoin(clans, eq(clans.id, weeklyCompetitions.clanId))
      .where(and(inArray(clans.id, ids), eq(weeklyCompetitions.status, 'active'))),
  ]);

  for (const e of evs) out.set(e.clanId, e.name);
  // Weeklies win: a skill or boss week is the thing most people are actually in right now.
  for (const w of weeks) out.set(w.clanId, w.name);
  return out;
}
