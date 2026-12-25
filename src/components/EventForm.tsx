'use client';

import { QUIET_RUNS, repeatEvery } from '@/lib/weeklyRepeatPlan';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { keepBoard } from '@/lib/boardGen/code';
import type { TileCsvRow } from '@/lib/csvTiles';
import { EVENT_MODES as MODES, GAME_MODES, gridSizeHelp, type EventMode as Mode } from '@/lib/eventModes';
import { MAX_BOARD_TILES, MIN_GRID_SIDE } from '@/lib/gridDims';
import { TERRITORY_STARTER_WORTH, territoryStarterRows } from '@/lib/gameModes/territoryStarter';

import { eliminationLengthHours } from '@/lib/gameModes/elimination';
import { DEFAULT_ELIMINATION, TERRITORY_NEW_ROTATE_HOURS } from '@/lib/gameModes/rules';
import { GAME_MODE_DEFAULTS } from '@/lib/quickCreate';
import { defaultWeeklyTitle } from '@/lib/weeklyRepeatPlan';
import { BOSSES, EFFICIENCY_METRICS, RAIDS_ANY_MODE, SKILLS, SKILL_LABELS, metricKeys, weeklyMetricLabel } from '@/lib/constants';
import { MAX_WEEKLY_METRIC_KEYS, joinWeeklyMetricPicks, weeklyMetricPicks } from '@/lib/weeklyMetricInput';
import type { EventPreset } from '@/lib/eventPresets';
import type { RevealPolicy } from '@/lib/eventRules';
import Input from '@/components/Input';
import { formatGp, parseGpInput } from '@/lib/adminEventsFormat';
import { localDayIso } from '@/lib/gapPrefill';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import BoardShape from '@/components/BoardShape';
import DateRangeField from '@/components/DateRangeField';
import { formatLocalDateTime } from '@/lib/eventTime';
import BoardLibraryPicker from '@/components/BoardLibraryPicker';
import TileLibraryDraw from '@/components/TileLibraryDraw';
import type { LibraryTask } from '@/lib/tileLibrary';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import Checkbox from '@/components/Checkbox';
import Switch from '@/components/Switch';
import HuntFields, { DEFAULT_HUNT, huntPayload, huntPrizesPayload, huntUnchosen, type HuntFormValue } from '@/components/weekly/HuntFields';
import WeeklyModeFields, { DEFAULT_WEEKLY_MODE, type WeeklyModeValue } from '@/components/weekly/WeeklyModeFields';
import { useDialog } from '@/components/Confirm';
import { useDirtyForm, useUnsavedChanges } from '@/components/UnsavedChanges';
import { CountsOnChoice, PrizeCurrencyChoice, countsOnSummary } from '@/components/weekly/CompetitionGameFields';
import { CompetitionPingFields, type PingValue } from '@/components/weekly/CompetitionPingFields';
import { DEFAULT_RUN_COUNT, RunCountFields, runCountPayload, runCountSummary, type RunCountValue } from '@/components/weekly/RunCountFields';
import { runOfMetric } from '@/lib/runCount';
import { nextPluginPending } from '@/lib/pluginFeatureGate';
import { MAIN, checkCountsOn, countsHardcore, prizeCurrencyFor, type PrizeCurrency } from '@/lib/competitionGame';
import { DEFAULT_AUTO_TEAM_COUNT, MAX_AUTO_TEAMS, MIN_AUTO_TEAMS, PLACEMENT_META, TEAM_PLACEMENTS, type TeamPlacement } from '@/lib/teamPlacement';

interface EventFormProps {
  /** Told whenever the form differs from how it opened, so a dialog around it can ask before closing. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Ask before leaving the page with typed work (the full-page create form; the dialog version has its
   * own close prompt). Safe with the create itself: that leaves through router.push, which the
   * guard does not intercept.
   */
  guardLeave?: boolean;
  presets?: EventPreset[];
  /** Open with this one already applied: a board brought over from the public generator. */
  startPreset?: EventPreset | null;
  suggestedName?: string;
  /**
   * Only the whole-clan competitions — no board formats, no templates, no task pool.
   *
   * WHY THIS EXISTS RATHER THAN A SECOND FORM. /admin/weekly carried its own create form, its own
   * competition list and its own inline participant panel, and all three had been superseded: the
   * list is /admin/events (weeklies were merged into it), the participants are the competition's
   * own workspace, and this form already posts to /api/admin/weekly the moment a weekly kind is
   * picked — the new-event page says so in as many words.
   *
   * What kept the old page alive is that a MODERATOR may schedule a competition and may not create
   * a board, and lib/adminAccess draws that line by path. So the path stays and the duplicate form
   * goes: one component, showing a moderator only the half of it that is theirs.
   */
  weeklyOnly?: boolean;
  /** A creator space (lib/creatorSpaces): no multi-clan co-hosting — there is no clan to field. */
  creator?: boolean;
  /**
   * The format picked on the "What are you running?" screen (app/admin/events/new). When set, the
   * form opens already on that format and does not show its own format picker — the choice was
   * made, and asking it again on the same screen is exactly the "asked twice" the redesign removed.
   */
  /** Empty stretch from the schedule's "Fill the gap" (validated days): the dates start filled in. */
  gapPrefill?: { start: string; end: string | null } | null;
  choice?: { mode?: Mode; weekly?: 'skill' | 'boss' | 'efficiency' | 'hunt'; placement?: 'solo'; rush?: true };
  /**
   * The clan's two prize pots (lib/coffer), read by the page. `hcwCoffer` is the clan setting that it
   * keeps a Hardcore Worlds coffer at all; without it every prize is main game gp and "Paid in" is
   * never asked. Unset = no HCW coffer.
   */
  prizePots?: { hcwCoffer: boolean; mainAvailable: number; hcwAvailable: number };
  /** The clan's event channel is set (lib/discord bingoChannelReady): offer to post the new board there. */
  discordReady?: boolean;
}

/**
 * The four modes that are one board.
 *
 * Showdown, Lucky draw, Bounty and Ladder all store a points-scored task pool; what separates them
 * is `rules.revealPolicy` and, for the ladder, whether people compete as teams or individuals. They
 * stay as named presets because that's what people call them — but they're presets of one format,
 * not four formats.
 */
const POOL_MODES: Mode[] = ['showdown', 'luckydraw', 'bounty', 'ladder'];

const POOL_PRESETS: { mode: Mode; label: string; blurb: string }[] = [
  { mode: 'luckydraw', label: 'Lucky draw', blurb: 'Teams: a random draw opens tasks on a timer' },
  { mode: 'showdown', label: 'Showdown', blurb: 'Teams: each task opens at a time you set' },
  { mode: 'bounty', label: 'Bounty hunt', blurb: 'Teams: one task at a time, first to finish claims it' },
  { mode: 'ladder', label: 'Ladder', blurb: 'Individuals: a rotating pool ranked on one leaderboard' },
];

/** The weekly competitions, offered beside the board formats — same page, different table. */
const WEEKLY_KINDS = [
  { type: 'skill' as const, label: 'Skill of the Week', chips: 'everyone, xp gained', defaultMetric: 'attack' },
  { type: 'boss' as const, label: 'Boss of the Week', chips: 'everyone, kills gained', defaultMetric: 'zulrah' },
  { type: 'efficiency' as const, label: 'Efficiency race', chips: 'everyone, hours played or bossed', defaultMetric: 'ehp' },
  // Ranked by drops, not by a hiscores gain: its own fields (components/weekly/HuntFields).
  { type: 'hunt' as const, label: 'Item hunt', chips: 'everyone, an item or a pet, first or most', defaultMetric: '' },
];
type WeeklyType = (typeof WEEKLY_KINDS)[number]['type'];

/** What a hunt calls itself until someone names it: "Item hunt: Uncut onyx", "Pet hunt: Heron + Rocky". */
function huntName(hunt: HuntFormValue): string {
  if (hunt.rule === 'rush') {
    const names = hunt.rush.targets;
    return names.length ? `Boss Rush: ${names.slice(0, 2).join(' + ')}${names.length > 2 ? ' + more' : ''}` : 'Boss Rush';
  }
  if (hunt.items.length === 0) return 'Item hunt';
  // A list of nothing but pets is a pet hunt, the way lib/itemHunt huntKindWord names it.
  const kind = hunt.items.every((i) => i.pet) ? 'Pet hunt' : 'Item hunt';
  return `${kind}: ${hunt.items.slice(0, 2).map((i) => i.name).join(' + ')}${hunt.items.length > 2 ? ' + more' : ''}`;
}

/** One "this costs you" row in the panel. */
function SpecRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 border-b border-gold/10 last:border-b-0">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-right text-foreground/90">{value}</dd>
    </div>
  );
}

/**
 * The coming Saturday at 18:00 local, through the Sunday night after it.
 * `weeksAhead` shifts it whole weeks for the longer presets.
 */
