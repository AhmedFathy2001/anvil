import { redirectToTeam } from '@/lib/teamRedirect';

export const dynamic = 'force-dynamic';

/** A team has no page of its own any more: it lives on its event's page (lib/teamRedirect). */
export default async function OldTeamPage({ params, searchParams }: { params: Promise<{ teamId: string }>; searchParams: Promise<{ tile?: string | string[] }> }) {
  const { tile } = await searchParams;
  return redirectToTeam((await params).teamId, { tile: Array.isArray(tile) ? tile[0] : tile });
}
