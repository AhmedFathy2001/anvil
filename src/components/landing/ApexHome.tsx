import { streakNudge } from '@/lib/streakNudge';
import { countRunning, runningLabel, runningParts, type RunningCount } from '@/lib/runningCount';
import GuidedFlow from '@/components/GuidedFlow';
import type { FlowView } from '@/lib/guidedFlow';
import ClanCrest from '@/components/ClanCrest';
import LocalTime from '@/components/LocalTime';
import ClanLink from '@/components/ClanLink';
import type { ApexHomeView, ClanCard } from '@/lib/apexHome';
import { compactXp, type ApexSignals } from '@/lib/apexHomeSignals';
import type { FoundSeat } from '@/lib/foundYou';
import type { ShowcaseClan } from '@/lib/landingClansRules';
import DiscoverToggle from '@/components/home/DiscoverToggle';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { Capped, CareerWell, Lately, Panel, Roster, StreakBadge, type OwnFlair } from '@/components/home/ApexSignals';
import HomeHero, { Forge, Lanes } from '@/components/home/HomeHero';
import { MetricIcon } from '@/app/members/WeekRace';
import { leftWords, ordinal, pickHero, restOf } from '@/lib/homeHero';

/**
 * The apex, to somebody signed in: what wants me right now, across everywhere I play.
 *
 * One block leads (lib/homeHero picks it) with the page's one gold button. Under it, on the left, what is
 * waiting for them and what is on, most pressing first; on the right, how they are doing. A clan where
 * nothing is on and nothing is owed is not listed: the side panel has every clan. Long lists show a few
 * rows and open to the rest, so the page reads the same at three clans and at thirty.
 */
