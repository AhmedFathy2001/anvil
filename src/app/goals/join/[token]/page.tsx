import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { isApexHost } from '@/lib/apexHost';
import { goalBoardPage } from '@/lib/goalBoardView';
import { verifiedCharactersOf } from '@/lib/goalBoards';
import { versusInvite } from '@/lib/goalVersus';
import JoinVersus from './JoinVersus';

export const metadata: Metadata = { title: 'Goals challenge', robots: { index: false } };

export default async function JoinVersusPage({ params }: { params: Promise<{ token: string }> }) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const { token } = await params;
  const board = await versusInvite(token);
  const page = board ? await goalBoardPage(board.event.id, { live: false }) : null;
  const session = await verifyUser();
  const characters = session?.playerId ? (await verifiedCharactersOf(session.playerId)).filter((c) => c.id !== board?.accountId) : [];

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex items-center gap-2.5">
        <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
        <h1 className="display text-2xl font-semibold">{page ? `${page.rsn} challenges you` : 'Goals challenge'}</h1>
      </div>
      {!page ? (
        <p className="mt-4 text-[15px] text-text-muted">This invite has been used or is no longer open.</p>
      ) : (
        <>
          <p className="mt-2 text-[15px] text-text-muted">
            A race to {page.goals.length === 1 ? 'one goal' : `${page.goals.length} goals`} on <span className="font-semibold text-foreground">{page.name}</span>. {page.deadline}. It
            starts for both of you the moment you accept; the plugin tracks it like any board.
          </p>
          <ul className="mt-5 space-y-1.5">
            {page.goals.map((g) => (
              <li key={g.tileId} className="flex items-center gap-2.5 rounded-lg border border-card-border bg-card-bg px-3 py-2 text-sm">
                {g.icon && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={g.icon} alt="" className="h-6 w-6 object-contain" loading="lazy" />
                )}
                {g.label}
              </li>
            ))}
          </ul>
          <div className="mt-6 rounded-xl border border-card-border bg-card-bg p-5">
            {!session ? (
              <a href={`/login?next=/goals/join/${token}`} /* clan-prefix: platform */ className="inline-block rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
                Sign in to accept
              </a>
            ) : characters.length === 0 ? (
              <p className="text-sm text-text-muted">
                You need a verified character to race with.{' '}
                <a href="/settings" /* clan-prefix: platform */ className="text-gold hover:text-gold-light">
                  Verify one
                </a>
                , then come back to this link.
              </p>
            ) : (
              <JoinVersus token={token} characters={characters} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
