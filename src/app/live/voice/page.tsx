import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import VoicePage from '@/components/voice/VoicePage';
import { verifyUser } from '@/lib/auth';
import { requireRecording } from '@/lib/recordingSwitch';
import { voiceOn } from '@/lib/voice/voiceDropped';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Voice', robots: { index: false } };

/**
 * The voice page (lib/voice): kept open beside the game, it adds the streamer's mic and, if they
 * turn it on, their PC audio to their live stream and to the session they record. Signed in only.
 */
export default async function LiveVoicePage() {
  // Voice is dropped (lib/voice/voiceDropped): the page is not there. Its code and data stay.
  if (!voiceOn()) notFound();
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const viewer = await verifyUser().catch(() => null);
  if (!viewer?.userId) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">Sign in to add your voice</h1>
        <p className="mt-2 text-sm text-text-muted">This page adds your mic to your live stream and recorded sessions. Sign in with the account your plugin uses.</p>
        <ClanLink href="/login?return=%2Flive%2Fvoice" className="mt-6 inline-block text-sm text-gold hover:underline">
          Sign in
        </ClanLink>
      </main>
    );
  }
  return <VoicePage />;
}
