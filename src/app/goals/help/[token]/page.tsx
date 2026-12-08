import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { isApexHost } from '@/lib/apexHost';
import { goalBoardPage } from '@/lib/goalBoardView';
import { goalBoardOfHelperToken, isGoalHelper } from '@/lib/goalHelpers';
import JoinHelpers from './JoinHelpers';

export const metadata: Metadata = { title: 'Help run a goals board', robots: { index: false } };

export default async function JoinHelpersPage({ params }: { params: Promise<{ token: string }> }) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const { token } = await params;
  const eventId = await goalBoardOfHelperToken(token);
  const page = eventId ? await goalBoardPage(eventId, { live: false }) : null;
  const session = await verifyUser();
  const already = !!page && !!session && (await isGoalHelper(page.eventId, session.userId));

  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <div className="flex items-center gap-2.5">
        <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
        <h1 className="display text-2xl font-semibold">{page ? `Help run ${page.rsn}'s board` : 'Help run a goals board'}</h1>
      </div>
      {!page ? (
        <p className="mt-4 text-[15px] text-text-muted">This helper link was replaced or doesn&apos;t exist. Ask the board&apos;s owner for a new one.</p>
      ) : (
        <>
          <p className="mt-3 text-[15px] text-text-muted">
            {page.rsn} asked you to help with <span className="font-semibold text-foreground">{page.name}</span>. As a helper you can add and edit goals, tick off the
            ones done by hand, set dates and hide cheers. Only {page.rsn} can delete the board or change who helps.
          </p>
          <div className="mt-6 rounded-xl border border-card-border bg-card-bg p-5">
            {!session ? (
              <a href={`/login?next=/goals/help/${token}`} /* clan-prefix: platform */ className="inline-block rounded-xl bg-gold px-4 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light">
                Sign in with Discord to help
              </a>
            ) : already ? (
              <p className="text-sm text-text-muted">
                You already help on this board.{' '}
                <a href={`/goals/${page.eventId}`} /* clan-prefix: platform */ className="font-semibold text-gold hover:text-gold-light">
                  Open the board
                </a>
              </p>
            ) : (
              <JoinHelpers token={token} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
