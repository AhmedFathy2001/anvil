import { redirect } from 'next/navigation';
import { and, count, eq, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { submissions, tiles } from '@/db/schema';
import { verifyAdminOrModerator } from '@/lib/auth';
import { clanHref } from '@/lib/clanPath';
import { requireEventForPage } from '@/lib/eventScope';
import { idParam } from '@/lib/routeIds';
import ProofFeedClient from '@/app/admin/proofs/[eventId]/ProofFeedClient';

export const dynamic = 'force-dynamic';

/**
 * The board's Proofs tab: every proof, flagged or not, in one list. It opens on the flagged ones when
 * any wait for a look (they count already; "Looks fine" keeps one, "Remove" takes the credit back),
 * and the filter shows the rest. Overview only says how many wait and links here.
 */
export default async function EventProofsPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ team?: string; tile?: string }>;
}) {
  const id = idParam((await params).eventId);
  // From a team's page or a tile's panel: start on that team's or tile's proofs, flagged or not.
  const sp = await searchParams;
  const pickId = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : null);
  const teamId = pickId(sp.team);
  const tileId = pickId(sp.tile);
  // Whose event is this? Ids are global and this one came from the URL.
  await requireEventForPage(id);
  // Same tier as removing a proof; a board-only editor or treasurer goes back to the board.
  if (!(await verifyAdminOrModerator())) redirect(await clanHref(`/admin/events/${id}`));
  const [row] = await db
    .select({ n: count() })
    .from(submissions)
    .innerJoin(tiles, eq(tiles.id, submissions.tileId))
    .where(and(eq(tiles.eventId, id), isNotNull(submissions.flaggedReason)));
  const filtered = teamId != null || tileId != null;
  return (
    <ProofFeedClient
      eventId={id}
      initialFlag={!filtered && (row?.n ?? 0) > 0 ? 'flagged' : 'all'}
      initialTeamId={teamId}
      initialTileId={tileId}
    />
  );
}
