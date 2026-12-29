import AccountBadge from '@/app/members/AccountBadge';
import { rosterTypeLabel } from '@/lib/accountType';
import { listedBoards } from '@/lib/goalListing';

/** Goal boards their owners chose to show on Anvil (lib/goalListing): anyone may look, signed in or not. */
export default async function BoardsToWatch() {
  const boards = await listedBoards().catch(() => []);
  if (boards.length === 0) return null;
  return (
    <section className="mt-10" aria-labelledby="goals-watch">
      <h2 id="goals-watch" className="text-lg font-semibold">
        Boards to watch
      </h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {boards.map((b) => {
          const pct = b.goals ? Math.round((b.done / b.goals) * 100) : 0;
          const type = b.type && b.type !== 'normal' ? rosterTypeLabel(b.type) : null;
          return (
            <li key={b.id}>
              <a href={`/goals/${b.id}`} /* clan-prefix: platform */ className="flex h-full flex-col rounded-xl border border-card-border bg-card-bg px-4 py-3 hover:border-gold/40">
                <span className="flex items-center gap-1.5">
                  <AccountBadge type={b.type} />
                  <span className="min-w-0 truncate font-semibold text-gold">{b.rsn}</span>
                  {b.live && <span className="ml-auto shrink-0 rounded bg-accent-red px-1.5 py-0.5 text-[11px] font-semibold text-white">Live</span>}
                </span>
                {type && <span className="text-[12px] text-text-muted">{type}</span>}
                <span className="mt-1 break-words text-sm">{b.name}</span>
                <span className="mt-auto flex items-center gap-3 pt-3">
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-brown-light" aria-hidden>
                    <span className="block h-full rounded-full bg-gold" style={{ width: `${pct}%` }} />
                  </span>
                  <span className="shrink-0 text-[12px] tabular-nums text-text-muted">
                    {b.done} of {b.goals} done
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
