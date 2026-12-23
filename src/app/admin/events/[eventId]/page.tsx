import { labelIcons } from '@/lib/tileLabelIcons';
import { tilesForStaffPage } from '@/lib/tilesForViewer';
import { clientEvent } from '@/lib/clientRows';
import { db } from '@/db';
import { requireEventForPage } from '@/lib/eventScope';
import { requireClan } from '@/lib/clanContext';
import { events, tiles, teams, completions, eliminationCuts, clans } from '@/db/schema';
import { nestParts } from '@/lib/combo';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { clanHref } from '@/lib/clanPath';
import BoardModeBar from '@/components/events/BoardModeBar';
import BoardRules from './BoardRules';
import { boardModesForSession } from '@/lib/eventStaffTabs';
import OverviewClient from './OverviewClient';
import EventArchiveCard from './EventArchiveCard';
import { gameModeOf } from '@/lib/gameModes/rules';
import { modeBonusFor } from '@/lib/gameModes/scores';
import { packCompletions } from '@/lib/completionWire';
import { hasRevealPolicy, nextRevealAt, parseEventRules } from '@/lib/eventRules';
import { getTierBands } from '@/lib/pluginConfig';
import { eventStage } from '@/lib/eventStage';
import { getRecordedTeamResults } from '@/lib/adminEventsOverview';
import { getStageCounts } from '@/lib/eventStageCounts';
import { getClanFeatures } from '@/lib/clanFeatures';
import { withSearchText } from '@/lib/tileSearchText';
import { idParam } from '@/lib/routeIds';
import { requireAdminPath } from '@/lib/adminGuard';
import { runEventGuideFor } from '@/lib/runEventGuide';
import { hasBingoChannel } from '@/lib/discord';
import { isFriendsHost } from '@/lib/friendEventRules';
import { needsALookFor } from '@/lib/needsALookDb';

export const dynamic = 'force-dynamic';

export default async function EventOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ mode?: string; tile?: string }>;
}) {
  const clan = await requireClan();
  const { eventId } = await params;
  const id = idParam(eventId);
  await requireAdminPath(`/admin/events/${id}`);

  // Whose event is this? Ids are global and this one came from the URL.
  await requireEventForPage(id);
  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) notFound();

  // The Board tab's Manage mode (BoardModeBar). Before the start there is nothing to manage, so a bare
  // visit (an old Overview link, the events list) goes on to Edit, where the checklist now lives;
  // the switch's own Manage link carries ?mode=manage to stay.
  const modes = await boardModesForSession(event);
  const sp = await searchParams;
  if (eventStage(event) === 'build' && sp.mode !== 'manage' && modes?.edit && !modes.editLocked) {
    redirect(await clanHref(`${modes.edit}${sp.tile ? `?tile=${encodeURIComponent(sp.tile)}` : ''}`));
  }

  const [eventTiles, eventTeams, tierBands] = await Promise.all([
    db.select().from(tiles).where(eq(tiles.eventId, id)).then((list) => tilesForStaffPage(event, list)),
    db.select().from(teams).where(eq(teams.eventId, id)),
    getTierBands(clan.id),
  ]);

  const tileIds = new Set(eventTiles.map((t) => t.id));
  const eventCompletions = tileIds.size
    ? (await db.select().from(completions).where(inArray(completions.tileId, [...tileIds])))
        .map((c) => ({
          id: c.id,
          teamId: c.teamId,
          tileId: c.tileId,
          completedAt: c.completedAt,
        }))
    : [];

  const counts = await getStageCounts(id);
  const renderedAt = new Date().getTime();
  const stage = eventStage(event);
  // A finished event shows what was BANKED, not what recomputes today — the same rows a member's
  // trophies read from, so the two can never disagree about who won.
  const recorded = stage === 'wrap' ? await getRecordedTeamResults(id) : [];
  // "Held" is narrower than "not ready": the scheduled start has actually come and gone while the
  // event was unstartable, and the cron has been pushing the date forward. The Build checklist
  // covers the ordinary not-ready case, so only the held one still needs a banner.
  const surveyOn = (await getClanFeatures(event.clanId)).on('survey');
  // A game mode (lib/gameModes): its points go into the standings, as on the event page, and an
  // elimination's knocked-out teams are marked as out.
  const rules = parseEventRules(event.rules);
  const mode = gameModeOf(rules);
  const modeBonus = mode ? await modeBonusFor(id, rules) : null;
  const outRounds =
    mode === 'elimination'
      ? Object.fromEntries(
          (await db.select({ teamId: eliminationCuts.teamId, round: eliminationCuts.round }).from(eliminationCuts).where(and(eq(eliminationCuts.eventId, id), isNull(eliminationCuts.undoneAt)))).map((c) => [c.teamId, c.round]),
        )
      : undefined;

  // The checklist's top row: the "Run an event" step. A friends event is a smaller job (one invite
  // link, no sign-ups or prizes) and keeps its own card in the layout.
  // clan-scope: this clan -- the event's own clan, for its kind.
  const hostClan = await db.query.clans.findFirst({ where: eq(clans.id, event.clanId), columns: { kind: true } });
  const guide = isFriendsHost(hostClan) ? null : await runEventGuideFor(event);
  // Only before the start is there a Discord test to offer.
  const discordReady = stage === 'build' ? await hasBingoChannel(clan.id).catch(() => false) : false;

  // While it runs: Manage's "Needs a look" bar (lib/needsALook).
  const needsLook =
    stage === 'run'
      ? await needsALookFor(
          event,
          { pendingSignups: counts.pendingSignups, teams: eventTeams, tiles: eventTiles, completions: eventCompletions },
          renderedAt,
        ).catch(() => [])
      : [];

  const held = stage === 'build' && counts.blockers.length > 0 && event.startHoldNotified === 1;

  return (
    <>
      {modes && (
        <BoardModeBar modes={modes} active="manage">
          <BoardRules eventId={event.id} />
        </BoardModeBar>
      )}
      {held && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-200">
          <div className="font-semibold">Start is being held</div>
          <p className="mt-1 text-sm">
            The scheduled start time was reached, but the event is being held back until it&apos;s ready:
          </p>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {counts.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      <OverviewClient
        event={clientEvent(event)}
        tiles={withSearchText(nestParts(eventTiles))}
        labelIcons={labelIcons(eventTiles)}
        teams={eventTeams.map(({ captainPassword: _, ...t }) => t)}
        packedCompletions={packCompletions(eventCompletions)}
        nextRevealAt={hasRevealPolicy(rules) ? nextRevealAt(event, rules, eventTiles) : null}
        stage={stage}
        counts={counts}
        recorded={recorded}
        tierBands={tierBands}
        surveyOn={surveyOn}
        modeBonus={modeBonus}
        outRounds={outRounds}
        guide={guide}
        discordReady={discordReady}
        needsLook={needsLook}
        showChecklist={stage !== 'build' || !modes?.edit || !!modes.editLocked}
        // Once it's over: the zip, and when its proof images leave storage (lib/eventMediaRetention).
        archive={stage === 'wrap' ? <EventArchiveCard event={clientEvent(event)} now={renderedAt} /> : null}
      />
    </>
  );
}

