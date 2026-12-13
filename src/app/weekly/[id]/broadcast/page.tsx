import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import BroadcastView from '@/components/broadcast/BroadcastView';
import { verifyUser } from '@/lib/auth';
import { weeklyBroadcast } from '@/lib/broadcast';
import { requireClan } from '@/lib/clanContext';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { competitionForClan, competitionStandingsReadableBy } from '@/lib/competitionTeamsDb';
import { competitionBoard } from '@/lib/itemHuntDb';
import { requireRecording } from '@/lib/recordingSwitch';
import { idParam } from '@/lib/routeIds';
import { getEffectiveParticipants } from '@/lib/weekly';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Competition broadcast', robots: { index: false } };

/**
 * A boss (or skill) of the week's broadcast (canvas A1b): the streaming players side by side, the
 * leaderboard beside them with each streamer's count held to their own stream delay (lib/broadcast).
 * The competition's own rules for who may read its standings; part of the recording module.
 */
export default async function WeeklyBroadcastPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRecording();
  const compId = idParam((await params).id);
  const clan = await requireClan();
  const scoped = await competitionForClan(clan.id, compId);
  if (!scoped) notFound();
  const comp = scoped.comp;
  const session = await verifyUser();
  if (!(await competitionStandingsReadableBy(comp, { playerId: session?.playerId ?? null, userId: session?.userId ?? null }))) notFound();
  const participants = await getEffectiveParticipants(comp.id);
  const board = await competitionBoard(comp, participants);
  const state = await weeklyBroadcast(comp, board, participants, { userId: session?.userId ?? null, insider: viewerIsClanInsider });
  return <BroadcastView initial={state} apiPath={`/api/weekly/${comp.id}/broadcast`} backHref={`/weekly/${comp.id}`} backLabel="Competition" />;
}
