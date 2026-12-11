import ClanLink from '@/components/ClanLink';
import SaveAsPresetButton from '@/components/SaveAsPresetButton';
import StreamOverlayCard from '@/app/admin/dashboard/StreamOverlayCard';
import { clientEvent } from '@/lib/clientRows';
import { cohostsForEvent } from '@/lib/coHost';
import { settlementForEvent } from '@/lib/coHostSettlement';
import { eventHasStarted } from '@/lib/completionGate';
import { eventAxes, supportsMissions } from '@/lib/eventAxes';
import { parseEventRules } from '@/lib/eventRules';
import MissionAdminPanel from '@/components/MissionAdminPanel';
import StartProofAdminPanel from '@/components/StartProofAdminPanel';
import { staffTab } from '@/lib/eventSettingsTabs';
import { getBoard } from '@/lib/libraryBoards';
import { getTierBands } from '@/lib/pluginConfig';
import EventEditorsPanel from '../EventEditorsPanel';
import RulebookPanel from '../RulebookPanel';
import AccessPanel from '../teams/AccessPanel';
import CoHostPanel from '../teams/CoHostPanel';
import AccountsPanel from './AccountsPanel';
import BoardLibraryPanel from './BoardLibraryPanel';
import ChatSettingsPanel from './ChatSettingsPanel';
import EntryGatePanel from './EntryGatePanel';
import EventLookPanel from './EventLookPanel';
import SettingsCard from './SettingsCard';
import SettingsClient from './SettingsClient';
import WhoGetsAddedPanel from './WhoGetsAddedPanel';
import EntryFeePanel from './EntryFeePanel';
import SignupDatesPanel from './SignupDatesPanel';
import JoinStepsCard from './JoinStepsCard';
import TeamsMadePanel from './TeamsMadePanel';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { eventSignups, surveyQuestions } from '@/db/schema';
import { toQuestionView } from '@/lib/survey';
import SignupFieldsCard from '../SignupFieldsCard';
import SurveyClient from '../survey/SurveyClient';
import { placementOf } from '@/lib/teamPlacement';
import BattleshipSettingsPanel from '../BattleshipSettingsPanel';
import TerritorySettingsPanel from '../TerritorySettingsPanel';
import { deriveTileIcon } from '@/lib/tileIcons';
import EliminationSettingsPanel from '../EliminationSettingsPanel';
import SnakesSettingsPanel from '../SnakesSettingsPanel';
import type { boardTiles, loadSettings } from './load';

/**
 * The sections of an event's one Settings page (page.tsx), one per former tab. Each was its own page
 * under /settings/<tab>; they are one scroll now, in the order lib/eventSettingsTabs gives, and the
 * old addresses forward to their section (OldTabRedirect).
 */
type Loaded = Awaited<ReturnType<typeof loadSettings>>;
type Tiles = Awaited<ReturnType<typeof boardTiles>>;

/** What the event is and when it runs: its name and look, its format and its dates. */
export function EventSection({ s, tiles }: { s: Loaded; tiles: Tiles }) {
  const { event, clan } = s;
  return (
    <>
      <div id="look" className="scroll-mt-28 rounded-xl">
        <EventLookPanel
          eventId={event.id}
          eventName={event.name}
          clanLogoUrl={clan.logoUrl}
          initialIcon={event.iconUrl}
          initialBanner={event.bannerUrl}
          initialBannerPosition={event.bannerPosition ?? null}
        />
      </div>
      <SettingsClient event={clientEvent(event)} tiles={tiles} section="event" />
    </>
  );
}

/** A game mode's own rules (lib/gameModes): its section comes straight after Event. */
export function ModeSection({ s, tiles }: { s: Loaded; tiles: Tiles }) {
  const mode = s.kind.mode;
  if (!mode) return null;
  const event = clientEvent(s.event);
  // Board squares only: combo parts are already out (load.ts), missions are never squares.
  const squares = tiles.filter((t) => !t.mission && t.parentTileId == null).map((t) => ({ id: t.id, label: t.label, position: t.position, icon: t.icon }));
  return (
    <div id="game-mode" className="scroll-mt-28 rounded-xl">
      {mode === 'battleship' && <BattleshipSettingsPanel event={event} tiles={squares} />}
      {mode === 'territory' && (
        <TerritorySettingsPanel
          event={event}
          // Each region's row shows its challenge's icon and how it is won (lib/tileIcons, lib/competeRules).
          tiles={tiles.filter((t) => !t.mission && t.parentTileId == null).map((t) => ({ id: t.id, label: t.label, position: t.position, icon: deriveTileIcon(t), compete: t.compete }))}
        />
      )}
      {mode === 'elimination' && <EliminationSettingsPanel event={event} tiles={squares} />}
      {mode === 'snakes' && <SnakesSettingsPanel event={event} tiles={squares} />}
    </div>
  );
}

