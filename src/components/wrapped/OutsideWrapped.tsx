import ClanLink from '@/components/ClanLink';
import { HiscoresLists, HiscoresTotals } from '@/components/character/OutsideProfile';
import WrappedFinder from '@/components/wrapped/WrappedFinder';
import type { OutsideYear } from '@/lib/outsideYear';
import type { PlayerCard } from '@/lib/playerCardShape';

const longDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

function reason(found: Exclude<OutsideYear, { kind: 'year' }>, year: string): { title: string; line: string } {
  const { rsn } = found;
  if (found.kind === 'busy') return { title: 'A lot of people are asking right now', line: `Give it a minute, then load this page again for ${rsn}’s ${year}.` };
  if (found.kind === 'quiet') {
    return {
      title: `A quiet ${year} for ${rsn}`,
      line: found.since ? `No XP or boss kills gained since ${longDate(found.since)}, when their readings start.` : `No XP or boss kills gained all year.`,
    };
  }
  return {
    title: `No ${year} readings for ${rsn}`,
    line: found.tracking
      ? `Nobody kept track of ${rsn} through ${year}, so there is no start of the year to compare with. We’ve started today: come back for ${Number(year) + 1}.`
      : `Nobody tracked this name through ${year}, so there is no start of the year to compare with. Check the spelling, or use the name it had this year.`,
  };
}

/** No year to show for a player who isn't on Anvil: why, and what the hiscores say about them today. */
export function OutsideEmpty({ found, year, card }: { found: Exclude<OutsideYear, { kind: 'year' }>; year: string; card: PlayerCard | null }) {
  const { title, line } = reason(found, year);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-2xl font-bold text-gold">{found.rsn}, {year} Wrapped</h1>
      <div className="rounded-xl border border-dashed border-card-border p-8 text-center">
        <p className="mb-1 text-lg font-semibold">{title}</p>
        <p className="mx-auto max-w-[52ch] text-balance text-sm text-text-muted">{line}</p>
      </div>
      {found.kind !== 'busy' && <WrappedFinder year={year} title="Try another name" line="Any player, on Anvil or not." />}
      {card && (
        <>
          <div className="rounded-xl border border-card-border bg-card-bg p-5">
            <h2 className="mb-4 font-semibold">{card.rsn} on the hiscores today</h2>
            <HiscoresTotals card={card} />
          </div>
          <HiscoresLists card={card} />
        </>
      )}
      <OutsideJoin year={year} />
    </div>
  );
}

/** What being on Anvil adds to next year's. */
export function OutsideJoin({ year }: { year: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-card-border bg-card-bg px-5 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-semibold">Is this you?</p>
        <p className="mt-0.5 text-sm text-text-muted">
          Play with the Anvil plugin and your {Number(year) + 1} Wrapped gets your drops, pets, personal bests and events too.
        </p>
      </div>
      <ClanLink href="/welcome" className="rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
        Get started free
      </ClanLink>
    </div>
  );
}
