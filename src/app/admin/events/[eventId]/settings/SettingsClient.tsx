'use client';

import type { Event, Tile } from '@/lib/types';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import { authoringModel } from '@/lib/tileAuthoring';
import DateRangeField from '@/components/DateRangeField';
import DateTimePicker from '@/components/DateTimePicker';
import NumberInput from '@/components/NumberInput';
import RevealRulesPanel from '../RevealRulesPanel';
import ExtraScoringPanel from '../ExtraScoringPanel';
import GearPricesSetting from '@/components/GearPricesSetting';
import TierBonusPanel from '../TierBonusPanel';
import { parseEventRules } from '@/lib/eventRules';
import type { TierBand } from '@/lib/tileFilter';
import StandingsVisibilityPanel from '../StandingsVisibilityPanel';
import GameModeWorldsPanel from '../GameModeWorldsPanel';
import { EVENT_MODES, gridSizeHelp, modeKeyFor, rulesForMode, rulesPatchForMode, rawRules, type EventMode } from '@/lib/eventModes';
import { MAX_BOARD_TILES, MIN_GRID_SIDE, gridDims, gridLabel } from '@/lib/gridDims';
import { eventModeLabel, isTileRaceFormat, isPointsMode } from '@/lib/utils';
import { eventAxes, extraScoring, openingSettings } from '@/lib/eventAxes';
import { WORLD_MODES } from '@/lib/worldModes';
import { clanFetch, clanUrl } from '@/lib/clanFetch';
import { useDialog } from '@/components/Confirm';
import OneLineSetting from './OneLineSetting';
import SettingsCard from './SettingsCard';
import { useSaveBar } from './SaveBar';

interface Props {
  event: Event;
  tiles: Tile[];
  /** Which settings tab is drawing it (lib/eventSettingsTabs): each shows only its own sections. */
  section: 'event' | 'board' | 'more';
  /** The host clan's tier bands: the Board tab's tier bonuses (points boards) are set per band. */
  tierBands?: TierBand[];
  /** The gear prices in force, in one line; absent hides the setting. */
  gearPrices?: string;
  /** The viewer may change settings and is no admin (lib/eventSettingsAccess): no type, size or starting it. */
  limited?: boolean;
}

/**
 * The event's configuration, split out of the Overview.
 *
 * Deliberately does NOT carry the lifecycle actions (start, force-end, resume) — those belong on
 * the event's home, next to the state they change. What lives here is the stuff you set up front
 * and revisit rarely: shape, schedule, when tiles open, who can edit, and the dangerous corner.
 */