function weekendSlot(weeksAhead: number): { start: string; end: string } {
  const start = new Date();
  const daysUntilSaturday = (6 - start.getDay() + 7) % 7 || 7;
  start.setDate(start.getDate() + daysUntilSaturday + weeksAhead * 7);
  start.setHours(18, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  end.setHours(22, 0, 0, 0);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** The same Saturday start, running for N whole days instead of a weekend. */
function runOfDays(days: number): { start: string; end: string } {
  const { start } = weekendSlot(0);
  return { start, end: new Date(Date.parse(start) + days * 86_400_000).toISOString() };
}

/** Next Monday 00:00 local for seven days: the "next week" window a weekly competition usually wants. */
function nextWeekSlot(): { start: string; end: string } {
  const start = new Date();
  const daysUntilMonday = (8 - start.getDay()) % 7 || 7;
  start.setDate(start.getDate() + daysUntilMonday);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * Which run preset the current dates ARE, rather than which button was pressed last.
 *
 * The buttons used to light up on `!customDates && startDate` — true for any preset — so choosing
 * "Two weeks" lit "This weekend" and the fortnight looked like it hadn't taken. Deriving it from
 * the dates also means editing them by hand correctly un-highlights both.
 */
function activeRunPreset(startIso: string, endIso: string): 'weekend' | 'week' | 'fortnight' | 'nextweek' | null {
  if (!startIso || !endIso) return null;
  const next = nextWeekSlot();
  if (startIso === next.start && endIso === next.end) return 'nextweek';
  const weekend = weekendSlot(0);
  if (startIso === weekend.start && endIso === weekend.end) return 'weekend';
  const week = runOfDays(7);
  if (startIso === week.start && endIso === week.end) return 'week';
  const fortnight = runOfDays(14);
  if (startIso === fortnight.start && endIso === fortnight.end) return 'fortnight';
  return null;
}

/** What a game mode sets up by itself (lib/quickCreate GAME_MODE_DEFAULTS), said once. */
function GameModeDefaults({ mode }: { mode: Mode }) {
  const lines = GAME_MODE_DEFAULTS[mode];
  if (!lines) return null;
  return (
    <section className="rounded-xl border border-gold/30 bg-gold/[0.05] p-4">
      <h3 className="text-sm font-semibold text-foreground">Set for you</h3>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {lines.map((line) => (
          <li key={line} className="rounded-full border border-card-border bg-brown-dark/40 px-2.5 py-1 text-xs text-foreground/80">{line}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-text-muted">Pick a date below and create it. You can change any of these later in the board&rsquo;s Board &amp; rules.</p>
    </section>
  );
}

/** A titled block of related controls — the form is long enough that flat stacking stopped reading. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border border-card-border rounded-xl bg-brown-dark/30 p-4">
      <h3 className="text-[11px] uppercase tracking-widest text-text-muted mb-3">{title}</h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export default function EventForm({ presets = [], startPreset = null, suggestedName = '', weeklyOnly = false, creator = false, choice, gapPrefill = null, onDirtyChange, guardLeave = false, prizePots, discordReady = false }: EventFormProps) {
  const router = useRouter();
  const chosenWeekly = choice?.weekly ? WEEKLY_KINDS.find((w) => w.type === choice.weekly) ?? null : null;
  const [name, setName] = useState(
    choice?.rush ? 'Boss Rush' : chosenWeekly ? defaultWeeklyTitle(chosenWeekly.type, chosenWeekly.defaultMetric) : suggestedName,
  );
  // Until the admin types their own, the name follows the choice. Otherwise picking Skill of the
  // Week on a form that opened as "The AFK Spot Bingo #7" creates a competition CALLED that.
  const [nameTouched, setNameTouched] = useState(false);
  const [mode, setMode] = useState<Mode>(choice?.mode ?? 'classic');
  const [size, setSize] = useState(() => startPreset?.size ?? MODES.find((m) => m.key === (choice?.mode ?? 'classic'))?.default ?? 5);
  // A classic grid's columns when the host sets them apart from the rows (lib/gridDims). Null = square.
  const [colsPick, setColsPick] = useState<number | null>(startPreset?.cols ?? null);
  // Reveal-policy config (showdown / lucky draw / bounty modes — see lib/eventRules). Only sent
  // when the chosen mode carries a revealPolicy; the values mirror EventRules' clamps.
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [batchSize, setBatchSize] = useState(1);
  // Ladder rotation is a sub-choice within the one 'ladder' mode: progressive (interval),
  // one-at-a-time (bounty) or a rotating window (rotating). Other reveal modes fix their policy.
  const [ladderRotation, setLadderRotation] = useState<RevealPolicy>('interval');
  const [windowSize, setWindowSize] = useState(3);
  const [revealOrder, setRevealOrder] = useState<'random' | 'sequential'>('random');
  const [firstBonus, setFirstBonus] = useState(0);
  const [decayEnabled, setDecayEnabled] = useState(false);
  // Time-scaling of a tile's points: 'decay' falls to a floor (<100%), 'grow' rises to a cap (>100%).
  const [decayMode, setDecayMode] = useState<'decay' | 'grow'>('decay');
  const [decayTargetPct, setDecayTargetPct] = useState(50);
  const [decayHours, setDecayHours] = useState(24);
  const [lockout, setLockout] = useState(false);
  // Multi-account enrollment (per event). maxAccounts=1 keeps classic one-account-per-person and
  // hides the mode selectors (they're moot at 1). All of a person's accounts land on ONE team.
  const [maxAccounts, setMaxAccounts] = useState(1);
  const [accountSlotMode, setAccountSlotMode] = useState<'per-person' | 'per-account'>('per-person');
  const [feeMode, setFeeMode] = useState<'per-person' | 'per-account'>('per-person');

  // Multi-clan (co-host) — a team board where each invited clan fields its own team. Off by default;
  // when on, the event is created per_clan + invited and each named clan gets a pending invite.
  const [multiClan, setMultiClan] = useState(false);
  // Where a sign-up lands (lib/teamPlacement). Auto-balance unless the "Solo" format was picked.
  const [placement, setPlacement] = useState<TeamPlacement>(choice?.placement ?? 'auto');
  // An elimination needs a field to cut down: 8 teams by default, the rest 4 (lib/gameModes).
  const [teamCount, setTeamCount] = useState(choice?.mode === 'elimination' ? 8 : DEFAULT_AUTO_TEAM_COUNT);
  // Players-pick limit per team; 0 = no limit.
  const [teamCap, setTeamCap] = useState(0);
  const [cashPolicy, setCashPolicy] = useState<'host-holds' | 'each-settles' | 'clans-collect-host-pays'>('host-holds');
  const [coHostSlugs, setCoHostSlugs] = useState<string[]>([]);
  const [coHostChecking, setCoHostChecking] = useState(false);
  const [coHostInput, setCoHostInput] = useState('');
  const [activePreset, setActivePreset] = useState<string | null>(startPreset?.key ?? null);
  // Starter tile labels carried by a chosen preset (blank until picked). Merged into the
  // create payload so the board arrives pre-seeded.
  const [presetLabels, setPresetLabels] = useState<string[] | null>(null);
  // Full tile config carried by a *saved* preset (parsed CSV rows). Only set when a custom
  // preset is applied — there's no manual CSV upload on create anymore; rich tile authoring
  // happens on the Tiles tab (which has the friendlier spreadsheet + paste tools).
  const [presetCsv, setPresetCsv] = useState<{ rows: TileCsvRow[]; labels: string[]; source: string } | null>(
    startPreset?.csv ? { ...startPreset.csv, source: startPreset.label } : null,
  );
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // "Create and post to Discord" (boards only, not weekly competitions): on by default.
  const [postToDiscord, setPostToDiscord] = useState(true);
  const { confirm } = useDialog();
  // Schedule, set here rather than after the fact. An event created without dates lands in the
  // events list as "no dates yet" — legitimate for a draft, a nuisance when you knew the dates all
  // along and had to open Settings to say so.
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [customDates, setCustomDates] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  // Browser-zone dates, so set after mount rather than in the initial state (no hydration mismatch).
  useEffect(() => {
    if (!gapPrefill) return;
    setStartDate(localDayIso(gapPrefill.start));
    setEndDate(localDayIso(gapPrefill.end ?? gapPrefill.start, 1));
    setPrefilled(true);
  }, [gapPrefill]);
  // A weekly competition is an event too — same page, same name field, same schedule. It just
  // stores itself in the competition tables, so picking one of these switches where we POST.
  const [weeklyType, setWeeklyType] = useState<WeeklyType | null>(
    // In weekly-only mode the board half of the form is not rendered at all, so starting with no
    // kind chosen would leave a form with no format picker and no format.
    chosenWeekly ? chosenWeekly.type : weeklyOnly ? WEEKLY_KINDS[0].type : null,
  );
  const [weeklyMetric, setWeeklyMetric] = useState(chosenWeekly?.defaultMetric ?? 'attack');
  // Item hunt: what is hunted, where each item counts from, the rule and how it ends.
  // Boss Rush is its own card: the same hunt underneath, opened on its rule and kept there.
  const rushOnly = !!choice?.rush;
  const [hunt, setHunt] = useState<HuntFormValue>(rushOnly ? { ...DEFAULT_HUNT, rule: 'rush' } : DEFAULT_HUNT);
  const isHunt = weeklyType === 'hunt';
  // A run boss on its own (Doom, Sol Heredit, Zuk, Jad) may count waves instead of kills (lib/runCount).
  const [runCount, setRunCount] = useState<RunCountValue>(DEFAULT_RUN_COUNT);
  // Run reports come with the next plugin (lib/pluginFeatureGate): until it is out, kills only.
  const countRun = weeklyType && !nextPluginPending() ? runOfMetric(weeklyType, weeklyMetric) : null;
  const runCountOn = countRun ? runCountPayload(runCount) : null;
  /** The competition's default name, for the placeholder and for a name nobody typed. */
  const weeklyName = (type: WeeklyType, metric: string, h: HuntFormValue = hunt) => (type === 'hunt' ? huntName(h) : defaultWeeklyTitle(type, metric));
  // Members only by default: guests are visitors on an event seat, and a clan's weekly is its own.
  const [includeGuests, setIncludeGuests] = useState(false);
  // Who from this clan races: the whole roster, entered automatically (the default), or only the
  // people the organiser adds on Participants afterwards. The same switch as the Format page; chosen
  // here it means the competition is never filled with the roster in the first place.
  const [hostEntrants, setHostEntrants] = useState<'all' | 'selected' | 'signup'>('all');
  // Neither sweeps the roster in: staff add people ('selected'), or members enter themselves ('signup').
  const selectedOnly = hostEntrants !== 'all';
  const signupEntry = hostEntrants === 'signup';
  /** The entry fee as typed ("500k", "2m"); blank = free. Sign-up competitions only. */
  const [entryFeeText, setEntryFeeText] = useState('');
  const entryFeeGp = parseGpInput(entryFeeText);
  /** Entry fees are added to the prizes (paid out on top of the ladder). */
  const [feesToPrizes, setFeesToPrizes] = useState(true);
  /** A winner who still owes their fee holds the prizes until staff sort it. */
  const [feeGatesPrize, setFeeGatesPrize] = useState(true);
  // Which game counts (lib/competitionGame): the main game unless the organiser says otherwise.
  const [countsOn, setCountsOn] = useState<string>(MAIN);
  // A Discord role its start/results posts ping (lib/discord rolePing): none unless picked.
  const [ping, setPing] = useState<PingValue>({ roleId: '', onStart: false, onEnd: false });
  // The organiser's own "Paid in" pick, or null for the default. What is sent goes through
  // prizeCurrencyFor, so switching the game away from Hardcore Worlds quietly falls back to main gp.
  const [prizeCurrencyPick, setPrizeCurrencyPick] = useState<PrizeCurrency | null>(null);
  const hcwCoffer = Boolean(prizePots?.hcwCoffer);
  const prizeCurrency = prizeCurrencyFor(prizeCurrencyPick, countsOn, hcwCoffer);
  // Solo, teams or clan vs clan (lib/competitionTeams).
  const [weeklyMode, setWeeklyMode] = useState<WeeklyModeValue>(DEFAULT_WEEKLY_MODE);
  // "Start a new one when it ends" (lib/weeklyRepeat): the host ticks it. On by default it quietly started a
  // competition a week that nobody asked for. `rotation` is what comes AFTER the chosen metric.
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [rotation, setRotation] = useState<string[]>([]);
  // Where the board's tiles come from: nothing (fill them in later), a saved/built-in template, or
  // a random draw from the clan's task library.
  const [startFrom, setStartFrom] = useState<'blank' | 'library' | 'template' | 'generate'>(startPreset ? 'template' : 'blank');
  // The board library entry being started from (components/BoardLibraryPicker), remembered on the
  // event once it exists so its use is counted and the host can suggest changes back.
  const [libraryBoardId, setLibraryBoardId] = useState<number | null>(null);
  const [drawn, setDrawn] = useState<LibraryTask[] | null>(null);

  // Dirty against how the form opened. Only reported upward (the page-leave guard stays off: a
  // successful create navigates away on purpose).
  const { dirty: formDirty } = useDirtyForm(
    {
      name, mode, size, colsPick, intervalMinutes, batchSize, ladderRotation, windowSize, revealOrder, firstBonus,
      decayEnabled, decayMode, decayTargetPct, decayHours, lockout, maxAccounts, accountSlotMode, feeMode,
      multiClan, placement, teamCount, teamCap, cashPolicy, coHostSlugs, activePreset, startDate, endDate,
      weeklyType, weeklyMetric, hunt, countsOn, prizeCurrencyPick, ping, includeGuests, hostEntrants, entryFeeText, weeklyMode, repeatWeekly, rotation, startFrom, libraryBoardId,
    },
    { guard: false },
  );
  useEffect(() => {
    onDirtyChange?.(formDirty);
  }, [formDirty, onDirtyChange]);
  useUnsavedChanges(guardLeave && formDirty);

  const meta = MODES.find((m) => m.key === mode)!;
  // The reveal policy actually in effect: a ladder uses its rotation sub-choice; every other mode
  // uses its fixed preset policy. Drives the config UI + the create payload.
  const effectivePolicy = mode === 'ladder' ? ladderRotation : meta.revealPolicy;

  // How many tiles this board will actually have — N² for a square grid, N otherwise. The generator
  // draws against this number, and the create API rejects a mismatch.
  // A classic grid is columns × rows (`size` is the rows); battleship stays N×N.
  const gridCols = mode === 'classic' ? (colsPick ?? size) : size;
  const expectedTiles = meta.square ? gridCols * size : size;
  const sizeHelpText = mode === 'classic' ? gridSizeHelp(gridCols, size) : meta.sizeHelp(size);
  // A GAME MODE (lib/gameModes): battleship, territory war, elimination. Its own rules key carries
  // every default, so the form asks only what the board needs and the rest is set for it.
  const gameMode = GAME_MODES.includes(mode);

  // Co-hosting only makes sense on a TEAM board — a whole-clan competition enters the roster as it
  // stands, and an individual ladder has no teams for a clan to be. `useMultiClan` is the toggle
  // actually in effect (guarded by the board kind, so flipping to a weekly can't leave it stuck on).
  const teamBoard = !weeklyType && meta.chips[0] !== 'individual';
  const useMultiClan = teamBoard && multiClan;
  // Placement applies to a single-clan team board; a co-hosted one places by clan.
  const usePlacement = teamBoard && !useMultiClan;

  // The three things you'll do after pressing create, in this format's terms.
  const nextSteps = [
    mode === 'territory'
      ? 'Check the 11 region challenges that came with it'
      : presetCsv || presetLabels || drawn
      ? `Check the ${expectedTiles} tiles that came with it`
      : expectedTiles > 40
        ? `Author ${expectedTiles} tiles — uploading a spreadsheet is faster past forty`
        : `Author ${expectedTiles} tiles — paste a list, or draw from your library`,
    meta.chips[0] === 'individual'
      ? 'Set the rotation — how many tasks are open, and for how long'
      : usePlacement && placement === 'auto'
        ? `Share the sign-up link — players are spread across ${teamCount} teams as they join`
        : usePlacement && placement === 'solo'
          ? 'Share the sign-up link — every player is on their own'
          : usePlacement && placement === 'pick'
            ? 'Create the teams, then share the sign-up link so players can pick one'
            : effectivePolicy && effectivePolicy !== 'all'
              ? 'Set when tiles open, then build teams'
              : 'Build teams — draft with an order, or assign from the roster',
    startDate ? 'Leave it — it starts on schedule by itself' : 'Start it when you\'re ready',
  ];

  // What this kind of competition can be about — the metric picker and the rotation share it.
  const weeklyOptions =
    weeklyType === 'skill'
      ? SKILLS.map((k) => ({ value: k, label: SKILL_LABELS[k] ?? k }))
      : weeklyType === 'boss'
        ? [
            // A raid counted across every mode first; each mode on its own is in the list below.
            ...RAIDS_ANY_MODE.map((r) => ({ value: r.key, label: r.label, keywords: r.keywords })),
            ...BOSSES.map((b) => ({ value: b.key, label: b.label, keywords: b.aliases })),
          ]
        : EFFICIENCY_METRICS.map((m) => ({ value: m.key, label: m.label }));

  // Several bosses, or several skills, in one competition: `weeklyMetric` holds them comma-joined
  // (lib/constants metricKeys) and the picker shows them as one entry each. The first entry is the
  // ordinary select, so picking one boss is exactly as it was; the rest are added below it.
  const multiMetric = weeklyType === 'skill' || weeklyType === 'boss';
  const metricPicks = weeklyType ? weeklyMetricPicks(weeklyType, weeklyMetric) : [];
  const metricKeyCount = metricKeys(weeklyMetric).length;
  /** What can still be added: nothing already counted, nothing past the cap, and never Overall
   *  beside another skill (it already is every skill, so it would count that skill twice). */
  const addableMetricOptions = weeklyOptions.filter((o) => {
    const keys = metricKeys(o.value);
    if (o.value === 'overall') return false;
    if (keys.every((k) => metricKeys(weeklyMetric).includes(k))) return false;
    return new Set([...metricKeys(weeklyMetric), ...keys]).size <= MAX_WEEKLY_METRIC_KEYS;
  });
  const canAddMetric = multiMetric && weeklyMetric !== 'overall' && addableMetricOptions.length > 0 && metricKeyCount < MAX_WEEKLY_METRIC_KEYS;
  function setMetricPicks(picks: string[]) {
    const next = joinWeeklyMetricPicks(picks);
    if (!next) return;
    setWeeklyMetric(next);
    if (!nameTouched && weeklyType) setName(defaultWeeklyTitle(weeklyType, next));
  }
  /** A step of the rotation, or the first entry, in words. */
  const metricWords = (m: string) => (weeklyType ? weeklyMetricLabel(weeklyType, m) || m : m);

  const isPool = POOL_MODES.includes(mode);
  const runPreset = activeRunPreset(startDate, endDate);
  /** The pool card is only "on" when a board is being made at all. */
  const poolActive = isPool && !weeklyType;
  // Which pool preset the card lands on when you pick it cold — the most-used one.
  const poolMode: Mode = isPool ? mode : 'luckydraw';

  /**
   * Change how tasks open without leaving the pool. On a ladder the policy rides on the same mode;
   * on a team board each policy has its own preset key, which is all that key ever meant.
   */
  function setPoolPolicy(next: 'scheduled' | 'interval' | 'bounty' | 'rotating') {
    if (mode === 'ladder') {
      setLadderRotation(next === 'scheduled' ? 'interval' : next);
      return;
    }
    changeMode(next === 'scheduled' ? 'showdown' : next === 'bounty' ? 'bounty' : 'luckydraw');
  }

  /** Choosing a weekly parks the board config; choosing a board format clears the weekly. */
  function pickWeekly(type: WeeklyType, metric: string) {
    setWeeklyType(type);
    setWeeklyMetric(metric);
    setRotation([]);
    if (!nameTouched) setName(weeklyName(type, metric));
    setError('');
    setStartFrom('blank');
    setPresetCsv(null);
    setPresetLabels(null);
    setDrawn(null);
  }

  function changeMode(next: Mode) {
    if (weeklyType && !nameTouched) setName(suggestedName);
    setWeeklyType(null);
    const m = MODES.find((x) => x.key === next)!;
    setMode(next);
    setSize(m.default);
    setColsPick(null);
    setPresetCsv(null);
    setActivePreset(null);
    setPresetLabels(null);
    setDrawn(null);
    setError('');
  }

  /**
   * Add a clan to the co-host invite list — normalised to a slug, deduped, and CHECKED.
   *
   * The check is the point. These slugs are typed by hand and were not verified against anything
   * until after the event had been created, at which point a failed invite was swallowed whole: the
   * form fired them best-effort, discarded the responses, and navigated away. A typo produced an
   * event that was already `visibility: 'invited'` with nobody invited to it — invisible to exactly
   * the clans it was meant for, and silent about why.
   *
   * `/api/clans?slug=` answers availability for the create-a-clan form: `ok: true` means the address
   * is FREE, which is precisely the typo case — nobody is there to invite. The negative is weaker
   * (`ok: false` covers reserved and malformed addresses too, not only taken ones), so it is not
   * treated as proof of anything and the invite itself stays the judge.
   */
  async function addCoHost() {
    const slug = coHostInput.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!slug || coHostSlugs.includes(slug)) {
      setCoHostInput('');
      return;
    }
    setCoHostChecking(true);
    setError('');
    try {
      // A slug is unique per namespace, so "free" in /c/ can still be a creator space at /s/.
      // Only report it missing when neither namespace holds it.
      const res = await fetch(`/api/clans?slug=${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.slug?.ok === true) {
        const asSpace = await fetch(`/api/clans?slug=${encodeURIComponent(slug)}&kind=creator`);
        const spaceData = await asSpace.json().catch(() => null);
        if (asSpace.ok && spaceData?.slug?.ok === true) {
          setError(`No clan or space called "${slug}".`);
          return;
        }
      }
    } catch {
      // The lookup is a courtesy, not a gate — if it cannot run, fall through and let the invite
      // itself be the judge. Better a late error than a blocked form.
    } finally {
      setCoHostChecking(false);
    }
    setCoHostSlugs([...coHostSlugs, slug]);
    setCoHostInput('');
  }

  function applyPreset(preset: EventPreset) {
    setStartFrom('template');
    setDrawn(null);
    setMode(preset.mode);
    // A saved template brings back how it was played: what the form shows is filled in here, and the
    // rest of its rules (a game mode's settings, say) is put back by the server from the template.
    if (preset.rules) {
      const r = preset.rules;
      if (preset.mode === 'ladder') setLadderRotation(r.revealPolicy);
      setIntervalMinutes(r.revealIntervalMinutes);
      setBatchSize(r.revealBatchSize);
      setWindowSize(r.revealWindowSize);
      setRevealOrder(r.revealOrder);
      setFirstBonus(r.firstBonus);
      setLockout(r.lockout);
      setDecayEnabled(r.decay != null);
      if (r.decay) {
        setDecayMode(r.decay.targetPct > 100 ? 'grow' : 'decay');
        setDecayTargetPct(r.decay.targetPct);
        setDecayHours(r.decay.hours);
      }
    }
    // "Solo" as the chosen type stays solo, whatever the template was.
    if (preset.placement && choice?.placement !== 'solo') {
      setPlacement(preset.placement);
      if (preset.teamCount) setTeamCount(preset.teamCount);
      setTeamCap(preset.teamCap ?? 0);
    }
    if (preset.perClan && !creator) setMultiClan(true);
    setSize(preset.size);
    setColsPick(preset.mode === 'classic' && preset.cols ? preset.cols : null);
    setActivePreset(preset.key);
    setError('');
    // A saved template carries full tile config as parsed CSV; a built-in only carries labels.
    if (preset.csv) {
      setPresetCsv({ rows: preset.csv.rows, labels: preset.csv.labels, source: preset.label });
      setPresetLabels(null);
    } else {
      setPresetCsv(null);
      setPresetLabels(preset.tileLabels ?? null);
    }
    // Only auto-fill the name if the user hasn't typed their own (keeps the suggestion).
    if (!name.trim() || name === suggestedName) setName(suggestedName);
  }

  async function deletePreset(preset: EventPreset) {
    if (preset.id == null) return;
    const ok = await confirm({
      title: `Delete the template "${preset.label}"?`,
      body: 'It leaves the gallery for everyone in this clan. Boards already made from it are untouched.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await clanFetch(`/api/admin/event-presets/${preset.id}`, { method: 'DELETE' }).catch(() => {});
    if (activePreset === preset.key) changeMode(mode);
    router.refresh();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    // A weekly competition stores itself in its own tables, so it has its own endpoint — but from
    // here it's the same act: name it, say when it runs, press create.
    if (weeklyType) {
      if (!startDate || !endDate) {
        setError(isHunt ? 'An item hunt needs a start and an end: only drops between the two count. Pick a window under When.' : 'A weekly competition always needs an end — it scores the gains between its start and end. Pick a window under When.');
        return;
      }
      if (isHunt && hunt.rule === 'rush' && hunt.rush.targets.length === 0) {
        setError('Pick at least one boss, raid or monster for the rush.');
        return;
      }
      if (isHunt) {
        if (hunt.rule !== 'rush' && hunt.items.length === 0) {
          setError('Pick at least one item or pet to hunt.');
          return;
        }
        const unchosen = huntUnchosen(hunt);
        if (unchosen) {
          setError(`Choose where ${unchosen.name} counts from: one or more sources, or any source.`);
          return;
        }
      }
      // The same check the server makes, so a mode picked for a hunt and kept after switching to a
      // skill competition is caught here, in the form's words, before anything is created.
      const counts = checkCountsOn(countsOn, weeklyType);
      if (!counts.ok) {
        setError(counts.error);
        return;
      }
      setLoading(true);
      try {
        const res = await clanFetch('/api/admin/weekly', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: weeklyType,
            // A hunt's metric is written by the server from its targets (lib/itemHunt).
            metric: isHunt ? 'hunt' : weeklyMetric,
            ...(isHunt ? { hunt: huntPayload(hunt) } : {}),
            ...(runCountOn ? { runCount: runCountOn } : {}),
            // The hunt form's "Top 3 win": the competition's own prize ladder, set as it is created
            // (the server holds it to the treasurer rule, api/admin/weekly).
            ...(isHunt && huntPrizesPayload(hunt) ? { prizes: huntPrizesPayload(hunt) } : {}),
            title: name.trim() || weeklyName(weeklyType, weeklyMetric),
            startDate,
            endDate,
            // Selected people: nothing sweeps the roster in, so the guest switch has nothing to act on.
            includeGuests: selectedOnly ? false : includeGuests,
            hostEntrants,
            countsOn: counts.value,
            prizeCurrency,
            ...(ping.roleId ? { pingRoleId: ping.roleId, pingOnStart: ping.onStart, pingOnEnd: ping.onEnd } : {}),
            ...(signupEntry && entryFeeGp ? { entryFee: entryFeeGp, feesToPrizes, feeGatesPrize } : {}),
            // A hunt is everyone for themselves: no teams, no clan sides.
            mode: isHunt ? 'solo' : weeklyMode.mode,
            ...(!isHunt && weeklyMode.mode === 'teams'
              ? { teams: weeklyMode.teams.map((n) => ({ name: n })), teamLateJoin: weeklyMode.teamLateJoin }
              : {}),
            ...(!isHunt && weeklyMode.mode === 'clans' ? { inviteClans: weeklyMode.clans } : {}),
            ...(repeatWeekly ? { repeat: { rotation: !isHunt && rotation.length > 0 ? [weeklyMetric, ...rotation] : null } } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || 'Could not create the competition.');
          setLoading(false);
          return;
        }
        // The competition exists by now, so there is no failing back to the form. If the response
        // ever stops carrying an id, land on the hub — `/admin/events/weekly/` is not a route, so
        // the old `?? ''` would have answered a successful creation with a 404.
        const newId = data.id ?? data.competition?.id;
        // Selected people starts empty, so the next thing to do is add them: land there.
        router.push(clanUrl(newId ? `/admin/events/weekly/${newId}${selectedOnly ? '/participants' : ''}` : '/admin/events'));
        return;
      } catch {
        setError('Could not create the competition.');
        setLoading(false);
        return;
      }
    }

    // A generated board must line up with the board's tile count before we create anything —
    // the create API rejects a mismatch, and failing here says why in the user's own terms.
    if (startFrom === 'library' && !libraryBoardId) {
      setError('Pick a board from the library, or switch to a blank board.');
      return;
    }
    if (startFrom === 'generate') {
      if (!drawn || drawn.length === 0) {
        setError('Draw some tasks from the library first, or switch to a blank board.');
        return;
      }
      if (drawn.length !== expectedTiles) {
        setError(`Drew ${drawn.length} tasks but this board needs ${expectedTiles}. Adjust the counts or the board size.`);
        return;
      }
    }
    // Its rules hold the mode's own settings, so the defaults below are left out for it.
    const saved = presets.find((p) => p.key === activePreset && p.id != null && p.mode === mode);
    const template = saved?.rules ? saved : undefined;
    const templateTiles = !!saved?.fullTiles && !!presetCsv;
    setLoading(true);
    try {
      const res = await clanFetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          // A battleship is a points board, where boardSize is the tile count: N×N squares (lib/gameModes).
          boardSize: mode === 'battleship' ? size * size : size,
          // A classic grid that isn't square sends its columns; boardSize is then the rows.
          ...(mode === 'classic' && gridCols !== size ? { boardCols: gridCols } : {}),
          format: meta.format,
          scoringMode: meta.scoringMode,
          ...(template || templateTiles ? { presetId: saved!.id } : {}),
          ...(templateTiles ? { useTemplateTiles: true } : {}),
          maxAccountsPerPerson: maxAccounts,
          accountSlotMode,
          feeMode,
          // Multi-clan: each invited clan is a team, the event is invite-only, and the chosen policy
          // decides who holds the cash. Only meaningful on a team board (guarded in the UI).
          ...(useMultiClan ? { teamFormation: 'per_clan', cashPolicy, visibility: 'invited' } : {}),
          ...(usePlacement
            ? {
                teamPlacement: placement,
                ...(placement === 'auto' ? { teamCount } : {}),
                ...(placement === 'pick' && teamCap > 0 ? { teamCap } : {}),
              }
            : {}),
          ...(startDate ? { startDate } : {}),
          ...(endDate
            ? { endDate }
            // An elimination with no end set runs exactly its rounds (lib/gameModes/elimination).
            : mode === 'elimination' && startDate
              ? { endDate: new Date(Date.parse(startDate) + eliminationLengthHours(teamCount, DEFAULT_ELIMINATION) * 3_600_000).toISOString() }
              : {}),
          // A challenge event: a points board whose tiles are all competitive (lib/competeRules).
          ...(mode === 'challenge' && !template ? { rules: { challenge: true } } : {}),
          // A game mode: its rules key with every default (lib/gameModes/rules). An elimination is also
          // a scheduled board underneath: its rounds open the tiles (lib/gameModes/elimination).
          ...(mode === 'battleship' && !template ? { rules: { battleship: {} } } : {}),
          // A new war rotates its regions every day (lib/gameModes/territory); the pools are filled below.
          ...(mode === 'territory' && !template ? { rules: { territory: { regionWorth: TERRITORY_STARTER_WORTH, rotateHours: TERRITORY_NEW_ROTATE_HOURS } } } : {}),
          ...(mode === 'elimination' && !template ? { rules: { revealPolicy: 'scheduled', elimination: {} } } : {}),
          ...(mode === 'snakes' && !template ? { rules: { snakes: {} } } : {}),
          ...(effectivePolicy && !gameMode
            ? {
                rules: {
                  revealPolicy: effectivePolicy,
                  revealIntervalMinutes: intervalMinutes,
                  revealBatchSize: batchSize,
                  revealWindowSize: windowSize,
                  revealOrder,
                  firstBonus,
                  decay: decayEnabled ? { targetPct: decayTargetPct, hours: decayHours } : null,
                  lockout,
                },
              }
            : {}),
          ...(mode === 'territory' && !presetCsv
            ? { tileLabels: territoryStarterRows().map((r) => r.label) }
            : startFrom === 'generate' && drawn
            ? { tileLabels: drawn.map((t) => t.label) }
            : templateTiles
              ? {}
            : presetCsv
              ? { tileLabels: presetCsv.labels }
              : presetLabels
                ? { tileLabels: presetLabels }
                : {}),
        }),
      });
      const data: { id?: number; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) {
        setError(data.error || 'Failed to create event');
        setLoading(false);
        return;
      }

      // Rich per-tile config (a saved template's, or the library tasks just drawn) rides in through
      // the shared importer rather than the create API, which only speaks labels. The event already
      // exists with the right labels either way, so a failed import degrades to a named-but-blank
      // board instead of losing the event.
      const richRows = mode === 'territory' && !presetCsv
        ? territoryStarterRows()
        : startFrom === 'generate' && drawn
        ? drawn.map((t) => ({ ...t.config, label: t.label, points: t.points, category: t.category ?? undefined }))
        : presetCsv?.rows;
      if (richRows && richRows.length > 0) {
        await clanFetch(`/api/events/${data.id}/tiles/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows: richRows }),
        }).catch(() => {});
      }
      // Territory war: every region's pool filled for the whole war from its own list. Never fatal:
      // Edit tiles has the same "Fill every region" button.
      if (mode === 'territory' && !presetCsv) {
        await clanFetch(`/api/events/${data.id}/territory`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'fill-pools', mode: 'fill' }),
        }).catch(() => {});
      }

      // Started from the board library: link it and count the use. Bookkeeping — never fatal.
      if (startFrom === 'library' && libraryBoardId) {
        await clanFetch(`/api/admin/library/boards/${libraryBoardId}/use`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventId: data.id }),
        }).catch(() => {});
      }

      // Fire the co-host invites now that the event exists. Still per-clan and still never fatal —
      // the event must not be lost to a failed invite — but the results are READ now. They used to be
      // thrown away by a bare `.catch(() => {})`, so a clan that was never invited (a typo, or the
      // multi-clan plan gate answering 402) looked exactly like one that was, on an event the form
      // had just made invite-only.
      const failed: string[] = [];
      if (useMultiClan && coHostSlugs.length > 0) {
        await Promise.all(
          coHostSlugs.map(async (clanSlug) => {
            try {
              const r = await clanFetch(`/api/events/${data.id}/co-hosts`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clanSlug }),
              });
              if (!r.ok) failed.push(clanSlug);
            } catch {
              failed.push(clanSlug);
            }
          }),
        );
      }

      // A multi-clan event lands on Settings → Entry & co-hosts, where the co-host invites and roll-up
      // live — and where an admin can retry whichever ones did not go out. Carried in the URL rather
      // than shown here, because the board exists either way and this form is done.
      // The announcement with its Join button (api/events/[id]/announce), last, once the tiles and
      // invites are in. Never fatal: the board exists either way, and it can be posted again later.
      if (discordReady && postToDiscord) {
        await clanFetch(`/api/events/${data.id}/announce`, { method: 'POST' }).catch(() => null);
      }
      if (activePreset === 'generated') keepBoard(null);
      const failedQs = failed.length > 0 ? `?uninvited=${encodeURIComponent(failed.join(','))}` : '';
      router.push(clanUrl(`/admin/events/${data.id}${useMultiClan ? `/settings${failedQs}#tab-access` : ''}`));
      router.refresh();
    } catch {
      setError('Failed to create event');
      setLoading(false);
    }
  }

  // The "More options" line: what is set inside the fold, so nobody has to open it to check.
  const moreBits: string[] = [];
  if (!weeklyType && mode !== 'territory') {
    if (startFrom === 'library' || startFrom === 'template') moreBits.push(presetCsv ? `tiles from ${presetCsv.source}` : startFrom === 'library' ? 'a board from the library' : 'one of your templates');
    else if (startFrom === 'generate') moreBits.push('tasks drawn from the library');
    else moreBits.push('a blank board');
  }
  if (effectivePolicy && !gameMode) {
    if (firstBonus > 0) moreBits.push(`+${firstBonus} first-team bonus`);
    if (decayEnabled) moreBits.push(decayMode === 'grow' ? 'points grow' : 'points decay');
    if (effectivePolicy !== 'bounty' && lockout) moreBits.push('lockout');
  }
  if (weeklyType) moreBits.push('which game counts, reminders and guests');
  else moreBits.push(maxAccounts === 0 ? 'any number of characters each' : maxAccounts > 1 ? `up to ${maxAccounts} characters each` : 'one character each');
  if (teamBoard && !creator) moreBits.push(useMultiClan ? 'with other clans' : 'just your clan');
  const moreSummary = moreBits.join(', ').replace(/^./, (c) => c.toUpperCase());

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_15rem] lg:gap-6 lg:items-start space-y-5 lg:space-y-0">
        <div className="space-y-5 min-w-0">
          {/* Where the tiles come from. Blank stays the default — most boards are authored by hand
              on the Tiles tab, and the other two are opt-in. A whole-clan competition has no tiles
              to come from anywhere, so the row goes away rather than offering three no-ops. A territory
              war comes with its own 11 regions, so it has nothing to pick either. */}
          {gameMode && <GameModeDefaults mode={mode} />}
          {activePreset === 'generated' && presetCsv && (
            <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-gold/40 bg-gold/[0.08] px-4 py-3 text-sm">
              <span>
                <b>Your generated board is in.</b> {presetCsv.labels[0]}, {presetCsv.labels[1]} and {presetCsv.labels.length - 2} more. You can edit every tile after this.
              </span>
              <button
                type="button"
                onClick={() => {
                  setStartFrom('blank');
                  setActivePreset(null);
                  setPresetCsv(null);
                }}
                className="min-h-9 text-gold hover:text-gold-light"
              >
                Start blank instead
              </button>
            </p>
          )}
          <div>
            <label className="block text-sm font-medium text-foreground/70 mb-1.5">
              {weeklyType ? 'Competition name' : 'Event name'}
            </label>
            <Input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              required
              className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
              placeholder={weeklyType ? weeklyName(weeklyType, weeklyMetric) : 'Summer Bingo 2026'}
            />
          </div>

          {/* Format — one choice drives format + scoring + reveal policy. Each card carries a
              diagram of the board it produces, because the names alone never said enough. Not shown
              when the format was already picked on the "What are you running?" screen. */}
          {!choice && (
          <div>
            <label className="block text-sm font-medium text-foreground/70 mb-1.5">
              {weeklyOnly ? 'What is measured' : 'Format'}
            </label>
            {!weeklyOnly && (
            <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MODES.filter((m) => !POOL_MODES.includes(m.key) && !GAME_MODES.includes(m.key)).map((m) => {
                // A whole-clan competition and a board format are mutually exclusive, so while a
                // weekly is chosen NO format is selected — the picker used to leave the last board
                // lit next to it, which read as "both".
                const active = !weeklyType && mode === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => changeMode(m.key)}
                    aria-pressed={active}
                    className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                      active
                        ? 'bg-gold/15 border-gold'
                        : 'border-card-border hover:border-gold/50 bg-brown-dark/30'
                    }`}
                  >
                    <span className="flex items-center justify-center h-8 mb-2">
                      <BoardShape mode={m.key} size={active ? size : undefined} cols={active ? gridCols : undefined} />
                    </span>
                    <span className={`block text-sm font-medium leading-tight ${active ? 'text-gold' : ''}`}>
                      {m.label}
                    </span>
                    <span className="block text-[10px] text-text-muted mt-1 leading-tight">
                      {m.chips.join(', ')}
                    </span>
                  </button>
                );
              })}

              {/* Showdown, Lucky draw, Bounty and Ladder are the same board — a points-scored pool of
                  tasks — differing only in who competes and when tasks open. They were four cards
                  pretending to be four formats; now they're one with those two knobs. */}
              <button
                type="button"
                onClick={() => changeMode(poolMode)}
                aria-pressed={poolActive}
                className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                  poolActive ? 'bg-gold/15 border-gold' : 'border-card-border hover:border-gold/50 bg-brown-dark/30'
                }`}
              >
                <span className="flex items-center justify-center h-8 mb-2">
                  <BoardShape mode={poolActive ? mode : 'luckydraw'} size={poolActive ? size : undefined} />
                </span>
                <span className={`block text-sm font-medium leading-tight ${poolActive ? 'text-gold' : ''}`}>
                  Task pool
                </span>
                <span className="block text-[10px] text-text-muted mt-1 leading-tight">
                  points, tasks open over time
                </span>
              </button>
            </div>

            {poolActive && (
              <div className="mt-2 rounded-lg border border-gold/25 bg-gold/[0.04] p-3 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {POOL_PRESETS.map((preset) => (
                    <button
                      key={preset.mode}
                      type="button"
                      onClick={() => changeMode(preset.mode)}
                      className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                        mode === preset.mode
                          ? 'bg-gold/20 border-gold text-gold'
                          : 'border-card-border text-text-muted hover:border-gold/50'
                      }`}
                      title={preset.blurb}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-text-muted mb-1">Who competes</label>
                    <Select
                      value={mode === 'ladder' ? 'individuals' : 'teams'}
                      onChange={(v) => changeMode(v === 'individuals' ? 'ladder' : 'luckydraw')}
                      ariaLabel="Who competes"
                      options={[
                        { value: 'teams', label: 'Teams — drafted, scored together' },
                        { value: 'individuals', label: 'Individuals — one leaderboard, no draft' },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-text-muted mb-1">How tasks open</label>
                    <Select
                      value={effectivePolicy ?? 'interval'}
                      onChange={(v) => setPoolPolicy(v as 'scheduled' | 'interval' | 'bounty' | 'rotating')}
                      ariaLabel="How tasks open"
                      options={
                        mode === 'ladder'
                          ? [
                              { value: 'interval', label: 'On a timer — new tasks open and stay open' },
                              { value: 'rotating', label: 'A few tiles at a time: each new draw closes the oldest' },
                              { value: 'bounty', label: 'One at a time — first to finish claims it' },
                              // Only from a template that ran this way: a new ladder starts on a rotation.
                              ...(ladderRotation === 'all' ? [{ value: 'all', label: 'All at once: every task is open from the start' }] : []),
                              ...(ladderRotation === 'scheduled' ? [{ value: 'scheduled', label: 'Per-task times: you set each one on the Board, in Edit' }] : []),
                            ]
                          : [
                              { value: 'interval', label: 'On a timer — new tasks open and stay open' },
                              { value: 'bounty', label: 'One at a time — first to finish claims it' },
                              { value: 'scheduled', label: 'Per-tile times: you set each one on the Board, in Edit' },
                            ]
                      }
                    />
                  </div>
                </div>
                <p className="text-[11px] text-text-muted leading-relaxed">
                  Both are changeable after it exists, from the event&rsquo;s Rules &amp; dates — without
                  rebuilding the board.
                </p>
              </div>
            )}
            </>
            )}

            {!weeklyOnly && (
              <p className="text-[11px] uppercase tracking-widest text-text-muted mt-4 mb-1.5">
                Whole clan, no sign-up
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {WEEKLY_KINDS.map((w) => {
                const active = weeklyType === w.type;
                return (
                  <button
                    key={w.type}
                    type="button"
                    onClick={() => pickWeekly(w.type, w.defaultMetric)}
                    aria-pressed={active}
                    className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                      active ? 'bg-purple-400/15 border-purple-400' : 'border-card-border hover:border-purple-400/50 bg-brown-dark/30'
                    }`}
                  >
                    <span className="flex items-center justify-center h-8 mb-2">
                      <BoardShape mode="competition" />
                    </span>
                    <span className={`block text-sm font-medium leading-tight ${active ? 'text-purple-300' : ''}`}>
                      {w.label}
                    </span>
                    <span className="block text-[10px] text-text-muted mt-1 leading-tight">{w.chips}</span>
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {weeklyType && (
            <Section title={isHunt ? (hunt.rule === 'rush' ? 'Boss Rush' : 'Item hunt') : 'Competition'}>
              {isHunt && (
                <HuntFields
                  value={hunt}
                  onChange={(next) => {
                    setHunt(next);
                    if (!nameTouched) setName(huntName(next));
                  }}
                  prizes
                  kind={rushOnly ? 'rush' : 'hunt'}
                />
              )}
              {!isHunt && <div>
                <label className="block text-sm font-medium text-foreground/70 mb-1.5">
                  {weeklyType === 'boss' ? 'Boss' : weeklyType === 'efficiency' ? 'Measure' : 'Skill'}
                </label>
                <Select
                  value={metricPicks[0] ?? weeklyMetric}
                  onChange={(v) => {
                    // Overall is every skill already, so it stands alone.
                    if (v) setMetricPicks(v === 'overall' ? [v] : [v, ...metricPicks.slice(1)]);
                  }}
                  ariaLabel="What the competition ranks by"
                  options={weeklyOptions}
                />
                {multiMetric && (metricPicks.length > 1 || canAddMetric) && (
                  <div className="mt-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {metricPicks.slice(1).map((pick) => (
                        <button
                          key={pick}
                          type="button"
                          onClick={() => setMetricPicks(metricPicks.filter((p) => p !== pick))}
                          className="text-xs px-2 py-1 rounded-full bg-brown-dark border border-card-border hover:border-red-400/50"
                          title="Take it out of this competition"
                          aria-label={`Remove ${metricWords(pick)}`}
                        >
                          + {metricWords(pick)} ×
                        </button>
                      ))}
                      {canAddMetric && (
                        <div className="min-w-[12rem]">
                          <Select
                            value=""
                            onChange={(v) => v && setMetricPicks([...metricPicks, v])}
                            ariaLabel={weeklyType === 'boss' ? 'Add another boss' : 'Add another skill'}
                            placeholder={weeklyType === 'boss' ? '+ Add another boss' : '+ Add another skill'}
                            options={addableMetricOptions}
                          />
                        </div>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-text-muted">
                      {metricPicks.length > 1
                        ? weeklyType === 'boss'
                          ? `Kills at all ${metricPicks.length} are added together into one score. Up to ${MAX_WEEKLY_METRIC_KEYS} bosses.`
                          : `XP in all ${metricPicks.length} skills is added together into one score. Up to ${MAX_WEEKLY_METRIC_KEYS} skills.`
                        : weeklyType === 'boss'
                          ? 'Optional. Add more bosses to count kills at any of them as one score.'
                          : 'Optional. Add more skills to count XP in any of them as one score.'}
                    </p>
                  </div>
                )}
              </div>}
              {countRun && <RunCountFields run={countRun} value={runCount} onChange={setRunCount} />}
              <div>
                <label className="block text-sm font-medium text-foreground/70 mb-1.5">Who from your clan {isHunt ? 'hunts' : 'races'}</label>
                <Select
                  value={hostEntrants}
                  onChange={(v) => setHostEntrants(v === 'selected' || v === 'signup' ? v : 'all')}
                  ariaLabel={`Who from your clan ${isHunt ? 'hunts' : 'races'}`}
                  options={[
                    { value: 'all', label: 'All members — the roster is entered automatically' },
                    { value: 'selected', label: 'Selected people — only the ones you add on Participants' },
                    { value: 'signup', label: 'People sign up — members enter themselves, with an optional entry fee' },
                  ]}
                />
                {selectedOnly && !signupEntry && (
                  <p className="mt-1.5 text-xs text-text-muted">
                    Nobody is entered when you create it. You add the people on the Participants page straight after.
                    {repeatWeekly ? ' Each new week starts with the same people.' : ''}
                  </p>
                )}
                {signupEntry && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-text-muted">
                      Nobody is entered when you create it. Members press Enter on the competition&apos;s page, any time until it ends; someone who joins
                      after the start counts from when they joined. You can still add people yourself on Participants.
                      {repeatWeekly ? ' Each new week is entered afresh.' : ''}
                    </p>
                    <div className="max-w-xs">
                      <label className="mb-1.5 block text-sm font-medium text-foreground/70">Entry fee (optional)</label>
                      <Input value={entryFeeText} onChange={(e) => setEntryFeeText(e.target.value)} placeholder="Free — or 500k, 2m" aria-label="Entry fee in gp" />
                      <p className="mt-1.5 text-xs text-text-muted">
                        {entryFeeText.trim() && !entryFeeGp
                          ? 'Write an amount like 500k or 2m, or leave it empty for a free competition.'
                          : entryFeeGp
                            ? `${formatGp(entryFeeGp)} gp each, paid in game to your staff, who mark it collected on the competition's Participants page.`
                            : 'Free to enter.'}
                      </p>
                    </div>
                    {!!entryFeeGp && (
                      <Checkbox
                        checked={feesToPrizes}
                        onChange={setFeesToPrizes}
                        label="Add the entry fees to the prizes"
                        description="Each fee your staff confirm goes into the clan coffer and is paid out on top of the prizes below, shared in the same proportions. With no prizes set, first place takes the fees."
                        className="text-sm text-foreground/80"
                      />
                    )}
                    {!!entryFeeGp && (
                      <Checkbox
                        checked={feeGatesPrize}
                        onChange={setFeeGatesPrize}
                        label="Hold the prizes while a winner still owes their fee"
                        description="If someone who placed has not paid when it ends, the prizes wait until your staff mark the fee paid, waive it, or remove them. Off, prizes are paid at the end whatever anyone owes."
                        className="text-sm text-foreground/80"
                      />
                    )}
                  </div>
                )}
              </div>
              <div className="rounded-lg border border-gold/25 bg-gold/[0.05] p-3 space-y-3">
                <Checkbox
                  checked={repeatWeekly}
                  onChange={setRepeatWeekly}
                  label="Start a new one when it ends"
                  description={`${startDate && endDate ? `A new one ${repeatEvery(startDate, endDate)}` : 'Again and again'}, with the same length and prizes, until you stop it. It also stops by itself after ${QUIET_RUNS} runs nobody scores in.`}
                  className="text-sm"
                />
                {repeatWeekly && !isHunt && (
                  <div>
                    <p className="text-sm text-foreground/70 mb-1.5">
                      Then rotate through <span className="text-text-muted">(optional: leave empty to repeat the same one)</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs px-2 py-1 rounded-full bg-gold/15 text-gold border border-gold/30">
                        1. {metricWords(weeklyMetric)}
                      </span>
                      {rotation.map((m, i) => (
                        <button
                          key={`${m}-${i}`}
                          type="button"
                          onClick={() => setRotation((r) => r.filter((_, j) => j !== i))}
                          className="text-xs px-2 py-1 rounded-full bg-brown-dark border border-card-border hover:border-red-400/50"
                          title="Remove from the rotation"
                        >
                          {i + 2}. {weeklyOptions.find((o) => o.value === m)?.label ?? m} ×
                        </button>
                      ))}
                      <div className="min-w-[10rem]">
                        <Select
                          value=""
                          onChange={(v) => v && setRotation((r) => [...r, v])}
                          ariaLabel="Add to the rotation"
                          placeholder="+ Add"
                          options={weeklyOptions}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <p className="text-xs text-text-muted">
                {signupEntry
                  ? 'Members enter themselves on the competition’s page. Nobody is entered for them.'
                  : selectedOnly
                  ? 'Only the people you add are entered. There is no sign-up.'
                  : 'Everyone on the roster is entered automatically when it starts — there\u2019s nothing to draft and no sign-up.'}{' '}
                {isHunt ? 'Only drops between the start and the end count.' : 'Baselines come from the hiscores at the start time.'}
              </p>
            </Section>
          )}

          <Section title="When">
            <div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const { start, end } = weekendSlot(0);
                  setStartDate(start);
                  setEndDate(end);
                  setCustomDates(false);
                }}
                aria-pressed={runPreset === 'weekend'}
                className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                  runPreset === 'weekend'
                    ? 'border-gold/50 text-gold bg-gold/10'
                    : 'border-card-border text-text-muted hover:text-foreground'
                }`}
              >
                This weekend
              </button>
              <button
                type="button"
                onClick={() => {
                  const { start, end } = runOfDays(7);
                  setStartDate(start);
                  setEndDate(end);
                  setCustomDates(false);
                }}
                aria-pressed={runPreset === 'week'}
                className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                  runPreset === 'week'
                    ? 'border-gold/50 text-gold bg-gold/10'
                    : 'border-card-border text-text-muted hover:text-foreground'
                }`}
              >
                One week
              </button>
              {weeklyType && (
                <button
                  type="button"
                  onClick={() => {
                    const { start, end } = nextWeekSlot();
                    setStartDate(start);
                    setEndDate(end);
                    setCustomDates(false);
                  }}
                  aria-pressed={runPreset === 'nextweek'}
                  className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                    runPreset === 'nextweek'
                      ? 'border-gold/50 text-gold bg-gold/10'
                      : 'border-card-border text-text-muted hover:text-foreground'
                  }`}
                >
                  Next week
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const { start, end } = runOfDays(14);
                  setStartDate(start);
                  setEndDate(end);
                  setCustomDates(false);
                }}
                aria-pressed={runPreset === 'fortnight'}
                className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                  runPreset === 'fortnight'
                    ? 'border-gold/50 text-gold bg-gold/10'
                    : 'border-card-border text-text-muted hover:text-foreground'
                }`}
              >
                Two weeks
              </button>
              <button
                type="button"
                onClick={() => setCustomDates((v) => !v)}
                className={`text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                  customDates ? 'border-gold/50 text-gold bg-gold/10' : 'border-card-border text-text-muted hover:text-foreground'
                }`}
              >
                Pick dates…
              </button>
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                    setCustomDates(false);
                  }}
                  className="text-xs px-2.5 py-1 rounded-lg text-text-muted hover:text-foreground transition-colors"
                >
                  Clear
                </button>
              )}
            </div>

            {customDates && (
              <div className="mt-3">
                <DateRangeField
                  startIso={startDate}
                  endIso={endDate}
                  onChange={({ startIso, endIso }) => {
                    setStartDate(startIso);
                    setEndDate(endIso);
                  }}
                  // A weekly competition scores the gains between its two ends, so it can't run open.
                  allowOpenEnded={!weeklyType}
                />
              </div>
            )}

            {/* One statement of the window, not three. With the picker open it already prints its
                own "Ends …" line, so repeating the whole range underneath in a different date
                format just made the panel look like it disagreed with itself. */}
            {prefilled && gapPrefill && startDate === localDayIso(gapPrefill.start) && endDate === localDayIso(gapPrefill.end ?? gapPrefill.start, 1) && (
              <p className="text-xs text-gold-light mt-2">
                Dates filled in from the empty stretch you picked on the schedule. Change them with the buttons above or Pick dates.
              </p>
            )}
            <p className="text-xs text-text-muted mt-2">
              {!startDate ? (
                weeklyType
                  ? isHunt ? 'Pick a window. Only drops between the start and the end count.' : 'Pick a window — a weekly competition always has an end, because it scores the gains between the two.'
                  : 'No dates — it starts when you say so.'
              ) : customDates ? null : (
                <span suppressHydrationWarning>
                  {formatLocalDateTime(startDate)}
                  {endDate ? ` → ${formatLocalDateTime(endDate)}` : ' → open-ended'}
                </span>
              )}
            </p>
            </div>
          </Section>

          {!weeklyType && mode !== 'territory' && <Section title="Board">
            <div>
              {mode === 'classic' ? (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="block text-sm font-medium text-foreground/70 mb-1.5">Columns</span>
                    <NumberInput
                      value={gridCols}
                      onChange={(n) => {
                        setColsPick(n);
                        setPresetCsv(null);
                        setActivePreset(null);
                        setPresetLabels(null);
                      }}
                      min={MIN_GRID_SIDE}
                      max={Math.max(MIN_GRID_SIDE, Math.min(meta.max, Math.floor(MAX_BOARD_TILES / Math.max(1, size))))}
                      fallback={size}
                      required
                      disabled={!!presetCsv}
                      aria-label="Columns"
                      className="w-28 min-h-11 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold disabled:opacity-60"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-sm font-medium text-foreground/70 mb-1.5">Rows</span>
                    <NumberInput
                      value={size}
                      onChange={(n) => {
                        // Square until the columns are set apart: the columns follow the rows.
                        setSize(n);
                        setPresetCsv(null);
                        setActivePreset(null);
                        setPresetLabels(null);
                      }}
                      min={meta.min}
                      max={Math.max(meta.min, Math.min(meta.max, colsPick === null ? Math.floor(Math.sqrt(MAX_BOARD_TILES)) : Math.floor(MAX_BOARD_TILES / Math.max(1, colsPick))))}
                      fallback={meta.default}
                      required
                      disabled={!!presetCsv}
                      aria-label="Rows"
                      className="w-28 min-h-11 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold disabled:opacity-60"
                    />
                  </label>
                  <span className="pb-2.5 text-sm text-text-muted">
                    {presetCsv ? `from ${presetCsv.source}` : sizeHelpText}
                  </span>
                </div>
              ) : (
              <>
              <label className="block text-sm font-medium text-foreground/70 mb-1.5">{meta.sizeLabel}</label>
              <div className="flex items-center gap-2">
                <NumberInput
                  value={size}
                  onChange={(n) => {
                    setSize(n);
                    setPresetCsv(null);
                    setActivePreset(null);
                    setPresetLabels(null);
                  }}
                  min={meta.min}
                  max={meta.max}
                  fallback={meta.default}
                  required
                  disabled={!!presetCsv}
                  className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold disabled:opacity-60"
                />
                <span className="text-sm text-text-muted">
                  {presetCsv ? `from ${presetCsv.source}` : meta.sizeHelp(size)}
                </span>
              </div>
              </>
              )}
            </div>
          </Section>}

          {/* Team placement (lib/teamPlacement): where each sign-up lands. On the main path, not in
              "More options", because it decides how the whole event runs. */}
          {usePlacement && (
            <Section title="Team placement">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="radiogroup" aria-label="Team placement">
                {TEAM_PLACEMENTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={placement === p}
                    onClick={() => setPlacement(p)}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      placement === p ? 'border-gold bg-gold/10' : 'border-card-border hover:border-gold/40 bg-brown-dark/30'
                    }`}
                  >
                    <span className={`block text-sm font-medium ${placement === p ? 'text-gold' : ''}`}>{PLACEMENT_META[p].label}</span>
                    <span className="block text-xs text-text-muted mt-0.5 leading-snug">{PLACEMENT_META[p].short}</span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-sm text-text-muted">{PLACEMENT_META[placement].help}</p>
              {placement === 'auto' && (
                <div className="mt-3">
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Number of teams</label>
                  <div className="flex items-center gap-2">
                    <NumberInput
                      value={teamCount}
                      onChange={setTeamCount}
                      min={MIN_AUTO_TEAMS}
                      max={MAX_AUTO_TEAMS}
                      fallback={DEFAULT_AUTO_TEAM_COUNT}
                      className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                    />
                    <span className="text-sm text-text-muted">Named Team 1 to Team {teamCount}. You can rename them later.</span>
                  </div>
                </div>
              )}
              {placement === 'pick' && (
                <div className="mt-3">
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Most players per team</label>
                  <div className="flex items-center gap-2">
                    <NumberInput
                      value={teamCap}
                      onChange={setTeamCap}
                      min={0}
                      max={1000}
                      fallback={0}
                      className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                    />
                    <span className="text-sm text-text-muted">
                      {teamCap > 0 ? `A team stops taking players at ${teamCap}.` : '0 means no limit.'}
                    </span>
                  </div>
                </div>
              )}
            </Section>
          )}

          {/* Everything a first event runs fine without, folded: create asks what it is, its name,
              when it runs and how teams form. The summary line says what is set in here. */}
          <details className="group rounded-xl border border-card-border bg-brown-dark/20">
            <summary className="cursor-pointer list-none px-4 py-3 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block font-medium">More options</span>
                <span className="block text-xs text-text-muted mt-0.5">{moreSummary}</span>
              </span>
              <span className="text-text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span>
            </summary>
            <div className="px-4 pb-4 space-y-5">
          {!weeklyType && (mode !== 'territory' || presets.some((p) => p.id != null)) && (
          <div>
            <label className="block text-sm font-medium text-foreground/70 mb-1.5">Start from</label>
            <div className="flex flex-wrap gap-2">
              {([
                ['blank', 'Blank board'],
                ['library', 'Board library'],
                ['template', 'Your templates'],
                ['generate', 'Draw tasks'],
              ] as const).filter(([key]) => mode !== 'territory' || key === 'blank' || key === 'template').map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setStartFrom(key);
                    if (key !== 'generate') setDrawn(null);
                    if (key !== 'template') {
                      setActivePreset(null);
                      setPresetLabels(null);
                    }
                    // Both the library and a template fill the board through presetCsv; leaving
                    // either drops what it filled in.
                    if (key !== 'template' && key !== 'library') setPresetCsv(null);
                    if (key !== 'library') setLibraryBoardId(null);
                    if (key === 'library' && startFrom === 'template') setPresetCsv(null);
                  }}
                  aria-pressed={startFrom === key}
                  className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${
                    startFrom === key
                      ? 'bg-gold/15 border-gold text-gold'
                      : 'border-card-border text-text-muted hover:border-gold/50'
                  }`}
                >
                  {mode === 'territory' && key === 'blank' ? 'The starter map' : label}
                </button>
              ))}
            </div>
          </div>
          )}

          {startFrom === 'library' && !weeklyType && (
            <Section title="Board library">
              <BoardLibraryPicker
                mode={mode}
                selectedId={libraryBoardId}
                onPick={(b) => {
                  setLibraryBoardId(b.id);
                  setPresetCsv({ rows: b.tiles, labels: b.tiles.map((r) => r.label ?? ''), source: b.title });
                  setSize(b.mode === 'classic' ? b.boardSize : b.tiles.length);
                  // Library grids are square.
                  setColsPick(null);
                  setError('');
                  if (!name.trim() || name === suggestedName) setName(suggestedName);
                }}
              />
            </Section>
          )}

          {startFrom === 'generate' && !weeklyType && (
            <Section title="Draw from the task library">
              <TileLibraryDraw target={expectedTiles} drawn={drawn} onDrawn={setDrawn} />
            </Section>
          )}

          {/* Template gallery — one click pre-fills mode + size (+ any saved tiles). */}
          {startFrom === 'template' && presets.length > 0 && (
          <div>
            <label className="block text-sm font-medium text-foreground/70 mb-1.5">Start from a template</label>
            <div className="grid sm:grid-cols-2 gap-2">
              {presets.map((p) => {
                const active = activePreset === p.key;
                return (
                  <div key={p.key} className="relative">
                    <button
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                        active
                          ? 'bg-gold/20 border-gold'
                          : 'border-card-border hover:border-gold/50 bg-brown-dark/30'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span aria-hidden className="text-base leading-none">{p.emoji}</span>
                        <span className={`text-sm font-medium ${active ? 'text-gold' : ''}`}>{p.label}</span>
                        {p.custom && (
                          <span className="text-[9px] uppercase tracking-wide px-1 py-0.5 rounded bg-purple-500/20 text-purple-300">
                            saved
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-text-muted mt-0.5 leading-snug pr-4">{p.blurb}</p>
                    </button>
                    {p.custom && p.id != null && (
                      <button
                        type="button"
                        onClick={() => deletePreset(p)}
                        aria-label={`Delete template ${p.label}`}
                        className="absolute top-1.5 right-1.5 text-text-muted hover:text-red-400 text-xs px-1"
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-text-muted mt-1.5">Or set it up manually below.</p>
          </div>
        )}

          {weeklyType && (
            <Section title="Scoring and reminders">
              <div>
                <label className="block text-sm font-medium text-foreground/70 mb-1.5">Which game counts</label>
                <CountsOnChoice value={countsOn} onChange={setCountsOn} type={weeklyType} />
              </div>
              {/* Only a clan that keeps a Hardcore Worlds coffer can pay in HCW gp, and only on a
                  competition its Hardcore Worlds players can win. The ladder itself is set on the
                  competition's page once it exists. */}
              {hcwCoffer && countsHardcore(countsOn) && prizePots && (
                <div>
                  <PrizeCurrencyChoice value={prizeCurrency} onChange={setPrizeCurrencyPick} mainAvailable={prizePots.mainAvailable} hcwAvailable={prizePots.hcwAvailable} />
                  <p className="mt-1.5 text-xs text-text-muted">
                    The prizes come out of this pot. You set them on the competition&apos;s page straight after.
                  </p>
                </div>
              )}
              <CompetitionPingFields value={ping} onChange={setPing} />
              {!selectedOnly && (
                <Checkbox checked={includeGuests} onChange={setIncludeGuests} label={isHunt ? 'Guests hunt too' : 'Guests race too'} className="text-sm text-foreground/80" />
              )}
              {!isHunt && <WeeklyModeFields value={weeklyMode} onChange={setWeeklyMode} />}
            </Section>
          )}

          {/* Reveal-policy config — modes that hide tiles (showdown / lucky draw / bounty) and the
              ladder's rotation sub-choice. */}
          {effectivePolicy && !gameMode && (
            <Section title="Reveal & scoring">
              {/* The pool card above already asks "How tasks open" for a ladder; this was the same question twice. */}
              {mode === 'ladder' && !poolActive && (
                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Task rotation</label>
                  <Select
                    value={ladderRotation}
                    onChange={(v) => setLadderRotation(v as RevealPolicy)}
                    ariaLabel="Task rotation"
                    options={[
                      { value: 'interval', label: 'Progressive — new tasks appear on a timer and stay open' },
                      { value: 'rotating', label: 'A few tiles at a time: each new draw closes the oldest' },
                      { value: 'bounty', label: 'One at a time — first to finish claims it, next is drawn' },
                    ]}
                  />
                </div>
              )}
              <p className="text-xs text-text-muted leading-relaxed">
                {effectivePolicy === 'scheduled' &&
                  'Tiles stay hidden until their scheduled time. Set each tile’s reveal moment on the Board, in Edit, in its Schedule, after creating the event.'}
                {effectivePolicy === 'interval' &&
                  'Hidden tasks go live automatically on the interval below, starting the moment the event begins, and stay open.'}
                {effectivePolicy === 'rotating' &&
                  'A rolling window of open tasks: each draw opens new random tasks and expires the oldest so only the window size stays live.'}
                {effectivePolicy === 'bounty' &&
                  'One tile is open at a time. The first team to complete it claims the points and the next bounty is drawn immediately.'}
              </p>
              {effectivePolicy === 'rotating' && (
                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Open tasks at once (window)</label>
                  <NumberInput
                    value={windowSize}
                    onChange={setWindowSize}
                    min={1}
                    max={50}
                    fallback={3}
                    className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                  />
                </div>
              )}
              {(effectivePolicy === 'interval' || effectivePolicy === 'rotating') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-foreground/70 mb-1.5">Minutes between draws</label>
                    <NumberInput
                      value={intervalMinutes}
                      onChange={setIntervalMinutes}
                      min={5}
                      max={10080}
                      fallback={60}
                      className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-foreground/70 mb-1.5">Tiles per draw</label>
                    <NumberInput
                      value={batchSize}
                      onChange={setBatchSize}
                      min={1}
                      max={50}
                      fallback={1}
                      className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                    />
                  </div>
                </div>
              )}
              {(effectivePolicy === 'interval' || effectivePolicy === 'bounty' || effectivePolicy === 'rotating') && (
                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Draw order</label>
                  <Select
                    value={revealOrder}
                    onChange={(v) => setRevealOrder(v as 'random' | 'sequential')}
                    ariaLabel="Draw order"
                    options={[
                      { value: 'random', label: 'Random — any hidden tile can be next' },
                      { value: 'sequential', label: 'Board order — tiles appear in position order' },
                    ]}
                  />
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-foreground/70 mb-1.5">First-team bonus points</label>
                <div className="flex items-center gap-2">
                  <NumberInput
                    value={firstBonus}
                    onChange={setFirstBonus}
                    min={0}
                    max={100000}
                    fallback={0}
                    className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                  />
                  <span className="text-sm text-text-muted">
                    {firstBonus > 0
                      ? `First team to finish a tile earns +${firstBonus} on top of its points.`
                      : '0 = no first-finisher bonus.'}
                  </span>
                </div>
              </div>

              {/* Point value over time — a tile's points slide from 100% toward a target as it ages.
                  Decay (target < 100) rewards racing; growth (target > 100) rewards clearing older tasks. */}
              <div>
                <Checkbox checked={decayEnabled} onChange={setDecayEnabled} label="Point value changes over time" className="text-sm text-foreground/70" />
                {decayEnabled && (
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className="block text-xs text-text-muted mb-1">Direction</label>
                      <Select
                        value={decayMode}
                        onChange={(v) => {
                          const m = v as 'decay' | 'grow';
                          setDecayMode(m);
                          // Snap the target into the sensible range for the new direction.
                          setDecayTargetPct(m === 'grow' ? Math.max(101, decayTargetPct) : Math.min(99, decayTargetPct));
                        }}
                        ariaLabel="Point value direction"
                        options={[
                          { value: 'decay', label: 'Decay — worth less the longer it’s out' },
                          { value: 'grow', label: 'Grow — worth more the longer it’s out' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-text-muted mb-1">
                        {decayMode === 'grow' ? 'Cap (% of full points)' : 'Floor (% of full points)'}
                      </label>
                      <NumberInput
                        value={decayTargetPct}
                        onChange={setDecayTargetPct}
                        min={decayMode === 'grow' ? 101 : 0}
                        max={decayMode === 'grow' ? 1000 : 100}
                        fallback={decayMode === 'grow' ? 150 : 50}
                        className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-text-muted mb-1">Hours to reach it</label>
                      <NumberInput
                        value={decayHours}
                        onChange={setDecayHours}
                        min={1}
                        max={720}
                        fallback={24}
                        className="w-full bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                      />
                    </div>
                    <p className="col-span-2 text-[11px] text-text-muted leading-relaxed">
                      A tile completed the moment it’s revealed pays full points, sliding linearly to{' '}
                      {decayTargetPct}% after {decayHours}h{decayMode === 'decay' && decayTargetPct === 0 ? ' (down to nothing)' : ''}.
                      Earned points freeze at completion time. Pair with the rotating-window rotation to also
                      close the task when it ages out.
                    </p>
                  </div>
                )}
              </div>

              {/* Lockout — bounty is single-claim by definition, so only offer it on the other modes. */}
              {effectivePolicy !== 'bounty' && (
                <Checkbox checked={lockout} onChange={setLockout} label="Locked after the first team: whoever finishes a tile first locks it for everyone else" className="text-sm text-foreground/70" />
              )}
            </Section>
          )}

          {/* Accounts-per-person is a sign-up concept; a whole-clan competition enters the roster
              as it stands, so the section contradicted its own footer. */}
          {!weeklyType && (
          <Section title="Entries">
            <div>
              <label className="block text-sm font-medium text-foreground/70 mb-1.5">Characters per person</label>
              <div className="flex flex-wrap items-center gap-3">
                {maxAccounts !== 0 && (
                <NumberInput
                  value={maxAccounts}
                  onChange={setMaxAccounts}
                  min={1}
                  max={10}
                  fallback={1}
                  className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:border-gold"
                />
                )}
                <Checkbox checked={maxAccounts === 0} onChange={(on) => setMaxAccounts(on ? 0 : 2)} label="No limit" />
                <span className="text-sm text-text-muted">
                  {maxAccounts === 0
                    ? 'Each person may enter every character they have.'
                    : maxAccounts <= 1
                      ? 'One character each.'
                      : `Each person may enter up to ${maxAccounts} of their characters, all on the same team.`}
                </span>
              </div>
            </div>

            {(maxAccounts > 1 || maxAccounts === 0) && (
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Team size and MVP</label>
                  <Select
                    value={accountSlotMode}
                    onChange={(v) => setAccountSlotMode(v as 'per-person' | 'per-account')}
                    ariaLabel="Team size and MVP"
                    options={[
                      { value: 'per-person', label: 'Per person: one team spot each, MVP counts the person' },
                      { value: 'per-account', label: 'Per character: one team spot per character, MVP lists each' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Entry fee for alts</label>
                  <Select
                    value={feeMode}
                    onChange={(v) => setFeeMode(v as 'per-person' | 'per-account')}
                    ariaLabel="Sign-up fee mode"
                    options={[
                      { value: 'per-person', label: 'One fee per person' },
                      { value: 'per-account', label: 'A fee per character' },
                    ]}
                  />
                </div>
              </div>
            )}
          </Section>
          )}

          {/* Who plays — a single clan, or several. Team boards only: a whole-clan competition and an
              individual ladder have no per-clan teams to field. */}
          {teamBoard && !creator && (
          <Section title="Who plays">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setMultiClan(false)}
                className={`rounded-lg border px-3.5 py-2 text-sm transition-colors ${
                  !multiClan ? 'border-gold bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:border-gold/40'
                }`}
              >
                Just this clan
              </button>
              <button
                type="button"
                onClick={() => setMultiClan(true)}
                className={`rounded-lg border px-3.5 py-2 text-sm transition-colors ${
                  multiClan ? 'border-gold bg-gold/10 text-gold' : 'border-card-border text-text-muted hover:border-gold/40'
                }`}
              >
                Multiple clans (co-host)
              </button>
            </div>

            {multiClan && (
              <div className="mt-4 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Invite clans</label>
                  <div className="flex gap-2">
                    <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-card-border bg-brown-dark px-3">
                      <span className="whitespace-nowrap text-sm text-text-dim">/c/</span>
                      <Input
                        value={coHostInput}
                        onChange={(e) => setCoHostInput(e.target.value.toLowerCase())}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCoHost();
                          }
                        }}
                        placeholder="clan-slug"
                        aria-label="Clan to invite"
                        className="flex-1 border-0 bg-transparent px-0 py-2 focus:border-0"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={addCoHost}
                      disabled={coHostChecking}
                      className="rounded-lg border border-gold/40 px-4 py-2 text-sm text-gold transition-colors hover:border-gold disabled:opacity-50"
                    >
                      {coHostChecking ? 'Checking…' : 'Add'}
                    </button>
                  </div>
                  {coHostSlugs.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {coHostSlugs.map((slug) => (
                        <span
                          key={slug}
                          className="inline-flex items-center gap-1.5 rounded-full border border-card-border bg-card-bg px-3 py-1 text-sm text-foreground"
                        >
                          {slug}
                          <button
                            type="button"
                            onClick={() => setCoHostSlugs(coHostSlugs.filter((s) => s !== slug))}
                            className="text-text-dim hover:text-red-300"
                            aria-label={`Remove ${slug}`}
                          >
                            &times;
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="mt-1.5 text-xs text-text-muted">
                    Each clan gets a pending invite. On accept they field their own team, and their staff
                    can run it — roster, proof, their players&rsquo; fees. You can also invite more later
                    from the event&rsquo;s Teams tab.
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-foreground/70 mb-1.5">Who holds the cash</label>
                  <Select
                    value={cashPolicy}
                    onChange={(v) => setCashPolicy(v as typeof cashPolicy)}
                    ariaLabel="Who holds the cash"
                    options={[
                      { value: 'host-holds', label: 'Host holds the pot — you collect every fee and pay every winner' },
                      { value: 'each-settles', label: 'Each clan settles its own — collects its members’ fees, pays its own' },
                      { value: 'clans-collect-host-pays', label: 'Clans collect → host pays — fees gather into your pot, you pay all winners' },
                    ]}
                  />
                </div>
              </div>
            )}
          </Section>
          )}
            </div>
          </details>
        </div>

        {/* Live preview — what the choices above actually produce. Sticky on wide screens so it
            stays in view while the config scrolls past it. */}
        <aside className="lg:sticky lg:top-4 space-y-3">
          <div className="border border-gold/25 rounded-xl bg-gold/5 p-4">
            <h3 className="text-[11px] uppercase tracking-widest text-text-muted mb-3">You&apos;ll get</h3>

            {/* A whole-clan competition has no board, no tiles and no teams, so the panel that
                describes one is simply the wrong answer — it used to keep showing the last board
                format's diagram, its tile count and its draft steps next to a competition that has
                none of them. */}
            {weeklyType ? (
              <>
                <div className="flex justify-center py-1 mb-3">
                  <BoardShape mode="competition" variant="panel" />
                </div>
                <p className="text-sm font-medium text-purple-300">
                  {WEEKLY_KINDS.find((w) => w.type === weeklyType)?.label}
                </p>
                <p className="text-xs text-text-muted mt-0.5">{weeklyName(weeklyType, weeklyMetric)}</p>

                <dl className="mt-3 border-t border-gold/15 pt-3 text-xs">
                  <SpecRow label="Tiles to author" value="none — it scores itself" />
                  <SpecRow
                    label="Scoring"
                    value={isHunt ? (hunt.rule === 'rush' ? 'kills + drop points - deaths' : hunt.rule === 'first' ? 'first to get the drop' : hunt.rule === 'points' ? 'most points by the end' : 'most drops by the end') : weeklyType === 'skill' ? 'xp gained' : weeklyType === 'boss' ? (countRun && runCountSummary(countRun, runCount)?.toLowerCase()) || 'kills gained' : 'hours played / hours bossed gained'}
                  />
                  <SpecRow label="Teams" value="none — one leaderboard" />
                  <SpecRow label="Who's in" value={selectedOnly ? 'only the people you add' : includeGuests ? 'roster + guests' : 'full members only'} />
                  <SpecRow label="Counts on" value={countsOnSummary(countsOn, weeklyType).countsOn} />
                  <SpecRow label="Scored from" value={countsOnSummary(countsOn, weeklyType).scoredFrom} />
                  {prizeCurrency === 'hcw' && <SpecRow label="Prizes" value="Hardcore Worlds gp, from the HCW coffer" />}
                  <SpecRow label="Sign-up" value={selectedOnly ? 'none — you add them' : 'none — entered at start'} />
                </dl>

                <ol className="mt-3 border-t border-gold/15 pt-3 space-y-1.5">
                  {[
                    isHunt ? 'Nothing to author — drops are counted from the plugin once it starts' : 'Nothing to author — baselines come from the hiscores when it starts',
                    selectedOnly
                      ? 'Nobody is entered yet — add the people who race on Participants'
                      : includeGuests
                        ? 'Everyone on the roster is entered, guests included'
                        : 'Every full member is entered; guests sit this one out',
                    startDate ? 'Leave it — it starts on schedule by itself' : 'Pick when it runs, under When',
                  ].map((step, i) => (
                    <li key={step} className="text-xs text-text-muted leading-relaxed flex gap-2">
                      <span aria-hidden className="text-gold/70 font-mono">{i + 1}</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <>
            <div className="flex justify-center py-1 mb-3">
              <BoardShape mode={mode} size={size} cols={gridCols} variant="panel" />
            </div>
            <p className="text-sm font-medium text-gold">{meta.label}</p>
            <p className="text-xs text-text-muted mt-0.5">
              {presetCsv ? `${presetCsv.labels.length} tiles from ${presetCsv.source}` : sizeHelpText}
            </p>

            {/* What this format actually costs you in work — the thing you find out the hard way
                otherwise. Read off the same mode metadata the picker uses. */}
            <dl className="mt-3 border-t border-gold/15 pt-3 text-xs">
              <SpecRow label="Tiles to author" value={presetCsv ? 'already written' : String(expectedTiles)} />
              <SpecRow label="Scoring" value={meta.chips[1]} />
              <SpecRow
                label="Teams"
                value={
                  meta.chips[0] === 'individual'
                    ? 'none needed — no draft'
                    : !usePlacement
                      ? 'one per clan'
                      : placement === 'auto'
                        ? `${teamCount}, balanced as players join`
                        : placement === 'solo'
                          ? 'none — everyone on their own'
                          : placement === 'pick'
                            ? 'players pick one of yours'
                            : 'draft, or assign by hand'
                }
              />
              <SpecRow label="Tiles open" value={meta.chips[2]} />
              <SpecRow label="Entries" value={maxAccounts > 1 ? `up to ${maxAccounts} characters each` : '1 character each'} />
            </dl>

            <ol className="mt-3 border-t border-gold/15 pt-3 space-y-1.5">
              {nextSteps.map((step, i) => (
                <li key={step} className="text-xs text-text-muted leading-relaxed flex gap-2">
                  <span aria-hidden className="text-gold/70 font-mono">{i + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
              </>
            )}
          </div>

        </aside>
      </div>

      {error && <p className="text-red-400 text-sm">{error}</p>}
      {!weeklyType && discordReady && (
        <Switch checked={postToDiscord} onChange={setPostToDiscord} className="min-h-[44px] text-sm">
          Post it to your clan&rsquo;s Discord with a Join button
        </Switch>
      )}
      <button
        type="submit"
        disabled={loading}
        className="w-full min-h-[44px] bg-gold hover:bg-gold-light text-brown-dark font-bold px-4 py-2.5 rounded-lg transition-colors disabled:opacity-50"
      >
        {loading ? 'Creating…' : weeklyType ? 'Create competition' : discordReady && postToDiscord ? 'Create and post to Discord' : 'Create Event'}
      </button>
      <p className="text-xs text-text-muted text-center">
        {weeklyType
          ? selectedOnly
            ? 'Nobody is entered yet. Next you add the people who race.'
            : 'Everyone on the roster is entered when it starts — nothing else to set up.'
          : "Next you'll add tiles on the event's Board, in Edit, with a spreadsheet (dropdowns and examples) or a quick paste."}
      </p>
    </form>
  );
}
