import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import ShowcaseBoardView from '@/components/landing/ShowcaseBoardView';
import { EVENT_MODES, type EventMode } from '@/lib/eventModes';
import { QUICK_FORMATS } from '@/lib/quickCreate';
import { sampleBoard } from '@/lib/landingSamples';
import type { ShowcaseSet } from '@/lib/landingShowcaseTypes';

/**
 * Every format Anvil runs, one honest line each, each drawn by its own board component. The list is
 * EVENT_MODES itself, so a new format shows up here the day it ships; a mode with no line below falls
 * back to its own blurb's first sentence. Types held back at /staff/rollouts are left out. "New"
 * follows the flag New event already shows (lib/quickCreate), not a date kept here.
 *
 * THE PICTURE IS THE REAL BOARD: a public event of that format on Anvil when there is one (named, with
 * a link to it), otherwise a sample fed to the same component and labelled "Sample board". Its corner,
 * not the whole thing: a card is a glimpse, and nothing inside it can be pressed (`inert`).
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

export default function FormatList({ modes, showcase }: { modes: readonly EventMode[]; showcase: ShowcaseSet }) {
  const open = new Set(modes);
  return (
    <>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
        {EVENT_MODES.filter((m) => open.has(m.key)).map((m) => {
          const board = showcase.boards[m.key] ?? sampleBoard(m.key);
          return (
            <li key={m.key} className="flex flex-col overflow-hidden rounded-xl border border-card-border bg-card-bg">
              {/* The board's corner, faded out at the foot so a cropped board reads as cropped. */}
              <div inert aria-hidden className="relative h-[232px] overflow-hidden border-b border-card-border bg-background/60 p-2.5">
                <ShowcaseBoardView board={board} size="card" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-b from-transparent to-card-bg" />
              </div>
              <div className="flex flex-1 flex-col gap-1 px-4 pb-3.5 pt-3">
                <div className="flex items-center gap-2">
                  <b className="text-[14.5px] font-semibold">{m.label}</b>
                  {NEW.has(m.key) && (
                    <span className="rounded bg-gold/15 px-1.5 py-px text-[10px] font-bold text-gold-light">New</span>
                  )}
                </div>
                <span className="block text-[12.5px] leading-[1.5] text-text-muted">{LINES[m.key] ?? m.blurb.split('. ')[0]}</span>
                <span className="mt-auto pt-1.5 text-[12px] text-text-dim">
                  {board.source === 'real' && board.href ? (
                    <ClanLink href={board.href} className="flex min-w-0 items-center gap-2 text-gold/90 hover:text-gold-light">
                      {/* The clan's own logo, as on its home; the crest when it has none. */}
                      {board.clanSlug ? <ClanCrest slug={board.clanSlug} name={board.clanName} logoUrl={board.clanLogoUrl} size={18} rounded="rounded" className="shrink-0 text-[9px]" /> : null}
                      <span className="truncate">{board.name}, {board.clanName}</span>
                    </ClanLink>
                  ) : (
                    'Sample board'
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[13px]">
        <ClanLink href="/guide/formats" className="text-gold hover:text-gold-light">
          How each format plays
        </ClanLink>
      </p>
    </>
  );
}
