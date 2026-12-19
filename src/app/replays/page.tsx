import type { Metadata } from 'next';

import ClanLink from '@/components/ClanLink';
import RecordingComingSoon from '@/components/RecordingComingSoon';
import WatchHeader from '@/components/watch/WatchHeader';
import { verifyUser } from '@/lib/auth';
import { clipsIClipped } from '@/lib/liveClips';
import { livePath } from '@/lib/liveViewerRules';
import { myStreams } from '@/lib/replayHome';
import { mySessions } from '@/lib/replaySession';
import { myReplays } from '@/lib/replayStudio';
import { recordingOn } from '@/lib/recordingSwitch';

import ReplaysHomeClient from './ReplaysHomeClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your replays', robots: { index: false } };

const HEAD_BTN = 'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-[13px] text-foreground transition-colors hover:border-gold/40 hover:text-gold-light';

/**
 * Your replays: the streams you ran (live first), your recorded sessions and your scene-replay
 * clips, in one place with what you can do to each. Recordings are only ever yours; a clip is seen by
 * others only once it is shared (lib/clipFeed). A person's page across every clan, so a platform path.
 */
export default async function ReplaysPage() {
  const session = await verifyUser().catch(() => null);
  // The recording module is off for this viewer (lib/recordingSwitch): coming soon.
  if (!(await recordingOn(session?.userId ?? null))) return <RecordingComingSoon title="Your replays" />;
  if (!session?.userId) {
    return (
      <div className="mx-auto w-full max-w-5xl">
        <WatchHeader active="studio" />
        <div className="mx-auto w-full max-w-3xl px-4 py-16 text-center">
          <h2 className="display display-lg text-[clamp(1.7rem,4vw,2.2rem)] font-semibold">Your replays</h2>
          <p className="mx-auto mt-3 max-w-[52ch] text-text-muted">
            Your recorded sessions, replay clips and live streams from the Anvil plugin, all in one place. Sign in to see yours.
          </p>
          <ClanLink href="/login?return=%2Freplays" className="mt-6 inline-block rounded-lg bg-gold px-4 py-2 font-semibold text-brown-dark transition-colors hover:bg-gold-light">
            Sign in
          </ClanLink>
          <p className="mt-6 text-sm">
            <ClanLink href="/live" className="text-gold hover:underline">
              See who is live now
            </ClanLink>
          </p>
        </div>
      </div>
    );
  }
  // Server component: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const [streams, sessions, clips, clipped] = await Promise.all([
    myStreams(session.userId, now).catch((e: unknown) => {
      console.error('[replays] streams', e);
      return [];
    }),
    mySessions(session.userId).catch((e: unknown) => {
      console.error('[replays] sessions', e);
      return [];
    }),
    myReplays(session.userId).catch((e: unknown) => {
      console.error('[replays] clips', e);
      return [];
    }),
    clipsIClipped(session.userId).catch((e: unknown) => {
      console.error('[replays] clipped', e);
      return [];
    }),
  ]);
  const liveNow = streams.find((s) => s.live) ?? null;

  return (
    <div className="mx-auto w-full max-w-5xl" data-testid="replays-home">
      <div className="mb-6">
        <WatchHeader active="studio" />
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
          <span className="h-5 w-1 rounded-full bg-gold" />
          Your replays
        </h2>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <ClanLink href="/replays/plugins" className={HEAD_BTN} title="Ask for a RuneLite plugin to show in replays, and vote for others' requests">
            Request a plugin
          </ClanLink>
          <ClanLink href="/settings/posts#posts-clips" className={HEAD_BTN} title="Clips, recording, who may watch your streams and their delay">
            Stream and recording settings
          </ClanLink>
        </span>
      </div>
      <p className="mb-5 max-w-[70ch] text-sm text-text-muted">
        Everything the Anvil plugin captured of your game. Recordings stay private to you. Streams follow the visibility you chose when you went live, and a clip is
        seen by others only once you share it.
      </p>
      {liveNow && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-accent-red/40 bg-accent-red/[0.06] px-4 py-3" data-testid="replays-live-banner">
          <span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-accent-red" />
          <span className="text-sm">
            You are live as <span className="font-semibold">{liveNow.rsn}</span>.
          </span>
          <ClanLink href={livePath(liveNow)} className="ml-auto rounded-lg border border-gold/50 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/20">
            Watch your stream
          </ClanLink>
        </div>
      )}
      <ReplaysHomeClient streams={streams} sessions={sessions} clips={clips} clipped={clipped} now={now} />
    </div>
  );
}
