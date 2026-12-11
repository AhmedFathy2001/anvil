import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { resolveClanBySlug } from '@/lib/clanContext';
import { loadSheet } from '@/lib/clanTrialsDb';
import TrialClient from './TrialClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const clan = await resolveClanBySlug((await params).slug);
  return { title: clan ? `${clan.name} trial` : 'Trial', robots: { index: false } };
}

// A trial to join a clan (lib/clanTrials), for the applicant: the whole checklist, then their raids.
export default async function TrialPage({ params }: { params: Promise<{ slug: string }> }) {
  const clan = await resolveClanBySlug((await params).slug);
  if (!clan || clan.platformHidden) notFound();
  const sheet = await loadSheet(clan.id);
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      {sheet.on ? (
        <TrialClient slug={clan.slug} />
      ) : (
        <p className="text-text-muted">{clan.name} isn’t taking trials on Anvil right now.</p>
      )}
    </main>
  );
}
