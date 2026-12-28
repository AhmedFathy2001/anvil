import { NextResponse } from 'next/server';

import { verifyAdminOrModerator, verifyFeeCollector } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { cleanWinnersPick, MAX_POOL, parseWinnersPick, WINNERS_PICK_KEY } from '@/lib/clanPolls';
import { checkHuntOptions, POLLS_STAFF_CHANNEL_KEY, resolveOptions } from '@/lib/clanPollsDb';
import { listBotChannels } from '@/lib/discord-broadcast';
import { getSetting, setSetting } from '@/lib/settings';

/**
 * PUT { winnersPick, staffChannel }: the winner's-pick settings and where poll ties go for staff.
 * Turning it on starts the chain from the next SOTW or BOTW to finish; turning it off forgets where
 * the chain was. Pausing keeps its place. Where the chain is (`tip`, `since`) is kept by the server.
 */
export async function PUT(request: Request) {
  if (!(await verifyAdminOrModerator())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const clan = await requireClan();
  const b = await request.json().catch(() => null);
  const prev = parseWinnersPick(await getSetting(clan.id, WINNERS_PICK_KEY));
  const next = cleanWinnersPick(b?.winnersPick);

  const { channels } = await listBotChannels(clan.id).catch(() => ({ channels: [] as { id: string }[] }));
  const ok = (id: string | null) => !id || channels.some((c) => c.id === id);
  if (!ok(next.channelId)) return NextResponse.json({ error: 'Anvil’s bot can’t post in that channel.' }, { status: 400 });
  const staffChannel = typeof b?.staffChannel === 'string' && b.staffChannel ? b.staffChannel : null;
  if (!ok(staffChannel)) return NextResponse.json({ error: 'Anvil’s bot can’t post in that staff channel.' }, { status: 400 });

  const money = !!(await verifyFeeCollector());
  // Checked as anyone's here: what a moderator may not promise is left out below, not refused.
  const checked = checkHuntOptions(next.pool, true);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const saved = {
    ...next,
    // Earlier competitions on the list are this clan's own, under their own names.
    pool: (await resolveOptions(clan.id, checked.options, MAX_POOL, () => money)).map(({ id: _id, ...rest }) => rest),
    // Prizes and fees carry over only while a treasurer or admin was the last to save this.
    copyMoney: money,
    tip: next.on && prev.on ? prev.tip : null,
    since: next.on ? (prev.on && prev.since ? prev.since : new Date().toISOString()) : null,
  };
  await setSetting(clan.id, WINNERS_PICK_KEY, JSON.stringify(saved));
  await setSetting(clan.id, POLLS_STAFF_CHANNEL_KEY, staffChannel);
  return NextResponse.json({ ok: true, winnersPick: saved, staffChannel });
}
