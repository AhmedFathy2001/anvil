import RanksAdmin from '@/components/RanksAdmin';
import { creatorAway } from '@/lib/creatorGuard';

export const dynamic = 'force-dynamic';

/** Rank-ups (lib/rankLadders): ladders, what each rank needs, and the weekly review. Admins. */
export default async function RanksPage() {
  await creatorAway('/admin/people/ranks');
  // The People tabs above carry the title and the line about it.
  return (
    <div className="max-w-5xl">
      <p className="mb-4 text-sm text-text-muted">
        Once a week Anvil lists who is ready, who needs a staff check, and who has stopped meeting a rank’s keep rules. Members see their own progress on the clan
        home. Nobody is told anything until you approve.
      </p>
      <RanksAdmin />
    </div>
  );
}
