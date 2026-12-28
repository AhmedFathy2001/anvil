import { and, count, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { pendingClaimRequests } from '@/lib/claimRequests';
import { waitingCount } from '@/lib/clanTrialsDb';
import { pendingRequestCount } from '@/lib/guestAdmission';
import { leftInGameCount } from '@/lib/guestRulesDb';
import { toInviteCount } from '@/lib/joining';
import { openRecruitCount } from '@/lib/recruit';
import { rosterClanSeat } from '@/lib/seatScope';

/**
 * How many people are waiting on Joining (app/admin/people/joining): the one number the rail, the tab
 * and the page's own "Waiting" tab show. Every kind the page lists is in it: newcomers, claims, leavers,
 * and for the moderator tier the guest asks, trials sent in, people asking to join and people to invite
 * in game. Not the ones waiting on somebody else: a trial still being chosen, an invite already sent.
 */
export async function joiningWaiting(clanId: number, isModerator: boolean): Promise<number> {
  const none = Promise.resolve(0);
  const counts = await Promise.all([
    db
      .select({ c: count() })
      .from(clanRoster)
      // An event player's seat is not on the roster: never a claim for this clan to review.
      .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.provisional, 1), isNull(clanRoster.leftAt), rosterClanSeat()))
      .then((r) => r[0]?.c ?? 0),
    pendingClaimRequests(clanId).then((r) => r.length),
    leftInGameCount(clanId),
    isModerator ? pendingRequestCount(clanId) : none,
    isModerator ? waitingCount(clanId) : none,
    isModerator ? openRecruitCount(clanId) : none,
    isModerator ? toInviteCount(clanId) : none,
  ]);
  return counts.reduce((a, b) => a + b, 0);
}
