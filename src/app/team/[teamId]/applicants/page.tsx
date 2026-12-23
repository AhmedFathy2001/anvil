import { redirectToTeam } from '@/lib/teamRedirect';

export const dynamic = 'force-dynamic';

/** The war room moved under the event with the rest of the team (lib/teamRedirect). */
export default async function OldWarRoomPage({ params }: { params: Promise<{ teamId: string }> }) {
  return redirectToTeam((await params).teamId, { warRoom: true });
}
