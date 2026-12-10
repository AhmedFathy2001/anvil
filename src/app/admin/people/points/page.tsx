import { redirect } from 'next/navigation';

import PointsAdmin from '@/components/PointsAdmin';
import { verifyUser } from '@/lib/auth';
import { clanPrefix } from '@/lib/clanContext';
import { holdsModeratorTier } from '@/lib/clanRoles';
import { creatorAway } from '@/lib/creatorGuard';

export const dynamic = 'force-dynamic';

/** Clan points and splits (lib/clanPoints): settings for admins, awards and the ledger for staff. */
export default async function PointsPage() {
  await creatorAway('/admin/people/points');
  if (!holdsModeratorTier(await verifyUser())) redirect(`${await clanPrefix()}/admin/people`);
  return (
    <div className="max-w-5xl">
      <p className="mb-4 text-sm text-text-muted">
        One number for being part of the clan: turning up, and helping others. Ranks can ask for it. Stats can’t buy it, and money never does. Splits count once the people
        named confirm them.
      </p>
      <PointsAdmin />
    </div>
  );
}
