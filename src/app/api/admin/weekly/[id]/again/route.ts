import { NextResponse } from 'next/server';

import { verifyAdmin, verifyAdminOrModerator, verifyFeeCollector } from '@/lib/auth';
import { parseCompetitionMode } from '@/lib/competitionTeams';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { competitionForRequest } from '@/lib/eventScope';
import { eventTypeRefusal } from '@/lib/eventTypeRollout';
import { formatKeyForWeekly } from '@/lib/eventTypeRolloutRules';
import { parseHunt } from '@/lib/itemHunt';
import { paysMoney } from '@/lib/weeklyPrizes';
import { runWeeklyAgain } from '@/lib/weeklyRepeat';
import { weeklyStatus } from '@/lib/weeklyStage';

/** POST: "Run it again" on a finished competition. Answers the new one's id. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const user = await verifyAdminOrModerator();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Whose competition is this? The id came from the URL.
  const comp = await competitionForRequest(request, parseInt((await params).id, 10));
  if (!comp) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (weeklyStatus(comp) !== 'completed') {
    return NextResponse.json({ error: 'It hasn’t finished yet.' }, { status: 400 });
  }
  // An event type staff are still trying on a few clans (lib/eventTypeRollout), as when creating one.
  const refused = await eventTypeRefusal(formatKeyForWeekly(comp.type, parseHunt(comp.hunt)?.rule), comp.clanId);
  if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  // A copy promises the same prizes, bounties and entry fee again: the clan's money, so the same bar
  // as switching repeat on.
  if ((paysMoney(comp) || comp.entryFee) && !(await verifyFeeCollector())) {
    return NextResponse.json(
      { error: 'This competition has prizes, bounties or an entry fee, so only a treasurer or admin can run it again.' },
      { status: 403 },
    );
  }
  // Racing the same clans again invites them again, which speaks for this clan (as when creating one).
  if (parseCompetitionMode(comp.mode) === 'clans' && !(await verifyAdmin())) {
    return NextResponse.json({ error: 'It races other clans, so only an owner or admin can run it again.' }, { status: 403 });
  }
  const made = await runWeeklyAgain(comp, { userId: user.userId > 0 ? user.userId : null });
  return NextResponse.json({ id: made.id });
}
