import { goalViewersTick } from '@/lib/goalViewers';
import { goalHookTick } from '@/lib/goalBoardHook';
import { NextResponse } from 'next/server';
import { flushPendingNotifications } from '@/lib/notifications';
import { processEventLifecycleNotifications } from '@/lib/eventLifecycle';
import { freezeStartLines, takePreStartReads } from '@/lib/startLine';
import { startDueWeeklies } from '@/lib/weeklyStart';
import { timingSafeStrEqual } from '@/lib/auth';
import { recheckPendingEventServerMembers } from '@/lib/eventDiscord';
import { processClanEventReminders } from '@/lib/clanEvents';
import { settleDueH2h } from '@/lib/h2h';
import { autoEnrollTick } from '@/lib/enroll';
import { resolveDueVods } from '@/lib/highlights/store';
import { takeDailyPriceSnapshot } from '@/lib/priceSnapshots';
import { pruneToaReads } from '@/lib/toaPartyReadsDb';

// Per-minute backstop for the submission-notification debounce. Opportunistic flushes (run at the end
// of each submission request) cover active events; this catches buckets that went quiet after the last
// request — e.g. a team finishes a kill grind and stops submitting — so their merged post still fires.
// A completing submission flushes inline, so this is only ever posting non-completion progress.
//
// It also fires the scheduled event start/end Discord posts. Running here (every minute) keeps them
// timely; the hourly stats cron would otherwise be up to ~an hour late.

export const maxDuration = 60;

const CRON_SECRET = process.env.CRON_SECRET;

export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production' && !CRON_SECRET) {
    return NextResponse.json(
      { error: 'Server misconfigured: CRON_SECRET is required in production' },
      { status: 500 },
    );
  }
  const authHeader = request.headers.get('authorization');
  const hasValidSecret = !!CRON_SECRET && timingSafeStrEqual(authHeader ?? '', `Bearer ${CRON_SECRET}`);
  // Local dev only. In production a missing secret is a 500 above, never an open door.
  const devBypass = process.env.NODE_ENV !== 'production' && !CRON_SECRET && request.headers.get('x-vercel-cron') === '1';
  if (!hasValidSecret && !devBypass) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Independent concerns — don't let a lifecycle-notification failure block the debounce flush.
  // Bingo start lines (lib/startLine), first thing: freeze them for events that just started (database
  // only), as close to the start as this tick gets, before the start posts go out. A start the
  // lifecycle then holds just moves past those lines, and they are taken again at the new start.
  await freezeStartLines().catch(() => {});
  await processEventLifecycleNotifications().catch(() => {});
  // Then this minute's share of hiscores reads for events about to start, after the lifecycle so a
  // held start has already been pushed back.
  await takePreStartReads().catch(() => {});
  // Goals boards' viewers: a finished goal settles the calls and DMs the followers (lib/goalViewers).
  await goalViewersTick().catch(() => {});
  // Then each goals board's own Discord webhook posts what is new (lib/goalBoardHook), calls settled.
  await goalHookTick().catch(() => {});
  // Weekly competitions: read everybody's starting stats before the start, hold the start for them, then
  // flip to active and post the start (lib/weeklyStart). Every minute, so a start is never 15 late.
  await startDueWeeklies().catch(() => {});
  // Clan events: the 15-minute reminder and "starting now", once per occurrence.
  await processClanEventReminders().catch(() => {});
  // Event Discord servers have no gateway connection, so a player who joined through their invite is
  // only noticed here (lib/eventDiscord). One indexed query when nobody is pending.
  await recheckPendingEventServerMembers().catch(() => {});
  // Head-to-head challenges (lib/h2h): lapse unanswered invitations, refresh running kill / XP races,
  // call the ones whose time is up.
  await settleDueH2h().catch(() => {});
  await autoEnrollTick().catch(() => {});
  // Stream highlights (lib/highlights): find the VOD second for clips and beats that have none yet.
  await resolveDueVods().catch(() => {});
  // The day's market prices, once a day (lib/priceSnapshots): gear-budget tiles judge runs on the
  // prices as they stood when the tile opened.
  await takeDailyPriceSnapshot().catch(() => {});
  // ToA Invocations-tab reads (lib/toaPartyReads) older than two days: of no more use.
  await pruneToaReads().catch(() => {});
  const posted = await flushPendingNotifications();
  return NextResponse.json({ posted });
}