/** When tiles are seen and open, the standings curtain, worlds. */
export async function BoardSection({ s, tiles }: { s: Loaded; tiles: Tiles }) {
  const { event } = s;
  // The HOST's bands: the board's tiles were priced against them.
  const tierBands = event.scoringMode === 'points' ? await getTierBands(event.clanId) : undefined;
  return <SettingsClient event={clientEvent(event)} tiles={tiles} section="board" tierBands={tierBands} />;
}

/** The rules players read and the Discord announcement that carries them. */
export function RulesSection({ s, tiles }: { s: Loaded; tiles: Tiles }) {
  const rules = parseEventRules(s.event.rules);
  const ev = clientEvent(s.event);
  // Missions and the starting shot, while off. Once on they are run from Overview (missions are
  // announced from there, and the starting shot becomes the review list), so they show there instead.
  const missionsHere = rules.mission == null && supportsMissions(eventAxes(s.event));
  const startShotHere = rules.startProof == null && !eventHasStarted(s.event);
  return (
    <>
      <div id="rulebook" className="scroll-mt-28 rounded-xl">
        <RulebookPanel eventId={s.id} />
      </div>
      {missionsHere && (
        <div id="missions" className="scroll-mt-28 rounded-xl">
          <MissionAdminPanel event={ev} tiles={tiles} allowed />
        </div>
      )}
      {startShotHere && (
        <div id="start-proof" className="scroll-mt-28 rounded-xl">
          <StartProofAdminPanel event={ev} />
        </div>
      )}
    </>
  );
}

/** Who sees and enters it, a streamed event's "who can join" gate, and the co-hosts and their pot. */
export async function AccessSection({ s }: { s: Loaded }) {
  const { id, event, kind } = s;
  // Co-hosting is between in-game clans; a creator space has none (lib/coHost coHostKindRefusal).
  const [cohosts, settlement] = kind.creator ? [null, null] : await Promise.all([cohostsForEvent(id), settlementForEvent(id)]);
  return (
    <>
      <div id="access" className="scroll-mt-28 rounded-xl">
        <AccessPanel eventId={id} creator={kind.creator} />
      </div>
      {kind.streams && (
        <div id="gate" className="scroll-mt-28 rounded-xl">
          <EntryGatePanel eventId={id} />
        </div>
      )}
      {!kind.creator && cohosts && (
        <div id="cohosts" className="scroll-mt-28 rounded-xl">
          <CoHostPanel eventId={id} initial={cohosts} cashPolicy={event.cashPolicy} settlement={settlement} />
        </div>
      )}
    </>
  );
}

/**
 * Joining & teams: the one way from signing up to playing on a team (lib/joinFlow), in the order a
 * player goes through it. The form and the staff OK, the fee, how teams are made, and how many
 * characters each person brings. These sat on the Sign-ups page, the Teams page and Entry.
 */
export async function JoiningSection({ s }: { s: Loaded }) {
  const { id, event, kind } = s;
  // Weekly competitions enter the roster as it stands: no sign-ups, no teams.
  if (['sotw', 'botw', 'eff'].includes(event.format ?? '')) {
    return <p className="text-sm text-text-muted">Weekly competitions enter your roster as it stands, so there is no joining to set up.</p>;
  }
  const started = eventHasStarted(event) || !!event.forceEndedAt;
  const waiting = await db
    .select({ id: eventSignups.id })
    .from(eventSignups)
    .where(and(eq(eventSignups.eventId, id), eq(eventSignups.status, 'pending')));
  // This board's own sign-up questions, scoped to the stage (the post-event survey is not these).
  const signupQuestions = (
    await db.select().from(surveyQuestions).where(and(eq(surveyQuestions.eventId, id), eq(surveyQuestions.stage, 'signup')))
  )
    .sort((a, b) => a.position - b.position)
    .map(toQuestionView);
  const placement = placementOf(event);
  const solo = placement === 'solo' || event.format === 'individual';
  return (
    <>
      <JoinStepsCard
        eventId={id}
        event={{
          signupsEnabled: event.signupsEnabled,
          signupsAutoApprove: event.signupsAutoApprove,
          autoEnroll: event.autoEnroll,
          signupFee: event.signupFee,
          guestSignupFee: event.guestSignupFee,
          teamPlacement: placement,
          teamFormation: event.teamFormation,
          startDate: event.startDate,
        }}
      />
      <WhoGetsAddedPanel
        eventId={id}
        initialSignups={event.signupsEnabled !== false}
        initialStraightIn={event.signupsAutoApprove}
        waitingIds={waiting.map((w) => w.id)}
        placement={solo || eventAxes(event).competitors === 'individuals' ? 'individual' : 'draft_pool'}
        started={started}
      />
      {/* What the form asks, and this board's own questions (they were on the Sign-ups page). */}
      {s.isAdmin && (
        <div id="signup-form" className="scroll-mt-28 space-y-6 rounded-xl">
          <SignupFieldsCard eventId={id} />
          <SurveyClient eventId={id} stage="signup" ended={false} initialQuestions={signupQuestions} responseCount={0} templates={[]} />
        </div>
      )}
      {event.signupsEnabled !== false && (
        <SignupDatesPanel
          eventId={id}
          initial={{ signupOpensAt: event.signupOpensAt, signupDeadline: event.signupDeadline, captainSelectionDeadline: event.captainSelectionDeadline }}
          drafts={placement === 'draft'}
        />
      )}
      <EntryFeePanel
        eventId={id}
        initialFee={event.signupFee}
        initialGuestFee={event.guestSignupFee}
        initialAddedPool={event.addedPrizePool}
        initialPaymentDeadline={event.paymentDeadline}
        creator={kind.creator}
      />
      <TeamsMadePanel
        eventId={id}
        initial={{ placement, teamCount: event.teamCount, teamCap: event.teamCap, teamChoice: parseEventRules(event.rules).teamChoice }}
        perClan={event.teamFormation === 'per_clan'}
        lockedWhy={
          started
            ? 'The board has started, so teams stay as they are. Move people one by one on Players & teams.'
            : event.draftStatus !== 'none'
              ? 'A draft is under way. Finish or reset it on Players & teams to change this.'
              : null
        }
      />
      <div id="accounts" className="scroll-mt-28 rounded-xl">
        <AccountsPanel
          eventId={id}
          initialMax={event.maxAccountsPerPerson}
          initialSlot={event.accountSlotMode === 'per-account' ? 'per-account' : 'per-person'}
          started={started}
          solo={solo}
        />
      </div>
    </>
  );
}