export default function SettingsClient({ event, tiles, section, tierBands, gearPrices, limited = false }: Props) {
  const router = useRouter();
  const [currentEvent, setCurrentEvent] = useState(event);
  // A panel's save refreshes the page: take what the server now has, or the panels go on comparing
  // against the old rules and stay "unsaved", and the one-line settings go on saying the old value.
  const [fromServer, setFromServer] = useState(event);
  if (event !== fromServer) {
    setFromServer(event);
    setCurrentEvent(event);
  }
  // The tiles page view that sets how tiles open, when the board has one (lib/tileAuthoring).
  const openingView = authoringModel(currentEvent).views.some((v) => v === 'schedule' || v === 'rotation');
  // An elimination's rounds open its tiles (lib/gameModes), so it has nothing to set.
  const opensHere = !parseEventRules(currentEvent.rules).elimination && openingSettings(currentEvent).policy;
  const extra = extraScoring(currentEvent);
  const tiersHere = extra.tierBonus && !!tierBands && tierBands.length > 0;
  // As it was when the page opened, so saving never folds it under the reader.
  const [extraOpen] = useState(extra.set.length > 0);

  const [startDate, setStartDate] = useState(() => event.startDate ?? '');
  const [endDate, setEndDate] = useState(() => event.endDate ?? '');
  const [editDates, setEditDates] = useState(false);
  const [savingDates, setSavingDates] = useState(false);
  const [dateError, setDateError] = useState('');

  const [editType, setEditType] = useState(false);
  const [typeMode, setTypeMode] = useState<EventMode>(() => modeKeyFor(event.format, event.scoringMode, event.rules));
  const [typeSize, setTypeSize] = useState(event.boardSize);
  // A classic grid's columns; typeSize is its rows (lib/gridDims).
  const [typeCols, setTypeCols] = useState(() => gridDims(event).cols);
  const [savingType, setSavingType] = useState(false);
  const { confirm, notify } = useDialog();
  const [typeError, setTypeError] = useState('');

  const [savingReveal, setSavingReveal] = useState(false);
  const [tilesRevealAt, setTilesRevealAt] = useState(() => event.tilesRevealAt ?? '');
  const [savingRevealAt, setSavingRevealAt] = useState(false);
  const [revealScheduleMsg, setRevealScheduleMsg] = useState('');
  const [cloning, setCloning] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const now = new Date();
  const isForceEnded = !!currentEvent.forceEndedAt;
  const eventStarted = currentEvent.startDate ? new Date(currentEvent.startDate) <= now : false;
  const eventEnded = currentEvent.endDate ? new Date(currentEvent.endDate) <= now : false;
  const isActive = eventStarted && !eventEnded && !isForceEnded;
  const raceFormat = isTileRaceFormat(currentEvent.format);
  const ladderFormat = eventAxes(currentEvent).competitors === 'individuals';
  const pointsMode = isPointsMode(currentEvent.scoringMode);
  // Type can only change before the event goes live; delete is allowed before start or once it's
  // over — i.e. any time it isn't actively running. Mirrors the API gates.
  const canChangeType = !limited && !eventStarted && !isForceEnded;
  const canDelete = !isActive;

  const typeMeta = EVENT_MODES.find((m) => m.key === typeMode)!;
  const classicType = typeMode === 'classic';
  const currentCols = gridDims(currentEvent).cols;
  const currentMode = modeKeyFor(currentEvent.format, currentEvent.scoringMode, currentEvent.rules);

  // The tab's save bar (SaveBar): each form here registers only while it is open and changed, on
  // the tab that draws it.
  const datesDirty =
    section === 'event' && editDates && (startDate !== (currentEvent.startDate ?? '') || endDate !== (currentEvent.endDate ?? ''));
  const typeDirty =
    section === 'event' &&
    editType &&
    (typeMode !== currentMode || typeSize !== currentEvent.boardSize || (classicType && typeCols !== currentCols));
  const revealAtDirty = section === 'board' && tilesRevealAt !== (currentEvent.tilesRevealAt ?? '');
  const inBar = useSaveBar(`${section}:schedule`, 'Dates', datesDirty, () => saveDates(), () => {
    setStartDate(currentEvent.startDate ?? '');
    setEndDate(currentEvent.endDate ?? '');
    setDateError('');
    setEditDates(false);
  });
  useSaveBar(`${section}:format`, 'Format', typeDirty, () => saveType(), () => setEditType(false));
  useSaveBar(`${section}:reveal-at`, 'Early reveal time', revealAtDirty, () => saveRevealSchedule(), () => {
    setTilesRevealAt(currentEvent.tilesRevealAt ?? '');
    setRevealScheduleMsg('');
  });

  async function saveDates(force = false): Promise<boolean> {
    // A start at or before now makes the event live the moment this saves, so say so first.
    const wasStarted = currentEvent.startDate ? new Date(currentEvent.startDate) <= new Date() : false;
    const startsNow = startDate ? new Date(startDate) <= new Date() : false;
    if (!limited && !force && startsNow && !wasStarted && !currentEvent.forceEndedAt) {
      const go = await confirm({
        title: 'Start the event now?',
        body: 'This start time is already here, so saving makes the event live right away: members can see the board, and the start is announced in Discord if it is connected.',
        confirmLabel: 'Save and start now',
        tone: 'gold',
      });
      if (!go) return false;
    }
    setSavingDates(true);
    setDateError('');
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDate: startDate || null, endDate: endDate || null, ...(force ? { force: true } : {}) }),
      });
      if (res.ok) {
        const updated = await res.json();
        setCurrentEvent(updated);
        setStartDate(updated.startDate ?? '');
        setEndDate(updated.endDate ?? '');
        setEditDates(false);
        router.refresh();
        return true;
      } else {
        const data = await res.json().catch(() => ({}));
        // Not ready, and this start would put it live: the same question Start now asks.
        if (res.status === 409 && Array.isArray(data.blockers) && !force) {
          if (await confirm({ title: 'Start it anyway?', body: data.error, confirmLabel: 'Save and start now', tone: 'gold' })) return await saveDates(true);
        }
        setDateError(data.error || 'Could not save the dates.');
        return false;
      }
    } finally {
      setSavingDates(false);
    }
  }

  function startEditType() {
    setTypeMode(modeKeyFor(currentEvent.format, currentEvent.scoringMode, currentEvent.rules));
    setTypeSize(currentEvent.boardSize);
    setTypeCols(gridDims(currentEvent).cols);
    setTypeError('');
    setEditType(true);
  }

  function pickTypeMode(next: EventMode) {
    const m = EVENT_MODES.find((x) => x.key === next)!;
    setTypeMode(next);
    setTypeSize(m.default);
    setTypeCols(m.default);
    setTypeError('');
  }

  async function saveType(): Promise<boolean> {
    if (classicType) {
      if (typeCols < MIN_GRID_SIDE || typeSize < MIN_GRID_SIDE) {
        setTypeError(`A grid needs at least ${MIN_GRID_SIDE} columns and ${MIN_GRID_SIDE} rows.`);
        return false;
      }
      if (typeCols * typeSize > MAX_BOARD_TILES) {
        setTypeError(`A board holds up to ${MAX_BOARD_TILES} tiles. ${typeCols}×${typeSize} is ${typeCols * typeSize}.`);
        return false;
      }
    } else if (typeSize < typeMeta.min || typeSize > typeMeta.max) {
      setTypeError(`${typeMeta.label} supports ${typeMeta.min} to ${typeMeta.max}.`);
      return false;
    }

    // Showdown → Lucky draw → Bounty is one JSON field, not a new board: same format, same scoring,
    // same tiles. Rebuilding for that was destroying per-tile config to change a rule. When nothing
    // structural moves, save the rule and leave the board alone.
    const sameShape =
      typeMeta.format === currentEvent.format &&
      typeMeta.scoringMode === currentEvent.scoringMode &&
      typeSize === currentEvent.boardSize &&
      (!classicType || typeCols === currentCols);
    if (sameShape) {
      setSavingType(true);
      setTypeError('');
      try {
        const res = await clanFetch(`/api/events/${event.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            // Just the policy; the API merges it over the stored rules.
            rules: rulesPatchForMode(typeMode, rawRules(currentEvent.rules)),
          }),
        });
        if (res.ok) {
          setCurrentEvent(await res.json());
          setEditType(false);
          router.refresh();
          return true;
        } else {
          const data = await res.json().catch(() => ({}));
          setTypeError(data.error || 'Could not change how tasks open.');
          return false;
        }
      } finally {
        setSavingType(false);
      }
      return false;
    }

    // Same type, new size: resize keeps every tile and its settings (lib/boardResize); only cells that
    // fall off a smaller board go, and the API refuses if any of those has been written.
    if (typeMode === currentMode) {
      setSavingType(true);
      setTypeError('');
      try {
        const res = await clanFetch(`/api/events/${event.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resize', boardSize: typeSize, ...(classicType ? { boardCols: typeCols } : {}) }),
        });
        if (res.ok) {
          setCurrentEvent(await res.json());
          setEditType(false);
          router.refresh();
          return true;
        }
        const data = await res.json().catch(() => ({}));
        setTypeError(data.error || 'Could not resize the board.');
        return false;
      } finally {
        setSavingType(false);
      }
    }

    const tileCount = classicType ? typeCols * typeSize : typeMeta.square ? typeSize * typeSize : typeSize;
    if (
      !(await confirm({
        title: `Change this board to ${typeMeta.label}?`,
        body: `It is rebuilt at ${tileCount} tiles. Labels and icons survive where positions overlap; every per-tile setting — points, kind, goals — resets.`,
        confirmLabel: 'Rebuild board',
      }))
    )
      return false;
    setSavingType(true);
    setTypeError('');
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'change-mode',
          format: typeMeta.format,
          scoringMode: typeMeta.scoringMode,
          boardSize: typeSize,
          ...(classicType ? { boardCols: typeCols } : {}),
          // The type's rules preset (game modes and challenge included); classic types clear any previous rules.
          rules: rulesForMode(typeMode),
        }),
      });
      if (res.ok) {
        const updated = await res.json();
        setCurrentEvent(updated);
        setEditType(false);
        router.refresh();
        return true;
      } else {
        const data = await res.json().catch(() => ({}));
        setTypeError(data.error || 'Could not change the event type.');
        return false;
      }
    } finally {
      setSavingType(false);
    }
  }

  async function toggleReveal() {
    setSavingReveal(true);
    setRevealScheduleMsg('');
    try {
      const revealing = !currentEvent.tilesRevealed;
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Hiding is an explicit cancellation of an already-scheduled reveal. Without clearing a
        // due timestamp, the lifecycle tick would correctly open it again within a minute and make
        // the Hide button look broken.
        body: JSON.stringify({
          tilesRevealed: revealing,
          ...(!revealing && currentEvent.tilesRevealAt ? { tilesRevealAt: null } : {}),
        }),
      });
      if (res.ok) {
        const updated = await res.json();
        setCurrentEvent(updated);
        setTilesRevealAt(updated.tilesRevealAt ?? '');
        router.refresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setRevealScheduleMsg(data.error || 'Could not change board visibility.');
      }
    } finally {
      setSavingReveal(false);
    }
  }

  async function saveRevealSchedule(): Promise<boolean> {
    setSavingRevealAt(true);
    setRevealScheduleMsg('');
    try {
      const res = await clanFetch(`/api/events/${event.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tilesRevealAt: tilesRevealAt || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setCurrentEvent(data);
        setTilesRevealAt(data.tilesRevealAt ?? '');
        setRevealScheduleMsg(data.tilesRevealAt ? 'Reveal scheduled.' : 'Early reveal cleared.');
        router.refresh();
        return true;
      } else {
        setRevealScheduleMsg(data.error || 'Could not save the reveal time.');
        return false;
      }
    } finally {
      setSavingRevealAt(false);
    }
  }

  async function cloneEvent() {
    if (
      !(await confirm({
        title: `Run "${currentEvent.name}" again?`,
        body:
          'A new event is created carrying the same settings, tiles and survey questions — and no teams, players or dates. You are taken straight to the copy.',
        confirmLabel: 'Create the copy',
        tone: 'gold',
      }))
    )
      return;
    setCloning(true);
    try {
      const res = await clanFetch(`/api/events/${event.id}/clone`, { method: 'POST' });
      if (res.ok) {
        const { id } = await res.json();
        router.push(clanUrl(`/admin/events/${id}`));
      } else {
        notify('Could not copy this event.', 'error');
      }
    } finally {
      setCloning(false);
    }
  }

  async function deleteEvent() {
    if (
      !(await confirm({
        title: `Permanently delete "${currentEvent.name}"?`,
        body: 'Its tiles, teams, completions and sign-ups go with it. There is no undo.',
        confirmLabel: 'Delete for good',
      }))
    )
      return;
    setDeleting(true);
    try {
      const res = await clanFetch(`/api/events/${event.id}`, { method: 'DELETE' });
      if (res.ok) {
        router.push(clanUrl('/admin/events'));
      } else {
        const data = await res.json().catch(() => ({}));
        notify(data.error || 'Could not delete this event.', 'error');
        setDeleting(false);
      }
    } catch {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {section === 'event' && (
      <>
      {/* Shape */}
      <SettingsCard id="format" title="Format" description="The shape of the board. Fixed once it goes live: changing it rebuilds the tiles.">

        {editType ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
              {EVENT_MODES.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => pickTypeMode(m.key)}
                  className={`px-3 py-2 text-sm rounded-lg border text-left transition-colors ${
                    typeMode === m.key
                      ? 'bg-gold/20 border-gold text-gold'
                      : 'border-card-border text-text-muted hover:border-gold/50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {classicType ? (
              <div className="flex flex-wrap items-end gap-3 mb-1">
                <label className="block">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">Columns</span>
                  <NumberInput
                    value={typeCols}
                    onChange={(n) => setTypeCols(n)}
                    min={MIN_GRID_SIDE}
                    max={Math.max(MIN_GRID_SIDE, Math.floor(MAX_BOARD_TILES / Math.max(1, typeSize)))}
                    fallback={typeSize}
                    aria-label="Columns"
                    className="w-28 min-h-11 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-gold"
                  />
                </label>
                <label className="block">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">Rows</span>
                  <NumberInput
                    value={typeSize}
                    onChange={(n) => setTypeSize(n)}
                    min={MIN_GRID_SIDE}
                    max={Math.max(MIN_GRID_SIDE, Math.floor(MAX_BOARD_TILES / Math.max(1, typeCols)))}
                    fallback={typeMeta.default}
                    aria-label="Rows"
                    className="w-28 min-h-11 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-gold"
                  />
                </label>
                <span className="pb-3 text-xs text-text-muted">
                  {gridSizeHelp(typeCols, typeSize)}
                  {typeCols !== typeSize ? '. Diagonals count as lines only on a square board.' : ''}
                </span>
              </div>
            ) : (
              <>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                  {typeMeta.sizeLabel}
                </label>
                <div className="flex items-center gap-2 mb-1">
                  <NumberInput
                    value={typeSize}
                    onChange={(n) => setTypeSize(n)}
                    min={typeMeta.min}
                    max={typeMeta.max}
                    fallback={typeMeta.default}
                    className="w-28 bg-brown-light border border-card-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-gold"
                  />
                  <span className="text-xs text-text-muted">{typeMeta.sizeHelp(typeSize)}</span>
                </div>
              </>
            )}
            {typeMode === currentMode && (
              <p className="text-xs text-text-muted leading-relaxed mb-1">
                Changing only the size keeps every tile and its settings. A smaller board is refused if it would drop a tile you have written.
              </p>
            )}
            <p className="text-xs text-text-muted leading-relaxed">{typeMeta.blurb}</p>
            {typeError && <p className="text-red-400 text-xs mt-1">{typeError}</p>}
            <div className="flex gap-2 mt-3">
              {!inBar && (
                <Button onClick={saveType} disabled={savingType} tone="gold">
                  {savingType ? 'Saving…' : 'Save type'}
                </Button>
              )}
              <Button onClick={() => setEditType(false)} disabled={savingType}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Type">{eventModeLabel(currentEvent.format, currentEvent.scoringMode, currentEvent.rules)}</Field>
              <Field label={raceFormat ? 'Track length' : ladderFormat ? 'Tasks' : pointsMode ? 'Tiles' : 'Board size'}>
                {raceFormat || ladderFormat || pointsMode
                  ? `${currentEvent.boardSize} tiles`
                  : gridLabel(gridDims(currentEvent))}
              </Field>
            </div>
            {canChangeType ? (
              <div className="mt-3">
                <Button onClick={startEditType} tone="gold">
                  Change type
                </Button>
              </div>
            ) : limited && !eventStarted ? (
              <p className="text-xs text-text-muted mt-3">Only an admin can change the type or size.</p>
            ) : (
              <p className="text-xs text-text-muted mt-3">
                The shape is fixed once a board goes live — changing it would rebuild the tiles underneath a
                running event.
              </p>
            )}
          </>
        )}
      </SettingsCard>

      {/* Schedule */}
      <SettingsCard
        id="schedule"
        title="Schedule"
        description={
          <>
            When it starts and ends, in your timezone. Sign-up open and deadline dates{limited ? '' : ', the payment deadline'} and the
            captains deadline are under{' '}
            <ClanLink href={`/admin/events/${event.id}/settings#signup-dates`} className="text-gold hover:underline underline-offset-2">
              Sign-ups
            </ClanLink>
            .
          </>
        }
      >

        {editDates ? (
          <>
            <DateRangeField
              startIso={startDate}
              endIso={endDate}
              onChange={({ startIso, endIso }) => {
                setStartDate(startIso);
                setEndDate(endIso);
              }}
              allowOpenEnded
              startNow={!limited}
            />
            <p className="text-xs text-text-muted mt-2">
              Times are in your local timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
            </p>
            {dateError && <p className="text-xs text-red-400 mt-2">{dateError}</p>}
            <div className="flex gap-2 mt-3">
              {!inBar && (
                <Button onClick={() => void saveDates()} disabled={savingDates} tone="gold">
                  {savingDates ? 'Saving…' : 'Save dates'}
                </Button>
              )}
              <Button
                onClick={() => {
                  setStartDate(currentEvent.startDate ?? '');
                  setEndDate(currentEvent.endDate ?? '');
                  setDateError('');
                  setEditDates(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts">
                <span suppressHydrationWarning>
                  {currentEvent.startDate ? new Date(currentEvent.startDate).toLocaleString() : 'Not set'}
                </span>
              </Field>
              <Field label="Ends">
                <span suppressHydrationWarning>
                  {currentEvent.endDate ? new Date(currentEvent.endDate).toLocaleString() : 'Open-ended'}
                </span>
              </Field>
            </div>
            <div className="mt-3">
              <Button onClick={() => setEditDates(true)} tone="gold">
                Edit dates
              </Button>
            </div>
          </>
        )}
      </SettingsCard>

      </>
      )}

      {section === 'board' && (
      <>
      {/* Visibility */}
      <SettingsCard id="reveal" title="Tile visibility" description="Before the start only staff see the board, unless you reveal it early.">

        <p className="text-sm text-text-muted mb-3">
          {currentEvent.tilesRevealed
            ? 'Members can see the board.'
            : currentEvent.tilesRevealAt
              ? <>
                  Tiles are hidden until{' '}
                  <span suppressHydrationWarning>{new Date(currentEvent.tilesRevealAt).toLocaleString()}</span>.
                </>
              : 'Tiles are hidden — only staff can see the board until you reveal them or the event starts.'}
        </p>
        {/* Revealing mid-event is fine; HIDING once the event has started would black out the live
            board for members, so the hide action drops away once the event begins. */}
        {(!currentEvent.tilesRevealed || !eventStarted) && (
          <Button onClick={toggleReveal} disabled={savingReveal} tone={currentEvent.tilesRevealed ? undefined : 'gold'}>
            {savingReveal ? 'Saving…' : currentEvent.tilesRevealed ? 'Hide tiles from members' : 'Reveal tiles to members'}
          </Button>
        )}

        {!eventStarted && !currentEvent.tilesRevealed && (
          <div className="mt-4 pt-4 border-t border-card-border">
            <label className="block text-xs font-medium mb-1">Reveal board early (optional)</label>
            <p className="text-[11px] text-text-muted mb-2 leading-relaxed">
              Pick a time before the event starts. Leave this empty and the board reveals automatically
              at the start as usual. Staggered tiles and missions still follow their own reveal rules.
            </p>
            {currentEvent.startDate ? (
              <div className="max-w-sm">
                <DateTimePicker
                  value={tilesRevealAt}
                  onChange={(value) => {
                    setTilesRevealAt(value);
                    setRevealScheduleMsg('');
                  }}
                  placeholder="Reveal at event start"
                  ariaLabel="Early board reveal date and time"
                />
                <div className="flex items-center gap-2 mt-3">
                  {!inBar && (
                    <Button
                      onClick={saveRevealSchedule}
                      disabled={savingRevealAt || tilesRevealAt === (currentEvent.tilesRevealAt ?? '')}
                      tone="gold"
                    >
                      {savingRevealAt ? 'Saving…' : 'Save reveal time'}
                    </Button>
                  )}
                  {revealScheduleMsg && (
                    <span className={`text-xs ${revealScheduleMsg.includes('scheduled') || revealScheduleMsg.includes('cleared') ? 'text-text-muted' : 'text-red-400'}`}>
                      {revealScheduleMsg}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-gold">Set the event start date first.</p>
            )}
          </div>
        )}
        {revealScheduleMsg && (eventStarted || !!currentEvent.tilesRevealed) && (
          <p className="text-xs text-red-400 mt-2">{revealScheduleMsg}</p>
        )}
      </SettingsCard>

      {/* Hardly any event changes these two, so each is one line saying what it is set to. */}
      <OneLineSetting id="standings" title="Standings" value={standingsLine(currentEvent)}>
        <StandingsVisibilityPanel event={currentEvent} />
      </OneLineSetting>
      <OneLineSetting id="worlds" title="Game-mode worlds" value={worldsLine(currentEvent)}>
        <GameModeWorldsPanel event={currentEvent} />
      </OneLineSetting>
      {gearPrices != null && (
        <OneLineSetting id="gear-prices" title="Gear prices" value={gearPrices}>
          <SettingsCard title="Gear prices" description="What earned items count for on this event’s gear budget tiles. Tiles already open keep the prices they opened on.">
            <GearPricesSetting eventId={currentEvent.id} />
          </SettingsCard>
        </OneLineSetting>
      )}

      {/* A game mode's own rules have their own section of Settings now (sections.tsx ModeSection). */}

      {/* How tiles open is set beside the plan it makes, on the Board's Schedule or Rotation view. Only a
          board with neither (a points board showing everything) sets it here. */}
      {!openingView && opensHere && (
        <div id="opening" className="scroll-mt-28 rounded-xl">
          <RevealRulesPanel event={currentEvent} tiles={tiles} canOpenNow={!limited} />
        </div>
      )}

      {/* Board-wide scoring almost no event uses, folded. Open when any of it is set. */}
      {(extra.firstBonus || extra.decay || extra.lockout || tiersHere) && (
        <details id="extra-scoring" open={extraOpen} className="group scroll-mt-28">
          <summary className="flex min-h-11 cursor-pointer list-none select-none flex-wrap items-center gap-x-2 rounded-xl border border-card-border bg-card-bg px-4 py-2 [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="text-text-muted transition-transform group-open:rotate-90">▸</span>
            <span className="text-[15px] font-semibold">Extra scoring</span>
            <span className="text-[13px] text-text-muted">{extra.set.length > 0 ? sentence(extra.set) : 'None set'}</span>
          </summary>
          <div className="space-y-6 pt-5">
            <ExtraScoringPanel event={currentEvent} />
            {tiersHere && tierBands && (
              <div id="tier-bonus" className="scroll-mt-28 rounded-xl">
                <TierBonusPanel event={currentEvent} tierBands={tierBands} clanRules={!limited} />
              </div>
            )}
          </div>
        </details>
      )}

      </>
      )}

      {section === 'more' && (
      <>
      {/* Maintenance */}
      {/* Recheck all tiles lives on Overview while the event runs (LiveFixPanel), next to what it repairs. */}
      <SettingsCard id="clone" title="Run it again" description="Copy this event for next time: the same settings, tiles and survey questions, and no teams, players or dates.">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={cloneEvent} disabled={cloning}>
            {cloning ? 'Copying…' : 'Run it again'}
          </Button>
        </div>
      </SettingsCard>

      {/* The dangerous corner, on its own so nothing else on the tab sits beside it. */}
      <SettingsCard id="delete" title="Danger zone" tone="danger" description="Locked while the event is running.">
        {/* SHOWN WHILE IT IS RUNNING TOO, refused rather than absent. Hiding it read as "this site
            cannot delete events" — an admin looking for the control found nothing at all, on the one
            page it lives on, and nothing anywhere said the event being live was the reason. A
            disabled button that names its condition answers the question the missing one raised. */}
        <div>
          <Button onClick={deleteEvent} disabled={deleting || !canDelete} tone="danger">
            {deleting ? 'Deleting…' : 'Delete event'}
          </Button>
          <p className="text-xs text-text-muted mt-2">
            {canDelete
              ? 'Wipes the board, teams, completions and sign-ups. A finished event you want to keep the numbers from is better left alone.'
              : 'Not while it is running — people are playing it, and deleting it would take their submissions and standings with it mid-event. End it on the Overview tab (or wait for its end date) and this unlocks.'}
          </p>
        </div>
      </SettingsCard>
      </>
      )}
    </div>
  );
}

/** What the standings are set to, in one line. */
function standingsLine(event: Event): string {
  const { visibility, revealAt } = parseEventRules(event.rules).standings;
  if (visibility === 'at-end') return 'Hidden from players until the event ends';
  if (visibility === 'at-date') return revealAt ? `Hidden from players until ${new Date(revealAt).toLocaleString()}` : 'Hidden from players until a date';
  return 'Everyone sees them live';
}

/** Which worlds count, in one line. */
function worldsLine(event: Event): string {
  const { worldModes, mainGameOff } = parseEventRules(event.rules);
  if (worldModes.length === 0) return 'Main game only';
  const names = WORLD_MODES.filter((m) => worldModes.includes(m.key)).map((m) => m.label).join(', ');
  return mainGameOff ? `${names} only` : `Main game and ${names}`;
}

function sentence(parts: string[]): string {
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">{label}</div>
      <p className="text-sm font-medium">{children}</p>
    </div>
  );
}

function Button({
  children,
  onClick,
  disabled,
  tone,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'gold' | 'danger';
  title?: string;
}) {
  const cls =
    tone === 'gold'
      ? 'border-gold/30 text-gold bg-gold/10 hover:bg-gold/20'
      : tone === 'danger'
        ? 'border-red-500/30 text-red-400 bg-red-500/10 hover:bg-red-500/20'
        : 'border-card-border text-text-muted hover:text-foreground';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-50 ${cls}`}
    >
      {children}
    </button>
  );
}
