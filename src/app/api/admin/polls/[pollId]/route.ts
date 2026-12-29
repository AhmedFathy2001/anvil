import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { clanPolls } from '@/db/schema';
import { verifyAdminOrModerator, verifyFeeCollector } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { MAX_OPTIONS, parseOptions } from '@/lib/clanPolls';
import { cancelPoll, checkHuntOptions, closePoll, editPoll, expireDiscordPoll, finishPicking, makeFromPoll, pollVoters } from '@/lib/clanPollsDb';

/** Who voted for what, for staff (lib/clanPollsDb pollVoters). */
export async function GET(_request: Request, { params }: { params: Promise<{ pollId: string }> }) {
  if (!(await verifyAdminOrModerator())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const clan = await requireClan();
  const pollId = Number((await params).pollId);
  const poll = Number.isInteger(pollId) ? await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clan.id)) }) : null;
  if (!poll) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(await pollVoters(poll));
}

/**
 * Staff override on one poll.
 *   { action: 'close' }                     close it now and count the votes
 *   { action: 'cancel' }                    drop it; nothing is set up
 *   { action: 'make', chosen: string[] }    set these options up now, whatever the vote says (a tie,
 *                                           "ask staff first", or overruling it)
 *   { action: 'options', picks: {type, metric}[] }  a winner's pick still picking: staff choose the options
 *   { action: 'edit', options, setup, startAt, make }  how what wins is set up, votes kept (editPoll)
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ pollId: string }> }) {
  if (!(await verifyAdminOrModerator())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const clan = await requireClan();
  const pollId = Number((await params).pollId);
  const poll = Number.isInteger(pollId) ? await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clan.id)) }) : null;
  if (!poll) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const b = await request.json().catch(() => null);

  switch (b?.action) {
    case 'close': {
      const r = await closePoll(poll.id, clan.id);
      return r ? NextResponse.json({ ok: true, status: r.status }) : NextResponse.json({ error: 'It isn’t open.' }, { status: 409 });
    }
    case 'cancel':
      return (await cancelPoll(poll.id, clan.id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'It’s already finished.' }, { status: 409 });
    case 'make': {
      const valid = new Set(parseOptions(poll.options).map((o) => o.id));
      const chosen = Array.isArray(b.chosen) ? [...new Set((b.chosen as unknown[]).filter((id): id is string => typeof id === 'string' && valid.has(id)))] : [];
      if (chosen.length === 0) return NextResponse.json({ error: 'Pick at least one option.' }, { status: 400 });
      if (poll.status === 'open') await expireDiscordPoll(poll);
      const made = await makeFromPoll(poll.id, clan.id, chosen.slice(0, 5), 'staff');
      return made ? NextResponse.json({ ok: true, made }) : NextResponse.json({ error: 'It’s already finished.' }, { status: 409 });
    }
    case 'options': {
      if (poll.status !== 'picking') return NextResponse.json({ error: 'Picking has finished.' }, { status: 409 });
      if (!Array.isArray(b.picks) || b.picks.length === 0) return NextResponse.json({ error: 'Pick at least one.' }, { status: 400 });
      const money = !!(await verifyFeeCollector());
      const checked = checkHuntOptions(b.picks.slice(0, MAX_OPTIONS), money);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      await finishPicking(poll.id, clan.id, Date.now(), checked.options as { type: string; metric: string }[], money);
      return NextResponse.json({ ok: true });
    }
    case 'edit': {
      const r = await editPoll(poll, b, !!(await verifyFeeCollector()));
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
    }
    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
}
