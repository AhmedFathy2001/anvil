import type { Metadata } from 'next';

import ClanLink from '@/components/ClanLink';
import RecordingComingSoon from '@/components/RecordingComingSoon';
import StudioNav from '@/components/watch/StudioNav';
import { StudioStatsCard } from '@/components/watch/StudioStatsCards';
import WatchHeader from '@/components/watch/WatchHeader';
import { verifyUser } from '@/lib/auth';
import { emissionSettingsView } from '@/lib/emissionSettings';
import { recordingOn } from '@/lib/recordingSwitch';
import { studioStats } from '@/lib/studioStats';

import StudioSettingsPanel from './StudioSettingsPanel';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your studio settings', robots: { index: false } };

const ROW = 'flex flex-wrap items-center justify-between gap-3 border-t border-card-border/60 pt-3 first:border-t-0 first:pt-0';
const LINK = 'inline-flex min-h-9 items-center rounded-lg border border-card-border px-3 py-1 text-xs text-foreground transition-colors hover:border-gold/50 hover:text-gold';

/**
 * Your studio, the settings side: Live settings and Auto-clips (what used to be Clips under Settings, Posts & alerts),
 * Stream stats and Your channel. Each is a card the rail jumps to. Your content is /replays.
 */
export default async function StudioSettingsPage() {
  const session = await verifyUser().catch(() => null);
  // The recording module is off for this viewer (lib/recordingSwitch): coming soon.
  if (!(await recordingOn(session?.userId ?? null))) return <RecordingComingSoon title="Your studio" />;
  if (!session?.userId) {
    return (
      <div className="mx-auto w-full max-w-5xl">
        <WatchHeader active="studio" />
        <div className="mx-auto w-full max-w-3xl px-4 py-16 text-center">
          <p className="text-text-muted">Sign in to see your studio settings.</p>
          <ClanLink href="/login?return=%2Freplays%2Fsettings" className="mt-6 inline-block rounded-lg bg-gold px-4 py-2 font-semibold text-brown-dark transition-colors hover:bg-gold-light">
            Sign in
          </ClanLink>
        </div>
      </div>
    );
  }
  const [view, stats] = await Promise.all([
    session.playerId ? emissionSettingsView(session.userId, session.playerId).catch(() => null) : Promise.resolve(null),
    studioStats(session.userId).catch((e: unknown) => {
      console.error('[studio] stats', e);
      return null;
    }),
  ]);
  return (
    <div className="mx-auto w-full max-w-6xl" data-testid="studio-settings">
      <div className="mb-6">
        <WatchHeader active="studio" />
      </div>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        <StudioNav active="live" />
        <main className="grid min-w-0 flex-1 gap-5">
          {view && view.accounts.length > 0 ? (
            <StudioSettingsPanel initial={view} />
          ) : (
            <p className="rounded-xl border border-dashed border-card-border px-4 py-5 text-sm text-text-muted">
              Link a character to the Anvil plugin first. Live settings and Auto-clips follow your character.
            </p>
          )}
          {stats && <StudioStatsCard stats={stats} />}
          <section id="channel" aria-labelledby="channel-h" className="scroll-mt-20 rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5">
            <h2 id="channel-h" className="flex items-center gap-2 text-lg font-bold">
              <span className="h-5 w-1 rounded-full bg-gold" />
              Your channel
            </h2>
            <p className="mb-4 mt-1 text-[13px] text-text-muted">Stream with a camera somewhere else? Link your channel and viewers pick your video, the Anvil game view, or both.</p>
            <div className="grid gap-3">
              <div className={ROW}>
                <div>
                  <p className="text-sm font-medium">Linked channel</p>
                  <p className="text-[12px] text-text-muted">Shows as live on Anvil when you go live there.</p>
                </div>
                <ClanLink href="/settings/connections" className={LINK}>
                  Link a channel
                </ClanLink>
              </div>
              <div className={ROW}>
                <div>
                  <p className="text-sm font-medium">Stream tools</p>
                  <p className="text-[12px] text-text-muted">An OBS overlay, chat commands and the Twitch panel.</p>
                </div>
                <ClanLink href="/settings/account#stream-tools" className={LINK}>
                  Open stream tools
                </ClanLink>
              </div>
              <div className={ROW}>
                <div>
                  <p className="text-sm font-medium">Recording with OBS</p>
                  <p className="text-[12px] text-text-muted">Set up OBS so clips come with video.</p>
                </div>
                <ClanLink href="/reel/obs" className={LINK}>
                  OBS setup
                </ClanLink>
              </div>
              <div className={ROW}>
                <div>
                  <p className="text-sm font-medium">Plugins in replays</p>
                  <p className="text-[12px] text-text-muted">Ask for a RuneLite plugin to show, and vote for others’ requests.</p>
                </div>
                <ClanLink href="/replays/plugins" className={LINK}>
                  Request a plugin
                </ClanLink>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
