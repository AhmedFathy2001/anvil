import RanksAdmin from '@/components/RanksAdmin';
import { creatorAway } from '@/lib/creatorGuard';

export const dynamic = 'force-dynamic';

/** Rank-ups (lib/rankLadders): ladders, what each rank needs, and the weekly review. Admins. */
export default async function RanksPage() {
  await creatorAway('/admin/people/ranks');
  return (
    <div className="max-w-5xl">
      <header className="mb-6">
        <h1 className="mb-1 text-2xl font-bold text-gold sm:text-3xl">Rank-ups</h1>
        <p className="text-sm text-text-muted">
          Say what each rank needs. Once a week Anvil lists who is ready, who needs a staff check, and who has stopped meeting a rank’s keep rules. Members see
          their own progress on the clan home. Nobody is told anything until you approve.
        </p>
      </header>
      <RanksAdmin />
    </div>
  );
}
