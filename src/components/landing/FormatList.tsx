import ClanLink from '@/components/ClanLink';
import { EVENT_MODES, type EventMode } from '@/lib/eventModes';
import { QUICK_FORMATS } from '@/lib/quickCreate';
import FormatPreview from '@/components/landing/FormatPreview';

/**
 * Every format Anvil runs, one honest line each. The list is EVENT_MODES itself, so a new format
 * shows up here the day it ships; a mode with no line below falls back to its own blurb's first
 * sentence. Types held back at /staff/rollouts are left out. "New" follows the flag New event already shows (lib/quickCreate), not a date kept here.
 */
const LINES: Partial<Record<EventMode, string>> = {
  classic: 'A grid of tiles. Finish lines and tiles.',
  leagues: 'A task list, each tile worth its own points.',
  race: 'Teams reach tiles in order, the furthest wins.',
  showdown: 'Tiles stay hidden until their moment.',
  luckydraw: 'Hidden tiles go live in random draws.',
  bounty: 'One open tile at a time, first team to finish claims it.',
  challenge: 'Fastest, cheapest gear or most kills holds each one.',
  battleship: 'Fleets hidden under the board. Finished squares fire.',
  territory: 'Regions of Gielinor, each held by the best result.',
  elimination: 'Short rounds, the bottom teams go out.',
  snakes: 'Finish your tile, roll the die, walk the road.',
  ladder: 'A rotating task list, ranked player by player.',
};

const NEW = new Set<string>(QUICK_FORMATS.filter((f) => f.isNew).map((f) => f.mode));

export default function FormatList({ modes }: { modes: readonly EventMode[] }) {
  const open = new Set(modes);
  return (
    <>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {EVENT_MODES.filter((m) => open.has(m.key)).map((m) => (
          <li key={m.key} className="flex flex-col gap-2.5 rounded-xl border border-card-border bg-card-bg p-2.5 pb-3.5">
            <FormatPreview mode={m.key} />
            <div className="flex items-center gap-2 px-1.5">
              <b className="text-[14px] font-semibold">{m.label}</b>
              {NEW.has(m.key) && (
                <span className="rounded bg-gold/15 px-1.5 py-px text-[10px] font-bold text-gold-light">New</span>
              )}
            </div>
            <span className="-mt-1.5 block px-1.5 text-[12.5px] leading-[1.5] text-text-muted">
              {LINES[m.key] ?? m.blurb.split('. ')[0]}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[13px]">
        <ClanLink href="/guide/formats" className="text-gold hover:text-gold-light">
          How each format plays
        </ClanLink>
      </p>
    </>
  );
}