/** The board's event chat, team-chat privacy, pausing it and the in-game drops feed. */
export function ChatSection({ s }: { s: Loaded }) {
  if (!s.isAdmin) return <p className="text-sm text-text-muted">Chat is set by the {s.kind.creator ? 'space' : 'clan'}&rsquo;s admins.</p>;
  return <ChatSettingsPanel eventId={s.id} creator={s.kind.creator} />;
}

/** A clan's board staff: one job on this board for someone who shouldn't have it everywhere. */
export function StaffSection({ s }: { s: Loaded }) {
  return s.isAdmin ? (
    <div id="staff" className="scroll-mt-28 rounded-xl">
      <EventEditorsPanel eventId={s.id} />
    </div>
  ) : (
    <p className="text-sm text-text-muted">Only the clan&rsquo;s admins hand out board jobs.</p>
  );
}

/** The OBS overlay and channel panels, and in a space its mods (board staff). */
export function StreamSection({ s }: { s: Loaded }) {
  const { id, kind, isAdmin } = s;
  if (!isAdmin) return <p className="text-sm text-text-muted">The overlay and mods are set by the {kind.creator ? 'space' : 'clan'}&rsquo;s admins.</p>;
  return (
    <>
      <div id="overlay" className="scroll-mt-28 rounded-xl">
        <SettingsCard
          title="Stream overlay"
          description="Browser sources for OBS: the standings, the drop feed or the board, in your look and colour. Channel panels for your About section are underneath."
        >
          <StreamOverlayCard eventId={id} defaultOpen embedded goals={!!kind.goals} />
        </SettingsCard>
      </div>
      {staffTab(kind) === 'stream' && (
        <div id="staff" className="scroll-mt-28 rounded-xl">
          <EventEditorsPanel eventId={id} />
        </div>
      )}
    </>
  );
}

/** Run it again (template, library), share it, repair it, and the danger zone. */
export async function MoreSection({ s, tiles }: { s: Loaded; tiles: Tiles }) {
  const { event, isAdmin } = s;
  const sourceBoard = event.libraryBoardId ? await getBoard(event.libraryBoardId) : null;
  return (
    <>
      {isAdmin && (
        <div id="template" className="scroll-mt-28 rounded-xl">
          <SettingsCard title="Save as a template" description="Keeps the type, size and every tile, so you can start an identical board from New event.">
            <SaveAsPresetButton eventId={event.id} defaultName={event.name} />
          </SettingsCard>
        </div>
      )}
      {isAdmin && (
        <div id="library" className="scroll-mt-28 rounded-xl">
          <BoardLibraryPanel
            eventId={event.id}
            eventName={event.name}
            source={sourceBoard ? { id: sourceBoard.id, title: sourceBoard.title, origin: sourceBoard.origin } : null}
          />
        </div>
      )}
      <SettingsClient event={clientEvent(event)} tiles={tiles} section="more" />
    </>
  );
}

/** Where the rest of this event's settings live, so nobody has to guess. */
export function ElsewhereNote({ id, creator }: { id: number; creator: boolean }) {
  const link = (href: string, label: string) => (
    <ClanLink href={href} className="text-gold hover:text-gold-light">
      {label}
    </ClanLink>
  );
  return (
    <p className="mt-10 border-t border-card-border pt-4 text-[13px] text-text-muted">
      Also for this event: {link(`/admin/events/${id}/discord`, 'Discord posts')}, {link(`/admin/events/${id}/payouts`, 'Prizes')} and{' '}
      {link(`/admin/events/${id}/signups`, 'Sign-ups and fees')}. For every event in the {creator ? 'space' : 'clan'}: {link('/admin/rules', 'Rules & scoring')}
      {!creator && <>, and {link('/admin/integrations#discord-event-posts', 'default event posts')}</>}.
    </p>
  );
}
