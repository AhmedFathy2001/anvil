import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { isApexHost } from '@/lib/apexHost';
import { goalBoardsOf, goalViewer, verifiedCharactersOf } from '@/lib/goalBoards';
import { goalDeadlineText } from '@/lib/goalBoardRules';
import { WORLD_MODES } from '@/lib/worldModes';
import { versusBoardsJoined } from '@/lib/goalVersus';
import BoardsToWatch from './BoardsToWatch';
import NewGoalBoard from './NewGoalBoard';

export const metadata: Metadata = { title: 'Goals boards', robots: { index: false } };

/** Modes a goals board may count on: the long-running ones a person plays a character on. */
const GOAL_MODES = ['hardcore', 'leagues', 'deadman', 'seasonal-deadman', 'fresh-start', 'grid-master'];

/** ?for=<name>: staff making a board for that character, from /staff. */
export default async function GoalsPage({ searchParams }: { searchParams: Promise<{ for?: string | string[] }> }) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const session = await verifyUser();
  const modes = WORLD_MODES.filter((m) => GOAL_MODES.includes(m.key)).map((m) => ({ key: m.key, label: m.label }));

  if (!session) {
    return (
      <Shell>
        <div className="mt-6 rounded-xl border border-card-border bg-card-bg p-5">
          <p className="text-sm text-text-muted">Sign in and verify your character to make a goals board.</p>
          <a href="/login?next=/goals" /* clan-prefix: platform */ className="mt-4 inline-block rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
            Sign in
          </a>
        </div>
        <BoardsToWatch />
      </Shell>
    );
  }

  const staff = (await goalViewer(session)).isPlatformStaff;
  const wanted = (await searchParams).for;
  const forName = staff && typeof wanted === 'string' ? wanted.trim().slice(0, 12) : null;
  const characters = session.playerId ? await verifiedCharactersOf(session.playerId) : [];
  const joined = await versusBoardsJoined(characters.map((c) => c.id));
  const boards = await Promise.all(
    characters.map(async (c) => ({ ...c, boards: [...(await goalBoardsOf(c.id)), ...joined.filter((j) => j.accountId === c.id)] })),
  );

  return (
    <Shell>
      {characters.length === 0 && !staff ? (
        <div className="mt-6 rounded-xl border border-card-border bg-card-bg p-5">
          <p className="text-sm text-text-muted">
            A goals board belongs to one character, so verify yours first. Your settings page shows how.
          </p>
          <a href="/settings" /* clan-prefix: platform */ className="mt-4 inline-block rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
            Verify a character
          </a>
        </div>
      ) : (
        <div className="mt-6 rounded-xl border border-card-border bg-card-bg p-5">
          <h2 className="font-semibold">New board</h2>
          <div className="mt-4">
            <NewGoalBoard characters={characters} modes={modes} staff={staff} forName={forName} />
          </div>
        </div>
      )}

      {boards.some((c) => c.boards.length > 0) && (
        <section className="mt-8" aria-labelledby="goals-list">
          <h2 id="goals-list" className="text-lg font-semibold">
            Your boards
          </h2>
          {boards
            .filter((c) => c.boards.length > 0)
            .map((c) => (
              <div key={c.id} className="mt-4">
                <p className="text-sm font-semibold text-gold">{c.rsn}</p>
                <ul className="mt-2 space-y-2">
                  {c.boards.map((b) => (
                    <li key={b.id}>
                      <a
                        href={`/goals/${b.id}`} /* clan-prefix: platform */
                        className="flex items-center justify-between rounded-xl border border-card-border bg-card-bg px-4 py-3 hover:border-gold/40"
                      >
                        <span className="font-medium">{b.name}</span>
                        <span className="text-[13px] text-text-dim">{goalDeadlineText(b.endDate, b.forceEndedAt)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </section>
      )}
      <BoardsToWatch />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex items-center gap-2.5">
        <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
        <h1 className="display text-2xl font-semibold">Goals boards</h1>
      </div>
      <p className="mt-2 text-[15px] text-text-muted">
        Your own goals for one character, tracked by the plugin like any board. Give it an end date or let it run until you&rsquo;re done.
      </p>
      {children}
    </div>
  );
}
