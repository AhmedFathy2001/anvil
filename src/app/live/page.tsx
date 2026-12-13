import type { Metadata } from 'next';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import RecordingComingSoon from '@/components/RecordingComingSoon';
import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { delayLabel } from '@/lib/liveStreamRules';
import { livePath } from '@/lib/liveViewerRules';
import { recordingOn } from '@/lib/recordingSwitch';
import { liveNowList, type LiveNowRow } from '@/lib/replayHome';
import { sessionLength } from '@/lib/replaySessionRules';
import { watchingLabel } from '@/lib/replayHomeRules';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Live now on Anvil',
  description: 'Players streaming their game on Anvil right now, rebuilt from the Anvil plugin.',
};

/**
 * Live now: the streams running that this viewer may see listed (lib/replayHome liveNowList):
 * public ones, and their own clans' clan-only ones. Link-only streams are never listed, nor a hidden
 * streamer's. Each opens its watch page (/live/<key>), where the delay is applied again.
 */
export default async function LiveNowPage() {
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  // The recording module is off for this viewer (lib/recordingSwitch): coming soon, nothing listed.
  if (!(await recordingOn(userId))) return <RecordingComingSoon title="Live now" />;
  // Server component: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  let rows: LiveNowRow[] = [];
  try {
    rows = await liveNowList(userId, viewerIsClanInsider, now);
  } catch (e) {
    console.error('[live-now] list', e);
  }

  return (
    <div className="mx-auto w-full max-w-5xl" data-testid="live-now">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
          <span className="h-7 w-1 rounded-full bg-gold" />
          Live now
        </h1>
        <BetaTag />
        {rows.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-2 py-0.5 text-xs font-semibold text-accent-red">
            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
            {rows.length} streaming
          </span>
        )}
        {userId != null && (
          <ClanLink href="/replays" className="ml-auto inline-flex min-h-9 items-center rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-[13px] hover:border-gold/40 hover:text-gold-light">
            Your replays
          </ClanLink>
        )}
      </div>
      <p className="mb-6 max-w-[70ch] text-sm text-text-muted">
        Players&rsquo; games rebuilt live from the Anvil plugin, each behind the delay its streamer picked. Public streams show to everyone; a clan&rsquo;s own
        streams show to the people in that clan.
      </p>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-card-border bg-card-bg px-5 py-8 text-center" data-testid="live-now-empty">
          <p className="font-semibold">Nobody is live right now</p>
          <p className="mx-auto mt-2 max-w-[56ch] text-sm text-text-muted">
            Anyone with the Anvil plugin can go live: open the Anvil panel in RuneLite, go to the You tab and press Go live. No streaming software needed.
          </p>
          {userId == null && (
            <ClanLink href="/login?return=%2Flive" className="mt-4 inline-block text-sm text-gold hover:underline">
              Sign in to see your clan&rsquo;s streams too
            </ClanLink>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((r) => (
            <li key={r.key} data-testid="live-now-row">
              <ClanLink
                href={livePath(r)}
                className="group flex h-full flex-col gap-2 rounded-xl border border-card-border bg-card-bg p-4 transition-colors hover:border-gold/50 hover:bg-card-bg-hover"
              >
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red">
                    <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
                    Live
                  </span>
                  {r.visibility === 'clan' && <span className="rounded bg-gold/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gold">Clan only</span>}
                  <span className="ml-auto text-xs tabular-nums text-text-muted">{watchingLabel(r.viewers)}</span>
                </div>
                <p className="truncate text-lg font-semibold group-hover:text-gold">{r.rsn}</p>
                <p className="text-sm text-text-muted">{r.activity ?? 'Playing'}</p>
                <p className="mt-auto text-xs text-text-dim">
                  {r.clan ? `${r.clan.name}. ` : ''}
                  {delayLabel(Math.round(r.delayMs / 1000))}, live for {sessionLength(Math.max(0, now - r.startedAtMs))}.
                </p>
              </ClanLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
