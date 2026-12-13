import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import BetaTag from '@/components/BetaTag';
import { verifyUser } from '@/lib/auth';
import { getObsView } from '@/lib/reelObsStore';
import ObsSetupClient from './ObsSetupClient';
import { requireRecording } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Set up OBS clips', robots: { index: false } };

/**
 * OBS clips, step by step, beside Anvil Reel's own panel: each step ticks as Reel reports OBS's state
 * (POST /api/reel/status), so somebody following along on a second screen sees it happen.
 */
export default async function ReelObsPage() {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const session = await verifyUser();
  if (!session?.userId) redirect(`/login?return=${encodeURIComponent('/reel/obs')}`);
  const view = await getObsView(session.userId);
  return (
    <main className="max-w-lg mx-auto px-4 py-12">
      <div className="border border-card-border rounded-xl p-6 bg-card-bg space-y-4">
        <h1 className="text-xl font-bold text-gold flex items-center gap-2">
          <span className="w-1 h-5 bg-gold rounded-full" /> Set up OBS clips
          <BetaTag />
        </h1>
        <p className="text-sm text-text-muted">
          Open RuneLite with Anvil Reel signed in. Each step ticks here as Reel sees it done, and Reel&rsquo;s side panel shows the same steps.
        </p>
        <ObsSetupClient initial={view} />
      </div>
    </main>
  );
}
