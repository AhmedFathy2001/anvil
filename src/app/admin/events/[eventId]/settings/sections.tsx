import { currentGearPrices } from '@/lib/gearPricesDb';
import ClanLink from '@/components/ClanLink';
import SaveAsPresetButton from '@/components/SaveAsPresetButton';
import StreamOverlayCard from '@/app/admin/dashboard/StreamOverlayCard';
import { eventAxes } from '@/lib/eventAxes';
import { clientEvent } from '@/lib/clientRows';
import { atLeast } from '@/lib/clanRoles';
import { cohostsForEvent } from '@/lib/coHost';
import { settlementForEvent } from '@/lib/coHostSettlement';
import { eventHasStarted } from '@/lib/completionGate';
import { parseEventRules } from '@/lib/eventRules';
import StartProofAdminPanel from '@/components/StartProofAdminPanel';
import { staffTab } from '@/lib/eventSettingsTabs';
import { getBoard } from '@/lib/libraryBoards';
import { getTierBands } from '@/lib/pluginConfig';
import EventEditorsPanel from '../EventEditorsPanel';
import RulebookPanel from '../RulebookPanel';
import AccessPanel from '../teams/AccessPanel';
import { clanTeamsOf } from '@/lib/perClanTeams';
import CoHostPanel from '../teams/CoHostPanel';
import AccountsPanel from './AccountsPanel';
import LuckyTilePanel from './LuckyTilePanel';
import OneLineSetting from './OneLineSetting';
import SharedAccountsPanel from './SharedAccountsPanel';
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
import { getEventPrizePool, parsePlacementSplit, placementAmounts } from '@/lib/payouts';
import SignupFieldsCard from '../SignupFieldsCard';
import SurveyClient from '../survey/SurveyClient';
import { placementOf } from '@/lib/teamPlacement';
import BattleshipSettingsPanel from '../BattleshipSettingsPanel';
import TerritorySettingsPanel from '../TerritorySettingsPanel';
import { deriveTileIcon } from '@/lib/tileIcons';
import EliminationSettingsPanel from '../EliminationSettingsPanel';
import SnakesSettingsPanel from '../SnakesSettingsPanel';
import RaceRulesPanel from '../RaceRulesPanel';
import { raceRulesProps } from '../raceRulesProps';
import RegionUnlocksPanel from '../RegionUnlocksPanel';
import MonthEndPanel from '@/components/MonthEndPanel';
import { isLadderFormat } from '@/lib/utils';
import { modeKeyFor } from '@/lib/eventModes';
import { playsSolo, type boardTiles, type loadSettings } from './load';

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
      <SettingsClient event={clientEvent(event)} tiles={tiles} section="event" limited={!s.isAdmin} />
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
          tileLinks={s.isAdmin || !!s.session?.canEditTiles}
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
  // Gear budgets are tiles' (lib/gearPrices): a weekly competition and a goals board have none to price.
  let gearPrices: string | undefined;
  if (s.isAdmin && !s.kind.weekly && !s.kind.goals) {
    const [clan, own] = await Promise.all([currentGearPrices(event.clanId, null), currentGearPrices(event.clanId, event.id)]);
    gearPrices = [clan.length ? `${clan.length} set by your clan` : '', own.length ? `${own.length} just for this event` : ''].filter(Boolean).join(', ') || 'Market prices only';
  }
  const settings = <SettingsClient event={clientEvent(event)} tiles={tiles} section="board" tierBands={tierBands} gearPrices={gearPrices} limited={!s.isAdmin} />;
  // A tile race's own rules sit in the Board & rules drawer for an admin (BoardRules); this is their only place for anyone else.
  const race = !s.isAdmin && event.format === 'tilerace' ? await raceRulesProps(event, s.session) : null;
  // Point Hunt only (lib/regionUnlocks): a plain points task list, not a game mode or a drip-feed board.
  // Shown while on even if the board later changed type, so it can be switched off.
  const regions = modeKeyFor(event.format, event.scoringMode, event.rules) === 'leagues' || !!parseEventRules(event.rules).regionUnlocks;
  // The month's winner gets a Discord role, which is an admin's to hand out.
  const ladder = s.isAdmin && isLadderFormat(event.format);
  if (!regions && !ladder && !race) return settings;
  return (
    <>
      {race && (
        <div id="race-rules" className="scroll-mt-28 rounded-xl">
          {race.eventStarted ? (
            <p className="text-sm text-text-muted">The race has started, so only an admin can change what happens at a fork, easier options and hidden tiles.</p>
          ) : (
            <RaceRulesPanel {...race} />
          )}
        </div>
      )}
      {settings}
      {regions && <RegionUnlocksPanel event={clientEvent(event)} />}
      {ladder && (
        <div id="month-end" className="scroll-mt-28 rounded-xl">
          <MonthEndPanel event={clientEvent(event)} />
        </div>
      )}
    </>
  );
}

