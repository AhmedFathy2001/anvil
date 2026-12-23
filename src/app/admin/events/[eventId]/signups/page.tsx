import { db } from '@/db';
import { clientEvent } from '@/lib/clientRows';
import { requireEventForPage } from '@/lib/eventScope';
import { requireClan } from '@/lib/clanContext';
import { eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { verifyAdminOrModerator, verifyEventTreasurer } from '@/lib/auth';
import { getRequiredConfirmations } from '@/lib/feeConfirmations';
import SignupsClient from './SignupsClient';
import { clanHref } from '@/lib/clanPath';
import AccountChangeCard from '@/components/AccountChangeCard';
import ClanLink from '@/components/ClanLink';
import { surveyQuestions } from '@/db/schema';
import { and } from 'drizzle-orm';
import { toQuestionView } from '@/lib/survey';
import { atLeast, holdsModeratorTier } from '@/lib/clanRoles';
import { pendingRequests } from '@/lib/guestAdmission';
import JoinRequests from '../../../people/JoinRequests';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { idParam } from '@/lib/routeIds';

export const dynamic = 'force-dynamic';

export default async function EventSignupsPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  const id = idParam(eventId);

  // Clan staff, or whoever runs THIS board's money — the fees they were granted live on this tab.
  const session = (await verifyAdminOrModerator()) ?? (await verifyEventTreasurer(id));
  if (!session) redirect(await clanHref('/admin'));
  // The fee buttons go with this board's money, which a moderator or board editor may also hold.
  const runsMoney = !atLeast(session.role, 'admin') && !!(await verifyEventTreasurer(id));

  // Settings are per clan, so the clan has to be resolved before anything reads one.
  const clan = await requireClan();

  const [event, confirmationsRequired, signupQuestions, asking] = await Promise.all([
    // Scoped, not fetched by bare id — see the layout for what that let through.
    requireEventForPage(id),
    getRequiredConfirmations(clan.id),
    // This board's own sign-up questions. Scoped to the stage, or the post-event survey would show
    // up in the sign-up builder and a save here would delete it.
    db
      .select()
      .from(surveyQuestions)
      .where(and(eq(surveyQuestions.eventId, id), eq(surveyQuestions.stage, 'signup')))
      .then((rows) => rows.sort((a, b) => a.position - b.position).map(toQuestionView)),
    // clan-scope: this clan's requests to play THIS board (an approval event on a creator space).
    // Deciding them is moderator work, as on the People page, so a board treasurer doesn't get them.
    holdsModeratorTier(session) ? pendingRequests(clan.id, { eventId: id }) : Promise.resolve([]),
  ]);

  return (
    <>
      {/* A deeper view of Players & teams: say so, and the way back. */}
      <nav className="-mt-2 mb-4 flex items-center gap-2 text-sm">
        <ClanLink href={`/admin/events/${id}/players`} className="text-text-muted hover:text-gold">
          ← Players & teams
        </ClanLink>
        <span className="text-text-dim">/</span>
        <span>Entry fees and sign-up answers</span>
      </nav>
      {/* WAITING ON YOU COMES FIRST, and nothing else does. A request to switch character is a
          person blocked until somebody answers; the card is absent entirely when none are waiting.
          `decide` because an admin's Sign-ups tab is not where somebody asks about their own
          character — that is the team page, where they are a player. */}
      {asking.length > 0 && <JoinRequests initial={asking} title="Waiting for your yes" />}
      <div className="mb-4">
        <AccountChangeCard eventId={id} mode="decide" />
      </div>


      <SignupsClient
        event={clientEvent(event)}
        viewerRole={runsMoney ? 'treasurer' : session.role}
        viewerId={session.userId}
        confirmationsRequired={confirmationsRequired}
        signupQuestions={signupQuestions}
        creator={isCreatorSpace(clan)}
      />
    </>
  );
}
