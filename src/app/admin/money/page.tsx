import { redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';
import { verifyFeeCollector } from '@/lib/auth';
import CofferSection from '../coffer/CofferSection';
import FeesSection from '../fees/FeesSection';

export const dynamic = 'force-dynamic';

/**
 * Money: the clan's coffer and every board's entry fees, on one page.
 *
 * They were two pages under a "Money" menu with two children, for one job (the treasurer's) behind
 * one gate (verifyFeeCollector). Each section says nothing when it does not apply: the coffer is off,
 * fees are off, or this is a creator space with no coffer. The old addresses forward here.
 */
export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ pot?: string }> }) {
  const session = await verifyFeeCollector();
  if (!session) redirect(await clanHref('/admin'));
  const { pot } = await searchParams;
  return (
    <div className="space-y-12">
      <header>
        <h1 className="text-2xl font-bold mb-1 flex items-center gap-2">
          <span className="w-1 h-6 bg-gold rounded-full" />
          Money
        </h1>
        <p className="text-sm text-text-muted">The clan&apos;s coffer, and every board still holding entry fees.</p>
      </header>
      <section id="coffer" className="scroll-mt-24">
        <CofferSection potParam={pot} />
      </section>
      <section id="fees" className="scroll-mt-24">
        <FeesSection />
      </section>
    </div>
  );
}
