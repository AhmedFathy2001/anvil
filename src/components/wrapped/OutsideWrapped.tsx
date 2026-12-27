import ClanLink from '@/components/ClanLink';
import WrappedFinder from '@/components/wrapped/WrappedFinder';

/** No year to show for a player who isn't on Anvil: nobody read their hiscores, or we're turned away for a minute. */
export function OutsideEmpty({ rsn, year, busy, tracking }: { rsn: string; year: string; busy: boolean; tracking: boolean }) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold text-gold">{rsn}, {year} Wrapped</h1>
      <div className="rounded-xl border border-dashed border-card-border p-8 text-center">
        <p className="mb-1 text-lg font-semibold">{busy ? 'A lot of people are asking right now' : `No ${year} readings for ${rsn}`}</p>
        <p className="mx-auto max-w-[52ch] text-sm text-text-muted">
          {busy
            ? 'Give it a minute, then load this page again.'
            : tracking
              ? `Nobody kept track of ${rsn} through ${year}, so there is no start of the year to compare with. We’ve started today: come back for ${Number(year) + 1}.`
              : `Nobody tracked this name through ${year}, so there is no start of the year to compare with. Check the spelling, or use the name it had this year.`}
        </p>
      </div>
      {!busy && <WrappedFinder year={year} title="Try another name" line="Any player, on Anvil or not." />}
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
