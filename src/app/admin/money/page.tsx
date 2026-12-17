import { redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';
import { verifyFeeCollector } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import FeesSection from '../fees/FeesSection';

export const dynamic = 'force-dynamic';

/**
 * Money: the clan's coffer and every board's entry fees, on one page.
 *
 * They were two pages under a "Money" menu with two children, for one job (the treasurer's) behind
 * one gate (verifyFeeCollector). Each section says nothing when it does not apply: the coffer is off,
 * fees are off, or this is a creator space with no coffer. The old addresses forward here.
 *
 * A clan runs its money from its Coffer page now (app/coffer), so this forwards there, ?pot= and the
 * #section kept. A creator space has no coffer page: its entry fees stay here.
 */
export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ pot?: string }> }) {
  const session = await verifyFeeCollector();
  if (!session) redirect(await clanHref('/admin'));
  const { pot } = await searchParams;
  if (!isCreatorSpace(await requireClan())) redirect(await clanHref(pot ? `/coffer?pot=${encodeURIComponent(pot)}` : '/coffer'));
  return (
    <div className="space-y-12">
      <header>
        <h1 className="text-2xl font-bold mb-1 flex items-center gap-2">
          <span className="w-1 h-6 bg-gold rounded-full" />
          Money
        </h1>
        <p className="text-sm text-text-muted">Every board still holding entry fees.</p>
      </header>
      <section id="fees" className="scroll-mt-24">
        <FeesSection />
      </section>
    </div>
  );
}
