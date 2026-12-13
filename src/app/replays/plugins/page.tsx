import type { Metadata } from 'next';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import { verifyUser } from '@/lib/auth';
import { CAN_WRITE, platformActor } from '@/lib/platformAccess';
import { listPluginRequests } from '@/lib/pluginRequests';

import PluginRequestsClient from './PluginRequestsClient';
import { requireRecording } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Plugin requests for replays', robots: { index: false } };

/**
 * The plugin request queue (lib/pluginRequests): which RuneLite plugins people want to see in replays
 * and live streams, most votes first. Signed in only. Staff set where each stands from here.
 */
export default async function PluginRequestsPage() {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-16 text-center">
        <h1 className="display display-lg text-[clamp(1.7rem,4vw,2.2rem)] font-semibold">Plugin requests</h1>
        <p className="mx-auto mt-3 max-w-[52ch] text-text-muted">
          Tell us which RuneLite plugins you want to see in replays and live streams, and vote for what others asked for. Sign in to take part.
        </p>
        <ClanLink href="/login?return=%2Freplays%2Fplugins" className="mt-6 inline-block rounded-lg bg-gold px-4 py-2 font-semibold text-brown-dark transition-colors hover:bg-gold-light">
          Sign in
        </ClanLink>
      </div>
    );
  }
  const [requests, staff] = await Promise.all([
    listPluginRequests(session.userId).catch((e: unknown) => {
      console.error('[plugin-requests] list', e);
      return [];
    }),
    // Only staff who can write set statuses (the PATCH route refuses the rest).
    platformActor(CAN_WRITE).catch(() => null),
  ]);
  return (
    <div className="mx-auto w-full max-w-3xl" data-testid="plugin-requests">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
          <span className="h-7 w-1 rounded-full bg-gold" />
          Plugin requests
        </h1>
        <BetaTag />
        <ClanLink href="/replays" className="ml-auto text-sm text-text-muted hover:text-gold">
          Your replays
        </ClanLink>
      </div>
      <p className="mb-6 max-w-[70ch] text-sm text-text-muted">
        Replays and live streams redraw your game from what the plugin records, so other RuneLite plugins&rsquo; overlays only show once we add them. Ask for the ones you
        miss and vote for the rest. The most wanted go first.
      </p>
      <PluginRequestsClient initial={requests} staff={!!staff} />
    </div>
  );
}