/** The rules players read and the Discord announcement that carries them. */
export function RulesSection({ s }: { s: Loaded }) {
  const rules = parseEventRules(s.event.rules);
  const ev = clientEvent(s.event);
  // The starting shot, while off. Once on it is run from Overview (it becomes the review list).
  // Missions are not here: adding one on the board is what turns them on, and their timing sits beside them.
  const startShotHere = rules.startProof == null && !eventHasStarted(s.event);
  return (
    <>
      <div id="rulebook" className="scroll-mt-28 rounded-xl">
        <RulebookPanel eventId={s.id} />
      </div>
      {/* Beside who can join (SignupsSection) everywhere that has sign-ups. */}
      {(s.kind.weekly || (s.kind.goals && rules.sharingChecks)) && <SharedAccountsPanel eventId={s.id} initial={rules.sharingChecks} />}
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
  const [cohosts, settlement, clanTeams] = kind.creator
    ? [null, null, null]
    : await Promise.all([cohostsForEvent(id), settlementForEvent(id), clanTeamsOf(event)]);
  return (
    <>
      <div id="access" className="scroll-mt-28 space-y-6 rounded-xl">
        <AccessPanel eventId={id} creator={kind.creator} />
      </div>
      {kind.streams && (
        <div id="gate" className="scroll-mt-28 rounded-xl">
          <EntryGatePanel eventId={id} />
        </div>
      )}
      {!kind.creator && cohosts && clanTeams && (
        <div id="cohosts" className="scroll-mt-28 rounded-xl">
          <CoHostPanel eventId={id} initial={cohosts} cashPolicy={event.cashPolicy} settlement={settlement} clanTeams={clanTeams} />
        </div>
      )}
    </>
  );
}

/** Weekly competitions enter the roster as it stands: no sign-ups, no teams, no prize split here. */
function isWeekly(event: Loaded['event']): boolean {
  return ['sotw', 'botw', 'eff'].includes(event.format ?? '');
}

/**
 * Sign-ups: how people ask to play, in the order a player goes through it. When the form opens and
 * closes, what it asks, whether staff OK each one, and the fee. These were the top half of one
 * "Joining & teams" section, where hosts could not find the dates.
 */
export async function SignupsSection({ s }: { s: Loaded }) {
  const { id, event, kind } = s;
  if (isWeekly(event)) {
    return <p className="text-sm text-text-muted">Weekly competitions enter your roster as it stands, so there are no sign-ups to set up.</p>;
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
  const solo = playsSolo(event);
  return (
    <>
      {/* Links to the Teams section, which a solo board doesn't have, land here. */}
      {solo && <span id="tab-joining" aria-hidden />}
      <JoinStepsCard
        eventId={id}
        limited={!s.isAdmin}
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
        // Letting people in is on Sign-ups, not part of this job.
        waitingIds={s.isAdmin ? waiting.map((w) => w.id) : []}
        placement={solo || eventAxes(event).competitors === 'individuals' ? 'individual' : 'draft_pool'}
        started={started}
      />
      {/* Everyone plays alone, so there is no Teams section: how many characters each brings is set here,
          and how to give the board teams after all is one line. */}
      {solo && (
        <>
          <CharactersPerPerson event={event} fees={s.isAdmin} />
          <OneLineSetting id="placement" title="How teams are made" value="No teams: everyone plays solo">
            <TeamsMade event={event} anchored limited={!s.isAdmin} />
          </OneLineSetting>
        </>
      )}
      <SharedAccountsPanel eventId={id} initial={parseEventRules(event.rules).sharingChecks} />
      {/* The panel carries #signup-dates; with sign-ups off, this note does, so the search still lands. */}
      {event.signupsEnabled !== false ? (
        <SignupDatesPanel
          eventId={id}
          initial={{ signupOpensAt: event.signupOpensAt, signupDeadline: event.signupDeadline, captainSelectionDeadline: event.captainSelectionDeadline }}
          drafts={placement === 'draft'}
        />
      ) : (
        <SettingsCard id="signup-dates" title="Sign-up dates" description="When the form opens and closes.">
          <p className="text-sm text-text-muted">Sign-ups are off on this board, so there are no dates to set. Turn the sign-up form on above to set them.</p>
        </SettingsCard>
      )}
      {/* What the form asks, and this board's own questions (they were on the Sign-ups page). */}
      <div id="signup-form" className="scroll-mt-28 space-y-6 rounded-xl">
        <SignupFieldsCard eventId={id} />
        <SurveyClient eventId={id} stage="signup" ended={false} initialQuestions={signupQuestions} responseCount={0} templates={[]} />
      </div>
      {s.isAdmin && <EntryFeePanel
        eventId={id}
        initialFee={event.signupFee}
        initialGuestFee={event.guestSignupFee}
        initialAddedPool={event.addedPrizePool}
        initialPaymentDeadline={event.paymentDeadline}
        creator={kind.creator}
      />}
    </>
  );
}

/** How players are put on teams. `anchored`: whatever draws it already carries #placement. */
function TeamsMade({ event, anchored, limited }: { event: Loaded['event']; anchored?: boolean; limited: boolean }) {
  return (
    <TeamsMadePanel
      eventId={event.id}
      anchored={anchored}
      limited={limited}
      initial={{ placement: placementOf(event), teamCount: event.teamCount, teamCap: event.teamCap, teamChoice: parseEventRules(event.rules).teamChoice }}
      perClan={event.teamFormation === 'per_clan'}
      lockedWhy={
        eventHasStarted(event) || !!event.forceEndedAt
          ? 'The board has started, so teams stay as they are. Move people one by one on Players & teams.'
          : event.draftStatus !== 'none'
            ? 'A draft is under way. Finish or reset it on Players & teams to change this.'
            : null
      }
    />
  );
}

/** How many of a person's characters may enter: under Teams, or under Sign-ups on a solo board. */
function CharactersPerPerson({ event, fees }: { event: Loaded['event']; fees: boolean }) {
  return (
    <div id="accounts" className="scroll-mt-28 rounded-xl">
      <AccountsPanel
        eventId={event.id}
        fees={fees}
        initialMax={event.maxAccountsPerPerson}
        initialSlot={event.accountSlotMode === 'per-account' ? 'per-account' : 'per-person'}
        started={eventHasStarted(event) || !!event.forceEndedAt}
        solo={playsSolo(event)}
        initialFeeMode={event.feeMode === 'per-account' ? 'per-account' : 'per-person'}
        hasFee={(event.signupFee ?? 0) > 0}
      />
    </div>
  );
}

/** Teams: how players are put on teams, and how many characters each person brings. Not on a solo board. */
export function JoiningSection({ s }: { s: Loaded }) {
  return (
    <>
      <TeamsMade event={s.event} limited={!s.isAdmin} />
      <CharactersPerPerson event={s.event} fees={s.isAdmin} />
    </>
  );
}

/**
 * Prizes: what is set now, and the one place to change it. The split per place is edited on the
 * event's Prizes page (with the pool, the coffer and paying the winners); a second editor here would
 * be two places to keep in step, so this says what is set and opens it.
 */
export async function PrizesSection({ s }: { s: Loaded }) {
  const { id, event } = s;
  if (isWeekly(event)) {
    return <p className="text-sm text-text-muted">A weekly competition&rsquo;s prizes are set on its own page.</p>;
  }
  const pool = await getEventPrizePool(id);
  const amounts = placementAmounts(event, pool.total);
  const shares = parsePlacementSplit(event.placementSplitPct);
  const btn = 'inline-flex min-h-11 items-center rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark hover:bg-gold-light';
  return (
    <>
      <SettingsCard
        id="prizes"
        title="What each place wins"
        description={
          shares.length > 0
            ? 'A share of the prize pool for each place, so prizes grow as more people pay to enter.'
            : 'Set a prize for each place: a share of the pool, or a fixed amount of gp.'
        }
      >
        {amounts.length > 0 ? (
          <ol className="mb-4 space-y-1 text-sm">
            {amounts.map((gp, i) => (
              <li key={i} className="flex justify-between gap-4">
                <span>{ordinalPlace(i + 1)}</span>
                <span className="font-semibold text-gold">
                  {gp.toLocaleString()} gp{shares[i] != null ? <span className="font-normal text-text-muted"> ({shares[i]}% of the pool)</span> : null}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mb-4 text-sm text-text-muted">No prizes set yet. Players see the prizes on the event page once you set them.</p>
        )}
        <ClanLink href={`/admin/events/${id}/payouts`} className={btn}>
          {amounts.length > 0 ? 'Change the prizes' : 'Set the prizes'}
        </ClanLink>
      </SettingsCard>
      <SettingsCard
        id="prize-pool"
        title="The prize pool"
        description="What the prizes are paid from: entry fees that are in, gp you add, and the clan coffer."
      >
        <p className="text-sm">
          <span className="font-semibold text-gold">{pool.total.toLocaleString()} gp</span> so far
          {pool.added > 0 ? `, with ${pool.added.toLocaleString()} gp added by you` : ''}
          {pool.cofferFunded > 0 ? ` and ${pool.cofferFunded.toLocaleString()} gp from the coffer` : ''}.
        </p>
        <p className="mt-2 text-[13px] text-text-muted">
          The entry fee and gp you add are{' '}
          <ClanLink href={`/admin/events/${id}/settings#fee`} className="text-gold hover:underline underline-offset-2">
            under Entry fee
          </ClanLink>
          , above. Paying the winners is on the{' '}
          <ClanLink href={`/admin/events/${id}/payouts`} className="text-gold hover:underline underline-offset-2">
            Prizes page
          </ClanLink>
          .
        </p>
      </SettingsCard>
    </>
  );
}

function ordinalPlace(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${tail} place`;
}

/** The board's event chat, team-chat privacy, pausing it and the in-game drops feed. */
export function ChatSection({ s }: { s: Loaded }) {
  return <ChatSettingsPanel eventId={s.id} creator={s.kind.creator} moderates={atLeast(s.session?.role, 'moderator')} />;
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

/** Run it again (template, library), share it, the recap's lucky tile, and the danger zone. */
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
      {isAdmin && tiles.length > 0 && (
        <LuckyTilePanel
          eventId={event.id}
          // A tile this viewer only sees as a "?" (lib/raceHideAhead) is not theirs to change.
          tiles={tiles.filter((t) => !('raceHidden' in t && t.raceHidden)).map((t) => ({ id: t.id, label: t.label, lottery: !!t.lottery }))}
        />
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
      Also for this event: {link(`/admin/events/${id}/discord`, 'Discord posts')}, {link(`/admin/events/${id}/payouts`, 'paying the winners')} and{' '}
      {link(`/admin/events/${id}/signups`, 'sign-up answers and fee proof')}. For every event in the {creator ? 'space' : 'clan'}: {link('/admin/rules', 'Rules & scoring')}
      {!creator && <>, and {link('/admin/integrations#discord-event-posts', 'default event posts')}</>}.
    </p>
  );
}
