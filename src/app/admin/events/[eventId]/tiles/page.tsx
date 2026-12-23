import { tileWorkKeptOff } from '@/lib/boardOwner';
import { clanHref } from '@/lib/clanPath';
import { maskRaceTilesForAuthoring, staffHideBlocksSession } from '@/lib/raceHideAheadDb';
import { clientEvent } from '@/lib/clientRows';
import { db } from '@/db';
import { requireEventForPage } from '@/lib/eventScope';
import { requireClan } from '@/lib/clanContext';
import { events, tiles, eventParticipants, teams } from '@/db/schema';
import { nestParts } from '@/lib/combo';
import { eq } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import TilesClient from './TilesClient';
import TerritoryRegionsPanel from './TerritoryRegionsPanel';
import { poolNeed, regionOrder, regionWorth, rotationSlot } from '@/lib/gameModes/territory';
import { territoryContentRows, TERRITORY_CONTENT, TERRITORY_STARTER_WORTH } from '@/lib/gameModes/territoryStarter';
import { tilesFrozenByStart } from '@/lib/practiceRules';
import { tsMs } from '@/lib/gameModes/territoryDb';
import { REGIONS } from '@/lib/gameModes/territoryMap';
import { deriveTileIcon } from '@/lib/tileIcons';
import { COMPETE_LABEL, isCompeteMeasure } from '@/lib/competeRules';
import TileSuggestionsPanel from './TileSuggestionsPanel';
import { getTierBands } from '@/lib/pluginConfig';
import { verifyUser } from '@/lib/auth';
import { boardJobsOn } from '@/lib/eventStaffTabs';
import { eventEditLocked } from '@/lib/eventLock';
import { parseEventRules, hasMissions } from '@/lib/eventRules';
import { eventAxes, supportsMissions } from '@/lib/eventAxes';
import { atLeast, hasPlatformRole } from '@/lib/clanRoles';
import { CAN_WRITE } from '@/lib/platformAccess';
import { clanHasCoffer, getCofferBalance } from '@/lib/coffer';
import { withSearchText } from '@/lib/tileSearchText';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { idParam } from '@/lib/routeIds';
import { withLabFlag } from '@/lib/lab';
import BoardModeBar from '@/components/events/BoardModeBar';
import { boardModesForSession } from '@/lib/eventStaffTabs';
import { eventStage } from '@/lib/eventStage';
import { runEventGuideFor } from '@/lib/runEventGuide';
import { hasBingoChannel } from '@/lib/discord';
import { isFriendsHost } from '@/lib/friendEventRules';
import { isPointsMode } from '@/lib/utils';
import { boardChecklistIssues } from '@/lib/boardChecklistIssues';
import GettingReady from '../GettingReady';
import { getStageCounts } from '@/lib/eventStageCounts';
import OwnCharacterNudge from '../OwnCharacterNudge';
import EmptyRosterNotice from '../EmptyRosterNotice';
import BoardRules from '../BoardRules';

export const dynamic = 'force-dynamic';

