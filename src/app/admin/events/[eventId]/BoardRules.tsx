import { atLeast } from '@/lib/clanRoles';
import { boardOwnerCandidates, boardOwnerFor, mayChangeOwner } from '@/lib/boardOwner';
import { tabsFor } from '@/lib/eventSettingsTabs';
import BoardOwnerPanel from './BoardOwnerPanel';
import BoardRulesDrawer, { BoardRulesPart } from './BoardRulesDrawer';
import { boardTiles, loadSettings } from './settings/load';
import { BoardSection, ModeSection, RulesSection, StaffSection } from './settings/sections';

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
  const blurb = (k: string) => tabs.find((t) => t.key === k)?.blurb ?? '';
  const session = s.session;
  const [owner, candidates] = await Promise.all([boardOwnerFor(s.event), boardOwnerCandidates(s.event.clanId)]);
  const clanOwner = !!session && (session.isOwner || atLeast(session.role, 'owner'));

  return (
    <BoardRulesDrawer>
      {s.kind.mode && (
        <BoardRulesPart id="tab-mode" title={tabs.find((t) => t.key === 'mode')?.label ?? 'Game mode'} blurb={blurb('mode')}>
          <ModeSection s={s} tiles={tiles} />
        </BoardRulesPart>
      )}
      <BoardRulesPart id="tab-board" title="How it plays" blurb={blurb('board')}>
        <BoardSection s={s} tiles={tiles} />
      </BoardRulesPart>
      <BoardRulesPart id="tab-rules" title="Rules" blurb={blurb('rules')}>
        <RulesSection s={s} tiles={tiles} />
      </BoardRulesPart>
      {!s.event.practice && (
        <BoardRulesPart id="tab-staff" title="People" blurb="Who organizes this board, and who helps: tile editors and treasurers.">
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

