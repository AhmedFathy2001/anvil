import AnvilMark from '@/components/AnvilMark';
import ClanLink from '@/components/ClanLink';
import HeroShowcase from '@/components/landing/HeroShowcase';
import TileKinds, { TILE_KIND_COUNT, TileRules } from '@/components/landing/TileKinds';
import FeatureGroups from '@/components/landing/FeatureGroups';
import FormatList from '@/components/landing/FormatList';
import LandingSearch from '@/components/landing/LandingSearch';
import PluginFeatures from '@/components/landing/PluginFeatures';
import WrappedFinder from '@/components/wrapped/WrappedFinder';
import Faq from '@/components/landing/Faq';
import ClanCrest from '@/components/ClanCrest';
import { wrappedSeason } from '@/lib/yearlyStoryRules';
import { BINGO_GENERATOR, FEATURE_PAGES, LANDING_FAQ } from '@/lib/answers';
import type { EventMode } from '@/lib/eventModes';
import { PLANS } from '@/lib/plans';
import { heroCounts, type ShowcaseClan } from '@/lib/landingClansRules';
import type { PlatformStats } from '@/lib/platformStats';
import { autoTrialDays } from '@/lib/planTrialRules';
import { wikiImageUrl } from '@/lib/assetUrls';
import { DISCORD_LOCALES } from '@/lib/discordI18n';
import type { ShowcaseSet } from '@/lib/landingShowcaseTypes';

/** The Grand Exchange, from the wiki through our cache: a real place in the game behind the hero, in
 *  place of a texture. Darkened from the left so the words stay readable over it. */
const HERO_SCENE = wikiImageUrl('Grand_Exchange.png');

/**
 * The apex, to someone who has not signed in.
 *
 * WHO IT ARGUES TO. The person who ORGANISES, because they are who signs a clan up — and their
 * problem is not that events are hard to play, it is that running one is two weeks of data entry
 * while everybody else enjoys the thing you built. That is the pitch, and it is why the section
 * below the fold is a comparison of somebody's fortnight rather than a feature list.
 *
 * WHAT IT SELLS. Not bingo. Anvil runs every format in `EVENT_MODES`, watches every kind of tile in
 * `TILE_KIND_BADGES`, keeps your collection log and personal bests current between events, and talks
 * to Discord in every locale the bot ships — and a landing that led with a bingo board sold about a
 * quarter of that. The claim
 * "everything your clan does" is the product; the sections below are each one piece of evidence
 * for it, in the order somebody deciding would want them.
 *
 * EVERY NUMBER ON THIS PAGE IS DERIVED. The formats count comes from `EVENT_MODES`, the tile kinds
 * from `TILE_KIND_BADGES`, the languages from the bot's own table, and the platform figures from
 * rows in the database. Nothing here is a marketing figure somebody has to remember to update, and
 * nothing can quietly become a lie.
 *
 * WHAT IT IS NOT. An earlier pass opened on a cross-clan feed of other clans' drops. Nobody browsing
 * has a reason to care: a stranger's drop in a clan you are not in is noise, and cross-clan interest
 * is real in only three moments — needing a clan, needing an opponent, playing one. Those are
 * utilities you visit on purpose, which is what /clans is for.
 */