export default async function EventTilesPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const clan = await requireClan();
  const { eventId } = await params;
  const id = idParam(eventId);

  // Whose event is this? Ids are global and this one came from the URL.
  await requireEventForPage(id);
  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) notFound();
  // "Hide the tiles from other staff" (lib/boardOwner): their Edit is locked, so this goes to Manage.
  if (await tileWorkKeptOff(event.id)) redirect(await clanHref(`/admin/events/${event.id}?mode=manage`));

  // Given this board's money but not its tiles, by someone who edits tiles on another board: the
  // layout lets either job in, so the tiles ask for theirs.
  const viewer = await verifyUser();
  if (viewer?.role === 'editor' && !(await boardJobsOn(viewer, id)).edits) redirect(await clanHref(`/admin/events/${id}/signups`));

  // A lab board carries `lab`, so its tiles stay editable while it runs (lib/practiceRules tilesFrozenByStart).
  const editorEvent = await withLabFlag(clientEvent(event));
  const [rawTiles, tierBands, user, eventPlayers] = await Promise.all([
    db.select().from(tiles).where(eq(tiles.eventId, id)),
    getTierBands(clan.id),
    verifyUser(),
    db.select({ teamId: eventParticipants.teamId }).from(eventParticipants).where(eq(eventParticipants.eventId, id)),
  ]);

  // "Also hide from event staff" (lib/raceHideAhead): staff who don't see through get every tile as
  // a locked "?" here, the start included, and the whole-board tools (map save, bulk edits, import)
  // refuse them.
  const eventTiles = await maskRaceTilesForAuthoring(event, rawTiles);
  const staffHideLocked = await staffHideBlocksSession(event);

  // Does this board actually have multi-person teams? Team-shaped tile options (Team Total vs Solo,
  // shared-kill credit, minimum teammates) describe nothing on an individual ladder, so the editor
  // drops them there. Every other format is team play by definition; a ladder only counts as team
  // play once some team really holds more than one player.
  const playersPerTeam = new Map<number, number>();
  for (const p of eventPlayers) {
    if (p.teamId != null) playersPerTeam.set(p.teamId, (playersPerTeam.get(p.teamId) ?? 0) + 1);
  }
  const axes = eventAxes(event);
  // Whether team-shaped tile options mean anything: an individual board only becomes team play once
  // some team really holds more than one player.
  const teamPlay = axes.competitors === 'teams' || [...playersPerTeam.values()].some((n) => n > 1);

  // TWO QUESTIONS, and collapsing them into one is what made this page go quiet. `supportsMissions`
  // asks whether the board could ever carry a mission — a shape question, permanent. `hasMissions`
  // asks whether the host has turned them on, which is a setting they can change in a second.
  //
  // Both were ANDed into one flag, and a false flag hid the mission control entirely. So a host who
  // had not saved the Missions panel — or had, and was looking at a board that could carry them —
  // got no toggle and no reason: "I can't add missions" with nothing on screen to argue with. The
  // shape question decides whether the control exists; the setting decides whether it is usable,
  // and says what to do about it.
  const missionsAllowed = supportsMissions(axes);
  const missionsEnabled = missionsAllowed && hasMissions(parseEventRules(event.rules));

  // What the coffer can cover, so a mission prize can be authored against a real number instead of
  // a hope. Only read where missions are actually on offer — every other board pays no gp.
  // A competitive tile's coin prizes (lib/challengePrizes) are offered only to a clan that keeps a
  // coffer, and never on a practice board.
  const hasCoffer = !event.practice && (await clanHasCoffer(clan.id));
  const coffer = missionsEnabled || hasCoffer ? await getCofferBalance(clan.id) : null;

  const fixedGrid = (event.format ?? 'bingo') === 'bingo' && (event.scoringMode ?? 'tiles') === 'tiles';

  // For the staff tile drawer a started board opens (every team's progress on a tile).
  const boardTeams = await db
    .select({ id: teams.id, name: teams.name, color: teams.color })
    .from(teams)
    .where(eq(teams.eventId, event.id));

  // Territory war: the tiles read as "Regions" (each region's hold challenge), above the editor.
  const territory = parseEventRules(event.rules).territory;
  const squares = eventTiles.filter((t) => !t.mission && t.parentTileId == null);
  // Rotating regions: each region's pool in order, the war's need, and the board's spare tiles.
  const regionPanel = territory
    ? (() => {
        const order = regionOrder(territory, squares);
        const byId = new Map(squares.map((t) => [t.id, t]));
        const startMs = tsMs(event.startDate);
        const endMs = tsMs(event.forceEndedAt) ?? tsMs(event.endDate);
        const slot = rotationSlot(territory, startMs, Date.now());
        const brief = (id: number) => {
          const t = byId.get(id)!;
          return { id, label: t.label, icon: deriveTileIcon(t), measure: isCompeteMeasure(t.compete) ? COMPETE_LABEL[t.compete] : null };
        };
        const inRegions = new Set(Object.values(order).flat());
        return {
          rotateHours: territory.rotateHours,
          need: poolNeed(territory, startMs, endMs),
          days: startMs != null && endMs != null && endMs > startMs ? Math.max(1, Math.round((endMs - startMs) / 86_400_000)) : null,
          locked: tilesFrozenByStart(event),
          spare: squares.filter((t) => !inRegions.has(t.id)).map((t) => brief(t.id)),
          rows: REGIONS.map((r) => ({
            key: r.key,
            name: r.name,
            worth: regionWorth(r.key, territory),
            raid: (TERRITORY_STARTER_WORTH[r.key] ?? 0) > 1,
            listSize: TERRITORY_CONTENT[r.key].length,
            // Its list's entries the pool doesn't have yet: what "Pick your own" offers besides spare tiles.
            unused: (() => {
              const have = new Set(order[r.key].map((id) => byId.get(id)?.label));
              return territoryContentRows(r.key).map((row) => String(row.label)).filter((l) => !have.has(l));
            })(),
            live: order[r.key].length ? slot % order[r.key].length : null,
            tiles: order[r.key].map(brief),
          })),
        };
      })()
    : null;

  // The board's mode switch, and before the start the checklist folded into "Getting ready" (it was
  // the top of the Overview page, which the Board tab's Manage mode replaced).
  const stage = eventStage(event);
  const modes = await boardModesForSession(event);
  const guide = stage === 'build' && !isFriendsHost(clan) ? await runEventGuideFor(event) : null;
  const discordReady = guide ? await hasBingoChannel(clan.id).catch(() => false) : false;
  const realTiles = eventTiles.filter((t) => !t.mission && t.parentTileId == null);

  return (
    <>
    {modes && (
      <BoardModeBar modes={modes} active="edit">
        {guide && !guide.complete && (
          <GettingReady
            view={guide}
            event={clientEvent(event)}
            tileCount={(await getStageCounts(event.id)).tileCount}
            issues={boardChecklistIssues(realTiles, event.id, isPointsMode(event.scoringMode))}
            discordReady={discordReady}
          />
        )}
        <BoardRules eventId={event.id} />
      </BoardModeBar>
    )}
    {stage === 'build' && <OwnCharacterNudge eventId={event.id} />}
    {stage === 'build' && <EmptyRosterNotice clanId={event.clanId} eventId={event.id} entry={event.entry} />}
    {regionPanel && <TerritoryRegionsPanel eventId={event.id} {...regionPanel} />}
    {/* Suggestions come from co-host clans; a creator space has none (lib/coHost coHostKindRefusal),
        and nor does a practice board (it has no co-hosts). */}
    {!isCreatorSpace(clan) && !event.practice && (
      <TileSuggestionsPanel
        eventId={event.id}
        fixedGrid={fixedGrid}
        tiles={eventTiles.filter((t) => !t.mission && t.parentTileId == null).map((t) => ({ id: t.id, label: t.label }))}
      />
    )}
    <TilesClient
      event={editorEvent}
      // Board cells, each combo carrying its parts (lib/combo) — the editor edits them together.
      tiles={withSearchText(nestParts(eventTiles))}
      tierBands={tierBands}
      isAdmin={atLeast(user?.role, 'admin')}
      editLocked={eventEditLocked(event)}
      teamPlay={teamPlay}
      missionsAllowed={missionsAllowed}
      missionsEnabled={missionsEnabled}
      cofferAvailable={missionsEnabled ? coffer?.available ?? null : null}
      prizeCoffer={hasCoffer ? coffer?.available ?? 0 : null}
      // Rendering only; the lab API reads the platform role live from the row.
      canLab={hasPlatformRole(user?.platformRole, CAN_WRITE)}
      staffHideLocked={staffHideLocked}
      teams={boardTeams}
    />
    </>
  );
}
