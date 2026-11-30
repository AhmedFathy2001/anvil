import { NextResponse, after } from 'next/server';

import { timingSafeStrEqual } from '@/lib/auth';
import { sweepLapsedBilling } from '@/lib/billingLapse';
import { sweepLapsedSupporters } from '@/lib/supporterBilling';
import { sweepPlanPayers } from '@/lib/planPayers';
import { sweepClanFunds } from '@/lib/clanFund';
import { sweepCancelReminders } from '@/lib/cancelList';
import { sweepSupporterMoments } from '@/lib/supporterMoments';
import { startDueQueuedGifts } from '@/lib/supporterGifts';
import { sendTrialReminders } from '@/lib/trialReminders';
import { log } from '@/lib/logger';

// One Gumroad call per overdue paying clan — a handful, nothing that needs the sweeps' budget.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CRON_SECRET = process.env.CRON_SECRET;

/**
 * Daily: end the memberships Gumroad stopped running without telling us (lib/billingLapse). A
 * deployment with no GUMROAD_ACCESS_TOKEN checks nothing and 200s. Same Bearer-CRON_SECRET auth as
 * the other /api/cron jobs.
 */
export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production' && !CRON_SECRET) {
    log.error('billing-cron.misconfigured', { reason: 'CRON_SECRET env var is unset in production' });
    return NextResponse.json({ error: 'Server misconfigured: CRON_SECRET is required in production' }, { status: 500 });
  }
  const authHeader = request.headers.get('authorization');
  const hasValidSecret = !!CRON_SECRET && timingSafeStrEqual(authHeader ?? '', `Bearer ${CRON_SECRET}`);
  // Local dev only. In production a missing secret is a 500 above, never an open door.
  const devBypass = process.env.NODE_ENV !== 'production' && !CRON_SECRET && request.headers.get('x-vercel-cron') === '1';
  if (!hasValidSecret && !devBypass) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await sweepLapsedBilling();
  // The same check for Supporter plans: a failed card can leave one 'active' with nobody told.
  const supporters = await sweepLapsedSupporters().catch((e) => {
    log.error('supporter-lapse.failed', { error: String(e) });
    return { checked: 0, ended: 0, errors: 1 };
  });
  log.info('supporter-lapse.done', { ...supporters });
  // The same daily run answers "Remind me when the trial ends" (lib/trialReminders) and starts staff
  // "add time" whose paid membership has stopped (lib/supporterGifts). Neither touches Gumroad.
  const reminders = await sendTrialReminders().catch((e) => { log.error('trial-reminders.failed', { error: String(e) }); return { sent: 0 }; });
  const started = await startDueQueuedGifts().catch((e) => { log.error('queued-gifts.failed', { error: String(e) }); return { started: 0 }; });
  // A plan payer who left the clan or lost the role while their membership runs is told (lib/planPayers).
  const payers = await sweepPlanPayers().catch((e) => { log.error('plan-payers.failed', { error: String(e) }); return { told: 0 }; });
  log.info('plan-payers.done', payers);
  // Clan funds (lib/clanFund): failed renewals, the grace and drop to free, and the week-ahead warning.
  const funds = await sweepClanFunds().catch((e) => { log.error('clan-funds.failed', { error: String(e) }); return { checked: 0, failed: 0, errors: 1, warned: 0 }; });
  log.info('clan-funds.done', { ...funds });
  // A membership still to cancel that charges again within three days: its holder is reminded (lib/cancelList).
  const cancels = await sweepCancelReminders().catch((e) => { log.error('cancel-reminders.failed', { error: String(e) }); return { reminded: 0 }; });
  log.info('cancel-reminders.done', { ...cancels });
  log.info('billing-cron.followups', { reminders: reminders.sent, queuedGiftsStarted: started.started });
  log.info('billing-cron.done', { ...result, ended: result.ended.length });
  // Daily too, but after the answer: tenure steps and streak milestones walk every clan, and the
  // cron call shouldn't wait on that (lib/supporterMoments, deduped, so a repeat run is harmless).
  after(async () => log.info('supporter-moments.done', await sweepSupporterMoments()));
  // Gumroad unreachable for some rows 502s so the cron log carries it; tomorrow's run asks again.
  const errors = result.errors + supporters.errors + funds.errors;
  return NextResponse.json({ ok: errors === 0, ...result, supporters }, { status: errors > 0 ? 502 : 200 });
}