export default function ApexLanding({
  stats,
  clans,
  openModes,
  showcase,
  nowMs,
}: {
  stats: PlatformStats;
  /** The real boards per format (lib/landingShowcase). A format missing from it draws its sample. */
  showcase: ShowcaseSet;
  /** When the page was drawn, for "Finished 3 days ago" and "4m ago". */
  nowMs: number;
  clans: ShowcaseClan[];
  /** Event modes open to every clan (lib/eventTypeRollout openEventModes). */
  openModes: EventMode[];
}) {
  const counts = heroCounts(stats);
  const season = wrappedSeason(new Date(nowMs));
  return (
    // The landing bleeds out of the shell's padding on purpose: it is the one page whose bands and
    // hero should touch the rail rather than sit in a column. `data-full-bleed` also lifts the
    // shell's 1280px cap on <main> (globals.css); without it the bands stopped short of the rail
    // on wide screens and the glow ended in a hard edge. Every section keeps its own 1180px column.
    <div data-full-bleed className="-mx-4 -my-6 sm:-mx-6 lg:-mx-8 lg:-my-8">
      {/* While a year is out, what most people come for goes first. */}
      {season && (
        <div className="border-b border-card-border">
          <div className="mx-auto max-w-[1180px] px-5 py-4 sm:px-8">
            <WrappedFinder year={season} />
          </div>
        </div>
      )}
      {/* The band bleeds; its CONTENTS sit in the same column as every section below. Letting the
          hero span an ultrawide monitor put a third of a metre of empty ground between the headline
          and the board, and the two stopped reading as one thought. */}
      <header className="relative isolate overflow-hidden border-b border-card-border">
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-cover bg-[position:center_35%]"
          style={{ backgroundImage: `url(${HERO_SCENE})` }}
        />
        <div aria-hidden className="absolute inset-0 -z-10 bg-[rgba(20,16,16,0.86)] xl:bg-transparent xl:bg-[linear-gradient(90deg,#141010_0%,rgba(20,16,16,0.88)_36%,rgba(20,16,16,0.45)_66%,rgba(20,16,16,0.6)_100%)]" />
        <div aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-1/3 bg-gradient-to-b from-transparent to-background" />
        {/* Two columns at `xl`, not `lg`. The rail becomes the 240px sidebar at `lg`, so splitting
            the hero there too took both bites out of the same 1024px at once and left the board
            about 300px wide — tiles too small to read their own labels. Between 1024 and 1280 the
            hero stacks and gets the full column, which is the shape that reads best anyway. */}
        <div className="mx-auto grid max-w-[1180px] items-center gap-10 px-5 py-14 sm:px-8 sm:py-16 xl:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] xl:gap-12 xl:py-20">
        <div className="relative min-w-0">
          <h1 className="display display-lg text-[clamp(2.1rem,5.5vw,3.7rem)] font-semibold leading-[1.04] [text-wrap:balance]">
            Every event you play,
            <br />
            <span className="text-gold-light">already counted</span>.
          </h1>
          <p className="mt-5 max-w-[48ch] text-[16.5px] leading-relaxed text-[#d8ccb6]">
            Bingos, tile races, boss rushes and skill or boss weeks, for your clan or
            your stream’s viewers. The RuneLite plugin watches the game and fills the board in while
            you play.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            {/* ONE way in for everybody. /welcome asks which of the three you are (putting a clan on
                Anvil, joining the clan your friends run, or tracking yourself), so the hero no longer
                guesses with "Create your clan" — most people arriving already have a clan in game. */}
            <ClanLink
              href="/welcome"
              className="rounded-lg bg-gold px-5 py-3 font-semibold text-brown-dark transition-colors hover:bg-gold-light"
            >
              Get started free
            </ClanLink>
            <ClanLink
              href="/clans"
              className="rounded-lg border border-[#5a4a3a] bg-background/60 px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Find a clan
            </ClanLink>
            {/* The second audience, as a door of its own: somebody with viewers and no in-game clan. */}
            <ClanLink href="/host" className="px-2 py-3 text-[14.5px] text-gold transition-colors hover:text-gold-light">
              Host for your viewers
            </ClanLink>
          </div>
          {/* The third audience: a player looking for themselves, a friend or a clan. */}
          <div className="mt-5">
            <LandingSearch />
          </div>
          <p className="mt-3.5 text-[13px] text-text-dim">
            {/* The same model as the FAQ and /pricing, off the same PLANS row. */}
            Free for clans up to {PLANS.free.memberCap} members.{autoTrialDays() > 0 && ` Every new clan starts with ${autoTrialDays()} days of ${PLANS.gold.name}, no card.`}{' '}
            <ClanLink href="/pricing" className="text-gold hover:text-gold-light">
              Pricing
            </ClanLink>
          </p>
          {/* Real counts, each only once it is big enough to say. See lib/landingClansRules. */}
          {counts.length > 0 && (
            <p className="mt-2 text-[12px] text-text-dim">
              {counts.map((c) => `${c.n.toLocaleString()} ${c.label}`).join(', ')}
            </p>
          )}
        </div>

        {/* Capped while stacked: given the whole 1180 column the board grows to a wall of sprites.
            A board wants to be about as wide as it is tall. */}
        <div className="relative w-full min-w-0 max-w-[620px] xl:max-w-none">
          <HeroShowcase showcase={showcase} nowMs={nowMs} />
        </div>
        </div>
      </header>

      {/* The molten rule: the boundary between the pitch and the platform under it. */}
      <div className="h-0.5 bg-gradient-to-r from-transparent via-gold to-transparent" />


      {clans.length > 0 && (
        <div className="border-b border-card-border">
          <div className="mx-auto max-w-[1180px] px-5 py-6 sm:px-8">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 className="text-[14px] font-semibold text-text-muted">
                Clans playing this week
              </h2>
              <ClanLink href="/clans" className="text-[13px] font-medium text-gold hover:text-gold-light">
                See all clans →
              </ClanLink>
            </div>
            <ul className="m-0 grid list-none gap-2.5 p-0 sm:grid-cols-2 lg:grid-cols-3">
              {clans.map((c) => (
                <li key={c.slug}>
                  <ClanLink
                    href={`/c/${c.slug}`}
                    className="flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-3.5 py-3 transition-colors hover:border-gold-dark"
                  >
                    <ClanCrest slug={c.slug} name={c.name} logoUrl={c.logoUrl ?? null} size={36} rounded="rounded-lg" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14.5px] font-semibold">{c.name}</span>
                      <span className="block truncate text-[12px] text-text-muted">
                        {c.activeThisWeek} played this week, {c.members} members
                      </span>
                    </span>
                    {c.recruiting && (
                      <span className="shrink-0 rounded-full border border-gold-dark px-2 py-0.5 text-[10.5px] text-gold">
                        Recruiting
                      </span>
                    )}
                  </ClanLink>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="border-b border-card-border">
        <div className="mx-auto grid max-w-[1180px] grid-cols-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none">
          <Figure n={String(openModes.length)} k="Event formats" />
          <Figure n={String(TILE_KIND_COUNT)} k="Things a tile can track" />
          {stats.xpThisWeek > 0 && <Figure n={compact(stats.xpThisWeek)} k="XP counted this week" />}
          <Figure n={String(DISCORD_LOCALES.length)} k="Languages in Discord" />
        </div>
      </div>

      <div className="mx-auto max-w-[1180px] px-5 pb-20 sm:px-8">
        {/* Every format, then everything else a clan runs on Anvil. The hero shows five formats
            in their own shapes; this is the whole list, so nobody leaves thinking it is a bingo site. */}
        <Section title={`${openModes.length === 12 ? 'Twelve' : openModes.length} ways to play.`} lede="Every one is counted by the same plugin, so a new format costs you nothing to try.">
          <FormatList modes={openModes} showcase={showcase} />
        </Section>

        <FeatureGroups features={showcase.features} />


        <Section
          title="If it happens in game, it counts."
          lede={`${TILE_KIND_COUNT} kinds of tile, all filled in by the plugin while you play. Boss, raid and run tiles can also add rules the plugin checks on the fight itself: gear budgets, supply caps, team size, or a contest for the cheapest or fastest clear. It takes the screenshot too, so nobody chases proof.`}
        >
          <TileKinds />
          <TileRules />
        </Section>
        <Section
          title="What the plugin does"
          lede="Install it once from the RuneLite Plugin Hub. It works for every clan and event you join."
        >
          <PluginFeatures />
        </Section>

        <Section
          title="The person running the event never gets to play it."
          lede="Whatever the format, the organiser spends it doing data entry. Anyone who has run one recognises the left-hand column."
        >
          <div className="grid gap-px overflow-hidden rounded-2xl border border-card-border bg-card-border sm:grid-cols-2">
            <div className="bg-card-bg p-5 sm:p-6">
              <div className="mb-3 text-[13px] font-semibold text-text-dim">
                The usual way
              </div>
              <ul className="m-0 list-none p-0">
                {[
                  'A spreadsheet only one person understands',
                  '200 screenshots in a thread, checked by hand',
                  '“Does this count?” — twice a day, for a fortnight',
                  'Somebody’s drop missed because they posted it at 3am',
                  'Recounting the totals the night it ends',
                  'Two weeks of your own event, spent on admin',
                ].map((t) => (
                  <li key={t} className="relative py-1.5 pl-5 text-[14px] leading-relaxed text-text-dim">
                    <span className="absolute left-0.5">×</span>
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="bg-card-bg p-5 sm:p-6">
              <div className="mb-3 text-[13px] font-semibold text-gold">
                With Anvil
              </div>
              <ul className="m-0 list-none p-0">
                {[
                  'One page everyone reads, always current',
                  'Drops, kills and levels submit themselves',
                  'Rules decided once, when you build the thing',
                  'Nothing missed — the plugin was watching',
                  'Standings settled the moment it ends',
                  'You play in it, like everybody else',
                ].map((t) => (
                  <li key={t} className="relative py-1.5 pl-5 text-[14px] leading-relaxed">
                    <span className="absolute left-0 text-xs text-accent-green-light">✓</span>
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Section>

        <Section
          title="Look up any player or clan."
          lede="Every player and clan on Anvil has a public page. Put two side by side: levels, kills, collection logs and personal bests, row by row."
        >
          <div className="flex flex-wrap gap-3">
            <ClanLink
              href="/compare"
              className="rounded-lg bg-gold px-5 py-3 font-semibold text-brown-dark transition-colors hover:bg-gold-light"
            >
              Compare two players
            </ClanLink>
            <ClanLink
              href="/compare/clans"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Compare two clans
            </ClanLink>
            <ClanLink
              href="/clans"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Browse clans
            </ClanLink>
          </div>
        </Section>
        <section className="mt-14 flex flex-wrap items-center gap-6 rounded-2xl border border-card-border bg-card-bg p-6 sm:mt-16 sm:p-8">
          <div className="min-w-0 flex-[1_1_420px]">
            <h2 className="display text-[clamp(1.35rem,2.6vw,1.7rem)] font-semibold leading-tight [text-wrap:balance]">
              Stream it. Your chat plays along.
            </h2>
            <p className="mt-2.5 max-w-[62ch] text-[14.5px] leading-relaxed text-text-muted">
              Make a space, share the link, and viewers join with Discord. No in-game clan needed. Keep
              it to your Twitch, Kick or YouTube followers or subs, let chat type !join, and put the
              board on stream with the overlay. Some of these come with a paid creator plan.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <ClanLink
              href="/host"
              className="rounded-lg bg-gold px-5 py-3 font-semibold text-brown-dark transition-colors hover:bg-gold-light"
            >
              Host for your viewers
            </ClanLink>
            <ClanLink
              href="/pricing"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Creator plans
            </ClanLink>
          </div>
        </section>

        {/* The plain-words half of the page. Everything above argues; this states — what it is,
            what it costs, what it needs — in sentences a search engine or an AI answer can quote
            whole. The FAQPage markup on this page (app/page.tsx) is these exact items. */}
        <Section
          title="Questions people ask."
          lede="What it is, what it costs, and what Anvil can and cannot see."
        >
          <Faq items={LANDING_FAQ} open={false} />
          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[13.5px]">
            <li>
              <ClanLink href={BINGO_GENERATOR.path} className="text-gold hover:text-gold-light">
                {BINGO_GENERATOR.h1}
              </ClanLink>
            </li>
            {FEATURE_PAGES.map((p) => (
              <li key={p.slug}>
                <ClanLink href={`/features/${p.slug}`} className="text-gold hover:text-gold-light">
                  {p.h1}
                </ClanLink>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      {/* The closing band, and the page's other bookend: the hero opens on the mark at the left, this
          closes on it at the right. Without it the band reserved the full column and filled half of
          it, so the page ended on a rectangle of nothing. */}
      <div className="forge-heat relative overflow-hidden border-t border-card-border py-14">
        {/* Whole, like the hero's. A cropped silhouette reads as a stray rectangle — the exact thing
            that had to be fixed up there, so it should not be reintroduced down here. */}
        <AnvilMark
          size={300}
          className="pointer-events-none absolute bottom-8 right-[7%] hidden text-gold/[0.05] lg:block"
        />
        {/* Padding INSIDE the max-width, as on every section above. Outside it, the band's content
            sat 48px left of every heading on the page — aligned to nothing at all. */}
        <div className="relative mx-auto max-w-[1180px] px-5 sm:px-8">
          <h2 className="display display-lg max-w-[20ch] text-[clamp(1.75rem,3.4vw,2.5rem)] font-semibold leading-[1.06] [text-wrap:balance]">
            Your next event could run without you.
          </h2>
          <p className="mt-3.5 max-w-[54ch] text-[15.5px] leading-relaxed text-text-muted">
            Set it up in an evening. The plugin is on the RuneLite hub, and players install it once for
            every clan and stream event they will ever join. Then it is somebody else’s turn to wonder
            how you find the time.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ClanLink
              href="/welcome"
              className="rounded-lg bg-gold px-5 py-3 font-semibold text-brown-dark transition-colors hover:bg-gold-light"
            >
              Get started free
            </ClanLink>
            <ClanLink
              href="/clans/new"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Put your clan on Anvil
            </ClanLink>
            <ClanLink
              href="/host"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Host for your viewers
            </ClanLink>
            <ClanLink
              href="/guide/plugin"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Install the plugin
            </ClanLink>
            <ClanLink
              href="/guide/admin"
              className="rounded-lg border border-card-border px-5 py-3 transition-colors hover:border-gold-dark hover:bg-card-bg"
            >
              Read the admin guide
            </ClanLink>
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  lede,
  children,
}: {
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <section className="pt-14 sm:pt-16">
      <div className="mb-2.5 flex items-center gap-3">
        <span className="molten h-[22px] w-1 shrink-0 rounded-sm" />
        <h2 className="display text-[clamp(1.35rem,2.6vw,1.7rem)] font-semibold leading-tight [text-wrap:balance]">
          {title}
        </h2>
      </div>
      <p className="mb-5 ml-4 max-w-[62ch] text-[14.5px] leading-relaxed text-text-muted">{lede}</p>
      {children}
    </section>
  );
}

function Figure({ n, k }: { n: string; k: string }) {
  return (
    // Its own padding, matching the sections' — so the band's numbers sit on the same left edge as
    // every heading below it.
    //
    // The dividers go BETWEEN cells and the grid rewraps, so which cell ends a row changes with the
    // breakpoint: two columns want a divider after 1 and 3, four columns after 1, 2 and 3. Restoring
    // it at `sm` for every even cell put one back after the fourth, hanging off the end of the band.
    <div className="border-r border-card-border px-5 py-5 last:border-r-0 sm:px-8">
      <div className="display text-[clamp(1.6rem,3vw,2.2rem)] font-semibold tabular-nums leading-none">
        {n}
      </div>
      <div className="mt-2 text-[13px] text-text-muted">
        {k}
      </div>
    </div>
  );
}

/** 90,167,827 → "90.2M". Real figures, shortened — not rounded up. */
function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}