export default function ApexHome({
  view,
  signals,
  displayName,
  found = [],
  flair = null,
  recruiting = [],
  guide = null,
}: {
  /** Clans taking members, offered to somebody in none. */
  recruiting?: ShowcaseClan[];
  /** The "Getting started" guide strip (lib/guidedFlowFacts), or null once there is nothing left in it. */
  guide?: FlowView | null;
  view: ApexHomeView;
  signals: ApexSignals;
  displayName: string;
  /** Roster seats that name-match this login's Discord and nobody has claimed. See lib/foundYou. */
  found?: FoundSeat[];
  /** The viewer's Supporter look, worn by their own character names on this page. */
  flair?: OwnFlair | null;
}) {
  const clanless = view.clans.length === 0;
  const hero = clanless ? null : pickHero(view, signals);
  const { live, signups, idle } = restOf(view, hero);
  // Everything running, the hero's included.
  const runningCount = countRunning(view.clans.flatMap((c) => c.live));
  const quiet = !clanless && !hero;
  // With no lists to show, the panels about you take the whole width.
  const lists = quiet || recruiting.length > 0 || signups.length + idle.length + live.length > 0 || view.discover === null || view.discover.length > 0;
  const nudge = streakNudge(signals.streak);
  const xp = view.characters.reduce((n, c) => n + c.xpThisWeek, 0);
  const s = signals.standing;

  return (
    <div className="group/home mx-auto w-full max-w-6xl">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="display text-[30px] font-semibold leading-tight">
            {greeting()}, {displayName}
          </h1>
          <p className="mt-1 text-[15px] text-text-muted">
            {summary(
              view.clans.filter((c) => c.clanKind !== 'creator').length,
              view.clans.filter((c) => c.clanKind === 'creator').length,
              runningCount,
              view.openSignups.length,
            )}
            {xp > 0 && ` ${compactXp(xp)} XP this week.`}
          </p>
          {nudge && <p className="mt-1 text-sm text-gold">{nudge}</p>}
        </div>
        <StreakBadge streak={signals.streak} />
      </header>

      {/* Getting started, one step at a time. */}
      {guide && <GuidedFlow view={guide} className="mb-5" />}

      {/* Identity comes before activity. A clan-sync record can be waiting even when this person
          already owns another character/clan, so this must not live only in the empty-home branch. */}
      {found.length > 0 && (
        <section className="mb-5 rounded-2xl border border-gold/45 bg-gold/[0.07] p-5 sm:p-6">
          <div className="mb-3">
            <h2 className="display text-xl font-semibold">Claim your clan character</h2>
            <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-text-muted">
              Clan sync already has the character below, but it is not connected to your Discord account yet.
              Verify it once and its clan seat, stats and event history move onto this account automatically.
            </p>
          </div>
          <FoundSeats seats={found} />
        </section>
      )}

      {clanless ? <Empty hasCharacters={view.characters.length > 0} guided={!!guide} /> : hero && <HomeHero hero={hero} flair={flair} />}

      <div className={`mt-4 grid items-start gap-4 ${lists ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
        <div className="grid min-w-0 gap-4 empty:hidden">
          {recruiting.length > 0 && (
            <Panel title="Taking members" action={<ClanLink href="/clans" className={MORE}>See all in Clan Hall</ClanLink>}>
              <Capped max={5}>
                {recruiting.map((c) => (
                  <Row key={c.slug} href={`/c/${c.slug}`} pic={<ClanCrest slug={c.slug} name={c.name} logoUrl={c.logoUrl ?? null} size={40} />} title={c.name} sub={`Recruiting, ${c.members} members`} act="Look" />
                ))}
              </Capped>
            </Panel>
          )}

          {/* Sign-ups shut whether or not you were watching, and the one you miss is always in the clan
              you rarely open. */}
          {(signups.length > 0 || idle.length > 0) && (
            <Panel title="Waiting for you">
              <Capped max={4}>
                {signups.map((x) => (
                  <Row
                    key={x.eventId}
                    href={clanPathOf({ slug: x.clanSlug, kind: x.clanKind }, `/events/${x.eventId}`)}
                    pic={<ClanCrest name={x.clanName} logoUrl={x.clanLogoUrl} size={40} />}
                    title={x.name}
                    sub={`${x.clanName}, ${closes(x.deadline, x.startDate)}`}
                    act="Sign up"
                    gold
                  />
                ))}
                {idle.map((c) => (
                  <Row
                    key={`idle-${c.id}`}
                    href={clanPathOf({ slug: c.slug, kind: c.clanKind }, c.next?.href ?? '/admin/dashboard')}
                    pic={<ClanCrest name={c.name} logoUrl={c.logoUrl} size={40} />}
                    title={c.next ? c.next.name : `${c.name} has nothing on`}
                    sub={
                      !c.next ? 'You run this one' : c.next.startDate ? (
                        <>
                          You run {c.name}, starts <LocalTime date={c.next.startDate} format="date" />
                        </>
                      ) : (
                        `You run ${c.name}, a draft with no start date`
                      )
                    }
                    act={!c.next ? 'Plan one' : c.next.startDate ? 'Open' : 'Finish it'}
                  />
                ))}
              </Capped>
            </Panel>
          )}

          {live.length > 0 && (
            <Panel title={hero?.kind === 'arena' || hero?.kind === 'event' ? 'Also on in your clans' : 'On now in your clans'} note={runningParts(countRunning(live.map((x) => x.live)))}>
              <Capped max={6}>
                {live.map(({ clan: c, live: l }) => (
                  <Row
                    key={`${c.id}-${l.kind}-${l.id}`}
                    href={clanPathOf({ slug: c.slug, kind: c.clanKind }, l.kind === 'weekly' ? `/weekly/${l.id}` : `/events/${l.id}`)}
                    pic={
                      l.kind === 'weekly' ? (
                        <span className="grid h-10 w-10 place-items-center rounded-lg bg-black/25"><MetricIcon icon={l.icon} className="h-7 w-7" /></span>
                      ) : (
                        <ClanCrest name={c.name} logoUrl={l.icon ?? c.logoUrl} size={40} />
                      )
                    }
                    title={l.name}
                    sub={[c.name, l.playing ? 'you are playing' : seatWord(c).toLowerCase(), leftWords(l.endDate)].filter(Boolean).join(', ')}
                    act="Open"
                  />
                ))}
              </Capped>
            </Panel>
          )}

          {/* Public boards from clans that list themselves, in clans this person is not in.
              #open-events: where the guide strip's "Show open events" button lands. */}
          {view.discover && view.discover.length > 0 && <Discover discover={view.discover} title={clanless ? 'Running now in public clans' : 'Open to everyone'} />}
          {view.discover === null && <DiscoverToggle show variant="offer" />}

          {quiet && (
            <p className="rounded-2xl border border-card-border bg-card-bg px-5 py-5 text-[15px] text-text-muted">
              Nothing is running and nothing needs you. Your characters are still tracked, so what you play this week counts.
            </p>
          )}
        </div>

        <div className={`grid min-w-0 items-start gap-4 ${lists ? '' : 'lg:grid-cols-2'}`}>
          {/* Every character with every clan it plays in: the one page where they sit together. */}
          {view.characters.length > 0 && (
            <Panel title="Your characters" action={<ClanLink href="/profile" className={MORE}>Manage</ClanLink>}>
              <Roster
                flair={flair}
                characters={view.characters.map((ch) => ({
                  id: ch.id,
                  rsn: ch.rsn,
                  xpThisWeek: ch.xpThisWeek,
                  seats: signals.seats.get(ch.id) ?? [],
                  next: signals.next.get(ch.id),
                }))}
              />
            </Panel>
          )}
          {s && hero?.kind !== 'standing' && (
            <Panel title="Hall of Records" action={<ClanLink href="/leaderboard" className={MORE}>See it</ClanLink>}>
              <p className="mb-2 text-sm text-text-muted">
                {s.rank === 1 ? 'Nobody on Anvil gained more this week.' : `${compactXp(s.gapAhead ?? 0)} XP off ${ordinal(s.rank - 1)} this week, of ${s.field.toLocaleString('en')}.`}
              </p>
              <div className="-mx-2"><Lanes slim lanes={s.near} leader={Math.max(...s.near.map((l) => l.gained))} flair={flair} /></div>
            </Panel>
          )}
          {signals.milestones.length > 0 && (
            <Panel title="Lately">
              <Lately milestones={signals.milestones} flair={flair} />
            </Panel>
          )}
          {signals.career && (
            <Panel title={signals.career.clanNames.length > 1 ? 'Your career, every clan' : 'Your career'}>
              <CareerWell career={signals.career} />
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

const MORE = 'inline-flex text-sm font-semibold text-gold hover:text-gold-light max-sm:min-h-11 max-sm:items-center';

/** One line on the home. The whole row is the link; `act` says what opening it does. */
function Row({ href, pic, title, sub, act, gold = false }: { href: string; pic: React.ReactNode; title: string; sub: React.ReactNode; act: string; gold?: boolean }) {
  return (
    <ClanLink href={href} className="group flex min-h-[62px] items-center gap-3.5 py-2.5">
      <span className="shrink-0">{pic}</span>
      <span className="min-w-0 flex-1">
        <b className="block truncate text-[15px] font-semibold group-hover:text-gold">{title}</b>
        <span className="block truncate text-[13px] text-text-muted">{sub}</span>
      </span>
      <span className={`shrink-0 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors ${gold ? 'border-gold-dark text-gold group-hover:bg-gold/10' : 'border-card-border group-hover:border-gold-dark'}`}>{act}</span>
    </ClanLink>
  );
}

type DiscoverEvent = NonNullable<ApexHomeView['discover']>[number];

/** Public boards from clans that list themselves, with one click to hide the whole section. */
function Discover({ discover, title }: { discover: DiscoverEvent[]; title: string }) {
  return (
    <Panel id="open-events" title={title} action={<DiscoverToggle show={false} variant="hide" />}>
      <Capped max={4}>
        {discover.map((d) => (
          <Row
            key={d.eventId}
            href={clanPathOf({ slug: d.clanSlug, kind: d.clanKind }, `/events/${d.eventId}`)}
            pic={<ClanCrest slug={d.clanSlug} name={d.clanName} logoUrl={d.iconUrl} size={40} />}
            title={d.name}
            sub={`${d.clanName}, ${d.live ? 'running now' : closes(null, d.startDate)}`}
            act={d.takingEntries ? 'Take a look' : d.live ? 'Watch' : 'View'}
          />
        ))}
      </Capped>
    </Panel>
  );
}

const DOOR = 'inline-flex min-h-11 items-center rounded-lg border border-card-border px-4 text-sm font-semibold transition-colors hover:border-gold-dark';

/**
 * The clan doors, for somebody in none. With a character linked the next step is people to play with;
 * without one it is the character. While the "Getting started" strip is up it already says the next step
 * and has the gold button, so this lists only the other doors.
 */
function Empty({ hasCharacters, guided }: { hasCharacters: boolean; guided: boolean }) {
  const doors = (
    <>
      <ClanLink href="/clans/new" className={DOOR}>Start a clan</ClanLink>
      <ClanLink href="/host" className={DOOR}>Host an event</ClanLink>
    </>
  );
  const steps = (
    <p className="mt-3 text-sm text-text-muted">
      Or <ClanLink href="/welcome" className="text-gold hover:text-gold-light">set your account up step by step</ClanLink>: character, clan and plugin, in order.
    </p>
  );
  if (guided) {
    return (
      <Panel title="Or start something yourself">
        <div className="mt-3 flex flex-wrap gap-3">{doors}</div>
        {steps}
      </Panel>
    );
  }
  return (
    <Forge
      kicker={hasCharacters ? 'Your characters are tracked' : 'Start here'}
      title={hasCharacters ? 'Find people to play with' : 'Connect your character'}
      meta={hasCharacters ? 'Your week counts with or without a clan. Join one when you want the events.' : 'Anvil then tracks its XP, kills, collection log and milestones. No clan needed.'}
      cta={hasCharacters ? { href: '/clans', label: 'Find a clan' } : { href: '/settings/characters#link-account', label: 'Connect my RuneScape account' }}
      more={
        <div className="flex flex-wrap gap-3">
          {!hasCharacters && <ClanLink href="/clans" className={DOOR}>Find a clan</ClanLink>}
          {doors}
        </div>
      }
    >
      {steps}
    </Forge>
  );
}

/** One word for how you are attached. Staff is a separate axis and outranks the seat for display. */
function seatWord(c: ClanCard): string {
  // A creator space has no members: everybody who plays there is a "player" (lib/creatorSpaces).
  if (c.clanKind === 'creator') return c.staff ? 'Staff' : c.seat ? 'Player' : 'Not playing';
  if (c.staff) return c.seat === 'member' ? 'Staff' : 'Staff (guest)';
  return c.seat === 'member' ? 'Member' : c.seat === 'guest' ? 'Guest' : 'Not a member';
}

/** "closes in 3d" / "starts Sep 2" / "open" — whichever of the two dates actually bounds it. */
function closes(deadline: string | null, startDate: string | null): string {
  if (deadline) {
    const ms = Date.parse(deadline) - Date.now();
    if (Number.isFinite(ms) && ms > 0) {
      const d = Math.floor(ms / 86_400_000);
      const h = Math.floor(ms / 3_600_000);
      return d >= 1 ? `closes in ${d}d` : h >= 1 ? `closes in ${h}h` : 'closes within the hour';
    }
  }
  if (startDate) {
    const t = Date.parse(startDate);
    if (Number.isFinite(t)) {
      return `starts ${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
    }
  }
  return 'sign-ups open';
}

/** "2 clans and 1 space" — creator spaces are counted as spaces, never as clans (lib/creatorSpaces). */
function summary(clans: number, spaces: number, running: RunningCount, signups: number): string {
  if (clans + spaces === 0) return 'Nothing here yet.';
  const c = [
    clans > 0 ? `${clans} clan${clans === 1 ? '' : 's'}` : null,
    spaces > 0 ? `${spaces} space${spaces === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(' and ');
  const bits: string[] = [];
  if (runningParts(running)) bits.push(runningLabel(running));
  if (signups > 0) bits.push(`${signups} taking entries`);
  if (bits.length === 0) return `${c}, and nothing running in any of them.`;
  return `${c}. ${bits.join(', ')}.`;
}

// Server component — evaluated once per request, not on client renders.
function greeting(): string {
  const h = new Date().getUTCHours();
  if (h < 5 || h >= 22) return 'Evening';
  if (h < 12) return 'Morning';
  if (h < 18) return 'Afternoon';
  return 'Evening';
}

/**
 * Seats we believe are this person's, offered rather than granted.
 *
 * The match is a Discord name-match the roster sync happened to record, which is a guess — so this
 * asks, and the answer is proved the normal way. Linking the character is what attaches the seat;
 * this only saves somebody having to know which of their names to type.
 */
function FoundSeats({ seats }: { seats: FoundSeat[] }) {
  return (
    <div className="flex flex-col gap-2.5">
      {seats.map((s) => (
        <div
          key={`${s.clanSlug}/${s.rsn}`}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-gold/35 bg-brown-dark/45 px-4 py-3.5 sm:px-5"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-medium">{s.rsn}</span>
            <span className="mt-0.5 block truncate text-[12.5px] text-text-muted">
              Found on {s.clanName}&rsquo;s synced roster{s.member ? '' : ' as a guest'}, waiting for you
            </span>
          </span>
          <ClanLink
            href={`/settings/characters?connect=${encodeURIComponent(s.rsn)}#link-account`}
            className="shrink-0 rounded-lg bg-gold px-3.5 py-2 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light"
          >
            Verify &amp; claim
          </ClanLink>
        </div>
      ))}
      <p className="text-[12px] text-text-dim">
        This suggestion comes from a Discord-name match, so Anvil does not claim it silently. RuneLite
        verification or the quick XP check proves it is really yours.
      </p>
    </div>
  );
}
