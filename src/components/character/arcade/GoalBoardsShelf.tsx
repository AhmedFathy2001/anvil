import ClanLink from '@/components/ClanLink';

import { goalBoardsOf } from '@/lib/goalBoards';
import { goalBoardPage, type GoalBoardPage } from '@/lib/goalBoardView';
import { SectionHead } from './parts';

// A character's goals boards on its profile (lib/goalBoards): each board as a card of item slots,
// lit when done, with how far along it is. The board itself (/goals/<id>) is where they're edited,
// hyped and raced; this is the shop window for it.

const SHOWN_BOARDS = 3;
const SHOWN_SLOTS = 10;

export default async function GoalBoardsShelf({ accountId, owner }: { accountId: number; owner: boolean }) {
  const rows = await goalBoardsOf(accountId).catch(() => []);
  // Open boards first, newest first among them; finished ones after.
  const ordered = [...rows].reverse().sort((a, b) => Number(!!a.forceEndedAt) - Number(!!b.forceEndedAt));
  // The owner's live stream is looked up once, on the first board only.
  const boards = (
    await Promise.all(ordered.slice(0, SHOWN_BOARDS).map((r, i) => goalBoardPage(r.id, { live: i === 0 }).catch(() => null)))
  ).filter((b): b is GoalBoardPage => !!b && b.goals.length > 0);

  if (boards.length === 0) {
    if (!owner) return null;
    return (
      <section>
        <SectionHead title="Goal boards" />
        <ClanLink
          href="/goals" /* clan-prefix: platform -- goals boards live on the apex */
          className="flex items-center justify-between gap-4 rounded-2xl border border-dashed border-card-border px-5 py-4 text-sm text-text-muted hover:border-gold/50 hover:text-foreground"
        >
          <span>Set goals for this character: levels, kills, drops, log pages. Share the board or put it on stream.</span>
          <span className="shrink-0 font-semibold text-gold">Make a board</span>
        </ClanLink>
      </section>
    );
  }

  return (
    <section>
      <SectionHead title="Goal boards" aside={rows.length > SHOWN_BOARDS ? `${rows.length} boards` : undefined}>
        {/* Their own boards are on /goals; a visitor's /goals is the visitor's. */}
        {owner && (
          <ClanLink href="/goals" /* clan-prefix: platform -- goals boards live on the apex */ className="text-xs font-semibold text-gold hover:underline">
            Manage boards
          </ClanLink>
        )}
      </SectionHead>
      <div className="grid gap-3 lg:grid-cols-2">
        {boards.map((b, i) => (
          <BoardCard key={b.eventId} board={b} wide={boards.length === 1 || (boards.length === 3 && i === 0)} />
        ))}
      </div>
    </section>
  );
}

function BoardCard({ board, wide }: { board: GoalBoardPage; wide: boolean }) {
  const total = board.goals.length;
  const pct = total ? Math.round((board.doneCount / total) * 100) : 0;
  // Finished goals first so the lit slots lead, then the closest.
  const slots = [...board.goals].sort((a, b) => Number(b.done) - Number(a.done) || b.percent - a.percent).slice(0, wide ? SHOWN_SLOTS + 4 : SHOWN_SLOTS);
  const more = total - slots.length;
  const versus = board.versus.length > 1;
  const live = board.live[0] ?? null;
  return (
    <a
      href={`/goals/${board.eventId}`} /* clan-prefix: platform -- goals boards live on the apex */
      className={`arc-rise group relative block overflow-hidden rounded-2xl border border-card-border bg-[radial-gradient(120%_90%_at_0%_0%,rgba(212,160,23,0.08),transparent_60%),#15110e] p-4 transition-colors hover:border-gold/50 ${wide ? 'lg:col-span-2' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-black text-foreground group-hover:text-gold">{board.name}</h3>
        {live && (
          <span className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
            <i className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> Live on {live.platform === 'kick' ? 'Kick' : 'Twitch'}
          </span>
        )}
        {board.modes.map((m) => (
          <span key={m.key} className="rounded-md border border-card-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
            {m.label}
          </span>
        ))}
        <span className="ml-auto text-xs text-text-muted">{board.over ? 'Finished' : board.deadline}</span>
      </div>

      {versus ? (
        <div className="mt-1 text-xs text-text-muted">
          Head to head:{' '}
          {board.versus.map((v, i) => (
            <span key={v.teamId}>
              {i > 0 && ' against '}
              <span className="font-semibold" style={{ color: v.color ?? undefined }}>
                {v.name} {v.done}/{total}
              </span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-3 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-black/50">
          <div className="arc-fill h-full rounded-full bg-gradient-to-r from-[#b8860b] to-gold" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-sm font-black tabular-nums text-gold">
          {board.doneCount}/{total}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {slots.map((g) => (
          <span
            key={g.tileId}
            title={`${g.label}${g.done ? ', done' : g.percent > 0 ? `, ${g.percent}%` : ''}`}
            className={`relative flex h-11 w-11 items-center justify-center overflow-hidden rounded-lg border ${
              g.done
                ? 'border-gold/70 bg-[radial-gradient(circle_at_50%_45%,rgba(212,160,23,0.28),rgba(30,22,12,0.95)_72%)] shadow-[0_0_14px_-4px_rgba(212,160,23,0.7)]'
                : 'border-white/[0.07] bg-[#120e0a] shadow-[inset_0_2px_6px_rgba(0,0,0,0.7)]'
            }`}
          >
            {g.icon ? (
              // eslint-disable-next-line @next/next/no-img-element -- wiki sprites and uploads through our cache
              <img
                src={g.icon}
                alt=""
                loading="lazy"
                className={`h-[70%] w-[70%] object-contain ${g.icon.startsWith('/img/') ? '[image-rendering:pixelated]' : 'rounded'} ${g.done ? '' : 'opacity-60 saturate-[0.5]'}`}
              />
            ) : (
              <span className={`text-sm font-bold ${g.done ? 'text-gold' : 'text-white/25'}`}>{g.label.trim().charAt(0).toUpperCase()}</span>
            )}
            {!g.done && g.percent > 0 && (
              <i className="absolute inset-x-1 bottom-1 block h-[3px] overflow-hidden rounded-full bg-black/70">
                <i className="block h-full rounded-full bg-gold" style={{ width: `${g.percent}%` }} />
              </i>
            )}
          </span>
        ))}
        {more > 0 && (
          <span className="flex h-11 items-center px-2 text-xs font-semibold text-text-muted">and {more} more</span>
        )}
      </div>
    </a>
  );
}
