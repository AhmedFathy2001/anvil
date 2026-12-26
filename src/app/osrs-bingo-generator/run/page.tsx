import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { verifyUser } from '@/lib/auth';
import { decodeBoard, encodeBoard } from '@/lib/boardGen/code';
import { boardName, KINDS } from '@/lib/boardGen/kinds';
import { publicPool } from '@/lib/boardGen/publicPool';
import { atLeast } from '@/lib/clanRoles';
import { isApexHost } from '@/lib/clanContext';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { clansOfPerson } from '@/lib/myClans';
import { PLANS } from '@/lib/plans';
import { signInHref } from '@/lib/whatsNew';
import { CopyForStaff, KeepBoard } from './RunClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Where are you playing it?', robots: { index: false, follow: false } };

const ROW = 'flex min-h-16 items-center justify-between gap-4 rounded-xl border border-card-border bg-card-bg px-4 py-3 transition-colors hover:border-gold/60';

/**
 * "Run this as an event": which clan plays the generated board. Staff who can make events go straight to
 * New event with it filled in; a member gets a link for their staff; anybody else sets up a clan or a
 * creator space, and the board waits in a cookie until their first New event.
 */
export default async function RunBoardPage({ searchParams }: { searchParams: Promise<{ b?: string | string[] }> }) {
  if (!isApexHost((await headers()).get('host'))) notFound();
  const { b } = await searchParams;
  const board = decodeBoard(typeof b === 'string' ? b : null, publicPool());
  if (!board) redirect('/osrs-bingo-generator'); // clan-prefix: platform -- apex-only page
  const code = encodeBoard(board);
  const session = await verifyUser();
  if (!session) redirect(signInHref(`/osrs-bingo-generator/run?b=${code}`)); // clan-prefix: platform -- apex-only page

  const mine = await clansOfPerson(session.playerId, session.userId);
  const canRun = mine.filter((c) => c.staff && atLeast(c.role, 'admin'));
  const others = mine.filter((c) => !canRun.includes(c) && c.clanKind === 'clan' && (c.staff || c.seat === 'member'));
  const newEvent = (c: { slug: string; clanKind: string }) => clanPathOf({ slug: c.slug, kind: c.clanKind }, `/admin/events/new?format=${board.kind}&board=${code}`);
  const kindName = board.kind === 'classic' ? 'Classic bingo' : KINDS[board.kind].name;
  const tiles = board.slots.filter((s) => s.kind === 'dealt').length;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:py-14">
      <KeepBoard code={code} />
      <ClanLink href={`/osrs-bingo-generator?b=${code}`} className="text-sm text-gold hover:text-gold-light">Back to the board</ClanLink>
      <h1 className="display mt-3 text-3xl font-semibold">Where are you playing it?</h1>
      <p className="mt-2 text-text-muted">Your {boardName(board)} is kept{board.grid && `, with ${tiles === board.slots.length ? `all ${tiles}` : tiles} tiles`}. Nobody sees it until you say so.</p>
      <div className="mt-6 grid gap-2.5">
        {canRun.map((c) => (
          <ClanLink key={c.id} href={newEvent(c)} className={ROW}>
            <span><b className="block">{c.name}</b><span className="text-sm text-text-muted">{c.clanKind === 'creator' ? 'Your creator space' : 'You run events here'}</span></span>
            <span className="text-gold">Choose</span>
          </ClanLink>
        ))}
        {others.map((c) => (
          <div key={c.id} className={ROW}>
            <span><b className="block">{c.name}</b><span className="text-sm text-text-muted">An owner or admin has to run it. Send them this board.</span></span>
            <CopyForStaff path={newEvent(c)} />
          </div>
        ))}
        <ClanLink href="/clans/new" className={ROW}>
          <span><b className="block">A clan that is not here yet</b><span className="text-sm text-text-muted">Set it up first, free for up to {PLANS.free.memberCap ?? 50} members. Then pick {kindName} in New event and this board is filled in.</span></span>
          <span className="text-gold">Set up</span>
        </ClanLink>
        {!canRun.some((c) => c.clanKind === 'creator') && (
          <ClanLink href="/host" className={ROW}>
            <span><b className="block">My stream or community</b><span className="text-sm text-text-muted">No in-game clan needed. Then pick {kindName} in New event and this board is filled in.</span></span>
            <span className="text-gold">Set up</span>
          </ClanLink>
        )}
      </div>
    </div>
  );
}
