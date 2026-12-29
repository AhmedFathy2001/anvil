import { redirect } from 'next/navigation';

import GuideLink from '@/components/GuideLink';
import PointsAdmin from '@/components/PointsAdmin';
import RanksPointsTabs from '@/components/ranks/RanksPointsTabs';
import { verifyUser } from '@/lib/auth';
import { clanPrefix } from '@/lib/clanContext';
import { atLeast, holdsModeratorTier } from '@/lib/clanRoles';
import { creatorAway } from '@/lib/creatorGuard';

export const dynamic = 'force-dynamic';

/**
 * RANKS & POINTS. Ranks: one list of the in-game ranks, each with what it gets and how to earn it
 * (components/ranks/RanksPanel). Points: clan points and drop splits. The moderator tier sees Points;
 * ranks are for admins (their APIs ask again). /guide/ranks-points explains the page. The old
 * /admin/people/points and /admin/people/ranks redirect here.
 */
export default async function RanksPointsPage() {
  await creatorAway('/admin/people/ranks-points');
  const session = await verifyUser();
  if (!holdsModeratorTier(session)) redirect(`${await clanPrefix()}/admin/people`);
  return (
    <div className="max-w-5xl">
      {atLeast(session?.role, 'admin') ? <RanksPointsTabs /> : <PointsAdmin />}
      <p className="mt-5">
        <GuideLink href="/guide/ranks-points">How ranks and points work</GuideLink>
      </p>
    </div>
  );
}
