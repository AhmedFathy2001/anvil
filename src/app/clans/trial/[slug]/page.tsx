import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { resolveClanBySlug } from '@/lib/clanContext';
import { clanVisibilityOf } from '@/lib/clanVisibility';
import { verifyUser } from '@/lib/auth';
import { loadSheet, trialGateFor } from '@/lib/clanTrialsDb';
import TrialClient from './TrialClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const clan = await resolveClanBySlug((await params).slug);
  // Only a public clan's name goes in the tab title: a members-only one's is not for outsiders.
  const named = clan && !clan.platformHidden && clanVisibilityOf(clan.visibility) === 'public';
  return { title: named ? `${clan.name} trial` : 'Trial', robots: { index: false } };
}

// A trial to join a clan (lib/clanTrials), for the applicant: the whole checklist, then their raids.
export default async function TrialPage({ params }: { params: Promise<{ slug: string }> }) {
  const clan = await resolveClanBySlug((await params).slug);
  if (!clan || clan.platformHidden) notFound();
  // The same gate as the API (lib/clanTrials trialGate): no page for a clan they may not address.
  const session = await verifyUser();
  const gate = await trialGateFor(clan, { playerId: session?.playerId, userId: session?.userId });
  if (gate === 'hidden') notFound();
  const sheet = await loadSheet(clan.id);
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      {gate === 'open' && sheet.on ? (
        <TrialClient slug={clan.slug} />
      ) : (
        <p className="text-text-muted">{clan.name} isn’t taking trials on Anvil right now.</p>
      )}
    </main>
  );
}
