import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';

import { db } from '@/db';
import { clanStaff } from '@/db/schema';
import ClanLink from '@/components/ClanLink';
import ClanWrappedStory from '@/components/wrapped/ClanWrappedStory';
import CopyLink from '@/app/events/[eventId]/wrapped/CopyLink';
import { CardImage } from '@/app/events/[eventId]/wrapped/parts';
import { verifyUser } from '@/lib/auth';
import { canSeeClan } from '@/lib/clanAccess';
import { currentClan } from '@/lib/clanContext';
import { clanViewer, clanYearInput, storyHasYear, wrappedClan } from '@/lib/clanYear';
import { CLAN_WHAT_COUNTS, PUBLIC_CLAN_SLIDES, buildClanStory, clanCardStats, type ClanSlideId } from '@/lib/clanYearRules';
import { boostPerks } from '@/lib/clanBoostRules';
import { clanBoostLevel } from '@/lib/clanBoosts';
import { clanBasePath, clanPathOf } from '@/lib/clanScopedPaths';
import { clanVisibilityOf } from '@/lib/clanVisibility';
import { isYearKey, wrappedIsOpen, wrappedOpensAt } from '@/lib/monthlyWrappedRules';
import { configuredOrigin } from '@/lib/request-origin';
import { STORY_ICONS } from '@/lib/yearlyStory';

export const dynamic = 'force-dynamic';

type Params = { year: string };
type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * /c/<slug>/wrapped/<year>: the clan's year as a story (lib/clanYearRules). Anyone who may read the
 * clan may open it, so a public clan's is a recruiting page; a member gets one more slide, their own.
 * Clans only: a creator space has no members and no year of theirs to tell.
 */
async function load(p: Params) {
  const ctx = await currentClan();
  if (!ctx || ctx.kind !== 'clan' || !isYearKey(p.year)) return null;
  const clan = await wrappedClan(ctx.id);
  if (!clan || clan.status === 'suspended') return null;
  const session = await verifyUser();
  if (!(await canSeeClan({ clanId: clan.id, visibility: clan.visibility, playerId: session?.playerId, userId: session?.userId }))) return null;
  if (!wrappedIsOpen(p.year)) return { clan, open: false as const };
  const input = await clanYearInput(clan, p.year);
  const viewer = await clanViewer(clan.id, session?.playerId, p.year, input);
  const staff = session?.userId
    ? (await db.select({ id: clanStaff.id }).from(clanStaff).where(and(eq(clanStaff.clanId, clan.id), eq(clanStaff.userId, session.userId))).limit(1)).length > 0
    : false;
  return { clan, open: true as const, input, viewer, staff, slides: buildClanStory(input, STORY_ICONS, viewer) };
}

/** ?s=<slide>: a shared slide. The member's own slide is never one. */
function slideParam(raw: string | string[] | undefined): ClanSlideId | null {
  return typeof raw === 'string' && (PUBLIC_CLAN_SLIDES as readonly string[]).includes(raw) ? (raw as ClanSlideId) : null;
}

