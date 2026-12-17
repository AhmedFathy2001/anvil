import { db } from '@/db';
import { requireClan } from '@/lib/clanContext';
import { clanRoster } from '@/db/schema';
import { rosterClanSeat } from '@/lib/seatScope';
import { and, count, eq, isNull } from 'drizzle-orm';
import { verifyUser } from '@/lib/auth';
import SectionHeader from '@/components/SectionHeader';
import { atLeast, holdsModeratorTier } from '@/lib/clanRoles';
import { pendingClaimRequests } from '@/lib/claimRequests';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { waitingCount } from '@/lib/clanTrialsDb';
import { leftInGameCount } from '@/lib/guestRulesDb';

export const dynamic = 'force-dynamic';

// Shell for People. The parent admin layout already gates access to admin/mod/editor; here we
// resolve the role (the Staff tab is admin-only) and the provisional-member badge.
export default async function PeopleLayout({ children }: { children: React.ReactNode }) {
  const session = await verifyUser();
  const isAdmin = atLeast(session?.role, 'admin');
  // "Past viewers" (lib/eventPlayers): moderator work, like the roster; only where events stream.
  // Moderator TIER, as the API behind it asks (lib/clanRoles holdsModeratorTier): a clan treasurer is in.
  const isModerator = holdsModeratorTier(session);

  const clan = await requireClan();
  // BOTH KINDS OF WAITING, because the tab holds both and only one of them was counted.
  //
  // A provisional member is a row a mod must confirm. A CLAIM REQUEST is the other half: somebody
  // whose character is already on this roster as an established member, who played with the plugin
  // and was refused an automatic link — a public RSN cannot claim an established seat, or renaming
  // your Discord would be a takeover. Their way in is a moderator saying "yes, that is them".
  //
  // Counted only as provisional rows, that queue was silent: a member sat unable to join a clan he
  // was already on the roster of, and the tab that could let him in showed no badge at all.
  const [provisionalRows, claimRequests] = await Promise.all([
    db
      .select({ c: count() })
      .from(clanRoster)
      // An event player's seat is not on the roster: never a claim for this clan to review.
      .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.provisional, 1), isNull(clanRoster.leftAt), rosterClanSeat()))
      .then((r) => r[0]?.c ?? 0),
    pendingClaimRequests(clan.id).then((r) => r.length),
  ]);
  // And leavers waiting under "Left in game" (lib/guestRulesDb), answered on the same tab.
  const leavers = isCreatorSpace(clan) ? 0 : await leftInGameCount(clan.id);
  const provisionalCount = provisionalRows + claimRequests + leavers;
  const trialsWaiting = isModerator && !isCreatorSpace(clan) ? await waitingCount(clan.id) : 0;

  // A creator space: its players (event guests) and its staff. No roster, nothing provisional to
  // review, and who may join is each event's own entry setting.
  if (isCreatorSpace(clan)) {
    return (
      <div>
        <SectionHeader
          pages={[
            { href: '/admin/people', exact: true, title: 'Players', blurb: 'Who has played your events, and who is asking to.' },
            { href: '/admin/people/viewers', title: 'Past viewers', blurb: 'Viewers by event: their team and how it finished.', show: isModerator },
            { href: '/admin/people/staff', title: 'Staff & roles', blurb: 'Who helps run your events, and what each of them can do.', show: isAdmin },
          ]}
        />
        {children}
      </div>
    );
  }

  return (
    <div>
      <SectionHeader
        pages={[
          { href: '/admin/people', exact: true, title: 'Roster', blurb: 'Who is in the clan, and who is asking to join.' },
          // People from outside who played one event (lib/guestRules): never on the roster, so they get
          // their own list. A Streaming clan's are its viewers.
          streamsEvents(clan)
            ? { href: '/admin/people/viewers', title: 'Past viewers', blurb: 'Viewers from your stream, by event: their team and how it finished.', show: isModerator }
            : { href: '/admin/people/viewers', title: 'Event players', blurb: 'People from outside the clan who played one of your events.', show: isModerator },
          { href: '/admin/people/needs-review', title: 'Needs review', blurb: 'Newcomers, ownership claims and people who left in game, waiting on a yes or no.', badge: provisionalCount },
          // Trials to join (lib/clanTrials): the clan's checklist, graded by staff after a raid or a recording.
          { href: '/admin/people/trials', title: 'Trials', blurb: 'Your trial checklist, and applicants waiting to be graded.', show: isModerator, badge: trialsWaiting, beta: true },
          // Rank-ups (lib/rankLadders): what each rank needs, and the weekly review. Admins, like the API.
          { href: '/admin/people/ranks', title: 'Rank-ups', blurb: 'What each rank needs, and who is ready for one.', show: isAdmin, beta: true },
          // Clan points and splits (lib/clanPoints): staff give points; admins set how they're earned.
          { href: '/admin/people/points', title: 'Clan points', blurb: 'Points for turning up and helping, thanks, and drop splits.', show: isModerator, beta: true },
          // Who can act for the clan. Admin-only: handing out authority is not roster work.
          { href: '/admin/people/staff', title: 'Staff & roles', blurb: 'Who helps run the clan, and what each of them can do.', show: isAdmin },
          // Members come from the in-game list; this is who else plays with the clan, and for how long.
          { href: '/admin/people/access', title: 'Guests', blurb: 'Who can be a guest, what happens to people who play one event or leave in game, and who can see the clan.', show: isAdmin },
        ]}
      />
      {children}
    </div>
  );
}
