import { atLeast } from '@/lib/clanRoles';
import { boardOwnerCandidates, boardOwnerFor, mayChangeOwner } from '@/lib/boardOwner';
import { boardRulesParts, tabsFor } from '@/lib/eventSettingsTabs';
import BoardOwnerPanel from './BoardOwnerPanel';
import BoardRulesDrawer, { BoardRulesPart } from './BoardRulesDrawer';
import { boardTiles, loadSettings } from './settings/load';
import { BoardSection, ModeSection, RulesSection, StaffSection } from './settings/sections';
import RaceRulesPanel from './RaceRulesPanel';
import { parseEventRules } from '@/lib/eventRules';
import { mayChangeStaffHide } from '@/lib/raceHideAheadDb';
import { db } from '@/db';
import { tiles as tilesTable } from '@/db/schema';
import { and, eq, isNotNull } from 'drizzle-orm';

/**
 * The Board & rules drawer for the Board's Edit and Manage modes (BoardRulesDrawer), filled with the
 * sections that left Settings for it (lib/eventSettingsTabs BOARD_RULES_TABS). Null for anyone who
 * can't change settings, and for a goals board, whose settings stay where they were.
 */
export default async function BoardRules({ eventId }: { eventId: number }) {
  const s = await loadSettings(String(eventId));
  if (!s.isAdmin || s.kind.goals) return null;
  const tiles = await boardTiles(eventId);
  const tabs = tabsFor(s.kind, { withBoardRules: true });
  // Headings and which parts there are: shared with the list on Settings (lib/eventSettingsTabs).
  const parts = new Map(boardRulesParts(s.kind, { race: s.event.format === 'tilerace', practice: !!s.event.practice }).map((p) => [p.key, p]));
  const title = (k: 'mode' | 'race' | 'board' | 'rules' | 'staff') => parts.get(k)?.label ?? '';
  const blurb = (k: string) => tabs.find((t) => t.key === k)?.blurb ?? '';
  const session = s.session;
  const [owner, candidates] = await Promise.all([boardOwnerFor(s.event), boardOwnerCandidates(s.event.clanId)]);
  const clanOwner = !!session && (session.isOwner || atLeast(session.role, 'owner'));
  // A tile race's own rules, which sat under the Edit map (./RaceRulesPanel).
  const race = s.event.format === 'tilerace' ? await raceRulesProps(s.event, session) : null;

  return (
    <BoardRulesDrawer>
      {parts.has('mode') && (
        <BoardRulesPart id="tab-mode" title={title('mode')} blurb={blurb('mode')}>
          <ModeSection s={s} tiles={tiles} />
        </BoardRulesPart>
      )}
      {race && (
        <BoardRulesPart id="race-rules" title={title('race')} blurb="What happens at a fork, easier options and hidden tiles. Each one saves as you change it.">
          <RaceRulesPanel {...race} />
        </BoardRulesPart>
      )}
      <BoardRulesPart id="tab-board" title={title('board')} blurb={blurb('board')}>
        <BoardSection s={s} tiles={tiles} />
      </BoardRulesPart>
      <BoardRulesPart id="tab-rules" title={title('rules')} blurb={blurb('rules')}>
        <RulesSection s={s} tiles={tiles} />
      </BoardRulesPart>
      {parts.has('staff') && (
        <BoardRulesPart id="tab-staff" title={title('staff')} blurb="Who organizes this board, and who helps: tile editors and treasurers.">
          <BoardOwnerPanel
            eventId={eventId}
            owner={owner}
            candidates={candidates}
            ownerOnly={s.event.ownerOnly}
            canChange={mayChangeOwner(session, s.event)}
            canTake={clanOwner && owner?.userId !== session?.userId}
          />
          {!s.kind.creator && <StaffSection s={s} />}
        </BoardRulesPart>
      )}
    </BoardRulesDrawer>
  );
}


async function raceRulesProps(
  event: { id: number; rules: string | null; startDate: string | null; forceEndedAt: string | null },
  session: Parameters<typeof mayChangeStaffHide>[0],
) {
  const rules = parseEventRules(event.rules);
  // Board tiles with an easier option: the easier options are tiles of their own, under their tile.
  const easier = await db
    .selectDistinct({ parent: tilesTable.parentTileId })
    .from(tilesTable)
    .where(and(eq(tilesTable.eventId, event.id), isNotNull(tilesTable.easeLevel)));
  return {
    eventId: event.id,
    eventStarted: !!event.forceEndedAt || (!!event.startDate && new Date(event.startDate) <= new Date()),
    raceBank: rules.raceBank,
    raceRoad: rules.raceRoad,
    raceHideAhead: rules.raceHideAhead,
    raceEase: rules.raceEase,
    raceLifelines: rules.raceLifelines,
    standingsHidden: rules.standings.visibility !== 'live',
    canChangeStaffHide: await mayChangeStaffHide(session),
    withEasier: easier.filter((r) => r.parent != null).length,
  };
}
