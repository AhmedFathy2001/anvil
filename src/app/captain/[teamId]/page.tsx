import { redirectToTeam } from '@/lib/teamRedirect';

export const dynamic = 'force-dynamic';

/** The old captain board. Captains use the event page like everyone, with more on it (lib/teamRedirect). */
export default async function OldCaptainPage({ params }: { params: Promise<{ teamId: string }> }) {
  return redirectToTeam((await params).teamId);
}
