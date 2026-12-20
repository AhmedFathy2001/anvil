import ClanCrest from '@/components/ClanCrest';
import ClanLink from '@/components/ClanLink';
import ThingIcon from '@/components/ThingIcon';
import HeroTabs from '@/components/landing/HeroTabs';
import ShowcaseBoardView from '@/components/landing/ShowcaseBoardView';
import { EVENT_MODES, type EventMode } from '@/lib/eventModes';
import { gridDims } from '@/lib/gridDims';
import { sampleBoard } from '@/lib/landingSamples';
import { agoWords, leadTeam } from '@/lib/landingShowcaseRules';
import type { RecentCompletion, ShowcaseBoard, ShowcaseSet } from '@/lib/landingShowcaseTypes';

/**
 * The product, doing the one thing worth promising: a real board on Anvil, as its clan sees it.
 *
 * REAL BOARDS, REAL TICKS. Each tab is a public event (lib/landingShowcase picks running first, then
 * the most recently finished, with enough done to look played), drawn with the component its own
 * page uses, and under it the latest completions on it. Names only for characters on Anvil. When no
 * public board qualifies, the same component draws a sample, and says so.
 *
 * Server component: the boards render here; HeroTabs only switches which one shows.
 */
export default function HeroShowcase({ showcase, nowMs }: { showcase: ShowcaseSet; nowMs: number }) {
  const real = showcase.heroModes.map((m) => showcase.boards[m]!).filter(Boolean);
  const boards: ShowcaseBoard[] = real.length ? real : [sampleBoard('classic')];
  const label = (m: EventMode) => (m === 'classic' ? 'Bingo' : EVENT_MODES.find((x) => x.key === m)?.label ?? m);
  return (
    <div className="rounded-2xl border border-card-border bg-brown-dark/70 p-3.5 shadow-[0_24px_70px_-35px_rgba(0,0,0,0.95)] sm:p-4">
      <HeroTabs
        tabs={boards.map((b) => label(b.mode))}
        panels={boards.map((b) => (
          <Panel key={b.mode} board={b} recent={showcase.recent[b.mode] ?? []} nowMs={nowMs} />
        ))}
      />
    </div>
  );
}

function Panel({ board, recent, nowMs }: { board: ShowcaseBoard; recent: RecentCompletion[]; nowMs: number }) {
  const grid = !board.game && board.format !== 'tilerace' && !board.pointsMode;
  const leadId = leadTeam(board.completions);
  const lead = board.teams.length > 1 ? board.teams.find((t) => t.id === leadId) ?? null : null;
  const wide = grid && gridDims({ boardSize: board.boardSize, boardCols: board.boardCols }).cols > 5;
  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-center gap-2.5">
        {board.clanSlug ? (
          <ClanCrest slug={board.clanSlug} name={board.clanName} logoUrl={board.clanLogoUrl} size={28} rounded="rounded-md" />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{board.source === 'real' ? board.name : 'A sample board'}</div>
          <div className="truncate text-[12px] text-text-muted">
            {board.source === 'real' ? `${board.clanName}, ${board.status.toLowerCase()}` : 'No public board to show right now. Every clan builds its own.'}
            {lead && grid ? `. Showing ${lead.name}, in the lead.` : ''}
          </div>
        </div>
        {board.href && (
          <ClanLink href={board.href} className="shrink-0 text-[12.5px] font-medium text-gold hover:text-gold-light">
            Open the board
          </ClanLink>
        )}
      </div>

      {wide ? (
        <>
          <div className="hidden sm:block"><ShowcaseBoardView board={board} size="hero" /></div>
          <div className="sm:hidden"><ShowcaseBoardView board={board} size="phone" /></div>
        </>
      ) : (
        <ShowcaseBoardView board={board} size="hero" />
      )}

      {recent.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 text-[12px] font-medium text-text-muted">Latest on this board</div>
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {recent.slice(0, 3).map((r) => (
              <li key={r.id} className="flex items-center gap-2.5 rounded-lg border border-card-border bg-card-bg/80 px-2.5 py-1.5">
                {r.icon && (
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-background">
                    <ThingIcon src={r.icon} alt="" size={22} />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-[13px]">
                  <b className="font-semibold">{r.label}</b>
                  <span className="text-text-muted">
                    {r.player ? ` by ${r.player}, ` : ' for '}
                  </span>
                  <span aria-hidden className="mr-1 inline-block h-2 w-2 rounded-full align-[1px]" style={{ background: r.teamColor }} />
                  <span className="text-text-muted">{r.teamName}</span>
                </span>
                <span className="shrink-0 text-[11.5px] text-text-dim">{agoWords(r.at, nowMs)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