export async function generateMetadata({ params, searchParams }: { params: Promise<Params>; searchParams: Search }): Promise<Metadata> {
  const { year } = await params;
  const data = await load({ year });
  // A members-only clan's year is described to nobody outside it.
  if (!data?.open || clanVisibilityOf(data.clan.visibility) !== 'public' || !storyHasYear(data.slides)) return {};
  const { clan, input } = data;
  const path = clanPathOf(clan, `/wrapped/${year}`);
  const title = `${clan.name}’s ${year} on Anvil`;
  const description = clanCardStats(input).map((s) => `${s.value} ${s.label}`).join(', ') || `${clan.name}’s ${year} in Old School RuneScape.`;
  const slide = slideParam((await searchParams).s);
  const shown = slide && data.slides.some((x) => x.id === slide) ? slide : null;
  const base = `/api/og/clan-year/${clan.slug}/${year}`;
  const image = shown ? { url: `${base}/${shown}`, width: 1080, height: 1080 } : { url: base, width: 1200, height: 630 };
  return {
    title,
    description,
    alternates: { canonical: `${configuredOrigin()}${path}` },
    openGraph: { type: 'website', title, description, url: `${configuredOrigin()}${path}`, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <span className="h-5 w-1 bg-gold" />
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function ClanWrappedPage({ params, searchParams }: { params: Promise<Params>; searchParams: Search }) {
  const { year } = await params;
  const data = await load({ year });
  if (!data) notFound();
  const { clan } = data;

  const header = (
    <div>
      <ClanLink href={clanBasePath(clan)} className="text-sm text-text-muted transition-colors hover:text-gold">
        ← {clan.name}
      </ClanLink>
      <h1 className="display mt-1 text-2xl font-bold text-gold">
        {clan.name} Wrapped {year}
      </h1>
    </div>
  );

  if (!data.open) {
    const opens = wrappedOpensAt(year).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return (
      <div className="mx-auto max-w-5xl space-y-8">
        {header}
        <div className="mx-auto max-w-xl rounded-xl border border-dashed border-card-border p-8 text-center">
          <p className="mb-1 text-lg font-semibold">Not out yet</p>
          <p className="text-sm text-text-muted">The clan’s {year} comes out on {opens}.</p>
        </div>
      </div>
    );
  }

  const { slides, input, viewer, staff } = data;
  if (!storyHasYear(slides)) {
    return (
      <div className="mx-auto max-w-5xl space-y-8">
        {header}
        <div className="mx-auto max-w-xl rounded-xl border border-dashed border-card-border p-8 text-center">
          <p className="mb-1 text-lg font-semibold">Nothing tracked in {year}</p>
          <p className="text-sm text-text-muted">No XP, kills, drops or events reached us from members on Anvil this year.</p>
        </div>
      </div>
    );
  }

  const start = slideParam((await searchParams).s);
  const stats = clanCardStats(input);
  // The banner moves here only where it moves on the clan's home: boost Level 2 and up.
  const animatedBanner = boostPerks((await clanBoostLevel(clan.id)).level).animatedBanner;
  const isPublic = clanVisibilityOf(clan.visibility) === 'public';
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      {header}
      <div className="max-w-3xl">
        <ClanWrappedStory
          clanName={clan.name}
          look={{ slug: clan.slug, logoUrl: clan.logoUrl, bannerUrl: clan.bannerUrl, bannerPosition: clan.bannerPosition, animatedBanner }}
          year={year}
          slides={slides}
          saveBase={`/api/og/clan-year/${clan.slug}/${year}`}
          startAt={Math.max(0, slides.findIndex((x) => x.id === start))}
          staff={staff}
          visitor={!viewer && !staff}
          joinHref={clan.recruiting ? `/clans?ask=${encodeURIComponent(clan.slug)}` : clanBasePath(clan)}
          joinLabel={clan.recruiting ? 'Recruiting? Ask to join' : `See ${clan.name}`}
        />
      </div>

      {isPublic && (
        <div className="max-w-3xl space-y-3">
          <CardImage src={`/api/og/clan-year/${clan.slug}/${year}`} alt={`${clan.name}’s ${year} on Anvil`} />
          <div className="flex flex-wrap items-center gap-3">
            <CopyLink label="Copy link to the clan’s year" />
            <span className="text-xs text-text-muted">Paste it in Discord and it shows as this card.</span>
          </div>
        </div>
      )}

      {stats.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-card-border bg-card-bg px-4 py-3">
              <div className="text-xs text-text-muted">{s.label.replace(/^./, (c) => c.toUpperCase())}</div>
              <div className="mt-0.5 text-2xl font-bold tabular-nums text-gold">{s.value}</div>
            </div>
          ))}
        </div>
      )}

      <Section title="What counts">
        <ul className="divide-y divide-card-border rounded-xl border border-card-border bg-card-bg">
          {CLAN_WHAT_COUNTS.map((w) => (
            <li key={w.text} className="flex gap-3 px-4 py-2.5 text-sm">
              <span className="w-20 shrink-0 font-semibold text-gold">{w.kind}</span>
              <span className="text-text-muted">{w.text}</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
