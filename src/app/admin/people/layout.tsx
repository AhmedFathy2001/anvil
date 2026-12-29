import { requireClan } from '@/lib/clanContext';
import { verifyUser } from '@/lib/auth';
import SectionHeader from '@/components/SectionHeader';
import { atLeast, holdsModeratorTier } from '@/lib/clanRoles';
import { isCreatorSpace, streamsEvents } from '@/lib/creatorSpaces';
import { joiningWaiting } from '@/lib/joiningWaiting';

import AddSomeoneButton from './AddSomeoneButton';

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
  // Everyone waiting on Joining, of every kind the page lists (lib/joiningWaiting): the rail's number too.
  const waiting = isCreatorSpace(clan) ? 0 : await joiningWaiting(clan.id, isModerator);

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
          { href: '/admin/people', exact: true, title: 'Manage members', tab: 'Roster', blurb: 'Keep the clan list right. Only staff see this page.', action: isModerator ? <AddSomeoneButton /> : undefined },
          // JOINING: everything about getting in (asks, trials, who to invite in game, new characters, leavers,
          // guest asks), and the rules for admins. One badge: everything waiting on staff there.
          { href: '/admin/people/joining', title: 'Joining', blurb: 'Everyone on the way in, and what happens to them next.', badge: waiting },
          // Clan points (lib/clanPoints) and rank-ups (lib/rankLadders): moderators see points, admins also ranks.
          { href: '/admin/people/ranks-points', title: isAdmin ? 'Ranks & points' : 'Points', blurb: isAdmin ? 'Give points, how they are earned, and what each rank needs.' : 'Give points, and how they are earned.', show: isModerator, beta: true },
          // Who can act for the clan. Admin-only: handing out authority is not roster work.
          { href: '/admin/people/staff', title: 'Staff & roles', blurb: 'Who helps run the clan, and what each of them can do.', show: isAdmin },
          // People from outside who played one event (lib/guestRules): never on the roster, so they get
          // their own list. A Streaming clan's are its viewers.
          streamsEvents(clan)
            ? { href: '/admin/people/viewers', title: 'Past viewers', blurb: 'Viewers from your stream, by event: their team and how it finished.', show: isModerator }
            : { href: '/admin/people/viewers', title: 'Event players', blurb: 'People from outside the clan who played one of your events.', show: isModerator },
        ]}
      />
      {children}
    </div>
  );
}
